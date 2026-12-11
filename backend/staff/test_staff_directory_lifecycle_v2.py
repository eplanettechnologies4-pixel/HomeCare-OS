import datetime
import secrets
import pytest
from django.contrib.auth.models import User
from django.contrib.sessions.backends.db import SessionStore
from django.contrib.sessions.models import Session
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import AuditLog, UserProfile, UserRole
from staff.models import (
    RosterAssignment,
    RosterWeek,
    StaffMember,
    StaffRequirement,
    StaffRequirementType,
    StaffRole,
    StaffStageEvent,
)


def _make_user(username, role, *, is_superuser=False, is_staff_member=False, staff_role=None, lifecycle_stage='active'):
    pwd = secrets.token_urlsafe(12)
    user = User.objects.create_user(
        username=username,
        email=f'{username}@example.test',
        password=pwd,
        first_name=username.title(),
        last_name='Tester',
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
            last_name='Tester',
            role=staff_role or StaffRole.NURSE,
            phone='+92-300-1111111',
            email=user.email,
            hire_date=datetime.date(2024, 1, 1),
            is_active=True,
            lifecycle_stage=lifecycle_stage,
        )
    return user, staff_obj, pwd


def _auth(user):
    c = APIClient()
    c.force_authenticate(user=user)
    return c


def _seed_reqs_for_staff(staff_obj):
    for rt in StaffRequirementType.objects.filter(is_active=True):
        StaffRequirement.objects.get_or_create(staff=staff_obj, requirement_type=rt)


def _fake_pdf(name='doc.pdf'):
    return SimpleUploadedFile(name, b'%PDF-1.4\n%fake-test-content\n', content_type='application/pdf')


