"""
Shared Duty-Scheduling Service (One Duty Flow)
==============================================
Single source of truth for scheduling a nurse (or roster-based therapist) duty:
- Writes/updates RosterWeek + RosterAssignment (with patients M2M, never dropping existing)
- Consumes existing pending unassigned Booking (or updates target_booking, or creates new Booking)
- Links Booking.roster_assignment -> RosterAssignment
- Writes canonical supervisor, buddy_staff, driver, driver_pickup_time + legacy fields
- Writes AuditLog and sends Notification to duty members only
- Handles unassign / booking cancellation sync (removes patient from RosterAssignment.patients)
"""
import datetime
from decimal import Decimal
from zoneinfo import ZoneInfo
from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError

from accounts.models import AuditLog
from bookings.models import Booking, BookingStatus, CareType
from notifications.models import Notification
from patients.models import Patient
from staff.models import RosterAssignment, RosterWeek, StaffMember

ROSTER_BASED_ROLES = ('nurse', 'physio', 'speech', 'psychologist', 'dietician')
CLINICAL_DUTY_ROLES = ('doctor', 'nurse', 'physio', 'speech', 'psychologist', 'dietician')

DEFAULT_DUTY_SHIFT_DEFAULTS = {
    'morning': {'label': 'Morning', 'start_time': '08:00', 'end_time': '16:00', 'duration_hours': 8, 'is_overnight': False},
    'night': {'label': 'Night', 'start_time': '20:00', 'end_time': '08:00', 'duration_hours': 12, 'is_overnight': True},
    '24h': {'label': '24 Hours', 'start_time': '08:00', 'end_time': '08:00', 'duration_hours': 24, 'is_overnight': True},
}
DEFAULT_DUTY_ALLOWED_PERIODS = ['1_week', '2_weeks', '3_weeks', '4_weeks', '1_month', 'custom']


def get_duty_config():
    shifts = getattr(settings, 'DUTY_SHIFT_DEFAULTS', DEFAULT_DUTY_SHIFT_DEFAULTS)
    max_staff = int(getattr(settings, 'DUTY_BULK_MAX_STAFF', 20))
    periods = list(getattr(settings, 'DUTY_ALLOWED_PERIODS', DEFAULT_DUTY_ALLOWED_PERIODS))
    return {
        'shifts': shifts,
        'max_staff_per_request': max_staff,
        'periods': periods,
        'max_dates_per_request': 60,
        'provisional': True,
    }


def resolve_shift_times(shift_kind, start_time=None, end_time=None):
    shifts = getattr(settings, 'DUTY_SHIFT_DEFAULTS', DEFAULT_DUTY_SHIFT_DEFAULTS)
    key = (shift_kind or '').strip().lower()
    if key not in shifts:
        raise ValidationError({'shift_kind': f"Invalid shift_kind '{shift_kind}'. Expected one of: {', '.join(shifts.keys())}."})
    meta = shifts[key]
    st = _parse_time(start_time) if start_time else _parse_time(meta['start_time'])
    et = _parse_time(end_time) if end_time else _parse_time(meta['end_time'])
    return key, st, et, meta


def compute_shift_window(shift_date, start_t, end_t, *, shift_kind=None, local_tz=None):
    tz = local_tz or _get_local_tz()
    is_overnight = (end_t < start_t) or (end_t == start_t and shift_kind == '24h')
    start_dt = timezone.make_aware(datetime.datetime.combine(shift_date, start_t), timezone=tz)
    end_dt = timezone.make_aware(
        datetime.datetime.combine(
            shift_date + (datetime.timedelta(days=1) if is_overnight else datetime.timedelta()),
            end_t,
        ),
        timezone=tz,
    )
    return start_dt, end_dt, is_overnight


def _patient_initials(patient):
    if not patient:
        return ''
    parts = [p for p in f"{getattr(patient, 'first_name', '')} {getattr(patient, 'last_name', '')}".split() if p]
    if not parts:
        return ''
    return '.'.join(p[0].upper() for p in parts[:3]) + '.'


def find_staff_duty_conflicts(
    staff,
    shift_date,
    start_t,
    end_t,
    *,
    shift_kind=None,
    is_published=True,
    target_booking=None,
    refuse_different_window_overwrite=False,
    local_tz=None,
):
    """
    Shared overlap & same-day conflict detector used by both schedule_staff_duty
    and the read-only availability endpoint so both produce identical conflict results.
    """
    tz = local_tz or _get_local_tz()
    start_dt, end_dt, is_overnight = compute_shift_window(
        shift_date, start_t, end_t, shift_kind=shift_kind, local_tz=tz
    )
    conflicts = []

    existing_same_duty = RosterAssignment.objects.filter(
        staff=staff, date=shift_date, is_published=is_published, is_off=False
    ).prefetch_related('patients').first()
    is_expanding_same_shift = bool(
        existing_same_duty and existing_same_duty.start_time == start_t and existing_same_duty.end_time == end_t
    )

    if refuse_different_window_overwrite and existing_same_duty and not is_expanding_same_shift:
        ex_window = existing_same_duty.shift_name or (
            f"{existing_same_duty.start_time.strftime('%H:%M')}-{existing_same_duty.end_time.strftime('%H:%M')}"
            if existing_same_duty.start_time and existing_same_duty.end_time else 'Existing Shift'
        )
        first_pt = existing_same_duty.patients.first()
        conflicts.append({
            'code': 'staff_has_other_shift_that_day',
            'date': shift_date.isoformat(),
            'window': ex_window,
            'patient_initials': _patient_initials(first_pt),
            'message': f"{staff.full_name} already has a different shift ({ex_window}) on {shift_date}.",
        })

    # 1. Overlap check against Bookings (excluding cancelled, target_booking, and bookings already on this exact shift)
    overlap_qs = Booking.objects.filter(assigned_staff=staff).exclude(status=BookingStatus.CANCELLED).select_related('patient')
    if target_booking:
        overlap_qs = overlap_qs.exclude(pk=target_booking.pk)
    if is_expanding_same_shift:
        overlap_qs = overlap_qs.exclude(roster_assignment=existing_same_duty)
    overlapping_booking = overlap_qs.filter(scheduled_time__lt=end_dt, shift_end_time__gt=start_dt).first()
    if overlapping_booking:
        bk_s = overlapping_booking.scheduled_time.astimezone(tz).strftime('%H:%M') if overlapping_booking.scheduled_time else ''
        bk_e = overlapping_booking.shift_end_time.astimezone(tz).strftime('%H:%M') if overlapping_booking.shift_end_time else ''
        conflicts.append({
            'code': 'booking_overlap',
            'date': shift_date.isoformat(),
            'window': f"{bk_s} - {bk_e}".strip(' -') or 'Booked Shift',
            'patient_initials': _patient_initials(overlapping_booking.patient),
            'message': f'Overlapping duty conflict: {staff.full_name} already has an assigned shift during this time window on {shift_date}.',
        })

    # 2. Overlap check against other RosterAssignments (including previous/next day overnight spillover)
    other_assigns = RosterAssignment.objects.filter(
        staff=staff,
        is_off=False,
        date__range=[shift_date - datetime.timedelta(days=1), shift_date + datetime.timedelta(days=1)],
    ).prefetch_related('patients')
    if is_expanding_same_shift:
        other_assigns = other_assigns.exclude(pk=existing_same_duty.pk)
    for ea in other_assigns:
        if ea.start_time and ea.end_time:
            ea_ov = ea.end_time <= ea.start_time
            ea_s = timezone.make_aware(datetime.datetime.combine(ea.date, ea.start_time), timezone=tz)
            ea_e = timezone.make_aware(
                datetime.datetime.combine(
                    ea.date + (datetime.timedelta(days=1) if ea_ov else datetime.timedelta()),
                    ea.end_time,
                ),
                timezone=tz,
            )
            if max(start_dt, ea_s) < min(end_dt, ea_e):
                first_pt = ea.patients.first()
                conflicts.append({
                    'code': 'roster_overlap',
                    'date': ea.date.isoformat(),
                    'window': ea.shift_name or f"{ea.start_time.strftime('%H:%M')} - {ea.end_time.strftime('%H:%M')}",
                    'patient_initials': _patient_initials(first_pt),
                    'message': f'Overlapping duty conflict: {staff.full_name} already has roster assignment {ea.shift_name} on {ea.date}.',
                })
                break

    return {
        'conflicts': conflicts,
        'existing_same_duty': existing_same_duty,
        'is_expanding_same_shift': is_expanding_same_shift,
        'start_dt': start_dt,
        'end_dt': end_dt,
        'is_overnight': is_overnight,
    }

