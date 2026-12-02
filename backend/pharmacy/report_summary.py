"""
Pharmacy Reports Summary Endpoint
=================================
GET /api/pharmacy/report-summary/?group=day|week|month|all&from=YYYY-MM-DD&to=YYYY-MM-DD&pharmacy=<id>

- Uses Asia/Karachi calendar dates.
- Weeks run Monday (weekday=0) through Sunday (weekday=6).
- Uses exact Decimal arithmetic serialized as 2-decimal strings (no floats).
- Unsubmitted days are represented as submitted=False with null amounts (never 0.00),
  and averages divide strictly by submitted report days.
- Permissions: admin, super_admin, accountant -> 200; pharmacy & all other roles -> 403; anon -> 401.
"""
import calendar
import datetime
import logging
from decimal import Decimal

from django.conf import settings
from django.db.models import Count, Min, Sum
from django.db.models.functions import Coalesce, TruncMonth, TruncWeek
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from homecareOS.permissions import get_user_role
from .models import Pharmacy, PharmacyDailyReport
from .serializers import get_karachi_today

logger = logging.getLogger(__name__)

VALID_GROUPS = ('day', 'week', 'month', 'all')
MAX_DAILY_RANGE_DAYS = 366


def _fmt_dec(val):
    return f"{Decimal(val).quantize(Decimal('0.01')):.2f}"


def _avg_dec(total, count):
    if not count:
        return None
    return _fmt_dec(Decimal(total) / Decimal(count))


def _subtract_months(first_of_month, months):
    year = first_of_month.year
    month = first_of_month.month - months
    while month <= 0:
        month += 12
        year -= 1
    return datetime.date(year, month, 1)


def _format_week_label(week_start, week_end):
    return (
        f"{week_start.strftime('%a')} {week_start.day} {week_start.strftime('%b')} "
        f"to {week_end.strftime('%a')} {week_end.day} {week_end.strftime('%b')}"
    )


def _to_date(val):
    if isinstance(val, datetime.datetime):
        return val.date()
    return val


class IsPharmacySummaryAllowed(permissions.BasePermission):
    message = 'Access to pharmacy report summaries is restricted to Administrators and Accountants.'

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        if request.user.is_superuser:
            return True
        return get_user_role(request.user) in ('super_admin', 'admin', 'accountant')


