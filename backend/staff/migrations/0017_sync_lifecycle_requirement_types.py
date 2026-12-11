from django.db import migrations
from staff.lifecycle_config import REQUIREMENT_DEFINITIONS


def sync_requirement_types(apps, schema_editor):
    """
    Idempotent data migration syncing StaffRequirementType definitions from
    staff.lifecycle_config. Never alters any StaffMember.lifecycle_stage or
    deletes any requirement row or uploaded document.
    """
    StaffRequirementType = apps.get_model('staff', 'StaffRequirementType')
    for item in REQUIREMENT_DEFINITIONS:
        StaffRequirementType.objects.update_or_create(
            code=item['code'],
            defaults={
                'label': item['label'],
                'kind': item['kind'],
                'gate': item['gate'],
                'required_count': item['required_count'],
                'max_count': item['max_count'],
                'sort_order': item['sort_order'],
                'requires_expiry': item['requires_expiry'],
                'is_active': True,
            },
        )


def noop_reverse(apps, schema_editor):
    pass


class Migration(migrations.Migration):

    dependencies = [
        ('staff', '0016_staffmember_blood_group_and_more'),
    ]

    operations = [
        migrations.RunPython(sync_requirement_types, noop_reverse),
    ]
