"""
Read-only classification audit command for Patient.care_type backfill verification.
Usage:
    python manage.py report_care_type_classification
"""
from django.core.management.base import BaseCommand
from django.db.models import Count

from patients.models import Patient
from patients.scoping import get_clinical_records_map_for_patients
from staff.models import RosterAssignment


def mask_patient_name(first_name, last_name):
    parts = [p.strip() for p in (first_name or '', last_name or '') if p and p.strip()]
    if not parts:
        return 'Patient'
    return ' '.join(f'{p[0]}***' for p in parts)


class Command(BaseCommand):
    help = (
        'Read-only report of Patient care_type counts, SHORT_TERM patients with existing '
        'clinical rows, and LONG_TERM patients with neither roster duties nor clinical rows.'
    )

    def handle(self, *args, **options):
        total = Patient.objects.count()
        counts_rows = (
            Patient.objects.values('care_type')
            .annotate(cnt=Count('id'))
            .order_by('care_type')
        )
        counts_map = {row['care_type']: row['cnt'] for row in counts_rows}
        long_count = counts_map.get(Patient.CareType.LONG_TERM, 0)
        short_count = counts_map.get(Patient.CareType.SHORT_TERM, 0)
        unset_count = counts_map.get(None, 0) + counts_map.get('', 0)

        self.stdout.write('=== Care Type Classification Report (READ-ONLY) ===')
        self.stdout.write(
            f'Total patients: {total} | LONG_TERM: {long_count} | '
            f'SHORT_TERM: {short_count} | UNSET: {unset_count}'
        )

        # All patient IDs across SHORT_TERM and LONG_TERM for single batched clinical check
        st_patients = list(
            Patient.objects.filter(care_type=Patient.CareType.SHORT_TERM)
            .values('id', 'first_name', 'last_name')
            .order_by('id')
        )
        lt_patients = list(
            Patient.objects.filter(care_type=Patient.CareType.LONG_TERM)
            .values('id', 'first_name', 'last_name')
            .order_by('id')
        )

        all_target_ids = [p['id'] for p in st_patients] + [p['id'] for p in lt_patients]
        clinical_map = get_clinical_records_map_for_patients(all_target_ids)

        st_with_clinical = [p for p in st_patients if clinical_map.get(p['id'])]
        self.stdout.write(
            f'\nSHORT_TERM patients with existing clinical rows: {len(st_with_clinical)}'
        )
        for p in st_with_clinical:
            masked = mask_patient_name(p['first_name'], p['last_name'])
            tables = ', '.join(sorted(set(clinical_map[p['id']])))
            self.stdout.write(f'  - ID #{p["id"]} ({masked}): {tables}')

        roster_patient_ids = set(
            RosterAssignment.objects.filter(is_off=False, patients__isnull=False)
            .values_list('patients__id', flat=True)
        )
        lt_orphan = [
            p for p in lt_patients
            if p['id'] not in roster_patient_ids and not clinical_map.get(p['id'])
        ]
        self.stdout.write(
            f'\nLONG_TERM patients with no active roster/duty and no clinical rows: {len(lt_orphan)}'
        )
        for p in lt_orphan:
            masked = mask_patient_name(p['first_name'], p['last_name'])
            self.stdout.write(f'  - ID #{p["id"]} ({masked})')
