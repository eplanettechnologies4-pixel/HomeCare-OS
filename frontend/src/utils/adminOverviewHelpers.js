/**
 * Helpers for the Admin / Super Admin Overview, Pharmacy Daily Report,
 * service-type classification labels, and map markers.
 */

export const KARACHI_TIMEZONE = 'Asia/Karachi';

export function formatPKR(value) {
  if (value === null || value === undefined || value === '') {
    return 'Not available';
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return 'Not available';
  }
  const absFormatted = Math.round(Math.abs(num)).toLocaleString('en-US');
  return num < 0 ? `-PKR ${absFormatted}` : `PKR ${absFormatted}`;
}

export function getKarachiTodayISO(now = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: KARACHI_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return new Date(now.getTime() + 5 * 3600 * 1000).toISOString().slice(0, 10);
  }
}

export function formatKarachiTime(isoString) {
  if (!isoString) return '—';
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: KARACHI_TIMEZONE,
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(dt);
  } catch {
    return dt.toTimeString().slice(0, 5);
  }
}

export function getPatientInitials(visitOrName) {
  if (!visitOrName) return '—';
  if (typeof visitOrName === 'object') {
    const pre = String(visitOrName.patient_initials || '').trim();
    if (pre) return pre;
    return getPatientInitials(visitOrName.patient_name || '');
  }
  const parts = String(visitOrName)
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '—';
  return parts.map((p) => `${p[0].toUpperCase()}.`).join(' ');
}

export function isLongTermVisit(visit) {
  if (!visit) return false;
  const careType = String(visit.care_type || '').trim().toUpperCase();
  if (careType === 'LONG_TERM') return true;
  if (careType === 'SHORT_TERM') return false;
  const svc = String(visit.service_type || '').trim().toLowerCase();
  const freq = String(visit.shift_frequency || '').trim().toLowerCase();
  return svc === 'long_term' || svc === 'long_term_admission' || freq === 'monthly';
}

export function getServiceCategoryLabel(visit) {
  return isLongTermVisit(visit) ? 'Long term' : 'Short term service';
}

export function computeNetRevenue({ homecareCollected, pharmacySales, pharmacyExpense }) {
  const hc = Number(homecareCollected);
  const ps = Number(pharmacySales);
  const pe = Number(pharmacyExpense);
  if (![hc, ps, pe].every(Number.isFinite)) {
    return null;
  }
  return hc + ps - pe;
}

export function selectMapProvider(googleMapsApiKey, googleLoadFailed = false) {
  const trimmed = String(googleMapsApiKey || '').trim();
  if (!trimmed || googleLoadFailed) {
    return 'leaflet';
  }
  return 'google';
}

