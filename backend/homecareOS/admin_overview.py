"""
Admin / Super Admin Overview Summary Endpoint
=============================================
GET /api/dashboard/admin-overview/?period=month|today

Computes the 7 plain report boxes in Asia/Karachi timezone using aggregate ORM
queries (constant query count, no N+1 loops).
Strictly restricted to `admin` and `super_admin` (plus superuser).
"""
import datetime
import logging
from decimal import Decimal
from zoneinfo import ZoneInfo

from django.conf import settings
from django.db.models import Count, Exists, OuterRef, Q, Sum
from django.db.models.functions import Coalesce
from django.utils import timezone
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from billing.models import Invoice
from bookings.models import Booking, BookingStatus, CareType
from crm.models import Lead, LeadStage
from equipment.models import EquipmentRental, EquipmentRentalStatus
from homecareOS.permissions import get_user_role
from lab.models import LabOrder, LabOrderStatus, LabReport
from patients.models import Patient
from pharmacy.models import Pharmacy, PharmacyDailyReport

logger = logging.getLogger(__name__)


def _box_error_payload(exc):
    """Return explicit unavailable box payload; include short reason only when DEBUG=True."""
    payload = {'available': False}
    if getattr(settings, 'DEBUG', False):
        payload['reason'] = f'{exc.__class__.__name__}: {exc}'
    return payload


def get_karachi_bounds(now=None):
    tz_name = getattr(settings, 'OFFICE_TIMEZONE', 'Asia/Karachi')
    try:
        karachi_tz = ZoneInfo(tz_name)
    except Exception:
        karachi_tz = timezone.get_current_timezone()

    ref_now = (now or timezone.now()).astimezone(karachi_tz)
    today_pk = ref_now.date()
    today_start_pk = timezone.make_aware(datetime.datetime.combine(today_pk, datetime.time.min), karachi_tz)
    tomorrow_start_pk = today_start_pk + datetime.timedelta(days=1)

    month_start_date = today_pk.replace(day=1)
    month_start_pk = timezone.make_aware(datetime.datetime.combine(month_start_date, datetime.time.min), karachi_tz)
    next_month_date = (month_start_date + datetime.timedelta(days=32)).replace(day=1)
    next_month_start_pk = timezone.make_aware(datetime.datetime.combine(next_month_date, datetime.time.min), karachi_tz)

    return {
        'timezone': tz_name,
        'today_pk': today_pk,
        'today_start_pk': today_start_pk,
        'tomorrow_start_pk': tomorrow_start_pk,
        'month_start_date': month_start_date,
        'month_start_pk': month_start_pk,
        'next_month_start_pk': next_month_start_pk,
    }


class IsStrictAdminOverview(permissions.BasePermission):
    message = 'Admin Overview is restricted strictly to Administrators and Super Administrators.'

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        if request.user.is_superuser:
            return True
        return get_user_role(request.user) in ('super_admin', 'admin')


def _box_admitted_patients(bounds):
    try:
        lt_booking = Exists(
            Booking.objects.filter(
                patient_id=OuterRef('pk'),
                care_type=CareType.LONG_TERM,
            ).exclude(status=BookingStatus.CANCELLED)
        )
        total_admitted = (
            Patient.objects.filter(is_active=True)
            .filter(Q(care_type=CareType.LONG_TERM) | lt_booking)
            .count()
        )
        on_active_roster_today = (
            Patient.objects.filter(
                is_active=True,
                roster_assignments__date=bounds['today_pk'],
                roster_assignments__is_off=False,
            )
            .distinct()
            .count()
        )
        return {
            'available': True,
            'total_admitted': total_admitted,
            'on_active_roster_today': on_active_roster_today,
        }
    except Exception as exc:
        logger.exception('Failed to compute admitted_patients overview box')
        return _box_error_payload(exc)


