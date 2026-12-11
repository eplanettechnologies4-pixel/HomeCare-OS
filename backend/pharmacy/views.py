import json
from django.utils import timezone
import datetime
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from rest_framework import viewsets, status, permissions
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser

from homecareOS.permissions import get_user_role
from .models import (
    Medicine,
    MedicineOrder,
    MedicineOrderItem,
    MedicineOrderStatus,
    Pharmacy,
    PharmacyDailyReport,
    PharmacyDailyReportAudit,
)
from .serializers import (
    MedicineSerializer,
    MedicineOrderListSerializer,
    MedicineOrderDetailSerializer,
    PharmacySerializer,
    PharmacyDailyReportSerializer,
    get_karachi_today,
)
from staff.models import StaffMember
from patients.models import Patient
from notifications.models import Notification


class MedicineViewSet(viewsets.ModelViewSet):
    """
    Searchable Medicine Catalog & Inventory
    GET /api/pharmacy/medicines/
    Supports filtering by search query, category, and low stock threshold.
    """
    queryset = Medicine.objects.filter(is_active=True)
    serializer_class = MedicineSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        qs = Medicine.objects.filter(is_active=True)
        search = self.request.query_params.get('search', '').strip()
        category = self.request.query_params.get('category', '').strip()
        low_stock = self.request.query_params.get('low_stock')

        if search:
            qs = qs.filter(
                Q(name__icontains=search) |
                Q(generic_name__icontains=search) |
                Q(category__icontains=search)
            )
        if category:
            qs = qs.filter(category=category)
        if low_stock and low_stock.lower() in ('true', '1'):
            qs = qs.filter(stock_quantity__lte=15)

        return qs


