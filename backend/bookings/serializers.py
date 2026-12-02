from rest_framework import serializers
from django.utils import timezone
from .models import Booking, ServiceCatalogItem, ShortTermServiceNote
from patients.serializers import PatientSummarySerializer
from documents.signed_media import SignedMediaFileField
from staff.serializers import StaffSummarySerializer

CATEGORY_DISPLAY_MAP = {
    'doctors': 'Doctors',
    'short_service': 'Nursing Short Term',
    'nursing_short_term': 'Nursing Short Term',
    'long_term': 'Nursing Long Term',
    'nursing_long_term': 'Nursing Long Term',
    'physiotherapy': 'Physiotherapy',
    'psychology': 'Psychology',
    'lab': 'Lab',
    'lab_test': 'Lab',
    'pharmacy': 'Pharmacy',
    'medicine_delivery': 'Pharmacy',
    'equipment_rental': 'Equipment Rental',
    'nutrition': 'Nutrition',
    'baby_sitter': 'Baby Sitter',
}


class BookingListSerializer(serializers.ModelSerializer):
    patient_id = serializers.IntegerField(read_only=True)
    patient_name = serializers.CharField(source='patient.full_name', read_only=True)
    patient_mr = serializers.CharField(source='patient.mr_number', read_only=True)
    patient_phone = serializers.CharField(source='patient.phone', read_only=True)
    patient_care_type = serializers.CharField(source='patient.care_type', read_only=True)
    patient_has_clinical_records = serializers.SerializerMethodField()
    service_notes_count = serializers.SerializerMethodField()
    visit_checkin_time = serializers.SerializerMethodField()
    visit_checkout_time = serializers.SerializerMethodField()
    visit_verified = serializers.SerializerMethodField()
    patient_source = serializers.CharField(source='patient.source', read_only=True)
    patient_source_display = serializers.CharField(source='patient.get_source_display', read_only=True)
    staff_name = serializers.CharField(source='assigned_staff.full_name', read_only=True)
    staff_employee_id = serializers.CharField(source='assigned_staff.employee_id', read_only=True)
    staff_designation = serializers.SerializerMethodField()
    backup_staff_name = serializers.CharField(source='backup_staff.full_name', read_only=True)
    backup_staff_employee_id = serializers.CharField(source='backup_staff.employee_id', read_only=True)
    backup_staff_designation = serializers.SerializerMethodField()
    supervisor_name = serializers.CharField(source='supervisor.full_name', read_only=True)
    buddy_staff_name = serializers.CharField(source='buddy_staff.full_name', read_only=True)
    service_type_display = serializers.CharField(source='get_service_type_display', read_only=True)
    care_type_display = serializers.CharField(source='get_care_type_display', read_only=True)
    service_mode_display = serializers.CharField(source='get_service_mode_display', read_only=True)
    provider_level_display = serializers.CharField(source='get_provider_level_display', read_only=True)
    shift_role_display = serializers.CharField(source='get_shift_role_display', read_only=True)
    rental_period_display = serializers.CharField(source='get_rental_period_display', read_only=True)
    shift_duration_display = serializers.CharField(source='get_shift_duration_display', read_only=True)
    shift_frequency_display = serializers.CharField(source='get_shift_frequency_display', read_only=True)
    status_display = serializers.CharField(source='get_status_display', read_only=True)
    payment_status_display = serializers.CharField(source='get_payment_status_display', read_only=True)
    transport_mode_display = serializers.CharField(source='get_transport_mode_display', read_only=True)

    def get_staff_designation(self, obj):
        if not obj.assigned_staff:
            return None
        role = obj.assigned_staff.get_role_display()
        spec = obj.assigned_staff.specialization
        return f"{role} ({spec})" if spec else role

    def get_backup_staff_designation(self, obj):
        if not obj.backup_staff:
            return None
        role = obj.backup_staff.get_role_display()
        spec = obj.backup_staff.specialization
        return f"{role} ({spec})" if spec else role

    def get_patient_has_clinical_records(self, obj):
        crmap = self.context.get('clinical_records_map')
        if crmap is not None:
            return bool(crmap.get(obj.patient_id))
        from patients.scoping import get_clinical_records_map_for_patients
        return bool(get_clinical_records_map_for_patients([obj.patient_id]).get(obj.patient_id))

    def get_service_notes_count(self, obj):
        cnt_map = self.context.get('service_notes_count_map')
        if cnt_map is not None:
            return int(cnt_map.get(obj.id, 0))
        return obj.service_notes.count()

    def _visit_info(self, obj):
        vmap = self.context.get('visit_info_map')
        if vmap is not None:
            return vmap.get(obj.id)
        nv = obj.nurse_visits.order_by('-checkin_time').first()
        if not nv:
            return None
        return {
            'checkin_time': nv.checkin_time.isoformat() if nv.checkin_time else None,
            'checkout_time': nv.checkout_time.isoformat() if nv.checkout_time else None,
            'checkin_verified': bool(nv.checkin_verified),
        }

    def get_visit_checkin_time(self, obj):
        info = self._visit_info(obj)
        return info['checkin_time'] if info else None

    def get_visit_checkout_time(self, obj):
        info = self._visit_info(obj)
        return info['checkout_time'] if info else None

    def get_visit_verified(self, obj):
        info = self._visit_info(obj)
        return info['checkin_verified'] if info else None

    class Meta:
        model = Booking
        fields = [
            'id', 'reference_code',
            # Patient Intake Required & Optional
            'patient_id', 'patient_name', 'patient_mr', 'patient_phone',
            'patient_care_type', 'patient_has_clinical_records',
            'service_notes_count', 'visit_checkin_time', 'visit_checkout_time', 'visit_verified',
            'patient_source', 'patient_source_display',
            'patient_age', 'patient_dob',
            'emergency_contact_name', 'emergency_contact_phone', 'email',
            'address', 'latitude', 'longitude',
            'diagnosis', 'allergies', 'has_prescription', 'consult_doctor_needed',
            'service_type', 'service_type_display',
            'care_type', 'care_type_display',
            'requested_item', 'service_mode', 'service_mode_display',
            'provider_level', 'provider_level_display', 'shift_role', 'shift_role_display',
            'rental_period', 'rental_period_display', 'estimated_price',
            'scheduled_time', 'actual_start_time', 'actual_end_time',
            'shift_duration', 'shift_duration_display',
            'shift_frequency', 'shift_frequency_display',
            'payment_method', 'payment_status', 'payment_status_display',
            'gender_preference', 'consultant_name', 'consultant_details', 'notes',
            # Assignment Required
            'staff_name', 'staff_employee_id', 'staff_designation',
            'backup_staff_name', 'backup_staff_employee_id', 'backup_staff_designation',
            'supervisor', 'supervisor_name',
            'buddy_staff', 'buddy_staff_name',
            'transport_driver_name', 'transport_driver_phone', 'transport_pickup_time',
            'transport_needed', 'transport_mode', 'transport_mode_display', 'transport_notes',
            'care_manager_name', 'clinical_requirements', 'assigned_on',
            'status', 'status_display',
            # Financials
            'amount', 'amount_paid', 'balance_due',
            'recurring_days', 'recurrence_end_date', 'parent_booking',
            'created_at',
        ]

    def to_representation(self, instance):
        data = super().to_representation(instance)
        return _mask_booking_clinical_fields(self.context.get('request'), instance, data)


