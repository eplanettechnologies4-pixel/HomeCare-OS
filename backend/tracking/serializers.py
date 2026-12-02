from rest_framework import serializers
from bookings.models import CareType, infer_booking_care_type
from .models import GeofenceEvent, SOSEvent, AlertRule, LiveVisit


class GeofenceEventSerializer(serializers.ModelSerializer):
    staff_name = serializers.CharField(source='staff.full_name', read_only=True)
    patient_name = serializers.CharField(source='booking.patient.full_name', read_only=True)
    event_type_display = serializers.CharField(source='get_event_type_display', read_only=True)
    visit_duration_minutes = serializers.ReadOnlyField()

    class Meta:
        model = GeofenceEvent
        fields = '__all__'


class SOSEventSerializer(serializers.ModelSerializer):
    staff_name = serializers.CharField(source='staff.full_name', read_only=True)
    patient_name = serializers.CharField(source='booking.patient.full_name', read_only=True)
    status_display = serializers.CharField(source='get_status_display', read_only=True)

    class Meta:
        model = SOSEvent
        fields = '__all__'


class AlertRuleSerializer(serializers.ModelSerializer):
    class Meta:
        model = AlertRule
        fields = '__all__'


class LiveVisitSerializer(serializers.ModelSerializer):
    staff_name = serializers.CharField(source='staff.full_name', read_only=True)
    staff_role = serializers.CharField(source='staff.role', read_only=True)
    staff_photo = serializers.ImageField(source='staff.photo', read_only=True)
    patient_name = serializers.CharField(source='booking.patient.full_name', read_only=True)
    booking_status = serializers.CharField(source='booking.status', read_only=True)
    scheduled_time = serializers.DateTimeField(source='booking.scheduled_time', read_only=True)
    patient_address = serializers.CharField(source='booking.address', read_only=True)
    patient_lat = serializers.DecimalField(source='booking.latitude', max_digits=9, decimal_places=6, read_only=True)
    patient_lng = serializers.DecimalField(source='booking.longitude', max_digits=9, decimal_places=6, read_only=True)
    service_type = serializers.CharField(source='booking.service_type', read_only=True)
    service_type_display = serializers.CharField(source='booking.get_service_type_display', read_only=True)
    actual_start_time = serializers.DateTimeField(source='booking.actual_start_time', read_only=True)
    care_type = serializers.SerializerMethodField()
    care_type_display = serializers.SerializerMethodField()
    patient_initials = serializers.SerializerMethodField()
    is_stale = serializers.SerializerMethodField()

    class Meta:
        model = LiveVisit
        fields = '__all__'

    def get_care_type(self, obj):
        booking = getattr(obj, 'booking', None)
        if not booking:
            return CareType.SHORT_TERM
        return booking.care_type or infer_booking_care_type(
            booking.service_type, booking.shift_frequency, booking.roster_assignment_id
        )

    def get_care_type_display(self, obj):
        return CareType.LONG_TERM.label if self.get_care_type(obj) == CareType.LONG_TERM else CareType.SHORT_TERM.label

    def get_patient_initials(self, obj):
        patient = getattr(getattr(obj, 'booking', None), 'patient', None)
        if not patient:
            return ''
        parts = [p for p in (getattr(patient, 'first_name', ''), getattr(patient, 'last_name', '')) if p]
        if not parts:
            full = getattr(patient, 'full_name', '') or ''
            parts = [w for w in full.split() if w]
        initials = [w[0].upper() for w in parts if w]
        return '. '.join(initials) + '.' if initials else ''

    def get_is_stale(self, obj):
        from django.utils import timezone
        ping_time = obj.last_ping_at or obj.last_update
        if not ping_time:
            return True
        return (timezone.now() - ping_time).total_seconds() > 120
