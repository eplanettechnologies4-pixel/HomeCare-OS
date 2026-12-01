import datetime
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APITestCase

from accounts.models import UserProfile, UserRole
from bookings.models import Booking, BookingStatus
from patients.models import Patient
from staff.models import RosterAssignment, RosterWeek, StaffMember, StaffRole
from tracking.models import LiveVisit, LocationPing

User = get_user_model()


class TrackingPrivacyTests(APITestCase):
    """Focused role-based isolation tests for LiveVisitViewSet and StaffRouteView."""

    def setUp(self):
        now = timezone.now()
        today = now.date()

        def mk_staff(username, role, stage='active', is_staff=False, is_superuser=False):
            if is_superuser:
                u = User.objects.create_superuser(username=username, email=f'{username}@test.com', password='Pass123!')
            else:
                u = User.objects.create_user(username=username, password='Pass123!', is_staff=is_staff)
            s = StaffMember.objects.create(
                user=u,
                first_name=username,
                last_name='Staff',
                role=role,
                employee_id=f'TP-{u.id}',
                hire_date=datetime.date(2023, 1, 1),
                lifecycle_stage=stage,
                is_active=True,
            )
            return u, s

        self.super_u, self.super_s = mk_staff('tp_super', StaffRole.ADMIN, is_superuser=True)
        self.admin_u, self.admin_s = mk_staff('tp_admin', StaffRole.ADMIN, is_staff=True)
        self.bm_u, self.bm_s = mk_staff('tp_bm', StaffRole.BRANCH_MANAGER, is_staff=True)
        self.cm_u, self.cm_s = mk_staff('tp_cm', StaffRole.CARE_MANAGER)

        self.nurse1_u, self.nurse1_s = mk_staff('tp_rn1', StaffRole.NURSE)
        self.nurse2_u, self.nurse2_s = mk_staff('tp_rn2', StaffRole.NURSE)
        self.doc_sup_u, self.doc_sup_s = mk_staff('tp_doc_sup', StaffRole.DOCTOR)
        self.physio_u, self.physio_s = mk_staff('tp_physio', StaffRole.PHYSIO)

        self.trainee_u, self.trainee_s = mk_staff('tp_trainee', StaffRole.NURSE, stage='trainee')
        self.acc_u, self.acc_s = mk_staff('tp_acc', StaffRole.ACCOUNTANT)
        self.crm_u, self.crm_s = mk_staff('tp_crm', StaffRole.CRM_EXECUTIVE)
        self.lab_u, self.lab_s = mk_staff('tp_lab', StaffRole.LAB_TECH)
        self.rider_u, self.rider_s = mk_staff('tp_rider', StaffRole.DELIVERY_RIDER)

        self.fam1_u = User.objects.create_user(username='tp_fam1', password='Pass123!')
        UserProfile.objects.create(user=self.fam1_u, role=UserRole.PATIENT_FAMILY)
        self.fam2_u = User.objects.create_user(username='tp_fam2', password='Pass123!')
        UserProfile.objects.create(user=self.fam2_u, role=UserRole.PATIENT_FAMILY)

        self.pt1 = Patient.objects.create(
            first_name='P1', last_name='Home', mr_number='TP-MR-1',
            date_of_birth=datetime.date(1970, 1, 1), address='Addr 1',
            latitude=33.71, longitude=73.05, portal_user=self.fam1_u,
        )
        self.pt2 = Patient.objects.create(
            first_name='P2', last_name='Home', mr_number='TP-MR-2',
            date_of_birth=datetime.date(1972, 2, 2), address='Addr 2',
            latitude=33.72, longitude=73.06, portal_user=self.fam2_u,
        )

        rw = RosterWeek.objects.create(
            week_start_date=today - datetime.timedelta(days=today.weekday()),
            status=RosterWeek.Status.PUBLISHED,
        )
        self.ra1 = RosterAssignment.objects.create(
            roster_week=rw, staff=self.nurse1_s, date=today,
            shift_name='Morning', start_time=datetime.time(8, 0), end_time=datetime.time(16, 0),
            supervisor=self.doc_sup_s, is_published=True,
        )
        self.bk1 = Booking.objects.create(
            patient=self.pt1, assigned_staff=self.nurse1_s, supervisor=self.doc_sup_s,
            roster_assignment=self.ra1, scheduled_time=now,
            status=BookingStatus.IN_PROGRESS, address='Addr 1', latitude=33.71, longitude=73.05,
        )
        self.bk2 = Booking.objects.create(
            patient=self.pt2, assigned_staff=self.nurse2_s,
            scheduled_time=now, status=BookingStatus.IN_PROGRESS,
            address='Addr 2', latitude=33.72, longitude=73.06,
        )

        self.lv1 = LiveVisit.objects.create(
            booking=self.bk1, staff=self.nurse1_s,
            current_latitude=33.7101, current_longitude=73.0501, last_ping_at=now,
        )
        self.lv2 = LiveVisit.objects.create(
            booking=self.bk2, staff=self.nurse2_s,
            current_latitude=33.7201, current_longitude=73.0601, last_ping_at=now,
        )

        LocationPing.objects.create(staff=self.nurse1_s, booking=self.bk1, latitude=33.7101, longitude=73.0501)
        LocationPing.objects.create(staff=self.nurse2_s, booking=self.bk2, latitude=33.7201, longitude=73.0601)

    def _live_ids(self, res):
        rows = res.json().get('results', res.json() if isinstance(res.json(), list) else [])
        return {r['booking'] for r in rows}

    def test_live_visits_role_matrix(self):
        # Admin, super_admin, branch_manager, care_manager see all active visits
        for u in (self.super_u, self.admin_u, self.bm_u, self.cm_u):
            self.client.force_authenticate(user=u)
            res = self.client.get('/api/tracking/live-visits/')
            self.assertEqual(res.status_code, 200, f'Failed for {u.username}')
            self.assertEqual(self._live_ids(res), {self.bk1.id, self.bk2.id})

        # Nurse 1 sees only own live visit; cannot retrieve Nurse 2's visit
        self.client.force_authenticate(user=self.nurse1_u)
        res_n1 = self.client.get('/api/tracking/live-visits/')
        self.assertEqual(res_n1.status_code, 200)
        self.assertEqual(self._live_ids(res_n1), {self.bk1.id})
        self.assertEqual(self.client.get(f'/api/tracking/live-visits/{self.lv2.id}/').status_code, 404)

        # Supervisor doctor sees only supervised visit bk1, not unsupervised bk2
        self.client.force_authenticate(user=self.doc_sup_u)
        res_doc = self.client.get('/api/tracking/live-visits/')
        self.assertEqual(res_doc.status_code, 200)
        self.assertEqual(self._live_ids(res_doc), {self.bk1.id})

        # Physio with no active visits sees empty list
        self.client.force_authenticate(user=self.physio_u)
        res_ph = self.client.get('/api/tracking/live-visits/')
        self.assertEqual(res_ph.status_code, 200)
        self.assertEqual(self._live_ids(res_ph), set())

        # Family sees only own patient's visit; 403 on other patient's visit
        self.client.force_authenticate(user=self.fam1_u)
        res_f1 = self.client.get('/api/tracking/live-visits/')
        self.assertEqual(res_f1.status_code, 200)
        self.assertEqual(self._live_ids(res_f1), {self.bk1.id})
        self.assertEqual(self.client.get(f'/api/tracking/live-visits/{self.lv2.id}/').status_code, 403)

        # Forbidden roles -> 403
        for u in (self.trainee_u, self.acc_u, self.crm_u, self.lab_u, self.rider_u):
            self.client.force_authenticate(user=u)
            res_forb = self.client.get('/api/tracking/live-visits/')
            self.assertEqual(res_forb.status_code, 403, f'Expected 403 for {u.username}')

    def test_staff_route_role_matrix(self):
        # Admin, super_admin, branch_manager, care_manager see any staff route
        for u in (self.super_u, self.admin_u, self.bm_u, self.cm_u):
            self.client.force_authenticate(user=u)
            self.assertEqual(self.client.get(f'/api/tracking/staff/{self.nurse1_s.id}/route/').status_code, 200)
            self.assertEqual(self.client.get(f'/api/tracking/staff/{self.nurse2_s.id}/route/').status_code, 200)

        # Nurse 1 sees own route (200), forbidden on Nurse 2's route (403)
        self.client.force_authenticate(user=self.nurse1_u)
        res_own = self.client.get(f'/api/tracking/staff/{self.nurse1_s.id}/route/')
        self.assertEqual(res_own.status_code, 200)
        self.assertEqual(len(res_own.json()['pings']), 1)
        self.assertEqual(self.client.get(f'/api/tracking/staff/{self.nurse2_s.id}/route/').status_code, 403)

        # Doctor / Physio forbidden on another staff member's route (403), allowed on own (200)
        self.client.force_authenticate(user=self.doc_sup_u)
        self.assertEqual(self.client.get(f'/api/tracking/staff/{self.doc_sup_s.id}/route/').status_code, 200)
        self.assertEqual(self.client.get(f'/api/tracking/staff/{self.nurse1_s.id}/route/').status_code, 403)

        self.client.force_authenticate(user=self.physio_u)
        self.assertEqual(self.client.get(f'/api/tracking/staff/{self.physio_s.id}/route/').status_code, 200)
        self.assertEqual(self.client.get(f'/api/tracking/staff/{self.nurse1_s.id}/route/').status_code, 403)

        # Family, trainee, accountant, crm_executive, lab_tech, delivery_rider -> 403
        for u in (self.fam1_u, self.trainee_u, self.acc_u, self.crm_u, self.lab_u, self.rider_u):
            self.client.force_authenticate(user=u)
            self.assertEqual(
                self.client.get(f'/api/tracking/staff/{self.nurse1_s.id}/route/').status_code,
                403,
                f'Expected 403 for {u.username}',
            )

