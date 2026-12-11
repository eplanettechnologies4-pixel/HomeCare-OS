import datetime
import secrets
import pytest
from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from accounts.models import AuditLog, UserProfile, UserRole
from bookings.models import CareType
from patients.models import Patient
from staff.duty_service import resolve_period_bounds
from staff.models import (
    RosterAssignment,
    StaffDocument,
    StaffMember,
    StaffRequirement,
    StaffRequirementType,
    StaffRole,
    StaffStageEvent,
)


def _make_user(username, role, *, is_superuser=False, is_staff_member=False, staff_role=None, lifecycle_stage=None):
    pwd = secrets.token_urlsafe(12)
    user = User.objects.create_user(
        username=username,
        email=f'{username}@example.test',
        password=pwd,
        first_name=username.title(),
        last_name='SheetTest',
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
            last_name='SheetTest',
            role=staff_role or StaffRole.NURSE,
            phone='+92-300-7778899',
            email=user.email,
            hire_date=datetime.date(2023, 6, 15),
            is_active=True,
            lifecycle_stage=lifecycle_stage,
        )
    return user, staff_obj, pwd


def _auth(user):
    c = APIClient()
    c.force_authenticate(user=user)
    return c


def _make_long_term_patient(suffix):
    return Patient.objects.create(
        mr_number=f'MR-SHEET-{suffix}',
        first_name='Zainab',
        last_name='Bibi',
        date_of_birth=datetime.date(1958, 3, 12),
        gender='F',
        phone='+92-300-9990011',
        address='House 12, Sector F-8, Islamabad',
        primary_diagnosis='Stroke Care',
        care_type=CareType.LONG_TERM,
        is_active=True,
    )


@pytest.mark.django_db
class TestFourWeeksPeriodAdditive:
    def test_duty_config_exposes_4_weeks_and_resolve_period_bounds_is_28_days_inclusive(self):
        admin_user, _, _ = _make_user('adm_4wk_cfg', UserRole.ADMIN)
        res = _auth(admin_user).get('/api/staff/roster/duty-config/')
        assert res.status_code == 200, res.data
        data = res.json()
        assert '4_weeks' in data['periods']

        start = datetime.date(2026, 12, 14)
        eff_end = resolve_period_bounds(start, '4_weeks', None)
        assert eff_end == datetime.date(2027, 1, 10)
        assert (eff_end - start).days + 1 == 28

    def test_bulk_assign_with_4_weeks_creates_28_daily_shifts(self):
        admin_user, _, _ = _make_user('adm_4wk_blk', UserRole.ADMIN)
        _, nurse, _ = _make_user('nrs_4wk_blk', UserRole.NURSE, is_staff_member=True, lifecycle_stage='active')
        patient = _make_long_term_patient('4WK')

        payload = {
            'patient_id': patient.id,
            'staff_ids': [nurse.id],
            'shift_kind': 'morning',
            'start_date': '2026-12-14',
            'period': '4_weeks',
            'repeat_days': ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
            'is_published': True,
        }
        res = _auth(admin_user).post('/api/staff/roster/assign-patient-duties-bulk/', payload, format='json')
        assert res.status_code == 200, res.data
        body = res.json()
        assert body['period'] == '4_weeks'
        assert body['end_date'] == '2027-01-10'
        assert len(body['results']) == 1
        assert body['results'][0]['status'] == 'created'

        count = RosterAssignment.objects.filter(
            staff=nurse,
            date__gte=datetime.date(2026, 12, 14),
            date__lte=datetime.date(2027, 1, 10),
        ).count()
        assert count == 28