def _box_short_term_and_visits(bounds):
    try:
        seven_days_start_pk = bounds['today_start_pk'] - datetime.timedelta(days=6)
        thirty_days_start_pk = bounds['today_start_pk'] - datetime.timedelta(days=29)
        agg = Booking.objects.aggregate(
            short_term_today=Count(
                'id',
                filter=Q(
                    care_type=CareType.SHORT_TERM,
                    scheduled_time__gte=bounds['today_start_pk'],
                    scheduled_time__lt=bounds['tomorrow_start_pk'],
                )
                & ~Q(status=BookingStatus.CANCELLED),
            ),
            short_term_7_days=Count(
                'id',
                filter=Q(
                    care_type=CareType.SHORT_TERM,
                    scheduled_time__gte=seven_days_start_pk,
                    scheduled_time__lt=bounds['tomorrow_start_pk'],
                )
                & ~Q(status=BookingStatus.CANCELLED),
            ),
            short_term_30_days=Count(
                'id',
                filter=Q(
                    care_type=CareType.SHORT_TERM,
                    scheduled_time__gte=thirty_days_start_pk,
                    scheduled_time__lt=bounds['tomorrow_start_pk'],
                )
                & ~Q(status=BookingStatus.CANCELLED),
            ),
            short_term_this_month=Count(
                'id',
                filter=Q(
                    care_type=CareType.SHORT_TERM,
                    scheduled_time__gte=bounds['month_start_pk'],
                    scheduled_time__lt=bounds['next_month_start_pk'],
                )
                & ~Q(status=BookingStatus.CANCELLED),
            ),
            active_total=Count('id', filter=Q(status=BookingStatus.IN_PROGRESS)),
            active_long_term=Count(
                'id',
                filter=Q(status=BookingStatus.IN_PROGRESS, care_type=CareType.LONG_TERM),
            ),
            active_short_term=Count(
                'id',
                filter=Q(status=BookingStatus.IN_PROGRESS)
                & (Q(care_type=CareType.SHORT_TERM) | Q(care_type__isnull=True)),
            ),
        )
        return {
            'available': True,
            'short_term_today': agg['short_term_today'] or 0,
            'short_term_7_days': agg['short_term_7_days'] or 0,
            'short_term_30_days': agg['short_term_30_days'] or 0,
            'short_term_this_month': agg['short_term_this_month'] or 0,
            'active_visits_total': agg['active_total'] or 0,
            'active_long_term': agg['active_long_term'] or 0,
            'active_short_term': agg['active_short_term'] or 0,
        }
    except Exception as exc:
        logger.exception('Failed to compute short_term_and_visits overview box')
        return _box_error_payload(exc)


def _box_pharmacy(bounds):
    try:
        pharmacies = list(
            Pharmacy.objects.filter(is_active=True).order_by('id').values('id', 'name', 'location')
        )
        reports_today = {
            r['pharmacy_id']: r
            for r in PharmacyDailyReport.objects.filter(
                report_date=bounds['today_pk'],
                pharmacy__is_active=True,
            ).values(
                'id', 'pharmacy_id', 'daily_sales', 'daily_expense',
                'total_profit', 'notes', 'updated_at',
            )
        }

        combined_sales = Decimal('0.00')
        combined_expense = Decimal('0.00')
        combined_profit = Decimal('0.00')
        has_any_profit = False
        entered_count = 0
        branches = []

        for ph in pharmacies:
            rep = reports_today.get(ph['id'])
            if rep is not None:
                entered_count += 1
                sales = Decimal(rep['daily_sales'])
                expense = Decimal(rep['daily_expense'])
                combined_sales += sales
                combined_expense += expense
                raw_profit = rep.get('total_profit')
                if raw_profit is not None:
                    has_any_profit = True
                    profit_val = Decimal(raw_profit)
                    combined_profit += profit_val
                    profit_out = float(profit_val)
                else:
                    profit_out = None
                branches.append({
                    'pharmacy_id': ph['id'],
                    'pharmacy_name': ph['name'],
                    'pharmacy_location': ph.get('location') or '',
                    'has_report_today': True,
                    'report_id': rep['id'],
                    'report_date': bounds['today_pk'].isoformat(),
                    'daily_sales': float(sales),
                    'daily_expense': float(expense),
                    'total_profit': profit_out,
                    'net': float(sales - expense),
                    'notes': rep['notes'] or '',
                    'updated_at': rep['updated_at'].isoformat() if rep['updated_at'] else None,
                })
            else:
                branches.append({
                    'pharmacy_id': ph['id'],
                    'pharmacy_name': ph['name'],
                    'pharmacy_location': ph.get('location') or '',
                    'has_report_today': False,
                    'report_id': None,
                    'report_date': bounds['today_pk'].isoformat(),
                    'daily_sales': None,
                    'daily_expense': None,
                    'total_profit': None,
                    'net': None,
                    'notes': '',
                    'updated_at': None,
                })

        return {
            'available': True,
            'report_date': bounds['today_pk'].isoformat(),
            'total_pharmacies': len(pharmacies),
            'entered_count': entered_count,
            'combined_sales': float(combined_sales),
            'combined_expense': float(combined_expense),
            'combined_net': float(combined_sales - combined_expense),
            'combined_profit': float(combined_profit) if has_any_profit else None,
            'branches': branches,
        }
    except Exception as exc:
        logger.exception('Failed to compute pharmacy overview box')
        return _box_error_payload(exc)


