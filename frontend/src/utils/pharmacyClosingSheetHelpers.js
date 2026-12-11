/**
 * Pure formatting, calculation, validation, and CSV export helpers
 * for the Daily Pharmacy Closing Sheet.
 */

import { KARACHI_TIMEZONE, getKarachiTodayISO } from './adminOverviewHelpers.js';

export const CLOSING_SHEET_REQUIRED_KEYS = [
  'first_invoice',
  'last_invoice',
  'total_profit',
  'home_deliveries',
  'fuel_used',
  'purchase',
  'credit_sales',
  'pending_cash',
  'cash_in_counter',
  'cash_in_account',
  'closing_time',
  'closing_person_name',
  'closing_person_initials',
];

export const CLOSING_SHEET_DECIMAL_KEYS = [
  'daily_sales',
  'total_profit',
  'fuel_used',
  'daily_expense',
  'purchase',
  'credit_sales',
  'pending_cash',
  'cash_in_counter',
  'cash_in_account',
];

/**
 * Format numeric PKR amounts with comma grouping (2 decimals only when non-integer, or whole rupees cleanly).
 */
export function formatClosingPKR(value, { fallback = 'Not available', showDecimals = false } = {}) {
  if (value === null || value === undefined || value === '') {
    return fallback;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return fallback;
  }
  const absVal = Math.abs(num);
  const hasFraction = Math.abs(absVal - Math.round(absVal)) > 0.004;
  const formatted = (showDecimals || hasFraction)
    ? absVal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : Math.round(absVal).toLocaleString('en-US');
  return num < 0 ? `-PKR ${formatted}` : `PKR ${formatted}`;
}

/**
 * Get current wall-clock time as HH:MM in Asia/Karachi for form defaults.
 */
export function getKarachiNowTimeInput(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: KARACHI_TIMEZONE,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const hour = parts.find((p) => p.type === 'hour')?.value || '18';
    const minute = parts.find((p) => p.type === 'minute')?.value || '00';
    return `${hour === '24' ? '00' : hour}:${minute}`;
  } catch {
    return '18:00';
  }
}

/**
 * Normalize an <input type="time"> or API HH:MM[:SS] string to HH:MM display or 12-hour label.
 */
export function toTimeInputValue(timeStr) {
  if (!timeStr) return '';
  const match = String(timeStr).trim().match(/^(\d{2}):(\d{2})/);
  return match ? `${match[1]}:${match[2]}` : '';
}

