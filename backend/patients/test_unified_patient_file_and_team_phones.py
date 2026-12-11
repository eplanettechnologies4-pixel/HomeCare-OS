import datetime
import secrets
import pytest
from django.contrib.auth.models import User
from rest_framework.test import APIClient

from accounts.models import UserProfile, UserRole
from bookings.models import CareType
from patients.models import Patient
from staff.models import StaffMember, StaffRole


def _make_user(username, role, *, is_superuser=False, is_staff_member=False, staff_role=None, phone='+92-300-0000000'):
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
            employee_id=f'EMP-{username[:12].upper()}',
            first_name=username.title(),
            last_name='Staff',
            role=staff_role or StaffRole.NURSE,
            phone=phone,
            email=user.email,
            hire_date=datetime.date(2024, 1, 1),
            is_active=True,
            lifecycle_stage='active',
        )
    return user, staff_obj


def _auth(user):
    c = APIClient()
    c.force_authenticate(user=user)
    return c


@pytest.mark.django_db
class TestPatientServicesAndTeamPhones:
    def test_team_phone_fields_and_services_needed_values_and_none_safe(self):
        admin_user, _ = _make_user('adm_ph1', UserRole.ADMIN)
        _, cm = _make_user('cm_ph1', UserRole.CARE_MANAGER, is_staff_member=True, staff_role=StaffRole.CARE_MANAGER, phone='+92-300-1110001')
        _, sup = _make_user('sup_ph1', 'doctor', is_staff_member=True, staff_role=StaffRole.DOCTOR, phone='+92-300-2220002')
        _, drv = _make_user('drv_ph1', UserRole.NURSE, is_staff_member=True, staff_role=StaffRole.DELIVERY_RIDER, phone='+92-300-3330003')

        pt_full = Patient.objects.create(
            mr_number='MR-PH-001',
            first_name='Bilal',
            last_name='Aziz',
            gender='M',
            phone='+92-300-4440004',
            address='House 1, F-6, Islamabad',
            primary_diagnosis='Stroke Care',
            care_type=CareType.LONG_TERM,
            services_needed='24h Skilled Nursing, Physiotherapy',
            assigned_care_manager=cm,
            default_supervisor=sup,
            default_driver=drv,
            default_transport_mode='company_daily',
            is_active=True,
        )
        pt_none = Patient.objects.create(
            mr_number='MR-PH-002',
            first_name='Asma',
            last_name='Noor',
            gender='F',
            phone='+92-300-5550005',
            address='House 2, F-10, Islamabad',
            care_type=CareType.LONG_TERM,
            services_needed=None,
            assigned_care_manager=None,
            default_supervisor=None,
            default_driver=None,
            default_transport_mode='none',
            is_active=True,
        )

        client = _auth(admin_user)

        # Detail endpoint checks
        r_full = client.get(f'/api/patients/{pt_full.id}/')
        assert r_full.status_code == 200
        d_full = r_full.json()
        assert d_full['services_needed'] == '24h Skilled Nursing, Physiotherapy'
        assert d_full['care_manager_phone'] == '+92-300-1110001'
        assert d_full['supervisor_phone'] == '+92-300-2220002'
        assert d_full['driver_phone'] == '+92-300-3330003'

        r_none = client.get(f'/api/patients/{pt_none.id}/')
        assert r_none.status_code == 200
        d_none = r_none.json()
        assert d_none['services_needed'] is None
        assert d_none['care_manager_phone'] is None
        assert d_none['supervisor_phone'] is None
        assert d_none['driver_phone'] is None

        # List endpoint checks
        r_list = client.get('/api/patients/?care_type=LONG_TERM')
        assert r_list.status_code == 200
        rows = r_list.json().get('results', r_list.json())
        by_id = {row['id']: row for row in rows}
        assert by_id[pt_full.id]['driver_phone'] == '+92-300-3330003'
        assert by_id[pt_full.id]['supervisor_phone'] == '+92-300-2220002'
        assert by_id[pt_full.id]['care_manager_phone'] == '+92-300-1110001'
        assert by_id[pt_none.id]['driver_phone'] is None

        # PatientDutySummaryView includes the same PatientListSerializer fields
        r_sum = client.get(f'/api/staff/roster/patient-summary/{pt_full.id}/')
        assert r_sum.status_code == 200
        sum_pt = r_sum.json()['patient']
        assert sum_pt['services_needed'] == '24h Skilled Nursing, Physiotherapy'
        assert sum_pt['driver_phone'] == '+92-300-3330003'
        assert sum_pt['supervisor_phone'] == '+92-300-2220002'
        assert sum_pt['care_manager_phone'] == '+92-300-1110001'

    def test_short_term_no_file_rule_intact_and_short_term_assign_endpoint_works(self):
        admin_user, _ = _make_user('adm_st1', UserRole.ADMIN)
        nurse_user, nurse = _make_user('nrs_st1', UserRole.NURSE, is_staff_member=True, staff_role=StaffRole.NURSE)

        st_pt = Patient.objects.create(
            mr_number='MR-ST-001',
            first_name='Short',
            last_name='Term',
            gender='M',
            phone='+92-300-6660006',
            address='Street 9, G-9',
            care_type=CareType.SHORT_TERM,
            is_active=True,
        )

        # Short-term patient cannot have clinical file records written (403 short_term_no_file)
        res_write = _auth(admin_user).post(
            f'/api/patients/{st_pt.id}/history-care-plan/',
            {'section': 'brief_history', 'text': 'Should fail for short term'},
            format='json',
        )
        assert res_write.status_code == 403
        assert res_write.json()['code'] == 'short_term_no_file'

        # Assign staff via existing assign-patient-duty with care_type SHORT_TERM succeeds
        res_assign = _auth(admin_user).post(
            '/api/staff/roster/assign-patient-duty/',
            {
                'patient_id': st_pt.id,
                'care_type': 'SHORT_TERM',
                'staff_id': nurse.id,
                'date': '2026-12-20',
                'start_time': '10:00',
                'end_time': '12:00',
                'service_type': 'short_service',
                'requested_item': 'IV Cannulation',
                'amount': 2500,
                'transport_mode': 'none',
            },
            format='json',
        )
        assert res_assign.status_code == 201, res_assign.data
        assert res_assign.json()['care_type'] == 'SHORT_TERM'
