import datetime
import tempfile
from unittest.mock import patch
from zoneinfo import ZoneInfo

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient, APITestCase

from accounts.models import AuditLog, UserProfile, UserRole
from bookings.models import Booking, BookingStatus, ServiceType
from documents.models import Document
from lab.models import LabOrder, LabReport
from notifications.models import Notification
from patients.models import (
    DoctorNote,
    LabResult,
    MARAdministration,
    NurseNote,
    Patient,
    Prescription,
    VitalSign,
)
from staff.models import (
    DutyPIN,
    PatientFileAccessEvent,
    PatientFileUnlock,
    RosterAssignment,
    RosterWeek,
    StaffDocument,
    StaffMember,
    StaffRole,
    StaffStageEvent,
)
from staff_portal.models import NurseVisit
from tracking.models import GeofenceEvent, LiveVisit, LocationPing

User = get_user_model()

VALID_PDF = b'%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n'
VALID_PNG = (
    b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01'
    b'\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc```\x00\x00'
    b'\x00\x04\x00\x01\xf6\x178U\x00\x00\x00\x00IEND\xaeB`\x82'
)


class MutableClock:
    """Deterministic controllable clock compatible with patching django.utils.timezone.now."""

    def __init__(self, initial_dt):
        self.current = initial_dt

    def __call__(self):
        return self.current

    def set(self, dt):
        self.current = dt
        return self.current

    def advance(self, **kwargs):
        self.current = self.current + datetime.timedelta(**kwargs)
        return self.current


