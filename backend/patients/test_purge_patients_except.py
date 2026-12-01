import datetime
import json
import os
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.core.management.base import CommandError
from django.utils import timezone

from accounts.models import UserProfile, UserRole
from billing.models import BillingPayment, Invoice as BillingInvoice
from bookings.models import Booking, BookingStatus
from documents.models import Document
from patients.models import (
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
    StaffMember,
    StaffRole,
)
from staff_portal.models import NurseVisit

User = get_user_model()

VALID_PDF = b'%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n'


@pytest.mark.django_db
def test_purge_patients_except_dry_run_guards_confirm_and_audit(tmp_path, settings, capsys):
    settings.MEDIA_ROOT = str(tmp_path / 'media')
    settings.PRIVATE_MEDIA_ROOT = str(tmp_path / 'private_media')
    settings.PURGE_AUDIT_LOG_DIR = str(tmp_path / 'logs')

    now = timezone.now()
    today = now.date()

    # 1. Staff member (must NEVER be deleted or deactivated)
    staff_u = User.objects.create_user(username='purge_rn', password='Pass123!')
    nurse = StaffMember.objects.create(
        user=staff_u,
        first_name='Sana',
        last_name='Nurse',
        role=StaffRole.NURSE,
        employee_id='RN-PURGE-1',
        hire_date=datetime.date(2023, 1, 1),
        lifecycle_stage='active',
    )

    # 2. Family user linked ONLY to deleted patient 2
    fam_del_u = User.objects.create_user(username='purge_fam_del', password='Pass123!')
    UserProfile.objects.create(user=fam_del_u, role=UserRole.PATIENT_FAMILY)

    # Family user linked to kept patient 1 (must stay active!)
    fam_keep_u = User.objects.create_user(username='purge_fam_keep', password='Pass123!')
    UserProfile.objects.create(user=fam_keep_u, role=UserRole.PATIENT_FAMILY)

    # 3. Three patients
    p_keep = Patient.objects.create(
        first_name='Kept', last_name='Alpha', mr_number='MR-PG-1',
        date_of_birth=datetime.date(1960, 1, 1), address='Addr Keep',
        primary_diagnosis='Stroke', portal_user=fam_keep_u,
    )
    p_del1 = Patient.objects.create(
        first_name='Dummy', last_name='Beta', mr_number='MR-PG-2',
        date_of_birth=datetime.date(1970, 2, 2), address='Addr Del 1',
        primary_diagnosis='Test Diag 1', portal_user=fam_del_u,
    )
    p_del2 = Patient.objects.create(
        first_name='Dummy', last_name='Gamma', mr_number='MR-PG-3',
        date_of_birth=datetime.date(1980, 3, 3), address='Addr Del 2',
        primary_diagnosis='Test Diag 2',
    )

    # Roster & bookings
    rw = RosterWeek.objects.create(
        week_start_date=today - datetime.timedelta(days=today.weekday()),
        status=RosterWeek.Status.PUBLISHED,
    )
    ra_keep = RosterAssignment.objects.create(
        roster_week=rw, staff=nurse, date=today,
        shift_name='Morning', start_time=datetime.time(8, 0), end_time=datetime.time(16, 0),
        is_published=True,
    )
    ra_keep.patients.add(p_keep)

    ra_empty = RosterAssignment.objects.create(
        roster_week=rw, staff=nurse, date=today + datetime.timedelta(days=1),
        shift_name='Morning', start_time=datetime.time(8, 0), end_time=datetime.time(16, 0),
        is_published=True,
    )
    ra_empty.patients.add(p_del1)

    bk_keep = Booking.objects.create(
        patient=p_keep, assigned_staff=nurse, roster_assignment=ra_keep,
        scheduled_time=now, status=BookingStatus.ASSIGNED, address='Addr Keep',
    )
    bk_del1 = Booking.objects.create(
        patient=p_del1, assigned_staff=nurse, roster_assignment=ra_empty,
        scheduled_time=now, status=BookingStatus.ASSIGNED, address='Addr Del 1',
    )
    bk_del2 = Booking.objects.create(
        patient=p_del2, assigned_staff=nurse,
        scheduled_time=now, status=BookingStatus.ASSIGNED, address='Addr Del 2',
    )

    # Related clinical records (including PROTECT & ClinicalManager models)
    for p, bk in ((p_keep, bk_keep), (p_del1, bk_del1), (p_del2, bk_del2)):
        VitalSign.objects.create(patient=p, recorded_by=nurse, recorded_at=now, heart_rate=76)
        NurseNote.objects.create(patient=p, recorded_by=nurse, recorded_at=now, note='Routine round')
        rx = Prescription.objects.create(
            patient=p, medication='Paracetamol', dosage='500mg', frequency='OD',
            date=today, verification_status='verified',
        )
        MARAdministration.objects.create(
            prescription=rx, day_number=today.weekday(), administered_by=nurse, administered_at=now,
        )
        NurseVisit.objects.create(
            booking=bk, nurse=nurse, patient=p, checkin_time=now, is_ended=True,
        )

    # Documents on disk for kept and deleted patients
    doc_keep = Document.objects.create(
        title='Keep Doc', category='Clinical', owner_type='patient', patient=p_keep,
        file=SimpleUploadedFile('keep_doc.pdf', VALID_PDF, content_type='application/pdf'),
    )
    doc_del1 = Document.objects.create(
        title='Del Doc 1', category='Clinical', owner_type='patient', patient=p_del1,
        file=SimpleUploadedFile('del_doc1.pdf', VALID_PDF, content_type='application/pdf'),
    )
    keep_file_path = os.path.abspath(doc_keep.file.path)
    del1_file_path = os.path.abspath(doc_del1.file.path)
    assert os.path.isfile(keep_file_path)
    assert os.path.isfile(del1_file_path)

    # Financial rows for p_del1
    inv_del = BillingInvoice.objects.create(
        patient=p_del1, booking=bk_del1, invoice_number='INV-DEL-001',
        issued_date=today, due_date=today + datetime.timedelta(days=7),
        subtotal=Decimal('5000.00'), total=Decimal('5000.00'),
    )
    BillingPayment.objects.create(
        invoice=inv_del, patient=p_del1, amount=Decimal('1000.00'), received_at=now,
    )

    # PIN unlock & access event for deleted patient
    dp_del = DutyPIN.objects.create(
        staff=nurse, booking=bk_del2, window_start=now,
        window_end=now + datetime.timedelta(hours=8), pin_hash='hash', pin_encrypted='enc',
    )
    PatientFileUnlock.objects.create(
        staff=nurse, patient=p_del2, duty_pin=dp_del,
        expires_at=now + datetime.timedelta(hours=8),
    )
    PatientFileAccessEvent.objects.create(
        event_type=PatientFileAccessEvent.EventType.UNLOCK_SUCCESS,
        staff=nurse, patient=p_del2, duty_pin=dp_del,
    )

    # ── A. Refusal checks ──
    with pytest.raises(CommandError):
        call_command('purge_patients_except', keep_patient_id=[999999])

    with pytest.raises(CommandError):
        call_command('purge_patients_except', keep_patient_id=[p_keep.id, p_del1.id])

    with pytest.raises(CommandError):
        call_command('purge_patients_except', keep_patient_id=[p_keep.id], confirm=True)

    # ── B. --list & --inspect-keep (read-only) ──
    call_command('purge_patients_except', list_patients=True)
    out_list = capsys.readouterr().out
    assert 'K*** A****' in out_list
    assert 'D**** B***' in out_list
    assert 'Dummy' not in out_list

    call_command('purge_patients_except', keep_patient_id=[p_keep.id], inspect_keep=True)
    out_inspect = capsys.readouterr().out
    assert '[FILLED] vitals: 1' in out_inspect
    assert '[EMPTY]  doctor_notes: 0' in out_inspect

    # ── C. Dry-run deletes NOTHING ──
    call_command('purge_patients_except', keep_patient_id=[p_keep.id])
    out_dry = capsys.readouterr().out
    assert 'DRY-RUN' in out_dry
    assert '[FINANCIAL] billing.Invoice: 1' in out_dry
    assert del1_file_path in out_dry
    assert Patient.objects.count() == 3
    assert os.path.isfile(del1_file_path)

    # ── D. Confirmed purge executes cleanly ──
    call_command(
        'purge_patients_except',
        keep_patient_id=[p_keep.id],
        confirm=True,
        has_backup=True,
    )
    out_conf = capsys.readouterr().out
    assert 'PURGE COMPLETE.' in out_conf

    # Only kept patient & its records remain
    assert list(Patient.objects.values_list('id', flat=True)) == [p_keep.id]
    assert VitalSign.objects.filter(patient=p_keep).count() == 1
    assert VitalSign.objects.count() == 1
    assert NurseNote.objects.filter(patient=p_keep).count() == 1
    assert NurseNote.objects.count() == 1
    assert Prescription.objects.count() == 1
    assert MARAdministration.objects.count() == 1
    assert NurseVisit.objects.count() == 1
    assert Booking.objects.count() == 1
    assert Document.objects.filter(patient=p_keep).count() == 1
    assert Document.objects.count() == 1
    assert BillingInvoice.objects.count() == 0
    assert BillingPayment.objects.count() == 0
    assert DutyPIN.objects.filter(pk=dp_del.id).count() == 0

    # Staff accounts & roster assignments intact (not deleted)
    assert User.objects.filter(pk=staff_u.id, is_active=True).exists()
    assert StaffMember.objects.filter(pk=nurse.id, is_active=True).exists()
    assert RosterAssignment.objects.filter(pk=ra_empty.id).exists()
    assert ra_empty.patients.count() == 0

    # Orphaned family user is DEACTIVATED, never deleted; kept patient's family user stays active
    fam_del_u.refresh_from_db()
    fam_keep_u.refresh_from_db()
    assert fam_del_u.is_active is False
    assert fam_keep_u.is_active is True

    # Files: deleted patient file removed on disk; kept patient file untouched
    assert not os.path.exists(del1_file_path)
    assert os.path.isfile(keep_file_path)

    # Audit log JSON written outside web root
    log_files = list((tmp_path / 'logs').glob('purge_patients_*.json'))
    assert len(log_files) == 1
    audit_data = json.loads(log_files[0].read_text(encoding='utf-8'))
    assert audit_data['kept_patient_id'] == p_keep.id
    assert sorted(audit_data['deleted_patient_ids']) == sorted([p_del1.id, p_del2.id])
    assert fam_del_u.id in audit_data['deactivated_family_user_ids']
    assert del1_file_path in audit_data['removed_files']
    assert 'Dummy' not in json.dumps(audit_data)
