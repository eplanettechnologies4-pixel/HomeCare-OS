import datetime
import secrets
import pytest
from django.contrib.auth.models import User
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import AuditLog, UserProfile, UserRole
from bookings.models import CareType
from patients.models import Patient
from staff.models import StaffMember, StaffRole


def _make_user(username, role, *, is_superuser=False, is_staff_member=False, staff_role=None):
    pwd = secrets.token_urlsafe(12)
    user = User.objects.create_user(
        username=username,
        email=f'{username}@example.test',
        password=pwd,
        first_name=username.title(),
        last_name='Compat',
        is_superuser=is_superuser,
        is_staff=is_superuser or role in ('admin', 'super_admin'),
    )
    UserProfile.objects.create(user=user, role=role, status='active')
    staff_obj = None
    if is_staff_member:
        staff_obj = StaffMember.objects.create(
            user=user,
            employee_id=f'EMP-{username[:10].upper()}',
            first_name=username.title(),
            last_name='Compat',
            role=staff_role or StaffRole.NURSE,
            phone='+92-300-3333333',
            email=user.email,
            hire_date=datetime.date(2024, 1, 1),
            is_active=True,
            lifecycle_stage='active',
        )
    return user, staff_obj, pwd


def _auth(user):
    c = APIClient()
    c.force_authenticate(user=user)
    return c


@pytest.mark.django_db
class TestCompatibilityFixes:
    def test_patient_without_dob_and_without_diagnosis_across_endpoints(self):
        admin_user, _, _ = _make_user('adm_nodob', UserRole.ADMIN)
        client = _auth(admin_user)

        # Create patient with date_of_birth=None and primary_diagnosis=''
        create_res = client.post('/api/patients/', {
            'first_name': 'Salman',
            'last_name': 'Qureshi',
            'date_of_birth': None,
            'gender': 'M',
            'phone': '+92-300-4445566',
            'address': 'Sector E-11, Islamabad',
            'primary_diagnosis': '',
            'care_type': CareType.LONG_TERM,
        }, format='json')
        assert create_res.status_code == 201, create_res.data
        pid = create_res.json()['id']
        assert create_res.json()['date_of_birth'] is None
        assert create_res.json()['age'] is None
        assert create_res.json()['primary_diagnosis'] == ''

        # 1. Patient list
        list_res = client.get('/api/patients/')
        assert list_res.status_code == 200
        rows = list_res.json().get('results', list_res.json())
        row = next(r for r in rows if r['id'] == pid)
        assert row['date_of_birth'] is None
        assert row['age'] is None

        # 2. Patient detail
        det_res = client.get(f'/api/patients/{pid}/')
        assert det_res.status_code == 200
        assert det_res.json()['date_of_birth'] is None
        assert det_res.json()['age'] is None

        # 3. Patient file
        pf_res = client.get(f'/api/patients/{pid}/patient-file/')
        assert pf_res.status_code == 200, pf_res.data
        assert pf_res.json()['patient']['date_of_birth'] is None
        assert pf_res.json()['patient']['age'] == '-'
        assert pf_res.json()['patient']['primary_diagnosis'] == '-'

        # 4. Medical records
        mr_res = client.get(f'/api/patients/{pid}/medical-records/')
        assert mr_res.status_code == 200
        assert mr_res.json()['age'] is None
        assert mr_res.json()['primary_diagnosis'] == ''

        # 5. Booking create + retrieve for this patient
        bk_res = client.post('/api/bookings/', {
            'patient_id': pid,
            'service_type': 'long_term',
            'care_type': 'LONG_TERM',
            'scheduled_time': timezone.now().isoformat(),
            'address': 'Sector E-11, Islamabad',
            'amount': 2500,
        }, format='json')
        assert bk_res.status_code == 201, bk_res.data
        bk_id = bk_res.json()['id']
        bk_det = client.get(f'/api/bookings/{bk_id}/')
        assert bk_det.status_code == 200

    def test_toggle_status_requires_reason_and_succeeds_with_reason(self):
        sa, _, _ = _make_user('sa_tog', UserRole.SUPER_ADMIN, is_superuser=True)
        _, target, _ = _make_user('nrs_tog', UserRole.NURSE, is_staff_member=True)
        client = _auth(sa)

        # Without reason -> 400 with clear error code
        bad = client.post(f'/api/staff/members/{target.id}/toggle-status/', {}, format='json')
        assert bad.status_code == 400
        assert bad.json().get('error') == 'reason_required'

        # With reason -> 200, deactivated + audited
        ok = client.post(f'/api/staff/members/{target.id}/toggle-status/', {'reason': 'Leave of absence'}, format='json')
        assert ok.status_code == 200
        target.refresh_from_db()
        assert target.is_active is False
        assert AuditLog.objects.filter(action='staff_deactivated').exists()

        # Calling again reactivates without requiring a reason
        react = client.post(f'/api/staff/members/{target.id}/toggle-status/', {}, format='json')
        assert react.status_code == 200
        target.refresh_from_db()
        assert target.is_active is True

    def test_custom_token_refresh_keys_match_simplejwt_and_blocks_deactivated(self):
        sa, _, _ = _make_user('sa_ref', UserRole.SUPER_ADMIN, is_superuser=True)
        n_user, n_staff, n_pwd = _make_user('nrs_ref', UserRole.NURSE, is_staff_member=True)
        anon = APIClient()

        # Login while active
        login_res = anon.post('/api/auth/login/', {'username': n_user.username, 'password': n_pwd}, format='json')
        assert login_res.status_code == 200
        refresh_1 = login_res.json()['refresh']

        # Active user refresh succeeds and has exact SimpleJWT keys ('access', 'refresh' with rotation on)
        ref_ok = anon.post('/api/auth/refresh/', {'refresh': refresh_1}, format='json')
        assert ref_ok.status_code == 200, ref_ok.data
        ref_body = ref_ok.json()
        assert set(ref_body.keys()) == {'access', 'refresh'}
        assert ref_body['access']
        assert ref_body['refresh']

        # Verify rotated access token works on /api/auth/me/
        me_client = APIClient()
        me_client.credentials(HTTP_AUTHORIZATION=f"Bearer {ref_body['access']}")
        assert me_client.get('/api/auth/me/').status_code == 200

        # Deactivate user -> refresh must return 401
        deact = _auth(sa).post(f'/api/staff/members/{n_staff.id}/deactivate/', {'reason': 'Terminated'}, format='json')
        assert deact.status_code == 200

        ref_denied = anon.post('/api/auth/refresh/', {'refresh': ref_body['refresh']}, format='json')
        assert ref_denied.status_code == 401