def _mask_booking_clinical_fields(request, instance, data):
    user = getattr(request, 'user', None)
    if not user or not user.is_authenticated or not getattr(instance, 'patient_id', None):
        return data
    from staff.pin_service import is_patient_unlocked_for_user
    unlocked, _ = is_patient_unlocked_for_user(user, instance.patient_id)
    data['is_file_locked'] = not unlocked
    if not unlocked:
        for field in ('diagnosis', 'allergies', 'clinical_requirements', 'notes', 'consultant_details'):
            if field in data:
                data[field] = 'Locked — Enter Duty PIN' if field in ('diagnosis', 'clinical_requirements') else ''
        if isinstance(data.get('patient'), dict):
            for p_field in ('primary_diagnosis', 'allergies'):
                if p_field in data['patient']:
                    data['patient'][p_field] = 'Locked — Enter Duty PIN' if p_field == 'primary_diagnosis' else ''
    return data


class BookingDetailSerializer(serializers.ModelSerializer):
    patient = PatientSummarySerializer(read_only=True)
    assigned_staff = StaffSummarySerializer(read_only=True)
    backup_staff = StaffSummarySerializer(read_only=True)
    supervisor = StaffSummarySerializer(read_only=True)
    buddy_staff = StaffSummarySerializer(read_only=True)
    prescription_attachment = SignedMediaFileField(required=False, allow_null=True)
    patient_id = serializers.PrimaryKeyRelatedField(
        queryset=__import__('patients').models.Patient.objects.all(),
        source='patient', write_only=True
    )
    assigned_staff_id = serializers.PrimaryKeyRelatedField(
        queryset=__import__('staff').models.StaffMember.objects.all(),
        source='assigned_staff', write_only=True, required=False, allow_null=True
    )
    backup_staff_id = serializers.PrimaryKeyRelatedField(
        queryset=__import__('staff').models.StaffMember.objects.all(),
        source='backup_staff', write_only=True, required=False, allow_null=True
    )
    supervisor_id = serializers.PrimaryKeyRelatedField(
        queryset=__import__('staff').models.StaffMember.objects.all(),
        source='supervisor', write_only=True, required=False, allow_null=True
    )
    buddy_staff_id = serializers.PrimaryKeyRelatedField(
        queryset=__import__('staff').models.StaffMember.objects.all(),
        source='buddy_staff', write_only=True, required=False, allow_null=True
    )
    duration_minutes = serializers.ReadOnlyField()
    balance_due = serializers.ReadOnlyField()
    service_type_display = serializers.CharField(source='get_service_type_display', read_only=True)
    care_type_display = serializers.CharField(source='get_care_type_display', read_only=True)
    service_mode_display = serializers.CharField(source='get_service_mode_display', read_only=True)
    provider_level_display = serializers.CharField(source='get_provider_level_display', read_only=True)
    shift_role_display = serializers.CharField(source='get_shift_role_display', read_only=True)
    rental_period_display = serializers.CharField(source='get_rental_period_display', read_only=True)
    shift_duration_display = serializers.CharField(source='get_shift_duration_display', read_only=True)
    shift_frequency_display = serializers.CharField(source='get_shift_frequency_display', read_only=True)
    status_display = serializers.CharField(source='get_status_display', read_only=True)
    payment_status_display = serializers.CharField(source='get_payment_status_display', read_only=True)
    transport_mode_display = serializers.CharField(source='get_transport_mode_display', read_only=True)

    class Meta:
        model = Booking
        fields = '__all__'

    def validate(self, attrs):
        for field in ('assigned_staff', 'buddy_staff', 'backup_staff', 'supervisor'):
            staff = attrs.get(field)
            if staff and getattr(staff, 'lifecycle_stage', None) == 'trainee':
                raise serializers.ValidationError({
                    field: f"Staff member {staff.full_name} is currently a Trainee and cannot be assigned to bookings or duty."
                })
        return attrs

    def to_representation(self, instance):
        data = super().to_representation(instance)
        return _mask_booking_clinical_fields(self.context.get('request'), instance, data)


