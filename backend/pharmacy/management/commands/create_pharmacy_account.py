import getpass

from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from accounts.models import UserProfile, UserRole
from pharmacy.models import Pharmacy

User = get_user_model()


class Command(BaseCommand):
    help = 'Create a pharmacy-scoped login account linked to a single Pharmacy branch.'

    def add_arguments(self, parser):
        parser.add_argument(
            '--pharmacy',
            required=True,
            help='Target Pharmacy ID or exact name (e.g. 1 or "Pharmacy 1").',
        )
        parser.add_argument(
            '--username',
            required=True,
            help='Login username for the pharmacy account.',
        )

    def _resolve_pharmacy(self, selector):
        raw = str(selector or '').strip()
        if not raw:
            raise CommandError('--pharmacy is required.')
        if raw.isdigit():
            ph = Pharmacy.objects.filter(pk=int(raw), is_active=True).first()
        else:
            ph = Pharmacy.objects.filter(name__iexact=raw, is_active=True).first()
        if ph is None:
            raise CommandError(f'Active pharmacy "{raw}" was not found.')
        if ph.assigned_user_id is not None:
            raise CommandError(
                f'Pharmacy "{ph.name}" (ID {ph.id}) is already linked to user "{ph.assigned_user.username}".'
            )
        return ph

    def handle(self, *args, **options):
        pharmacy = self._resolve_pharmacy(options['pharmacy'])
        username = str(options['username'] or '').strip()
        if not username:
            raise CommandError('--username cannot be empty.')
        if User.objects.filter(username=username).exists():
            raise CommandError(f'User with username "{username}" already exists.')

        pwd1 = getpass.getpass('Password: ')
        pwd2 = getpass.getpass('Confirm password: ')
        if not pwd1:
            raise CommandError('Password cannot be empty.')
        if pwd1 != pwd2:
            raise CommandError('Passwords do not match.')

        candidate_user = User(username=username, first_name=pharmacy.name)
        try:
            validate_password(pwd1, user=candidate_user)
        except ValidationError as exc:
            raise CommandError('; '.join(exc.messages))

        with transaction.atomic():
            user = User.objects.create_user(
                username=username,
                password=pwd1,
                first_name=pharmacy.name,
                is_staff=False,
                is_superuser=False,
            )
            UserProfile.objects.create(
                user=user,
                role=UserRole.PHARMACY,
                status='active',
            )
            pharmacy.assigned_user = user
            pharmacy.save(update_fields=['assigned_user', 'updated_at'])

        self.stdout.write(
            self.style.SUCCESS(
                f'Created pharmacy account "{username}" linked to "{pharmacy.name}" (ID {pharmacy.id}).'
            )
        )