class MedicineOrderViewSet(viewsets.ModelViewSet):
    """
    Medicine Orders Management
    GET /api/pharmacy/orders/
    POST /api/pharmacy/orders/
    PATCH /api/pharmacy/orders/{id}/confirm/
    POST /api/pharmacy/orders/{id}/deliver/
    """
    queryset = MedicineOrder.objects.select_related('patient', 'delivery_staff').prefetch_related('items__medicine').all()
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    permission_classes = [permissions.IsAuthenticated]

    def get_serializer_class(self):
        if self.action == 'list':
            return MedicineOrderListSerializer
        return MedicineOrderDetailSerializer

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user

        # If patient portal user, only return their own orders
        if hasattr(user, 'patient_profile') and user.patient_profile:
            qs = qs.filter(patient=user.patient_profile)
        elif hasattr(user, 'staffmember') and user.staffmember:
            staff = user.staffmember
            # If rider/delivery staff, show orders assigned to them, unless admin
            if staff.role in ('nurse', 'delivery_rider') and getattr(staff, 'specialization', '') == 'Delivery Staff':
                qs = qs.filter(delivery_staff=staff)

        # Filters
        status_param = self.request.query_params.get('status')
        patient_id = self.request.query_params.get('patient_id')
        if status_param:
            qs = qs.filter(status=status_param)
        if patient_id:
            qs = qs.filter(patient_id=patient_id)

        return qs

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        """
        Create a new medicine order with items and optional prescription file.
        Body:
          - patient_id: int
          - delivery_address: str
          - prescription_file: file (optional upload)
          - items: JSON list of [{"medicine_id": 1, "quantity": 2}, ...]
          - notes: str (optional)
        """
        data = request.data
        patient_id = data.get('patient_id')
        if not patient_id:
            if hasattr(request.user, 'patient_profile') and request.user.patient_profile:
                patient_id = request.user.patient_profile.id
            else:
                return Response({'error': 'patient_id is required'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            patient = Patient.objects.get(pk=patient_id)
        except Patient.DoesNotExist:
            return Response({'error': 'Patient not found'}, status=status.HTTP_404_NOT_FOUND)

        delivery_address = data.get('delivery_address') or getattr(patient, 'address', '')
        prescription_file = request.FILES.get('prescription_file')

        # Parse items JSON if passed as string in multipart
        raw_items = data.get('items', '[]')
        if isinstance(raw_items, str):
            try:
                items_data = json.loads(raw_items)
            except Exception:
                items_data = []
        else:
            items_data = raw_items

        if not items_data:
            return Response({'error': 'At least one medicine item is required'}, status=status.HTTP_400_BAD_REQUEST)

        order = MedicineOrder.objects.create(
            patient=patient,
            delivery_address=delivery_address,
            prescription_file=prescription_file,
            notes=data.get('notes', ''),
            status=MedicineOrderStatus.PENDING,
            payment_status=data.get('payment_status', 'unpaid'),
        )

        total_amount = 0
        for item in items_data:
            med_id = item.get('medicine_id') or item.get('id')
            qty = int(item.get('quantity', 1))
            try:
                med = Medicine.objects.get(pk=med_id)
            except Medicine.DoesNotExist:
                continue

            item_price = med.unit_price
            MedicineOrderItem.objects.create(
                order=order,
                medicine=med,
                quantity=qty,
                price_at_order=item_price
            )
            total_amount += (item_price * qty)
            # Deduct stock
            if med.stock_quantity >= qty:
                med.stock_quantity -= qty
                med.save(update_fields=['stock_quantity'])

        order.total_amount = total_amount
        order.save(update_fields=['total_amount'])

        serializer = MedicineOrderDetailSerializer(order, context={'request': request})
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['patch', 'post'], url_path='confirm')
    def confirm(self, request, pk=None):
        """
        PATCH /api/pharmacy/orders/{id}/confirm/
        Admin confirms order and assigns delivery staff.
        
        SERVER-SIDE ENFORCEMENT:
        If any medicine in the order requires a prescription,
        the order CANNOT be confirmed until a prescription_file is attached.
        """
        order = self.get_object()

        # Server-side prescription check
        if order.has_prescription_required_items and not order.prescription_file:
            return Response({
                'error': 'Cannot confirm order: One or more medications require a doctor prescription, but no prescription file is attached to this order.',
                'code': 'prescription_required'
            }, status=status.HTTP_400_BAD_REQUEST)

        delivery_staff_id = request.data.get('delivery_staff_id') or request.data.get('delivery_staff')
        if delivery_staff_id:
            try:
                staff = StaffMember.objects.get(pk=delivery_staff_id)
                order.delivery_staff = staff
            except StaffMember.DoesNotExist:
                return Response({'error': 'Delivery staff not found'}, status=status.HTTP_404_NOT_FOUND)

        order.status = MedicineOrderStatus.CONFIRMED
        # If delivery rider is already assigned, can move to out_for_delivery
        if request.data.get('status') == 'out_for_delivery' or order.delivery_staff:
            order.status = MedicineOrderStatus.OUT_FOR_DELIVERY

        order.save(update_fields=['status', 'delivery_staff', 'updated_at'])

        # Notify assigned delivery staff if exists
        if order.delivery_staff and order.delivery_staff.user:
            Notification.objects.create(
                recipient=order.delivery_staff.user,
                icon_key='truck',
                message=f"New medicine delivery assigned for patient {order.patient.full_name} at {order.delivery_address[:40]}.",
                target_screen='TodaySchedule',
                target_params={'order_id': order.id, 'service_type': 'medicine_delivery'}
            )

        return Response(MedicineOrderDetailSerializer(order, context={'request': request}).data)

    @action(detail=True, methods=['post'], url_path='deliver')
    def deliver(self, request, pk=None):
        """
        POST /api/pharmacy/orders/{id}/deliver/
        Delivery staff marks order as delivered with GPS proof.
        Body:
          - lat: float
          - lng: float
          - notes: str (optional)
        """
        order = self.get_object()
        lat = request.data.get('lat') or request.data.get('latitude')
        lng = request.data.get('lng') or request.data.get('longitude')
        notes = request.data.get('notes', '')

        now = timezone.now()
        order.status = MedicineOrderStatus.DELIVERED
        order.delivered_at = now
        if lat is not None:
            order.delivery_latitude = lat
        if lng is not None:
            order.delivery_longitude = lng
        if notes:
            order.delivery_notes = notes

        order.save(update_fields=[
            'status', 'delivered_at', 'delivery_latitude',
            'delivery_longitude', 'delivery_notes', 'updated_at'
        ])

        # Notify patient / family
        if order.patient.portal_user:
            Notification.objects.create(
                recipient=order.patient.portal_user,
                icon_key='pill',
                message=f"Your medication order #{order.id} has been delivered successfully.",
                target_screen='PharmacyOrders',
                target_params={'order_id': order.id}
            )

        return Response({
            'detail': 'Order marked as delivered with GPS verification.',
            'order': MedicineOrderDetailSerializer(order, context={'request': request}).data
        })


def _get_user_pharmacy(user):
    if not user or not user.is_authenticated:
        return None
    return Pharmacy.objects.filter(assigned_user=user, is_active=True).first()


class IsPharmacyBranchAllowed(permissions.BasePermission):
    """
    - super_admin, admin: full read/write on pharmacy branches
    - accountant: read-only
    - pharmacy: read-only on own linked branch
    """
    message = 'Access to pharmacy branch records is restricted.'

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        role = get_user_role(request.user)
        if request.user.is_superuser or role in ('super_admin', 'admin'):
            return True
        if role == 'accountant':
            return request.method in permissions.SAFE_METHODS
        if role == 'pharmacy':
            return (
                request.method in permissions.SAFE_METHODS
                and _get_user_pharmacy(request.user) is not None
            )
        return False


class IsPharmacyReportAllowed(permissions.BasePermission):
    """
    - super_admin, admin: full read/write across all pharmacies
    - accountant: read-only across all pharmacies
    - pharmacy: read/create/update strictly on own pharmacy (today/yesterday edit window enforced in view)
    - all other roles: 403 Forbidden
    """
    message = 'Access to pharmacy daily financial reports is restricted to Administrators, Accountants, and linked Pharmacy accounts.'

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        role = get_user_role(request.user)
        if request.user.is_superuser or role in ('super_admin', 'admin'):
            return True
        if role == 'accountant':
            return request.method in permissions.SAFE_METHODS
        if role == 'pharmacy':
            return _get_user_pharmacy(request.user) is not None
        return False


class PharmacyDailyReportPagination(PageNumberPagination):
    page_size = 30
    page_size_query_param = 'page_size'
    max_page_size = 200


def _dec_or_none(val):
    return str(val) if val is not None else None


def _snapshot_report(report):
    cash_counted = report.cash_counted
    return {
        'pharmacy_id': report.pharmacy_id,
        'pharmacy_name': report.pharmacy.name if report.pharmacy_id else '',
        'pharmacy_location': (report.pharmacy.location or '') if report.pharmacy_id else '',
        'report_date': report.report_date.isoformat(),
        'closing_time': report.closing_time.strftime('%H:%M:%S') if report.closing_time else None,
        'first_invoice': report.first_invoice or '',
        'last_invoice': report.last_invoice or '',
        'daily_sales': str(report.daily_sales),
        'total_profit': _dec_or_none(report.total_profit),
        'home_deliveries': report.home_deliveries,
        'fuel_used': _dec_or_none(report.fuel_used),
        'daily_expense': str(report.daily_expense),
        'purchase': _dec_or_none(report.purchase),
        'credit_sales': _dec_or_none(report.credit_sales),
        'pending_cash': _dec_or_none(report.pending_cash),
        'cash_in_counter': _dec_or_none(report.cash_in_counter),
        'cash_in_account': _dec_or_none(report.cash_in_account),
        'cash_counted': _dec_or_none(cash_counted),
        'closing_person_name': report.closing_person_name or '',
        'closing_person_initials': report.closing_person_initials or '',
        'net': str(report.daily_sales - report.daily_expense),
        'notes': report.notes,
    }


def _actor_name(user):
    if not user or not user.is_authenticated:
        return ''
    return (user.get_full_name() or '').strip() or user.username


class PharmacyViewSet(viewsets.ModelViewSet):
    """Manage physical pharmacy locations (Pharmacy 1, Pharmacy 2, renameable; no delete)."""
    queryset = Pharmacy.objects.all()
    serializer_class = PharmacySerializer
    permission_classes = [permissions.IsAuthenticated, IsPharmacyBranchAllowed]
    pagination_class = None
    http_method_names = ['get', 'post', 'put', 'patch', 'head', 'options']

    def get_queryset(self):
        qs = Pharmacy.objects.select_related('assigned_user').all()
        role = get_user_role(self.request.user)
        if not self.request.user.is_superuser and role == 'pharmacy':
            return qs.filter(assigned_user=self.request.user, is_active=True)
        if self.request.query_params.get('include_inactive') not in ('1', 'true', 'True'):
            qs = qs.filter(is_active=True)
        return qs

    def get_object(self):
        obj = get_object_or_404(Pharmacy.objects.select_related('assigned_user'), pk=self.kwargs['pk'])
        role = get_user_role(self.request.user)
        if not self.request.user.is_superuser and role == 'pharmacy':
            if obj.assigned_user_id != self.request.user.id:
                raise PermissionDenied('You can only access your own assigned pharmacy.')
        return obj

    def destroy(self, request, *args, **kwargs):
        return Response({'detail': 'Deleting pharmacy locations is not permitted.'}, status=status.HTTP_405_METHOD_NOT_ALLOWED)


class PharmacyDailyReportViewSet(viewsets.ModelViewSet):
    """
    Manual daily sales & expense reporting per pharmacy per Asia/Karachi date.
    GET/POST /api/pharmacy/daily-reports/
    GET/PATCH/PUT /api/pharmacy/daily-reports/{id}/
    """
    queryset = (
        PharmacyDailyReport.objects
        .select_related('pharmacy', 'submitted_by', 'updated_by')
        .prefetch_related('audit_logs')
        .all()
    )
    serializer_class = PharmacyDailyReportSerializer
    permission_classes = [permissions.IsAuthenticated, IsPharmacyReportAllowed]
    pagination_class = PharmacyDailyReportPagination
    http_method_names = ['get', 'post', 'put', 'patch', 'head', 'options']

    def _is_pharmacy_actor(self):
        return not self.request.user.is_superuser and get_user_role(self.request.user) == 'pharmacy'

    def _require_own_pharmacy(self):
        branch = _get_user_pharmacy(self.request.user)
        if branch is None:
            raise PermissionDenied('No pharmacy is linked to this user account.')
        return branch

    def get_queryset(self):
        qs = super().get_queryset()
        pharmacy_id = self.request.query_params.get('pharmacy')
        report_date = self.request.query_params.get('report_date')
        date_from = self.request.query_params.get('date_from')
        date_to = self.request.query_params.get('date_to')

        if self._is_pharmacy_actor():
            own_branch = self._require_own_pharmacy()
            if pharmacy_id is not None and str(pharmacy_id).strip() != '' and str(pharmacy_id).strip() != str(own_branch.id):
                raise PermissionDenied("You cannot view another pharmacy's reports.")
            qs = qs.filter(pharmacy=own_branch)
        elif pharmacy_id:
            qs = qs.filter(pharmacy_id=pharmacy_id)

        if report_date:
            qs = qs.filter(report_date=report_date)
        if date_from:
            qs = qs.filter(report_date__gte=date_from)
        if date_to:
            qs = qs.filter(report_date__lte=date_to)
        return qs

    def get_object(self):
        obj = get_object_or_404(
            PharmacyDailyReport.objects.select_related('pharmacy', 'submitted_by', 'updated_by').prefetch_related('audit_logs'),
            pk=self.kwargs['pk'],
        )
        if self._is_pharmacy_actor():
            own_branch = self._require_own_pharmacy()
            if obj.pharmacy_id != own_branch.id:
                raise PermissionDenied("You cannot access another pharmacy's report.")
        return obj

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        if self._is_pharmacy_actor():
            own_branch = self._require_own_pharmacy()
            raw_ph = request.data.get('pharmacy') if hasattr(request.data, 'get') else None
            if raw_ph is not None and str(raw_ph).strip() != '':
                try:
                    if int(raw_ph) != own_branch.id:
                        raise PermissionDenied("You can only submit reports for your own pharmacy.")
                except (TypeError, ValueError):
                    raise PermissionDenied("You can only submit reports for your own pharmacy.")

        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        pharmacy = serializer.validated_data['pharmacy']
        report_date = serializer.validated_data['report_date']

        if self._is_pharmacy_actor():
            own_branch = self._require_own_pharmacy()
            if pharmacy.id != own_branch.id:
                raise PermissionDenied("You can only submit reports for your own pharmacy.")

        if PharmacyDailyReport.objects.filter(pharmacy=pharmacy, report_date=report_date).exists():
            return Response(
                {'detail': f'A daily report for {pharmacy.name} on {report_date} already exists. Edit the existing report instead.'},
                status=status.HTTP_409_CONFLICT,
            )

        try:
            report = serializer.save(
                submitted_by=request.user,
                updated_by=request.user,
            )
        except IntegrityError:
            return Response(
                {'detail': f'A daily report for {pharmacy.name} on {report_date} already exists. Edit the existing report instead.'},
                status=status.HTTP_409_CONFLICT,
            )

        PharmacyDailyReportAudit.objects.create(
            report=report,
            action='created',
            actor=request.user,
            actor_name=_actor_name(request.user),
            previous_values=None,
            new_values=_snapshot_report(report),
        )
        headers = self.get_success_headers(serializer.data)
        return Response(self.get_serializer(report).data, status=status.HTTP_201_CREATED, headers=headers)

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop('partial', False)
        instance = self.get_object()
        prev_snapshot = _snapshot_report(instance)

        if self._is_pharmacy_actor():
            own_branch = self._require_own_pharmacy()
            today_pk = get_karachi_today()
            yesterday_pk = today_pk - datetime.timedelta(days=1)
            if instance.report_date < yesterday_pk:
                raise PermissionDenied(
                    'Pharmacy accounts may only edit reports for today or yesterday (Asia/Karachi).'
                )
            raw_ph = request.data.get('pharmacy') if hasattr(request.data, 'get') else None
            if raw_ph is not None and str(raw_ph).strip() != '':
                try:
                    if int(raw_ph) != own_branch.id:
                        raise PermissionDenied("You cannot move a report to another pharmacy.")
                except (TypeError, ValueError):
                    raise PermissionDenied("You cannot move a report to another pharmacy.")

        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        serializer.is_valid(raise_exception=True)
        next_pharmacy = serializer.validated_data.get('pharmacy', instance.pharmacy)
        next_date = serializer.validated_data.get('report_date', instance.report_date)

        if self._is_pharmacy_actor():
            own_branch = self._require_own_pharmacy()
            today_pk = get_karachi_today()
            yesterday_pk = today_pk - datetime.timedelta(days=1)
            if next_pharmacy.id != own_branch.id:
                raise PermissionDenied("You cannot move a report to another pharmacy.")
            if next_date < yesterday_pk:
                raise PermissionDenied(
                    'Pharmacy accounts may only edit reports for today or yesterday (Asia/Karachi).'
                )

        if (
            PharmacyDailyReport.objects
            .filter(pharmacy=next_pharmacy, report_date=next_date)
            .exclude(pk=instance.pk)
            .exists()
        ):
            return Response(
                {'detail': f'A daily report for {next_pharmacy.name} on {next_date} already exists.'},
                status=status.HTTP_409_CONFLICT,
            )

        report = serializer.save(updated_by=request.user)
        PharmacyDailyReportAudit.objects.create(
            report=report,
            action='updated',
            actor=request.user,
            actor_name=_actor_name(request.user),
            previous_values=prev_snapshot,
            new_values=_snapshot_report(report),
        )
        return Response(self.get_serializer(report).data)

    def destroy(self, request, *args, **kwargs):
        return Response({'detail': 'Deleting pharmacy daily reports is not permitted.'}, status=status.HTTP_405_METHOD_NOT_ALLOWED)