DAY_NAME_TO_INT = {
    'mon': 0, 'monday': 0, '0': 0,
    'tue': 1, 'tuesday': 1, '1': 1,
    'wed': 2, 'wednesday': 2, '2': 2,
    'thu': 3, 'thursday': 3, '3': 3,
    'fri': 4, 'friday': 4, '4': 4,
    'sat': 5, 'saturday': 5, '5': 5,
    'sun': 6, 'sunday': 6, '6': 6,
}

ROLE_TO_SERVICE_TYPES = {
    'nurse': ('nursing', 'short_service', 'long_term', 'nursing_short_term', 'nursing_long_term'),
    'physio': ('physiotherapy',),
    'speech': ('physiotherapy', 'short_service'),
    'psychologist': ('psychology',),
    'dietician': ('nutrition',),
}


def _get_local_tz():
    tz_name = getattr(settings, 'OFFICE_TIMEZONE', 'Asia/Karachi')
    try:
        return ZoneInfo(tz_name)
    except Exception:
        return timezone.get_current_timezone()


def _normalize_monday(d: datetime.date) -> datetime.date:
    return d - datetime.timedelta(days=d.weekday())


def _parse_time(t_val):
    if t_val is None or t_val == '':
        return None
    if isinstance(t_val, datetime.time):
        return t_val
    s = str(t_val).strip()
    for fmt in ('%H:%M', '%H:%M:%S', '%I:%M %p', '%I:%M%p'):
        try:
            return datetime.datetime.strptime(s, fmt).time()
        except ValueError:
            pass
    raise ValidationError(f"Invalid time format: {t_val}")


def _can_schedule_duty_user(user):
    from homecareOS.permissions import get_user_role
    if not user or not user.is_authenticated:
        return False
    return get_user_role(user) in ('super_admin', 'admin', 'branch_manager', 'care_manager')


def _find_consumable_pending_booking(patient, staff_role):
    """
    Match an existing pending, unassigned Booking for this patient (newest first),
    preferring one whose service_type fits the staff member's role.
    """
    pending_qs = Booking.objects.filter(
        patient=patient,
        status=BookingStatus.PENDING,
        assigned_staff__isnull=True,
    ).order_by('-created_at', '-id')

    preferred_types = ROLE_TO_SERVICE_TYPES.get(staff_role, ())
    if preferred_types:
        preferred = pending_qs.filter(service_type__in=preferred_types).first()
        if preferred:
            return preferred
    return pending_qs.first()


def _notify_duty_members(users_and_msgs):
    for user, msg, params in users_and_msgs:
        if user and getattr(user, 'is_active', True):
            Notification.objects.create(
                recipient=user,
                icon_key='calendar',
                message=msg,
                target_screen='roster',
                target_params=params or {},
            )


def _resolve_target_dates(start_date, repeat_days=None, repeat_until=None, exact_weekdays=False):
    if not repeat_days or not repeat_until:
        return [start_date]

    target_weekdays = set()
    for d in repeat_days:
        key = str(d).strip().lower()[:3]
        if key in DAY_NAME_TO_INT:
            target_weekdays.add(DAY_NAME_TO_INT[key])
        elif str(d).strip() in DAY_NAME_TO_INT:
            target_weekdays.add(DAY_NAME_TO_INT[str(d).strip()])

    if not target_weekdays:
        return [start_date]

    dates = []
    if exact_weekdays:
        cur = start_date
        while cur <= repeat_until and len(dates) < 60:
            if cur.weekday() in target_weekdays:
                dates.append(cur)
            cur += datetime.timedelta(days=1)
        return dates or [start_date]

    dates = [start_date]
    cur = start_date + datetime.timedelta(days=1)
    while cur <= repeat_until and len(dates) < 60:
        if cur.weekday() in target_weekdays:
            dates.append(cur)
        cur += datetime.timedelta(days=1)
    return dates