class FullCycleE2ETests(APITestCase):
    """
    One ordered full-cycle end-to-end API scenario (Steps 1-15) executed twice:
      - PATIENT_FILE_PIN_REQUIRED=False
      - PATIENT_FILE_PIN_REQUIRED=True
    Time control approach:
      freezegun is not installed in this environment; all backend modules invoke
      `django.utils.timezone.now()`, so tests patch `django.utils.timezone.now`
      with a deterministic MutableClock in Asia/Karachi.
    """

    def setUp(self):
        self._tmp_media = tempfile.TemporaryDirectory()
        self._tmp_private = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp_media.cleanup)
        self.addCleanup(self._tmp_private.cleanup)

        self._media_override = override_settings(
            MEDIA_ROOT=self._tmp_media.name,
            PRIVATE_MEDIA_ROOT=self._tmp_private.name,
        )
        self._media_override.enable()
        self.addCleanup(self._media_override.disable)

        self.tz = ZoneInfo('Asia/Karachi')
        # Wednesday 2026-12-02 09:00 PKT (weekday() == 2)
        self.start_dt = datetime.datetime(2026, 12, 2, 9, 0, 0, tzinfo=self.tz)
        self.clock = MutableClock(self.start_dt)

    def _pdf(self, name):
        return SimpleUploadedFile(name, VALID_PDF, content_type='application/pdf')

    def _png(self, name):
        return SimpleUploadedFile(name, VALID_PNG, content_type='image/png')

    def _login(self, username, password):
        c = APIClient()
        res = c.post('/api/auth/login/', {'username': username, 'password': password}, format='json')
        if res.status_code == 200 and 'access' in res.json():
            c.credentials(HTTP_AUTHORIZATION=f"Bearer {res.json()['access']}")
        return c, res

    def _unlock_for_staff(self, admin_client, staff_client, staff_id, patient_id):
        pins_res = admin_client.get(f'/api/staff/duty-pins/?staff_id={staff_id}')
        self.assertEqual(pins_res.status_code, 200, f'DutyPIN list failed: {pins_res.content}')
        pin_id = pins_res.json()['results'][0]['id']
        rev_res = admin_client.get(f'/api/staff/duty-pins/{pin_id}/reveal/')
        self.assertEqual(rev_res.status_code, 200, f'DutyPIN reveal failed: {rev_res.content}')
        raw_pin = rev_res.json()['pin']
        u_res = staff_client.post(f'/api/patients/{patient_id}/unlock/', {'pin': raw_pin}, format='json')
        self.assertEqual(u_res.status_code, 200, f'Unlock failed: {u_res.content}')
        return pin_id, raw_pin

    def _run_full_cycle(self, pin_required: bool):
        label_mode = 'PIN_ON' if pin_required else 'PIN_OFF'

        with patch('django.utils.timezone.now', side_effect=self.clock):
            # ── Base Actors (Pre-existing Admin, Super Admin, Doctor, Driver, Buddy, Unrelated Nurse) ──
            sa_user = User.objects.create_superuser('e2e_sa', 'sa@e2e.test', 'SuperPass123!')
            StaffMember.objects.create(
                user=sa_user, first_name='Chief', last_name='SuperAdmin',
                role='super_admin', employee_id='E2E-SA-1',
                hire_date=datetime.date(2020, 1, 1), lifecycle_stage='active',
            )

            adm_user = User.objects.create_user('e2e_admin', 'adm@e2e.test', 'AdminPass123!', is_staff=True)
            StaffMember.objects.create(
                user=adm_user, first_name='System', last_name='Admin',
                role=StaffRole.ADMIN, employee_id='E2E-ADM-1',
                hire_date=datetime.date(2021, 1, 1), lifecycle_stage='active',
            )

            doc_user = User.objects.create_user('e2e_doc', 'doc@e2e.test', 'DocPass123!')
            doc_staff = StaffMember.objects.create(
                user=doc_user, first_name='Raza', last_name='Consultant',
                role=StaffRole.DOCTOR, employee_id='E2E-DOC-1',
                phone='+923001000001', hire_date=datetime.date(2021, 1, 1), lifecycle_stage='active',
            )

            drv_user = User.objects.create_user('e2e_driver', 'drv@e2e.test', 'DrvPass123!')
            drv_staff = StaffMember.objects.create(
                user=drv_user, first_name='Rashid', last_name='Driver',
                role=StaffRole.DELIVERY_RIDER, employee_id='E2E-DRV-1',
                phone='+923001000002', hire_date=datetime.date(2021, 1, 1), lifecycle_stage='active',
            )

            buddy_user = User.objects.create_user('e2e_buddy', 'bud@e2e.test', 'BudPass123!')
            buddy_staff = StaffMember.objects.create(
                user=buddy_user, first_name='Hina', last_name='Buddy',
                role=StaffRole.NURSE, employee_id='E2E-BUD-1',
                phone='+923001000003', hire_date=datetime.date(2022, 1, 1), lifecycle_stage='active',
            )

            other_nurse_user = User.objects.create_user('e2e_other_rn', 'oth@e2e.test', 'OthPass123!')
            other_nurse_staff = StaffMember.objects.create(
                user=other_nurse_user, first_name='Saima', last_name='Unrelated',
                role=StaffRole.NURSE, employee_id='E2E-OTH-1',
                phone='+923001000004', hire_date=datetime.date(2022, 1, 1), lifecycle_stage='active',
            )

            # A pre-existing patient already on system to confirm scoping isolation
            other_patient = Patient.objects.create(
                first_name='Other', last_name='Patient', mr_number='E2E-MR-OTHER',
                patient_code='E2E-PT-OTHER', date_of_birth=datetime.date(1970, 1, 1),
                gender='M', address='G-11 Islamabad', primary_diagnosis='Asthma',
            )

            sa_client, sa_login = self._login('e2e_sa', 'SuperPass123!')
            self.assertEqual(sa_login.status_code, 200, f'[{label_mode}][Setup] SuperAdmin login failed')
            admin_client, adm_login = self._login('e2e_admin', 'AdminPass123!')
            self.assertEqual(adm_login.status_code, 200, f'[{label_mode}][Setup] Admin login failed')
            doc_client, doc_login = self._login('e2e_doc', 'DocPass123!')
            self.assertEqual(doc_login.status_code, 200, f'[{label_mode}][Setup] Doctor login failed')
            other_rn_client, _ = self._login('e2e_other_rn', 'OthPass123!')
            buddy_client, _ = self._login('e2e_buddy', 'BudPass123!')

            # ================================================================
            # STEP 1: NEW NURSE ACCOUNT (trainee, activate, wrong code, gating)
            # ================================================================
            res_create_rn = admin_client.post('/api/staff/members/', {
                'first_name': 'Ayesha',
                'last_name': 'Malik',
                'role': 'nurse',
                'phone': '+923009876543',
                'email': 'ayesha.malik@e2e.test',
            }, format='json')
            self.assertEqual(
                res_create_rn.status_code, 201,
                f'[{label_mode}][Step 1] Create nurse failed: {res_create_rn.status_code} {res_create_rn.data}'
            )
            rn_data = res_create_rn.json()
            nurse_id = rn_data['id']
            nurse_username = rn_data['username']
            activation_code = rn_data['activation_code']
            self.assertEqual(rn_data['lifecycle_stage'], 'trainee', f'[{label_mode}][Step 1] Expected trainee stage')
            self.assertEqual(len(activation_code), 8, f'[{label_mode}][Step 1] Expected 8-char activation code')

            # Wrong activation code -> generic error
            anon = APIClient()
            res_bad_act = anon.post('/api/auth/activate-staff/', {
                'username': nurse_username,
                'code': 'BADCODE1',
                'new_password': 'NurseStrongPass123!',
            }, format='json')
            self.assertEqual(res_bad_act.status_code, 400, f'[{label_mode}][Step 1] Wrong code should return 400')
            self.assertEqual(
                res_bad_act.json().get('error'), 'Invalid username or activation code.',
                f'[{label_mode}][Step 1] Expected generic error for wrong code, got {res_bad_act.json()}'
            )

            # Correct activation
            res_act = anon.post('/api/auth/activate-staff/', {
                'username': nurse_username,
                'code': activation_code,
                'new_password': 'NurseStrongPass123!',
            }, format='json')
            self.assertEqual(res_act.status_code, 200, f'[{label_mode}][Step 1] Activation failed: {res_act.data}')

            # Nurse logs in via JWT
            nurse_client, rn_login = self._login(nurse_username, 'NurseStrongPass123!')
            self.assertEqual(rn_login.status_code, 200, f'[{label_mode}][Step 1] Nurse login failed: {rn_login.data}')
            self.assertEqual(rn_login.json()['user']['lifecycle_stage'], 'trainee')

            # Trainee gating: empty scoped patient lists, 403 on clinical write, 400 on schedule-duty
            res_tr_pts = nurse_client.get('/api/staff-portal/patients/')
            self.assertEqual(res_tr_pts.status_code, 200, f'[{label_mode}][Step 1] Trainee patient list check failed')
            self.assertEqual(res_tr_pts.json()['count'], 0, f'[{label_mode}][Step 1] Trainee must see 0 patients')

            res_tr_vit = nurse_client.post(f'/api/patients/{other_patient.id}/vitals/', {
                'blood_pressure_systolic': 120, 'blood_pressure_diastolic': 80
            }, format='json')
            self.assertEqual(res_tr_vit.status_code, 403, f'[{label_mode}][Step 1] Trainee clinical write must be 403')

            res_tr_sched = admin_client.post('/api/staff/roster/schedule-duty/', {
                'nurse_id': nurse_id,
                'date': self.clock().date().isoformat(),
                'start_time': '08:00',
                'end_time': '16:00',
            }, format='json')
            self.assertIn(
                res_tr_sched.status_code, (400, 403),
                f'[{label_mode}][Step 1] Scheduling trainee must fail: got {res_tr_sched.status_code}'
            )

            # ================================================================
            # STEP 2: LIFECYCLE (trainee -> probation -> active, gates, waive)
            # ================================================================
            # Refusal while missing requirements
            res_adv_fail = admin_client.post(f'/api/staff/{nurse_id}/stage/advance/', {}, format='json')
            self.assertEqual(
                res_adv_fail.status_code, 400,
                f'[{label_mode}][Step 2] Advance with missing trainee reqs must return 400'
            )
            self.assertGreater(len(res_adv_fail.json().get('missing_requirements', [])), 0)

            onb_res = admin_client.get(f'/api/staff/{nurse_id}/onboarding/')
            self.assertEqual(onb_res.status_code, 200, f'[{label_mode}][Step 2] Onboarding fetch failed')
            trainee_reqs = [
                r for r in onb_res.json()['requirements']
                if r['requirement_type']['gate'] == 'trainee_to_probation'
            ]
            self.assertEqual(len(trainee_reqs), 9, f'[{label_mode}][Step 2] Expected 9 trainee reqs')

            for req in trainee_reqs:
                code = req['requirement_type']['code']
                req_id = req['id']
                if code == 'experience_letter':
                    # Admin cannot waive (403); Super Admin waives with reason (200)
                    r_adm_waive = admin_client.post(
                        f'/api/staff/requirements/{req_id}/waive/', {'reason': 'Admin try'}, format='json'
                    )
                    self.assertEqual(r_adm_waive.status_code, 403, f'[{label_mode}][Step 2] Admin waive must be 403')
                    r_sa_waive = sa_client.post(
                        f'/api/staff/requirements/{req_id}/waive/',
                        {'reason': 'Fresh graduate nurse exemption'},
                        format='json',
                    )
                    self.assertEqual(r_sa_waive.status_code, 200, f'[{label_mode}][Step 2] SA waive failed')
                    continue

                upload_count = 2 if code == 'guardian_id' else 1
                for idx in range(upload_count):
                    payload = {'file': self._pdf(f'{code}_{idx}.pdf')}
                    if code in ('police_verification', 'blood_tests'):
                        payload['expiry_date'] = (self.clock().date() + datetime.timedelta(days=365)).isoformat()
                    r_up = admin_client.post(f'/api/staff/requirements/{req_id}/upload/', payload, format='multipart')
                    self.assertEqual(
                        r_up.status_code, 201,
                        f'[{label_mode}][Step 2] Upload {code} failed: {r_up.status_code} {r_up.data}'
                    )
                r_ver = admin_client.post(f'/api/staff/requirements/{req_id}/verify/', {}, format='json')
                self.assertEqual(r_ver.status_code, 200, f'[{label_mode}][Step 2] Verify {code} failed: {r_ver.data}')

            # Advance trainee -> probation
            res_to_prob = admin_client.post(f'/api/staff/{nurse_id}/stage/advance/', {'note': 'Trainee cleared'}, format='json')
            self.assertEqual(res_to_prob.status_code, 200, f'[{label_mode}][Step 2] Advance to probation failed: {res_to_prob.data}')

            # Probation -> active blocked before probation items
            res_prob_block = admin_client.post(f'/api/staff/{nurse_id}/stage/advance/', {}, format='json')
            self.assertEqual(res_prob_block.status_code, 400, f'[{label_mode}][Step 2] Advance to active with missing reqs must fail')

            onb_res2 = admin_client.get(f'/api/staff/{nurse_id}/onboarding/')
            prob_reqs = [
                r for r in onb_res2.json()['requirements']
                if r['requirement_type']['gate'] == 'probation_to_active'
            ]
            self.assertEqual(len(prob_reqs), 3, f'[{label_mode}][Step 2] Expected 3 probation assessment reqs')
            fb_reqs = [
                r for r in onb_res2.json()['requirements']
                if r['requirement_type']['gate'] == 'active_ongoing'
            ]
            self.assertEqual(len(fb_reqs), 2, f'[{label_mode}][Step 2] Expected 2 active_ongoing feedback reqs')

            for req in prob_reqs + fb_reqs:
                rt = req['requirement_type']
                code = rt['code']
                req_id = req['id']
                if rt['kind'] == 'assessment':
                    ass_payload = {
                        'course_name': rt['label'],
                        'completed_date': self.clock().date().isoformat(),
                        'score': '95',
                    }
                    if code == 'exam_clearance':
                        ass_payload['exam_result'] = 'pass'
                        ass_payload['exam_date'] = self.clock().date().isoformat()
                    elif code == 'competency_check':
                        ass_payload['competency_passed'] = True
                        ass_payload['competency_date'] = self.clock().date().isoformat()
                        ass_payload['assessor'] = 'Supervisor RN'
                    r_ass = admin_client.post(f'/api/staff/requirements/{req_id}/record-assessment/', ass_payload, format='json')
                    self.assertEqual(r_ass.status_code, 200, f'[{label_mode}][Step 2] Assessment {code} failed: {r_ass.data}')
                else:
                    src = 'management' if code == 'feedback_management' else 'patient_family'
                    r_fb = admin_client.post(f'/api/staff/requirements/{req_id}/add-feedback/', {
                        'source': src, 'rating': 5, 'comment': 'Strong clinical skills',
                    }, format='json')
                    self.assertEqual(r_fb.status_code, 200, f'[{label_mode}][Step 2] Feedback {code} failed: {r_fb.data}')

            # Advance probation -> active
            res_to_act = admin_client.post(f'/api/staff/{nurse_id}/stage/advance/', {'note': 'Probation cleared'}, format='json')
            self.assertEqual(res_to_act.status_code, 200, f'[{label_mode}][Step 2] Advance to active failed: {res_to_act.data}')

            nurse_staff = StaffMember.objects.get(pk=nurse_id)
            self.assertEqual(nurse_staff.lifecycle_stage, 'active', f'[{label_mode}][Step 2] Nurse should be active')
            stage_events = list(StaffStageEvent.objects.filter(staff=nurse_staff).order_by('decided_at'))
            self.assertEqual(len(stage_events), 2, f'[{label_mode}][Step 2] Expected 2 stage events')
            self.assertEqual((stage_events[0].from_stage, stage_events[0].to_stage), ('trainee', 'probation'))
            self.assertEqual((stage_events[1].from_stage, stage_events[1].to_stage), ('probation', 'active'))

            # ================================================================
            # STEP 3: NEW PATIENT (Add Patient + pending booking + portal user)
            # ================================================================
            today_date = self.clock().date()
            shift_start_dt = datetime.datetime.combine(today_date, datetime.time(8, 0), tzinfo=self.tz)
            res_pt = admin_client.post('/api/patients/', {
                'first_name': 'TEST Tariq',
                'last_name': 'Khan',
                'date_of_birth': '1962-04-10',
                'gender': 'M',
                'phone': '+923005551122',
                'address': 'House 10, Street 3, F-7/2, Islamabad',
                'latitude': 33.720000,
                'longitude': 73.050000,
                'primary_diagnosis': 'Post-Stroke Recovery',
                'emergency_contact_name': 'Nadia Khan',
                'emergency_contact_phone': '+923005551199',
                'emergency_contact_relation': 'Daughter',
                'is_active': True,
            }, format='json')
            self.assertEqual(res_pt.status_code, 201, f'[{label_mode}][Step 3] Patient create failed: {res_pt.data}')
            patient_id = res_pt.json()['id']

            res_pending_bk = admin_client.post('/api/bookings/', {
                'patient_id': patient_id,
                'service_type': 'nursing',
                'scheduled_time': shift_start_dt.isoformat(),
                'shift_duration': '8_hours',
                'status': 'pending',
                'address': 'House 10, Street 3, F-7/2, Islamabad',
                'latitude': 33.720000,
                'longitude': 73.050000,
                'amount': 2500,
            }, format='json')
            self.assertEqual(
                res_pending_bk.status_code, 201,
                f'[{label_mode}][Step 3] Pending booking create failed: {res_pending_bk.data}'
            )
            pending_booking_id = res_pending_bk.json()['id']

            family_username = f'fam_tariq_{label_mode.lower()}'
            res_fam_user = admin_client.post(f'/api/patients/{patient_id}/create_portal_user/', {
                'username': family_username,
            }, format='json')
            self.assertEqual(
                res_fam_user.status_code, 201,
                f'[{label_mode}][Step 3] Family portal user create failed: {res_fam_user.data}'
            )
            fam_created = res_fam_user.json()
            generated_fam_pw = fam_created['password']
            self.assertTrue(fam_created.get('must_change_password'), f'[{label_mode}][Step 3] Expected must_change_password=True')

            family_client, fam_login = self._login(family_username, generated_fam_pw)
            self.assertEqual(fam_login.status_code, 200, f'[{label_mode}][Step 3] Family login failed')
            self.assertTrue(
                fam_login.json().get('user', {}).get('must_change_password'),
                f'[{label_mode}][Step 3] Login payload should report must_change_password=True'
            )

            import secrets as _secrets
            rotated_fam_pw = f"Fam!{_secrets.token_urlsafe(10)}9"
            chg_res = family_client.post('/api/auth/change-password/', {
                'current_password': generated_fam_pw,
                'new_password': rotated_fam_pw,
            }, format='json')
            self.assertEqual(chg_res.status_code, 200, f'[{label_mode}][Step 3] Family change-password failed: {chg_res.data}')
            self.assertFalse(chg_res.json().get('must_change_password'))

            # Nurse still cannot see the new patient
            rn_pts_before = nurse_client.get('/api/staff-portal/patients/')
            self.assertEqual(rn_pts_before.status_code, 200)
            self.assertEqual(rn_pts_before.json()['count'], 0, f'[{label_mode}][Step 3] Unassigned nurse must see 0 patients')
            rn_pf_before = nurse_client.get(f'/api/patients/{patient_id}/patient-file/')
            self.assertEqual(rn_pf_before.status_code, 404, f'[{label_mode}][Step 3] Unassigned nurse patient-file must be 404')

            # ================================================================
            # STEP 4: DOCTOR ORDER (assign doctor, TDS + PRN + STAT, verification rules)
            # ================================================================
            doc_bk_res = admin_client.post('/api/bookings/', {
                'patient_id': patient_id,
                'service_type': 'doctor_consultation',
                'scheduled_time': self.clock().isoformat(),
                'shift_end_time': (self.clock() + datetime.timedelta(hours=8)).isoformat(),
                'shift_duration': '8_hours',
                'status': 'pending',
                'address': 'House 10, Street 3, F-7/2, Islamabad',
                'amount': 3000,
            }, format='json')
            self.assertEqual(doc_bk_res.status_code, 201, f'[{label_mode}][Step 4] Doctor booking failed: {doc_bk_res.data}')
            doc_assign_res = admin_client.post(f"/api/bookings/{doc_bk_res.json()['id']}/assign_staff/", {
                'staff_id': doc_staff.id,
            }, format='json')
            self.assertEqual(doc_assign_res.status_code, 200, f'[{label_mode}][Step 4] Doctor assign_staff failed: {doc_assign_res.data}')

            if pin_required:
                self._unlock_for_staff(admin_client, doc_client, doc_staff.id, patient_id)

            rx_tds = doc_client.post(f'/api/patients/{patient_id}/prescriptions/', {
                'medication': 'Paracetamol 500mg',
                'dosage': '500mg',
                'frequency': 'TDS',
                'route': 'PO',
                'duration_days': 5,
                'date': today_date.isoformat(),
            }, format='json')
            self.assertEqual(rx_tds.status_code, 201, f'[{label_mode}][Step 4] TDS Rx failed: {rx_tds.data}')
            self.assertEqual(rx_tds.json()['verification_status'], 'verified')
            tds_rx_id = rx_tds.json()['id']

            rx_prn = doc_client.post(f'/api/patients/{patient_id}/prescriptions/', {
                'medication': 'Ibuprofen 400mg',
                'dosage': '400mg',
                'frequency': 'PRN',
                'route': 'PO',
                'duration_days': 5,
                'date': today_date.isoformat(),
            }, format='json')
            self.assertEqual(rx_prn.status_code, 201, f'[{label_mode}][Step 4] PRN Rx failed: {rx_prn.data}')
            self.assertEqual(rx_prn.json()['verification_status'], 'verified')
            prn_rx_id = rx_prn.json()['id']

            rx_stat = doc_client.post(f'/api/patients/{patient_id}/prescriptions/', {
                'medication': 'Ondansetron 4mg',
                'dosage': '4mg',
                'frequency': 'STAT',
                'route': 'IV',
                'duration_days': 1,
                'date': today_date.isoformat(),
            }, format='json')
            self.assertEqual(rx_stat.status_code, 201, f'[{label_mode}][Step 4] STAT Rx failed: {rx_stat.data}')
            self.assertEqual(rx_stat.json()['verification_status'], 'verified')
            stat_rx_id = rx_stat.json()['id']

            # ================================================================
            # STEP 5: SCHEDULE DUTY (shared endpoint, pending booking, notifs, PIN)
            # ================================================================
            notif_before_ids = set(Notification.objects.values_list('id', flat=True))
            sched_res = admin_client.post('/api/staff/roster/schedule-duty/', {
                'nurse_id': nurse_id,
                'patient_ids': [patient_id],
                'date': today_date.isoformat(),
                'start_time': '08:00',
                'end_time': '16:00',
                'supervisor_id': doc_staff.id,
                'buddy_staff_id': buddy_staff.id,
                'driver_id': drv_staff.id,
                'driver_pickup_time': '07:30',
                'is_published': True,
            }, format='json')
            self.assertEqual(
                sched_res.status_code, 201,
                f'[{label_mode}][Step 5] Schedule duty failed: {sched_res.status_code} {sched_res.data}'
            )
            sched_json = sched_res.json()
            assignment_id = sched_json['assignment_id']
            linked_booking_ids = sched_json['booking_ids']
            self.assertEqual(linked_booking_ids, [pending_booking_id], f'[{label_mode}][Step 5] Must consume pending booking')
            self.assertEqual(
                Booking.objects.filter(patient_id=patient_id, status=BookingStatus.PENDING).count(), 0,
                f'[{label_mode}][Step 5] No pending booking should remain'
            )
            ra = RosterAssignment.objects.get(pk=assignment_id)
            linked_bk = Booking.objects.get(pk=pending_booking_id)
            self.assertEqual(linked_bk.roster_assignment_id, ra.id)
            self.assertEqual(linked_bk.assigned_staff_id, nurse_id)
            self.assertEqual(linked_bk.status, BookingStatus.ASSIGNED)
            self.assertEqual(linked_bk.supervisor_id, doc_staff.id)
            self.assertEqual(linked_bk.driver_id, drv_staff.id)
            self.assertEqual(linked_bk.buddy_staff_id, buddy_staff.id)

            new_notifs = Notification.objects.exclude(id__in=notif_before_ids)
            notif_recipient_ids = set(new_notifs.values_list('recipient_id', flat=True))
            expected_recipients = {nurse_staff.user_id, doc_user.id, drv_user.id, buddy_user.id}
            self.assertEqual(
                notif_recipient_ids, expected_recipients,
                f'[{label_mode}][Step 5] Unexpected notification recipients: {notif_recipient_ids}'
            )

            pin_id = sched_json.get('duty_pin_id')
            self.assertIsNotNone(pin_id, f'[{label_mode}][Step 5] DutyPIN must be generated')

            # Raw PIN must NEVER appear in list payloads
            list_pins_res = admin_client.get(f'/api/staff/duty-pins/?staff_id={nurse_id}')
            self.assertEqual(list_pins_res.status_code, 200)
            reveal_res = admin_client.get(f'/api/staff/duty-pins/{pin_id}/reveal/')
            self.assertEqual(reveal_res.status_code, 200, f'[{label_mode}][Step 5] Admin PIN reveal failed')
            nurse_raw_pin = reveal_res.json()['pin']
            self.assertNotIn(nurse_raw_pin, list_pins_res.content.decode('utf-8'), f'[{label_mode}][Step 5] Raw PIN leaked in list payload')
            self.assertTrue(
                PatientFileAccessEvent.objects.filter(
                    duty_pin_id=pin_id, event_type=PatientFileAccessEvent.EventType.PIN_REVEALED
                ).exists(),
                f'[{label_mode}][Step 5] PIN reveal event not logged'
            )

            # ================================================================
            # STEP 6: NURSE SEES THE DUTY (My Roster, My Patients, isolation)
            # ================================================================
            roster_res = nurse_client.get(f'/api/staff-portal/roster/?date={today_date.isoformat()}&view=weekly')
            self.assertEqual(roster_res.status_code, 200, f'[{label_mode}][Step 6] My Roster failed')
            self.assertNotIn(nurse_raw_pin, roster_res.content.decode('utf-8'), f'[{label_mode}][Step 6] PIN leaked in My Roster')
            duties = roster_res.json()['duties']
            self.assertEqual(len(duties), 1, f'[{label_mode}][Step 6] Expected 1 duty in My Roster')
            duty = duties[0]
            self.assertEqual(duty['assignment_id'], assignment_id)
            self.assertIn('countdown', duty)
            self.assertEqual(duty['supervisor']['name'], doc_staff.full_name)
            self.assertEqual(duty['transport']['driver_name'], drv_staff.full_name)
            self.assertEqual(duty['buddy']['name'], buddy_staff.full_name)
            self.assertEqual(duty['patients'][0]['id'], patient_id)
            self.assertIn('location', duty['patients'][0])

            # Nurse Home includes next_shift / roster summary + patient contact/location
            home_res = nurse_client.get('/api/staff-portal/home/')
            self.assertEqual(home_res.status_code, 200, f'[{label_mode}][Step 6] Staff portal home failed')
            self.assertIn('next_shift', home_res.json()['duty'])

            # My Patients
            my_pts_res = nurse_client.get('/api/staff-portal/patients/')
            self.assertEqual(my_pts_res.status_code, 200)
            self.assertEqual(my_pts_res.json()['count'], 1, f'[{label_mode}][Step 6] My Patients must include the assigned patient')

            # Unrelated nurse & family see nothing in nurse roster / nurse patients
            oth_roster = other_rn_client.get(f'/api/staff-portal/roster/?date={today_date.isoformat()}&view=weekly')
            self.assertEqual(oth_roster.json()['count'], 0, f'[{label_mode}][Step 6] Unrelated nurse must see 0 duties')
            oth_pts = other_rn_client.get('/api/staff-portal/patients/')
            self.assertEqual(oth_pts.json()['count'], 0, f'[{label_mode}][Step 6] Unrelated nurse must see 0 patients')
            fam_roster = family_client.get(f'/api/staff-portal/roster/?date={today_date.isoformat()}&view=weekly')
            self.assertEqual(fam_roster.status_code, 403, f'[{label_mode}][Step 6] Family must not access staff roster')

            # ================================================================
            # STEP 7: PIN LOCK (PIN_ON vs PIN_OFF + 5 wrong PINs lockout test)
            # ================================================================
            if pin_required:
                # Before unlock: 403 patient_file_locked + masked lists
                pf_locked = nurse_client.get(f'/api/patients/{patient_id}/patient-file/')
                self.assertEqual(pf_locked.status_code, 403, f'[{label_mode}][Step 7] Locked file must return 403')
                self.assertEqual(pf_locked.json().get('code'), 'patient_file_locked')

                vit_locked = nurse_client.post(f'/api/patients/{patient_id}/vitals/', {'heart_rate': 72}, format='json')
                self.assertEqual(vit_locked.status_code, 403)
                self.assertEqual(vit_locked.json().get('code'), 'patient_file_locked')

                my_pts_locked = nurse_client.get('/api/staff-portal/patients/')
                self.assertTrue(my_pts_locked.json()['results'][0]['is_file_locked'])
                self.assertIn('Locked', my_pts_locked.json()['results'][0]['diagnosis'])

                list_locked = nurse_client.get('/api/patients/')
                p_row = [r for r in list_locked.json()['results'] if r['id'] == patient_id][0]
                self.assertTrue(p_row['is_file_locked'])
                self.assertIn('Locked', p_row['primary_diagnosis'])

                # Wrong PIN refused with generic invalid_pin
                wrong_pin = '000000' if nurse_raw_pin != '000000' else '999999'
                r_wrong = nurse_client.post(f'/api/patients/{patient_id}/unlock/', {'pin': wrong_pin}, format='json')
                self.assertEqual(r_wrong.status_code, 400)
                self.assertEqual(r_wrong.json().get('error'), 'invalid_pin')

                # 5 wrong PINs on a throwaway buddy duty trigger lockout + admin notification
                lock_nurse_u = User.objects.create_user('e2e_lock_rn', 'lk@e2e.test', 'LockPass123!')
                lock_nurse_s = StaffMember.objects.create(
                    user=lock_nurse_u, first_name='Lock', last_name='TestRN',
                    role=StaffRole.NURSE, employee_id='E2E-LOCK-1',
                    hire_date=datetime.date(2023, 1, 1), lifecycle_stage='active',
                )
                lock_sched = admin_client.post('/api/staff/roster/schedule-duty/', {
                    'nurse_id': lock_nurse_s.id,
                    'patient_ids': [other_patient.id],
                    'date': today_date.isoformat(),
                    'start_time': '08:00',
                    'end_time': '16:00',
                    'is_published': True,
                }, format='json')
                self.assertEqual(lock_sched.status_code, 201)
                lock_pin_id = lock_sched.json()['duty_pin_id']
                lock_rn_client, _ = self._login('e2e_lock_rn', 'LockPass123!')
                for attempt in range(4):
                    ra_w = lock_rn_client.post(f'/api/patients/{other_patient.id}/unlock/', {'pin': '123456'}, format='json')
                    self.assertEqual(ra_w.status_code, 400, f'[{label_mode}][Step 7] Attempt {attempt + 1} expected 400')
                ra_5 = lock_rn_client.post(f'/api/patients/{other_patient.id}/unlock/', {'pin': '123456'}, format='json')
                self.assertIn(ra_5.status_code, (400, 429), f'[{label_mode}][Step 7] 5th wrong attempt lockout expected')
                self.assertTrue(
                    Notification.objects.filter(recipient=adm_user, message__icontains='PIN locked out').exists(),
                    f'[{label_mode}][Step 7] Lockout admin notification missing'
                )
                self.assertTrue(
                    PatientFileAccessEvent.objects.filter(
                        duty_pin_id=lock_pin_id, event_type=PatientFileAccessEvent.EventType.LOCKOUT
                    ).exists()
                )

                # Correct PIN unlocks main nurse file
                r_unlock = nurse_client.post(f'/api/patients/{patient_id}/unlock/', {'pin': nurse_raw_pin}, format='json')
                self.assertEqual(r_unlock.status_code, 200, f'[{label_mode}][Step 7] Correct PIN unlock failed: {r_unlock.data}')
                ls_res = nurse_client.get(f'/api/patients/{patient_id}/lock-status/')
                self.assertEqual(ls_res.status_code, 200)
                self.assertTrue(ls_res.json()['unlocked'])
                self.assertIsNotNone(ls_res.json()['expires_at'])
            else:
                pf_open = nurse_client.get(f'/api/patients/{patient_id}/patient-file/')
                self.assertEqual(pf_open.status_code, 200, f'[{label_mode}][Step 7] File must be open when PIN_REQUIRED=False')
                ls_res = nurse_client.get(f'/api/patients/{patient_id}/lock-status/')
                self.assertEqual(ls_res.status_code, 200)
                self.assertFalse(ls_res.json()['pin_required'])
                self.assertTrue(ls_res.json()['unlocked'])

            # ================================================================
            # STEP 8: VISIT AND TRACKING (inside, pings, double start, outside, denied)
            # ================================================================
            # Variant A: outside radius (allowed & flagged)
            out_pt = Patient.objects.create(
                first_name='TEST Outside', last_name='Variant', mr_number='E2E-MR-OUT',
                patient_code='E2E-PT-OUT', date_of_birth=datetime.date(1975, 1, 1),
                gender='F', address='E-11 Islamabad', latitude=33.720000, longitude=73.050000,
            )
            out_bk = Booking.objects.create(
                patient=out_pt, assigned_staff=other_nurse_staff,
                scheduled_time=self.clock(), shift_end_time=self.clock() + datetime.timedelta(hours=8),
                status=BookingStatus.ASSIGNED,
            )
            out_rw, _ = RosterWeek.objects.get_or_create(
                week_start_date=today_date - datetime.timedelta(days=today_date.weekday()),
                defaults={'status': RosterWeek.Status.PUBLISHED, 'revision': 1},
            )
            out_ra = RosterAssignment.objects.create(
                roster_week=out_rw, staff=other_nurse_staff, date=today_date,
                shift_name='Morning Shift', start_time=datetime.time(8, 0), end_time=datetime.time(16, 0),
                is_published=True,
            )
            out_ra.patients.add(out_pt)
            res_out = other_rn_client.post('/api/staff-portal/visit/start/', {
                'patient_id': out_pt.id, 'booking_id': out_bk.id,
                'lat': 33.770000, 'lng': 73.110000, 'accuracy': 10.0,
            }, format='json')
            self.assertEqual(res_out.status_code, 201, f'[{label_mode}][Step 8] Outside-radius start must be allowed: {res_out.data}')
            self.assertTrue(res_out.json()['visit']['checkin_outside_area'])
            self.assertFalse(res_out.json()['visit']['checkin_verified'])
            # End that variant visit cleanly
            other_rn_client.post('/api/staff-portal/visit/end/', {'visit_id': res_out.json()['visit']['id']}, format='json')

            # Variant B: location denied (allowed & not verified)
            den_pt = Patient.objects.create(
                first_name='TEST Denied', last_name='Variant', mr_number='E2E-MR-DEN',
                patient_code='E2E-PT-DEN', date_of_birth=datetime.date(1975, 1, 1),
                gender='M', address='F-10 Islamabad', latitude=33.720000, longitude=73.050000,
            )
            den_bk = Booking.objects.create(
                patient=den_pt, assigned_staff=buddy_staff,
                scheduled_time=self.clock(), shift_end_time=self.clock() + datetime.timedelta(hours=8),
                status=BookingStatus.ASSIGNED,
            )
            den_ra = RosterAssignment.objects.create(
                roster_week=out_rw, staff=buddy_staff, date=today_date,
                shift_name='Morning Shift', start_time=datetime.time(8, 0), end_time=datetime.time(16, 0),
                is_published=True,
            )
            den_ra.patients.add(den_pt)
            res_den = buddy_client.post('/api/staff-portal/visit/start/', {
                'patient_id': den_pt.id, 'booking_id': den_bk.id,
                'location_denied': True, 'denial_reason': 'GPS permission declined',
            }, format='json')
            self.assertEqual(res_den.status_code, 201, f'[{label_mode}][Step 8] Location-denied start must be allowed: {res_den.data}')
            self.assertTrue(res_den.json()['visit']['checkin_location_denied'])
            self.assertFalse(res_den.json()['visit']['checkin_verified'])
            buddy_client.post('/api/staff-portal/visit/end/', {'visit_id': res_den.json()['visit']['id']}, format='json')

            # Main nurse Start Visit INSIDE radius (verified)
            start_v_res = nurse_client.post('/api/staff-portal/visit/start/', {
                'patient_id': patient_id,
                'booking_id': pending_booking_id,
                'roster_assignment_id': assignment_id,
                'lat': 33.720010,
                'lng': 73.050010,
                'accuracy': 12.0,
            }, format='json')
            self.assertEqual(start_v_res.status_code, 201, f'[{label_mode}][Step 8] Start visit failed: {start_v_res.data}')
            visit_id = start_v_res.json()['visit']['id']
            self.assertTrue(start_v_res.json()['visit']['checkin_verified'])
            self.assertEqual(start_v_res.json()['location_status'], 'verified')

            # Second start attempt rejected (409)
            second_v_res = nurse_client.post('/api/staff-portal/visit/start/', {
                'patient_id': patient_id,
                'booking_id': pending_booking_id,
                'lat': 33.720010,
                'lng': 73.050010,
            }, format='json')
            self.assertEqual(second_v_res.status_code, 409, f'[{label_mode}][Step 8] Duplicate start visit must return 409')

            # GPS pings posted and stored for visit
            for idx, (lat, lng) in enumerate([(33.720020, 73.050020), (33.720030, 73.050030)]):
                self.clock.advance(minutes=2)
                ping_res = nurse_client.post('/api/tracking/gps-ping/', {
                    'booking_id': pending_booking_id,
                    'lat': lat,
                    'lng': lng,
                    'accuracy': 10.0,
                }, format='json')
                self.assertEqual(ping_res.status_code, 200, f'[{label_mode}][Step 8] GPS ping {idx + 1} failed: {ping_res.data}')

            self.assertEqual(LocationPing.objects.filter(booking_id=pending_booking_id).count(), 2)

            # Admin sees live visit & tracking route
            adm_live = admin_client.get('/api/tracking/live-visits/')
            self.assertEqual(adm_live.status_code, 200)
            adm_live_ids = [v['booking'] for v in adm_live.json().get('results', adm_live.json() if isinstance(adm_live.json(), list) else [])]
            self.assertIn(pending_booking_id, adm_live_ids, f'[{label_mode}][Step 8] Admin must see live visit')

            adm_route = admin_client.get(f'/api/tracking/staff/{nurse_id}/route/')
            self.assertEqual(adm_route.status_code, 200)
            self.assertEqual(len(adm_route.json()['pings']), 2, f'[{label_mode}][Step 8] Admin must see 2 GPS pings')

            # Colleague nurse & family tracking visibility checks
            fam_route = family_client.get(f'/api/tracking/staff/{nurse_id}/route/')
            self.assertEqual(fam_route.status_code, 403, f'[{label_mode}][Step 8] Family must NOT see staff route pings')

            oth_live = other_rn_client.get('/api/tracking/live-visits/')
            oth_live_list = oth_live.json().get('results', oth_live.json() if isinstance(oth_live.json(), list) else [])
            oth_live_ids = [v['booking'] for v in oth_live_list]
            with self.subTest(step='Step 8 live-visits colleague isolation', mode=label_mode):
                self.assertNotIn(
                    pending_booking_id, oth_live_ids,
                    f'[{label_mode}][Step 8] GET /api/tracking/live-visits/ exposed active visit to colleague nurse: {oth_live.json()}'
                )
            oth_route = other_rn_client.get(f'/api/tracking/staff/{nurse_id}/route/')
            with self.subTest(step='Step 8 staff route colleague isolation', mode=label_mode):
                self.assertEqual(
                    oth_route.status_code, 403,
                    f'[{label_mode}][Step 8] GET /api/tracking/staff/{nurse_id}/route/ returned {oth_route.status_code} to colleague nurse: {oth_route.json()}'
                )

            # ================================================================
            # STEP 9: VITALS (normal, abnormal + alert tier, I/O, entered-in-error, no DELETE)
            # ================================================================
            v_norm = nurse_client.post(f'/api/patients/{patient_id}/vitals/', {
                'blood_pressure_systolic': 120,
                'blood_pressure_diastolic': 80,
                'heart_rate': 72,
                'temperature': '36.8',
                'spo2': 98,
                'intake_ml': 500,
                'output_ml': 400,
                'notes': 'Baseline normal vitals and fluid balance',
            }, format='json')
            self.assertEqual(v_norm.status_code, 201, f'[{label_mode}][Step 9] Normal vitals failed: {v_norm.data}')
            v_norm_id = v_norm.json()['id']

            self.clock.advance(minutes=5)
            v_abn = nurse_client.post(f'/api/patients/{patient_id}/vitals/', {
                'blood_pressure_systolic': 210,
                'blood_pressure_diastolic': 120,
                'heart_rate': 142,
                'temperature': '39.6',
                'spo2': 86,
            }, format='json')
            self.assertEqual(v_abn.status_code, 201, f'[{label_mode}][Step 9] Abnormal vitals failed: {v_abn.data}')
            v_abn_id = v_abn.json()['id']

            # Alert tier created (critical)
            pts_tier_abn = nurse_client.get('/api/staff-portal/patients/')
            self.assertEqual(pts_tier_abn.json()['results'][0]['latest_tier'], 'critical', f'[{label_mode}][Step 9] Expected critical alert tier')

            # Vitals history returns both with current visit highlighted
            v_hist = nurse_client.get(f'/api/patients/{patient_id}/vitals/')
            self.assertEqual(v_hist.status_code, 200)
            v_hist_list = v_hist.json()
            self.assertEqual(len(v_hist_list), 2)
            self.assertTrue(all(x['visit_highlighted'] for x in v_hist_list), f'[{label_mode}][Step 9] Vitals must be visit_highlighted')

            # Mark abnormal vital entered-in-error
            v_err = nurse_client.post(f'/api/patients/{patient_id}/vitals/{v_abn_id}/mark-entered-in-error/', {
                'reason': 'Cuff loose during reading',
            }, format='json')
            self.assertEqual(v_err.status_code, 200, f'[{label_mode}][Step 9] Entered-in-error failed: {v_err.data}')

            # Alert tier drops back to normal/stable and abnormal value excluded from patient-file recent_vitals
            pts_tier_after = nurse_client.get('/api/staff-portal/patients/')
            self.assertNotEqual(pts_tier_after.json()['results'][0]['latest_tier'], 'critical')
            pf_after_v = nurse_client.get(f'/api/patients/{patient_id}/patient-file/').json()
            recent_v_ids = [x['id'] for x in pf_after_v.get('recent_vitals', [])]
            self.assertNotIn(v_abn_id, recent_v_ids, f'[{label_mode}][Step 9] Erroneous vital must disappear from recent_vitals chart')
            v_abn_obj = VitalSign.objects.get(pk=v_abn_id)
            self.assertTrue(v_abn_obj.is_entered_in_error)
            self.assertEqual(v_abn_obj.entered_in_error_reason, 'Cuff loose during reading')

            # No physical delete possible (405)
            v_del = nurse_client.delete(f'/api/patients/vitals/{v_norm_id}/')
            self.assertEqual(v_del.status_code, 405, f'[{label_mode}][Step 9] Physical DELETE must return 405')

            # ================================================================
            # STEP 10: MEDICATION SHEET (MAR)
            # Advance clock to 13:00 PKT (still in 08:00-16:00 shift)
            # -> 06:00 TDS slot is past MAR_LATE_MINUTES (60m) = 'late'
            # -> 14:00 TDS slot is 'due'
            # ================================================================
            self.clock.set(datetime.datetime.combine(today_date, datetime.time(13, 0), tzinfo=self.tz))

            # Unverified transcribed order stays unusable until verified by doctor
            tx_res = nurse_client.post(f'/api/patients/{patient_id}/prescriptions/', {
                'medication': 'Azithromycin 500mg',
                'dosage': '500mg',
                'frequency': 'OD',
                'route': 'PO',
                'duration_days': 3,
                'prescribed_by': 'Dr. Raza Consultant',
                'date': today_date.isoformat(),
            }, format='json')
            self.assertEqual(tx_res.status_code, 201, f'[{label_mode}][Step 10] Transcribed Rx failed: {tx_res.data}')
            tx_rx_id = tx_res.json()['id']
            self.assertEqual(tx_res.json()['verification_status'], 'pending_verification')

            mar_unver = nurse_client.post(f'/api/patients/{patient_id}/mar/administer/', {
                'prescription_id': tx_rx_id,
                'day_number': today_date.weekday(),
                'slot_time': '09:00',
            }, format='json')
            self.assertEqual(mar_unver.status_code, 400, f'[{label_mode}][Step 10] Unverified Rx MAR must be refused')
            self.assertEqual(mar_unver.json().get('error'), 'pending_verification')

            # Doctor verifies transcribed order
            ver_res = doc_client.post(f'/api/patients/{patient_id}/prescriptions/{tx_rx_id}/verify/', {}, format='json')
            self.assertEqual(ver_res.status_code, 200, f'[{label_mode}][Step 10] Doctor verify failed: {ver_res.data}')

            # Fetch MAR sheet & check structure
            sheet_res = nurse_client.get(f'/api/patients/{patient_id}/mar-sheet/')
            self.assertEqual(sheet_res.status_code, 200, f'[{label_mode}][Step 10] MAR sheet fetch failed: {sheet_res.data}')
            sheet = sheet_res.json()
            self.assertEqual(len(sheet['date_range']), 7, f'[{label_mode}][Step 10] MAR sheet must have 7 day columns')
            by_id = {p['id']: p for p in sheet['prescriptions']}

            tds_entry = by_id[tds_rx_id]
            self.assertEqual(tds_entry['row_count'], 3)
            self.assertEqual([s['slot_time'] for s in tds_entry['slots']], ['06:00', '14:00', '22:00'])

            prn_entry = by_id[prn_rx_id]
            self.assertEqual(prn_entry['row_count'], 4)
            self.assertEqual([s['slot_time'] for s in prn_entry['slots']], ['PRN 1', 'PRN 2', 'PRN 3', 'PRN 4'])
            for s in prn_entry['slots']:
                today_cell = [c for c in s['cells'] if c['date'] == today_date.isoformat()][0]
                self.assertIsNone(today_cell['administration'])

            stat_entry = by_id[stat_rx_id]
            self.assertEqual(stat_entry['row_count'], 1)
            self.assertEqual([s['slot_time'] for s in stat_entry['slots']], ['STAT'])

            # Missed 06:00 TDS slot past MAR_LATE_MINUTES shows 'late'
            tds_06_today = [c for c in tds_entry['slots'][0]['cells'] if c['date'] == today_date.isoformat()][0]
            self.assertEqual(tds_06_today['state'], 'late', f'[{label_mode}][Step 10] Missed 06:00 slot must be late')

            # Administer 14:00 TDS slot -> verify initials, time_given, dose_given, state='given'
            mar_tds = nurse_client.post(f'/api/patients/{patient_id}/mar/administer/', {
                'prescription_id': tds_rx_id,
                'day_number': today_date.weekday(),
                'slot_time': '14:00',
                'status': 'given',
                'dose_given': '500mg',
            }, format='json')
            self.assertEqual(mar_tds.status_code, 201, f'[{label_mode}][Step 10] TDS administer failed: {mar_tds.data}')

            # PRN administer without reason -> check if enforced as required
            mar_prn_no_reason = nurse_client.post(f'/api/patients/{patient_id}/mar/administer/', {
                'prescription_id': prn_rx_id,
                'day_number': today_date.weekday(),
                'slot_time': 'PRN 1',
                'status': 'given',
            }, format='json')
            with self.subTest(step='Step 10 PRN reason required', mode=label_mode):
                self.assertEqual(
                    mar_prn_no_reason.status_code, 400,
                    f'[{label_mode}][Step 10] POST /api/patients/{patient_id}/mar/administer/ for PRN without reason returned {mar_prn_no_reason.status_code}: {mar_prn_no_reason.data}'
                )

            # Administer PRN WITH reason on PRN 2 slot (advance 1m so administered_at differs if bug allowed PRN 1)
            self.clock.advance(minutes=1)
            mar_prn_with_reason = nurse_client.post(f'/api/patients/{patient_id}/mar/administer/', {
                'prescription_id': prn_rx_id,
                'day_number': today_date.weekday(),
                'slot_time': 'PRN 2',
                'status': 'given',
                'reason': 'Post-stroke headache pain score 6/10',
            }, format='json')
            self.assertEqual(
                mar_prn_with_reason.status_code, 201,
                f'[{label_mode}][Step 10] PRN with reason failed: {mar_prn_with_reason.data}'
            )
            self.assertEqual(mar_prn_with_reason.json()['reason'], 'Post-stroke headache pain score 6/10')

            # Allergy check fixture on penicillin drug
            r_allg_set = doc_client.post(f'/api/patients/{patient_id}/history-care-plan/', {
                'section': 'allergies',
                'allergy_status': 'has_allergies',
                'allergies': 'Penicillin',
            }, format='json')
            self.assertEqual(r_allg_set.status_code, 200, f'[{label_mode}][Step 10] Setting allergy failed: {r_allg_set.data}')
            rx_pen = doc_client.post(f'/api/patients/{patient_id}/prescriptions/', {
                'medication': 'Penicillin V',
                'dosage': '500mg',
                'frequency': 'BD',
                'route': 'PO',
                'date': today_date.isoformat(),
            }, format='json')
            self.assertEqual(rx_pen.status_code, 201)
            mar_allg = nurse_client.post(f'/api/patients/{patient_id}/mar/administer/', {
                'prescription_id': rx_pen.json()['id'],
                'day_number': today_date.weekday(),
                'slot_time': '08:00',
            }, format='json')
            self.assertEqual(mar_allg.status_code, 400)
            self.assertEqual(mar_allg.json().get('error'), 'allergy_conflict')

            sheet_after = nurse_client.get(f'/api/patients/{patient_id}/mar-sheet/').json()
            tds_after = [p for p in sheet_after['prescriptions'] if p['id'] == tds_rx_id][0]
            tds_14_cell = [c for c in tds_after['slots'][1]['cells'] if c['date'] == today_date.isoformat()][0]
            self.assertEqual(tds_14_cell['state'], 'given')
            self.assertEqual(tds_14_cell['administration']['initials'], 'AM')
            self.assertEqual(tds_14_cell['administration']['time_given'], '13:00')
            self.assertEqual(tds_14_cell['administration']['dose_given'], '500mg')

            # ================================================================
            # STEP 11: NOTES (Morning + Event, append-only after 15m edit window)
            # ================================================================
            self.clock.set(datetime.datetime.combine(today_date, datetime.time(13, 5), tzinfo=self.tz))
            n_morn = nurse_client.post(f'/api/patients/{patient_id}/nurse-notes/', {
                'note': 'Morning round assessment completed cleanly.',
                'shift': 'morning',
                'is_event': False,
            }, format='json')
            self.assertEqual(n_morn.status_code, 201, f'[{label_mode}][Step 11] Morning note failed: {n_morn.data}')
            n_morn_id = n_morn.json()['id']

            n_evt = nurse_client.post(f'/api/patients/{patient_id}/nurse-notes/', {
                'note': 'Transient dizziness noted on standing; assisted back to bed.',
                'shift': 'morning',
                'is_event': True,
            }, format='json')
            self.assertEqual(n_evt.status_code, 201, f'[{label_mode}][Step 11] Event note failed: {n_evt.data}')
            n_evt_id = n_evt.json()['id']
            self.assertTrue(n_evt.json()['is_event'])

            # Advance +20m past 15-min edit window -> PATCH refused (400), only entered-in-error works
            self.clock.advance(minutes=20)
            n_edit_late = nurse_client.patch(f'/api/patients/notes/{n_morn_id}/', {
                'note': 'Attempted silent rewrite after edit window',
            }, format='json')
            self.assertEqual(n_edit_late.status_code, 400, f'[{label_mode}][Step 11] Edit after 15m window must return 400')

            n_err_fix = doc_client.post(f'/api/patients/{patient_id}/nurse-notes/{n_evt_id}/mark-entered-in-error/', {
                'reason': 'Duplicate event observation',
            }, format='json')
            self.assertEqual(n_err_fix.status_code, 200, f'[{label_mode}][Step 11] Entered-in-error correction failed: {n_err_fix.data}')

            # ================================================================
            # STEP 12: DOCUMENTS AND MEDIA (signed links & patient photo)
            # ================================================================
            doc_up = nurse_client.post('/api/documents/', {
                'title': 'TEST Nursing Assessment Sheet',
                'category': 'Clinical',
                'owner_type': 'patient',
                'patient': patient_id,
                'file': self._pdf('assessment.pdf'),
            }, format='multipart')
            self.assertEqual(doc_up.status_code, 201, f'[{label_mode}][Step 12] Document upload failed: {doc_up.data}')
            doc_id = doc_up.json()['id']

            dl_link_res = nurse_client.post(f'/api/documents/{doc_id}/download-link/', {}, format='json')
            self.assertEqual(dl_link_res.status_code, 200, f'[{label_mode}][Step 12] Download-link failed: {dl_link_res.data}')
            signed_doc_url = dl_link_res.json()['url']
            self.assertIn('?dl=', signed_doc_url)

            dl_ok = nurse_client.get(signed_doc_url)
            self.assertEqual(dl_ok.status_code, 200)
            dl_ok.close()

            # Unsigned & other-user refused
            self.assertEqual(anon.get(f'/api/documents/{doc_id}/download/').status_code, 401)
            self.assertEqual(other_rn_client.get(f'/api/documents/{doc_id}/download/').status_code, 404)
            self.assertEqual(other_rn_client.get(signed_doc_url).status_code, 403)

            # Upload patient photo and verify returned URL / unsigned /media refusal
            photo_up = admin_client.post(f'/api/patients/{patient_id}/photo/', {
                'photo': self._png('pt_avatar.png'),
            }, format='multipart')
            self.assertEqual(photo_up.status_code, 200, f'[{label_mode}][Step 12] Patient photo upload failed: {photo_up.data}')
            pt_detail = nurse_client.get(f'/api/patients/{patient_id}/').json()
            signed_photo_url = pt_detail['photo']
            self.assertIn('?sig=', signed_photo_url, f'[{label_mode}][Step 12] Expected signed photo URL')
            pt_obj = Patient.objects.get(pk=patient_id)
            self.assertEqual(anon.get(f'/media/{pt_obj.photo.name}').status_code, 401)

            # ================================================================
            # STEP 13: END VISIT (counts, completed, double end, PIN relock)
            # ================================================================
            end_res = nurse_client.post('/api/staff-portal/visit/end/', {
                'visit_id': visit_id,
                'lat': 33.720010,
                'lng': 73.050010,
                'visit_summary': 'Shift completed cleanly.',
            }, format='json')
            self.assertEqual(end_res.status_code, 200, f'[{label_mode}][Step 13] End visit failed: {end_res.data}')
            summary = end_res.json()['summary']
            # Vitals: v_norm valid, v_abn entered-in-error -> count = 1
            self.assertEqual(summary['vitals'], 1, f'[{label_mode}][Step 13] Vitals count mismatch: {summary}')
            # Meds: mar_tds + mar_prn_with_reason (plus +1 if mar_prn_no_reason was mistakenly accepted)
            expected_med_count = 3 if mar_prn_no_reason.status_code == 201 else 2
            self.assertEqual(summary['medications'], expected_med_count, f'[{label_mode}][Step 13] Meds count mismatch: {summary}')
            # Notes: n_morn valid, n_evt entered-in-error -> count = 1
            self.assertEqual(summary['notes'], 1, f'[{label_mode}][Step 13] Notes count mismatch: {summary}')

            linked_bk.refresh_from_db()
            self.assertEqual(linked_bk.status, BookingStatus.COMPLETED)

            # Second end rejected (409)
            end_res2 = nurse_client.post('/api/staff-portal/visit/end/', {'visit_id': visit_id}, format='json')
            self.assertEqual(end_res2.status_code, 409, f'[{label_mode}][Step 13] Second visit end must return 409')

            if pin_required:
                # Patient file relocked after visit end while PIN remains valid in window
                pf_relocked = nurse_client.get(f'/api/patients/{patient_id}/patient-file/')
                self.assertEqual(pf_relocked.status_code, 403)
                self.assertEqual(pf_relocked.json().get('code'), 'patient_file_locked')
                dp_obj = DutyPIN.objects.get(pk=pin_id)
                self.assertTrue(dp_obj.is_active)

            # ================================================================
            # STEP 14: AFTER SHIFT (past window end + grace = 16:30 -> 17:00)
            # ================================================================
            self.clock.set(datetime.datetime.combine(today_date, datetime.time(17, 0), tzinfo=self.tz))

            if pin_required:
                pf_expired = nurse_client.get(f'/api/patients/{patient_id}/patient-file/')
                self.assertEqual(pf_expired.status_code, 403)
                self.assertEqual(pf_expired.json().get('code'), 'patient_file_locked')
                reunlock = nurse_client.post(f'/api/patients/{patient_id}/unlock/', {'pin': nurse_raw_pin}, format='json')
                self.assertEqual(reunlock.status_code, 400)
                self.assertEqual(reunlock.json().get('error'), 'pin_expired')
            else:
                # Within NURSE_PATIENT_ACCESS_DAYS_AFTER_VISIT (7 days), non-PIN run keeps 7-day read access
                pf_within_7d = nurse_client.get(f'/api/patients/{patient_id}/patient-file/')
                self.assertEqual(pf_within_7d.status_code, 200)
                # Advance past the 7-day post-visit window -> nurse loses read/write scope (404)
                self.clock.advance(days=8)
                pf_past_7d = nurse_client.get(f'/api/patients/{patient_id}/patient-file/')
                self.assertEqual(pf_past_7d.status_code, 404, f'[{label_mode}][Step 14] Past 7-day window must return 404')
                vit_past_7d = nurse_client.post(f'/api/patients/{patient_id}/vitals/', {'heart_rate': 72}, format='json')
                self.assertEqual(vit_past_7d.status_code, 404, f'[{label_mode}][Step 14] Write past 7-day window must return 404')

            # Admin & super_admin still read patient file & visit log (with raw coords) + access log
            self.assertEqual(admin_client.get(f'/api/patients/{patient_id}/patient-file/').status_code, 200)
            self.assertEqual(sa_client.get(f'/api/patients/{patient_id}/patient-file/').status_code, 200)

            vlog_adm = admin_client.get(f'/api/staff-portal/visit/log/?patient_id={patient_id}')
            self.assertEqual(vlog_adm.status_code, 200)
            v_item = vlog_adm.json()['visits'][0]
            self.assertIn('checkin_lat', v_item)
            self.assertIsNotNone(v_item['checkin_lat'])
            self.assertTrue(v_item['checkin_verified'])
            self.assertEqual(doc_client.get(f'/api/staff-portal/visit/log/?patient_id={patient_id}').status_code, 200)
            self.assertNotIn('checkin_lat', doc_client.get(f'/api/staff-portal/visit/log/?patient_id={patient_id}').json()['visits'][0])
            self.assertEqual(nurse_client.get(f'/api/staff-portal/visit/log/?patient_id={patient_id}').status_code, 403)

            if pin_required:
                alog_res = admin_client.get(f'/api/patients/{patient_id}/access-log/')
                self.assertEqual(alog_res.status_code, 200)
                ev_types = {e['event_type'] for e in alog_res.json()['results']}
                self.assertIn('unlock_success', ev_types)
                self.assertIn('unlock_failure', ev_types)
                staff_alog = admin_client.get(f'/api/staff/members/{nurse_id}/access-log/')
                self.assertIn('pin_revealed', {e['event_type'] for e in staff_alog.json()['results']})

            # ================================================================
            # STEP 15: FAMILY & CLEANUP CHECKS (deactivate nurse, zero physical delete)
            # ================================================================
            fam_pt = family_client.get('/api/portal/my/patient/')
            self.assertEqual(fam_pt.status_code, 200)
            self.assertEqual(fam_pt.json()['id'], patient_id)
            fam_unlinked = family_client.get(f'/api/patients/{other_patient.id}/')
            self.assertIn(fam_unlinked.status_code, (403, 404))

            # Counts before deactivation
            counts_before = {
                'vitals': VitalSign.objects.filter(patient_id=patient_id).count(),
                'notes': NurseNote.objects.filter(patient_id=patient_id).count(),
                'prescriptions': Prescription.objects.filter(patient_id=patient_id).count(),
                'mar': MARAdministration.objects.filter(prescription__patient_id=patient_id).count(),
                'docs': Document.objects.filter(patient_id=patient_id).count(),
                'visits': NurseVisit.objects.filter(patient_id=patient_id).count(),
            }

            deact_no_reason = admin_client.post(f'/api/staff/members/{nurse_id}/deactivate/', {}, format='json')
            self.assertEqual(deact_no_reason.status_code, 400, f'[{label_mode}][Step 15] Reason required on deactivate')

            deact_ok = admin_client.post(
                f'/api/staff/members/{nurse_id}/deactivate/',
                {'reason': 'End of contract E2E check'},
                format='json',
            )
            self.assertEqual(deact_ok.status_code, 200, f'[{label_mode}][Step 15] Deactivate failed: {deact_ok.data}')

            # Deactivated nurse cannot log in; PIN revoked; all clinical rows remain
            _, dead_login = self._login(nurse_username, 'NurseStrongPass123!')
            self.assertEqual(dead_login.status_code, 401, f'[{label_mode}][Step 15] Deactivated nurse login must fail')

            dp_final = DutyPIN.objects.get(pk=pin_id)
            self.assertFalse(dp_final.is_active)
            self.assertIsNotNone(dp_final.revoked_at)

            counts_after = {
                'vitals': VitalSign.objects.filter(patient_id=patient_id).count(),
                'notes': NurseNote.objects.filter(patient_id=patient_id).count(),
                'prescriptions': Prescription.objects.filter(patient_id=patient_id).count(),
                'mar': MARAdministration.objects.filter(prescription__patient_id=patient_id).count(),
                'docs': Document.objects.filter(patient_id=patient_id).count(),
                'visits': NurseVisit.objects.filter(patient_id=patient_id).count(),
            }
            self.assertEqual(counts_before, counts_after, f'[{label_mode}][Step 15] Records must never be deleted')

    @override_settings(PATIENT_FILE_PIN_REQUIRED=False)
    def test_full_cycle_pin_off(self):
        self._run_full_cycle(pin_required=False)

    @override_settings(PATIENT_FILE_PIN_REQUIRED=True)
    def test_full_cycle_pin_on(self):
        self._run_full_cycle(pin_required=True)
