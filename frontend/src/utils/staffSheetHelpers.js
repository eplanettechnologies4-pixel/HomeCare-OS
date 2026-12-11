/**
 * Pure helpers for the shared Excel-like StaffSheet component:
 * - Role-ordered grouping (clinical roles first, then operational/admin roles)
 * - Tomorrow / Next Monday start-date helpers
 * - Shift-click range selection
 * - Grouping ticked rows by identical (patient, shift, period, days, start) for bulk API calls
 * - UTF-8 BOM CSV builder for Excel
 */
import {
  WEEKDAY_KEYS,
  parseIsoDateUTC,
  formatIsoDateUTC,
  addDaysUTC,
  computePeriodEndDate,
} from './dutyScheduleHelpers.js';

export const SHEET_ROLE_ORDER = [
  { key: 'doctor', label: 'Doctors', clinical: true },
  { key: 'nurse', label: 'Nurses', clinical: true },
  { key: 'physio', label: 'Physiotherapists', clinical: true },
  { key: 'speech', label: 'Speech Therapists', clinical: true },
  { key: 'psychologist', label: 'Psychologists', clinical: true },
  { key: 'dietician', label: 'Dieticians', clinical: true },
  { key: 'care_manager', label: 'Care Managers', clinical: false },
  { key: 'branch_manager', label: 'Branch Managers', clinical: false },
  { key: 'admin', label: 'Admins', clinical: false },
  { key: 'super_admin', label: 'Super Admins', clinical: false },
  { key: 'accountant', label: 'Accountants', clinical: false },
  { key: 'crm_executive', label: 'CRM Executives', clinical: false },
  { key: 'pharmacy', label: 'Pharmacy', clinical: false },
  { key: 'lab_tech', label: 'Lab Technicians', clinical: false },
  { key: 'delivery_rider', label: 'Delivery Riders', clinical: false },
  { key: 'other', label: 'Other Staff', clinical: false },
];

export const START_PRESET_OPTIONS = [
  { key: 'today', label: 'Today' },
  { key: 'tomorrow', label: 'Tomorrow' },
  { key: 'next_monday', label: 'Next Monday' },
  { key: 'pick_date', label: 'Pick a date' },
];

export function normalizeSheetRoleKey(rawRole) {
  const r = String(rawRole || '').trim().toLowerCase();
  if (r === 'physiotherapist') return 'physio';
  if (r === 'speech_therapist') return 'speech';
  if (r === 'psychotherapist') return 'psychologist';
  if (r === 'nutritionist') return 'dietician';
  if (SHEET_ROLE_ORDER.some((g) => g.key === r)) return r;
  return 'other';
}

/**
 * Groups staff rows in the exact owner order:
 * doctor, nurse, physio, speech, psychologist, dietician, then all other roles.
 */
export function groupStaffByRoleForSheet(staffList = [], { clinicalOnly = false } = {}) {
  const buckets = new Map();
  for (const def of SHEET_ROLE_ORDER) {
    if (clinicalOnly && !def.clinical) continue;
    buckets.set(def.key, []);
  }

  for (const member of staffList || []) {
    const key = normalizeSheetRoleKey(member?.role);
    if (!buckets.has(key)) continue;
    buckets.get(key).push(member);
  }

  const groups = [];
  for (const def of SHEET_ROLE_ORDER) {
    if (!buckets.has(def.key)) continue;
    const members = buckets.get(def.key);
    if (members.length > 0) {
      groups.push({
        key: def.key,
        label: def.label,
        clinical: def.clinical,
        count: members.length,
        members,
      });
    }
  }
  return groups;
}

export function getTomorrowIso(referenceIsoDate) {
  const dt = parseIsoDateUTC(referenceIsoDate);
  if (!dt) return '';
  return formatIsoDateUTC(addDaysUTC(dt, 1));
}

export function getNextMondayIso(referenceIsoDate) {
  const dt = parseIsoDateUTC(referenceIsoDate);
  if (!dt) return '';
  // JS UTC day: 0 = Sun, 1 = Mon, ..., 6 = Sat. Always strictly after reference date.
  const dow = dt.getUTCDay();
  const daysUntilMonday = dow === 0 ? 1 : 8 - dow;
  return formatIsoDateUTC(addDaysUTC(dt, daysUntilMonday));
}