@pytest.mark.django_db
class TestStaffDirectoryAndLifecycleV2:
    def test_profile_loads_with_stage_events_blood_group_and_feedback(self):
        sa, _, _ = _make_user('sa_prof', UserRole.SUPER_ADMIN, is_superuser=True)
        _, nurse, _ = _make_user('nrs_prof', UserRole.NURSE, is_staff_member=True, lifecycle_stage='probation')
        nurse.blood_group = 'B+'
        nurse.save(update_fields=['blood_group'])
        _seed_reqs_for_staff(nurse)
        StaffStageEvent.objects.create(
            staff=nurse,
            from_stage='trainee',
            to_stage='probation',
            decided_by=sa,
            note='Passed trainee checks',
        )

        res = _auth(sa).get(f'/api/staff/members/{nurse.id}/profile/')
        assert res.status_code == 200, res.data
        data = res.json()
        assert data['staff']['blood_group'] == 'B+'
        assert len(data['stage_events']) == 1
        assert data['stage_events'][0]['to_stage'] == 'probation'
        assert data['feedback_requirements']['management_req_id'] is not None
        assert data['feedback_requirements']['family_req_id'] is not None

    def test_destroy_405_and_toggle_status_hardened(self):
        sa, _, _ = _make_user('sa_del', UserRole.SUPER_ADMIN, is_superuser=True)
        cm, _, _ = _make_user('cm_del', UserRole.CARE_MANAGER, is_staff_member=True, staff_role=StaffRole.CARE_MANAGER)
        _, target, _ = _make_user('nrs_del', UserRole.NURSE, is_staff_member=True)

        # DELETE returns 405 for super_admin
        assert _auth(sa).delete(f'/api/staff/members/{target.id}/').status_code == 405
        assert StaffMember.objects.filter(pk=target.id).exists()

        # toggle-status denied for care_manager
        assert _auth(cm).post(f'/api/staff/members/{target.id}/toggle-status/', {'reason': 'test'}).status_code == 403

        # toggle-status requires reason when deactivating
        assert _auth(sa).post(f'/api/staff/members/{target.id}/toggle-status/', {}).status_code == 400

        # toggle-status with reason deactivates + audits
        res = _auth(sa).post(f'/api/staff/members/{target.id}/toggle-status/', {'reason': 'Resigned'})
        assert res.status_code == 200
        target.refresh_from_db()
        assert target.is_active is False
        assert AuditLog.objects.filter(action='staff_deactivated').exists()

    def test_deactivate_invalidates_sessions_and_refuses_jwt_refresh(self):
        sa, _, _ = _make_user('sa_deact', UserRole.SUPER_ADMIN, is_superuser=True)
        n_user, n_staff, n_pwd = _make_user('nrs_deact', UserRole.NURSE, is_staff_member=True)

        # Create a real Django session for n_user
        sess = SessionStore()
        sess['_auth_user_id'] = str(n_user.id)
        sess.create()
        sess_key = sess.session_key
        assert Session.objects.filter(session_key=sess_key).exists()

        # Obtain JWT access + refresh tokens while active
        anon = APIClient()
        tok_res = anon.post('/api/auth/login/', {'username': n_user.username, 'password': n_pwd}, format='json')
        assert tok_res.status_code == 200
        refresh_token = tok_res.json()['refresh']

        # Deactivate staff
        deact_res = _auth(sa).post(f'/api/staff/members/{n_staff.id}/deactivate/', {'reason': 'Contract ended'}, format='json')
        assert deact_res.status_code == 200

        # Django session must be deleted
        assert not Session.objects.filter(session_key=sess_key).exists()

        # Refresh token must be refused (401)
        ref_res = anon.post('/api/auth/refresh/', {'refresh': refresh_token}, format='json')
        assert ref_res.status_code == 401

        # Reactivate restores refresh/login
        react_res = _auth(sa).post(f'/api/staff/members/{n_staff.id}/reactivate/')
        assert react_res.status_code == 200
        login_again = anon.post('/api/auth/login/', {'username': n_user.username, 'password': n_pwd}, format='json')
        assert login_again.status_code == 200

    def test_guardian_id_1_to_2_rule_and_max_enforced(self):
        sa, _, _ = _make_user('sa_grd', UserRole.SUPER_ADMIN, is_superuser=True)
        _, trainee, _ = _make_user('trn_grd', UserRole.NURSE, is_staff_member=True, lifecycle_stage='trainee')
        _seed_reqs_for_staff(trainee)
        client = _auth(sa)

        gid_req = trainee.requirements.get(requirement_type__code='guardian_id')
        assert gid_req.requirement_type.required_count == 1
        assert gid_req.requirement_type.max_count == 2

        # Upload 1st file -> 201
        r1 = client.post(f'/api/staff/requirements/{gid_req.id}/upload/', {'file': _fake_pdf('g1.pdf')}, format='multipart')
        assert r1.status_code == 201
        # Upload 2nd file -> 201
        r2 = client.post(f'/api/staff/requirements/{gid_req.id}/upload/', {'file': _fake_pdf('g2.pdf')}, format='multipart')
        assert r2.status_code == 201
        assert gid_req.documents.filter(is_current=True).count() == 2

        # Upload 3rd file -> 400 max_documents_reached
        r3 = client.post(f'/api/staff/requirements/{gid_req.id}/upload/', {'file': _fake_pdf('g3.pdf')}, format='multipart')
        assert r3.status_code == 400
        assert r3.json()['code'] == 'max_documents_reached'

    def test_probation_gate_without_feedback_and_super_admin_override_only(self):
        sa, _, _ = _make_user('sa_gate', UserRole.SUPER_ADMIN, is_superuser=True)
        adm, _, _ = _make_user('adm_gate', UserRole.ADMIN)
        _, prob_staff, _ = _make_user('prb_gate', UserRole.NURSE, is_staff_member=True, lifecycle_stage='probation')
        _seed_reqs_for_staff(prob_staff)

        # Verify only the 3 probation assessments (no feedback recorded at all)
        for code in ('training_completion', 'exam_clearance', 'competency_check'):
            req = prob_staff.requirements.get(requirement_type__code=code)
            req.status = StaffRequirement.Status.VERIFIED
            req.save(update_fields=['status'])

        adv_res = _auth(adm).post(f'/api/staff/members/{prob_staff.id}/stage/advance/', {'note': 'Passed all 3 checks'}, format='json')
        assert adv_res.status_code == 200, adv_res.data
        prob_staff.refresh_from_db()
        assert prob_staff.lifecycle_stage == 'active'

        # Override test on a fresh trainee with unmet requirements
        _, trn2, _ = _make_user('trn_ovr', UserRole.NURSE, is_staff_member=True, lifecycle_stage='trainee')
        _seed_reqs_for_staff(trn2)

        # Admin cannot override -> 403
        adm_ovr = _auth(adm).post(
            f'/api/staff/members/{trn2.id}/stage/advance/',
            {'override': True, 'override_reason': 'Urgent deployment approved by director'},
            format='json',
        )
        assert adm_ovr.status_code == 403
        assert adm_ovr.json()['code'] == 'override_forbidden'

        # Super Admin with short reason -> 400
        sa_short = _auth(sa).post(
            f'/api/staff/members/{trn2.id}/stage/advance/',
            {'override': True, 'override_reason': 'short'},
            format='json',
        )
        assert sa_short.status_code == 400
        assert sa_short.json()['code'] == 'override_reason_required'

        # Super Admin with valid reason (>=10 chars) -> 200 + audited StaffStageEvent + AuditLog
        sa_ok = _auth(sa).post(
            f'/api/staff/members/{trn2.id}/stage/advance/',
            {'override': True, 'override_reason': 'Emergency clinical staffing override approved'},
            format='json',
        )
        assert sa_ok.status_code == 200, sa_ok.data
        assert sa_ok.json()['is_override'] is True
        trn2.refresh_from_db()
        assert trn2.lifecycle_stage == 'probation'
        ev = StaffStageEvent.objects.filter(staff=trn2, is_override=True).first()
        assert ev is not None
        assert '[OVERRIDE]' in ev.note
        assert AuditLog.objects.filter(action='Override Advanced Staff to Probation').exists()

    def test_list_serializer_new_fields_and_create_id_login_code_validation(self):
        sa, _, _ = _make_user('sa_list', UserRole.SUPER_ADMIN, is_superuser=True)
        client = _auth(sa)

        # Invalid login code format -> 400
        bad = client.post('/api/staff/members/', {
            'first_name': 'Ayesha',
            'last_name': 'Malik',
            'role': 'nurse',
            'login_code': 'BAD CODE!',
        }, format='json')
        assert bad.status_code == 400

        # Valid Create ID -> trainee + unusable password + activation_code
        ok = client.post('/api/staff/members/', {
            'first_name': 'Ayesha',
            'last_name': 'Malik',
            'role': 'nurse',
            'phone': '+92-300-2223344',
            'login_code': 'ayesha.malik_01',
            'blood_group': 'O+',
        }, format='json')
        assert ok.status_code == 201, ok.data
        created = ok.json()
        assert created['username'] == 'ayesha.malik_01'
        assert created['lifecycle_stage'] == 'trainee'
        assert created['activation_code']
        staff_obj = StaffMember.objects.get(pk=created['id'])
        assert not staff_obj.user.has_usable_password()

        # Duplicate login code (case-insensitive) -> 400
        dup = client.post('/api/staff/members/', {
            'first_name': 'Another',
            'last_name': 'User',
            'role': 'nurse',
            'login_code': 'ayesha.malik_01',
        }, format='json')
        assert dup.status_code == 400

        # Add an upcoming published duty and verify list serializer new fields
        today = timezone.now().date()
        rw, _ = RosterWeek.objects.get_or_create(week_start_date=today - datetime.timedelta(days=today.weekday()))
        RosterAssignment.objects.create(
            roster_week=rw,
            staff=staff_obj,
            date=today + datetime.timedelta(days=1),
            shift_name='Morning',
            start_time=datetime.time(8, 0),
            end_time=datetime.time(16, 0),
            is_published=True,
            is_off=False,
        )

        list_res = client.get('/api/staff/members/')
        assert list_res.status_code == 200
        rows = list_res.json().get('results', list_res.json())
        row = next(r for r in rows if r['id'] == staff_obj.id)
        assert row['login_code'] == 'ayesha.malik_01'
        assert row['blood_group'] == 'O+'
        assert row['docs_completed'] == 0
        assert row['docs_required'] == 9
        assert row['upcoming_duties_count'] == 1