def resolve_transport_fields(
    *,
    transport_mode=None,
    transport_needed=None,
    driver=None,
    driver_pickup_time=None,
    transport_notes='',
):
    """Normalizes transport flags, mode ('none' | 'company_daily' | 'by_patient'), driver & pickup."""
    mode = str(transport_mode or '').strip().lower()
    if mode not in ('none', 'company_daily', 'by_patient'):
        if driver is not None:
            mode = 'company_daily'
        elif transport_needed is True:
            mode = 'company_daily'
        else:
            mode = 'none'

    if mode == 'none':
        return {
            'transport_needed': False,
            'transport_mode': 'none',
            'driver': None,
            'driver_pickup_time': None,
            'transport_driver_name': '',
            'transport_driver_phone': '',
            'transport_pickup_time': '',
            'transport_notes': '',
        }

    pickup_t = _parse_time(driver_pickup_time) if driver_pickup_time else None
    pickup_str = pickup_t.strftime('%I:%M %p') if pickup_t else ''
    if mode == 'by_patient':
        return {
            'transport_needed': True,
            'transport_mode': 'by_patient',
            'driver': None,
            'driver_pickup_time': pickup_t,
            'transport_driver_name': 'By Patient',
            'transport_driver_phone': '',
            'transport_pickup_time': pickup_str,
            'transport_notes': (transport_notes or '').strip()[:255],
        }

    return {
        'transport_needed': True,
        'transport_mode': 'company_daily',
        'driver': driver,
        'driver_pickup_time': pickup_t,
        'transport_driver_name': driver.full_name if driver else '',
        'transport_driver_phone': driver.phone if driver else '',
        'transport_pickup_time': pickup_str,
        'transport_notes': (transport_notes or '').strip()[:255],
    }


