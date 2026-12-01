import datetime
import json
import os
from pathlib import Path

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import models, transaction
from django.db.models import Q
from django.utils import timezone

User = get_user_model()


def mask_name(first_name='', last_name='', fallback='Patient'):
    parts = [p.strip() for p in (first_name, last_name) if p and str(p).strip()]
    if not parts:
        return fallback
    masked = []
    for part in parts:
        if len(part) <= 1:
            masked.append('*')
        else:
            masked.append(part[0] + '*' * min(max(len(part) - 1, 2), 6))
    return ' '.join(masked)


def _safe_file_entry(field_file):
    if not field_file or not getattr(field_file, 'name', ''):
        return None
    name = field_file.name
    storage = getattr(field_file, 'storage', None)
    abs_path = None
    try:
        abs_path = field_file.path
    except Exception:
        loc = getattr(storage, 'location', None)
        if loc:
            abs_path = os.path.join(str(loc), name)
    exists = False
    if abs_path and os.path.isfile(abs_path):
        exists = True
    elif storage:
        try:
            exists = storage.exists(name)
        except Exception:
            exists = False
    return {
        'name': name,
        'path': os.path.abspath(abs_path) if abs_path else name,
        'exists': exists,
        'storage': storage,
    }


def _collect_patient_files(patient_ids):
    from bookings.models import Booking
    from documents.models import Document
    from lab.models import LabReport
    from patients.models import DailyReport, LabResult, Patient, Prescription, ReportPhoto
    from pharmacy.models import MedicineOrder
    from quality.models import ManagerVisitChecklist, VisitFeedback

    entries = []
    for p in Patient.objects.filter(pk__in=patient_ids).only('id', 'photo'):
        e = _safe_file_entry(p.photo)
        if e:
            entries.append(e)
    for b in Booking.objects.filter(patient_id__in=patient_ids).only('id', 'prescription_attachment'):
        e = _safe_file_entry(b.prescription_attachment)
        if e:
            entries.append(e)
    for rx in Prescription.objects.filter(patient_id__in=patient_ids).only('id', 'document'):
        e = _safe_file_entry(rx.document)
        if e:
            entries.append(e)
    for lr in LabResult.objects.filter(patient_id__in=patient_ids).only('id', 'document'):
        e = _safe_file_entry(lr.document)
        if e:
            entries.append(e)
    for rep in LabReport.objects.filter(lab_order__patient_id__in=patient_ids).only('id', 'result_file'):
        e = _safe_file_entry(rep.result_file)
        if e:
            entries.append(e)
    for mo in MedicineOrder.objects.filter(patient_id__in=patient_ids).only('id', 'prescription_file'):
        e = _safe_file_entry(mo.prescription_file)
        if e:
            entries.append(e)
    for doc in Document.objects.filter(patient_id__in=patient_ids).only('id', 'file'):
        e = _safe_file_entry(doc.file)
        if e:
            entries.append(e)

    # ReportPhoto via DailyReport M2M
    rp_ids = DailyReport.photos.through.objects.filter(
        dailyreport__patient_id__in=patient_ids
    ).values_list('reportphoto_id', flat=True)
    for rp in ReportPhoto.objects.filter(pk__in=rp_ids).only('id', 'image'):
        e = _safe_file_entry(rp.image)
        if e:
            entries.append(e)

    for vf in VisitFeedback.objects.filter(Q(patient_id__in=patient_ids) | Q(booking__patient_id__in=patient_ids)):
        for f_name in ('patient_signature', 'staff_signature', 'manager_quality_signature'):
            e = _safe_file_entry(getattr(vf, f_name, None))
            if e:
                entries.append(e)
    for mc in ManagerVisitChecklist.objects.filter(Q(patient_id__in=patient_ids) | Q(booking__patient_id__in=patient_ids)):
        for f_name in ('manager_signature', 'guardian_signature', 'staff_signature'):
            e = _safe_file_entry(getattr(mc, f_name, None))
            if e:
                entries.append(e)

    return entries