def _box_equipment_rentals():
    try:
        agg = EquipmentRental.objects.aggregate(
            active_out=Count(
                'id',
                filter=Q(
                    status__in=[
                        EquipmentRentalStatus.DELIVERED,
                        EquipmentRentalStatus.ACTIVE,
                        EquipmentRentalStatus.PICKUP_PENDING,
                    ]
                ),
            ),
            requested_count=Count('id', filter=Q(status=EquipmentRentalStatus.REQUESTED)),
            pickup_pending_count=Count('id', filter=Q(status=EquipmentRentalStatus.PICKUP_PENDING)),
        )
        return {
            'available': True,
            'active_out': agg['active_out'] or 0,
            'requested_count': agg['requested_count'] or 0,
            'pickup_pending_count': agg['pickup_pending_count'] or 0,
        }
    except Exception as exc:
        logger.exception('Failed to compute equipment_rentals overview box')
        return _box_error_payload(exc)


def _box_revenue(bounds, period):
    """
    Net Revenue = Home-care collected + Pharmacy sales - Pharmacy expense.
    Home-care billing/collection uses billing.Invoice (total & amount_paid),
    excluding 'draft' and 'waived' invoices, filtered by Invoice.issued_date
    within the Asia/Karachi period.
    """
    try:
        is_today = period == 'today'
        start_date = bounds['today_pk'] if is_today else bounds['month_start_date']
        end_date = bounds['today_pk']

        hc_agg = (
            Invoice.objects.filter(issued_date__gte=start_date, issued_date__lte=end_date)
            .exclude(status__in=['draft', 'waived'])
            .aggregate(
                billed=Coalesce(Sum('total'), Decimal('0.00')),
                collected=Coalesce(Sum('amount_paid'), Decimal('0.00')),
            )
        )
        ph_agg = PharmacyDailyReport.objects.filter(
            report_date__gte=start_date,
            report_date__lte=end_date,
        ).aggregate(
            sales=Coalesce(Sum('daily_sales'), Decimal('0.00')),
            expense=Coalesce(Sum('daily_expense'), Decimal('0.00')),
        )

        homecare_billed = Decimal(hc_agg['billed'] or Decimal('0.00'))
        homecare_collected = Decimal(hc_agg['collected'] or Decimal('0.00'))
        pharmacy_sales = Decimal(ph_agg['sales'] or Decimal('0.00'))
        pharmacy_expense = Decimal(ph_agg['expense'] or Decimal('0.00'))
        net_revenue = homecare_collected + pharmacy_sales - pharmacy_expense

        return {
            'available': True,
            'period': 'today' if is_today else 'month',
            'period_start': start_date.isoformat(),
            'period_end': end_date.isoformat(),
            'homecare_billed': float(homecare_billed),
            'homecare_collected': float(homecare_collected),
            'pharmacy_sales': float(pharmacy_sales),
            'pharmacy_expense': float(pharmacy_expense),
            'net_revenue': float(net_revenue),
        }
    except Exception as exc:
        logger.exception('Failed to compute revenue overview box')
        return _box_error_payload(exc)