def schedule_staff_duty(
    *,
    actor,
    staff,
    patients,
    date,
    start_time,
    end_time,
    supervisor=None,
    buddy_staff=None,
    driver=None,
    driver_pickup_time=None,
    transport_needed=None,
    transport_mode=None,
    transport_notes='',
    is_published=True,
    repeat_days=None,
    repeat_until=None,
    target_booking=None,
    care_type=None,
    notes='',
    exact_weekdays=False,
    check_permissions=True,
    shift_kind=None,
    refuse_different_window_overwrite=False,
    allow_supervised_trainee=False,
):
    """
    Shared service that creates/updates RosterWeek + RosterAssignment + linked Bookings
    in a single atomic transaction.
    """
    if check_permissions and actor is not None and not _can_schedule_duty_user(actor):
        raise PermissionDenied('You do not have permission to schedule staff duties.')

    if not staff:
        raise ValidationError({'error': 'Staff member is required.'})
    if not staff.is_active:
        raise ValidationError({'error': f'Cannot schedule duty for inactive staff member {staff.full_name}.'})
    if getattr(staff, 'lifecycle_stage', None) == 'trainee':
        if not (allow_supervised_trainee and (supervisor or buddy_staff)):
            raise ValidationError({'error': f'Staff member {staff.full_name} is currently a Trainee and cannot be scheduled for clinical duties.'})

    if isinstance(date, str):
        date = datetime.date.fromisoformat(date)
    if isinstance(repeat_until, str) and repeat_until.strip():
        repeat_until = datetime.date.fromisoformat(repeat_until.strip()[:10])
    elif not isinstance(repeat_until, datetime.date):
        repeat_until = None

    start_t = _parse_time(start_time)
    end_t = _parse_time(end_time)
    if not start_t or not end_t:
        raise ValidationError({'error': 'start_time and end_time are required.'})
    normalized_shift_kind = (shift_kind or '').strip().lower() or None
    if start_t == end_t and normalized_shift_kind != '24h':
        raise ValidationError({'error': 'Shift end time cannot be identical to start time.'})

    transport_info = resolve_transport_fields(
        transport_mode=transport_mode,
        transport_needed=transport_needed,
        driver=driver,
        driver_pickup_time=driver_pickup_time,
        transport_notes=transport_notes,
    )
    eff_driver = transport_info['driver']
    pickup_t = transport_info['driver_pickup_time']

    normalized_care_type = None
    if care_type is not None and str(care_type).strip():
        normalized_care_type = str(care_type).strip().upper()
        if normalized_care_type not in (CareType.LONG_TERM, CareType.SHORT_TERM):
            raise ValidationError({'care_type': "Invalid service type. Expected 'LONG_TERM' or 'SHORT_TERM'."})

    if supervisor and getattr(supervisor, 'lifecycle_stage', None) == 'trainee':
        raise ValidationError({'error': f'Supervisor {supervisor.full_name} is currently a Trainee.'})
    if buddy_staff and getattr(buddy_staff, 'lifecycle_stage', None) == 'trainee':
        raise ValidationError({'error': f'Staff member {buddy_staff.full_name} is currently a Trainee and cannot be assigned as buddy staff.'})

    patient_objs = []
    for p in (patients or []):
        if isinstance(p, Patient):
            patient_objs.append(p)
        else:
            p_obj = Patient.objects.filter(pk=p).first()
            if p_obj:
                patient_objs.append(p_obj)

    local_tz = _get_local_tz()
    is_overnight = (end_t < start_t) or (end_t == start_t and normalized_shift_kind == '24h')
    target_dates = _resolve_target_dates(
        date,
        repeat_days=repeat_days,
        repeat_until=repeat_until,
        exact_weekdays=exact_weekdays,
    )
    if normalized_shift_kind == '24h' and start_t == end_t:
        shift_label = f"24 Hours ({start_t.strftime('%I:%M %p').lstrip('0')} - {end_t.strftime('%I:%M %p').lstrip('0')})"
    else:
        shift_label = f"{start_t.strftime('%I:%M %p').lstrip('0')} - {end_t.strftime('%I:%M %p').lstrip('0')}"
    is_independent = not (supervisor or buddy_staff or eff_driver)

    created_assignments = []
    merged_count = 0
    linked_bookings = []
    max_weekly_hours = getattr(settings, 'ROSTER_MAX_WEEKLY_HOURS', 60)
    total_week_hours = 0.0
    exceeds_max_hours = False
    warning_msg = None

    with transaction.atomic():
        for shift_date in target_dates:
            conflict_check = find_staff_duty_conflicts(
                staff,
                shift_date,
                start_t,
                end_t,
                shift_kind=normalized_shift_kind,
                is_published=is_published,
                target_booking=target_booking,
                refuse_different_window_overwrite=refuse_different_window_overwrite,
                local_tz=local_tz,
            )
            start_dt = conflict_check['start_dt']
            end_dt = conflict_check['end_dt']
            existing_same_duty = conflict_check['existing_same_duty']
            is_expanding_same_shift = conflict_check['is_expanding_same_shift']

            if conflict_check['conflicts']:
                first_conflict = conflict_check['conflicts'][0]
                raise ValidationError({
                    'code': first_conflict['code'],
                    'error': first_conflict['message'],
                })

            if is_expanding_same_shift:
                merged_count += 1

            # 3. Weekly hours check
            shift_hours = round((end_dt - start_dt).total_seconds() / 3600.0, 2)
            monday_date = _normalize_monday(shift_date)
            sunday_date = monday_date + datetime.timedelta(days=6)
            week_assigns = RosterAssignment.objects.filter(
                staff=staff, date__range=[monday_date, sunday_date], is_off=False
            )
            if existing_same_duty:
                week_assigns = week_assigns.exclude(pk=existing_same_duty.pk)
            current_week_hours = 0.0
            for wa in week_assigns:
                if wa.start_time and wa.end_time:
                    wa_mins = (wa.end_time.hour * 60 + wa.end_time.minute) - (wa.start_time.hour * 60 + wa.start_time.minute)
                    if wa_mins <= 0:
                        wa_mins += 24 * 60
                    current_week_hours += wa_mins / 60.0
            total_week_hours = round(current_week_hours + shift_hours, 2)
            if total_week_hours > max_weekly_hours:
                exceeds_max_hours = True
                warning_msg = f'Scheduled weekly hours ({total_week_hours}h) exceed the weekly limit of {max_weekly_hours}h.'

            roster_week, _ = RosterWeek.objects.get_or_create(
                week_start_date=monday_date,
                defaults={
                    'status': RosterWeek.Status.PUBLISHED if is_published else RosterWeek.Status.DRAFT,
                    'revision': 1,
                },
            )

            d_name = transport_info['transport_driver_name']
            d_phone = transport_info['transport_driver_phone']
            d_pickup_str = transport_info['transport_pickup_time']
            loc_str = patient_objs[0].address if patient_objs else (existing_same_duty.location if existing_same_duty else 'Patient Home')

            assignment, _ = RosterAssignment.objects.update_or_create(
                staff=staff,
                date=shift_date,
                is_published=is_published,
                defaults={
                    'roster_week': roster_week,
                    'shift_name': shift_label,
                    'start_time': start_t,
                    'end_time': end_t,
                    'supervisor': supervisor,
                    'buddy_staff': buddy_staff,
                    'driver': eff_driver,
                    'driver_pickup_time': pickup_t,
                    'transport_driver_name': d_name,
                    'transport_driver_phone': d_phone,
                    'transport_pickup_time': d_pickup_str,
                    'transport_needed': transport_info['transport_needed'],
                    'transport_mode': transport_info['transport_mode'],
                    'transport_notes': transport_info['transport_notes'],
                    'is_off': False,
                    'location': loc_str,
                },
            )
            if patient_objs:
                assignment.patients.add(*patient_objs)

            # Create / consume Booking per patient and link to RosterAssignment
            for p in patient_objs:
                booking = None
                if target_booking and target_booking.patient_id == p.id and shift_date == date:
                    booking = target_booking
                else:
                    booking = _find_consumable_pending_booking(p, staff.role)

                if booking is None:
                    default_care_type = normalized_care_type or CareType.LONG_TERM
                    if staff.role == 'nurse':
                        svc = 'long_term' if default_care_type == CareType.LONG_TERM else 'short_service'
                    else:
                        svc = (
                            'physiotherapy' if staff.role == 'physio' else (
                                'psychology' if staff.role == 'psychologist' else (
                                    'nutrition' if staff.role == 'dietician' else 'short_service'
                                )
                            )
                        )
                    booking = Booking(
                        patient=p,
                        service_type=svc,
                        care_type=default_care_type,
                        address=p.address or 'Home',
                        diagnosis=p.primary_diagnosis or '',
                    )
                elif normalized_care_type:
                    booking.care_type = normalized_care_type
                elif not booking.care_type:
                    booking.care_type = CareType.LONG_TERM

                booking.assigned_staff = staff
                booking.status = BookingStatus.ASSIGNED
                booking.assigned_on = timezone.now()
                booking.scheduled_time = start_dt
                booking.shift_end_time = end_dt
                booking.roster_assignment = assignment
                booking.supervisor = supervisor
                booking.buddy_staff = buddy_staff
                booking.buddy = buddy_staff  # legacy sync
                booking.driver = eff_driver
                booking.driver_pickup_time = pickup_t
                booking.driver_name = d_name
                booking.driver_phone = d_phone
                booking.transport_driver_name = d_name
                booking.transport_driver_phone = d_phone
                booking.transport_pickup_time = d_pickup_str
                booking.transport_needed = transport_info['transport_needed']
                booking.transport_mode = transport_info['transport_mode']
                booking.transport_notes = transport_info['transport_notes']
                if getattr(p, 'assigned_care_manager', None):
                    booking.care_manager_name = p.assigned_care_manager.full_name
                if notes:
                    booking.notes = notes
                booking.save()
                linked_bookings.append(booking)

            # Generate or reuse DutyPIN for (staff, window)
            from staff.pin_service import FIELD_PIN_ROLES, ensure_pin_for_duty
            if staff.role in FIELD_PIN_ROLES:
                pin_obj, _ = ensure_pin_for_duty(
                    staff,
                    start_dt,
                    end_dt,
                    roster_assignment=assignment,
                    booking=linked_bookings[-1] if linked_bookings else None,
                    actor=actor,
                )
            else:
                pin_obj = None

            created_assignments.append(assignment)

        # Audit entry
        actor_name = (actor.get_full_name() or actor.username) if actor else 'System'
        AuditLog.objects.create(
            actor=actor,
            actor_name=actor_name,
            action='Duty Scheduled',
            target_user=staff.full_name,
            details=(
                f"Scheduled duty for {staff.full_name} on {[d.isoformat() for d in target_dates]} ({shift_label}). "
                f"Patients: {[p.id for p in patient_objs]}. Independent: {is_independent}. Published: {is_published}."
            ),
        )

        # Notifications to duty members only
        pat_names = ', '.join(p.full_name for p in patient_objs) if patient_objs else 'Shift only'
        first_date_str = date.strftime('%b %d, %Y')
        params = {'date': date.isoformat(), 'assignment_id': created_assignments[0].id}
        notifs = []
        seen_users = set()
        if staff.user and staff.user.id not in seen_users:
            seen_users.add(staff.user.id)
            notifs.append((staff.user, f"Duty scheduled for {first_date_str} ({shift_label}) — {pat_names}.", params))
        for role_label, member in (('Supervisor', supervisor), ('Buddy', buddy_staff), ('Driver', eff_driver)):
            if member and member.user and member.user.id not in seen_users:
                seen_users.add(member.user.id)
                notifs.append((
                    member.user,
                    f"Assigned as {role_label} for {staff.full_name} on {first_date_str} ({shift_label}).",
                    params,
                ))
        _notify_duty_members(notifs)

    return {
        'assignment': created_assignments[0],
        'assignments': created_assignments,
        'bookings': linked_bookings,
        'duty_pin': pin_obj if 'pin_obj' in locals() else None,
        'shift_hours': shift_hours,
        'total_week_hours': total_week_hours,
        'exceeds_max_hours': exceeds_max_hours,
        'warning': warning_msg,
        'is_overnight': is_overnight,
        'is_independent': is_independent,
        'shift_label': shift_label,
        'was_merged': merged_count > 0 and merged_count == len(created_assignments),
    }