export function resolveStartPresetDate(preset, referenceIsoDate, customStartIsoDate = '') {
  if (preset === 'tomorrow') return getTomorrowIso(referenceIsoDate);
  if (preset === 'next_monday') return getNextMondayIso(referenceIsoDate);
  if (preset === 'pick_date') {
    const custom = parseIsoDateUTC(customStartIsoDate);
    return custom ? formatIsoDateUTC(custom) : referenceIsoDate;
  }
  return referenceIsoDate;
}

export function canonicalizeWeekdays(days = WEEKDAY_KEYS) {
  const set = new Set(
    (Array.isArray(days) ? days : [])
      .map((d) => String(d).trim().toLowerCase().slice(0, 3))
      .filter((d) => WEEKDAY_KEYS.includes(d))
  );
  return WEEKDAY_KEYS.filter((k) => set.has(k));
}

/**
 * Shift-click range selection across visible ordered IDs.
 */
export function computeShiftRangeSelection(
  orderedVisibleIds,
  currentSelectedIds,
  anchorId,
  clickedId,
  shouldSelect = true,
  maxCap = Infinity,
) {
  const ordered = (orderedVisibleIds || []).map(Number);
  const selected = new Set((currentSelectedIds || []).map(Number));
  const aIdx = ordered.indexOf(Number(anchorId));
  const cIdx = ordered.indexOf(Number(clickedId));

  if (aIdx === -1 || cIdx === -1) {
    if (shouldSelect) {
      if (selected.size < maxCap) selected.add(Number(clickedId));
    } else {
      selected.delete(Number(clickedId));
    }
    return Array.from(selected);
  }

  const [lo, hi] = aIdx <= cIdx ? [aIdx, cIdx] : [cIdx, aIdx];
  for (let i = lo; i <= hi; i += 1) {
    const id = ordered[i];
    if (shouldSelect) {
      if (selected.size < maxCap) selected.add(id);
    } else {
      selected.delete(id);
    }
  }
  return Array.from(selected);
}

/**
 * Groups ticked staff rows by identical (patientId, shiftKind, period, days, startDate, endDate)
 * and splits any group exceeding maxStaffPerCall (20) into valid batch payloads.
 */
export function groupRowsForBulkAssign(
  rows = [],
  { referenceIsoDate, defaultPatientId = null, maxStaffPerCall = 20 } = {},
) {
  const groupMap = new Map();
  const invalidRows = [];

  for (const row of rows || []) {
    const staffId = Number(row.staffId);
    const patientId = row.patientId ? Number(row.patientId) : (defaultPatientId ? Number(defaultPatientId) : null);
    if (!patientId) {
      invalidRows.push({ staffId, code: 'patient_required', message: 'Select a patient first.' });
      continue;
    }

    const shiftKind = String(row.shiftKind || 'morning').toLowerCase();
    const period = String(row.period || '1_week').toLowerCase();
    const days = canonicalizeWeekdays(row.repeatDays);
    if (days.length === 0) {
      invalidRows.push({ staffId, code: 'days_required', message: 'Select at least one weekday.' });
      continue;
    }

    const startDate = resolveStartPresetDate(
      row.startPreset || 'today',
      referenceIsoDate,
      row.customStartDate || '',
    );
    if (!startDate) {
      invalidRows.push({ staffId, code: 'start_date_required', message: 'Valid start date is required.' });
      continue;
    }

    const endDate = computePeriodEndDate(startDate, period, row.customEndDate || '');
    if (!endDate || endDate < startDate) {
      invalidRows.push({
        staffId,
        code: 'invalid_end_date',
        message: period === 'custom' ? 'Pick a valid custom end date (>= start date).' : 'Invalid period end date.',
      });
      continue;
    }

    const sig = `${patientId}|${shiftKind}|${period}|${startDate}|${endDate}|${days.join(',')}`;
    if (!groupMap.has(sig)) {
      groupMap.set(sig, {
        signature: sig,
        patientId,
        shiftKind,
        period,
        startDate,
        endDate: period === 'custom' ? endDate : null,
        resolvedEndDate: endDate,
        repeatDays: days,
        staffIds: [],
      });
    }
    const bucket = groupMap.get(sig);
    if (!bucket.staffIds.includes(staffId)) {
      bucket.staffIds.push(staffId);
    }
  }

  // Split any bucket larger than maxStaffPerCall into chunks of maxStaffPerCall
  const batches = [];
  for (const bucket of groupMap.values()) {
    for (let i = 0; i < bucket.staffIds.length; i += maxStaffPerCall) {
      batches.push({
        ...bucket,
        staffIds: bucket.staffIds.slice(i, i + maxStaffPerCall),
      });
    }
  }

  return { batches, invalidRows };
}

