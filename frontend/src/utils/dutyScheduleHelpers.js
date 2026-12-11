/**
 * Pure date, period, weekday, preview, and cap helpers for Assign Duty.
 * Keep framework-free so Node tests can import and verify directly.
 */

export const WEEKDAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export const WEEKDAY_OPTIONS = [
  { key: 'mon', label: 'Mon', jsDay: 1 },
  { key: 'tue', label: 'Tue', jsDay: 2 },
  { key: 'wed', label: 'Wed', jsDay: 3 },
  { key: 'thu', label: 'Thu', jsDay: 4 },
  { key: 'fri', label: 'Fri', jsDay: 5 },
  { key: 'sat', label: 'Sat', jsDay: 6 },
  { key: 'sun', label: 'Sun', jsDay: 0 },
];

export const PERIOD_OPTIONS = [
  { key: '1_week', label: '1 Week', days: 7 },
  { key: '2_weeks', label: '2 Weeks', days: 14 },
  { key: '3_weeks', label: '3 Weeks', days: 21 },
  { key: '4_weeks', label: '4 Weeks', days: 28 },
  { key: '1_month', label: '1 Month', days: 30 },
  { key: 'custom', label: 'Custom', days: null },
];

export const CLINICAL_ROLE_GROUPS = [
  { key: 'doctor', label: 'Doctors' },
  { key: 'nurse', label: 'Nurses' },
  { key: 'physio', label: 'Physio' },
  { key: 'speech', label: 'Speech' },
  { key: 'psychologist', label: 'Psychologist' },
  { key: 'dietician', label: 'Dietician' },
];

const JS_DAY_TO_KEY = {
  0: 'sun',
  1: 'mon',
  2: 'tue',
  3: 'wed',
  4: 'thu',
  5: 'fri',
  6: 'sat',
};

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function parseIsoDateUTC(isoStr) {
  if (!isoStr || typeof isoStr !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoStr.trim().slice(0, 10));
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]) - 1;
  const d = Number(match[3]);
  const dt = new Date(Date.UTC(y, m, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m || dt.getUTCDate() !== d) return null;
  return dt;
}

export function formatIsoDateUTC(dt) {
  if (!dt) return '';
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysUTC(dt, days) {
  return new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate() + days));
}

export function formatShortHumanDate(isoStr) {
  const dt = parseIsoDateUTC(isoStr);
  if (!dt) return isoStr || '';
  return `${SHORT_DAYS[dt.getUTCDay()]} ${dt.getUTCDate()} ${SHORT_MONTHS[dt.getUTCMonth()]}`;
}

export function computePeriodEndDate(startDateStr, period = '1_week', customEndDateStr = '') {
  const startDt = parseIsoDateUTC(startDateStr);
  if (!startDt) return '';
  if (period === '1_week') return formatIsoDateUTC(addDaysUTC(startDt, 6));
  if (period === '2_weeks') return formatIsoDateUTC(addDaysUTC(startDt, 13));
  if (period === '3_weeks') return formatIsoDateUTC(addDaysUTC(startDt, 20));
  if (period === '4_weeks') return formatIsoDateUTC(addDaysUTC(startDt, 27));
  if (period === '1_month') return formatIsoDateUTC(addDaysUTC(startDt, 29));
  if (period === 'custom') {
    const customDt = parseIsoDateUTC(customEndDateStr);
    return customDt ? formatIsoDateUTC(customDt) : '';
  }
  return formatIsoDateUTC(addDaysUTC(startDt, 6));
}

export function resolvePeriodDateList(
  startDateStr,
  period = '1_week',
  repeatDays = WEEKDAY_KEYS,
  customEndDateStr = '',
  maxDates = 60,
) {
  const startDt = parseIsoDateUTC(startDateStr);
  if (!startDt) {
    return { dates: [], endDate: '', capped: false, error: 'Start date is required.' };
  }
  const endStr = computePeriodEndDate(startDateStr, period, customEndDateStr);
  const endDt = parseIsoDateUTC(endStr);
  if (!endDt) {
    return { dates: [], endDate: '', capped: false, error: 'End date is required for custom period.' };
  }
  if (endDt.getTime() < startDt.getTime()) {
    return { dates: [], endDate: endStr, capped: false, error: 'End date cannot be earlier than start date.' };
  }

  const normalizedDays = new Set(
    (Array.isArray(repeatDays) ? repeatDays : [])
      .map((d) => String(d).trim().toLowerCase().slice(0, 3))
      .filter((d) => WEEKDAY_KEYS.includes(d)),
  );
  if (normalizedDays.size === 0) {
    return { dates: [], endDate: endStr, capped: false, error: 'Select at least one day of the week.' };
  }

  const dates = [];
  let capped = false;
  let cur = startDt;
  while (cur.getTime() <= endDt.getTime()) {
    const key = JS_DAY_TO_KEY[cur.getUTCDay()];
    if (normalizedDays.has(key)) {
      if (dates.length >= maxDates) {
        capped = true;
        break;
      }
      dates.push(formatIsoDateUTC(cur));
    }
    cur = addDaysUTC(cur, 1);
  }

  return { dates, endDate: endStr, capped, error: '' };
}

export function formatDutyPreview(
  startDateStr,
  period = '1_week',
  repeatDays = WEEKDAY_KEYS,
  customEndDateStr = '',
  shiftLabel = 'Morning',
  maxDates = 60,
) {
  const { dates, capped, error } = resolvePeriodDateList(
    startDateStr,
    period,
    repeatDays,
    customEndDateStr,
    maxDates,
  );
  if (error) return error;
  if (dates.length === 0) return `No matching days in selected range, ${shiftLabel}`;
  const first = formatShortHumanDate(dates[0]);
  const last = formatShortHumanDate(dates[dates.length - 1]);
  const dayWord = dates.length === 1 ? '1 day' : `${dates.length} days`;
  const rangePart = dates.length === 1 ? first : `${first} to ${last}`;
  const capSuffix = capped ? ` (capped at ${maxDates})` : '';
  return `${rangePart}, ${dayWord}, ${shiftLabel}${capSuffix}`;
}

export function checkBulkSelectionCap(selectedIds, maxStaff = 20) {
  const unique = Array.from(new Set((selectedIds || []).map(Number).filter((n) => !Number.isNaN(n))));
  const count = unique.length;
  const allowed = count <= maxStaff;
  const remaining = Math.max(0, maxStaff - count);
  return {
    allowed,
    count,
    maxStaff,
    remaining,
    message: allowed ? '' : `You can select at most ${maxStaff} staff members per assignment.`,
  };
}

export function normalizeClinicalRoleGroup(role) {
  const r = String(role || '').toLowerCase();
  if (r === 'doctor') return 'doctor';
  if (r === 'nurse') return 'nurse';
  if (r === 'physio' || r === 'physiotherapist') return 'physio';
  if (r === 'speech' || r === 'speech_therapist') return 'speech';
  if (r === 'psychologist' || r === 'psychotherapist') return 'psychologist';
  if (r === 'dietician' || r === 'nutritionist') return 'dietician';
  return null;
}

export function getLifecycleStageDisplay(lifecycleStage) {
  if (lifecycleStage === 'trainee') return { label: 'Trainee', tone: 'amber', needsSupervisor: true };
  if (lifecycleStage === 'probation') return { label: 'Probation', tone: 'purple', needsSupervisor: true };
  if (lifecycleStage === 'active') return { label: 'Senior', tone: 'green', needsSupervisor: false };
  return { label: 'Not reviewed', tone: 'grey', needsSupervisor: false };
}