def sync_remove_patient_from_duty(patient, *, staff=None, booking=None, actor=None, reason='Unassigned'):
    """
    Removes patient from matching RosterAssignment.patients without deleting the duty
    (leaving it as 'Shift only' if empty) and notifies affected duty staff.
    """
    local_tz = _get_local_tz()
    affected_assignments = set()

    if booking and booking.roster_assignment_id:
        ra = booking.roster_assignment
        ra.patients.remove(patient)
        affected_assignments.add(ra)
    elif staff:
        # Check if staff still has any other active booking for this patient on a given date
        ra_qs = RosterAssignment.objects.filter(
            Q(staff=staff) | Q(buddy_staff=staff),
            patients=patient,
        )
        for ra in ra_qs:
            # Keep if another non-cancelled, non-completed booking exists for (staff, patient) on ra.date
            has_other = Booking.objects.filter(
                Q(assigned_staff=staff) | Q(buddy=staff) | Q(buddy_staff=staff),
                patient=patient,
                scheduled_time__date=ra.date,
            ).exclude(status__in=[BookingStatus.CANCELLED, BookingStatus.COMPLETED])
            if booking:
                has_other = has_other.exclude(pk=booking.pk)
            if not has_other.exists():
                ra.patients.remove(patient)
                affected_assignments.add(ra)

    for ra in affected_assignments:
        if ra.staff:
            from staff.pin_service import end_patient_unlock_sessions, revoke_pin
            from staff.models import DutyPIN
            end_patient_unlock_sessions(ra.staff, patient, reason=reason, actor=actor)
            if ra.patients.count() == 0:
                for dp in DutyPIN.objects.filter(roster_assignment=ra, is_active=True, revoked_at__isnull=True):
                    revoke_pin(dp, actor=actor, reason=reason)
        if ra.staff and ra.staff.user:
            _notify_duty_members([(
                ra.staff.user,
                f"Duty updated for {ra.date.strftime('%b %d, %Y')}: {patient.full_name} removed ({reason}).",
                {'date': ra.date.isoformat(), 'assignment_id': ra.id},
            )])
    return list(affected_assignments)


def _duration_choice_to_timedelta(shift_duration):
    mapping = {
        '1_hour': datetime.timedelta(hours=1),
        '2_hours': datetime.timedelta(hours=2),
        '4_hours': datetime.timedelta(hours=4),
        '8_hours': datetime.timedelta(hours=8),
        '12_hours': datetime.timedelta(hours=12),
        '24_hours': datetime.timedelta(hours=24),
    }
    return mapping.get(str(shift_duration or '').strip(), datetime.timedelta(hours=4))


def _hours_to_duration_choice(hours):
    if hours <= 1.5:
        return '1_hour'
    if hours <= 3:
        return '2_hours'
    if hours <= 6:
        return '4_hours'
    if hours <= 10:
        return '8_hours'
    if hours <= 18:
        return '12_hours'
    return '24_hours'


