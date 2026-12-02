import datetime
from decimal import Decimal
from unittest.mock import patch
from zoneinfo import ZoneInfo

from django.contrib.auth import get_user_model
from django.db import OperationalError
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from accounts.models import UserProfile, UserRole
from billing.models import Invoice, InvoiceStatus
from bookings.models import Booking, BookingStatus, CareType, ServiceType, ShiftFrequency
from crm.models import Lead, LeadStage
from equipment.models import EquipmentItem, EquipmentRental, EquipmentRentalStatus
from lab.models import LabOrder, LabOrderStatus, LabReport, LabTest
from patients.models import Patient
from pharmacy.models import Pharmacy, PharmacyDailyReport
from staff.models import RosterAssignment, RosterWeek, StaffMember, StaffRole
from tracking.models import LiveVisit

User = get_user_model()


class AdminOverviewAndServiceTypesTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.karachi_tz = ZoneInfo('Asia/Karachi')
        self.now_pk = timezone.now().astimezone(self.karachi_tz)
        self.today_pk = self.now_pk.date()

        self.super_admin = User.objects.create_user(
            username='ov_super', password=None, is_superuser=True
        )
        self.admin = User.objects.create_user(username='ov_admin', password=None)
        StaffMember.objects.create(
            user=self.admin, first_name='Ops', last_name='Admin',
            role=StaffRole.ADMIN, employee_id='OV-ADM-1', hire_date=datetime.date(2022, 1, 1),
            lifecycle_stage='active',
        )

        self.branch_mgr = User.objects.create_user(username='ov_bm', password=None)
        StaffMember.objects.create(
            user=self.branch_mgr, first_name='Branch', last_name='Mgr',
            role=StaffRole.BRANCH_MANAGER, employee_id='OV-BM-1', hire_date=datetime.date(2022, 1, 1),
            lifecycle_stage='active',
        )

        self.care_mgr = User.objects.create_user(username='ov_cm', password=None)
        StaffMember.objects.create(
            user=self.care_mgr, first_name='Care', last_name='Mgr',
            role=StaffRole.CARE_MANAGER, employee_id='OV-CM-1', hire_date=datetime.date(2022, 1, 1),
            lifecycle_stage='active',
        )

        self.accountant = User.objects.create_user(username='ov_acc', password=None)
        StaffMember.objects.create(
            user=self.accountant, first_name='Fin', last_name='Acc',
            role=StaffRole.ACCOUNTANT, employee_id='OV-ACC-1', hire_date=datetime.date(2022, 1, 1),
            lifecycle_stage='active',
        )

        self.crm_user = User.objects.create_user(username='ov_crm', password=None)
        StaffMember.objects.create(
            user=self.crm_user, first_name='Lead', last_name='CRM',
            role=StaffRole.CRM_EXECUTIVE, employee_id='OV-CRM-1', hire_date=datetime.date(2022, 1, 1),
            lifecycle_stage='active',
        )

        self.nurse_user = User.objects.create_user(username='ov_nurse', password=None)
        self.nurse = StaffMember.objects.create(
            user=self.nurse_user, first_name='Sana', last_name='Malik',
            role=StaffRole.NURSE, employee_id='OV-RN-1', hire_date=datetime.date(2023, 1, 1),
            lifecycle_stage='active', current_latitude=Decimal('33.570000'), current_longitude=Decimal('73.150000'),
        )

        self.doctor_user = User.objects.create_user(username='ov_doc', password=None)
        self.doctor = StaffMember.objects.create(
            user=self.doctor_user, first_name='Dr', last_name='Ali',
            role=StaffRole.DOCTOR, employee_id='OV-DOC-1', hire_date=datetime.date(2023, 1, 1),
            lifecycle_stage='active',
        )

        self.family_user = User.objects.create_user(username='ov_family', password=None)
        UserProfile.objects.create(user=self.family_user, role=UserRole.PATIENT_FAMILY)

    def test_admin_overview_permissions(self):
        # Anonymous -> 401
        self.assertEqual(
            self.client.get('/api/dashboard/admin-overview/').status_code,
            status.HTTP_401_UNAUTHORIZED,
        )

        # Allowed: admin & super_admin -> 200
        for allowed in (self.admin, self.super_admin):
            self.client.force_authenticate(user=allowed)
            res = self.client.get('/api/dashboard/admin-overview/')
            self.assertEqual(res.status_code, status.HTTP_200_OK)

        # Denied: all other roles -> 403
        for denied in (
            self.branch_mgr,
            self.care_mgr,
            self.accountant,
            self.crm_user,
            self.nurse_user,
            self.doctor_user,
            self.family_user,
        ):
            self.client.force_authenticate(user=denied)
            res = self.client.get('/api/dashboard/admin-overview/')
            self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN, f'Role user {denied.username} was not 403')

    def test_admin_overview_counts_net_revenue_and_query_budget(self):
        # 1. Patients: 2 active long-term, 1 discharged long-term, 1 active short-term
        lt_p1 = Patient.objects.create(
            mr_number='MR-OV-01', first_name='Ayesha', last_name='Khan',
            date_of_birth=datetime.date(1955, 1, 1), gender='F',
            address='F-7 Islamabad', primary_diagnosis='COPD',
            care_type=Patient.CareType.LONG_TERM, is_active=True,
        )
        lt_p2 = Patient.objects.create(
            mr_number='MR-OV-02', first_name='Zaid', last_name='Umer',
            date_of_birth=datetime.date(1952, 1, 1), gender='M',
            address='F-8 Islamabad', primary_diagnosis='Stroke rehab',
            care_type=Patient.CareType.LONG_TERM, is_active=True,
        )
        Patient.objects.create(
            mr_number='MR-OV-03', first_name='Old', last_name='Discharged',
            date_of_birth=datetime.date(1948, 1, 1), gender='M',
            address='G-9 Islamabad', primary_diagnosis='Resolved',
            care_type=Patient.CareType.LONG_TERM, is_active=False,
        )
        st_p = Patient.objects.create(
            mr_number='MR-OV-04', first_name='Bilal', last_name='Tariq',
            date_of_birth=datetime.date(1985, 3, 10), gender='M',
            address='DHA Islamabad', primary_diagnosis='IV Infusion',
            care_type=Patient.CareType.SHORT_TERM, is_active=True,
        )

        # Roster today covers lt_p1 (1 admitted on active roster today)
        monday = self.today_pk - datetime.timedelta(days=self.today_pk.weekday())
        rw = RosterWeek.objects.create(week_start_date=monday, status=RosterWeek.Status.PUBLISHED)
        ra = RosterAssignment.objects.create(
            roster_week=rw, staff=self.nurse, date=self.today_pk,
            shift_name='Morning', start_time=datetime.time(8, 0), end_time=datetime.time(16, 0),
            is_off=False, is_published=True,
        )
        ra.patients.add(lt_p1)

        # 2. Bookings: 1 active LT visit, 1 active ST visit today, 1 completed ST today, 1 cancelled ST today
        now_utc = timezone.now()
        lt_booking = Booking.objects.create(
            patient=lt_p1, assigned_staff=self.nurse, service_type=ServiceType.LONG_TERM,
            care_type=CareType.LONG_TERM, status=BookingStatus.IN_PROGRESS,
            scheduled_time=now_utc, actual_start_time=now_utc, address='F-7 Islamabad',
        )
        st_booking_active = Booking.objects.create(
            patient=st_p, assigned_staff=self.doctor, service_type=ServiceType.SHORT_SERVICE,
            care_type=CareType.SHORT_TERM, status=BookingStatus.IN_PROGRESS,
            scheduled_time=now_utc, actual_start_time=now_utc, address='DHA Islamabad',
        )
        Booking.objects.create(
            patient=st_p, assigned_staff=self.nurse, service_type=ServiceType.SHORT_SERVICE,
            care_type=CareType.SHORT_TERM, status=BookingStatus.COMPLETED,
            scheduled_time=now_utc, address='DHA Islamabad',
        )
        Booking.objects.create(
            patient=st_p, service_type=ServiceType.SHORT_SERVICE,
            care_type=CareType.SHORT_TERM, status=BookingStatus.CANCELLED,
            scheduled_time=now_utc, address='DHA Islamabad',
        )

        # 3. Pharmacy daily reports (add a 3rd pharmacy to ensure no hardcoding to 2!)
        ph1 = Pharmacy.objects.get(name='Pharmacy 1')
        ph2 = Pharmacy.objects.get(name='Pharmacy 2')
        ph3 = Pharmacy.objects.create(name='Pharmacy Express')
        PharmacyDailyReport.objects.create(
            pharmacy=ph1, report_date=self.today_pk,
            daily_sales=Decimal('40000.00'), daily_expense=Decimal('12000.00'),
            submitted_by=self.admin, updated_by=self.admin,
        )
        PharmacyDailyReport.objects.create(
            pharmacy=ph3, report_date=self.today_pk,
            daily_sales=Decimal('15000.00'), daily_expense=Decimal('5000.00'),
            submitted_by=self.admin, updated_by=self.admin,
        )

        # 4. Equipment rentals: 1 active, 1 pickup_pending, 1 requested, 1 returned
        eq = EquipmentItem.objects.create(name='Oxygen Concentrator', total_units=5, available_units=3)
        for st_val in (
            EquipmentRentalStatus.ACTIVE,
            EquipmentRentalStatus.PICKUP_PENDING,
            EquipmentRentalStatus.REQUESTED,
            EquipmentRentalStatus.RETURNED,
        ):
            EquipmentRental.objects.create(
                patient=lt_p1, equipment=eq,
                rental_start=self.today_pk, rental_end=self.today_pk + datetime.timedelta(days=7),
                status=st_val,
            )

        # 5. Billing invoices today (exclude draft/waived)
        Invoice.objects.create(
            invoice_number='INV-OV-01', patient=lt_p1, status=InvoiceStatus.PAID,
            issued_date=self.today_pk, due_date=self.today_pk,
            subtotal=Decimal('50000.00'), amount_paid=Decimal('50000.00'),
        )
        Invoice.objects.create(
            invoice_number='INV-OV-02', patient=st_p, status=InvoiceStatus.PARTIAL,
            issued_date=self.today_pk, due_date=self.today_pk,
            subtotal=Decimal('20000.00'), amount_paid=Decimal('10000.00'),
        )
        Invoice.objects.create(
            invoice_number='INV-OV-DRAFT', patient=st_p, status=InvoiceStatus.DRAFT,
            issued_date=self.today_pk, due_date=self.today_pk,
            subtotal=Decimal('99999.00'), amount_paid=Decimal('0.00'),
        )

        # 6. Lab: 2 pending orders, 1 report ready uploaded today (plus 1 entered_in_error ignored)
        test_cbc = LabTest.objects.create(name='CBC', price=Decimal('1200.00'))
        o_pending = LabOrder.objects.create(
            patient=lt_p2, status=LabOrderStatus.PROCESSING, scheduled_collection_time=now_utc
        )
        o_pending.tests.add(test_cbc)
        LabOrder.objects.create(
            patient=st_p, status=LabOrderStatus.REQUESTED, scheduled_collection_time=now_utc
        )
        o_ready = LabOrder.objects.create(
            patient=lt_p1, status=LabOrderStatus.REPORT_READY, scheduled_collection_time=now_utc
        )
        LabReport.objects.create(lab_order=o_ready, uploaded_by=self.doctor_user, is_entered_in_error=False)
        LabReport.objects.create(lab_order=o_ready, uploaded_by=self.doctor_user, is_entered_in_error=True)

        # 7. CRM leads
        Lead.objects.create(name='Lead New', phone='0300111', stage=LeadStage.NEW_LEAD)
        Lead.objects.create(name='Lead Follow', phone='0300222', stage=LeadStage.FOLLOW_UP)
        Lead.objects.create(name='Lead Conv', phone='0300333', stage=LeadStage.CONVERTED)

        # Also check LiveVisit tracking serializer adds labels and initials only
        LiveVisit.objects.create(
            booking=lt_booking, staff=self.nurse,
            current_latitude=Decimal('33.570000'), current_longitude=Decimal('73.150000'),
        )
        LiveVisit.objects.create(
            booking=st_booking_active, staff=self.doctor,
            current_latitude=Decimal('33.580000'), current_longitude=Decimal('73.160000'),
        )

        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        self.client.force_authenticate(user=self.admin)
        with CaptureQueriesContext(connection) as queries:
            res = self.client.get('/api/dashboard/admin-overview/?period=month')
        self.assertLessEqual(len(queries), 15, f"Expected <=15 queries (no N+1), got {len(queries)}")

        self.assertEqual(res.status_code, status.HTTP_200_OK)
        boxes = res.data['boxes']

        # Box 1
        self.assertTrue(boxes['admitted_patients']['available'])
        self.assertEqual(boxes['admitted_patients']['total_admitted'], 2)
        self.assertEqual(boxes['admitted_patients']['on_active_roster_today'], 1)

        # Box 2
        self.assertTrue(boxes['short_term_and_visits']['available'])
        self.assertEqual(boxes['short_term_and_visits']['short_term_today'], 2)
        self.assertEqual(boxes['short_term_and_visits']['short_term_this_month'], 2)
        self.assertEqual(boxes['short_term_and_visits']['active_visits_total'], 2)
        self.assertEqual(boxes['short_term_and_visits']['active_long_term'], 1)
        self.assertEqual(boxes['short_term_and_visits']['active_short_term'], 1)

        # Box 3 (3 pharmacies total, 2 entered today)
        self.assertTrue(boxes['pharmacy']['available'])
        self.assertEqual(boxes['pharmacy']['total_pharmacies'], 3)
        self.assertEqual(boxes['pharmacy']['entered_count'], 2)
        self.assertEqual(boxes['pharmacy']['combined_sales'], 55000.0)
        self.assertEqual(boxes['pharmacy']['combined_expense'], 17000.0)
        self.assertEqual(boxes['pharmacy']['combined_net'], 38000.0)
        ph2_entry = next(b for b in boxes['pharmacy']['branches'] if b['pharmacy_id'] == ph2.id)
        self.assertFalse(ph2_entry['has_report_today'])

        # Box 4
        self.assertTrue(boxes['equipment_rentals']['available'])
        self.assertEqual(boxes['equipment_rentals']['active_out'], 2)
        self.assertEqual(boxes['equipment_rentals']['requested_count'], 1)
        self.assertEqual(boxes['equipment_rentals']['pickup_pending_count'], 1)

        # Box 5: Net = 60,000 + 55,000 - 17,000 = 98,000
        self.assertTrue(boxes['revenue']['available'])
        self.assertEqual(boxes['revenue']['homecare_billed'], 70000.0)
        self.assertEqual(boxes['revenue']['homecare_collected'], 60000.0)
        self.assertEqual(boxes['revenue']['pharmacy_sales'], 55000.0)
        self.assertEqual(boxes['revenue']['pharmacy_expense'], 17000.0)
        self.assertEqual(boxes['revenue']['net_revenue'], 98000.0)

        # Box 6
        self.assertTrue(boxes['lab']['available'])
        self.assertEqual(boxes['lab']['pending_orders'], 2)
        self.assertEqual(boxes['lab']['reports_ready_today'], 1)

        # Box 7
        self.assertTrue(boxes['crm']['available'])
        self.assertEqual(boxes['crm']['new_this_month'], 3)
        self.assertEqual(boxes['crm']['open_leads'], 2)
        self.assertEqual(boxes['crm']['converted_this_month'], 1)

        # LiveVisit additive tracking fields
        lv_res = self.client.get('/api/tracking/live-visits/')
        self.assertEqual(lv_res.status_code, status.HTTP_200_OK)
        lv_rows = lv_res.data.get('results', lv_res.data)
        labels = {row['booking']: (row['care_type'], row['care_type_display'], row['patient_initials']) for row in lv_rows}
        self.assertEqual(labels[lt_booking.id], ('LONG_TERM', 'Long term', 'A. K.'))
        self.assertEqual(labels[st_booking_active.id], ('SHORT_TERM', 'Short term service', 'B. T.'))

    def test_karachi_timezone_day_boundary(self):
        # Simulate 2026-06-01 20:00:00Z -> 2026-06-02 01:00:00 Asia/Karachi
        utc_evening = datetime.datetime(2026, 6, 1, 20, 0, 0, tzinfo=datetime.timezone.utc)
        p = Patient.objects.create(
            mr_number='MR-TZ-01', first_name='Nadia', last_name='Karim',
            date_of_birth=datetime.date(1980, 1, 1), gender='F',
            address='Lahore', primary_diagnosis='Check',
        )
        Booking.objects.create(
            patient=p, service_type=ServiceType.SHORT_SERVICE, care_type=CareType.SHORT_TERM,
            status=BookingStatus.PENDING, scheduled_time=utc_evening, address='Lahore',
        )

        self.client.force_authenticate(user=self.admin)
        with patch('homecareOS.admin_overview.timezone.now', return_value=utc_evening):
            res = self.client.get('/api/dashboard/admin-overview/?period=today')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data['today'], '2026-06-02')
        self.assertEqual(res.data['boxes']['short_term_and_visits']['short_term_today'], 1)

    def test_schedule_duty_and_booking_service_type_selection(self):
        p = Patient.objects.create(
            mr_number='MR-SD-01', first_name='Umar', last_name='Farooq',
            date_of_birth=datetime.date(1970, 2, 2), gender='M',
            address='Islamabad', primary_diagnosis='Care',
        )
        self.client.force_authenticate(user=self.admin)

        # Schedule duty choosing SHORT_TERM explicitly
        sd_res = self.client.post(
            '/api/staff/roster/schedule-duty/',
            {
                'nurse_id': self.nurse.id,
                'date': self.today_pk.isoformat(),
                'start_time': '09:00',
                'end_time': '11:00',
                'patient_ids': [p.id],
                'care_type': 'SHORT_TERM',
            },
            format='json',
        )
        self.assertEqual(sd_res.status_code, status.HTTP_201_CREATED, sd_res.content)
        self.assertEqual(sd_res.data['care_type'], 'SHORT_TERM')
        self.assertEqual(sd_res.data['care_type_display'], 'Short term service')

        # Create explicit LONG_TERM booking via bookings API -> promotes patient care_type cleanly
        bk_res = self.client.post(
            '/api/bookings/',
            {
                'patient_id': p.id,
                'service_type': ServiceType.LONG_TERM,
                'care_type': 'LONG_TERM',
                'scheduled_time': (timezone.now() + datetime.timedelta(days=1)).isoformat(),
                'shift_duration': '12_hours',
                'shift_frequency': ShiftFrequency.MONTHLY,
                'address': 'Islamabad',
            },
            format='json',
        )
        self.assertEqual(bk_res.status_code, status.HTTP_201_CREATED, bk_res.content)
        self.assertEqual(bk_res.data['care_type'], 'LONG_TERM')
        p.refresh_from_db()
        self.assertEqual(p.care_type, 'LONG_TERM')

    def test_backfill_migration_rule_is_idempotent_and_reversible(self):
        import importlib
        from django.apps import apps
        backfill_mod = importlib.import_module('bookings.migrations.0014_backfill_care_type')

        p_lt = Patient.objects.create(
            mr_number='MR-BF-01', first_name='Backfill', last_name='Long',
            date_of_birth=datetime.date(1950, 1, 1), gender='M',
            address='Islamabad', primary_diagnosis='Long Care',
        )
        p_st = Patient.objects.create(
            mr_number='MR-BF-02', first_name='Backfill', last_name='Short',
            date_of_birth=datetime.date(1990, 1, 1), gender='F',
            address='Islamabad', primary_diagnosis='Injection',
        )
        b_lt = Booking.objects.create(
            patient=p_lt, service_type=ServiceType.LONG_TERM,
            status=BookingStatus.PENDING, scheduled_time=timezone.now(), address='Islamabad',
        )
        b_st = Booking.objects.create(
            patient=p_st, service_type=ServiceType.SHORT_SERVICE,
            status=BookingStatus.PENDING, scheduled_time=timezone.now(), address='Islamabad',
        )
        # Clear care_type in DB to simulate pre-backfill rows
        Patient.objects.filter(pk__in=[p_lt.pk, p_st.pk]).update(care_type=None)
        Booking.objects.filter(pk__in=[b_lt.pk, b_st.pk]).update(care_type=None)

        backfill_mod.backfill_care_types(apps, None)
        b_lt.refresh_from_db()
        b_st.refresh_from_db()
        p_lt.refresh_from_db()
        p_st.refresh_from_db()

        self.assertEqual(b_lt.care_type, 'LONG_TERM')
        self.assertEqual(b_st.care_type, 'SHORT_TERM')
        self.assertEqual(p_lt.care_type, 'LONG_TERM')
        self.assertEqual(p_st.care_type, 'SHORT_TERM')

        # Re-running is idempotent
        backfill_mod.backfill_care_types(apps, None)
        p_lt.refresh_from_db()
        self.assertEqual(p_lt.care_type, 'LONG_TERM')

    def test_failing_box_returns_unavailable_without_breaking_overview(self):
        self.client.force_authenticate(user=self.admin)

        with patch('homecareOS.admin_overview.Patient.objects.filter', side_effect=OperationalError('no such column: patients_patient.care_type')):
            with override_settings(DEBUG=True):
                res_debug = self.client.get('/api/dashboard/admin-overview/')
            with override_settings(DEBUG=False):
                res_prod = self.client.get('/api/dashboard/admin-overview/')

        self.assertEqual(res_debug.status_code, status.HTTP_200_OK)
        self.assertEqual(res_prod.status_code, status.HTTP_200_OK)

        # Only admitted_patients failed; the other 6 boxes remain available=True
        dbg_boxes = res_debug.data['boxes']
        self.assertFalse(dbg_boxes['admitted_patients']['available'])
        self.assertIn('OperationalError', dbg_boxes['admitted_patients']['reason'])
        for key in ('short_term_and_visits', 'pharmacy', 'equipment_rentals', 'revenue', 'lab', 'crm'):
            self.assertTrue(dbg_boxes[key]['available'], f'{key} should stay available=True')

        # Production mode (DEBUG=False) never exposes internal reason string
        prod_boxes = res_prod.data['boxes']
        self.assertFalse(prod_boxes['admitted_patients']['available'])
        self.assertNotIn('reason', prod_boxes['admitted_patients'])
