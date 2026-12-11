import datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from accounts.models import UserProfile, UserRole
from billing.models import Invoice, InvoiceStatus
from patients.models import Patient
from pharmacy.models import Pharmacy, PharmacyDailyReport, PharmacyDailyReportAudit
from staff.models import StaffMember, StaffRole

User = get_user_model()


def _valid_closing_payload(**overrides):
    data = {
        'closing_time': '21:15:00',
        'first_invoice': 'BR1-101',
        'last_invoice': 'BR1-148',
        'daily_sales': '32000.00',
        'total_profit': '7400.00',
        'home_deliveries': 6,
        'fuel_used': '650.00',
        'daily_expense': '4500.00',
        'purchase': '12000.00',
        'credit_sales': '2500.00',
        'pending_cash': '1500.00',
        'cash_in_counter': '14000.00',
        'cash_in_account': '18000.00',
        'closing_person_name': 'Hina Qureshi',
        'closing_person_initials': 'hq',
        'notes': 'All drawers matched.',
    }
    data.update(overrides)
    return data


class PharmacyClosingSheetTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.tz = ZoneInfo('Asia/Karachi')
        self.today_pk = timezone.now().astimezone(self.tz).date()

        self.super_admin = User.objects.create_user(
            username='cs_super', password=None, first_name='Super', last_name='Boss', is_superuser=True
        )
        self.admin = User.objects.create_user(
            username='cs_admin', password=None, first_name='Site', last_name='Admin'
        )
        StaffMember.objects.create(
            user=self.admin, first_name='Site', last_name='Admin',
            role=StaffRole.ADMIN, employee_id='CS-ADM-1', hire_date=datetime.date(2023, 1, 1),
            lifecycle_stage='active',
        )
        self.accountant = User.objects.create_user(
            username='cs_acc', password=None, first_name='Fin', last_name='Accountant'
        )
        StaffMember.objects.create(
            user=self.accountant, first_name='Fin', last_name='Accountant',
            role=StaffRole.ACCOUNTANT, employee_id='CS-ACC-1', hire_date=datetime.date(2023, 1, 1),
            lifecycle_stage='active',
        )
        self.nurse = User.objects.create_user(username='cs_nurse', password=None)
        StaffMember.objects.create(
            user=self.nurse, first_name='Shift', last_name='Nurse',
            role=StaffRole.NURSE, employee_id='CS-RN-1', hire_date=datetime.date(2023, 1, 1),
            lifecycle_stage='active',
        )

        self.ph1 = Pharmacy.objects.get(name='Pharmacy 1')
        self.ph2 = Pharmacy.objects.get(name='Pharmacy 2')

        self.ph1_user = User.objects.create_user(
            username='cs_ph1_user', password=None, first_name='Branch1', last_name='Pharmacist'
        )
        UserProfile.objects.create(user=self.ph1_user, role=UserRole.PHARMACY, status='active')
        self.ph1.assigned_user = self.ph1_user
        self.ph1.save(update_fields=['assigned_user'])

        self.ph2_user = User.objects.create_user(
            username='cs_ph2_user', password=None, first_name='Branch2', last_name='Pharmacist'
        )
        UserProfile.objects.create(user=self.ph2_user, role=UserRole.PHARMACY, status='active')
        self.ph2.assigned_user = self.ph2_user
        self.ph2.save(update_fields=['assigned_user'])

    def test_pharmacy_location_editable_by_admin_only_and_exposed(self):
        self.client.force_authenticate(user=self.admin)
        patch_res = self.client.patch(
            f'/api/pharmacy/branches/{self.ph1.id}/',
            {'name': 'Pharmacy Gulberg', 'location': 'F-7 Markaz, Islamabad'},
            format='json',
        )
        self.assertEqual(patch_res.status_code, status.HTTP_200_OK)
        self.assertEqual(patch_res.data['location'], 'F-7 Markaz, Islamabad')

        # Pharmacist can read own location via /api/auth/me/ and /branches/ but cannot edit
        self.client.force_authenticate(user=self.ph1_user)
        me = self.client.get('/api/auth/me/')
        self.assertEqual(me.status_code, status.HTTP_200_OK)
        self.assertEqual(me.data['pharmacy_name'], 'Pharmacy Gulberg')
        self.assertEqual(me.data['pharmacy_location'], 'F-7 Markaz, Islamabad')
        self.assertEqual(
            self.client.patch(
                f'/api/pharmacy/branches/{self.ph1.id}/',
                {'location': 'Unauthorized edit'},
                format='json',
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )

        # Accountant read-only on branches too
        self.client.force_authenticate(user=self.accountant)
        self.assertEqual(self.client.get('/api/pharmacy/branches/').status_code, status.HTTP_200_OK)
        self.assertEqual(
            self.client.patch(
                f'/api/pharmacy/branches/{self.ph1.id}/',
                {'location': 'No write'},
                format='json',
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )

    def test_required_fields_and_validation_on_create_allowing_zero(self):
        self.client.force_authenticate(user=self.ph1_user)

        required_fields = [
            'closing_time', 'first_invoice', 'last_invoice',
            'daily_sales', 'total_profit', 'home_deliveries',
            'fuel_used', 'daily_expense', 'purchase', 'credit_sales',
            'pending_cash', 'cash_in_counter', 'cash_in_account',
            'closing_person_name', 'closing_person_initials',
        ]
        for missing_key in required_fields:
            payload = _valid_closing_payload(report_date=self.today_pk.isoformat())
            payload.pop(missing_key)
            res = self.client.post('/api/pharmacy/daily-reports/', payload, format='json')
            self.assertEqual(
                res.status_code,
                status.HTTP_400_BAD_REQUEST,
                f'Expected 400 when missing {missing_key}, got {res.status_code}',
            )

        # Specific validation rules
        bad_cases = [
            ({'first_invoice': '   '}, 'blank invoice'),
            ({'last_invoice': ''}, 'empty last invoice'),
            ({'total_profit': '-1.00'}, 'negative profit'),
            ({'fuel_used': '-5.00'}, 'negative fuel'),
            ({'purchase': '-10.00'}, 'negative purchase'),
            ({'credit_sales': '-0.01'}, 'negative credit sales'),
            ({'pending_cash': '-1.00'}, 'negative pending cash'),
            ({'cash_in_counter': '-2.00'}, 'negative counter'),
            ({'cash_in_account': '-3.00'}, 'negative account'),
            ({'home_deliveries': -1}, 'negative deliveries'),
            ({'home_deliveries': '3.5'}, 'fractional deliveries'),
            ({'closing_time': '25:99'}, 'invalid time'),
            ({'closing_person_initials': 'A1'}, 'digits in initials'),
            ({'closing_person_initials': 'ABCDEFG'}, '7 letters in initials'),
            ({'closing_person_name': '   '}, 'blank closing person name'),
        ]
        for overrides, desc in bad_cases:
            payload = _valid_closing_payload(report_date=self.today_pk.isoformat(), **overrides)
            res = self.client.post('/api/pharmacy/daily-reports/', payload, format='json')
            self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST, f'Expected 400 for {desc}')

        # Zero values allowed across all numeric/integer closing fields
        zero_payload = _valid_closing_payload(
            report_date=self.today_pk.isoformat(),
            daily_sales='0.00',
            total_profit='0.00',
            home_deliveries=0,
            fuel_used='0.00',
            daily_expense='0.00',
            purchase='0.00',
            credit_sales='0.00',
            pending_cash='0.00',
            cash_in_counter='0.00',
            cash_in_account='0.00',
            closing_person_initials='A',
        )
        ok_res = self.client.post('/api/pharmacy/daily-reports/', zero_payload, format='json')
        self.assertEqual(ok_res.status_code, status.HTTP_201_CREATED, ok_res.content)
        self.assertEqual(Decimal(str(ok_res.data['cash_counted'])), Decimal('0.00'))
        self.assertEqual(ok_res.data['closing_person_initials'], 'A')

    def test_legacy_unfilled_report_readable_and_editable_and_partial_closing_enforced(self):
        old_date = self.today_pk - datetime.timedelta(days=5)
        legacy = PharmacyDailyReport.objects.create(
            pharmacy=self.ph1,
            report_date=old_date,
            daily_sales=Decimal('15000.00'),
            daily_expense=Decimal('3000.00'),
            notes='Pre-closing-sheet row',
            submitted_by=self.admin,
            updated_by=self.admin,
        )

        # Readable via API
        self.client.force_authenticate(user=self.accountant)
        get_res = self.client.get(f'/api/pharmacy/daily-reports/{legacy.id}/')
        self.assertEqual(get_res.status_code, status.HTTP_200_OK)
        self.assertIsNone(get_res.data['total_profit'])
        self.assertIsNone(get_res.data['cash_counted'])

        # Admin & Super Admin can save legacy row without new fields
        self.client.force_authenticate(user=self.admin)
        patch_old = self.client.patch(
            f'/api/pharmacy/daily-reports/{legacy.id}/',
            {'daily_sales': '16000.00', 'notes': 'Corrected legacy figure'},
            format='json',
        )
        self.assertEqual(patch_old.status_code, status.HTTP_200_OK, patch_old.content)

        # Once ANY new closing field is filled, ALL become required
        self.client.force_authenticate(user=self.super_admin)
        partial_res = self.client.patch(
            f'/api/pharmacy/daily-reports/{legacy.id}/',
            {'first_invoice': 'OLD-01'},
            format='json',
        )
        self.assertEqual(partial_res.status_code, status.HTTP_400_BAD_REQUEST)

        # Completing all closing sheet fields upgrades cleanly and records full audit snapshot
        upgrade_res = self.client.patch(
            f'/api/pharmacy/daily-reports/{legacy.id}/',
            _valid_closing_payload(daily_sales='17000.00', daily_expense='3500.00'),
            format='json',
        )
        self.assertEqual(upgrade_res.status_code, status.HTTP_200_OK, upgrade_res.content)
        self.assertEqual(Decimal(str(upgrade_res.data['cash_counted'])), Decimal('32000.00'))
        self.assertEqual(upgrade_res.data['closing_person_initials'], 'HQ')

        audits = PharmacyDailyReportAudit.objects.filter(report=legacy).order_by('id')
        self.assertEqual(audits.count(), 2)
        upgrade_audit = audits[1]
        self.assertIsNone(upgrade_audit.previous_values['total_profit'])
        self.assertEqual(upgrade_audit.new_values['first_invoice'], 'BR1-101')
        self.assertEqual(upgrade_audit.new_values['total_profit'], '7400.00')
        self.assertEqual(upgrade_audit.new_values['cash_counted'], '32000.00')
        self.assertEqual(upgrade_audit.new_values['closing_person_initials'], 'HQ')

    def test_summary_sums_flows_and_uses_latest_balances_across_multi_day_fixture(self):
        # Week 2026-11-30 (Mon) .. 2026-12-06 (Sun)
        # Pharmacy 1 submits 2 days (Nov 30 and Dec 2; Dec 1 is missing)
        # Pharmacy 2 submits 1 day (Dec 1)
        PharmacyDailyReport.objects.create(
            pharmacy=self.ph1, report_date=datetime.date(2026, 11, 30),
            daily_sales=Decimal('10000.00'), daily_expense=Decimal('2000.00'),
            total_profit=Decimal('2500.00'), home_deliveries=4, fuel_used=Decimal('300.00'),
            purchase=Decimal('4000.00'), credit_sales=Decimal('500.00'),
            pending_cash=Decimal('999.00'), cash_in_counter=Decimal('1111.00'), cash_in_account=Decimal('2222.00'),
        )
        PharmacyDailyReport.objects.create(
            pharmacy=self.ph1, report_date=datetime.date(2026, 12, 2),
            daily_sales=Decimal('20000.00'), daily_expense=Decimal('4000.00'),
            total_profit=Decimal('5500.00'), home_deliveries=6, fuel_used=Decimal('700.00'),
            purchase=Decimal('8000.00'), credit_sales=Decimal('1500.00'),
            pending_cash=Decimal('400.00'), cash_in_counter=Decimal('5000.00'), cash_in_account=Decimal('15000.00'),
        )
        PharmacyDailyReport.objects.create(
            pharmacy=self.ph2, report_date=datetime.date(2026, 12, 1),
            daily_sales=Decimal('12000.00'), daily_expense=Decimal('3000.00'),
            total_profit=Decimal('3000.00'), home_deliveries=3, fuel_used=Decimal('200.00'),
            purchase=Decimal('5000.00'), credit_sales=Decimal('800.00'),
            pending_cash=Decimal('100.00'), cash_in_counter=Decimal('3000.00'), cash_in_account=Decimal('7000.00'),
        )

        self.client.force_authenticate(user=self.accountant)

        # Weekly bucket must SUM flow metrics and return LATEST balances with date (never summed across days!)
        week_res = self.client.get('/api/pharmacy/report-summary/?group=week&from=2026-11-30&to=2026-12-06')
        self.assertEqual(week_res.status_code, status.HTTP_200_OK)
        w0 = week_res.data['buckets'][0]
        ph1_w = w0['by_pharmacy'][str(self.ph1.id)]
        ph2_w = w0['by_pharmacy'][str(self.ph2.id)]

        # Flows for Pharmacy 1 = SUM(Nov 30 + Dec 2)
        self.assertEqual(ph1_w['total_profit'], '8000.00')
        self.assertEqual(ph1_w['home_deliveries'], 10)
        self.assertEqual(ph1_w['fuel_used'], '1000.00')
        self.assertEqual(ph1_w['purchase'], '12000.00')
        self.assertEqual(ph1_w['credit_sales'], '2000.00')

        # Balances for Pharmacy 1 = LATEST (Dec 2 only, NOT 999+400!)
        self.assertEqual(ph1_w['pending_cash'], '400.00')
        self.assertEqual(ph1_w['cash_in_counter'], '5000.00')
        self.assertEqual(ph1_w['cash_in_account'], '15000.00')
        self.assertEqual(ph1_w['cash_counted'], '20000.00')
        self.assertEqual(ph1_w['latest_balance_date'], '2026-12-02')

        # Combined balances = Ph1 latest (Dec 2) + Ph2 latest (Dec 1)
        self.assertEqual(w0['combined']['total_profit'], '11000.00')
        self.assertEqual(w0['combined']['home_deliveries'], 13)
        self.assertEqual(w0['combined']['pending_cash'], '500.00')
        self.assertEqual(w0['combined']['cash_in_counter'], '8000.00')
        self.assertEqual(w0['combined']['cash_in_account'], '22000.00')
        self.assertEqual(w0['combined']['cash_counted'], '30000.00')
        self.assertEqual(w0['combined']['latest_balance_date'], '2026-12-02')

        # Daily view on Dec 1: Pharmacy 1 is missing -> submitted=False & all fields None (not 0)
        day_res = self.client.get('/api/pharmacy/report-summary/?group=day&from=2026-11-30&to=2026-12-02')
        self.assertEqual(day_res.status_code, status.HTTP_200_OK)
        dec1 = next(b for b in day_res.data['buckets'] if b['period'] == '2026-12-01')
        ph1_dec1 = dec1['by_pharmacy'][str(self.ph1.id)]
        self.assertFalse(ph1_dec1['submitted'])
        self.assertIsNone(ph1_dec1['total_profit'])
        self.assertIsNone(ph1_dec1['pending_cash'])
        self.assertIsNone(ph1_dec1['cash_in_counter'])

    def test_overview_pharmacy_box_profit_and_revenue_formula_unchanged(self):
        p = Patient.objects.create(
            mr_number='MR-CS-01', first_name='Test', last_name='Pat',
            date_of_birth=datetime.date(1980, 1, 1), gender='M',
            address='Islamabad', primary_diagnosis='Care',
        )
        Invoice.objects.create(
            invoice_number='INV-CS-01', patient=p, status=InvoiceStatus.PAID,
            issued_date=self.today_pk, due_date=self.today_pk,
            subtotal=Decimal('10000.00'), amount_paid=Decimal('10000.00'),
        )
        PharmacyDailyReport.objects.create(
            pharmacy=self.ph1, report_date=self.today_pk,
            daily_sales=Decimal('25000.00'), daily_expense=Decimal('5000.00'),
            total_profit=Decimal('6200.00'),
        )
        PharmacyDailyReport.objects.create(
            pharmacy=self.ph2, report_date=self.today_pk,
            daily_sales=Decimal('15000.00'), daily_expense=Decimal('3000.00'),
            total_profit=Decimal('3800.00'),
        )

        self.client.force_authenticate(user=self.admin)
        res = self.client.get('/api/dashboard/admin-overview/?period=today')
        self.assertEqual(res.status_code, status.HTTP_200_OK)

        ph_box = res.data['boxes']['pharmacy']
        b1 = next(b for b in ph_box['branches'] if b['pharmacy_id'] == self.ph1.id)
        b2 = next(b for b in ph_box['branches'] if b['pharmacy_id'] == self.ph2.id)
        self.assertEqual(b1['total_profit'], 6200.0)
        self.assertEqual(b2['total_profit'], 3800.0)
        self.assertEqual(ph_box['combined_profit'], 10000.0)

        # Revenue formula remains strictly: homecare_collected + pharmacy_sales - pharmacy_expense
        rev_box = res.data['boxes']['revenue']
        self.assertEqual(rev_box['homecare_collected'], 10000.0)
        self.assertEqual(rev_box['pharmacy_sales'], 40000.0)
        self.assertEqual(rev_box['pharmacy_expense'], 8000.0)
        self.assertEqual(rev_box['net_revenue'], 42000.0)

    def test_pharmacist_strict_isolation_and_permissions_across_apis(self):
        self.client.force_authenticate(user=self.ph1_user)
        # Can read own branch & post closing sheet
        create_res = self.client.post(
            '/api/pharmacy/daily-reports/',
            _valid_closing_payload(report_date=self.today_pk.isoformat()),
            format='json',
        )
        self.assertEqual(create_res.status_code, status.HTTP_201_CREATED)
        rep1_id = create_res.data['id']

        # Other branch 403 on write and read
        rep2 = PharmacyDailyReport.objects.create(
            pharmacy=self.ph2, report_date=self.today_pk,
            daily_sales=Decimal('5000.00'), daily_expense=Decimal('1000.00'),
        )
        self.assertEqual(self.client.get(f'/api/pharmacy/daily-reports/{rep2.id}/').status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(
            self.client.patch(f'/api/pharmacy/daily-reports/{rep2.id}/', {'notes': 'x'}, format='json').status_code,
            status.HTTP_403_FORBIDDEN,
        )

        # Every non-report API returns 403 Forbidden
        for ep in (
            '/api/patients/',
            '/api/bookings/',
            '/api/tracking/live-visits/',
            '/api/billing/invoices/',
            '/api/staff/',
            '/api/documents/',
            '/api/pharmacy/report-summary/',
            '/api/pharmacy/medicines/',
            '/api/pharmacy/orders/',
        ):
            self.assertEqual(self.client.get(ep).status_code, status.HTTP_403_FORBIDDEN, ep)

        # Nurse also gets 403 on daily-reports and report-summary
        self.client.force_authenticate(user=self.nurse)
        self.assertEqual(self.client.get(f'/api/pharmacy/daily-reports/{rep1_id}/').status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.get('/api/pharmacy/report-summary/').status_code, status.HTTP_403_FORBIDDEN)