def assign_patient_duty(
    *,
    actor,
    patient,
    staff=None,
    care_manager=None,
    update_care_manager=False,
    care_type=None,
    schedule_scope='single',
    date=None,
    start_time='08:00',
    end_time='16:00',
    repeat_days=None,
    repeat_until=None,
    weeks=1,
    supervisor=None,
    buddy_staff=None,
    driver=None,
    driver_pickup_time=None,
    transport_needed=None,
    transport_mode=None,
    transport_notes='',
    target_booking=None,
    service_type=None,
    requested_item='',
    shift_duration='',
    amount=None,
    payment_method='cash_on_delivery',
    notes='',
    is_published=True,
):
    """
    Unified patient-first duty assignment orchestration:
    - Updates Patient.assigned_care_manager when requested.
    - For LONG_TERM patients: creates/updates single, weekly, or monthly RosterAssignments + Bookings + DutyPIN.
    - For SHORT_TERM patients: assigns staff to a single-shift Booking (with care manager & transport mode).
    """
    if actor is not None and not _can_schedule_duty_user(actor):
        raise PermissionDenied('You do not have permission to assign patient duties.')

    if not patient:
        raise ValidationError({'patient_id': 'Patient is required.'})

    resolved_care_type = str(care_type or patient.care_type or CareType.SHORT_TERM).strip().upper()
    if resolved_care_type not in (CareType.LONG_TERM, CareType.SHORT_TERM):
        resolved_care_type = CareType.SHORT_TERM

    local_tz = _get_local_tz()
    if isinstance(date, str) and date.strip():
        shift_date = datetime.date.fromisoformat(date.strip()[:10])
    elif isinstance(date, datetime.date):
        shift_date = date
    else:
        shift_date = timezone.now().astimezone(local_tz).date()

    # Sync Patient.assigned_care_manager cleanly
    if update_care_manager:
        patient.assigned_care_manager = care_manager
        patient.save(update_fields=['assigned_care_manager', 'updated_at'])

    eff_cm = care_manager if update_care_manager else patient.assigned_care_manager
    cm_name = eff_cm.full_name if eff_cm else ''

    # ── BRANCH A: LONG-TERM / PERMANENT ROSTER UPDATE ─────────────────────────
    if resolved_care_type == CareType.LONG_TERM:
        if not staff:
            raise ValidationError({'staff_id': 'Staff member is required for long-term roster assignment.'})

        scope = str(schedule_scope or 'single').strip().lower()
        eff_repeat_days = None
        eff_repeat_until = None
        if scope == 'weekly':
            wk_count = max(1, min(int(weeks or 1), 4))
            eff_repeat_days = repeat_days or ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
            if isinstance(repeat_until, str) and repeat_until.strip():
                eff_repeat_until = datetime.date.fromisoformat(repeat_until.strip()[:10])
            elif isinstance(repeat_until, datetime.date):
                eff_repeat_until = repeat_until
            else:
                eff_repeat_until = shift_date + datetime.timedelta(days=7 * wk_count - 1)
        elif scope == 'monthly':
            eff_repeat_days = repeat_days or ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
            if isinstance(repeat_until, str) and repeat_until.strip():
                eff_repeat_until = datetime.date.fromisoformat(repeat_until.strip()[:10])
            elif isinstance(repeat_until, datetime.date):
                eff_repeat_until = repeat_until
            else:
                eff_repeat_until = shift_date + datetime.timedelta(days=29)

        result = schedule_staff_duty(
            actor=actor,
            staff=staff,
            patients=[patient],
            date=shift_date,
            start_time=start_time or '08:00',
            end_time=end_time or '16:00',
            supervisor=supervisor,
            buddy_staff=buddy_staff,
            driver=driver,
            driver_pickup_time=driver_pickup_time,
            transport_needed=transport_needed,
            transport_mode=transport_mode,
            transport_notes=transport_notes,
            is_published=is_published,
            repeat_days=eff_repeat_days,
            repeat_until=eff_repeat_until,
            target_booking=target_booking,
            care_type=CareType.LONG_TERM,
            notes=notes,
            exact_weekdays=bool(eff_repeat_days and eff_repeat_until),
            check_permissions=False,
        )

        update_fields = []
        if cm_name:
            update_fields.append('care_manager_name')
        for b in result['bookings']:
            b_changed = []
            if cm_name and b.care_manager_name != cm_name:
                b.care_manager_name = cm_name
                b_changed.append('care_manager_name')
            if requested_item and not b.requested_item:
                b.requested_item = requested_item
                b_changed.append('requested_item')
            if amount is not None and str(amount).strip() != '' and b.amount == 0:
                b.amount = Decimal(str(amount))
                b_changed.append('amount')
            if b_changed:
                b.save(update_fields=b_changed)

        return {
            'care_type': CareType.LONG_TERM,
            'schedule_scope': scope,
            'assignments': result['assignments'],
            'bookings': result['bookings'],
            'duty_pin': result.get('duty_pin'),
            'warning': result.get('warning'),
            'transport_mode': result['assignments'][0].transport_mode if result['assignments'] else 'none',
            'transport_needed': result['assignments'][0].transport_needed if result['assignments'] else False,
        }

    # ── BRANCH B: SHORT-TERM SHIFT / SERVICE ASSIGNMENT ───────────────────────
    if staff and not staff.is_active:
        raise ValidationError({'staff_id': f'Cannot assign inactive staff member {staff.full_name}.'})
    if staff and getattr(staff, 'lifecycle_stage', None) == 'trainee':
        raise ValidationError({'staff_id': f'Staff member {staff.full_name} is currently a Trainee and cannot be assigned.'})
    if supervisor and getattr(supervisor, 'lifecycle_stage', None) == 'trainee':
        raise ValidationError({'supervisor_id': f'Supervisor {supervisor.full_name} is currently a Trainee.'})
    if buddy_staff and getattr(buddy_staff, 'lifecycle_stage', None) == 'trainee':
        raise ValidationError({'buddy_staff_id': f'Staff member {buddy_staff.full_name} is currently a Trainee.'})

    start_t = _parse_time(start_time or '09:00')
    end_t = _parse_time(end_time) if end_time else None
    start_dt = timezone.make_aware(datetime.datetime.combine(shift_date, start_t), timezone=local_tz)
    if end_t:
        is_ov = (end_t <= start_t)
        end_dt = timezone.make_aware(
            datetime.datetime.combine(shift_date + (datetime.timedelta(days=1) if is_ov else datetime.timedelta()), end_t),
            timezone=local_tz,
        )
        hours = (end_dt - start_dt).total_seconds() / 3600.0
        eff_duration = shift_duration or _hours_to_duration_choice(hours)
    else:
        eff_duration = shift_duration or '2_hours'
        end_dt = start_dt + _duration_choice_to_timedelta(eff_duration)

    transport_info = resolve_transport_fields(
        transport_mode=transport_mode,
        transport_needed=transport_needed,
        driver=driver,
        driver_pickup_time=driver_pickup_time,
        transport_notes=transport_notes,
    )

    if staff:
        overlap_qs = Booking.objects.filter(assigned_staff=staff).exclude(status=BookingStatus.CANCELLED)
        if target_booking:
            overlap_qs = overlap_qs.exclude(pk=target_booking.pk)
        if overlap_qs.filter(scheduled_time__lt=end_dt, shift_end_time__gt=start_dt).exists():
            raise ValidationError({
                'error': f'Overlapping shift conflict: {staff.full_name} already has a booking during this window on {shift_date}.'
            })

    with transaction.atomic():
        booking = target_booking or _find_consumable_pending_booking(patient, staff.role if staff else 'nurse')
        if booking is None:
            eff_svc = service_type
            if not eff_svc:
                role = staff.role if staff else 'nurse'
                eff_svc = (
                    'doctors' if role == 'doctor' else (
                        'physiotherapy' if role == 'physio' else (
                            'psychology' if role == 'psychologist' else (
                                'nutrition' if role == 'dietician' else 'short_service'
                            )
                        )
                    )
                )
            booking = Booking(
                patient=patient,
                service_type=eff_svc,
                care_type=CareType.SHORT_TERM,
                address=patient.address or 'Home',
                diagnosis=patient.primary_diagnosis or '',
                amount=Decimal(str(amount)) if (amount is not None and str(amount).strip() != '') else Decimal('2500'),
                payment_method=payment_method or 'cash_on_delivery',
            )
        else:
            booking.care_type = CareType.SHORT_TERM
            if service_type:
                booking.service_type = service_type
            if amount is not None and str(amount).strip() != '':
                booking.amount = Decimal(str(amount))

        if requested_item:
            booking.requested_item = requested_item
        booking.scheduled_time = start_dt
        booking.shift_end_time = end_dt
        booking.shift_duration = eff_duration
        booking.assigned_staff = staff
        booking.status = BookingStatus.ASSIGNED if staff else BookingStatus.PENDING
        if staff:
            booking.assigned_on = timezone.now()
        booking.supervisor = supervisor
        booking.buddy_staff = buddy_staff
        booking.buddy = buddy_staff
        booking.driver = transport_info['driver']
        booking.driver_pickup_time = transport_info['driver_pickup_time']
        booking.driver_name = transport_info['transport_driver_name']
        booking.driver_phone = transport_info['transport_driver_phone']
        booking.transport_driver_name = transport_info['transport_driver_name']
        booking.transport_driver_phone = transport_info['transport_driver_phone']
        booking.transport_pickup_time = transport_info['transport_pickup_time']
        booking.transport_needed = transport_info['transport_needed']
        booking.transport_mode = transport_info['transport_mode']
        booking.transport_notes = transport_info['transport_notes']
        if cm_name:
            booking.care_manager_name = cm_name
        if notes:
            booking.notes = notes
        booking.roster_assignment = None
        booking.save()

        actor_name = (actor.get_full_name() or actor.username) if actor else 'System'
        AuditLog.objects.create(
            actor=actor,
            actor_name=actor_name,
            action='Patient Short-Term Duty Assigned',
            target_user=f"Patient {patient.mr_number or patient.id}",
            details=(
                f"Booking #{booking.id} ({booking.care_type}) scheduled on {shift_date.isoformat()} "
                f"for {patient.full_name}; staff={staff.full_name if staff else 'Unassigned'}; "
                f"transport={booking.transport_mode}."
            ),
        )

        notifs = []
        seen = set()
        msg_time = start_dt.astimezone(local_tz).strftime('%b %d, %Y %I:%M %p')
        for label, member in (
            ('Service shift', staff),
            ('Supervisor', supervisor),
            ('Buddy', buddy_staff),
            ('Transport driver', transport_info['driver']),
        ):
            if member and member.user and member.user.id not in seen:
                seen.add(member.user.id)
                notifs.append((
                    member.user,
                    f"{label} assigned for {patient.full_name} on {msg_time}.",
                    {'date': shift_date.isoformat(), 'booking_id': booking.id},
                ))
        _notify_duty_members(notifs)

    return {
        'care_type': CareType.SHORT_TERM,
        'schedule_scope': 'single_shift',
        'assignments': [],
        'bookings': [booking],
        'duty_pin': None,
        'warning': None,
        'transport_mode': booking.transport_mode,
        'transport_needed': booking.transport_needed,
    }


