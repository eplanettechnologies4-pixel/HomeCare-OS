import datetime
import logging
import secrets
import pytest
from django.contrib.auth.models import User
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import AuditLog, UserProfile, UserRole
from bookings.models import Booking, CareType
from patients.models import Patient
from staff.models import DutyPIN, RosterAssignment, StaffMember, StaffRole


def _make_user(username, role, *, is_superuser=False, is_staff_member=False, staff_role=None, lifecycle_stage='active'):
    pwd = secrets.token_urlsafe(12)
    user = User.objects.create_user(
        username=username,
        email=f'{username}@example.test',
        password=pwd,
        first_name=username.title(),
        last_name='User',
        is_superuser=is_superuser,
        is_staff=is_superuser or role in ('admin', 'super_admin'),
    )
    UserProfile.objects.create(user=user, role=role, status='active')
    staff_obj = None
    if is_staff_member:
        staff_obj = StaffMember.objects.create(
            user=user,
            employee_id=f'EMP-{username[:12].upper()}',
            first_name=username.title(),
            last_name='Staff',
            role=staff_role or StaffRole.NURSE,
            phone='+92-300-0000000',
            email=user.email,
            hire_date=datetime.date(2024, 1, 1),
            is_active=True,
            lifecycle_stage=lifecycle_stage,
        )
    return user, staff_obj, pwd