class PharmacyReportSummaryView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsPharmacySummaryAllowed]

    def get(self, request):
        group = (request.query_params.get('group') or 'day').strip().lower()
        if group not in VALID_GROUPS:
            return Response(
                {'detail': f"Invalid group '{group}'. Expected one of: day, week, month, all."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        raw_pharmacy = (request.query_params.get('pharmacy') or '').strip()
        pharmacy_id = None
        if raw_pharmacy and raw_pharmacy.lower() != 'all':
            try:
                pharmacy_id = int(raw_pharmacy)
            except (TypeError, ValueError):
                return Response(
                    {'detail': "Invalid 'pharmacy' parameter; expected an integer ID."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        pharmacies_qs = Pharmacy.objects.filter(is_active=True).order_by('id')
        if pharmacy_id is not None:
            pharmacies_qs = pharmacies_qs.filter(pk=pharmacy_id)
        pharmacies = list(pharmacies_qs.values('id', 'name'))
        if pharmacy_id is not None and not pharmacies:
            return Response(
                {'detail': f'Active pharmacy with ID {pharmacy_id} was not found.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        today_pk = get_karachi_today()
        raw_from = (request.query_params.get('from') or '').strip()
        raw_to = (request.query_params.get('to') or '').strip()

        try:
            to_date = datetime.date.fromisoformat(raw_to) if raw_to else today_pk
        except ValueError:
            return Response(
                {'detail': "Invalid 'to' date format. Expected YYYY-MM-DD."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if raw_from:
            try:
                from_date = datetime.date.fromisoformat(raw_from)
            except ValueError:
                return Response(
                    {'detail': "Invalid 'from' date format. Expected YYYY-MM-DD."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
        else:
            if group == 'day':
                from_date = to_date - datetime.timedelta(days=29)
            elif group == 'week':
                current_monday = to_date - datetime.timedelta(days=to_date.weekday())
                from_date = current_monday - datetime.timedelta(weeks=11)
            elif group == 'month':
                from_date = _subtract_months(to_date.replace(day=1), 11)
            else:
                earliest = PharmacyDailyReport.objects.filter(
                    pharmacy_id__in=[p['id'] for p in pharmacies],
                    report_date__lte=to_date,
                ).aggregate(min_date=Min('report_date'))['min_date']
                from_date = earliest or to_date

        if from_date > to_date:
            return Response(
                {'detail': "'from' date must be on or before 'to' date."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        range_days = (to_date - from_date).days + 1
        if group == 'day' and range_days > MAX_DAILY_RANGE_DAYS:
            return Response(
                {'detail': f'Daily range cannot exceed {MAX_DAILY_RANGE_DAYS} days.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            payload = self._build_summary(
                group=group,
                from_date=from_date,
                to_date=to_date,
                range_days=range_days,
                pharmacies=pharmacies,
            )
            return Response(payload)
        except Exception as exc:
            logger.exception('Failed to compute pharmacy report summary')
            err_payload = {
                'available': False,
                'group': group,
                'from': from_date.isoformat(),
                'to': to_date.isoformat(),
                'pharmacies': pharmacies,
                'buckets': [],
            }
            if getattr(settings, 'DEBUG', False):
                err_payload['reason'] = f'{exc.__class__.__name__}: {exc}'
            return Response(err_payload, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    def _build_summary(self, *, group, from_date, to_date, range_days, pharmacies):
        pharmacy_ids = [p['id'] for p in pharmacies]
        base_qs = PharmacyDailyReport.objects.filter(
            pharmacy_id__in=pharmacy_ids,
            report_date__gte=from_date,
            report_date__lte=to_date,
        )

        # Single grouped SQL aggregate query per mode (no N+1 loops)
        if group == 'day':
            agg_rows = list(
                base_qs.values('report_date', 'pharmacy_id')
                .annotate(
                    sales=Coalesce(Sum('daily_sales'), Decimal('0.00')),
                    expense=Coalesce(Sum('daily_expense'), Decimal('0.00')),
                    days_submitted=Count('id'),
                )
                .order_by('-report_date', 'pharmacy_id')
            )
            key_fn = lambda row: _to_date(row['report_date'])
        elif group == 'week':
            agg_rows = list(
                base_qs.annotate(bucket_start=TruncWeek('report_date'))
                .values('bucket_start', 'pharmacy_id')
                .annotate(
                    sales=Coalesce(Sum('daily_sales'), Decimal('0.00')),
                    expense=Coalesce(Sum('daily_expense'), Decimal('0.00')),
                    days_submitted=Count('id'),
                )
                .order_by('-bucket_start', 'pharmacy_id')
            )
            key_fn = lambda row: _to_date(row['bucket_start'])
        elif group == 'month':
            agg_rows = list(
                base_qs.annotate(bucket_start=TruncMonth('report_date'))
                .values('bucket_start', 'pharmacy_id')
                .annotate(
                    sales=Coalesce(Sum('daily_sales'), Decimal('0.00')),
                    expense=Coalesce(Sum('daily_expense'), Decimal('0.00')),
                    days_submitted=Count('id'),
                )
                .order_by('-bucket_start', 'pharmacy_id')
            )
            key_fn = lambda row: _to_date(row['bucket_start'])
        else:
            agg_rows = list(
                base_qs.values('pharmacy_id').annotate(
                    sales=Coalesce(Sum('daily_sales'), Decimal('0.00')),
                    expense=Coalesce(Sum('daily_expense'), Decimal('0.00')),
                    days_submitted=Count('id'),
                )
            )
            key_fn = lambda row: 'all'

        grouped = {}
        for row in agg_rows:
            b_key = key_fn(row)
            grouped.setdefault(b_key, {})[row['pharmacy_id']] = {
                'sales': Decimal(row['sales']),
                'expense': Decimal(row['expense']),
                'days_submitted': int(row['days_submitted'] or 0),
            }

        sorted_keys = sorted(grouped.keys(), reverse=True) if group != 'all' else (['all'] if grouped else [])

        # Accumulate exact range totals across submitted days only
        range_ph_totals = {
            p['id']: {'sales': Decimal('0.00'), 'expense': Decimal('0.00'), 'days_submitted': 0}
            for p in pharmacies
        }
        buckets = []

        for b_key in sorted_keys:
            if group == 'day':
                b_start = b_key
                b_end = b_key
                period_key = b_key.isoformat()
                label = b_key.isoformat()
            elif group == 'week':
                b_start = b_key - datetime.timedelta(days=b_key.weekday())
                b_end = b_start + datetime.timedelta(days=6)
                period_key = b_start.isoformat()
                label = _format_week_label(b_start, b_end)
            elif group == 'month':
                b_start = b_key.replace(day=1)
                last_dom = calendar.monthrange(b_start.year, b_start.month)[1]
                b_end = b_start.replace(day=last_dom)
                period_key = b_start.strftime('%Y-%m')
                label = b_start.strftime('%B %Y')
            else:
                b_start = from_date
                b_end = to_date
                period_key = 'all'
                label = 'All time'

            clamped_start = max(from_date, b_start)
            clamped_end = min(to_date, b_end)
            days_expected = max(1, (clamped_end - clamped_start).days + 1)

            ph_map = grouped[b_key]
            per_pharmacy = []
            by_pharmacy = {}
            comb_sales = Decimal('0.00')
            comb_expense = Decimal('0.00')
            reports_submitted = 0
            max_days_submitted_in_bucket = 0

            for ph in pharmacies:
                pid = ph['id']
                entry = ph_map.get(pid)
                if entry is None:
                    if group == 'day':
                        ph_row = {
                            'pharmacy_id': pid,
                            'pharmacy_name': ph['name'],
                            'submitted': False,
                            'sales': None,
                            'expense': None,
                            'net': None,
                            'days_submitted': 0,
                            'days_expected': 1,
                        }
                    else:
                        ph_row = {
                            'pharmacy_id': pid,
                            'pharmacy_name': ph['name'],
                            'submitted': False,
                            'sales': '0.00',
                            'expense': '0.00',
                            'net': '0.00',
                            'days_submitted': 0,
                            'days_expected': days_expected,
                        }
                else:
                    s_dec = entry['sales']
                    e_dec = entry['expense']
                    n_dec = s_dec - e_dec
                    d_sub = entry['days_submitted']
                    comb_sales += s_dec
                    comb_expense += e_dec
                    reports_submitted += d_sub
                    if d_sub > max_days_submitted_in_bucket:
                        max_days_submitted_in_bucket = d_sub

                    range_ph_totals[pid]['sales'] += s_dec
                    range_ph_totals[pid]['expense'] += e_dec
                    range_ph_totals[pid]['days_submitted'] += d_sub

                    ph_row = {
                        'pharmacy_id': pid,
                        'pharmacy_name': ph['name'],
                        'submitted': d_sub > 0,
                        'sales': _fmt_dec(s_dec),
                        'expense': _fmt_dec(e_dec),
                        'net': _fmt_dec(n_dec),
                        'days_submitted': d_sub,
                        'days_expected': days_expected,
                    }
                per_pharmacy.append(ph_row)
                by_pharmacy[str(pid)] = ph_row

            buckets.append({
                'period': period_key,
                'label': label,
                'start_date': clamped_start.isoformat(),
                'end_date': clamped_end.isoformat(),
                'days_expected': days_expected,
                'days_submitted': max_days_submitted_in_bucket,
                'reports_submitted': reports_submitted,
                'reports_expected': days_expected * len(pharmacies),
                'per_pharmacy': per_pharmacy,
                'by_pharmacy': by_pharmacy,
                'combined': {
                    'sales': _fmt_dec(comb_sales),
                    'expense': _fmt_dec(comb_expense),
                    'net': _fmt_dec(comb_sales - comb_expense),
                    'reports_submitted': reports_submitted,
                    'reports_expected': days_expected * len(pharmacies),
                },
            })

        total_comb_sales = Decimal('0.00')
        total_comb_expense = Decimal('0.00')
        total_reports_submitted = 0
        totals_per_pharmacy = []

        for ph in pharmacies:
            pid = ph['id']
            t = range_ph_totals[pid]
            s_dec = t['sales']
            e_dec = t['expense']
            n_dec = s_dec - e_dec
            d_sub = t['days_submitted']
            total_comb_sales += s_dec
            total_comb_expense += e_dec
            total_reports_submitted += d_sub
            totals_per_pharmacy.append({
                'pharmacy_id': pid,
                'pharmacy_name': ph['name'],
                'sales': _fmt_dec(s_dec),
                'expense': _fmt_dec(e_dec),
                'net': _fmt_dec(n_dec),
                'days_submitted': d_sub,
                'days_expected': range_days,
                'avg_daily_sales': _avg_dec(s_dec, d_sub),
                'avg_daily_expense': _avg_dec(e_dec, d_sub),
                'avg_daily_net': _avg_dec(n_dec, d_sub),
            })

        total_comb_net = total_comb_sales - total_comb_expense
        return {
            'available': True,
            'timezone': getattr(settings, 'OFFICE_TIMEZONE', 'Asia/Karachi'),
            'group': group,
            'week_starts_on': 'Monday',
            'from': from_date.isoformat(),
            'to': to_date.isoformat(),
            'days_expected': range_days,
            'pharmacies': [{'id': p['id'], 'name': p['name']} for p in pharmacies],
            'buckets': buckets,
            'totals': {
                'per_pharmacy': totals_per_pharmacy,
                'combined': {
                    'sales': _fmt_dec(total_comb_sales),
                    'expense': _fmt_dec(total_comb_expense),
                    'net': _fmt_dec(total_comb_net),
                    'reports_submitted': total_reports_submitted,
                    'reports_expected': range_days * len(pharmacies),
                    'avg_report_sales': _avg_dec(total_comb_sales, total_reports_submitted),
                    'avg_report_expense': _avg_dec(total_comb_expense, total_reports_submitted),
                    'avg_report_net': _avg_dec(total_comb_net, total_reports_submitted),
                },
            },
        }

