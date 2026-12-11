import datetime
import secrets
from decimal import Decimal
from io import StringIO
from unittest.mock import patch
from zoneinfo import ZoneInfo

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from accounts.models import UserProfile, UserRole
from patients.models import Patient
from pharmacy.models import Pharmacy, PharmacyDailyReport, PharmacyDailyReportAudit
from staff.models import StaffMember, StaffRole

User = get_user_model()


class PharmacyDailyReportTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.tz = ZoneInfo('Asia/Karachi')
        self.today_pk = timezone.now().astimezone(self.tz).date()
        self.tomorrow_pk = self.today_pk + datetime.timedelta(days=1)

        self.super_admin = User.objects.create_user(
            username='ph_super', password=None, first_name='Super', last_name='Admin', is_superuser=True
        )
        self.admin = User.objects.create_user(
            username='ph_admin', password=None, first_name='Site', last_name='Admin'
        )
        StaffMember.objects.create(
            user=self.admin, first_name='Site', last_name='Admin',
            role=StaffRole.ADMIN, employee_id='PH-ADM-1', hire_date=datetime.date(2023, 1, 1),
            lifecycle_stage='active',
        )

        self.accountant = User.objects.create_user(
            username='ph_acc', password=None, first_name='Fin', last_name='Accountant'
        )
        StaffMember.objects.create(
            user=self.accountant, first_name='Fin', last_name='Accountant',
            role=StaffRole.ACCOUNTANT, employee_id='PH-ACC-1', hire_date=datetime.date(2023, 1, 1),
            lifecycle_stage='active',
        )

        self.nurse = User.objects.create_user(username='ph_nurse', password=None)
        StaffMember.objects.create(
            user=self.nurse, first_name='Test', last_name='Nurse',
            role=StaffRole.NURSE, employee_id='PH-RN-1', hire_date=datetime.date(2023, 1, 1),
            lifecycle_stage='active',
        )

        self.care_mgr = User.objects.create_user(username='ph_cm', password=None)
        StaffMember.objects.create(
            user=self.care_mgr, first_name='Care', last_name='Mgr',
            role=StaffRole.CARE_MANAGER, employee_id='PH-CM-1', hire_date=datetime.date(2023, 1, 1),
            lifecycle_stage='active',
        )

        self.crm = User.objects.create_user(username='ph_crm', password=None)
        StaffMember.objects.create(
            user=self.crm, first_name='CRM', last_name='Exec',
            role=StaffRole.CRM_EXECUTIVE, employee_id='PH-CRM-1', hire_date=datetime.date(2023, 1, 1),
            lifecycle_stage='active',
        )

        self.family_user = User.objects.create_user(username='ph_family', password=None)
        UserProfile.objects.create(user=self.family_user, role=UserRole.PATIENT_FAMILY)
        Patient.objects.create(
            mr_number='MR-PH-01', first_name='Fam', last_name='Patient',
            date_of_birth=datetime.date(1975, 5, 5), gender='M',
            address='Islamabad', primary_diagnosis='Care', portal_user=self.family_user,
        )

        self.ph1 = Pharmacy.objects.get(name='Pharmacy 1')
        self.ph2 = Pharmacy.objects.get(name='Pharmacy 2')

    def test_seeded_pharmacies_exist_and_can_be_renamed_not_deleted(self):
        self.assertEqual(self.ph1.name, 'Pharmacy 1')
        self.assertEqual(self.ph2.name, 'Pharmacy 2')

        self.client.force_authenticate(user=self.admin)
        res = self.client.patch(
            f'/api/pharmacy/branches/{self.ph1.id}/',
            {'name': 'Pharmacy Gulberg'},
            format='json',
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.ph1.refresh_from_db()
        self.assertEqual(self.ph1.name, 'Pharmacy Gulberg')

        del_res = self.client.delete(f'/api/pharmacy/branches/{self.ph1.id}/')
        self.assertEqual(del_res.status_code, status.HTTP_405_METHOD_NOT_ALLOWED)
        with self.assertRaises(ValidationError):
            self.ph1.delete()

    def test_permissions_for_pharmacy_reports(self):
        # Unauthenticated -> 401
        res_anon = self.client.get('/api/pharmacy/daily-reports/')
        self.assertEqual(res_anon.status_code, status.HTTP_401_UNAUTHORIZED)

        # Nurse, Care Manager, CRM, Family -> 403 on GET & POST
        for u in (self.nurse, self.care_mgr, self.crm, self.family_user):
            self.client.force_authenticate(user=u)
            self.assertEqual(self.client.get('/api/pharmacy/daily-reports/').status_code, status.HTTP_403_FORBIDDEN)
            self.assertEqual(self.client.get('/api/pharmacy/branches/').status_code, status.HTTP_403_FORBIDDEN)

        # Accountant -> GET 200 (read-only), POST 403
        self.client.force_authenticate(user=self.accountant)
        self.assertEqual(self.client.get('/api/pharmacy/daily-reports/').status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.get('/api/pharmacy/branches/').status_code, status.HTTP_200_OK)
        post_acc = self.client.post(
            '/api/pharmacy/daily-reports/',
            {'pharmacy': self.ph1.id, 'report_date': self.today_pk.isoformat(), 'daily_sales': '100', 'daily_expense': '50'},
            format='json',
        )
        self.assertEqual(post_acc.status_code, status.HTTP_403_FORBIDDEN)

    def test_create_duplicate_validation_and_audit_trail(self):
        self.client.force_authenticate(user=self.admin)

        # Negative sales rejected
        bad_neg = self.client.post(
            '/api/pharmacy/daily-reports/',
            {
                'pharmacy': self.ph1.id,
                'report_date': self.today_pk.isoformat(),
                'daily_sales': '-10.00',
                'daily_expense': '5.00',
            },
            format='json',
        )
        self.assertEqual(bad_neg.status_code, status.HTTP_400_BAD_REQUEST)

        # Future Karachi date rejected
        bad_future = self.client.post(
            '/api/pharmacy/daily-reports/',
            {
                'pharmacy': self.ph1.id,
                'report_date': self.tomorrow_pk.isoformat(),
                'daily_sales': '1000.00',
                'daily_expense': '200.00',
            },
            format='json',
        )
        self.assertEqual(bad_future.status_code, status.HTTP_400_BAD_REQUEST)

        # Valid create
        closing_defaults = {
            'closing_time': '21:30:00',
            'first_invoice': 'INV-1001',
            'last_invoice': 'INV-1045',
            'total_profit': '6500.00',
            'home_deliveries': 4,
            'fuel_used': '450.00',
            'purchase': '8000.00',
            'credit_sales': '1500.00',
            'pending_cash': '900.00',
            'cash_in_counter': '10000.00',
            'cash_in_account': '15000.00',
            'closing_person_name': 'Site Admin',
            'closing_person_initials': 'SA',
        }
        create_res = self.client.post(
            '/api/pharmacy/daily-reports/',
            {
                'pharmacy': self.ph1.id,
                'report_date': self.today_pk.isoformat(),
                'daily_sales': '25000.00',
                'daily_expense': '7500.00',
                'notes': 'Evening shift close',
                **closing_defaults,
            },
            format='json',
        )
        self.assertEqual(create_res.status_code, status.HTTP_201_CREATED, create_res.content)
        report_id = create_res.data['id']
        self.assertEqual(Decimal(str(create_res.data['net'])), Decimal('17500.00'))

        # Duplicate create on same (pharmacy, report_date) returns 409
        dup_res = self.client.post(
            '/api/pharmacy/daily-reports/',
            {
                'pharmacy': self.ph1.id,
                'report_date': self.today_pk.isoformat(),
                'daily_sales': '30000.00',
                'daily_expense': '5000.00',
                **closing_defaults,
            },
            format='json',
        )
        self.assertEqual(dup_res.status_code, status.HTTP_409_CONFLICT)

        # Super admin edits existing row -> updates and records audit log
        self.client.force_authenticate(user=self.super_admin)
        patch_res = self.client.patch(
            f'/api/pharmacy/daily-reports/{report_id}/',
            {'daily_sales': '28000.00', 'daily_expense': '8000.00'},
            format='json',
        )
        self.assertEqual(patch_res.status_code, status.HTTP_200_OK)
        self.assertEqual(Decimal(str(patch_res.data['net'])), Decimal('20000.00'))

        audits = PharmacyDailyReportAudit.objects.filter(report_id=report_id).order_by('id')
        self.assertEqual(audits.count(), 2)
        self.assertEqual(audits[0].action, 'created')
        self.assertEqual(audits[0].actor, self.admin)
        self.assertEqual(audits[1].action, 'updated')
        self.assertEqual(audits[1].actor, self.super_admin)
        self.assertEqual(audits[1].previous_values['daily_sales'], '25000.00')
        self.assertEqual(audits[1].new_values['daily_sales'], '28000.00')

        # Hard delete via API blocked
        del_rep = self.client.delete(f'/api/pharmacy/daily-reports/{report_id}/')
        self.assertEqual(del_rep.status_code, status.HTTP_405_METHOD_NOT_ALLOWED)
        report = PharmacyDailyReport.objects.get(pk=report_id)
        with self.assertRaises(ValidationError):
            report.delete()

    def test_create_pharmacy_account_command_and_role_isolation(self):
        # 1. Create account for Pharmacy 1 via management command (interactive getpass only)
        generated_secret = secrets.token_urlsafe(16)
        out = StringIO()
        with patch('pharmacy.management.commands.create_pharmacy_account.getpass.getpass', side_effect=[generated_secret, generated_secret]):
            call_command('create_pharmacy_account', '--pharmacy', 'Pharmacy 1', '--username', 'ph_branch_1', stdout=out)

        self.ph1.refresh_from_db()
        ph1_user = self.ph1.assigned_user
        self.assertIsNotNone(ph1_user)
        self.assertEqual(ph1_user.username, 'ph_branch_1')
        self.assertFalse(ph1_user.is_staff)
        self.assertFalse(ph1_user.is_superuser)
        self.assertEqual(ph1_user.profile.role, UserRole.PHARMACY)
        self.assertTrue(ph1_user.check_password(generated_secret))

        # Cannot pass --password flag or create a duplicate account for same pharmacy
        with self.assertRaises(TypeError):
            call_command('create_pharmacy_account', pharmacy='Pharmacy 2', username='ph_branch_2', password=generated_secret)
        with patch('pharmacy.management.commands.create_pharmacy_account.getpass.getpass', side_effect=[generated_secret, generated_secret]):
            with self.assertRaises(CommandError):
                call_command('create_pharmacy_account', '--pharmacy', str(self.ph1.id), '--username', 'ph_branch_1_dup')

        # Link Pharmacy 2 account too
        ph2_user = User.objects.create_user(username='ph_branch_2')
        ph2_user.set_unusable_password()
        ph2_user.save()
        UserProfile.objects.create(user=ph2_user, role=UserRole.PHARMACY, status='active')
        self.ph2.assigned_user = ph2_user
        self.ph2.save(update_fields=['assigned_user'])

        # Admin seeds reports for Pharmacy 1 (2 days ago) and Pharmacy 2 (today)
        yesterday_pk = self.today_pk - datetime.timedelta(days=1)
        two_days_ago_pk = self.today_pk - datetime.timedelta(days=2)
        ph1_old = PharmacyDailyReport.objects.create(
            pharmacy=self.ph1, report_date=two_days_ago_pk,
            daily_sales=Decimal('5000.00'), daily_expense=Decimal('1000.00'),
            submitted_by=self.admin, updated_by=self.admin,
        )
        ph2_today = PharmacyDailyReport.objects.create(
            pharmacy=self.ph2, report_date=self.today_pk,
            daily_sales=Decimal('9000.00'), daily_expense=Decimal('2000.00'),
            submitted_by=ph2_user, updated_by=ph2_user,
        )

        self.client.force_authenticate(user=ph1_user)

        # /api/auth/me/ returns pharmacy metadata cleanly
        me_res = self.client.get('/api/auth/me/')
        self.assertEqual(me_res.status_code, status.HTTP_200_OK)
        self.assertEqual(me_res.data['role'], 'pharmacy')
        self.assertEqual(me_res.data['pharmacy_id'], self.ph1.id)
        self.assertEqual(me_res.data['pharmacy_name'], self.ph1.name)

        # Own branch visible; other branch 403; cannot rename
        branches_res = self.client.get('/api/pharmacy/branches/')
        self.assertEqual(branches_res.status_code, status.HTTP_200_OK)
        self.assertEqual([b['id'] for b in branches_res.data], [self.ph1.id])
        self.assertEqual(self.client.get(f'/api/pharmacy/branches/{self.ph2.id}/').status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(
            self.client.patch(f'/api/pharmacy/branches/{self.ph1.id}/', {'name': 'Hacked'}, format='json').status_code,
            status.HTTP_403_FORBIDDEN,
        )

        # Create report for today (defaults to own pharmacy) + yesterday
        ph_closing_fields = {
            'closing_time': '22:00:00',
            'first_invoice': 'B1-001',
            'last_invoice': 'B1-025',
            'total_profit': '3200.00',
            'home_deliveries': 3,
            'fuel_used': '300.00',
            'purchase': '4000.00',
            'credit_sales': '500.00',
            'pending_cash': '250.00',
            'cash_in_counter': '6000.00',
            'cash_in_account': '9000.00',
            'closing_person_name': 'Branch One Pharmacist',
            'closing_person_initials': 'BO',
        }
        create_today = self.client.post(
            '/api/pharmacy/daily-reports/',
            {
                'report_date': self.today_pk.isoformat(),
                'daily_sales': '12000.00',
                'daily_expense': '3000.00',
                **ph_closing_fields,
            },
            format='json',
        )
        self.assertEqual(create_today.status_code, status.HTTP_201_CREATED)
        ph1_today_id = create_today.data['id']
        self.assertEqual(create_today.data['pharmacy'], self.ph1.id)

        create_yest = self.client.post(
            '/api/pharmacy/daily-reports/',
            {
                'report_date': yesterday_pk.isoformat(),
                'daily_sales': '8000.00',
                'daily_expense': '1500.00',
                **ph_closing_fields,
            },
            format='json',
        )
        self.assertEqual(create_yest.status_code, status.HTTP_201_CREATED)
        ph1_yest_id = create_yest.data['id']

        # Edit today and yesterday -> 200 & writes audit trail with ph1_user
        self.assertEqual(
            self.client.patch(
                f'/api/pharmacy/daily-reports/{ph1_today_id}/',
                {'daily_sales': '13000.00'},
                format='json',
            ).status_code,
            status.HTTP_200_OK,
        )
        self.assertEqual(
            self.client.patch(
                f'/api/pharmacy/daily-reports/{ph1_yest_id}/',
                {'daily_expense': '2000.00'},
                format='json',
            ).status_code,
            status.HTTP_200_OK,
        )
        self.assertEqual(
            PharmacyDailyReportAudit.objects.filter(report_id=ph1_today_id, action='updated', actor=ph1_user).count(),
            1,
        )

        # Edit older than yesterday (2 days ago) -> 403 Forbidden
        self.assertEqual(
            self.client.patch(
                f'/api/pharmacy/daily-reports/{ph1_old.id}/',
                {'daily_sales': '6000.00'},
                format='json',
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )

        # Future date & negative amount -> 400
        self.assertEqual(
            self.client.post(
                '/api/pharmacy/daily-reports/',
                {'report_date': self.tomorrow_pk.isoformat(), 'daily_sales': '100', 'daily_expense': '10'},
                format='json',
            ).status_code,
            status.HTTP_400_BAD_REQUEST,
        )
        self.assertEqual(
            self.client.post(
                '/api/pharmacy/daily-reports/',
                {'report_date': self.today_pk.isoformat(), 'daily_sales': '-50', 'daily_expense': '10'},
                format='json',
            ).status_code,
            status.HTTP_400_BAD_REQUEST,
        )

        # Accessing or submitting Pharmacy 2 data -> 403 Forbidden
        self.assertEqual(
            self.client.get(f'/api/pharmacy/daily-reports/?pharmacy={self.ph2.id}').status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.get(f'/api/pharmacy/daily-reports/{ph2_today.id}/').status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.patch(f'/api/pharmacy/daily-reports/{ph2_today.id}/', {'daily_sales': '1'}, format='json').status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.post(
                '/api/pharmacy/daily-reports/',
                {'pharmacy': self.ph2.id, 'report_date': yesterday_pk.isoformat(), 'daily_sales': '10', 'daily_expense': '1'},
                format='json',
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )

        # List own reports only contains ph1 rows
        own_list = self.client.get('/api/pharmacy/daily-reports/')
        self.assertEqual(own_list.status_code, status.HTTP_200_OK)
        listed_pharmacies = {row['pharmacy'] for row in own_list.data['results']}
        self.assertEqual(listed_pharmacies, {self.ph1.id})

        # Every other system API returns 403 Forbidden for pharmacy role
        forbidden_endpoints = [
            '/api/dashboard/admin-overview/',
            '/api/patients/',
            '/api/bookings/',
            '/api/tracking/live-visits/',
            '/api/tracking/staff/1/route/',
            '/api/tracking/geofence-events/',
            '/api/tracking/sos/',
            '/api/billing/invoices/',
            '/api/documents/',
            '/api/staff/',
            '/api/pharmacy/medicines/',
            '/api/pharmacy/orders/',
            '/api/lab/orders/',
            '/api/equipment/rentals/',
            '/api/crm/leads/',
            '/api/reports/overview/',
        ]
        for ep in forbidden_endpoints:
            resp = self.client.get(ep)
            self.assertEqual(resp.status_code, status.HTTP_403_FORBIDDEN, f'Endpoint {ep} did not return 403 (got {resp.status_code})')

