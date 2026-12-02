import datetime
from zoneinfo import ZoneInfo

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from accounts.models import AuditLog
from bookings.models import Booking, CareType
from patients.models import Patient
from staff.models import RosterAssignment, StaffMember, StaffRole

User = get_user_model()


class PatientFirstStaffDutiesTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.today = timezone.now().astimezone(ZoneInfo('Asia/Karachi')).date()

        self.admin_user = User.objects.create_user(username='sd_admin', password=None, first_name='Ops', last_name='Admin')
        StaffMember.objects.create(
            user=self.admin_user, first_name='Ops', last_name='Admin',
            role=StaffRole.ADMIN, employee_id='SD-ADM-1',
            hire_date=datetime.date(2022, 1, 1), lifecycle_stage='active',
        )

        self.cm_user = User.objects.create_user(username='sd_cm', password=None, first_name='Hina', last_name='Malik')
        self.cm_staff = StaffMember.objects.create(
            user=self.cm_user, first_name='Hina', last_name='Malik',
            role=StaffRole.CARE_MANAGER, employee_id='SD-CM-1',
            hire_date=datetime.date(2022, 1, 1), lifecycle_stage='active',
        )

        self.nurse_user = User.objects.create_user(username='sd_nurse', password=None, first_name='Sadia', last_name='RN')
        self.nurse_staff = StaffMember.objects.create(
            user=self.nurse_user, first_name='Sadia', last_name='RN',
            role=StaffRole.NURSE, employee_id='SD-RN-1',
            hire_date=datetime.date(2022, 1, 1), lifecycle_stage='active',
        )

        self.driver_user = User.objects.create_user(username='sd_driver', password=None, first_name='Aslam', last_name='Driver')
        self.driver_staff = StaffMember.objects.create(
            user=self.driver_user, first_name='Aslam', last_name='Driver',
            role=StaffRole.DELIVERY_RIDER, employee_id='SD-DRV-1',
            hire_date=datetime.date(2022, 1, 1), lifecycle_stage='active',
        )

        self.lt_patient = Patient.objects.create(
            mr_number='MR-SD-LT-1',
            first_name='Amina',
            last_name='Khan',
            date_of_birth=datetime.date(1955, 4, 12),
            gender='F',
            phone='03001110001',
            address='House 14, F-8/3 Islamabad',
            primary_diagnosis='Post-Stroke Rehab',
            care_type=Patient.CareType.LONG_TERM,
            is_active=True,
        )
        self.st_patient = Patient.objects.create(
            mr_number='MR-SD-ST-1',
            first_name='Bilal',
            last_name='Ahmed',
            date_of_birth=datetime.date(1990, 8, 20),
            gender='M',
            phone='03002220002',
            address='House 9, G-11/2 Islamabad',
            primary_diagnosis='IV Antibiotic Course',
            care_type=Patient.CareType.SHORT_TERM,
            is_active=True,
        )

    def test_patient_summary_permissions_and_auto_load(self):
        url = f'/api/staff/roster/patient-summary/{self.lt_patient.id}/'

        # Nurse cannot access admin/manager staff-duties summary
        self.client.force_authenticate(user=self.nurse_user)
        self.assertEqual(self.client.get(url).status_code, status.HTTP_403_FORBIDDEN)

        # Admin gets auto-populated patient metadata
        self.client.force_authenticate(user=self.admin_user)
        res = self.client.get(url)
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data['patient']['mr_number'], 'MR-SD-LT-1')
        self.assertEqual(res.data['patient']['care_type'], 'LONG_TERM')

    def test_long_term_weekly_and_monthly_roster_with_transport_modes(self):
        self.client.force_authenticate(user=self.admin_user)
        url = '/api/staff/roster/assign-patient-duty/'

        # 1. Weekly schedule with Company Daily transport & Care Manager assignment
        monday = self.today + datetime.timedelta(days=(7 - self.today.weekday()) % 7)
        res_weekly = self.client.post(
            url,
            {
                'patient_id': self.lt_patient.id,
                'care_type': 'LONG_TERM',
                'staff_id': self.nurse_staff.id,
                'care_manager_id': self.cm_staff.id,
                'schedule_scope': 'weekly',
                'weeks': 2,
                'repeat_days': ['mon', 'wed', 'fri'],
                'date': monday.isoformat(),
                'start_time': '08:00',
                'end_time': '16:00',
                'transport_mode': 'company_daily',
                'driver_id': self.driver_staff.id,
                'driver_pickup_time': '07:30',
                'transport_notes': 'Company van morning pickup',
                'is_published': True,
            },
            format='json',
        )
        self.assertEqual(res_weekly.status_code, status.HTTP_201_CREATED, msg=res_weekly.data)
        self.assertEqual(res_weekly.data['assignments_count'], 6)
        self.assertEqual(res_weekly.data['transport_mode'], 'company_daily')
        self.assertTrue(res_weekly.data['transport_needed'])

        self.lt_patient.refresh_from_db()
        self.assertEqual(self.lt_patient.assigned_care_manager_id, self.cm_staff.id)

        first_ra = RosterAssignment.objects.filter(patients=self.lt_patient).first()
        self.assertEqual(first_ra.transport_mode, 'company_daily')
        self.assertEqual(first_ra.driver_id, self.driver_staff.id)

        # 2. Monthly schedule (30d) with By Patient transport on a second month start
        month_start = monday + datetime.timedelta(days=14)
        res_monthly = self.client.post(
            url,
            {
                'patient_id': self.lt_patient.id,
                'care_type': 'LONG_TERM',
                'staff_id': self.nurse_staff.id,
                'schedule_scope': 'monthly',
                'repeat_days': ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
                'date': month_start.isoformat(),
                'start_time': '08:00',
                'end_time': '16:00',
                'transport_mode': 'by_patient',
                'transport_notes': 'Family provides daily pick & drop',
                'is_published': True,
            },
            format='json',
        )
        self.assertEqual(res_monthly.status_code, status.HTTP_201_CREATED, msg=res_monthly.data)
        self.assertEqual(res_monthly.data['assignments_count'], 30)
        self.assertEqual(res_monthly.data['transport_mode'], 'by_patient')
        self.assertTrue(res_monthly.data['transport_needed'])

    def test_short_term_shift_assign_with_care_manager_and_by_patient_transport(self):
        self.client.force_authenticate(user=self.admin_user)
        res = self.client.post(
            '/api/staff/roster/assign-patient-duty/',
            {
                'patient_id': self.st_patient.id,
                'care_type': 'SHORT_TERM',
                'staff_id': self.nurse_staff.id,
                'care_manager_id': self.cm_staff.id,
                'date': self.today.isoformat(),
                'start_time': '10:00',
                'shift_duration': '2_hours',
                'service_type': 'short_service',
                'requested_item': 'IV Cannulation',
                'amount': '2000',
                'transport_mode': 'by_patient',
                'transport_notes': 'Patient family will drop nurse back',
            },
            format='json',
        )
        self.assertEqual(res.status_code, status.HTTP_201_CREATED, msg=res.data)
        self.assertEqual(res.data['care_type'], CareType.SHORT_TERM)
        self.assertEqual(res.data['assignments_count'], 0)
        self.assertEqual(len(res.data['booking_ids']), 1)

        booking = Booking.objects.get(pk=res.data['booking_ids'][0])
        self.assertIsNone(booking.roster_assignment)
        self.assertEqual(booking.assigned_staff_id, self.nurse_staff.id)
        self.assertEqual(booking.care_manager_name, self.cm_staff.full_name)
        self.assertEqual(booking.transport_mode, 'by_patient')
        self.assertTrue(booking.transport_needed)
        self.assertTrue(AuditLog.objects.filter(action='Patient Short-Term Duty Assigned').exists())