def _queryset_raw_delete(qs):
    """
    Execute standard Django QuerySet deletion bypassing ClinicalQuerySet.delete()
    guard inside this confirmed owner purge command only.
    """
    return models.QuerySet.delete(qs)


class Command(BaseCommand):
    help = (
        "Safely remove all patients except ONE kept patient (--keep-patient-id). "
        "Runs in DRY-RUN mode unless --confirm --i-have-a-backup are both supplied."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            '--keep-patient-id',
            action='append',
            type=int,
            dest='keep_patient_ids',
            help='Exactly one Patient ID to keep with full history.',
        )
        parser.add_argument(
            '--confirm',
            action='store_true',
            help='Execute deletion (requires --i-have-a-backup). Without it, runs in DRY-RUN mode.',
        )
        parser.add_argument(
            '--i-have-a-backup',
            action='store_true',
            dest='has_backup',
            help='Explicit confirmation that database and media backups have been taken.',
        )
        parser.add_argument(
            '--list',
            action='store_true',
            dest='list_patients',
            help='List all patients with ID, masked name, created date, and clinical record counts.',
        )
        parser.add_argument(
            '--inspect-keep',
            action='store_true',
            dest='inspect_keep',
            help='Read-only inspection of which clinical sections are filled vs empty for --keep-patient-id.',
        )

    def _resolve_single_keep_id(self, options):
        from patients.models import Patient

        ids = options.get('keep_patient_ids') or []
        if len(ids) != 1:
            raise CommandError("Exactly one --keep-patient-id is required.")
        keep_id = ids[0]

        matching = list(Patient.objects.filter(pk=keep_id))
        if len(matching) == 0:
            raise CommandError(f"Keep patient ID {keep_id} does not exist.")
        if len(matching) > 1:
            raise CommandError(f"Keep patient ID {keep_id} is not unique.")
        if Patient.objects.count() < 1:
            raise CommandError("Database has zero patients; refusing to run.")
        return matching[0]

    def _per_patient_summary_counts(self, patient):
        from bookings.models import Booking
        from documents.models import Document
        from patients.models import MARAdministration, NurseNote, VitalSign
        from staff_portal.models import NurseVisit

        return {
            'vitals': VitalSign.objects.filter(patient=patient).count(),
            'mar_entries': MARAdministration.objects.filter(prescription__patient=patient).count(),
            'notes': NurseNote.objects.filter(patient=patient).count(),
            'visits': NurseVisit.objects.filter(patient=patient).count(),
            'documents': Document.objects.filter(patient=patient).count(),
            'bookings': Booking.objects.filter(patient=patient).count(),
        }

    def _handle_list(self):
        from patients.models import Patient

        patients = list(Patient.objects.all().order_by('id'))
        self.stdout.write(f"Total patients: {len(patients)}")
        if not patients:
            self.stdout.write("  (no patients found)")
            return

        for p in patients:
            c = self._per_patient_summary_counts(p)
            masked = mask_name(p.first_name, p.last_name, f"Patient#{p.id}")
            created = p.created_at.strftime('%Y-%m-%d %H:%M') if p.created_at else '-'
            self.stdout.write(
                f"  ID={p.id:<4} | {masked:<18} | created={created} | "
                f"vitals={c['vitals']} mar={c['mar_entries']} notes={c['notes']} "
                f"visits={c['visits']} docs={c['documents']} bookings={c['bookings']}"
            )

    def _handle_inspect_keep(self, keep_patient):
        from billing.models import BillingPayment, Invoice as BillingInvoice
        from accounts.models import Invoice as AccountsInvoice, Payment as AccountsPayment
        from bookings.models import Booking
        from documents.models import Document
        from lab.models import LabOrder, LabReport
        from patients.models import (
            DoctorNote,
            LabResult,
            MARAdministration,
            NurseNote,
            PhysioNote,
            Prescription,
            ShiftHandoverNote,
            TherapyNote,
            VitalSign,
        )
        from staff.models import DutyPIN, PatientFileAccessEvent, PatientFileUnlock, RosterAssignment
        from staff_portal.models import NurseVisit

        pid = keep_patient.id
        masked = mask_name(keep_patient.first_name, keep_patient.last_name, f"Patient#{pid}")
        booking_ids = list(Booking.objects.filter(patient_id=pid).values_list('id', flat=True))
        ra_ids = list(RosterAssignment.objects.filter(patients=keep_patient).values_list('id', flat=True))

        sections = {
            'vitals': VitalSign.objects.filter(patient_id=pid).count(),
            'prescriptions': Prescription.objects.filter(patient_id=pid).count(),
            'mar_administrations': MARAdministration.objects.filter(prescription__patient_id=pid).count(),
            'nurse_notes': NurseNote.objects.filter(patient_id=pid).count(),
            'doctor_notes': DoctorNote.objects.filter(patient_id=pid).count(),
            'physio_notes': PhysioNote.objects.filter(patient_id=pid).count(),
            'therapy_notes': TherapyNote.objects.filter(patient_id=pid).count(),
            'handover_notes': ShiftHandoverNote.objects.filter(patient_id=pid).count(),
            'visits': NurseVisit.objects.filter(patient_id=pid).count(),
            'documents': Document.objects.filter(patient_id=pid).count(),
            'lab_results': LabResult.objects.filter(patient_id=pid).count(),
            'lab_orders': LabOrder.objects.filter(patient_id=pid).count(),
            'lab_reports': LabReport.objects.filter(lab_order__patient_id=pid).count(),
            'patient_photo': 1 if bool(keep_patient.photo) else 0,
            'bookings': len(booking_ids),
            'roster_assignments': len(ra_ids),
            'duty_pins': DutyPIN.objects.filter(
                Q(booking_id__in=booking_ids) | Q(roster_assignment_id__in=ra_ids)
            ).distinct().count(),
            'pin_unlocks': PatientFileUnlock.objects.filter(patient_id=pid).count(),
            'pin_access_events': PatientFileAccessEvent.objects.filter(patient_id=pid).count(),
            'billing_invoices': BillingInvoice.objects.filter(patient_id=pid).count(),
            'billing_payments': BillingPayment.objects.filter(patient_id=pid).count(),
            'accounts_invoices': AccountsInvoice.objects.filter(patient_id=pid).count(),
            'accounts_payments': AccountsPayment.objects.filter(patient_id=pid).count(),
        }

        filled = [k for k, v in sections.items() if v > 0]
        empty = [k for k, v in sections.items() if v == 0]
        self.stdout.write(f"Inspect Keep Patient: ID={pid} ({masked})")
        self.stdout.write("Sections FILLED:")
        for k in filled:
            self.stdout.write(f"  [FILLED] {k}: {sections[k]}")
        self.stdout.write("Sections EMPTY:")
        for k in empty:
            self.stdout.write(f"  [EMPTY]  {k}: 0")

    def _build_plan(self, keep_patient):
        from accounts.models import Invoice as AccountsInvoice, Payment as AccountsPayment
        from billing.models import BillingPayment, Invoice as BillingInvoice, InvoiceLineItem
        from bookings.models import Booking
        from documents.models import Document
        from equipment.models import EquipmentRental
        from forms_builder.models import FormSubmission
        from lab.models import LabOrder, LabReport
        from patients.models import (
            ClinicalConsent,
            DailyReport,
            DoctorNote,
            LabResult,
            MARAdministration,
            NurseNote,
            Patient,
            PatientActiveComplaint,
            PhysioNote,
            Prescription,
            ReportPhoto,
            ScheduledItem,
            ShiftHandoverNote,
            TherapyNote,
            VitalSign,
        )
        from pharmacy.models import MedicineOrder, MedicineOrderItem
        from quality.models import ManagerVisitChecklist, VisitFeedback
        from staff.models import (
            DutyPIN,
            FeedbackRating,
            PatientFileAccessEvent,
            PatientFileUnlock,
            RosterAssignment,
            StaffMember,
        )
        from staff_portal.models import FamilyConcern, NurseVisit, StaffRequest
        from tracking.models import GeofenceEvent, LiveVisit, LocationPing, SOSEvent

        del_patients = list(Patient.objects.exclude(pk=keep_patient.id).order_by('id'))
        del_ids = [p.id for p in del_patients]
        if not del_patients and Patient.objects.filter(pk=keep_patient.id).count() == 0:
            raise CommandError("Refusing to run: would leave zero patients.")

        # Shared ReportPhoto protection: only delete ReportPhotos not attached to kept patient's DailyReports
        del_rp_ids = set(
            DailyReport.photos.through.objects.filter(dailyreport__patient_id__in=del_ids)
            .values_list('reportphoto_id', flat=True)
        )
        kept_rp_ids = set(
            DailyReport.photos.through.objects.filter(dailyreport__patient_id=keep_patient.id)
            .values_list('reportphoto_id', flat=True)
        )
        orphan_rp_ids = sorted(del_rp_ids - kept_rp_ids)

        # Kept RosterAssignments referencing kept patient
        kept_ra_ids = set(
            RosterAssignment.objects.filter(patients=keep_patient).values_list('id', flat=True)
        )

        # Booking-only DutyPINs attached purely to deleted patients (never delete roster PINs shared with kept patient)
        del_duty_pin_qs = DutyPIN.objects.filter(
            booking__patient_id__in=del_ids,
            roster_assignment__isnull=True,
        )

        # Ordered deletion targets: (label, queryset, uses_clinical_manager, is_financial)
        steps = [
            ('patients.MARAdministration', MARAdministration.objects.filter(prescription__patient_id__in=del_ids), True, False),
            ('patients.Prescription', Prescription.objects.filter(patient_id__in=del_ids), True, False),
            ('lab.LabReport', LabReport.objects.filter(lab_order__patient_id__in=del_ids), True, False),
            ('patients.ScheduledItem', ScheduledItem.objects.filter(patient_id__in=del_ids), True, False),
            ('lab.LabOrder', LabOrder.objects.filter(patient_id__in=del_ids), True, False),
            ('staff_portal.NurseVisit', NurseVisit.objects.filter(Q(patient_id__in=del_ids) | Q(booking__patient_id__in=del_ids)).distinct(), False, False),
            ('quality.VisitFeedback', VisitFeedback.objects.filter(Q(patient_id__in=del_ids) | Q(booking__patient_id__in=del_ids)).distinct(), False, False),
            ('quality.ManagerVisitChecklist', ManagerVisitChecklist.objects.filter(Q(patient_id__in=del_ids) | Q(booking__patient_id__in=del_ids)).distinct(), False, False),
            ('patients.DailyReport', DailyReport.objects.filter(patient_id__in=del_ids), False, False),
            ('patients.ReportPhoto', ReportPhoto.objects.filter(pk__in=orphan_rp_ids), False, False),
            ('patients.VitalSign', VitalSign.objects.filter(patient_id__in=del_ids), True, False),
            ('patients.NurseNote', NurseNote.objects.filter(patient_id__in=del_ids), True, False),
            ('patients.ShiftHandoverNote', ShiftHandoverNote.objects.filter(patient_id__in=del_ids), True, False),
            ('patients.LabResult', LabResult.objects.filter(patient_id__in=del_ids), True, False),
            ('patients.DoctorNote', DoctorNote.objects.filter(patient_id__in=del_ids), True, False),
            ('patients.PhysioNote', PhysioNote.objects.filter(patient_id__in=del_ids), True, False),
            ('patients.TherapyNote', TherapyNote.objects.filter(patient_id__in=del_ids), True, False),
            ('patients.ClinicalConsent', ClinicalConsent.objects.filter(patient_id__in=del_ids), True, False),
            ('patients.PatientActiveComplaint', PatientActiveComplaint.objects.filter(patient_id__in=del_ids), False, False),
            ('documents.Document', Document.objects.filter(patient_id__in=del_ids), False, False),
            ('forms_builder.FormSubmission', FormSubmission.objects.filter(patient_id__in=del_ids), False, False),
            ('staff.PatientFileUnlock', PatientFileUnlock.objects.filter(patient_id__in=del_ids), False, False),
            ('staff.PatientFileAccessEvent', PatientFileAccessEvent.objects.filter(patient_id__in=del_ids), False, False),
            ('staff.DutyPIN (booking-only)', del_duty_pin_qs, False, False),
            ('tracking.LiveVisit', LiveVisit.objects.filter(booking__patient_id__in=del_ids), False, False),
            ('tracking.GeofenceEvent', GeofenceEvent.objects.filter(booking__patient_id__in=del_ids), False, False),
            ('tracking.SOSEvent', SOSEvent.objects.filter(booking__patient_id__in=del_ids), False, False),
            ('tracking.LocationPing', LocationPing.objects.filter(booking__patient_id__in=del_ids), False, False),
            ('staff_portal.StaffRequest', StaffRequest.objects.filter(patient_id__in=del_ids), False, False),
            ('staff_portal.FamilyConcern', FamilyConcern.objects.filter(patient_id__in=del_ids), False, False),
            ('staff.FeedbackRating', FeedbackRating.objects.filter(Q(patient_id__in=del_ids) | Q(booking__patient_id__in=del_ids)).distinct(), False, False),
            ('pharmacy.MedicineOrderItem', MedicineOrderItem.objects.filter(order__patient_id__in=del_ids), False, False),
            ('pharmacy.MedicineOrder', MedicineOrder.objects.filter(patient_id__in=del_ids), False, False),
            ('equipment.EquipmentRental', EquipmentRental.objects.filter(patient_id__in=del_ids), False, False),
            ('billing.BillingPayment', BillingPayment.objects.filter(Q(patient_id__in=del_ids) | Q(invoice__patient_id__in=del_ids)).distinct(), False, True),
            ('billing.InvoiceLineItem', InvoiceLineItem.objects.filter(invoice__patient_id__in=del_ids), False, True),
            ('billing.Invoice', BillingInvoice.objects.filter(patient_id__in=del_ids), False, True),
            ('accounts.Payment', AccountsPayment.objects.filter(Q(patient_id__in=del_ids) | Q(booking__patient_id__in=del_ids)).distinct(), False, True),
            ('accounts.Invoice', AccountsInvoice.objects.filter(Q(patient_id__in=del_ids) | Q(booking__patient_id__in=del_ids)).distinct(), False, True),
            ('bookings.Booking', Booking.objects.filter(patient_id__in=del_ids), False, False),
            ('patients.Patient', Patient.objects.filter(pk__in=del_ids), False, False),
        ]

        counts = {}
        financial_counts = {}
        for label, qs, _, is_fin in steps:
            cnt = qs.count()
            counts[label] = cnt
            if is_fin:
                financial_counts[label] = cnt

        # Family portal Users tied ONLY to deleted patients (never touch staff/admin/superusers or kept patient's user)
        del_portal_user_ids = {p.portal_user_id for p in del_patients if p.portal_user_id}
        kept_user_ids = {keep_patient.portal_user_id} if keep_patient.portal_user_id else set()
        staff_user_ids = set(StaffMember.objects.filter(user__isnull=False).values_list('user_id', flat=True))
        candidate_user_ids = del_portal_user_ids - kept_user_ids - staff_user_ids
        family_users_to_deactivate = list(
            User.objects.filter(pk__in=candidate_user_ids, is_superuser=False, is_staff=False, is_active=True).order_by('id')
        )

        # RosterAssignments that would lose all patients (reported only, NEVER auto-deleted)
        del_id_set = set(del_ids)
        affected_ras = list(
            RosterAssignment.objects.filter(patients__id__in=del_ids).distinct().prefetch_related('patients', 'staff')
        )
        empty_ras = []
        for ra in affected_ras:
            remaining = [p.id for p in ra.patients.all() if p.id not in del_id_set]
            if not remaining:
                empty_ras.append(ra)

        # Files on disk belonging strictly to deleted patients (exclude any path referenced by kept patient or non-patient docs)
        del_file_entries = _collect_patient_files(del_ids)
        kept_file_entries = _collect_patient_files([keep_patient.id])
        non_patient_docs = [
            _safe_file_entry(d.file)
            for d in Document.objects.filter(patient__isnull=True).only('id', 'file')
        ]
        protected_paths = {e['path'] for e in kept_file_entries + non_patient_docs if e}

        seen_paths = set()
        files_to_remove = []
        for e in del_file_entries:
            if e['path'] in protected_paths or e['path'] in seen_paths:
                continue
            seen_paths.add(e['path'])
            if e['exists']:
                files_to_remove.append(e)

        return {
            'keep_patient': keep_patient,
            'del_patients': del_patients,
            'del_ids': del_ids,
            'kept_ra_ids': kept_ra_ids,
            'steps': steps,
            'counts': counts,
            'financial_counts': financial_counts,
            'family_users_to_deactivate': family_users_to_deactivate,
            'empty_ras': empty_ras,
            'files_to_remove': files_to_remove,
        }

    def _get_audit_log_dir(self):
        custom = getattr(settings, 'PURGE_AUDIT_LOG_DIR', None)
        if custom:
            return Path(custom)
        return Path(settings.BASE_DIR).parent / 'logs'

    def handle(self, *args, **options):
        if options['list_patients']:
            self._handle_list()
            return

        keep_patient = self._resolve_single_keep_id(options)

        if options['inspect_keep']:
            self._handle_inspect_keep(keep_patient)
            return

        confirm = bool(options['confirm'])
        has_backup = bool(options['has_backup'])

        if confirm and not has_backup:
            raise CommandError("Refusing --confirm without --i-have-a-backup.")

        plan = self._build_plan(keep_patient)
        keep_masked = mask_name(keep_patient.first_name, keep_patient.last_name, f"Patient#{keep_patient.id}")
        keep_counts = self._per_patient_summary_counts(keep_patient)

        mode_banner = "CONFIRM (LIVE EXECUTION)" if confirm else "DRY-RUN (NO CHANGES WILL BE MADE)"
        self.stdout.write(f"=== PURGE PATIENTS EXCEPT #{keep_patient.id} — {mode_banner} ===")
        self.stdout.write(
            f"KEPT PATIENT: ID={keep_patient.id} ({keep_masked}) | "
            f"vitals={keep_counts['vitals']} mar={keep_counts['mar_entries']} notes={keep_counts['notes']} "
            f"visits={keep_counts['visits']} docs={keep_counts['documents']} bookings={keep_counts['bookings']}"
        )
        self.stdout.write(f"PATIENTS TO DELETE: {len(plan['del_patients'])}")
        for dp in plan['del_patients']:
            self.stdout.write(f"  - ID={dp.id} ({mask_name(dp.first_name, dp.last_name, f'Patient#{dp.id}')})")

        self.stdout.write("PER-MODEL ROWS TO DELETE:")
        for model_label, count in plan['counts'].items():
            if count > 0:
                self.stdout.write(f"  - {model_label}: {count}")

        self.stdout.write("FINANCIAL ROWS (PROMINENT SUMMARY — INCLUDED ABOVE):")
        fin_total = sum(plan['financial_counts'].values())
        if fin_total == 0:
            self.stdout.write("  (0 financial rows linked to deleted patients)")
        else:
            for model_label, count in plan['financial_counts'].items():
                if count > 0:
                    self.stdout.write(f"  [FINANCIAL] {model_label}: {count}")

        self.stdout.write(f"FILES ON DISK TO REMOVE: {len(plan['files_to_remove'])}")
        for fe in plan['files_to_remove']:
            self.stdout.write(f"  - {fe['path']}")

        self.stdout.write(f"FAMILY PORTAL USERS TO DEACTIVATE (NOT DELETED): {len(plan['family_users_to_deactivate'])}")
        for fu in plan['family_users_to_deactivate']:
            self.stdout.write(f"  - User ID={fu.id} (active={fu.is_active})")

        self.stdout.write(f"ROSTER ASSIGNMENTS THAT WOULD BECOME EMPTY (REPORTED ONLY, NOT DELETED): {len(plan['empty_ras'])}")
        for ra in plan['empty_ras']:
            self.stdout.write(f"  - RosterAssignment ID={ra.id} date={ra.date} shift={ra.shift_name}")

        if not confirm:
            self.stdout.write("DRY-RUN COMPLETE. Re-run with --confirm --i-have-a-backup to execute.")
            return

        if not plan['del_ids']:
            self.stdout.write("Nothing to delete; only the kept patient exists.")

        from bookings.models import Booking
        from patients.models import Patient
        from staff.models import RosterAssignment

        with transaction.atomic():
            # Verify kept patient stays protected inside transaction
            if not Patient.objects.filter(pk=keep_patient.id).exists():
                raise CommandError(f"Kept patient {keep_patient.id} disappeared; aborting.")

            # Detach deleted patients from RosterAssignments (never delete RosterAssignments/RosterWeeks)
            if plan['del_ids']:
                RosterAssignment.patients.through.objects.filter(patient_id__in=plan['del_ids']).delete()
                # Clear self-referential parent_booking on remaining bookings if pointing to deleted booking
                Booking.objects.filter(parent_booking__patient_id__in=plan['del_ids']).update(parent_booking=None)

            for label, qs, use_raw, _ in plan['steps']:
                if not plan['del_ids']:
                    break
                if use_raw:
                    _queryset_raw_delete(qs)
                else:
                    qs.delete()

            # Deactivate orphaned family Users (NEVER delete auth.User)
            deact_ids = [u.id for u in plan['family_users_to_deactivate']]
            if deact_ids:
                User.objects.filter(pk__in=deact_ids).update(is_active=False)

            if Patient.objects.count() < 1 or not Patient.objects.filter(pk=keep_patient.id).exists():
                raise CommandError("Post-purge invariant failed: kept patient missing.")

        # Remove files on disk strictly AFTER DB transaction commits
        removed_paths = []
        for fe in plan['files_to_remove']:
            path = fe['path']
            try:
                if os.path.isfile(path):
                    os.remove(path)
                    removed_paths.append(path)
                    self.stdout.write(f"Removed file: {path}")
                elif fe['storage'] and fe['storage'].exists(fe['name']):
                    fe['storage'].delete(fe['name'])
                    removed_paths.append(path)
                    self.stdout.write(f"Removed file via storage: {path}")
            except OSError as exc:
                self.stderr.write(f"Warning: could not remove file {path}: {exc}")

        # Write JSON audit log outside web root
        log_dir = self._get_audit_log_dir()
        os.makedirs(log_dir, exist_ok=True)
        now = timezone.now()
        ts_slug = now.strftime('%Y%m%d_%H%M%S')
        audit_path = Path(log_dir) / f"purge_patients_{ts_slug}_keep_{keep_patient.id}.json"

        audit_payload = {
            'timestamp': now.isoformat(),
            'kept_patient_id': keep_patient.id,
            'kept_patient_masked_name': keep_masked,
            'deleted_patient_ids': plan['del_ids'],
            'deleted_patients': [
                {
                    'id': dp.id,
                    'masked_name': mask_name(dp.first_name, dp.last_name, f'Patient#{dp.id}'),
                }
                for dp in plan['del_patients']
            ],
            'counts_per_model': plan['counts'],
            'financial_counts': plan['financial_counts'],
            'deactivated_family_user_ids': [u.id for u in plan['family_users_to_deactivate']],
            'empty_roster_assignment_ids': [ra.id for ra in plan['empty_ras']],
            'removed_files': removed_paths,
        }
        with open(audit_path, 'w', encoding='utf-8') as fh:
            json.dump(audit_payload, fh, indent=2)

        self.stdout.write(f"Audit log written: {audit_path}")
        self.stdout.write("PURGE COMPLETE.")

