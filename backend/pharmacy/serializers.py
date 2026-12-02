from zoneinfo import ZoneInfo
from django.conf import settings
from django.utils import timezone
from rest_framework import serializers
from .models import (
    Medicine,
    MedicineOrder,
    MedicineOrderItem,
    Pharmacy,
    PharmacyDailyReport,
    PharmacyDailyReportAudit,
)
from patients.serializers import PatientSummarySerializer
from staff.serializers import StaffSummarySerializer
from documents.signed_media import SignedMediaFileField


class MedicineSerializer(serializers.ModelSerializer):
    category_display = serializers.CharField(source='get_category_display', read_only=True)
    is_low_stock = serializers.SerializerMethodField()

    class Meta:
        model = Medicine
        fields = [
            'id', 'name', 'generic_name', 'requires_prescription',
            'unit_price', 'stock_quantity', 'category', 'category_display',
            'dosage_form', 'strength', 'manufacturer', 'is_active',
            'is_low_stock', 'created_at', 'updated_at'
        ]

    def get_is_low_stock(self, obj):
        return obj.stock_quantity <= 15


class MedicineOrderItemSerializer(serializers.ModelSerializer):
    medicine_name = serializers.CharField(source='medicine.name', read_only=True)
    generic_name = serializers.CharField(source='medicine.generic_name', read_only=True)
    requires_prescription = serializers.BooleanField(source='medicine.requires_prescription', read_only=True)
    subtotal = serializers.SerializerMethodField()

    class Meta:
        model = MedicineOrderItem
        fields = [
            'id', 'medicine', 'medicine_name', 'generic_name',
            'requires_prescription', 'quantity', 'price_at_order', 'subtotal'
        ]

    def get_subtotal(self, obj):
        return obj.quantity * obj.price_at_order


class MedicineOrderListSerializer(serializers.ModelSerializer):
    patient_name = serializers.CharField(source='patient.full_name', read_only=True)
    patient_mr = serializers.CharField(source='patient.mr_number', read_only=True)
    delivery_staff_name = serializers.CharField(source='delivery_staff.full_name', read_only=True)
    status_display = serializers.CharField(source='get_status_display', read_only=True)
    payment_status_display = serializers.CharField(source='get_payment_status_display', read_only=True)
    items_count = serializers.IntegerField(source='items.count', read_only=True)
    requires_prescription = serializers.SerializerMethodField()
    prescription_file = SignedMediaFileField(required=False, allow_null=True)

    class Meta:
        model = MedicineOrder
        fields = [
            'id', 'patient', 'patient_name', 'patient_mr',
            'prescription_file', 'status', 'status_display',
            'delivery_address', 'delivery_staff', 'delivery_staff_name',
            'total_amount', 'payment_status', 'payment_status_display',
            'items_count', 'requires_prescription',
            'delivered_at', 'delivery_latitude', 'delivery_longitude',
            'created_at'
        ]

    def get_requires_prescription(self, obj):
        return obj.has_prescription_required_items


class MedicineOrderDetailSerializer(serializers.ModelSerializer):
    patient = PatientSummarySerializer(read_only=True)
    delivery_staff = StaffSummarySerializer(read_only=True)
    items = MedicineOrderItemSerializer(many=True, read_only=True)
    status_display = serializers.CharField(source='get_status_display', read_only=True)
    payment_status_display = serializers.CharField(source='get_payment_status_display', read_only=True)
    has_rx_items = serializers.SerializerMethodField()
    prescription_file = SignedMediaFileField(required=False, allow_null=True)

    class Meta:
        model = MedicineOrder
        fields = [
            'id', 'patient', 'prescription_file', 'status', 'status_display',
            'delivery_address', 'delivery_staff',
            'total_amount', 'payment_status', 'payment_status_display',
            'delivery_latitude', 'delivery_longitude', 'delivered_at', 'delivery_notes',
            'notes', 'items', 'has_rx_items', 'created_at', 'updated_at'
        ]

    def get_has_rx_items(self, obj):
        return obj.has_prescription_required_items


def get_karachi_today():
    tz_name = getattr(settings, 'OFFICE_TIMEZONE', 'Asia/Karachi')
    try:
        tz = ZoneInfo(tz_name)
    except Exception:
        tz = timezone.get_current_timezone()
    return timezone.now().astimezone(tz).date()


class PharmacySerializer(serializers.ModelSerializer):
    assigned_username = serializers.CharField(source='assigned_user.username', read_only=True)

    class Meta:
        model = Pharmacy
        fields = ['id', 'name', 'assigned_user', 'assigned_username', 'is_active', 'created_at', 'updated_at']
        read_only_fields = ['id', 'assigned_user', 'assigned_username', 'created_at', 'updated_at']

    def validate_name(self, value):
        cleaned = (value or '').strip()
        if not cleaned:
            raise serializers.ValidationError('Pharmacy name cannot be empty.')
        return cleaned


class PharmacyDailyReportAuditSerializer(serializers.ModelSerializer):
    class Meta:
        model = PharmacyDailyReportAudit
        fields = [
            'id', 'action', 'actor', 'actor_name',
            'previous_values', 'new_values', 'created_at',
        ]
        read_only_fields = fields


class PharmacyDailyReportSerializer(serializers.ModelSerializer):
    pharmacy_name = serializers.CharField(source='pharmacy.name', read_only=True)
    net = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)
    submitted_by_name = serializers.SerializerMethodField()
    updated_by_name = serializers.SerializerMethodField()
    report_date = serializers.DateField(required=False)
    audit_logs = PharmacyDailyReportAuditSerializer(many=True, read_only=True)

    class Meta:
        model = PharmacyDailyReport
        fields = [
            'id', 'pharmacy', 'pharmacy_name', 'report_date',
            'daily_sales', 'daily_expense', 'net', 'notes',
            'submitted_by', 'submitted_by_name',
            'updated_by', 'updated_by_name',
            'created_at', 'updated_at', 'audit_logs',
        ]
        read_only_fields = [
            'id', 'pharmacy_name', 'net',
            'submitted_by', 'submitted_by_name',
            'updated_by', 'updated_by_name',
            'created_at', 'updated_at', 'audit_logs',
        ]
        validators = []  # Handle duplicate (pharmacy, report_date) explicitly with 409 Conflict

    def _display_user(self, user):
        if not user:
            return ''
        return (user.get_full_name() or '').strip() or user.username

    def get_submitted_by_name(self, obj):
        return self._display_user(obj.submitted_by)

    def get_updated_by_name(self, obj):
        return self._display_user(obj.updated_by)

    def validate_report_date(self, value):
        today_pk = get_karachi_today()
        if value > today_pk:
            raise serializers.ValidationError('Report date cannot be in the future (Asia/Karachi).')
        return value

    def validate_daily_sales(self, value):
        if value < 0:
            raise serializers.ValidationError('Daily sales cannot be negative.')
        return value

    def validate_daily_expense(self, value):
        if value < 0:
            raise serializers.ValidationError('Daily expense cannot be negative.')
        return value

    def validate(self, attrs):
        if not self.instance and 'report_date' not in attrs:
            attrs['report_date'] = get_karachi_today()
        return attrs

    def to_internal_value(self, data):
        request = self.context.get('request')
        if request and hasattr(data, 'copy'):
            from homecareOS.permissions import get_user_role
            if get_user_role(request.user) == 'pharmacy' and 'pharmacy' not in data:
                branch = getattr(request.user, 'pharmacy_branch', None)
                if branch is not None:
                    data = data.copy()
                    data['pharmacy'] = branch.id
        return super().to_internal_value(data)