def resolve_period_bounds(start_date, period, *, repeat_days=None, end_date=None):
    """
    Resolves (start_date, period, repeat_days, end_date) into (eff_repeat_days, eff_end_date, target_dates).
    Supported periods: '1_week', '2_weeks', '3_weeks', '1_month', 'custom'.
    """
    if isinstance(start_date, str):
        start_date = datetime.date.fromisoformat(start_date.strip()[:10])
    if isinstance(end_date, str) and end_date.strip():
        end_date = datetime.date.fromisoformat(end_date.strip()[:10])
    elif not isinstance(end_date, datetime.date):
        end_date = None

    allowed = list(getattr(settings, 'DUTY_ALLOWED_PERIODS', DEFAULT_DUTY_ALLOWED_PERIODS))
    p_key = (period or '1_week').strip().lower()
    if p_key not in allowed:
        raise ValidationError({'period': f"Invalid period '{period}'. Expected one of: {', '.join(allowed)}."})

    if p_key == '1_week':
        eff_end = start_date + datetime.timedelta(days=6)
    elif p_key == '2_weeks':
        eff_end = start_date + datetime.timedelta(days=13)
    elif p_key == '3_weeks':
        eff_end = start_date + datetime.timedelta(days=20)
    elif p_key == '4_weeks':
        eff_end = start_date + datetime.timedelta(days=27)
    elif p_key == '1_month':
        eff_end = start_date + datetime.timedelta(days=29)
    else:
        if not end_date:
            raise ValidationError({'end_date': 'end_date is required when period is custom.'})
        if end_date < start_date:
            raise ValidationError({'end_date': 'end_date cannot be earlier than start_date.'})
        eff_end = end_date

    eff_days = list(repeat_days) if repeat_days else ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
    target_dates = _resolve_target_dates(start_date, repeat_days=eff_days, repeat_until=eff_end, exact_weekdays=True)
    return eff_days, eff_end, target_dates


