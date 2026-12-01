import json
from channels.generic.websocket import AsyncWebsocketConsumer
from channels.db import database_sync_to_async


class TrackingConsumer(AsyncWebsocketConsumer):
    """
    WebSocket consumer for live GPS tracking.

    Access Control:
      - Admins & Managers (super_admin, admin, branch_manager, care_manager):
          * Join global 'tracking' group.
          * Receive updates for all active field staff.
      - Field Clinical Staff (nurse, doctor, physio, speech, psychologist, dietician; non-trainee):
          * Join strictly their own 'staff_{staff_id}' group (never global 'tracking').
          * May send updates only for their own staff_id / assigned bookings.
      - Family / Patient Portal Users:
          * Forbidden from 'tracking' and 'staff_*' groups.
          * Read-only: cannot send location updates.
          * Subscribed strictly to 'patient_{id}' for their own linked patient.
      - Other roles (accountant, crm_executive, lab_tech, delivery_rider, trainee) & unauthenticated:
          * Rejected with close code 4003.
    """

    TRACKING_GROUP = 'tracking'

    async def connect(self):
        user = self.scope.get('user')
        if not user or not user.is_authenticated:
            await self.close(code=4003)
            return

        role_info = await self._get_user_role_info(user)
        self.is_tracking_admin = role_info['is_tracking_admin']
        self.is_field_clinical = role_info['is_field_clinical']
        self.staff_id = role_info['staff_id']
        self.is_family = role_info['is_family']
        self.patient_id = role_info['patient_id']

        if self.is_tracking_admin:
            await self.channel_layer.group_add(self.TRACKING_GROUP, self.channel_name)
            await self.accept()
        elif self.is_field_clinical and self.staff_id:
            self.staff_group = f'staff_{self.staff_id}'
            await self.channel_layer.group_add(self.staff_group, self.channel_name)
            await self.accept()
        elif self.is_family:
            if not self.patient_id:
                await self.close(code=4003)
                return
            self.patient_group = f'patient_{self.patient_id}'
            await self.channel_layer.group_add(self.patient_group, self.channel_name)
            await self.accept()
        else:
            await self.close(code=4003)

    async def disconnect(self, code):
        if getattr(self, 'is_tracking_admin', False):
            await self.channel_layer.group_discard(self.TRACKING_GROUP, self.channel_name)
        elif getattr(self, 'is_field_clinical', False) and getattr(self, 'staff_group', None):
            await self.channel_layer.group_discard(self.staff_group, self.channel_name)
        elif getattr(self, 'is_family', False) and getattr(self, 'patient_group', None):
            await self.channel_layer.group_discard(self.patient_group, self.channel_name)

    async def receive(self, text_data=None, bytes_data=None):
        if not text_data:
            return
        try:
            data = json.loads(text_data)
        except Exception:
            await self.send(text_data=json.dumps({'type': 'error', 'error': 'Invalid JSON'}))
            return

        # Restrict mutation / broadcast permissions
        if not (getattr(self, 'is_tracking_admin', False) or getattr(self, 'is_field_clinical', False)):
            await self.send(text_data=json.dumps({
                'type': 'error',
                'error': 'Permission denied: Family users cannot broadcast location updates.'
            }))
            return

        msg_type = data.get('type')
        if msg_type == 'location_update':
            await self.handle_location_update(data)
        elif msg_type == 'geofence_event':
            await self.handle_geofence_event(data)
        elif msg_type == 'sos':
            await self.handle_sos(data)

    async def handle_location_update(self, data):
        staff_id = data.get('staff_id')
        lat = data.get('lat')
        lng = data.get('lng')
        eta = data.get('eta_minutes')
        booking_id = data.get('booking_id')

        if self.is_field_clinical and not self.is_tracking_admin:
            if staff_id is not None and int(staff_id) != self.staff_id:
                await self.send(text_data=json.dumps({
                    'type': 'error',
                    'error': 'Permission denied: Cannot broadcast location for another staff member.'
                }))
                return
            staff_id = self.staff_id

        if staff_id and lat is not None and lng is not None:
            await self.update_staff_location(staff_id, lat, lng)

        booking_info = await self.resolve_active_booking_info(staff_id, booking_id)
        patient_id = booking_info.get('patient_id')
        resolved_booking_id = booking_info.get('booking_id')
        supervisor_ids = booking_info.get('supervisor_ids') or []

        payload = {
            'type': 'broadcast_location',
            'staff_id': staff_id,
            'booking_id': resolved_booking_id,
            'patient_id': patient_id,
            'lat': lat,
            'lng': lng,
            'eta_minutes': eta,
        }

        # 1. Broadcast to admin/manager global tracking group
        await self.channel_layer.group_send(self.TRACKING_GROUP, payload)

        # 2. Broadcast to staff member's own group and assigned duty supervisor(s)
        if staff_id:
            await self.channel_layer.group_send(f'staff_{staff_id}', payload)
        for sup_id in supervisor_ids:
            if sup_id and sup_id != staff_id:
                await self.channel_layer.group_send(f'staff_{sup_id}', payload)

        # 3. Broadcast to specific patient group so family user receives it
        if patient_id:
            await self.channel_layer.group_send(f'patient_{patient_id}', payload)

    async def handle_geofence_event(self, data):
        if self.is_field_clinical and not self.is_tracking_admin:
            allowed = await self.can_staff_act_for_booking(self.staff_id, data.get('booking_id'))
            if not allowed:
                await self.send(text_data=json.dumps({
                    'type': 'error',
                    'error': 'Permission denied: Cannot broadcast geofence event for another staff member.'
                }))
                return
        event_info = await self.create_geofence_event(data)
        payload = {
            'type': 'broadcast_geofence',
            'event_id': event_info['id'],
            'booking_id': data.get('booking_id'),
            'staff_id': event_info.get('staff_id'),
            'patient_id': event_info['patient_id'],
            'event_type': data.get('event_type'),
            'lat': data.get('lat'),
            'lng': data.get('lng'),
            'timestamp': event_info['timestamp'],
        }
        await self.channel_layer.group_send(self.TRACKING_GROUP, payload)
        if event_info.get('staff_id'):
            await self.channel_layer.group_send(f"staff_{event_info['staff_id']}", payload)
        for sup_id in event_info.get('supervisor_ids') or []:
            if sup_id and sup_id != event_info.get('staff_id'):
                await self.channel_layer.group_send(f"staff_{sup_id}", payload)
        if event_info.get('patient_id'):
            await self.channel_layer.group_send(f"patient_{event_info['patient_id']}", payload)

    async def handle_sos(self, data):
        if self.is_field_clinical and not self.is_tracking_admin:
            req_staff_id = data.get('staff_id')
            if req_staff_id is not None and int(req_staff_id) != self.staff_id:
                await self.send(text_data=json.dumps({
                    'type': 'error',
                    'error': 'Permission denied: Cannot trigger SOS for another staff member.'
                }))
                return
            if data.get('booking_id'):
                allowed = await self.can_staff_act_for_booking(self.staff_id, data.get('booking_id'))
                if not allowed:
                    await self.send(text_data=json.dumps({
                        'type': 'error',
                        'error': 'Permission denied: Booking is not assigned to you.'
                    }))
                    return
            data = {**data, 'staff_id': self.staff_id}
        sos_info = await self.create_sos_event(data)
        payload = {
            'type': 'broadcast_sos',
            'sos_id': sos_info['id'],
            'booking_id': data.get('booking_id'),
            'staff_id': sos_info.get('staff_id') or data.get('staff_id'),
            'patient_id': sos_info.get('patient_id'),
            'lat': data.get('lat'),
            'lng': data.get('lng'),
        }
        await self.channel_layer.group_send(self.TRACKING_GROUP, payload)
        if payload.get('staff_id'):
            await self.channel_layer.group_send(f"staff_{payload['staff_id']}", payload)
        for sup_id in sos_info.get('supervisor_ids') or []:
            if sup_id and sup_id != payload.get('staff_id'):
                await self.channel_layer.group_send(f"staff_{sup_id}", payload)
        if sos_info.get('patient_id'):
            await self.channel_layer.group_send(f"patient_{sos_info['patient_id']}", payload)

    # ── Channel layer message handlers ─────────────────────────────────────

    async def broadcast_location(self, event):
        payload = {k: v for k, v in event.items() if k != 'type'}
        payload['type'] = 'location_update'
        await self.send(text_data=json.dumps(payload))

    async def broadcast_geofence(self, event):
        payload = {k: v for k, v in event.items() if k != 'type'}
        payload['type'] = 'geofence_event'
        await self.send(text_data=json.dumps(payload))

    async def broadcast_sos(self, event):
        payload = {k: v for k, v in event.items() if k != 'type'}
        payload['type'] = 'sos'
        await self.send(text_data=json.dumps(payload))

    async def broadcast_sos_resolve(self, event):
        payload = {k: v for k, v in event.items() if k != 'type'}
        payload['type'] = 'sos_resolved'
        await self.send(text_data=json.dumps(payload))

    # ── DB helpers ──────────────────────────────────────────────────────────

    @database_sync_to_async
    def _get_user_role_info(self, user):
        from homecareOS.permissions import get_user_role, is_family_user
        from tracking.views import TRACKING_ADMIN_ROLES, TRACKING_CLINICAL_ROLES
        base = {
            'is_tracking_admin': False,
            'is_field_clinical': False,
            'staff_id': None,
            'is_family': False,
            'patient_id': None,
        }
        if not user or not user.is_authenticated:
            return base

        role = get_user_role(user)
        staff = getattr(user, 'staffmember', None)

        if user.is_superuser or role in TRACKING_ADMIN_ROLES:
            return {**base, 'is_tracking_admin': True}

        if role in TRACKING_CLINICAL_ROLES and staff and getattr(staff, 'lifecycle_stage', None) != 'trainee':
            return {**base, 'is_field_clinical': True, 'staff_id': staff.id}

        if is_family_user(user):
            patient = getattr(user, 'patient_profile', None)
            return {**base, 'is_family': True, 'patient_id': patient.id if patient else None}

        return base

    @database_sync_to_async
    def can_staff_act_for_booking(self, staff_id, booking_id):
        from bookings.models import Booking
        if not booking_id or not staff_id:
            return False
        return Booking.objects.filter(pk=booking_id, assigned_staff_id=staff_id).exists()

    @database_sync_to_async
    def resolve_active_booking_info(self, staff_id, booking_id=None):
        from bookings.models import Booking
        qs = Booking.objects.values('id', 'patient_id', 'supervisor_id', 'roster_assignment__supervisor_id')
        b = None
        if booking_id:
            b = qs.filter(pk=booking_id).first()
        elif staff_id:
            b = qs.filter(
                assigned_staff_id=staff_id,
                status__in=['en_route', 'in_progress', 'assigned'],
            ).order_by('-scheduled_time').first()
        if b:
            sup_ids = [s for s in (b['supervisor_id'], b['roster_assignment__supervisor_id']) if s]
            return {'booking_id': b['id'], 'patient_id': b['patient_id'], 'supervisor_ids': sup_ids}
        return {'booking_id': None, 'patient_id': None, 'supervisor_ids': []}

    @database_sync_to_async
    def update_staff_location(self, staff_id, lat, lng):
        from staff.models import StaffMember
        from tracking.models import LiveVisit
        StaffMember.objects.filter(pk=staff_id).update(
            current_latitude=lat,
            current_longitude=lng,
        )
        LiveVisit.objects.filter(staff_id=staff_id).update(
            current_latitude=lat,
            current_longitude=lng,
        )

    @database_sync_to_async
    def create_geofence_event(self, data):
        from django.utils import timezone
        from .models import GeofenceEvent
        from bookings.models import Booking
        booking = Booking.objects.select_related('patient', 'assigned_staff', 'roster_assignment').get(pk=data['booking_id'])
        staff = booking.assigned_staff
        event = GeofenceEvent.objects.create(
            booking=booking,
            staff=staff,
            event_type=data['event_type'],
            timestamp=timezone.now(),
            latitude=data['lat'],
            longitude=data['lng'],
        )
        sup_ids = [s for s in (booking.supervisor_id, booking.roster_assignment.supervisor_id if booking.roster_assignment else None) if s]
        return {
            'id': event.id,
            'timestamp': event.timestamp.isoformat(),
            'patient_id': booking.patient_id,
            'staff_id': staff.id if staff else None,
            'supervisor_ids': sup_ids,
        }

    @database_sync_to_async
    def create_sos_event(self, data):
        from .models import SOSEvent
        from bookings.models import Booking
        kwargs = dict(latitude=data['lat'], longitude=data['lng'])
        patient_id = None
        sup_ids = []
        staff_id = data.get('staff_id')
        if data.get('booking_id'):
            kwargs['booking_id'] = data['booking_id']
            booking = Booking.objects.select_related('assigned_staff', 'roster_assignment').get(pk=data['booking_id'])
            kwargs['staff'] = booking.assigned_staff
            staff_id = booking.assigned_staff_id or staff_id
            patient_id = booking.patient_id
            sup_ids = [s for s in (booking.supervisor_id, booking.roster_assignment.supervisor_id if booking.roster_assignment else None) if s]
        elif staff_id:
            kwargs['staff_id'] = staff_id
        sos = SOSEvent.objects.create(**kwargs)
        return {'id': sos.id, 'patient_id': patient_id, 'staff_id': staff_id, 'supervisor_ids': sup_ids}
