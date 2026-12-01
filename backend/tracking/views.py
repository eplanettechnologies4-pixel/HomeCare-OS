import math
import logging
from django.db.models import Q
from django.utils import timezone
from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from homecareOS.permissions import get_user_role, is_family_user, IsPatientOrFamilyOwner
from .models import GeofenceEvent, SOSEvent, AlertRule, LiveVisit, LocationPing
from .serializers import (
    GeofenceEventSerializer, SOSEventSerializer,
    AlertRuleSerializer, LiveVisitSerializer,
)

logger = logging.getLogger(__name__)

TRACKING_ADMIN_ROLES = ('super_admin', 'admin', 'branch_manager', 'care_manager')
TRACKING_CLINICAL_ROLES = (
    'nurse',
    'doctor',
    'physio', 'physiotherapist',
    'speech', 'speech_therapist',
    'psychologist', 'psychotherapist',
    'dietician',
)


def _broadcast_to_channel_layer(message_dict):
    """Safely broadcast a tracking message to admin 'tracking', staff, supervisor, and patient groups."""
    try:
        from asgiref.sync import async_to_sync
        from channels.layers import get_channel_layer
        channel_layer = get_channel_layer()
        if channel_layer:
            async_to_sync(channel_layer.group_send)('tracking', message_dict)

            staff_id = message_dict.get('staff_id')
            patient_id = message_dict.get('patient_id')
            supervisor_ids = set()
            if message_dict.get('booking_id'):
                from bookings.models import Booking
                booking = Booking.objects.filter(pk=message_dict['booking_id']).values(
                    'patient_id', 'assigned_staff_id', 'supervisor_id', 'roster_assignment__supervisor_id'
                ).first()
                if booking:
                    if not patient_id:
                        patient_id = booking['patient_id']
                    if not staff_id and booking['assigned_staff_id']:
                        staff_id = booking['assigned_staff_id']
                    if booking['supervisor_id']:
                        supervisor_ids.add(booking['supervisor_id'])
                    if booking['roster_assignment__supervisor_id']:
                        supervisor_ids.add(booking['roster_assignment__supervisor_id'])
            if staff_id:
                async_to_sync(channel_layer.group_send)(f'staff_{staff_id}', message_dict)
            for sup_id in supervisor_ids:
                if sup_id and sup_id != staff_id:
                    async_to_sync(channel_layer.group_send)(f'staff_{sup_id}', message_dict)
            if patient_id:
                async_to_sync(channel_layer.group_send)(f'patient_{patient_id}', message_dict)
    except Exception as e:
        logger.warning("Channel layer broadcast failed: %s", e)


class GeofenceEventViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = GeofenceEvent.objects.select_related('booking__patient', 'staff').all()
    serializer_class = GeofenceEventSerializer
    permission_classes = [IsAuthenticated, IsPatientOrFamilyOwner]

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        if is_family_user(user):
            qs = qs.filter(booking__patient__portal_user=user)
        booking_id = self.request.query_params.get('booking_id')
        staff_id = self.request.query_params.get('staff_id')
        event_type = self.request.query_params.get('event_type')
        if booking_id:
            qs = qs.filter(booking_id=booking_id)
        if staff_id:
            qs = qs.filter(staff_id=staff_id)
        if event_type:
            qs = qs.filter(event_type=event_type)
        return qs