def assign_patient_duties_bulk(
    *,
    actor,
    patient,
    staff_ids,
    shift_kind,
    start_date,
    period='1_week',
    end_date=None,
    repeat_days=None,
    start_time=None,
    end_time=None,
    care_manager=None,
    update_care_manager=False,
    supervisor=None,
    buddy_staff=None,
    driver=None,
    driver_pickup_time=None,
    transport_mode=None,
    transport_needed=None,
    transport_notes='',
    notes='',
    is_published=True,
    check_permissions=True,
):
    """
    Assigns a LONG_TERM patient to multiple staff members in separate per-staff transactions.
    Never returns a blanket success when some staff fail or are skipped.
    """
    if check_permissions and actor is not None and not _can_schedule_duty_user(actor):
        raise PermissionDenied('You do not have permission to assign staff duties.')

    if not patient:
        raise ValidationError({'error': 'Patient is required.'})

    if getattr(patient, 'care_type', None) == CareType.SHORT_TERM:
        raise ValidationError({
            'code': 'short_term_not_supported_in_bulk',
            'error': 'Bulk duty assignment is only supported for LONG_TERM patients. Use the short-term shift form instead.',
        })

    if not isinstance(staff_ids, (list, tuple)) or len(staff_ids) == 0:
        raise ValidationError({'staff_ids': 'At least one staff_id is required.'})

    # Deduplicate preserving order
    dedup_ids = []
    seen_ids = set()
    for raw_id in staff_ids:
        try:
            sid = int(raw_id)
        except (TypeError, ValueError):
            raise ValidationError({'staff_ids': f'Invalid staff_id: {raw_id}'})
        if sid not in seen_ids:
            seen_ids.add(sid)
            dedup_ids.append(sid)

    max_staff = int(getattr(settings, 'DUTY_BULK_MAX_STAFF', 20))
    if len(dedup_ids) > max_staff:
        raise ValidationError({
            'code': 'max_staff_exceeded',
            'error': f'Cannot assign more than {max_staff} staff members in a single request.',
        })

    norm_shift_kind, start_t, end_t, _ = resolve_shift_times(shift_kind, start_time=start_time, end_time=end_time)

    if isinstance(start_date, str):
        shift_start = datetime.date.fromisoformat(start_date.strip()[:10])
    elif isinstance(start_date, datetime.date):
        shift_start = start_date
    else:
        shift_start = timezone.now().astimezone(_get_local_tz()).date()

    eff_repeat_days, eff_end_date, _ = resolve_period_bounds(
        shift_start, period, repeat_days=repeat_days, end_date=end_date
    )

    if update_care_manager:
        if care_manager and getattr(care_manager, 'lifecycle_stage', None) == 'trainee':
            raise ValidationError({'care_manager_id': f'Staff member {care_manager.full_name} is a Trainee and cannot be Care Manager.'})
        if patient.assigned_care_manager_id != (care_manager.id if care_manager else None):
            patient.assigned_care_manager = care_manager
            patient.save(update_fields=['assigned_care_manager'])

    staff_map = {
        s.id: s for s in StaffMember.objects.select_related('user').filter(pk__in=dedup_ids)
    }

    results = []
    counts = {'created': 0, 'merged': 0, 'skipped': 0, 'error': 0}

    for sid in dedup_ids:
        member = staff_map.get(sid)
        if not member:
            counts['error'] += 1
            results.append({
                'staff_id': sid,
                'staff_name': '',
                'status': 'error',
                'code': 'staff_not_found',
                'message': f'Staff member #{sid} not found.',
                'duty_id': None,
                'assignment_ids': [],
                'booking_ids': [],
                'duty_pin_id': None,
                'warning': None,
            })
            continue

        if not member.is_active:
            counts['error'] += 1
            results.append({
                'staff_id': sid,
                'staff_name': member.full_name,
                'status': 'error',
                'code': 'staff_inactive',
                'message': f'{member.full_name} is inactive and cannot be assigned.',
                'duty_id': None,
                'assignment_ids': [],
                'booking_ids': [],
                'duty_pin_id': None,
                'warning': None,
            })
            continue

        if getattr(member, 'lifecycle_stage', None) in ('trainee', 'probation') and not (supervisor or buddy_staff):
            counts['skipped'] += 1
            results.append({
                'staff_id': sid,
                'staff_name': member.full_name,
                'status': 'skipped',
                'code': 'supervisor_required',
                'message': f'{member.full_name} ({member.get_lifecycle_stage_display()}) requires a supervisor or buddy staff to be assigned.',
                'duty_id': None,
                'assignment_ids': [],
                'booking_ids': [],
                'duty_pin_id': None,
                'warning': None,
            })
            continue

        try:
            res = schedule_staff_duty(
                actor=actor,
                staff=member,
                patients=[patient],
                date=shift_start,
                start_time=start_t,
                end_time=end_t,
                supervisor=supervisor,
                buddy_staff=buddy_staff,
                driver=driver,
                driver_pickup_time=driver_pickup_time,
                transport_needed=transport_needed,
                transport_mode=transport_mode,
                transport_notes=transport_notes,
                is_published=is_published,
                repeat_days=eff_repeat_days,
                repeat_until=eff_end_date,
                care_type=CareType.LONG_TERM,
                notes=notes,
                exact_weekdays=True,
                check_permissions=False,
                shift_kind=norm_shift_kind,
                refuse_different_window_overwrite=True,
                allow_supervised_trainee=bool(supervisor or buddy_staff),
            )
            item_status = 'merged' if res.get('was_merged') else 'created'
            counts[item_status] += 1
            results.append({
                'staff_id': sid,
                'staff_name': member.full_name,
                'status': item_status,
                'code': item_status,
                'message': (
                    f"Merged {patient.full_name} into existing shift for {member.full_name}."
                    if item_status == 'merged'
                    else f"Assigned {len(res['assignments'])} shift(s) for {member.full_name}."
                ),
                'duty_id': res['assignment'].id if res.get('assignment') else None,
                'assignment_ids': [a.id for a in res.get('assignments', [])],
                'booking_ids': [b.id for b in res.get('bookings', [])],
                'duty_pin_id': res['duty_pin'].id if res.get('duty_pin') else None,
                'warning': res.get('warning'),
            })
        except ValidationError as exc:
            detail = exc.detail
            if isinstance(detail, dict):
                err_code = str(detail.get('code') or 'validation_error')
                err_msg = str(detail.get('error') or detail.get('detail') or detail)
            elif isinstance(detail, list):
                err_code = 'validation_error'
                err_msg = str(detail[0])
            else:
                err_code = 'validation_error'
                err_msg = str(detail)

            if err_code in ('staff_has_other_shift_that_day', 'booking_overlap', 'roster_overlap'):
                item_status = 'skipped'
            else:
                item_status = 'error'
            counts[item_status] += 1
            results.append({
                'staff_id': sid,
                'staff_name': member.full_name,
                'status': item_status,
                'code': err_code,
                'message': err_msg,
                'duty_id': None,
                'assignment_ids': [],
                'booking_ids': [],
                'duty_pin_id': None,
                'warning': None,
            })

    return {
        'patient_id': patient.id,
        'shift_kind': norm_shift_kind,
        'period': period,
        'results': results,
        'summary': {
            'total': len(results),
            'created': counts['created'],
            'merged': counts['merged'],
            'skipped': counts['skipped'],
            'error': counts['error'],
            'all_succeeded': (counts['skipped'] == 0 and counts['error'] == 0),
        },
    }


def get_staff_availability(*, date_from, date_to, shift_kind, repeat_days=None):
    """
    Read-only availability check per active clinical staff across [date_from, date_to]
    for a given shift_kind, using the exact same conflict logic as schedule_staff_duty.
    Returns patient initials ONLY for privacy.
    """
    if isinstance(date_from, str):
        date_from = datetime.date.fromisoformat(date_from.strip()[:10])
    if isinstance(date_to, str):
        date_to = datetime.date.fromisoformat(date_to.strip()[:10])
    if date_to < date_from:
        raise ValidationError({'date_to': 'date_to cannot be earlier than date_from.'})

    norm_shift_kind, start_t, end_t, _ = resolve_shift_times(shift_kind)
    eff_days = list(repeat_days) if repeat_days else ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
    target_dates = _resolve_target_dates(date_from, repeat_days=eff_days, repeat_until=date_to, exact_weekdays=True)
    local_tz = _get_local_tz()

    clinical_staff = list(
        StaffMember.objects.filter(is_active=True, role__in=CLINICAL_DUTY_ROLES).order_by('role', 'first_name', 'last_name')
    )

    staff_availability = []
    for member in clinical_staff:
        member_conflicts = []
        for shift_date in target_dates:
            res = find_staff_duty_conflicts(
                member,
                shift_date,
                start_t,
                end_t,
                shift_kind=norm_shift_kind,
                is_published=True,
                refuse_different_window_overwrite=True,
                local_tz=local_tz,
            )
            for c in res['conflicts']:
                member_conflicts.append({
                    'date': c['date'],
                    'window': c['window'],
                    'code': c['code'],
                    'patient_initials': c['patient_initials'],
                })
        staff_availability.append({
            'staff_id': member.id,
            'available': len(member_conflicts) == 0,
            'conflicts': member_conflicts,
        })

    return {
        'date_from': date_from.isoformat(),
        'date_to': date_to.isoformat(),
        'shift_kind': norm_shift_kind,
        'dates_checked': len(target_dates),
        'staff': staff_availability,
    }