export function escapeCsvCell(raw) {
  if (raw === null || raw === undefined) return '';
  const str = String(raw);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Builds a UTF-8 CSV string prefixed with a UTF-8 BOM (\uFEFF) so Microsoft Excel
 * opens non-ASCII characters and columns cleanly without garbling.
 */
export function buildUtf8BomCsv(headers = [], rows = []) {
  const headerLine = headers.map(escapeCsvCell).join(',');
  const bodyLines = (rows || []).map((cols) => (cols || []).map(escapeCsvCell).join(','));
  return `\uFEFF${[headerLine, ...bodyLines].join('\r\n')}`;
}

const CLINICAL_ROLE_KEYS = new Set([
  'doctor',
  'nurse',
  'physio',
  'speech',
  'psychologist',
  'dietician',
]);

/**
 * Filters patients to LONG_TERM only, matches search (name, MR#, phone, area, address),
 * and sorts recently used patient IDs first in MRU order.
 */
export function filterAndSortLongTermPatients(patients = [], search = '', recentIds = []) {
  const ltOnly = (Array.isArray(patients) ? patients : []).filter(
    (p) => String(p?.care_type || '').trim().toUpperCase() === 'LONG_TERM'
  );
  const q = String(search || '').trim().toLowerCase();
  const matched = q
    ? ltOnly.filter((p) => {
        const hay = [
          p.full_name,
          p.first_name,
          p.last_name,
          p.mr_number,
          p.phone,
          p.area_city,
          p.address,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      })
    : ltOnly;

  const recList = Array.isArray(recentIds) ? recentIds.map(Number) : [];
  if (recList.length === 0) return matched;

  const rank = new Map();
  recList.forEach((id, idx) => {
    if (!rank.has(id)) rank.set(id, idx);
  });

  return [...matched].sort((a, b) => {
    const rA = rank.has(Number(a.id)) ? rank.get(Number(a.id)) : Number.MAX_SAFE_INTEGER;
    const rB = rank.has(Number(b.id)) ? rank.get(Number(b.id)) : Number.MAX_SAFE_INTEGER;
    if (rA !== rB) return rA - rB;
    return 0;
  });
}

/**
 * Role-based visibility of controls & row actions on the unified Staff Sheet.
 * super_admin, admin, branch_manager manage; care_manager is read-only.
 */
export function getStaffSheetActionVisibility(role, member = {}) {
  const isAdminOrSuper = role === 'super_admin' || role === 'admin';
  const canManage = isAdminOrSuper || role === 'branch_manager';
  const isCareManager = role === 'care_manager';
  const roleKey = normalizeSheetRoleKey(member?.role);
  const isClinical = CLINICAL_ROLE_KEYS.has(roleKey);
  const isActive = member?.is_active !== false;

  return {
    isAdminOrSuper,
    canManage,
    isReadOnly: isCareManager || !canManage,
    canAddStaff: isAdminOrSuper,
    canSetStage: isAdminOrSuper,
    canAssign: canManage && isActive && isClinical,
    canView: canManage || isCareManager,
    canEdit: canManage,
    canDetails: canManage || isCareManager,
    canDetailsMutate: canManage,
    canRegenerateCode: isAdminOrSuper,
    canToggleActive: isAdminOrSuper,
    canMoreMenu: isAdminOrSuper,
  };
}

/**
 * Computes percentage (0..100) of optional Long-Term admission fields populated on a Patient record.
 */
export function computePatientProfileCompleteness(p = {}) {
  if (!p || typeof p !== 'object') return 0;
  const checks = [
    Boolean(p.date_of_birth || p.age),
    Boolean(String(p.national_id || '').trim()),
    Boolean(String(p.email || '').trim()),
    Boolean(String(p.area_city || '').trim()),
    Boolean(String(p.emergency_contact_name || '').trim()),
    Boolean(String(p.emergency_contact_phone || '').trim()),
    Boolean(String(p.emergency_contact_relation || '').trim()),
    Boolean(p.admission_date),
    Boolean(p.expected_end_date),
    Boolean(String(p.referring_doctor || '').trim()),
    Boolean(p.nurses_needed),
    Boolean(p.required_shift),
    Boolean(String(p.services_needed || '').trim()),
    Boolean(p.assigned_care_manager),
    Boolean(p.default_supervisor),
    Boolean(p.default_driver || (p.default_transport_mode && p.default_transport_mode !== 'none')),
    Boolean(String(p.special_instructions || '').trim()),
  ];
  const filled = checks.filter(Boolean).length;
  return Math.round((filled / checks.length) * 100);
}