@pytest.mark.django_db
class TestLegacyInitialStagePlacement:
    def test_set_initial_stage_single_from_null_writes_audit_and_stage_event_only(self):
        sa, _, _ = _make_user('sa_leg1', UserRole.SUPER_ADMIN, is_superuser=True)
        _, legacy_nurse, _ = _make_user('leg_nrs1', UserRole.NURSE, is_staff_member=True, lifecycle_stage=None)

        # Attach an existing requirement + document to prove placement never touches them
        rt = StaffRequirementType.objects.filter(is_active=True).first()
        req = StaffRequirement.objects.create(staff=legacy_nurse, requirement_type=rt, status='submitted')
        doc = StaffDocument.objects.create(
            requirement=req,
            file=SimpleUploadedFile('cnic.pdf', b'%PDF-1.4\n%test\n', content_type='application/pdf'),
            original_filename='cnic.pdf',
            mime_type='application/pdf',
            file_size=16,
            sha256_hex='a' * 64,
            uploaded_by=sa,
        )

        res = _auth(sa).post(
            f'/api/staff/members/{legacy_nurse.id}/set-initial-stage/',
            {'stage': 'active', 'reason': 'Existing senior nurse hired in 2023'},
            format='json',
        )
        assert res.status_code == 200, res.data
        data = res.json()
        assert data['success'] is True
        assert data['staff']['lifecycle_stage'] == 'active'

        legacy_nurse.refresh_from_db()
        assert legacy_nurse.lifecycle_stage == 'active'

        # Stage event recorded with is_legacy_placement=True
        events = StaffStageEvent.objects.filter(staff=legacy_nurse)
        assert events.count() == 1
        ev = events.first()
        assert ev.from_stage is None
        assert ev.to_stage == 'active'
        assert ev.is_legacy_placement is True
        assert 'Existing senior nurse hired in 2023' in ev.note

        # AuditLog recorded
        assert AuditLog.objects.filter(
            action='Legacy Staff Stage Placement',
            target_user=legacy_nurse.user.username,
        ).exists()

        # Requirements & documents completely untouched
        req.refresh_from_db()
        assert req.status == 'submitted'
        assert StaffDocument.objects.filter(pk=doc.id).exists()
        assert StaffRequirement.objects.filter(staff=legacy_nurse).count() == 1

        # Repeated call on already-staged staff returns 409 and changes nothing
        res_repeat = _auth(sa).post(
            f'/api/staff/members/{legacy_nurse.id}/set-initial-stage/',
            {'stage': 'trainee', 'reason': 'Accidental repeat call'},
            format='json',
        )
        assert res_repeat.status_code == 409
        assert res_repeat.json()['code'] == 'already_staged'
        legacy_nurse.refresh_from_db()
        assert legacy_nurse.lifecycle_stage == 'active'
        assert StaffStageEvent.objects.filter(staff=legacy_nurse).count() == 1

    def test_set_initial_stage_role_limits_and_validation(self):
        admin_user, _, _ = _make_user('adm_leg2', UserRole.ADMIN)
        bm_user, _, _ = _make_user('bm_leg2', UserRole.BRANCH_MANAGER, is_staff_member=True, staff_role=StaffRole.BRANCH_MANAGER)
        cm_user, _, _ = _make_user('cm_leg2', UserRole.CARE_MANAGER, is_staff_member=True, staff_role=StaffRole.CARE_MANAGER)
        nrs_actor, _, _ = _make_user('nrs_actor2', UserRole.NURSE, is_staff_member=True)

        _, target_a, _ = _make_user('leg_t_a', UserRole.NURSE, is_staff_member=True, lifecycle_stage=None)
        _, target_b, _ = _make_user('leg_t_b', UserRole.NURSE, is_staff_member=True, lifecycle_stage='trainee')

        # Non-admin roles get 403 on single and bulk
        for forbidden_user in (bm_user, cm_user, nrs_actor):
            r1 = _auth(forbidden_user).post(
                f'/api/staff/members/{target_a.id}/set-initial-stage/',
                {'stage': 'probation', 'reason': 'Attempt by non-admin'},
                format='json',
            )
            assert r1.status_code == 403
            r2 = _auth(forbidden_user).post(
                '/api/staff/members/set-initial-stage-bulk/',
                {'staff_ids': [target_a.id], 'stage': 'probation', 'reason': 'Attempt by non-admin'},
                format='json',
            )
            assert r2.status_code == 403

        # Reason required (min 5 chars)
        r_short = _auth(admin_user).post(
            f'/api/staff/members/{target_a.id}/set-initial-stage/',
            {'stage': 'probation', 'reason': 'abc'},
            format='json',
        )
        assert r_short.status_code == 400
        assert r_short.json()['code'] == 'reason_required'

        # Invalid stage rejected
        r_stage = _auth(admin_user).post(
            f'/api/staff/members/{target_a.id}/set-initial-stage/',
            {'stage': 'legendary', 'reason': 'Valid reason here'},
            format='json',
        )
        assert r_stage.status_code == 400
        assert r_stage.json()['code'] == 'invalid_stage'

        # Already-staged target gets 409
        r_409 = _auth(admin_user).post(
            f'/api/staff/members/{target_b.id}/set-initial-stage/',
            {'stage': 'active', 'reason': 'Should not bypass lifecycle'},
            format='json',
        )
        assert r_409.status_code == 409

        # Admin succeeds on null-stage target
        r_ok = _auth(admin_user).post(
            f'/api/staff/members/{target_a.id}/set-initial-stage/',
            {'stage': 'probation', 'reason': 'Existing staff classification'},
            format='json',
        )
        assert r_ok.status_code == 200
        target_a.refresh_from_db()
        assert target_a.lifecycle_stage == 'probation'

    def test_set_initial_stage_bulk_atomic_and_all_or_409(self):
        admin_user, _, _ = _make_user('adm_leg_blk', UserRole.ADMIN)
        _, s1, _ = _make_user('leg_b1', UserRole.NURSE, is_staff_member=True, lifecycle_stage=None)
        _, s2, _ = _make_user('leg_b2', UserRole.DOCTOR, is_staff_member=True, staff_role=StaffRole.DOCTOR, lifecycle_stage=None)
        _, s_staged, _ = _make_user('leg_bstg', UserRole.NURSE, is_staff_member=True, lifecycle_stage='probation')

        # Mixed null + already staged -> 409 and s1 remains None (atomic)
        res_conflict = _auth(admin_user).post(
            '/api/staff/members/set-initial-stage-bulk/',
            {'staff_ids': [s1.id, s_staged.id], 'stage': 'active', 'reason': 'Existing staff classification'},
            format='json',
        )
        assert res_conflict.status_code == 409
        s1.refresh_from_db()
        assert s1.lifecycle_stage is None
        assert StaffStageEvent.objects.filter(staff=s1).count() == 0

        # Both null -> 200, updates both, writes 2 stage events and 2 audit logs
        res_ok = _auth(admin_user).post(
            '/api/staff/members/set-initial-stage-bulk/',
            {'staff_ids': [s1.id, s2.id, s1.id], 'stage': 'trainee', 'reason': 'Existing staff classification'},
            format='json',
        )
        assert res_ok.status_code == 200, res_ok.data
        body = res_ok.json()
        assert body['updated_count'] == 2
        s1.refresh_from_db()
        s2.refresh_from_db()
        assert s1.lifecycle_stage == 'trainee'
        assert s2.lifecycle_stage == 'trainee'
        assert StaffStageEvent.objects.filter(staff__in=[s1, s2], is_legacy_placement=True).count() == 2
        assert AuditLog.objects.filter(action='Legacy Staff Stage Placement').count() >= 2
