from django.db import migrations


def seed_default_pharmacies(apps, schema_editor):
    Pharmacy = apps.get_model('pharmacy', 'Pharmacy')
    if Pharmacy.objects.exists():
        print('[pharmacy seed] Existing Pharmacy rows found; skipping default seed.')
        return
    created = 0
    for default_name in ('Pharmacy 1', 'Pharmacy 2'):
        _, was_created = Pharmacy.objects.get_or_create(name=default_name, defaults={'is_active': True})
        if was_created:
            created += 1
    print(f'[pharmacy seed] Created {created} default pharmacies (Pharmacy 1, Pharmacy 2).')


def noop_reverse(apps, schema_editor):
    # Additive seed migration: never delete existing pharmacy rows on reverse.
    pass


class Migration(migrations.Migration):

    dependencies = [
        ('pharmacy', '0002_pharmacy_pharmacydailyreport_and_more'),
    ]

    operations = [
        migrations.RunPython(seed_default_pharmacies, noop_reverse),
    ]

