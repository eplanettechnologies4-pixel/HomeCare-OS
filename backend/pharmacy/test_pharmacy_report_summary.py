import datetime
from decimal import Decimal
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from rest_framework import status
from rest_framework.test import APIClient

from accounts.models import UserProfile, UserRole
from patients.models import Patient
from pharmacy.models import Pharmacy, PharmacyDailyReport
from staff.models import StaffMember, StaffRole

User = get_user_model()


class PharmacyReportSummaryTests(TestCase):
    def setUp(self):
        self.client = APIClient()

        self.super_admin = User.objects.create_user(
            username='prs_super', password=None, is_superuser=True
        )
        self.admin = User.objects.create_user(username='prs_admin', password=None)
        StaffMember.objects.create(
            user=self.admin, first_name='Site', last_name='Admin',
            role=StaffRole.ADMIN, employee_id='PRS-ADM-1', hire_date=datetime.date(2023, 1, 1),
            lifecycle_stage='active',
        )
        self.accountant = User.objects.create_user(username='prs_acc', password=None)
        StaffMember.objects.create(
            user=self.accountant, first_name='Fin', last_name='Acc',
            role=StaffRole.ACCOUNTANT, employee_id='PRS-ACC-1', hire_date=datetime.date(2023, 1, 1),
            lifecycle_stage='active',
        )

        self.ph1 = Pharmacy.objects.get(name='Pharmacy 1')
        self.ph2 = Pharmacy.objects.get(name='Pharmacy 2')

        self.pharmacy_user = User.objects.create_user(username='prs_ph1', password=None)
        UserProfile.objects.create(user=self.pharmacy_user, role=UserRole.PHARMACY, status='active')
        self.ph1.assigned_user = self.pharmacy_user
        self.ph1.save(update_fields=['assigned_user'])

        self.nurse = User.objects.create_user(username='prs_nurse', password=None)
        StaffMember.objects.create(
            user=self.nurse, first_name='Field', last_name='Nurse',
            role=StaffRole.NURSE, employee_id='PRS-RN-1', hire_date=datetime.date(2023, 1, 1),
            lifecycle_stage='active',
        )
        self.care_mgr = User.objects.create_user(username='prs_cm', password=None)
        StaffMember.objects.create(
            user=self.care_mgr, first_name='Care', last_name='Mgr',
            role=StaffRole.CARE_MANAGER, employee_id='PRS-CM-1', hire_date=datetime.date(2023, 1, 1),
            lifecycle_stage='active',
        )
        self.crm_user = User.objects.create_user(username='prs_crm', password=None)
        StaffMember.objects.create(
            user=self.crm_user, first_name='CRM', last_name='Exec',
            role=StaffRole.CRM_EXECUTIVE, employee_id='PRS-CRM-1', hire_date=datetime.date(2023, 1, 1),
            lifecycle_stage='active',
        )
        self.family_user = User.objects.create_user(username='prs_fam', password=None)
        UserProfile.objects.create(user=self.family_user, role=UserRole.PATIENT_FAMILY)
        Patient.objects.create(
            mr_number='MR-PRS-1', first_name='Fam', last_name='Pat',
            date_of_birth=datetime.date(1970, 1, 1), gender='M',
            address='Islamabad', primary_diagnosis='Care', portal_user=self.family_user,
        )

    def test_report_summary_permissions_and_accountant_readonly(self):
        # Anonymous -> 401
        self.assertEqual(
            self.client.get('/api/pharmacy/report-summary/').status_code,
            status.HTTP_401_UNAUTHORIZED,
        )

        # Allowed: super_admin, admin, accountant -> 200
        for u in (self.super_admin, self.admin, self.accountant):
            self.client.force_authenticate(user=u)
            res = self.client.get('/api/pharmacy/report-summary/')
            self.assertEqual(res.status_code, status.HTTP_200_OK, f'Expected 200 for {u.username}')

        # Denied: pharmacy role and all other non-finance/non-admin roles -> 403
        for denied in (self.pharmacy_user, self.nurse, self.care_mgr, self.crm_user, self.family_user):
            self.client.force_authenticate(user=denied)
            res = self.client.get('/api/pharmacy/report-summary/')
            self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN, f'Expected 403 for {denied.username}')

        # Admin can add/edit any past date (e.g. 5 days ago); accountant cannot write
        past_date = (datetime.date(2026, 11, 20)).isoformat()
        self.client.force_authenticate(user=self.admin)
        with patch('pharmacy.serializers.get_karachi_today', return_value=datetime.date(2026, 12, 2)):
            create_res = self.client.post(
                '/api/pharmacy/daily-reports/',
                {
                    'pharmacy': self.ph1.id,
                    'report_date': past_date,
                    'daily_sales': '4500.50',
                    'daily_expense': '1200.25',
                    'closing_time': '20:45:00',
                    'first_invoice': 'INV-501',
                    'last_invoice': 'INV-520',
                    'total_profit': '1100.00',
                    'home_deliveries': 2,
                    'fuel_used': '150.00',
                    'purchase': '2000.00',
                    'credit_sales': '300.00',
                    'pending_cash': '100.00',
                    'cash_in_counter': '2500.00',
                    'cash_in_account': '3500.00',
                    'closing_person_name': 'Site Admin',
                    'closing_person_initials': 'SA',
                    'notes': 'Backdated admin entry',
                },
                format='json',
            )
            self.assertEqual(create_res.status_code, status.HTTP_201_CREATED)
            rep_id = create_res.data['id']

            edit_res = self.client.patch(
                f'/api/pharmacy/daily-reports/{rep_id}/',
                {'daily_sales': '5000.50'},
                format='json',
            )
            self.assertEqual(edit_res.status_code, status.HTTP_200_OK)

        self.client.force_authenticate(user=self.accountant)
        self.assertEqual(
            self.client.post(
                '/api/pharmacy/daily-reports/',
                {'pharmacy': self.ph2.id, 'report_date': past_date, 'daily_sales': '100', 'daily_expense': '10'},
                format='json',
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.patch(
                f'/api/pharmacy/daily-reports/{rep_id}/',
                {'daily_sales': '9999'},
                format='json',
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )

    def test_daily_weekly_monthly_alltime_sums_and_not_submitted_vs_zero(self):
        # Week crossing month boundary: Mon 2026-11-30 to Sun 2026-12-06
        # Day 1: 2026-11-30 (Mon) -> both Pharmacy 1 & Pharmacy 2 submit
        PharmacyDailyReport.objects.create(
            pharmacy=self.ph1, report_date=datetime.date(2026, 11, 30),
            daily_sales=Decimal('10000.25'), daily_expense=Decimal('2500.10'),
        )
        PharmacyDailyReport.objects.create(
            pharmacy=self.ph2, report_date=datetime.date(2026, 11, 30),
            daily_sales=Decimal('6000.00'), daily_expense=Decimal('1500.00'),
        )
        # Day 2: 2026-12-01 (Tue) -> ONLY Pharmacy 1 submits (Pharmacy 2 is missing -> Not submitted)
        PharmacyDailyReport.objects.create(
            pharmacy=self.ph1, report_date=datetime.date(2026, 12, 1),
            daily_sales=Decimal('14000.75'), daily_expense=Decimal('3500.40'),
        )
        # Earlier month row for Monthly/All-time grouping: 2026-11-15
        PharmacyDailyReport.objects.create(
            pharmacy=self.ph2, report_date=datetime.date(2026, 11, 15),
            daily_sales=Decimal('5000.00'), daily_expense=Decimal('1000.00'),
        )

        self.client.force_authenticate(user=self.accountant)

        # 1. Daily grouping over Mon 2026-11-30 .. Sun 2026-12-06 (7 calendar days)
        with CaptureQueriesContext(connection) as queries:
            day_res = self.client.get(
                '/api/pharmacy/report-summary/?group=day&from=2026-11-30&to=2026-12-06'
            )
        self.assertLessEqual(len(queries), 5, f'Expected <=5 queries, got {len(queries)}')
        self.assertEqual(day_res.status_code, status.HTTP_200_OK)
        self.assertTrue(day_res.data['available'])
        self.assertEqual(len(day_res.data['buckets']), 2)  # Newest first: 2026-12-01, 2026-11-30

        dec1 = day_res.data['buckets'][0]
        self.assertEqual(dec1['period'], '2026-12-01')
        self.assertEqual(dec1['by_pharmacy'][str(self.ph1.id)]['submitted'], True)
        self.assertEqual(dec1['by_pharmacy'][str(self.ph1.id)]['sales'], '14000.75')
        # Missing pharmacy on 2026-12-01 MUST be submitted=False with null amounts (NOT 0.00)
        self.assertEqual(dec1['by_pharmacy'][str(self.ph2.id)]['submitted'], False)
        self.assertIsNone(dec1['by_pharmacy'][str(self.ph2.id)]['sales'])
        self.assertIsNone(dec1['by_pharmacy'][str(self.ph2.id)]['expense'])
        self.assertIsNone(dec1['by_pharmacy'][str(self.ph2.id)]['net'])
        self.assertEqual(dec1['combined']['sales'], '14000.75')
        self.assertEqual(dec1['combined']['net'], '10500.35')

        # Range averages divide ONLY by submitted days (ph1: 2 days, ph2: 1 day, NOT 7 days)
        ph1_tot = next(t for t in day_res.data['totals']['per_pharmacy'] if t['pharmacy_id'] == self.ph1.id)
        ph2_tot = next(t for t in day_res.data['totals']['per_pharmacy'] if t['pharmacy_id'] == self.ph2.id)
        self.assertEqual(ph1_tot['sales'], '24001.00')
        self.assertEqual(ph1_tot['days_submitted'], 2)
        self.assertEqual(ph1_tot['avg_daily_sales'], '12000.50')  # 24001.00 / 2
        self.assertEqual(ph2_tot['sales'], '6000.00')
        self.assertEqual(ph2_tot['days_submitted'], 1)
        self.assertEqual(ph2_tot['avg_daily_sales'], '6000.00')  # 6000.00 / 1

        # 2. Weekly grouping (Monday-to-Sunday crossing Nov -> Dec boundary)
        week_res = self.client.get(
            '/api/pharmacy/report-summary/?group=week&from=2026-11-30&to=2026-12-06'
        )
        self.assertEqual(week_res.status_code, status.HTTP_200_OK)
        self.assertEqual(week_res.data['week_starts_on'], 'Monday')
        self.assertEqual(len(week_res.data['buckets']), 1)
        w0 = week_res.data['buckets'][0]
        self.assertEqual(w0['period'], '2026-11-30')
        self.assertEqual(w0['label'], 'Mon 30 Nov to Sun 6 Dec')
        self.assertEqual(w0['days_expected'], 7)
        self.assertEqual(w0['by_pharmacy'][str(self.ph1.id)]['days_submitted'], 2)
        self.assertEqual(w0['by_pharmacy'][str(self.ph2.id)]['days_submitted'], 1)
        self.assertEqual(w0['combined']['sales'], '30001.00')
        self.assertEqual(w0['combined']['expense'], '7500.50')
        self.assertEqual(w0['combined']['net'], '22500.50')

        # 3. Monthly grouping (2026-12 vs 2026-11)
        month_res = self.client.get(
            '/api/pharmacy/report-summary/?group=month&from=2026-11-01&to=2026-12-06'
        )
        self.assertEqual(month_res.status_code, status.HTTP_200_OK)
        self.assertEqual([b['period'] for b in month_res.data['buckets']], ['2026-12', '2026-11'])
        self.assertEqual(month_res.data['buckets'][0]['label'], 'December 2026')
        self.assertEqual(month_res.data['buckets'][0]['days_expected'], 6)  # Dec 1..6 clamped to 'to'
        self.assertEqual(month_res.data['buckets'][1]['label'], 'November 2026')
        self.assertEqual(month_res.data['buckets'][1]['days_expected'], 30)
        self.assertEqual(month_res.data['buckets'][1]['combined']['sales'], '21000.25')

        # 4. All time grouping
        all_res = self.client.get('/api/pharmacy/report-summary/?group=all')
        self.assertEqual(all_res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(all_res.data['buckets']), 1)
        self.assertEqual(all_res.data['buckets'][0]['label'], 'All time')
        self.assertEqual(all_res.data['totals']['combined']['sales'], '35001.00')
        self.assertEqual(all_res.data['totals']['combined']['expense'], '8500.50')
        self.assertEqual(all_res.data['totals']['combined']['net'], '26500.50')

    def test_karachi_midnight_default_range_and_param_validation(self):
        # 2026-11-30 20:00:00Z = 2026-12-01 01:00:00 Asia/Karachi
        utc_evening = datetime.datetime(2026, 11, 30, 20, 0, 0, tzinfo=datetime.timezone.utc)
        PharmacyDailyReport.objects.create(
            pharmacy=self.ph1, report_date=datetime.date(2026, 12, 1),
            daily_sales=Decimal('2500.00'), daily_expense=Decimal('500.00'),
        )
        self.client.force_authenticate(user=self.admin)
        with patch('pharmacy.serializers.timezone.now', return_value=utc_evening):
            res = self.client.get('/api/pharmacy/report-summary/?group=day')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data['to'], '2026-12-01')
        self.assertEqual(len(res.data['buckets']), 1)
        self.assertEqual(res.data['buckets'][0]['period'], '2026-12-01')

        # Validation errors -> 400
        bad_cases = [
            '/api/pharmacy/report-summary/?group=invalid',
            '/api/pharmacy/report-summary/?from=2026-12-10&to=2026-12-01',
            '/api/pharmacy/report-summary/?group=day&from=2025-01-01&to=2026-01-05',  # > 366 days
            '/api/pharmacy/report-summary/?from=not-a-date',
            '/api/pharmacy/report-summary/?pharmacy=99999',
        ]
        for url in bad_cases:
            bad_res = self.client.get(url)
            self.assertEqual(bad_res.status_code, status.HTTP_400_BAD_REQUEST, f'URL {url} did not return 400')