export function getKarachiYesterdayISO(todayKarachiISO) {
  const base = String(todayKarachiISO || getKarachiTodayISO()).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base)) return '';
  const dt = new Date(`${base}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

export function canPharmacyUserEditReport(reportDateStr, todayKarachiISO = getKarachiTodayISO()) {
  const d = String(reportDateStr || '').slice(0, 10);
  const today = String(todayKarachiISO || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) {
    return false;
  }
  const yesterday = getKarachiYesterdayISO(today);
  return d === today || d === yesterday;
}

export function buildSideBySidePharmacyRows(pharmacies = [], reports = []) {
  const dateMap = new Map();
  reports.forEach((rep) => {
    const d = rep?.report_date;
    if (!d) return;
    if (!dateMap.has(d)) {
      dateMap.set(d, {});
    }
    dateMap.get(d)[rep.pharmacy] = rep;
  });

  const sortedDates = Array.from(dateMap.keys()).sort((a, b) => b.localeCompare(a));
  return sortedDates.map((date) => {
    const byPharmacyId = dateMap.get(date);
    let totalSales = 0;
    let totalExpense = 0;
    pharmacies.forEach((ph) => {
      const r = byPharmacyId[ph.id];
      if (r) {
        totalSales += Number(r.daily_sales) || 0;
        totalExpense += Number(r.daily_expense) || 0;
      }
    });
    return {
      date,
      byPharmacyId,
      totalSales,
      totalExpense,
      totalNet: totalSales - totalExpense,
    };
  });
}

function addDaysISO(isoDate, deltaDays) {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

export function getDefaultPharmacyReportRange(group = 'day', todayKarachiISO = getKarachiTodayISO()) {
  const to = String(todayKarachiISO || getKarachiTodayISO()).slice(0, 10);
  if (group === 'day') {
    return { from: addDaysISO(to, -29), to };
  }
  if (group === 'week') {
    const dt = new Date(`${to}T00:00:00Z`);
    const mondayOffset = (dt.getUTCDay() + 6) % 7;
    const currentMonday = addDaysISO(to, -mondayOffset);
    return { from: addDaysISO(currentMonday, -77), to }; // 12 weeks incl. current week
  }
  if (group === 'month') {
    const [yStr, mStr] = to.split('-');
    let year = Number(yStr);
    let month = Number(mStr) - 11;
    while (month <= 0) {
      month += 12;
      year -= 1;
    }
    return { from: `${year}-${String(month).padStart(2, '0')}-01`, to };
  }
  return { from: '', to };
}

export function formatDaysSubmittedRatio(daysSubmitted, daysExpected) {
  const sub = Number(daysSubmitted) || 0;
  const exp = Number(daysExpected) || 0;
  return `${sub} of ${exp} days`;
}

export function isPharmacyBucketSubmitted(cell, group) {
  if (!cell) return false;
  if (group === 'day') return Boolean(cell.submitted);
  return true;
}

function csvEscape(val) {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildPharmacySummaryCsv(summary) {
  if (!summary || !Array.isArray(summary.pharmacies) || !Array.isArray(summary.buckets)) {
    return '';
  }
  const group = summary.group || 'day';
  const pharmacies = summary.pharmacies;

  const headers = ['Period'];
  pharmacies.forEach((ph) => {
    headers.push(
      `${ph.name} Sales (PKR)`,
      `${ph.name} Expense (PKR)`,
      `${ph.name} Net (PKR)`,
      group === 'day' ? `${ph.name} Status` : `${ph.name} Submitted Days`,
    );
  });
  headers.push('Combined Sales (PKR)', 'Combined Expense (PKR)', 'Combined Net (PKR)');

  const lines = [headers.map(csvEscape).join(',')];

  summary.buckets.forEach((bucket) => {
    const row = [bucket.label || bucket.period];
    pharmacies.forEach((ph) => {
      const cell = bucket.by_pharmacy?.[String(ph.id)];
      if (group === 'day' && !cell?.submitted) {
        row.push('Not submitted', 'Not submitted', 'Not submitted', 'Not submitted');
      } else {
        row.push(
          cell?.sales ?? '0.00',
          cell?.expense ?? '0.00',
          cell?.net ?? '0.00',
          group === 'day'
            ? 'Submitted'
            : formatDaysSubmittedRatio(cell?.days_submitted ?? 0, cell?.days_expected ?? bucket.days_expected),
        );
      }
    });
    row.push(
      bucket.combined?.sales ?? '0.00',
      bucket.combined?.expense ?? '0.00',
      bucket.combined?.net ?? '0.00',
    );
    lines.push(row.map(csvEscape).join(','));
  });

  return lines.join('\r\n');
}

export function getOverviewBoxTarget(boxKey, subKey = null) {
  switch (boxKey) {
    case 'admitted_patients':
      return { page: 'patients', patientsTab: 'LONG_TERM' };
    case 'short_term_and_visits': {
      const period = ['today', '7d', '30d', 'all'].includes(subKey) ? subKey : 'all';
      return { page: 'patients', patientsTab: 'SHORT_TERM', shortTermPeriod: period };
    }
    case 'pharmacy':
      return { page: 'pharmacy-reports' };
    case 'equipment_rentals':
      return { page: 'equipment', equipmentStatusFilter: 'currently_rented' };
    case 'revenue':
      return { page: 'billing' };
    case 'lab':
      return { page: 'lab-orders', labStatusFilter: 'pending_all' };
    case 'crm':
      return { page: 'crm' };
    case 'map':
      return { page: 'live-tracking' };
    default:
      return { page: 'overview' };
  }
}

export function isLongTermPatientRecord(patient) {
  if (!patient) return false;
  return String(patient.care_type || '').trim().toUpperCase() === 'LONG_TERM';
}

export function isShortTermBookingRow(booking) {
  if (!booking) return false;
  const ct = String(booking.care_type || '').trim().toUpperCase();
  if (ct === 'LONG_TERM') return false;
  if (ct === 'SHORT_TERM') return true;
  return !isLongTermVisit(booking);
}

export function filterPatientsByCareTab(patients = [], careTab = 'LONG_TERM', search = '') {
  if (!Array.isArray(patients)) return [];
  const base = careTab === 'LONG_TERM'
    ? patients.filter((p) => isLongTermPatientRecord(p))
    : patients.filter((p) => !isLongTermPatientRecord(p));
  const q = String(search || '').trim().toLowerCase();
  if (!q) return base;
  return base.filter((p) => {
    const hay = [
      p.full_name,
      p.first_name,
      p.last_name,
      p.mr_number,
      p.primary_diagnosis,
      p.phone,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });
}

export function filterPatientFileDirectory(patients = []) {
  if (!Array.isArray(patients)) return [];
  return patients.filter((p) => isLongTermPatientRecord(p));
}

export function filterShortTermServiceRows(
  bookings = [],
  { period = 'all', status = '', search = '', now = new Date() } = {},
) {
  if (!Array.isArray(bookings)) return [];
  const todayISO = getKarachiTodayISO(now);
  const startISO =
    period === 'today'
      ? todayISO
      : period === '7d'
      ? addDaysISO(todayISO, -6)
      : period === '30d'
      ? addDaysISO(todayISO, -29)
      : '';
  const q = String(search || '').trim().toLowerCase();
  const rawStatus = String(status || '').trim().toLowerCase();
  const statusFilter = rawStatus === 'all' ? '' : rawStatus;

  return bookings.filter((b) => {
    if (!isShortTermBookingRow(b)) return false;
    if (statusFilter && String(b.status || '').toLowerCase() !== statusFilter) {
      return false;
    }
    if (startISO) {
      const rawDt = b.scheduled_time || b.created_at;
      if (!rawDt) return false;
      const dt = new Date(rawDt);
      if (Number.isNaN(dt.getTime())) return false;
      const rowISO = getKarachiTodayISO(dt);
      if (rowISO < startISO || rowISO > todayISO) return false;
    }
    if (q) {
      const hay = [
        b.patient_name,
        b.patient_phone,
        b.address,
        b.service_type_display,
        b.service_type,
        b.requested_item,
        b.staff_name,
        b.reference_code,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function getCareTabCounts(patients = [], bookings = []) {
  const longTerm = Array.isArray(patients)
    ? patients.filter((p) => isLongTermPatientRecord(p)).length
    : 0;
  const shortTerm = Array.isArray(bookings)
    ? bookings.filter((b) => isShortTermBookingRow(b)).length
    : 0;
  return { longTerm, shortTerm };
}