class ServiceCatalogItemSerializer(serializers.ModelSerializer):
    category_display = serializers.SerializerMethodField()

    class Meta:
        model = ServiceCatalogItem
        fields = [
            'id', 'category', 'category_display', 'name', 'caption',
            'price_min', 'price_max', 'price_text', 'sort_order',
            'is_active', 'created_at', 'updated_at',
        ]

    def get_category_display(self, obj):
        return CATEGORY_DISPLAY_MAP.get(obj.category, obj.category.replace('_', ' ').title())


class PublicServiceCatalogItemSerializer(serializers.ModelSerializer):
    category_display = serializers.SerializerMethodField()

    class Meta:
        model = ServiceCatalogItem
        fields = [
            'id', 'category', 'category_display', 'name', 'caption',
            'price_min', 'price_max', 'price_text',
        ]

    def get_category_display(self, obj):
        return CATEGORY_DISPLAY_MAP.get(obj.category, obj.category.replace('_', ' ').title())


class ShortTermServiceNoteSerializer(serializers.ModelSerializer):
    performed_by_name = serializers.SerializerMethodField()
    booking_reference = serializers.CharField(source='booking.reference_code', read_only=True)

    class Meta:
        model = ShortTermServiceNote
        fields = [
            'id', 'booking', 'booking_reference', 'service_given', 'item_or_medicine',
            'dose', 'site_or_remarks', 'performed_by', 'performed_by_name',
            'performed_at', 'corrects', 'created_at',
        ]
        read_only_fields = ['id', 'booking', 'booking_reference', 'performed_by', 'performed_by_name', 'created_at']

    def get_performed_by_name(self, obj):
        if not obj.performed_by:
            return ''
        return obj.performed_by.get_full_name() or obj.performed_by.username

    def validate_service_given(self, value):
        cleaned = (value or '').strip()
        if not cleaned:
            raise serializers.ValidationError('service_given is required.')
        return cleaned

    def validate_performed_at(self, value):
        if value and value > timezone.now():
            raise serializers.ValidationError('performed_at cannot be in the future.')
        return value

    def validate_corrects(self, value):
        booking = self.context.get('booking')
        if value is not None and booking is not None and value.booking_id != booking.id:
            raise serializers.ValidationError('corrects note must belong to the same booking.')
        return value