class SOSEventViewSet(viewsets.ModelViewSet):
    queryset = SOSEvent.objects.select_related('booking__patient', 'staff').all()
    serializer_class = SOSEventSerializer
    permission_classes = [IsAuthenticated, IsPatientOrFamilyOwner]

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        if is_family_user(user):
            qs = qs.filter(booking__patient__portal_user=user)
        return qs

    def create(self, request, *args, **kwargs):
        from bookings.models import Booking
        from staff.models import StaffMember

        data = request.data
        booking_id = data.get('booking_id') or data.get('booking')
        lat = data.get('lat') if data.get('lat') is not None else data.get('latitude')
        lng = data.get('lng') if data.get('lng') is not None else data.get('longitude')
        notes = data.get('notes', '')

        if lat is None or lng is None:
            return Response({'error': 'lat and lng are required'}, status=status.HTTP_400_BAD_REQUEST)

        staff = _get_staff_from_request(request)
        booking = None

        if booking_id:
            try:
                booking = Booking.objects.select_related('assigned_staff', 'patient').get(pk=booking_id)
                if not staff and booking.assigned_staff:
                    staff = booking.assigned_staff
            except Booking.DoesNotExist:
                pass

        if not staff and data.get('staff'):
            try:
                staff = StaffMember.objects.get(pk=data.get('staff'))
            except StaffMember.DoesNotExist:
                pass

        if not staff:
            staff = StaffMember.objects.first()

        sos = SOSEvent.objects.create(
            booking=booking,
            staff=staff,
            latitude=lat,
            longitude=lng,
            status=SOSEvent.SOSStatus.ACTIVE,
            notes=notes,
        )

        _broadcast_to_channel_layer({
            'type': 'broadcast_sos',
            'sos_id': sos.id,
            'booking_id': booking.id if booking else None,
            'staff_id': staff.id if staff else None,
            'staff_name': staff.full_name if staff else 'Field Staff',
            'patient_name': booking.patient.full_name if (booking and booking.patient) else 'Patient',
            'lat': float(lat),
            'lng': float(lng),
        })

        return Response(SOSEventSerializer(sos).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'])
    def resolve(self, request, pk=None):
        sos = self.get_object()
        sos.status = 'resolved'
        sos.resolved_at = timezone.now()
        if request.user and request.user.is_authenticated:
            sos.resolved_by = request.user
        sos.notes = request.data.get('notes', sos.notes or '')
        sos.save(update_fields=['status', 'resolved_at', 'resolved_by', 'notes'])

        _broadcast_to_channel_layer({
            'type': 'broadcast_sos_resolve',
            'sos_id': sos.id,
            'status': 'resolved',
        })
        return Response(SOSEventSerializer(sos).data)

    @action(detail=False, methods=['get'])
    def active(self, request):
        qs = self.get_queryset().filter(status='active')
        return Response(SOSEventSerializer(qs, many=True).data)


class AlertRuleViewSet(viewsets.ModelViewSet):
    queryset = AlertRule.objects.all()
    serializer_class = AlertRuleSerializer

    def create(self, request, *args, **kwargs):
        rule = AlertRule.objects.first()
        if rule:
            serializer = self.get_serializer(rule, data=request.data, partial=True)
            serializer.is_valid(raise_exception=True)
            serializer.save()
            return Response(serializer.data, status=status.HTTP_200_OK)
        return super().create(request, *args, **kwargs)

    @action(detail=False, methods=['get', 'post', 'patch'])
    def current(self, request):
        rule = AlertRule.objects.first()
        if not rule:
            rule = AlertRule.objects.create(name='Default Rules')
        if request.method in ['POST', 'PATCH']:
            serializer = AlertRuleSerializer(rule, data=request.data, partial=True)
            serializer.is_valid(raise_exception=True)
            serializer.save()
            return Response(serializer.data)
        return Response(AlertRuleSerializer(rule).data)


class LiveVisitViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = LiveVisit.objects.select_related('booking__patient', 'staff').all()
    serializer_class = LiveVisitSerializer
    permission_classes = [IsAuthenticated, IsPatientOrFamilyOwner]

    def _authorize_and_scope(self, user):
        role = get_user_role(user)
        staff = getattr(user, 'staffmember', None)
        if user.is_superuser or role in TRACKING_ADMIN_ROLES:
            return 'admin', None
        if is_family_user(user):
            return 'family', None
        if role in TRACKING_CLINICAL_ROLES:
            if not staff or getattr(staff, 'lifecycle_stage', None) == 'trainee':
                raise PermissionDenied("Trainees and unlinked clinical accounts cannot access live visit tracking.")
            return 'clinical', staff
        raise PermissionDenied("You do not have permission to access live visit tracking.")

    def get_queryset(self):
        from bookings.models import Booking
        mode, staff = self._authorize_and_scope(self.request.user)

        active_bookings = Booking.objects.filter(
            status__in=['en_route', 'in_progress'],
            assigned_staff__isnull=False,
        ).select_related('assigned_staff', 'patient')

        if mode == 'family':
            active_bookings = active_bookings.filter(patient__portal_user=self.request.user)
        elif mode == 'clinical':
            active_bookings = active_bookings.filter(
                Q(assigned_staff=staff)
                | Q(supervisor=staff)
                | Q(roster_assignment__supervisor=staff)
            ).distinct()

        for b in active_bookings:
            if not hasattr(b, 'live_visit'):
                LiveVisit.objects.get_or_create(
                    booking=b,
                    defaults={
                        'staff': b.assigned_staff,
                        'current_latitude': b.assigned_staff.current_latitude or b.patient.latitude or 0,
                        'current_longitude': b.assigned_staff.current_longitude or b.patient.longitude or 0,
                        'last_ping_at': b.assigned_staff.updated_at or timezone.now(),
                    }
                )

        qs = LiveVisit.objects.select_related('booking__patient', 'staff').filter(
            booking__status__in=['en_route', 'in_progress']
        )
        if mode == 'family':
            return qs.filter(booking__patient__portal_user=self.request.user)
        if mode == 'clinical':
            return qs.filter(
                Q(staff=staff)
                | Q(booking__supervisor=staff)
                | Q(booking__roster_assignment__supervisor=staff)
            ).distinct()
        return qs

    def get_object(self):
        user = self.request.user
        mode, _ = self._authorize_and_scope(user)
        if mode == 'family':
            lookup_url_kwarg = self.lookup_url_kwarg or self.lookup_field
            lookup_val = self.kwargs.get(lookup_url_kwarg)
            if lookup_val is not None:
                target = LiveVisit.objects.filter(**{self.lookup_field: lookup_val}).first()
                if target and (not target.booking or not target.booking.patient or target.booking.patient.portal_user_id != user.id):
                    raise PermissionDenied("You do not have permission to access this live visit.")
        return super().get_object()


# ── Utility ───────────────────────────────────────────────────────────────────

def _haversine_distance_meters(lat1, lon1, lat2, lon2) -> float:
    """Return the great-circle distance in metres between two GPS coordinates."""
    R = 6_371_000  # Earth radius in metres
    phi1, phi2 = math.radians(float(lat1)), math.radians(float(lat2))
    dphi = math.radians(float(lat2) - float(lat1))
    dlambda = math.radians(float(lon2) - float(lon1))
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return R * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _get_geofence_radius() -> float:
    """Return the configured geofence check-in radius in metres (defaults to 100 m)."""
    rule = AlertRule.objects.first()
    return getattr(rule, 'geofence_radius_meters', 100.0)


def _get_staff_from_request(request):
    """Resolve the authenticated user to their StaffMember record."""
    from staff.models import StaffMember
    if not request.user or not request.user.is_authenticated:
        return None
    try:
        return StaffMember.objects.get(user=request.user)
    except StaffMember.DoesNotExist:
        return None


# ── 1. GPS PING ───────────────────────────────────────────────────────────────

class GPSPingView(APIView):
    """
    POST /api/tracking/gps-ping/
    Body: {"booking_id": <int>, "lat": <float>, "lng": <float>}
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        from bookings.models import Booking, BookingStatus

        booking_id = request.data.get('booking_id')
        lat = request.data.get('lat') if request.data.get('lat') is not None else request.data.get('latitude')
        lng = request.data.get('lng') if request.data.get('lng') is not None else request.data.get('longitude')

        if not all([booking_id, lat is not None, lng is not None]):
            return Response(
                {'error': 'booking_id, lat and lng are required'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        staff = _get_staff_from_request(request)
        if staff is None:
            # Fallback to staff assigned to booking if superadmin/test user
            try:
                booking_lookup = Booking.objects.get(pk=booking_id)
                staff = booking_lookup.assigned_staff
            except Booking.DoesNotExist:
                pass

        if staff is None:
            return Response({'error': 'No StaffMember profile found for this account.'}, status=status.HTTP_403_FORBIDDEN)

        try:
            booking = Booking.objects.select_related('patient').get(pk=booking_id)
        except Booking.DoesNotExist:
            return Response({'error': 'Booking not found.'}, status=status.HTTP_404_NOT_FOUND)

        heading = request.data.get('heading')
        speed = request.data.get('speed')
        accuracy_meters = request.data.get('accuracy_meters') or request.data.get('accuracy')
        battery_level = request.data.get('battery_level') or request.data.get('battery')

        try:
            heading = float(heading) if heading is not None else None
        except (ValueError, TypeError):
            heading = None

        try:
            speed = float(speed) if speed is not None else None
        except (ValueError, TypeError):
            speed = None

        try:
            accuracy_meters = float(accuracy_meters) if accuracy_meters is not None else None
        except (ValueError, TypeError):
            accuracy_meters = None

        try:
            battery_level = int(battery_level) if battery_level is not None else None
        except (ValueError, TypeError):
            battery_level = None

        now = timezone.now()

        # 1. Update staff position
        staff.current_latitude = lat
        staff.current_longitude = lng
        staff.save(update_fields=['current_latitude', 'current_longitude', 'updated_at'])

        # 2. Upsert LiveVisit
        live_visit, _ = LiveVisit.objects.update_or_create(
            booking=booking,
            defaults={
                'staff': staff,
                'current_latitude': lat,
                'current_longitude': lng,
                'heading': heading,
                'speed': speed,
                'accuracy_meters': accuracy_meters,
                'battery_level': battery_level,
                'last_ping_at': now,
            },
        )

        # Broadcast live position to Web Dashboard
        _broadcast_to_channel_layer({
            'type': 'broadcast_location',
            'staff_id': staff.id,
            'booking_id': booking.id,
            'lat': float(lat),
            'lng': float(lng),
            'eta_minutes': live_visit.eta_minutes,
            'heading': heading,
            'speed': speed,
            'accuracy_meters': accuracy_meters,
            'battery_level': battery_level,
            'last_ping_at': now.isoformat(),
        })

        # Persist this ping so the route trail endpoint has history
        LocationPing.objects.create(
            staff=staff,
            booking=booking,
            latitude=lat,
            longitude=lng,
            heading=heading,
            speed=speed,
            accuracy_meters=accuracy_meters,
            battery_level=battery_level,
        )

        # 3. Haversine geofence check (only if not already checked in)
        auto_checked_in = False
        if booking.patient.latitude and booking.patient.longitude:
            distance = _haversine_distance_meters(
                lat, lng,
                booking.patient.latitude, booking.patient.longitude,
            )
            already_checked_in = GeofenceEvent.objects.filter(
                booking=booking, event_type=GeofenceEvent.EventType.CHECK_IN
            ).exists()

            if distance <= _get_geofence_radius() and not already_checked_in:
                gevent = GeofenceEvent.objects.create(
                    booking=booking,
                    staff=staff,
                    event_type=GeofenceEvent.EventType.CHECK_IN,
                    timestamp=now,
                    latitude=lat,
                    longitude=lng,
                    notes='Auto check-in via GPS ping (geofence triggered)',
                )
                if booking.status in [BookingStatus.EN_ROUTE, BookingStatus.ASSIGNED]:
                    from bookings.services import transition_booking_to_in_progress
                    transition_booking_to_in_progress(booking, now)
                    from staff_portal.models import NurseVisit
                    NurseVisit.objects.get_or_create(
                        booking=booking,
                        is_ended=False,
                        defaults={
                            'nurse': staff,
                            'patient': booking.patient,
                            'checkin_time': now,
                            'checkin_lat': lat,
                            'checkin_lng': lng,
                            'checkin_accuracy': accuracy_meters,
                            'checkin_verified': True,
                            'checkin_outside_area': False,
                            'checkin_location_denied': False,
                        }
                    )
                auto_checked_in = True

                # Broadcast geofence check_in to all clients
                _broadcast_to_channel_layer({
                    'type': 'broadcast_geofence',
                    'event_id': gevent.id,
                    'booking_id': booking.id,
                    'event_type': 'check_in',
                    'lat': float(lat),
                    'lng': float(lng),
                    'timestamp': now.isoformat(),
                })

        return Response({
            'status': 'ok',
            'auto_checked_in': auto_checked_in,
            'booking_status': booking.status,
            'distance_to_patient_meters': (
                round(_haversine_distance_meters(
                    lat, lng,
                    booking.patient.latitude, booking.patient.longitude,
                ), 1)
                if booking.patient.latitude else None
            ),
        })


# ── 2. CHECK IN ───────────────────────────────────────────────────────────────

class CheckInView(APIView):
    """
    POST /api/tracking/check-in/
    Body: {"booking_id": <int>, "lat": <float>, "lng": <float>,
           "method": "geofence_auto" | "manual"}
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        from bookings.models import Booking, BookingStatus

        booking_id = request.data.get('booking_id')
        lat = request.data.get('lat')
        lng = request.data.get('lng')
        method = request.data.get('method', 'manual')

        if not all([booking_id, lat is not None, lng is not None]):
            return Response(
                {'error': 'booking_id, lat and lng are required'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        staff = _get_staff_from_request(request)
        if staff is None:
            try:
                booking_lookup = Booking.objects.get(pk=booking_id)
                staff = booking_lookup.assigned_staff
            except Booking.DoesNotExist:
                pass

        if staff is None:
            return Response({'error': 'No StaffMember profile found.'}, status=status.HTTP_403_FORBIDDEN)

        try:
            booking = Booking.objects.get(pk=booking_id)
        except Booking.DoesNotExist:
            return Response({'error': 'Booking not found.'}, status=status.HTTP_404_NOT_FOUND)

        # Idempotency — return existing check-in if already recorded
        existing = GeofenceEvent.objects.filter(
            booking=booking, event_type=GeofenceEvent.EventType.CHECK_IN
        ).first()
        from staff_portal.models import NurseVisit
        existing_visit = NurseVisit.objects.filter(
            booking=booking, is_ended=False
        ).first()
        if existing or existing_visit:
            return Response({
                'detail': 'Already checked in.',
                'event': GeofenceEventSerializer(existing).data if existing else None,
                'booking_status': booking.status,
            })

        now = timezone.now()
        event = GeofenceEvent.objects.create(
            booking=booking,
            staff=staff,
            event_type=GeofenceEvent.EventType.CHECK_IN,
            timestamp=now,
            latitude=lat,
            longitude=lng,
            notes=f'Check-in via {method}',
        )

        # Sync NurseVisit so visit appears in web visit log and web banner
        NurseVisit.objects.get_or_create(
            booking=booking,
            is_ended=False,
            defaults={
                'nurse': staff,
                'patient': booking.patient,
                'checkin_time': now,
                'checkin_lat': lat,
                'checkin_lng': lng,
                'checkin_accuracy': request.data.get('accuracy') or request.data.get('accuracy_meters'),
                'checkin_verified': True,
                'checkin_outside_area': False,
                'checkin_location_denied': False,
            }
        )

        # Transition booking status via shared function
        from bookings.services import transition_booking_to_in_progress
        transition_booking_to_in_progress(booking, now)

        # Broadcast to channel layer
        _broadcast_to_channel_layer({
            'type': 'broadcast_geofence',
            'event_id': event.id,
            'booking_id': booking.id,
            'event_type': 'check_in',
            'lat': float(lat),
            'lng': float(lng),
            'timestamp': now.isoformat(),
        })

        return Response({
            'event': GeofenceEventSerializer(event).data,
            'booking_status': booking.status,
            'checked_in_at': now.isoformat(),
        }, status=status.HTTP_201_CREATED)


# ── 3. CHECK OUT ──────────────────────────────────────────────────────────────

class CheckOutView(APIView):
    """
    POST /api/tracking/check-out/
    Body: {"booking_id": <int>, "lat": <float>, "lng": <float>}
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        from bookings.models import Booking, BookingStatus

        booking_id = request.data.get('booking_id')
        lat = request.data.get('lat')
        lng = request.data.get('lng')

        if not all([booking_id, lat is not None, lng is not None]):
            return Response(
                {'error': 'booking_id, lat and lng are required'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        staff = _get_staff_from_request(request)
        if staff is None:
            try:
                booking_lookup = Booking.objects.get(pk=booking_id)
                staff = booking_lookup.assigned_staff
            except Booking.DoesNotExist:
                pass

        if staff is None:
            return Response({'error': 'No StaffMember profile found.'}, status=status.HTTP_403_FORBIDDEN)

        try:
            booking = Booking.objects.get(pk=booking_id)
        except Booking.DoesNotExist:
            return Response({'error': 'Booking not found.'}, status=status.HTTP_404_NOT_FOUND)

        now = timezone.now()
        event = GeofenceEvent.objects.create(
            booking=booking,
            staff=staff,
            event_type=GeofenceEvent.EventType.CHECK_OUT,
            timestamp=now,
            latitude=lat,
            longitude=lng,
        )

        # Compute duration using actual_start_time (set at check-in)
        visit_duration_minutes = None
        if booking.actual_start_time:
            delta = now - booking.actual_start_time
            visit_duration_minutes = int(delta.total_seconds() / 60)

        # Transition to completed via shared function
        from bookings.services import transition_booking_to_completed
        transition_booking_to_completed(booking, now)

        # End patient file unlock session immediately on mobile checkout
        if booking.patient_id:
            from staff.pin_service import end_patient_unlock_sessions
            end_patient_unlock_sessions(staff, booking.patient, reason='visit_ended', actor=request.user)

        # Sync and close active NurseVisit if present
        from staff_portal.models import NurseVisit
        from patients.models import VitalSign, NurseNote, MARAdministration
        active_visit = NurseVisit.objects.filter(booking=booking, is_ended=False).first()
        if active_visit:
            active_visit.checkout_time = now
            active_visit.checkout_lat = lat
            active_visit.checkout_lng = lng
            active_visit.is_ended = True
            active_visit.checkout_verified = True
            active_visit.vitals_count = VitalSign.objects.filter(
                patient=booking.patient, recorded_by=staff,
                recorded_at__gte=active_visit.checkin_time, is_entered_in_error=False
            ).count()
            active_visit.notes_count = NurseNote.objects.filter(
                patient=booking.patient, recorded_by=staff,
                recorded_at__gte=active_visit.checkin_time, is_entered_in_error=False
            ).count()
            active_visit.medications_count = MARAdministration.objects.filter(
                prescription__patient=booking.patient, administered_by=staff,
                administered_at__gte=active_visit.checkin_time, is_entered_in_error=False
            ).count()
            active_visit.save()

        # Remove LiveVisit snapshot — visit is over
        LiveVisit.objects.filter(booking=booking).delete()

        # Update staff status back to available
        staff.status = 'available'
        staff.save(update_fields=['status'])

        # Broadcast to channel layer
        _broadcast_to_channel_layer({
            'type': 'broadcast_geofence',
            'event_id': event.id,
            'booking_id': booking.id,
            'event_type': 'check_out',
            'lat': float(lat),
            'lng': float(lng),
            'timestamp': now.isoformat(),
        })

        return Response({
            'event': GeofenceEventSerializer(event).data,
            'booking_status': booking.status,
            'visit_duration_minutes': visit_duration_minutes,
            'checked_out_at': now.isoformat(),
        }, status=status.HTTP_201_CREATED)


# ── 4. STAFF ROUTE HISTORY ────────────────────────────────────────────────────

class StaffRouteView(APIView):
    """
    GET /api/tracking/staff/<staff_id>/route/?limit=30

    Returns the most recent GPS pings for a given staff member, ordered
    oldest-first so the frontend Leaflet polyline is drawn in the correct
    travel direction.  Used to seed the route trail when the StaffProfilePanel
    first opens — thereafter the dashboard WebSocket keeps the trail live.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, staff_id):
        user = request.user
        role = get_user_role(user)
        if user.is_superuser or role in TRACKING_ADMIN_ROLES:
            pass
        elif is_family_user(user):
            raise PermissionDenied("Staff route history is restricted to administrators and the staff member themselves.")
        elif role in TRACKING_CLINICAL_ROLES:
            staff = _get_staff_from_request(request)
            if not staff or getattr(staff, 'lifecycle_stage', None) == 'trainee' or int(staff_id) != staff.id:
                raise PermissionDenied("You do not have permission to view another staff member's route history.")
        else:
            raise PermissionDenied("You do not have permission to view staff route history.")
        try:
            limit = max(1, min(int(request.query_params.get('limit', 50)), 200))
        except (TypeError, ValueError):
            limit = 50

        qs = LocationPing.objects.filter(staff_id=staff_id)
        minutes = request.query_params.get('minutes')
        if minutes:
            try:
                mins = int(minutes)
                since = timezone.now() - timezone.timedelta(minutes=mins)
                qs = qs.filter(timestamp__gte=since)
            except (TypeError, ValueError):
                pass

        pings = qs.order_by('-timestamp')[:limit]

        # Reverse so oldest ping is first → correct polyline draw direction
        data = [
            {
                'lat': float(p.latitude),
                'lng': float(p.longitude),
                'ts':  p.timestamp.isoformat(),
                'heading': p.heading,
                'speed': p.speed,
                'accuracy_meters': p.accuracy_meters,
                'battery_level': p.battery_level,
            }
            for p in reversed(list(pings))
        ]

        return Response({'staff_id': staff_id, 'pings': data})
