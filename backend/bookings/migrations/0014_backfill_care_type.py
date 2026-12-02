from django.db import migrations


LONG_TERM_SERVICE_TYPES = {'long_term', 'long_term_admission'}


def backfill_care_types(apps, schema_editor):
    Booking = apps.get_model('bookings', 'Booking')
    Patient = apps.get_model('patients', 'Patient')
    RosterAssignment = apps.get_model('staff', 'RosterAssignment')

    bookings_to_update = []
    booking_long = 0
    booking_short = 0

    for booking in Booking.objects.filter(care_type__isnull=True).iterator():
        st = (booking.service_type or '').strip().lower()
        freq = (booking.shift_frequency or '').strip().lower()
        if st in LONG_TERM_SERVICE_TYPES or freq == 'monthly' or booking.roster_assignment_id is not None:
            booking.care_type = 'LONG_TERM'
            booking_long += 1
        else:
            booking.care_type = 'SHORT_TERM'
            booking_short += 1
        bookings_to_update.append(booking)

    if bookings_to_update:
        Booking.objects.bulk_update(bookings_to_update, ['care_type'], batch_size=500)

    roster_patient_ids = set(
        RosterAssignment.objects.filter(is_off=False, patients__isnull=False)
        .values_list('patients__id', flat=True)
    )
    booking_lt_patient_ids = set(
        Booking.objects.filter(care_type='LONG_TERM')
        .exclude(status='cancelled')
        .values_list('patient_id', flat=True)
    )
    long_term_patient_ids = roster_patient_ids | booking_lt_patient_ids

    patients_to_update = []
    patient_long = 0
    patient_short = 0

    for patient in Patient.objects.filter(care_type__isnull=True).iterator():
        if patient.id in long_term_patient_ids:
            patient.care_type = 'LONG_TERM'
            patient_long += 1
        else:
            patient.care_type = 'SHORT_TERM'
            patient_short += 1
        patients_to_update.append(patient)

    if patients_to_update:
        Patient.objects.bulk_update(patients_to_update, ['care_type'], batch_size=500)

    print(
        f"[care_type backfill] Bookings: LONG_TERM={booking_long}, SHORT_TERM={booking_short} | "
        f"Patients: LONG_TERM={patient_long}, SHORT_TERM={patient_short}"
    )


def reverse_care_types(apps, schema_editor):
    Booking = apps.get_model('bookings', 'Booking')
    Patient = apps.get_model('patients', 'Patient')
    Booking.objects.update(care_type=None)
    Patient.objects.update(care_type=None)


class Migration(migrations.Migration):

    dependencies = [
        ('bookings', '0013_booking_care_type'),
        ('patients', '0019_patient_care_type'),
        ('staff', '0013_dutypin_patientfileaccessevent_patientfileunlock'),
    ]

    operations = [
        migrations.RunPython(backfill_care_types, reverse_care_types),
    ]

