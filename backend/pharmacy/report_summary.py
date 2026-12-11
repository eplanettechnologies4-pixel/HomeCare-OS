"""
Pharmacy Reports Summary Endpoint
=================================
GET /api/pharmacy/report-summary/?group=day|week|month|all&from=YYYY-MM-DD&to=YYYY-MM-DD&pharmacy=<id>

- Uses Asia/Karachi calendar dates.
- Weeks run Monday (weekday=0) through Sunday (weekday=6).
- Uses exact Decimal arithmetic serialized as 2-decimal strings (no floats).
- Flow metrics (sales, expense, net, total_profit, home_deliveries, fuel_used,
  purchase, credit_sales) are SUMMED per pharmacy and combined within each bucket.
- End-of-day balance snapshots (pending_cash, cash_in_counter, cash_in_account,
  and cash_counted = counter + account) are NEVER summed across days: inside
  each bucket (and overall range), each pharmacy carries the value and date
  (`latest_balance_date`) of its LATEST submitted report inside that bucket;
  the `combined` object sums at most one latest balance per pharmacy.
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


def _fmt_dec_or_none(val):
    if val is None:
        return None
    return _fmt_dec(val)


def _add_opt_dec(acc, val):
    if val is None:
        return acc
    return (acc if acc is not None else Decimal('0.00')) + Decimal(val)


def _add_opt_int(acc, val):
    if val is None:
        return acc
    return (acc if acc is not None else 0) + int(val)


def _sum_opt_pair(a, b):
    if a is None and b is None:
        return None
    return (Decimal(a) if a is not None else Decimal('0.00')) + (Decimal(b) if b is not None else Decimal('0.00'))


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
        pharmacies = list(pharmacies_qs.values('id', 'name', 'location'))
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
        flow_annotations = {
            'sales': Coalesce(Sum('daily_sales'), Decimal('0.00')),
            'expense': Coalesce(Sum('daily_expense'), Decimal('0.00')),
            'total_profit': Sum('total_profit'),
            'home_deliveries': Sum('home_deliveries'),
            'fuel_used': Sum('fuel_used'),
            'purchase': Sum('purchase'),
            'credit_sales': Sum('credit_sales'),
            'days_submitted': Count('id'),
        }
        if group == 'day':
            agg_rows = list(
                base_qs.values('report_date', 'pharmacy_id')
                .annotate(**flow_annotations)
                .order_by('-report_date', 'pharmacy_id')
            )
            key_fn = lambda row: _to_date(row['report_date'])
        elif group == 'week':
            agg_rows = list(
                base_qs.annotate(bucket_start=TruncWeek('report_date'))
                .values('bucket_start', 'pharmacy_id')
                .annotate(**flow_annotations)
                .order_by('-bucket_start', 'pharmacy_id')
            )
            key_fn = lambda row: _to_date(row['bucket_start'])
        elif group == 'month':
            agg_rows = list(
                base_qs.annotate(bucket_start=TruncMonth('report_date'))
                .values('bucket_start', 'pharmacy_id')
                .annotate(**flow_annotations)
                .order_by('-bucket_start', 'pharmacy_id')
            )
            key_fn = lambda row: _to_date(row['bucket_start'])
        else:
            agg_rows = list(
                base_qs.values('pharmacy_id').annotate(**flow_annotations)
            )
            key_fn = lambda row: 'all'

        # Single ordered query for end-of-day balance snapshots (pending_cash, cash_in_counter,
        # cash_in_account). Ordered newest first so the first seen row per (bucket, pharmacy) and
        # per (range, pharmacy) IS the latest report inside that bucket/range — never summed across days.
        balance_rows = list(
            base_qs.order_by('-report_date', '-id').values(
                'pharmacy_id',
                'report_date',
                'pending_cash',
                'cash_in_counter',
                'cash_in_account',
            )
        )
        latest_bal_by_bucket = {}
        latest_bal_by_pharmacy = {}

        for brow in balance_rows:
            pid = brow['pharmacy_id']
            r_date = _to_date(brow['report_date'])
            if group == 'day':
                b_key = r_date
            elif group == 'week':
                b_key = r_date - datetime.timedelta(days=r_date.weekday())
            elif group == 'month':
                b_key = r_date.replace(day=1)
            else:
                b_key = 'all'

            snap = {
                'report_date': r_date.isoformat(),
                'pending_cash': brow['pending_cash'],
                'cash_in_counter': brow['cash_in_counter'],
                'cash_in_account': brow['cash_in_account'],
                'cash_counted': _sum_opt_pair(brow['cash_in_counter'], brow['cash_in_account']),
            }
            if (b_key, pid) not in latest_bal_by_bucket:
                latest_bal_by_bucket[(b_key, pid)] = snap
            if pid not in latest_bal_by_pharmacy:
                latest_bal_by_pharmacy[pid] = snap

        grouped = {}
        for row in agg_rows:
            b_key = key_fn(row)
            grouped.setdefault(b_key, {})[row['pharmacy_id']] = {
                'sales': Decimal(row['sales']),
                'expense': Decimal(row['expense']),
                'total_profit': Decimal(row['total_profit']) if row['total_profit'] is not None else None,
                'home_deliveries': int(row['home_deliveries']) if row['home_deliveries'] is not None else None,
                'fuel_used': Decimal(row['fuel_used']) if row['fuel_used'] is not None else None,
                'purchase': Decimal(row['purchase']) if row['purchase'] is not None else None,
                'credit_sales': Decimal(row['credit_sales']) if row['credit_sales'] is not None else None,
                'days_submitted': int(row['days_submitted'] or 0),
            }

        sorted_keys = sorted(grouped.keys(), reverse=True) if group != 'all' else (['all'] if grouped else [])

        # Accumulate exact range totals across submitted days only
        range_ph_totals = {
            p['id']: {
                'sales': Decimal('0.00'),
                'expense': Decimal('0.00'),
                'total_profit': None,
                'home_deliveries': None,
                'fuel_used': None,
                'purchase': None,
                'credit_sales': None,
                'days_submitted': 0,
            }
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
            comb_profit = None
            comb_deliveries = None
            comb_fuel = None
            comb_purchase = None
            comb_credit = None
            comb_pending_cash = None
            comb_cash_counter = None
            comb_cash_account = None
            comb_cash_counted = None
            comb_bal_dates = {}
            reports_submitted = 0
            max_days_submitted_in_bucket = 0

            for ph in pharmacies:
                pid = ph['id']
                entry = ph_map.get(pid)
                bal = latest_bal_by_bucket.get((b_key, pid))
                if entry is None:
                    empty_closing = {
                        'total_profit': None,
                        'home_deliveries': None,
                        'fuel_used': None,
                        'purchase': None,
                        'credit_sales': None,
                        'pending_cash': None,
                        'cash_in_counter': None,
                        'cash_in_account': None,
                        'cash_counted': None,
                        'latest_balance_date': None,
                    }
                    if group == 'day':
                        ph_row = {
                            'pharmacy_id': pid,
                            'pharmacy_name': ph['name'],
                            'submitted': False,
                            'sales': None,
                            'expense': None,
                            'net': None,
                            **empty_closing,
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
                            **empty_closing,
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
                    comb_profit = _add_opt_dec(comb_profit, entry['total_profit'])
                    comb_deliveries = _add_opt_int(comb_deliveries, entry['home_deliveries'])
                    comb_fuel = _add_opt_dec(comb_fuel, entry['fuel_used'])
                    comb_purchase = _add_opt_dec(comb_purchase, entry['purchase'])
                    comb_credit = _add_opt_dec(comb_credit, entry['credit_sales'])
                    reports_submitted += d_sub
                    if d_sub > max_days_submitted_in_bucket:
                        max_days_submitted_in_bucket = d_sub

                    rt = range_ph_totals[pid]
                    rt['sales'] += s_dec
                    rt['expense'] += e_dec
                    rt['total_profit'] = _add_opt_dec(rt['total_profit'], entry['total_profit'])
                    rt['home_deliveries'] = _add_opt_int(rt['home_deliveries'], entry['home_deliveries'])
                    rt['fuel_used'] = _add_opt_dec(rt['fuel_used'], entry['fuel_used'])
                    rt['purchase'] = _add_opt_dec(rt['purchase'], entry['purchase'])
                    rt['credit_sales'] = _add_opt_dec(rt['credit_sales'], entry['credit_sales'])
                    rt['days_submitted'] += d_sub

                    if bal is not None:
                        comb_pending_cash = _add_opt_dec(comb_pending_cash, bal['pending_cash'])
                        comb_cash_counter = _add_opt_dec(comb_cash_counter, bal['cash_in_counter'])
                        comb_cash_account = _add_opt_dec(comb_cash_account, bal['cash_in_account'])
                        comb_cash_counted = _add_opt_dec(comb_cash_counted, bal['cash_counted'])
                        comb_bal_dates[str(pid)] = bal['report_date']

                    ph_row = {
                        'pharmacy_id': pid,
                        'pharmacy_name': ph['name'],
                        'submitted': d_sub > 0,
                        'sales': _fmt_dec(s_dec),
                        'expense': _fmt_dec(e_dec),
                        'net': _fmt_dec(n_dec),
                        'total_profit': _fmt_dec_or_none(entry['total_profit']),
                        'home_deliveries': entry['home_deliveries'],
                        'fuel_used': _fmt_dec_or_none(entry['fuel_used']),
                        'purchase': _fmt_dec_or_none(entry['purchase']),
                        'credit_sales': _fmt_dec_or_none(entry['credit_sales']),
                        'pending_cash': _fmt_dec_or_none(bal['pending_cash']) if bal else None,
                        'cash_in_counter': _fmt_dec_or_none(bal['cash_in_counter']) if bal else None,
                        'cash_in_account': _fmt_dec_or_none(bal['cash_in_account']) if bal else None,
                        'cash_counted': _fmt_dec_or_none(bal['cash_counted']) if bal else None,
                        'latest_balance_date': bal['report_date'] if bal else None,
                        'days_submitted': d_sub,
                        'days_expected': days_expected,
                    }
                per_pharmacy.append(ph_row)
                by_pharmacy[str(pid)] = ph_row

            comb_latest_bal_date = max(comb_bal_dates.values()) if comb_bal_dates else None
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
                    'total_profit': _fmt_dec_or_none(comb_profit),
                    'home_deliveries': comb_deliveries,
                    'fuel_used': _fmt_dec_or_none(comb_fuel),
                    'purchase': _fmt_dec_or_none(comb_purchase),
                    'credit_sales': _fmt_dec_or_none(comb_credit),
                    'pending_cash': _fmt_dec_or_none(comb_pending_cash),
                    'cash_in_counter': _fmt_dec_or_none(comb_cash_counter),
                    'cash_in_account': _fmt_dec_or_none(comb_cash_account),
                    'cash_counted': _fmt_dec_or_none(comb_cash_counted),
                    'latest_balance_date': comb_latest_bal_date,
                    'balance_dates': comb_bal_dates,
                    'reports_submitted': reports_submitted,
                    'reports_expected': days_expected * len(pharmacies),
                },
            })

        total_comb_sales = Decimal('0.00')
        total_comb_expense = Decimal('0.00')
        total_comb_profit = None
        total_comb_deliveries = None
        total_comb_fuel = None
        total_comb_purchase = None
        total_comb_credit = None
        total_comb_pending_cash = None
        total_comb_cash_counter = None
        total_comb_cash_account = None
        total_comb_cash_counted = None
        total_comb_bal_dates = {}
        total_reports_submitted = 0
        totals_per_pharmacy = []

        for ph in pharmacies:
            pid = ph['id']
            t = range_ph_totals[pid]
            bal = latest_bal_by_pharmacy.get(pid)
            s_dec = t['sales']
            e_dec = t['expense']
            n_dec = s_dec - e_dec
            d_sub = t['days_submitted']
            total_comb_sales += s_dec
            total_comb_expense += e_dec
            total_comb_profit = _add_opt_dec(total_comb_profit, t['total_profit'])
            total_comb_deliveries = _add_opt_int(total_comb_deliveries, t['home_deliveries'])
            total_comb_fuel = _add_opt_dec(total_comb_fuel, t['fuel_used'])
            total_comb_purchase = _add_opt_dec(total_comb_purchase, t['purchase'])
            total_comb_credit = _add_opt_dec(total_comb_credit, t['credit_sales'])
            if bal is not None:
                total_comb_pending_cash = _add_opt_dec(total_comb_pending_cash, bal['pending_cash'])
                total_comb_cash_counter = _add_opt_dec(total_comb_cash_counter, bal['cash_in_counter'])
                total_comb_cash_account = _add_opt_dec(total_comb_cash_account, bal['cash_in_account'])
                total_comb_cash_counted = _add_opt_dec(total_comb_cash_counted, bal['cash_counted'])
                total_comb_bal_dates[str(pid)] = bal['report_date']
            total_reports_submitted += d_sub
            totals_per_pharmacy.append({
                'pharmacy_id': pid,
                'pharmacy_name': ph['name'],
                'sales': _fmt_dec(s_dec),
                'expense': _fmt_dec(e_dec),
                'net': _fmt_dec(n_dec),
                'total_profit': _fmt_dec_or_none(t['total_profit']),
                'home_deliveries': t['home_deliveries'],
                'fuel_used': _fmt_dec_or_none(t['fuel_used']),
                'purchase': _fmt_dec_or_none(t['purchase']),
                'credit_sales': _fmt_dec_or_none(t['credit_sales']),
                'pending_cash': _fmt_dec_or_none(bal['pending_cash']) if bal else None,
                'cash_in_counter': _fmt_dec_or_none(bal['cash_in_counter']) if bal else None,
                'cash_in_account': _fmt_dec_or_none(bal['cash_in_account']) if bal else None,
                'cash_counted': _fmt_dec_or_none(bal['cash_counted']) if bal else None,
                'latest_balance_date': bal['report_date'] if bal else None,
                'days_submitted': d_sub,
                'days_expected': range_days,
                'avg_daily_sales': _avg_dec(s_dec, d_sub),
                'avg_daily_expense': _avg_dec(e_dec, d_sub),
                'avg_daily_net': _avg_dec(n_dec, d_sub),
            })

        total_comb_net = total_comb_sales - total_comb_expense
        total_latest_bal_date = max(total_comb_bal_dates.values()) if total_comb_bal_dates else None
        return {
            'available': True,
            'timezone': getattr(settings, 'OFFICE_TIMEZONE', 'Asia/Karachi'),
            'group': group,
            'week_starts_on': 'Monday',
            'from': from_date.isoformat(),
            'to': to_date.isoformat(),
            'days_expected': range_days,
            'pharmacies': [
                {'id': p['id'], 'name': p['name'], 'location': p.get('location') or ''}
                for p in pharmacies
            ],
            'buckets': buckets,
            'totals': {
                'per_pharmacy': totals_per_pharmacy,
                'combined': {
                    'sales': _fmt_dec(total_comb_sales),
                    'expense': _fmt_dec(total_comb_expense),
                    'net': _fmt_dec(total_comb_net),
                    'total_profit': _fmt_dec_or_none(total_comb_profit),
                    'home_deliveries': total_comb_deliveries,
                    'fuel_used': _fmt_dec_or_none(total_comb_fuel),
                    'purchase': _fmt_dec_or_none(total_comb_purchase),
                    'credit_sales': _fmt_dec_or_none(total_comb_credit),
                    'pending_cash': _fmt_dec_or_none(total_comb_pending_cash),
                    'cash_in_counter': _fmt_dec_or_none(total_comb_cash_counter),
                    'cash_in_account': _fmt_dec_or_none(total_comb_cash_account),
                    'cash_counted': _fmt_dec_or_none(total_comb_cash_counted),
                    'latest_balance_date': total_latest_bal_date,
                    'balance_dates': total_comb_bal_dates,
                    'reports_submitted': total_reports_submitted,
                    'reports_expected': range_days * len(pharmacies),
                    'avg_report_sales': _avg_dec(total_comb_sales, total_reports_submitted),
                    'avg_report_expense': _avg_dec(total_comb_expense, total_reports_submitted),
                    'avg_report_net': _avg_dec(total_comb_net, total_reports_submitted),
                },
            },
        }