def _auth_client(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def _make_patient(mr_suffix, care_type=CareType.LONG_TERM, first_name='Tariq', last_name='Mahmood'):
    return Patient.objects.create(
        mr_number=f'MR-TEST-{mr_suffix}',
        first_name=first_name,
        last_name=last_name,
        date_of_birth=datetime.date(1960, 5, 10),
        gender='M',
        phone='+92-300-1112233',
        address='House 10, F-7, Islamabad',
        primary_diagnosis='Post-Stroke Rehab' if care_type == CareType.LONG_TERM else '',
        care_type=care_type,
        is_active=True,
    )


@pytest.mark.django_db
class TestPatientAdmissionAndPortal:
    def test_patient_new_fields_saved_and_returned(self):
        admin_user, _, _ = _make_user('adm_pt1', UserRole.ADMIN)
        _, sup, _ = _make_user('sup_pt1', UserRole.NURSE, is_staff_member=True, staff_role=StaffRole.DOCTOR)
        _, drv, _ = _make_user('drv_pt1', UserRole.NURSE, is_staff_member=True, staff_role=StaffRole.DELIVERY_RIDER)

        client = _auth_client(admin_user)
        payload = {
            'first_name': 'Saeed',
            'last_name': 'Akhtar',
            'date_of_birth': None,
            'gender': 'M',
            'national_id': '61101-1234567-1',
            'phone': '+92-300-5556677',
            'email': 'saeed@example.test',
            'address': 'Street 4, G-11',
            'area_city': 'G-11, Islamabad',
            'primary_diagnosis': 'COPD Care',
            'care_type': 'LONG_TERM',
            'admission_date': '2026-12-10',
            'expected_end_date': '2027-01-10',
            'referring_doctor': 'Dr. Kamran',
            'referring_doctor_details': 'PIMS Hospital',
            'nurses_needed': 2,
            'required_shift': '24h',
            'special_instructions': 'Ring bell twice',
            'staff_gender_preference': 'female',
            'default_supervisor': sup.id,
            'default_driver': drv.id,
            'default_transport_mode': 'company_daily',
            'emergency_contact_name': 'Bilal',
            'emergency_contact_phone': '+92-333-1112222',
            'emergency_contact_relation': 'Son',
        }
        res = client.post('/api/patients/', payload, format='json')
        assert res.status_code == 201, res.data
        data = res.json()
        assert data['date_of_birth'] is None
        assert data['national_id'] == '61101-1234567-1'
        assert data['area_city'] == 'G-11, Islamabad'
        assert data['email'] == 'saeed@example.test'
        assert data['admission_date'] == '2026-12-10'
        assert data['expected_end_date'] == '2027-01-10'
        assert data['referring_doctor'] == 'Dr. Kamran'
        assert data['referring_doctor_details'] == 'PIMS Hospital'
        assert data['nurses_needed'] == 2
        assert data['required_shift'] == '24h'
        assert data['special_instructions'] == 'Ring bell twice'
        assert data['staff_gender_preference'] == 'female'
        assert data['default_supervisor'] == sup.id
        assert data['default_driver'] == drv.id
        assert data['default_transport_mode'] == 'company_daily'
        assert data['emergency_contact_relation'] == 'Son'

        # Short-term patient without diagnosis or DOB also succeeds
        st_res = client.post('/api/patients/', {
            'first_name': 'Nadia',
            'last_name': 'Khan',
            'gender': 'F',
            'phone': '+92-300-9998888',
            'address': 'F-10 Islamabad',
            'care_type': 'SHORT_TERM',
        }, format='json')
        assert st_res.status_code == 201, st_res.data
        assert st_res.json()['primary_diagnosis'] == ''

    def test_family_portal_password_generated_server_side_never_logged_and_must_change(self, caplog):
        admin_user, _, _ = _make_user('adm_portal', UserRole.ADMIN)
        patient = _make_patient('PORTAL1')
        client = _auth_client(admin_user)

        with caplog.at_level(logging.DEBUG):
            res = client.post(
                f'/api/patients/{patient.id}/create_portal_user/',
                {'username': 'fam.saeed', 'password': 'weak-client-value'},
                format='json',
            )
        assert res.status_code == 201, res.data
        body = res.json()
        generated_pw = body['password']
        assert generated_pw != 'weak-client-value'
        assert len(generated_pw) >= 12
        assert body['must_change_password'] is True

        # Ensure generated password is never logged anywhere
        for rec in caplog.records:
            assert generated_pw not in rec.getMessage()

        patient.refresh_from_db()
        assert patient.portal_user.profile.must_change_password is True

        # Login returns must_change_password=True
        anon = APIClient()
        login_res = anon.post('/api/auth/login/', {'username': 'fam.saeed', 'password': generated_pw}, format='json')
        assert login_res.status_code == 200, login_res.data
        assert login_res.json()['user']['must_change_password'] is True

        # Changing password clears must_change_password
        new_pw = 'StrongNewPass!99'
        fam_client = _auth_client(patient.portal_user)
        chg_res = fam_client.post('/api/auth/change-password/', {
            'current_password': generated_pw,
            'new_password': new_pw,
        }, format='json')
        assert chg_res.status_code == 200, chg_res.data
        assert chg_res.json()['must_change_password'] is False
        patient.portal_user.profile.refresh_from_db()
        assert patient.portal_user.profile.must_change_password is False


@pytest.mark.django_db
class TestDutyConfigAvailabilityAndBulkAssign:
    def test_duty_config_endpoint(self):
        admin_user, _, _ = _make_user('adm_cfg', UserRole.ADMIN)
        nurse_user, _, _ = _make_user('nrs_cfg', UserRole.NURSE, is_staff_member=True)

        res = _auth_client(admin_user).get('/api/staff/roster/duty-config/')
        assert res.status_code == 200
        data = res.json()
        assert data['provisional'] is True
        assert data['max_staff_per_request'] == 20
        assert set(data['shifts'].keys()) == {'morning', 'night', '24h'}
        assert data['shifts']['24h']['start_time'] == '08:00'
        assert data['shifts']['24h']['end_time'] == '08:00'
        assert '1_week' in data['periods'] and '1_month' in data['periods']

        assert _auth_client(nurse_user).get('/api/staff/roster/duty-config/').status_code == 403

    def test_bulk_all_created_audit_and_pin_and_dedup(self):
        admin_user, _, _ = _make_user('adm_b1', UserRole.ADMIN)
        _, n1, _ = _make_user('nrs_b1', UserRole.NURSE, is_staff_member=True, staff_role=StaffRole.NURSE)
        _, n2, _ = _make_user('nrs_b2', UserRole.NURSE, is_staff_member=True, staff_role=StaffRole.PHYSIO)
        pt = _make_patient('BULK1')

        res = _auth_client(admin_user).post('/api/staff/roster/assign-patient-duties-bulk/', {
            'patient_id': pt.id,
            'staff_ids': [n1.id, n2.id, n1.id],  # includes duplicate
            'shift_kind': 'morning',
            'date': '2026-12-14',
            'period': '1_week',
            'repeat_days': ['mon', 'tue'],
        }, format='json')
        assert res.status_code == 200, res.data
        data = res.json()
        assert data['summary']['total'] == 2
        assert data['summary']['created'] == 2
        assert data['summary']['all_succeeded'] is True
        for item in data['results']:
            assert item['status'] == 'created'
            assert item['duty_id'] is not None
            assert len(item['booking_ids']) == 2
            assert item['duty_pin_id'] is not None
            assert DutyPIN.objects.filter(pk=item['duty_pin_id']).exists()
        assert AuditLog.objects.filter(action='Duty Scheduled').count() >= 2

    def test_bulk_same_window_merge_and_different_window_refused(self):
        admin_user, _, _ = _make_user('adm_b2', UserRole.ADMIN)
        _, n1, _ = _make_user('nrs_b2_m', UserRole.NURSE, is_staff_member=True)
        pt1 = _make_patient('MERGE1', first_name='Ali', last_name='Raza')
        pt2 = _make_patient('MERGE2', first_name='Zara', last_name='Khan')
        client = _auth_client(admin_user)

        # Initial morning shift on 2026-12-15
        r1 = client.post('/api/staff/roster/assign-patient-duties-bulk/', {
            'patient_id': pt1.id,
            'staff_ids': [n1.id],
            'shift_kind': 'morning',
            'date': '2026-12-15',
            'period': 'custom',
            'end_date': '2026-12-15',
            'repeat_days': ['tue'],
        }, format='json')
        assert r1.status_code == 200
        assert r1.json()['results'][0]['status'] == 'created'
        orig_duty_id = r1.json()['results'][0]['duty_id']

        # Same window (morning) with pt2 -> merged
        r2 = client.post('/api/staff/roster/assign-patient-duties-bulk/', {
            'patient_id': pt2.id,
            'staff_ids': [n1.id],
            'shift_kind': 'morning',
            'date': '2026-12-15',
            'period': 'custom',
            'end_date': '2026-12-15',
            'repeat_days': ['tue'],
        }, format='json')
        assert r2.status_code == 200
        assert r2.json()['results'][0]['status'] == 'merged'
        duty = RosterAssignment.objects.get(pk=orig_duty_id)
        assert set(duty.patients.values_list('id', flat=True)) == {pt1.id, pt2.id}

        # Different window (night) on same date -> refused with staff_has_other_shift_that_day (NOT overwritten!)
        r3 = client.post('/api/staff/roster/assign-patient-duties-bulk/', {
            'patient_id': pt2.id,
            'staff_ids': [n1.id],
            'shift_kind': 'night',
            'date': '2026-12-15',
            'period': 'custom',
            'end_date': '2026-12-15',
            'repeat_days': ['tue'],
        }, format='json')
        assert r3.status_code == 200
        assert r3.json()['summary']['all_succeeded'] is False
        assert r3.json()['results'][0]['status'] == 'skipped'
        assert r3.json()['results'][0]['code'] == 'staff_has_other_shift_that_day'
        duty.refresh_from_db()
        assert duty.start_time == datetime.time(8, 0)
        assert duty.end_time == datetime.time(16, 0)

    def test_bulk_mixed_created_and_conflict_and_availability_matches(self):
        admin_user, _, _ = _make_user('adm_b3', UserRole.ADMIN)
        _, free_nurse, _ = _make_user('nrs_free', UserRole.NURSE, is_staff_member=True)
        _, busy_nurse, _ = _make_user('nrs_busy', UserRole.NURSE, is_staff_member=True)
        pt1 = _make_patient('MIX1', first_name='Hamza', last_name='Malik')
        pt2 = _make_patient('MIX2', first_name='Sana', last_name='Bibi')
        client = _auth_client(admin_user)

        # Put busy_nurse on night shift on 2026-12-16
        client.post('/api/staff/roster/assign-patient-duties-bulk/', {
            'patient_id': pt1.id,
            'staff_ids': [busy_nurse.id],
            'shift_kind': 'night',
            'date': '2026-12-16',
            'period': 'custom',
            'end_date': '2026-12-16',
            'repeat_days': ['wed'],
        }, format='json')

        # Availability for morning shift on 2026-12-16
        avail_res = client.get('/api/staff/roster/availability/?date_from=2026-12-16&date_to=2026-12-16&shift_kind=morning')
        assert avail_res.status_code == 200
        avail_map = {r['staff_id']: r for r in avail_res.json()['staff']}
        assert avail_map[free_nurse.id]['available'] is True
        assert avail_map[busy_nurse.id]['available'] is False
        assert avail_map[busy_nurse.id]['conflicts'][0]['patient_initials'] == 'H.M.'
        assert 'Hamza' not in str(avail_map[busy_nurse.id])

        # Bulk assign both for morning shift -> free created, busy skipped
        bulk_res = client.post('/api/staff/roster/assign-patient-duties-bulk/', {
            'patient_id': pt2.id,
            'staff_ids': [free_nurse.id, busy_nurse.id],
            'shift_kind': 'morning',
            'date': '2026-12-16',
            'period': 'custom',
            'end_date': '2026-12-16',
            'repeat_days': ['wed'],
        }, format='json')
        assert bulk_res.status_code == 200
        body = bulk_res.json()
        assert body['summary']['all_succeeded'] is False
        assert body['summary']['created'] == 1
        assert body['summary']['skipped'] == 1
        by_id = {r['staff_id']: r for r in body['results']}
        assert by_id[free_nurse.id]['status'] == 'created'
        assert by_id[busy_nurse.id]['status'] == 'skipped'
        assert by_id[busy_nurse.id]['code'] == 'staff_has_other_shift_that_day'

    def test_24h_duty_creation_and_conflict_and_old_endpoint_unchanged(self):
        admin_user, _, _ = _make_user('adm_24h', UserRole.ADMIN)
        _, n1, _ = _make_user('nrs_24h', UserRole.NURSE, is_staff_member=True)
        pt1 = _make_patient('24H1')
        pt2 = _make_patient('24H2')
        client = _auth_client(admin_user)

        # Old endpoint still rejects start == end
        old_res = client.post('/api/staff/roster/assign-patient-duty/', {
            'patient_id': pt1.id,
            'staff_id': n1.id,
            'care_type': 'LONG_TERM',
            'date': '2026-12-17',
            'start_time': '08:00',
            'end_time': '08:00',
        }, format='json')
        assert old_res.status_code == 400

        # New bulk endpoint with shift_kind='24h' succeeds
        r1 = client.post('/api/staff/roster/assign-patient-duties-bulk/', {
            'patient_id': pt1.id,
            'staff_ids': [n1.id],
            'shift_kind': '24h',
            'date': '2026-12-17',
            'period': 'custom',
            'end_date': '2026-12-17',
            'repeat_days': ['thu'],
        }, format='json')
        assert r1.status_code == 200, r1.data
        assert r1.json()['results'][0]['status'] == 'created'
        bk = Booking.objects.get(pk=r1.json()['results'][0]['booking_ids'][0])
        assert (bk.shift_end_time - bk.scheduled_time) == datetime.timedelta(hours=24)

        # Night shift on same day conflicts with the 24h shift
        r2 = client.post('/api/staff/roster/assign-patient-duties-bulk/', {
            'patient_id': pt2.id,
            'staff_ids': [n1.id],
            'shift_kind': 'night',
            'date': '2026-12-17',
            'period': 'custom',
            'end_date': '2026-12-17',
            'repeat_days': ['thu'],
        }, format='json')
        assert r2.status_code == 200
        assert r2.json()['results'][0]['status'] == 'skipped'

        # Old endpoint still works for normal morning shift on another date
        old_ok = client.post('/api/staff/roster/assign-patient-duty/', {
            'patient_id': pt1.id,
            'staff_id': n1.id,
            'care_type': 'LONG_TERM',
            'date': '2026-12-20',
            'start_time': '08:00',
            'end_time': '16:00',
        }, format='json')
        assert old_ok.status_code == 201

    def test_trainee_and_probation_supervisor_guard_short_term_400_max20_and_permissions(self):
        admin_user, _, _ = _make_user('adm_g', UserRole.ADMIN)
        cm_user, _, _ = _make_user('cm_g', UserRole.CARE_MANAGER, is_staff_member=True, staff_role=StaffRole.CARE_MANAGER)
        nurse_user, _, _ = _make_user('nrs_g', UserRole.NURSE, is_staff_member=True)
        _, trainee, _ = _make_user('trn_g', UserRole.NURSE, is_staff_member=True, lifecycle_stage='trainee')
        _, probation, _ = _make_user('prb_g', UserRole.NURSE, is_staff_member=True, lifecycle_stage='probation')
        _, supervisor, _ = _make_user('sup_g', UserRole.NURSE, is_staff_member=True, staff_role=StaffRole.DOCTOR)
        lt_pt = _make_patient('GUARD_LT', care_type=CareType.LONG_TERM)
        st_pt = _make_patient('GUARD_ST', care_type=CareType.SHORT_TERM)

        client = _auth_client(admin_user)

        # Short-term patient -> 400
        st_res = client.post('/api/staff/roster/assign-patient-duties-bulk/', {
            'patient_id': st_pt.id,
            'staff_ids': [supervisor.id],
            'shift_kind': 'morning',
            'date': '2026-12-18',
            'period': '1_week',
        }, format='json')
        assert st_res.status_code == 400
        assert st_res.json()['code'] == 'short_term_not_supported_in_bulk'

        # Max 20 staff -> 21 returns 400
        over_res = client.post('/api/staff/roster/assign-patient-duties-bulk/', {
            'patient_id': lt_pt.id,
            'staff_ids': list(range(1, 22)),
            'shift_kind': 'morning',
            'date': '2026-12-18',
            'period': '1_week',
        }, format='json')
        assert over_res.status_code == 400
        assert over_res.json()['code'] == 'max_staff_exceeded'

        # Trainee & Probation without supervisor/buddy -> skipped with supervisor_required
        nosup_res = client.post('/api/staff/roster/assign-patient-duties-bulk/', {
            'patient_id': lt_pt.id,
            'staff_ids': [trainee.id, probation.id],
            'shift_kind': 'morning',
            'date': '2026-12-18',
            'period': 'custom',
            'end_date': '2026-12-18',
            'repeat_days': ['fri'],
        }, format='json')
        assert nosup_res.status_code == 200
        for item in nosup_res.json()['results']:
            assert item['status'] == 'skipped'
            assert item['code'] == 'supervisor_required'

        # With supervisor -> both created
        sup_res = _auth_client(cm_user).post('/api/staff/roster/assign-patient-duties-bulk/', {
            'patient_id': lt_pt.id,
            'staff_ids': [trainee.id, probation.id],
            'shift_kind': 'morning',
            'date': '2026-12-18',
            'period': 'custom',
            'end_date': '2026-12-18',
            'repeat_days': ['fri'],
            'supervisor_id': supervisor.id,
        }, format='json')
        assert sup_res.status_code == 200
        assert sup_res.json()['summary']['created'] == 2

        # Nurse role -> 403
        deny_res = _auth_client(nurse_user).post('/api/staff/roster/assign-patient-duties-bulk/', {
            'patient_id': lt_pt.id,
            'staff_ids': [supervisor.id],
            'shift_kind': 'morning',
            'date': '2026-12-18',
            'period': '1_week',
        }, format='json')
        assert deny_res.status_code == 403