def _box_lab(bounds):
    try:
        today_valid_reports = LabReport.objects.filter(
            is_entered_in_error=False,
            uploaded_at__gte=bounds['today_start_pk'],
            uploaded_at__lt=bounds['tomorrow_start_pk'],
        )
        reports_today_count = today_valid_reports.count()
        has_today_report = Exists(
            today_valid_reports.filter(lab_order_id=OuterRef('pk'))
        )
        order_agg = LabOrder.objects.aggregate(
            pending_orders=Count(
                'id',
                filter=Q(
                    status__in=[
                        LabOrderStatus.REQUESTED,
                        LabOrderStatus.COLLECTOR_ASSIGNED,
                        LabOrderStatus.SAMPLE_COLLECTED,
                        LabOrderStatus.PROCESSING,
                    ]
                ),
            ),
            ready_orders_without_today_report=Count(
                'id',
                filter=Q(
                    status__in=[LabOrderStatus.REPORT_READY, LabOrderStatus.DELIVERED],
                    updated_at__gte=bounds['today_start_pk'],
                    updated_at__lt=bounds['tomorrow_start_pk'],
                )
                & ~has_today_report,
            ),
        )
        return {
            'available': True,
            'pending_orders': order_agg['pending_orders'] or 0,
            'reports_ready_today': reports_today_count + (order_agg['ready_orders_without_today_report'] or 0),
        }
    except Exception as exc:
        logger.exception('Failed to compute lab overview box')
        return _box_error_payload(exc)


def _box_crm(bounds):
    try:
        agg = Lead.objects.aggregate(
            new_this_month=Count(
                'id',
                filter=Q(
                    created_at__gte=bounds['month_start_pk'],
                    created_at__lt=bounds['next_month_start_pk'],
                ),
            ),
            open_leads=Count(
                'id',
                filter=Q(stage__in=[LeadStage.NEW_LEAD, LeadStage.CONTACTED, LeadStage.FOLLOW_UP]),
            ),
            converted_this_month=Count(
                'id',
                filter=Q(
                    stage=LeadStage.CONVERTED,
                    updated_at__gte=bounds['month_start_pk'],
                    updated_at__lt=bounds['next_month_start_pk'],
                ),
            ),
        )
        return {
            'available': True,
            'new_this_month': agg['new_this_month'] or 0,
            'open_leads': agg['open_leads'] or 0,
            'converted_this_month': agg['converted_this_month'] or 0,
        }
    except Exception as exc:
        logger.exception('Failed to compute crm overview box')
        return _box_error_payload(exc)


class AdminOverviewView(APIView):
    """GET /api/dashboard/admin-overview/?period=month|today"""
    permission_classes = [permissions.IsAuthenticated, IsStrictAdminOverview]

    def get(self, request):
        period = (request.query_params.get('period') or 'month').strip().lower()
        if period not in ('month', 'today'):
            return Response(
                {'detail': "Invalid period. Expected 'month' or 'today'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        bounds = get_karachi_bounds()
        return Response({
            'generated_at': timezone.now().isoformat(),
            'timezone': bounds['timezone'],
            'today': bounds['today_pk'].isoformat(),
            'month_start': bounds['month_start_date'].isoformat(),
            'period': period,
            'boxes': {
                'admitted_patients': _box_admitted_patients(bounds),
                'short_term_and_visits': _box_short_term_and_visits(bounds),
                'pharmacy': _box_pharmacy(bounds),
                'equipment_rentals': _box_equipment_rentals(),
                'revenue': _box_revenue(bounds, period),
                'lab': _box_lab(bounds),
                'crm': _box_crm(bounds),
            },
        })

