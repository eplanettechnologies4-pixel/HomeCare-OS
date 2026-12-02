import datetime
from io import StringIO
from zoneinfo import ZoneInfo

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from accounts.models import AuditLog
from bookings.models import Booking, BookingStatus, CareType, ServiceType, ShortTermServiceNote
from patients.models import (
    NurseNote,
    Patient,
    Prescription,
    VitalSign,
)
from staff.models import (
    RosterAssignment,
    RosterWeek,
    StaffMember,
    StaffRole,
)

User = get_user_model()


@override_settings(PATIENT_FILE_PIN_REQUIRED=False)
class ShortTermServiceNotesAndIsolationTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.now = timezone.now()
        self.today = self.now.astimezone(ZoneInfo('Asia/Karachi')).date()

        self.super_admin = User.objects.create_user(
            username='st_super', password=None, is_superuser=True, first_name='Super', last_name='Admin'
        )
        self.admin = User.objects.create_user(
            username='st_admin', password=None, first_name='Ops', last_name='Admin'
        )
        StaffMember.objects.create(
            user=self.admin, first_name='Ops', last_name='Admin',
            role=StaffRole.ADMIN, employee_id='ST-ADM-1',
            hire_date=datetime.date(2022, 1, 1), lifecycle_stage='active',
        )

        self.care_mgr = User.objects.create_user(username='st_cm', password=None, first_name='Care', last_name='Mgr')
        self.care_mgr_staff = StaffMember.objects.create(
            user=self.care_mgr, first_name='Care', last_name='Mgr',
            role=StaffRole.CARE_MANAGER, employee_id='ST-CM-1',
            hire_date=datetime.date(2022, 1, 1), lifecycle_stage='active',
        )

        self.doctor_user = User.objects.create_user(username='st_doc', password=None, first_name='Dr', last_name='Raza')
        self.doctor_staff = StaffMember.objects.create(
            user=self.doctor_user, first_name='Dr', last_name='Raza',
            role=StaffRole.DOCTOR, employee_id='ST-DOC-1',
            hire_date=datetime.date(2022, 1, 1), lifecycle_stage='active',
        )

        self.physio_user = User.objects.create_user(username='st_physio', password=None, first_name='Physio', last_name='Ali')
        self.physio_staff = StaffMember.objects.create(
            user=self.physio_user, first_name='Physio', last_name='Ali',
            role='physio', employee_id='ST-PT-1',
            hire_date=datetime.date(2022, 1, 1), lifecycle_stage='active',
        )

        self.nurse1_user = User.objects.create_user(username='st_nurse1', password=None, first_name='Ayesha', last_name='Nurse')
        self.nurse1_staff = StaffMember.objects.create(
            user=self.nurse1_user, first_name='Ayesha', last_name='Nurse',
            role=StaffRole.NURSE, employee_id='ST-N1',
            hire_date=datetime.date(2022, 1, 1), lifecycle_stage='active',
        )

        self.nurse2_user = User.objects.create_user(username='st_nurse2', password=None, first_name='Other', last_name='Nurse')
        self.nurse2_staff = StaffMember.objects.create(
            user=self.nurse2_user, first_name='Other', last_name='Nurse',
            role=StaffRole.NURSE, employee_id='ST-N2',
            hire_date=datetime.date(2022, 1, 1), lifecycle_stage='active',
        )

        self.family_user = User.objects.create_user(username='st_family', password=None, first_name='Family', last_name='User')

        self.lt_patient = Patient.objects.create(
            mr_number='MR-LT-9001',
            first_name='Tariq',
            last_name='Mehmood',
            date_of_birth=datetime.date(1958, 1, 1),
            gender='M',
            phone='03001112233',
            address='House 10, F-7/2 Islamabad',
            primary_diagnosis='Stroke Rehab',
            care_type=Patient.CareType.LONG_TERM,
            is_active=True,
            assigned_care_manager=self.care_mgr_staff,
        )
        self.st_patient = Patient.objects.create(
            mr_number='MR-ST-9002',
            first_name='Sana',
            last_name='Khan',
            date_of_birth=datetime.date(1992, 5, 10),
            gender='F',
            phone='03009998877',
            address='House 22, G-10/4 Islamabad',
            primary_diagnosis='Acute dehydration',
            care_type=Patient.CareType.SHORT_TERM,
            is_active=True,
            assigned_care_manager=self.care_mgr_staff,
            portal_user=self.family_user,
        )

        # Bookings scope clinicians to lt_patient + st_patient where needed so 403 proves short_term_no_file

        self.lt_booking = Booking.objects.create(
            reference_code='BK-LT-9001',
            patient=self.lt_patient,
            service_type=ServiceType.LONG_TERM,
            care_type=CareType.LONG_TERM,
            requested_item='24h Care',
            status=BookingStatus.ASSIGNED,
            scheduled_time=self.now,
            assigned_staff=self.nurse1_staff,
            supervisor=self.doctor_staff,
            address=self.lt_patient.address,
            amount=50000,
        )
        self.st_booking = Booking.objects.create(
            reference_code='BK-ST-9002',
            patient=self.st_patient,
            service_type=ServiceType.SHORT_SERVICE,
            care_type=CareType.SHORT_TERM,
            requested_item='IV Cannulation',
            status=BookingStatus.ASSIGNED,
            scheduled_time=self.now,
            assigned_staff=self.nurse1_staff,
            supervisor=self.doctor_staff,
            address=self.st_patient.address,
            amount=3500,
        )
        Booking.objects.create(
            reference_code='BK-ST-DOC-9002',
            patient=self.st_patient,
            service_type=ServiceType.DOCTORS,
            care_type=CareType.SHORT_TERM,
            requested_item='Doctor Consult',
            status=BookingStatus.ASSIGNED,
            scheduled_time=self.now,
            assigned_staff=self.doctor_staff,
            address=self.st_patient.address,
            amount=3500,
        )
        Booking.objects.create(
            reference_code='BK-ST-PT-9002',
            patient=self.st_patient,
            service_type=ServiceType.PHYSIOTHERAPY,
            care_type=CareType.SHORT_TERM,
            requested_item='Physio Session',
            status=BookingStatus.ASSIGNED,
            scheduled_time=self.now,
            assigned_staff=self.physio_staff,
            address=self.st_patient.address,
            amount=3500,
        )

        # Pre-existing legacy clinical rows on st_patient (must remain readable)
        self.legacy_vital = VitalSign.objects.create(
            patient=self.st_patient,
            recorded_by=self.nurse1_staff,
            recorded_at=self.now,
            blood_pressure_systolic=120,
            blood_pressure_diastolic=80,
            heart_rate=74,
        )
        self.legacy_note = NurseNote.objects.create(
            patient=self.st_patient,
            recorded_by=self.nurse1_staff,
            shift='morning',
            note='Legacy intake note',
        )
        self.legacy_rx = Prescription.objects.create(
            patient=self.st_patient,
            prescribed_by='Dr. Raza',
            date=self.today,
            medication='Normal Saline 0.9%',
            dosage='500ml',
            route='IV',
            frequency='STAT',
        )

    def test_short_term_patient_file_writes_blocked_reads_allowed(self):
        # 1. Authorized clinical/admin writes to SHORT_TERM Patient File must fail with 403 short_term_no_file
        blocked_requests = [
            (self.nurse1_user, 'post', f'/api/patients/{self.st_patient.id}/vitals/', {'blood_pressure_systolic': 125, 'blood_pressure_diastolic': 82, 'recorded_at': self.now.isoformat()}),
            (self.nurse1_user, 'post', f'/api/patients/{self.st_patient.id}/nurse-notes/', {'shift': 'morning', 'note': 'Blocked note'}),
            (self.nurse1_user, 'post', f'/api/patients/{self.st_patient.id}/daily_report/', {'summary': 'Blocked daily report'}),
            (self.nurse1_user, 'post', f'/api/patients/{self.st_patient.id}/mar/administer/', {'prescription_id': self.legacy_rx.id, 'dose_given': '500ml', 'status': 'given'}),
            (self.nurse1_user, 'post', '/api/staff-portal/handovers/', {'patient': self.st_patient.id, 'shift_label': 'Day', 'note_text': 'Blocked handover'}),
            (self.doctor_user, 'post', f'/api/patients/{self.st_patient.id}/prescriptions/', {'medication': 'Amoxicillin', 'dosage': '500mg', 'frequency': 'BD', 'prescribed_by': 'Dr. Raza', 'date': self.today.isoformat()}),
            (self.doctor_user, 'post', f'/api/patients/{self.st_patient.id}/doctor-notes/', {'title': 'MD Note', 'clinical_notes': 'Blocked'}),
            (self.physio_user, 'post', f'/api/patients/{self.st_patient.id}/therapy-notes/', {'discipline': 'physiotherapy', 'title': 'PT Note', 'clinical_notes': 'Blocked'}),
            (self.doctor_user, 'post', f'/api/patients/{self.st_patient.id}/consents/', {'consent_type': 'general', 'title': 'Consent'}),
            (self.doctor_user, 'post', f'/api/patients/{self.st_patient.id}/labs/', {'test_name': 'CBC', 'result_value': '12.5'}),
            (self.doctor_user, 'post', f'/api/patients/{self.st_patient.id}/history-care-plan/', {'care_plan': 'Blocked plan'}),
            (self.doctor_user, 'post', f'/api/patients/{self.st_patient.id}/active-complaint/', {'text': 'Blocked complaint'}),
            (self.doctor_user, 'post', f'/api/patients/{self.st_patient.id}/scheduled-items/', {'title': 'Followup', 'kind': 'procedure', 'due_at': self.now.isoformat()}),
            (self.admin, 'post', '/api/documents/', {
                'title': 'Blocked Doc',
                'owner_type': 'patient',
                'patient': self.st_patient.id,
                'category': 'medical_record',
                'file': SimpleUploadedFile('test.pdf', b'%PDF-1.4\ntest', content_type='application/pdf'),
            }),
        ]

        for actor, method, url, payload in blocked_requests:
            self.client.force_authenticate(user=actor)
            fmt = 'multipart' if url == '/api/documents/' else 'json'
            res = getattr(self.client, method)(url, payload, format=fmt)
            self.assertEqual(
                res.status_code, status.HTTP_403_FORBIDDEN,
                msg=f"Expected 403 for {url}, got {res.status_code}: {res.data}",
            )
            self.assertEqual(
                res.data.get('code'), 'short_term_no_file',
                msg=f"Expected code='short_term_no_file' for {url}, got {res.data}",
            )

        # Photo upload blocked separately
        self.client.force_authenticate(user=self.admin)
        img = SimpleUploadedFile('photo.png', b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR', content_type='image/png')
        photo_res = self.client.post(f'/api/patients/{self.st_patient.id}/photo/', {'photo': img}, format='multipart')
        self.assertEqual(photo_res.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(photo_res.data.get('code'), 'short_term_no_file')

        # 2. Pre-existing clinical records on SHORT_TERM patient remain readable
        hub_res = self.client.get(f'/api/patients/{self.st_patient.id}/patient-file/')
        self.assertEqual(hub_res.status_code, status.HTTP_200_OK)
        self.assertEqual(hub_res.data['patient']['care_type'], Patient.CareType.SHORT_TERM)

        vitals_get = self.client.get(f'/api/patients/{self.st_patient.id}/vitals/')
        self.assertEqual(vitals_get.status_code, status.HTTP_200_OK)
        self.assertGreaterEqual(len(vitals_get.data), 1)

        # 3. LONG_TERM patient writes remain unaffected
        self.client.force_authenticate(user=self.nurse1_user)
        lt_vital = self.client.post(
            f'/api/patients/{self.lt_patient.id}/vitals/',
            {'blood_pressure_systolic': 118, 'blood_pressure_diastolic': 78, 'heart_rate': 70, 'recorded_at': self.now.isoformat()},
            format='json',
        )
        self.assertEqual(lt_vital.status_code, status.HTTP_201_CREATED, msg=lt_vital.data)

        # 4. Feature flag SHORT_TERM_PATIENT_FILE_BLOCKED=False restores writes
        with override_settings(SHORT_TERM_PATIENT_FILE_BLOCKED=False):
            rollback_res = self.client.post(
                f'/api/patients/{self.st_patient.id}/vitals/',
                {'blood_pressure_systolic': 115, 'blood_pressure_diastolic': 75, 'heart_rate': 72, 'recorded_at': self.now.isoformat()},
                format='json',
            )
            self.assertEqual(rollback_res.status_code, status.HTTP_201_CREATED, msg=rollback_res.data)

    def test_short_term_service_notes_permissions_append_only_and_audit(self):
        url = f'/api/bookings/{self.st_booking.id}/service-notes/'

        # Other nurse cannot read or post
        self.client.force_authenticate(user=self.nurse2_user)
        self.assertEqual(self.client.get(url).status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.post(url, {'service_given': 'Cannula'}, format='json').status_code, status.HTTP_403_FORBIDDEN)

        # Family user cannot post
        self.client.force_authenticate(user=self.family_user)
        self.assertEqual(self.client.post(url, {'service_given': 'Cannula'}, format='json').status_code, status.HTTP_403_FORBIDDEN)

        # Future performed_at is rejected
        self.client.force_authenticate(user=self.nurse1_user)
        future_res = self.client.post(
            url,
            {
                'service_given': 'IV Cannulation',
                'performed_at': (self.now + datetime.timedelta(hours=2)).isoformat(),
            },
            format='json',
        )
        self.assertEqual(future_res.status_code, status.HTTP_400_BAD_REQUEST)

        # Assigned nurse creates note + AuditLog entry
        ok_res = self.client.post(
            url,
            {
                'service_given': 'IV Cannulation',
                'item_or_medicine': '22G Jelco',
                'dose': '1 unit',
                'site_or_remarks': 'Left forearm',
            },
            format='json',
        )
        self.assertEqual(ok_res.status_code, status.HTTP_201_CREATED)
        note_id = ok_res.data['id']
        self.assertTrue(AuditLog.objects.filter(action='Short-Term Service Note Created').exists())

        # Append-only: PUT, PATCH, DELETE return 405
        detail_url = f'/api/bookings/{self.st_booking.id}/service-notes/{note_id}/'
        self.assertEqual(self.client.put(detail_url, {'service_given': 'Edited'}, format='json').status_code, status.HTTP_405_METHOD_NOT_ALLOWED)
        self.assertEqual(self.client.patch(detail_url, {'service_given': 'Edited'}, format='json').status_code, status.HTTP_405_METHOD_NOT_ALLOWED)
        self.assertEqual(self.client.delete(detail_url).status_code, status.HTTP_405_METHOD_NOT_ALLOWED)

        # Admin can also post a correction referencing the original note
        self.client.force_authenticate(user=self.admin)
        corr_res = self.client.post(
            url,
            {
                'service_given': 'IV Cannulation',
                'item_or_medicine': '20G Jelco',
                'site_or_remarks': 'Correction: gauge 20G used',
                'corrects': note_id,
            },
            format='json',
        )
        self.assertEqual(corr_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(corr_res.data['corrects'], note_id)

    def test_short_term_visit_requires_service_note_and_admin_override(self):
        # Assigned nurse starts short-term visit without a RosterAssignment
        self.client.force_authenticate(user=self.nurse1_user)
        start_res = self.client.post(
            '/api/staff-portal/visit/start/',
            {'patient_id': self.st_patient.id, 'booking_id': self.st_booking.id, 'lat': 33.6844, 'lng': 73.0479},
            format='json',
        )
        self.assertEqual(start_res.status_code, status.HTTP_201_CREATED, msg=start_res.data)
        visit_id = start_res.data['visit']['id']

        # Ending without service note returns 400 service_note_required
        fail_end = self.client.post(
            '/api/staff-portal/visit/end/',
            {'visit_id': visit_id, 'lat': 33.6844, 'lng': 73.0479},
            format='json',
        )
        self.assertEqual(fail_end.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(fail_end.data.get('code'), 'service_note_required')

        # Adding a service note unlocks visit end
        self.client.post(
            f'/api/bookings/{self.st_booking.id}/service-notes/',
            {'service_given': 'IV Infusion completed'},
            format='json',
        )
        ok_end = self.client.post(
            '/api/staff-portal/visit/end/',
            {'visit_id': visit_id, 'lat': 33.6844, 'lng': 73.0479},
            format='json',
        )
        self.assertEqual(ok_end.status_code, status.HTTP_200_OK, msg=ok_end.data)
        self.st_booking.refresh_from_db()
        self.assertEqual(self.st_booking.status, BookingStatus.COMPLETED)

        # Admin completion override path for a second booking with no service note
        st_booking_2 = Booking.objects.create(
            reference_code='BK-ST-9003',
            patient=self.st_patient,
            service_type=ServiceType.SHORT_SERVICE,
            care_type=CareType.SHORT_TERM,
            requested_item='Wound Dressing',
            status=BookingStatus.ASSIGNED,
            scheduled_time=self.now,
            assigned_staff=self.nurse1_staff,
            amount=2500,
        )
        start_2 = self.client.post(
            '/api/staff-portal/visit/start/',
            {'patient_id': self.st_patient.id, 'booking_id': st_booking_2.id, 'lat': 33.6844, 'lng': 73.0479},
            format='json',
        )
        self.assertEqual(start_2.status_code, status.HTTP_201_CREATED)

        # Nurse cannot call admin override
        override_url = f'/api/bookings/{st_booking_2.id}/admin-complete-override/'
        self.assertEqual(self.client.post(override_url, {'reason': 'Nurse try'}, format='json').status_code, status.HTTP_403_FORBIDDEN)

        # Admin can override with reason -> marks booking completed & writes AuditLog
        self.client.force_authenticate(user=self.admin)
        override_ok = self.client.post(override_url, {'reason': 'Patient refused dressing after arrival'}, format='json')
        self.assertEqual(override_ok.status_code, status.HTTP_200_OK, msg=override_ok.data)
        st_booking_2.refresh_from_db()
        self.assertEqual(st_booking_2.status, BookingStatus.COMPLETED)
        self.assertTrue(AuditLog.objects.filter(action='Short-Term Visit Completed by Admin Override').exists())

    def test_convert_to_long_term_permissions_preservation_and_earlier_services(self):
        # Record a service note while patient is still SHORT_TERM
        ShortTermServiceNote.objects.create(
            booking=self.st_booking,
            service_given='IM Injection',
            item_or_medicine='Voltaren 75mg',
            dose='1 amp',
            site_or_remarks='Right gluteal',
            performed_by=self.nurse1_user,
        )

        convert_url = f'/api/patients/{self.st_patient.id}/convert-to-long-term/'

        # Non-admin roles get 403
        for user in (self.nurse1_user, self.care_mgr, self.doctor_user):
            self.client.force_authenticate(user=user)
            res = self.client.post(convert_url, {}, format='json')
            self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

        # Admin converts SHORT_TERM -> LONG_TERM
        self.client.force_authenticate(user=self.admin)
        ok = self.client.post(convert_url, {}, format='json')
        self.assertEqual(ok.status_code, status.HTTP_200_OK, msg=ok.data)
        self.st_patient.refresh_from_db()
        self.assertEqual(self.st_patient.care_type, Patient.CareType.LONG_TERM)
        self.assertTrue(AuditLog.objects.filter(action='Admit Short-Term as Long-Term').exists())

        # Double conversion fails cleanly with 400
        self.assertEqual(self.client.post(convert_url, {}, format='json').status_code, status.HTTP_400_BAD_REQUEST)

        # Patient File hub returns preserved earlier_services and now permits clinical writes by assigned nurse
        hub_res = self.client.get(f'/api/patients/{self.st_patient.id}/patient-file/')
        self.assertEqual(hub_res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(hub_res.data.get('earlier_services', [])), 1)
        self.assertEqual(hub_res.data['earlier_services'][0]['service_given'], 'IM Injection')

        self.client.force_authenticate(user=self.nurse1_user)
        vital_after = self.client.post(
            f'/api/patients/{self.st_patient.id}/vitals/',
            {'blood_pressure_systolic': 122, 'blood_pressure_diastolic': 78, 'heart_rate': 72, 'recorded_at': self.now.isoformat()},
            format='json',
        )
        self.assertEqual(vital_after.status_code, status.HTTP_201_CREATED, msg=vital_after.data)

    def test_staff_portal_isolation_and_overview_periods(self):
        # Need active roster on lt_patient so lt_patient appears cleanly if nurse roster exists
        week_start = self.today - datetime.timedelta(days=self.today.weekday())
        week = RosterWeek.objects.create(week_start_date=week_start, status=RosterWeek.Status.PUBLISHED)
        ra = RosterAssignment.objects.create(
            roster_week=week,
            staff=self.nurse1_staff,
            date=self.today,
            shift_name='Morning',
            start_time=datetime.time(8, 0),
            end_time=datetime.time(16, 0),
            is_off=False,
            is_published=True,
        )
        ra.patients.add(self.lt_patient)

        self.client.force_authenticate(user=self.nurse1_user)
        # /staff-portal/patients/?care_type=LONG_TERM excludes SHORT_TERM patients
        sp_lt = self.client.get('/api/staff-portal/patients/?care_type=LONG_TERM')
        self.assertEqual(sp_lt.status_code, status.HTTP_200_OK)
        ids = [row['id'] for row in (sp_lt.data if isinstance(sp_lt.data, list) else sp_lt.data.get('results', []))]
        self.assertIn(self.lt_patient.id, ids)
        self.assertNotIn(self.st_patient.id, ids)

        # /staff-portal/home/ puts st_booking into short_term_services and keeps st_patient out of nurse_patients
        home_res = self.client.get('/api/staff-portal/home/')
        self.assertEqual(home_res.status_code, status.HTTP_200_OK)
        st_booking_ids = [s['booking_id'] for s in home_res.data.get('short_term_services', [])]
        nurse_patient_ids = [p['id'] for p in home_res.data.get('nurse_patients', [])]
        self.assertIn(self.st_booking.id, st_booking_ids)
        self.assertNotIn(self.st_patient.id, nurse_patient_ids)

        # Admin overview exposes short_term_7_days and short_term_30_days
        self.client.force_authenticate(user=self.super_admin)
        ov_res = self.client.get('/api/dashboard/admin-overview/')
        self.assertEqual(ov_res.status_code, status.HTTP_200_OK)
        st_box = ov_res.data['boxes']['short_term_and_visits']
        self.assertIn('short_term_7_days', st_box)
        self.assertIn('short_term_30_days', st_box)
        self.assertGreaterEqual(st_box['short_term_7_days'], 1)
        self.assertGreaterEqual(st_box['short_term_30_days'], 1)

    def test_report_care_type_classification_command(self):
        out = StringIO()
        call_command('report_care_type_classification', stdout=out)
        text = out.getvalue()
        self.assertIn('Care Type Classification Report (READ-ONLY)', text)
        self.assertIn('SHORT_TERM patients with existing clinical rows: 1', text)
        self.assertIn('S*** K***', text)
        self.assertIn('VitalSign', text)