export function formatClosingTimeLabel(timeStr) {
  const hhmm = toTimeInputValue(timeStr);
  if (!hhmm) return '—';
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h > 23 || m > 59) return '—';
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${suffix}`;
}

/**
 * Compute Cash Counted = Cash in Counter + Cash in Account.
 * Returns null if neither input is provided or invalid; otherwise numeric sum.
 */
export function computeCashCounted(cashInCounter, cashInAccount) {
  const cEmpty = cashInCounter === null || cashInCounter === undefined || String(cashInCounter).trim() === '';
  const aEmpty = cashInAccount === null || cashInAccount === undefined || String(cashInAccount).trim() === '';
  if (cEmpty && aEmpty) return null;
  const cNum = cEmpty ? 0 : Number(cashInCounter);
  const aNum = aEmpty ? 0 : Number(cashInAccount);
  if (!Number.isFinite(cNum) || !Number.isFinite(aNum) || cNum < 0 || aNum < 0) {
    return null;
  }
  return Math.round((cNum + aNum) * 100) / 100;
}

function isFilledValue(val) {
  return val !== null && val !== undefined && String(val).trim() !== '';
}

export function hasAnyClosingFieldFilled(values = {}) {
  return CLOSING_SHEET_REQUIRED_KEYS.some((key) => isFilledValue(values[key]));
}

export function isLegacyEmptyReport(report) {
  if (!report) return false;
  return !hasAnyClosingFieldFilled(report);
}

/**
 * Build initial closing sheet form state from an existing report or sensible defaults.
 */
export function formStateFromReport(
  report,
  { defaultUserFullName = '', defaultDate = getKarachiTodayISO(), defaultTime = getKarachiNowTimeInput() } = {},
) {
  if (!report) {
    return {
      report_date: defaultDate,
      closing_time: defaultTime,
      first_invoice: '',
      last_invoice: '',
      daily_sales: '',
      total_profit: '',
      home_deliveries: '',
      fuel_used: '',
      daily_expense: '',
      purchase: '',
      credit_sales: '',
      pending_cash: '',
      cash_in_counter: '',
      cash_in_account: '',
      closing_person_name: defaultUserFullName || '',
      closing_person_initials: '',
      notes: '',
    };
  }
  return {
    report_date: report.report_date || defaultDate,
    closing_time: toTimeInputValue(report.closing_time),
    first_invoice: report.first_invoice ?? '',
    last_invoice: report.last_invoice ?? '',
    daily_sales: report.daily_sales != null ? String(report.daily_sales) : '',
    total_profit: report.total_profit != null ? String(report.total_profit) : '',
    home_deliveries: report.home_deliveries != null ? String(report.home_deliveries) : '',
    fuel_used: report.fuel_used != null ? String(report.fuel_used) : '',
    daily_expense: report.daily_expense != null ? String(report.daily_expense) : '',
    purchase: report.purchase != null ? String(report.purchase) : '',
    credit_sales: report.credit_sales != null ? String(report.credit_sales) : '',
    pending_cash: report.pending_cash != null ? String(report.pending_cash) : '',
    cash_in_counter: report.cash_in_counter != null ? String(report.cash_in_counter) : '',
    cash_in_account: report.cash_in_account != null ? String(report.cash_in_account) : '',
    closing_person_name: report.closing_person_name ?? '',
    closing_person_initials: report.closing_person_initials ?? '',
    notes: report.notes ?? '',
  };
}

/**
 * Validate the closing sheet form values before confirmation/submit.
 * When `isLegacyUnfilledEdit` is true and NO closing-sheet field is entered,
 * only `report_date`, `daily_sales`, and `daily_expense` are enforced.
 */
export function validateClosingSheetForm(
  values = {},
  { isLegacyUnfilledEdit = false, todayKarachiISO = getKarachiTodayISO() } = {},
) {
  const errors = {};

  const rDate = String(values.report_date || '').trim();
  if (!rDate) {
    errors.report_date = 'Date is required.';
  } else if (todayKarachiISO && rDate > todayKarachiISO) {
    errors.report_date = 'Report date cannot be in the future (Asia/Karachi).';
  }

  const validateNonNegDecimal = (key, label, requiredNow) => {
    const raw = values[key];
    if (!isFilledValue(raw)) {
      if (requiredNow) errors[key] = `${label} is required (0 is allowed).`;
      return;
    }
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 0) {
      errors[key] = `${label} must be 0 or greater.`;
    }
  };

  const enforceClosing = !isLegacyUnfilledEdit || hasAnyClosingFieldFilled(values);

  validateNonNegDecimal('daily_sales', 'Total Sale', true);
  validateNonNegDecimal('daily_expense', 'Total Expense', true);

  if (enforceClosing) {
    const cTime = String(values.closing_time || '').trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(cTime)) {
      errors.closing_time = 'Enter a valid closing time (HH:MM).';
    }

    if (!isFilledValue(values.first_invoice)) {
      errors.first_invoice = '1st Invoice number is required.';
    }
    if (!isFilledValue(values.last_invoice)) {
      errors.last_invoice = 'Last Invoice number is required.';
    }

    validateNonNegDecimal('total_profit', 'Total Profit', true);
    validateNonNegDecimal('fuel_used', 'Total Fuel Used', true);
    validateNonNegDecimal('purchase', 'Purchase', true);
    validateNonNegDecimal('credit_sales', 'Credit Sales', true);
    validateNonNegDecimal('pending_cash', 'Pending Cash', true);
    validateNonNegDecimal('cash_in_counter', 'Cash in Counter', true);
    validateNonNegDecimal('cash_in_account', 'Cash in Account', true);

    const rawDeliv = values.home_deliveries;
    if (!isFilledValue(rawDeliv)) {
      errors.home_deliveries = 'Total Home Deliveries is required (0 is allowed).';
    } else {
      const delivStr = String(rawDeliv).trim();
      if (!/^\d+$/.test(delivStr)) {
        errors.home_deliveries = 'Home Deliveries must be a whole number (0 or greater).';
      }
    }

    if (!isFilledValue(values.closing_person_name)) {
      errors.closing_person_name = 'Closing person name is required.';
    }

    const initials = String(values.closing_person_initials || '').trim();
    if (!initials) {
      errors.closing_person_initials = 'Initials are required.';
    } else if (!/^[A-Za-z]{1,6}$/.test(initials)) {
      errors.closing_person_initials = 'Initials must be 1 to 6 letters (A-Z).';
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Convert validated form state into the exact backend API payload.
 */
export function buildClosingSheetPayload(
  values = {},
  { pharmacyId = null, isLegacyUnfilledEdit = false } = {},
) {
  const includeClosing = !isLegacyUnfilledEdit || hasAnyClosingFieldFilled(values);
  const payload = {
    report_date: String(values.report_date || '').trim(),
    daily_sales: Number(values.daily_sales).toFixed(2),
    daily_expense: Number(values.daily_expense).toFixed(2),
    notes: String(values.notes || '').trim(),
  };

  if (pharmacyId) {
    payload.pharmacy = Number(pharmacyId);
  }

  if (includeClosing) {
    const t = String(values.closing_time || '').trim();
    payload.closing_time = t.length === 5 ? `${t}:00` : t;
    payload.first_invoice = String(values.first_invoice || '').trim();
    payload.last_invoice = String(values.last_invoice || '').trim();
    payload.total_profit = Number(values.total_profit).toFixed(2);
    payload.home_deliveries = Number.parseInt(String(values.home_deliveries).trim(), 10);
    payload.fuel_used = Number(values.fuel_used).toFixed(2);
    payload.purchase = Number(values.purchase).toFixed(2);
    payload.credit_sales = Number(values.credit_sales).toFixed(2);
    payload.pending_cash = Number(values.pending_cash).toFixed(2);
    payload.cash_in_counter = Number(values.cash_in_counter).toFixed(2);
    payload.cash_in_account = Number(values.cash_in_account).toFixed(2);
    payload.closing_person_name = String(values.closing_person_name || '').trim();
    payload.closing_person_initials = String(values.closing_person_initials || '').trim().toUpperCase();
  }

  return payload;
}

function csvCell(val) {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Build a full UTF-8 CSV (with BOM for Excel) including every summary & closing-sheet field.
 * When `group === 'day'` and `dailyReports` (from `/pharmacy/daily-reports/`) is provided,
 * per-day sheet metadata (Location, Time, 1st/Last Invoice, Closing Person, Initials, Notes)
 * is also included per pharmacy.
 */
export function buildFullPharmacyCsv(summary, dailyReports = []) {
  if (!summary || !Array.isArray(summary.pharmacies) || !Array.isArray(summary.buckets)) {
    return '';
  }
  const group = summary.group || 'day';
  const pharmacies = summary.pharmacies;

  const dailyMap = new Map();
  if (Array.isArray(dailyReports)) {
    dailyReports.forEach((rep) => {
      if (rep && rep.pharmacy && rep.report_date) {
        dailyMap.set(`${rep.report_date}:${rep.pharmacy}`, rep);
      }
    });
  }
  const includeDailyMeta = group === 'day';

  const headers = ['Period'];
  pharmacies.forEach((ph) => {
    const p = ph.name;
    if (includeDailyMeta) {
      headers.push(
        `${p} Location`,
        `${p} Closing Time`,
        `${p} 1st Invoice`,
        `${p} Last Invoice`,
      );
    }
    headers.push(
      `${p} Total Sale (PKR)`,
      `${p} Total Profit (PKR)`,
      `${p} Home Deliveries`,
      `${p} Fuel Used (PKR)`,
      `${p} Total Expense (PKR)`,
      `${p} Purchase (PKR)`,
      `${p} Credit Sales (PKR)`,
      `${p} Net (PKR)`,
      `${p} Pending Cash (PKR)`,
      `${p} Cash in Counter (PKR)`,
      `${p} Cash in Account (PKR)`,
      `${p} Cash Counted (PKR)`,
      `${p} Balance As Of`,
    );
    if (includeDailyMeta) {
      headers.push(
        `${p} Closing Person`,
        `${p} Initials`,
        `${p} Notes`,
        `${p} Status`,
      );
    } else {
      headers.push(`${p} Submitted Days`);
    }
  });

  headers.push(
    'Combined Sales (PKR)',
    'Combined Profit (PKR)',
    'Combined Home Deliveries',
    'Combined Fuel Used (PKR)',
    'Combined Expense (PKR)',
    'Combined Purchase (PKR)',
    'Combined Credit Sales (PKR)',
    'Combined Net (PKR)',
    'Combined Latest Pending Cash (PKR)',
    'Combined Latest Cash in Counter (PKR)',
    'Combined Latest Cash in Account (PKR)',
    'Combined Latest Cash Counted (PKR)',
    'Combined Latest Balance Date',
  );

  const lines = [headers.map(csvCell).join(',')];

  summary.buckets.forEach((bucket) => {
    const row = [bucket.label || bucket.period];
    pharmacies.forEach((ph) => {
      const cell = bucket.by_pharmacy?.[String(ph.id)];
      const rawRep = includeDailyMeta ? dailyMap.get(`${bucket.period}:${ph.id}`) : null;
      const notSubDay = includeDailyMeta && !cell?.submitted;

      if (notSubDay) {
        row.push(ph.location || '');
        row.push('Not submitted', 'Not submitted', 'Not submitted');
        for (let i = 0; i < 13; i += 1) row.push('Not submitted');
        row.push('Not submitted', 'Not submitted', '', 'Not submitted');
      } else {
        if (includeDailyMeta) {
          row.push(
            rawRep?.pharmacy_location ?? ph.location ?? '',
            rawRep?.closing_time ? toTimeInputValue(rawRep.closing_time) : '',
            rawRep?.first_invoice ?? '',
            rawRep?.last_invoice ?? '',
          );
        }
        row.push(
          cell?.sales ?? '0.00',
          cell?.total_profit ?? '',
          cell?.home_deliveries ?? '',
          cell?.fuel_used ?? '',
          cell?.expense ?? '0.00',
          cell?.purchase ?? '',
          cell?.credit_sales ?? '',
          cell?.net ?? '0.00',
          cell?.pending_cash ?? '',
          cell?.cash_in_counter ?? '',
          cell?.cash_in_account ?? '',
          cell?.cash_counted ?? '',
          cell?.latest_balance_date ?? '',
        );
        if (includeDailyMeta) {
          row.push(
            rawRep?.closing_person_name ?? '',
            rawRep?.closing_person_initials ?? '',
            rawRep?.notes ?? '',
            'Submitted',
          );
        } else {
          row.push(
            `${Number(cell?.days_submitted || 0)} of ${Number(cell?.days_expected ?? bucket.days_expected ?? 0)} days`,
          );
        }
      }
    });

    const comb = bucket.combined || {};
    row.push(
      comb.sales ?? '0.00',
      comb.total_profit ?? '',
      comb.home_deliveries ?? '',
      comb.fuel_used ?? '',
      comb.expense ?? '0.00',
      comb.purchase ?? '',
      comb.credit_sales ?? '',
      comb.net ?? '0.00',
      comb.pending_cash ?? '',
      comb.cash_in_counter ?? '',
      comb.cash_in_account ?? '',
      comb.cash_counted ?? '',
      comb.latest_balance_date ?? '',
    );

    lines.push(row.map(csvCell).join(','));
  });

  return `\uFEFF${lines.join('\r\n')}`;
}
