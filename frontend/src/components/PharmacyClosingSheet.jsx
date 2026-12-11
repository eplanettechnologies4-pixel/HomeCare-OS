import React from 'react';
import {
  computeCashCounted,
  formatClosingPKR,
  formatClosingTimeLabel,
  hasAnyClosingFieldFilled,
} from '../utils/pharmacyClosingSheetHelpers';

function FieldError({ msg }) {
  if (!msg) return null;
  return (
    <div style={{ fontSize: '0.73rem', color: '#B91C1C', marginTop: 3, fontWeight: 500 }}>
      {msg}
    </div>
  );
}

/**
 * Shared "Daily Pharmacy Report" closing sheet form.
 * Follows the exact top-to-bottom layout of the owner's paper/Excel closing sheet.
 */
export function PharmacyClosingSheetForm({
  heading = 'Daily Pharmacy Report',
  branchName = '',
  branchLocation = '',
  values,
  onChangeField,
  fieldErrors = {},
  dateDisabled = false,
  todayKarachi,
  isLegacyExisting = false,
  confirming = false,
  submitting = false,
  onReviewSubmit,
  onConfirmSubmit,
  onCancelConfirm,
  onCancelEdit = null,
  submitLabel = 'Review & Submit Report',
  confirmLabel = 'Confirm & Save Report',
  childrenTop = null,
}) {
  const cashCounted = computeCashCounted(values.cash_in_counter, values.cash_in_account);
  const netVal =
    values.daily_sales !== '' &&
    values.daily_expense !== '' &&
    Number.isFinite(Number(values.daily_sales)) &&
    Number.isFinite(Number(values.daily_expense))
      ? Number(values.daily_sales) - Number(values.daily_expense)
      : null;

  const isLegacyUnfilled = isLegacyExisting && !hasAnyClosingFieldFilled(values);

  const renderNumberInput = (key, label, { step = '0.01', integerOnly = false, placeholder = '0' } = {}) => (
    <div>
      <label className="form-label" style={{ fontSize: '0.79rem', fontWeight: 600, color: '#374151', marginBottom: 4 }}>
        {label}
      </label>
      <input
        type="number"
        step={integerOnly ? '1' : step}
        min="0"
        className="form-input"
        placeholder={placeholder}
        value={values[key] ?? ''}
        onChange={(e) => onChangeField(key, e.target.value)}
        disabled={confirming || submitting}
        style={fieldErrors[key] ? { borderColor: '#EF4444' } : undefined}
      />
      <FieldError msg={fieldErrors[key]} />
    </div>
  );

  if (confirming) {
    const summaryRows = [
      ['Branch Name', branchName || '—'],
      ['Location', branchLocation || '—'],
      ['Date', values.report_date || '—'],
      ['Time', values.closing_time ? formatClosingTimeLabel(values.closing_time) : '— (Legacy row)'],
      ['1st Invoice', values.first_invoice || '—'],
      ['Last Invoice', values.last_invoice || '—'],
      ['Total Sale', formatClosingPKR(values.daily_sales, { showDecimals: true })],
      ['Total Profit', values.total_profit !== '' ? formatClosingPKR(values.total_profit, { showDecimals: true }) : '—'],
      ['Total Home Deliveries', values.home_deliveries !== '' ? String(values.home_deliveries) : '—'],
      ['Total Fuel Used', values.fuel_used !== '' ? formatClosingPKR(values.fuel_used, { showDecimals: true }) : '—'],
      ['Total Expense', formatClosingPKR(values.daily_expense, { showDecimals: true })],
      ['Purchase', values.purchase !== '' ? formatClosingPKR(values.purchase, { showDecimals: true }) : '—'],
      ['Credit Sales', values.credit_sales !== '' ? formatClosingPKR(values.credit_sales, { showDecimals: true }) : '—'],
      ['Pending Cash', values.pending_cash !== '' ? formatClosingPKR(values.pending_cash, { showDecimals: true }) : '—'],
      ['Cash in Counter', values.cash_in_counter !== '' ? formatClosingPKR(values.cash_in_counter, { showDecimals: true }) : '—'],
      ['Cash in Account', values.cash_in_account !== '' ? formatClosingPKR(values.cash_in_account, { showDecimals: true }) : '—'],
      ['Cash Counted (Counter + Account)', cashCounted !== null ? formatClosingPKR(cashCounted, { showDecimals: true }) : '—'],
      ['Closing Person Name', values.closing_person_name || '—'],
      ['Closing Person Initials', (values.closing_person_initials || '').toUpperCase() || '—'],
      ['Notes', values.notes?.trim() || '—'],
    ];

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div
          style={{
            background: '#F5F3FF',
            border: '1px solid #DDD6FE',
            borderRadius: 8,
            padding: '12px 14px',
          }}
        >
          <div style={{ fontSize: '0.92rem', fontWeight: 700, color: '#4C1D95' }}>
            Confirm {heading}
          </div>
          <div style={{ fontSize: '0.78rem', color: '#5B21B6', marginTop: 2 }}>
            Please review all figures below carefully before saving.
          </div>
        </div>

        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: '0.82rem',
            border: '1px solid #E5E7EB',
            borderRadius: 6,
          }}
        >
          <tbody>
            {summaryRows.map(([lbl, val], idx) => (
              <tr key={lbl} style={{ background: idx % 2 === 0 ? '#FFFFFF' : '#F9FAFB', borderBottom: '1px solid #E5E7EB' }}>
                <td style={{ padding: '7px 12px', fontWeight: 600, color: '#4B5563', width: '44%' }}>{lbl}</td>
                <td style={{ padding: '7px 12px', fontWeight: 700, color: '#111827', fontVariantNumeric: 'tabular-nums' }}>{val}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onCancelConfirm}
            disabled={submitting}
          >
            Back to Edit
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onConfirmSubmit}
            disabled={submitting}
          >
            {submitting ? 'Saving…' : confirmLabel}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={onReviewSubmit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {heading && (
        <div style={{ borderBottom: '1px solid #E5E7EB', paddingBottom: 8 }}>
          <div style={{ fontSize: '1.05rem', fontWeight: 700, color: '#111827' }}>{heading}</div>
        </div>
      )}

      {childrenTop}

      {isLegacyExisting && (
        <div
          style={{
            fontSize: '0.78rem',
            color: '#374151',
            background: '#F9FAFB',
            border: '1px solid #E5E7EB',
            borderRadius: 6,
            padding: '8px 10px',
          }}
        >
          {isLegacyUnfilled
            ? 'Legacy report: you may update Sales/Expense/Notes directly, or fill any closing sheet field below (filling one requires completing the full closing sheet).'
            : 'Closing sheet fields are active — all closing sheet fields are required when saving.'}
        </div>
      )}

      {/* 1. Branch Name & Location (read-only) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
        <div>
          <label className="form-label" style={{ fontSize: '0.79rem', fontWeight: 600, color: '#374151', marginBottom: 4 }}>
            Branch Name
          </label>
          <input
            type="text"
            className="form-input"
            value={branchName || 'Assigned Pharmacy'}
            readOnly
            disabled
            style={{ background: '#F9FAFB', color: '#111827', fontWeight: 600 }}
          />
        </div>
        <div>
          <label className="form-label" style={{ fontSize: '0.79rem', fontWeight: 600, color: '#374151', marginBottom: 4 }}>
            Location
          </label>
          <input
            type="text"
            className="form-input"
            value={branchLocation || 'Not set'}
            readOnly
            disabled
            style={{ background: '#F9FAFB', color: branchLocation ? '#111827' : '#6B7280' }}
          />
        </div>
      </div>

      {/* 2. Date & Time */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
        <div>
          <label className="form-label" style={{ fontSize: '0.79rem', fontWeight: 600, color: '#374151', marginBottom: 4 }}>
            Date (Asia/Karachi)
          </label>
          <input
            type="date"
            className="form-input"
            value={values.report_date ?? ''}
            max={todayKarachi}
            disabled={dateDisabled || submitting}
            onChange={(e) => onChangeField('report_date', e.target.value)}
            style={fieldErrors.report_date ? { borderColor: '#EF4444' } : undefined}
          />
          <FieldError msg={fieldErrors.report_date} />
        </div>
        <div>
          <label className="form-label" style={{ fontSize: '0.79rem', fontWeight: 600, color: '#374151', marginBottom: 4 }}>
            Time
          </label>
          <input
            type="time"
            className="form-input"
            value={values.closing_time ?? ''}
            disabled={submitting}
            onChange={(e) => onChangeField('closing_time', e.target.value)}
            style={fieldErrors.closing_time ? { borderColor: '#EF4444' } : undefined}
          />
          <FieldError msg={fieldErrors.closing_time} />
        </div>
      </div>

      {/* 3. Invoices: 1st Invoice, Last Invoice */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
        <div>
          <label className="form-label" style={{ fontSize: '0.79rem', fontWeight: 600, color: '#374151', marginBottom: 4 }}>
            1st Invoice
          </label>
          <input
            type="text"
            className="form-input"
            placeholder="e.g. INV-1001"
            value={values.first_invoice ?? ''}
            disabled={submitting}
            onChange={(e) => onChangeField('first_invoice', e.target.value)}
            style={fieldErrors.first_invoice ? { borderColor: '#EF4444' } : undefined}
          />
          <FieldError msg={fieldErrors.first_invoice} />
        </div>
        <div>
          <label className="form-label" style={{ fontSize: '0.79rem', fontWeight: 600, color: '#374151', marginBottom: 4 }}>
            Last Invoice
          </label>
          <input
            type="text"
            className="form-input"
            placeholder="e.g. INV-1085"
            value={values.last_invoice ?? ''}
            disabled={submitting}
            onChange={(e) => onChangeField('last_invoice', e.target.value)}
            style={fieldErrors.last_invoice ? { borderColor: '#EF4444' } : undefined}
          />
          <FieldError msg={fieldErrors.last_invoice} />
        </div>
      </div>

      {/* 4. Total Sale, Total Profit */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
        {renderNumberInput('daily_sales', 'Total Sale (PKR)')}
        {renderNumberInput('total_profit', 'Total Profit (PKR)')}
      </div>

      {/* 5. Total Home Deliveries, Total Fuel Used (PKR) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
        {renderNumberInput('home_deliveries', 'Total Home Deliveries', { integerOnly: true })}
        {renderNumberInput('fuel_used', 'Total Fuel Used (PKR)')}
      </div>

      {/* 6. Total Expense, Purchase, Credit Sales */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
        {renderNumberInput('daily_expense', 'Total Expense (PKR)')}
        {renderNumberInput('purchase', 'Purchase (PKR)')}
        {renderNumberInput('credit_sales', 'Credit Sales (PKR)')}
      </div>

      {/* 7. Pending Cash */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
        {renderNumberInput('pending_cash', 'Pending Cash (PKR)')}
      </div>

      {/* 8. Cash in Counter, Cash in Account + Cash counted line */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
        {renderNumberInput('cash_in_counter', 'Cash in Counter (PKR)')}
        {renderNumberInput('cash_in_account', 'Cash in Account (PKR)')}
      </div>

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
          background: '#F9FAFB',
          border: '1px solid #E5E7EB',
          borderRadius: 6,
          padding: '9px 12px',
          fontSize: '0.84rem',
        }}
      >
        <span>
          Cash counted (counter + account):{' '}
          <strong style={{ color: '#4C1D95' }}>
            {cashCounted !== null ? formatClosingPKR(cashCounted, { showDecimals: true }) : '—'}
          </strong>
        </span>
        <span style={{ color: '#4B5563' }}>
          Net (Sale − Expense):{' '}
          <strong>{netVal !== null ? formatClosingPKR(netVal, { showDecimals: true }) : '—'}</strong>
        </span>
      </div>

      {/* 9. Closing Person: Name, Initials */}
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 12 }}>
        <div>
          <label className="form-label" style={{ fontSize: '0.79rem', fontWeight: 600, color: '#374151', marginBottom: 4 }}>
            Closing Person Name
          </label>
          <input
            type="text"
            className="form-input"
            placeholder="Full name"
            value={values.closing_person_name ?? ''}
            disabled={submitting}
            onChange={(e) => onChangeField('closing_person_name', e.target.value)}
            style={fieldErrors.closing_person_name ? { borderColor: '#EF4444' } : undefined}
          />
          <FieldError msg={fieldErrors.closing_person_name} />
        </div>
        <div>
          <label className="form-label" style={{ fontSize: '0.79rem', fontWeight: 600, color: '#374151', marginBottom: 4 }}>
            Initials (1–6 letters)
          </label>
          <input
            type="text"
            maxLength={6}
            className="form-input"
            placeholder="e.g. AK"
            value={values.closing_person_initials ?? ''}
            disabled={submitting}
            onChange={(e) => onChangeField('closing_person_initials', e.target.value)}
            style={{
              textTransform: 'uppercase',
              ...(fieldErrors.closing_person_initials ? { borderColor: '#EF4444' } : {}),
            }}
          />
          <FieldError msg={fieldErrors.closing_person_initials} />
        </div>
      </div>

      {/* 10. Notes (optional) */}
      <div>
        <label className="form-label" style={{ fontSize: '0.79rem', fontWeight: 600, color: '#374151', marginBottom: 4 }}>
          Notes (Optional)
        </label>
        <textarea
          className="form-input"
          rows={2}
          value={values.notes ?? ''}
          disabled={submitting}
          onChange={(e) => onChangeField('notes', e.target.value)}
          placeholder="Optional daily closing notes"
        />
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
        {onCancelEdit && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onCancelEdit} disabled={submitting}>
            Cancel
          </button>
        )}
        <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

/**
 * Read-only printable closing sheet card matching the exact top-to-bottom layout.
 */
export function PharmacyClosingSheetCard({ pharmacyName, pharmacyLocation, report }) {
  if (!report) {
    return (
      <div style={{ fontSize: '0.82rem', color: '#6B7280', fontStyle: 'italic', padding: '10px 0' }}>
        Not submitted
      </div>
    );
  }

  const cashCounted =
    report.cash_counted != null
      ? report.cash_counted
      : computeCashCounted(report.cash_in_counter, report.cash_in_account);

  const fmtAmt = (val) => (val !== null && val !== undefined && val !== '' ? formatClosingPKR(val, { showDecimals: true }) : '—');

  const rows = [
    ['Branch Name', report.pharmacy_name || pharmacyName || '—', 'Location', report.pharmacy_location || pharmacyLocation || '—'],
    ['Date', report.report_date || '—', 'Time', formatClosingTimeLabel(report.closing_time)],
    ['1st Invoice', report.first_invoice || '—', 'Last Invoice', report.last_invoice || '—'],
    ['Total Sale', fmtAmt(report.daily_sales), 'Total Profit', fmtAmt(report.total_profit)],
    ['Home Deliveries', report.home_deliveries != null ? String(report.home_deliveries) : '—', 'Fuel Used', fmtAmt(report.fuel_used)],
    ['Total Expense', fmtAmt(report.daily_expense), 'Net (Sale − Exp)', fmtAmt(report.net)],
    ['Purchase', fmtAmt(report.purchase), 'Credit Sales', fmtAmt(report.credit_sales)],
    ['Pending Cash', fmtAmt(report.pending_cash), 'Cash Counted', cashCounted !== null ? fmtAmt(cashCounted) : '—'],
    ['Cash in Counter', fmtAmt(report.cash_in_counter), 'Cash in Account', fmtAmt(report.cash_in_account)],
    ['Closing Person', report.closing_person_name || '—', 'Initials', report.closing_person_initials || '—'],
  ];

  return (
    <div className="pharmacy-sheet-printable">
      <div
        style={{
          border: '1px solid #D1D5DB',
          borderRadius: 6,
          overflow: 'hidden',
          background: '#FFFFFF',
          marginBottom: 8,
        }}
      >
        <div
          style={{
            background: '#F5F3FF',
            borderBottom: '1px solid #DDD6FE',
            padding: '7px 12px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span style={{ fontSize: '0.8rem', fontWeight: 800, color: '#4C1D95', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Daily Pharmacy Report
          </span>
          <span style={{ fontSize: '0.75rem', color: '#5B21B6', fontWeight: 600 }}>
            {report.pharmacy_name || pharmacyName} · {report.report_date}
          </span>
        </div>

        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem' }}>
          <tbody>
            {rows.map(([l1, v1, l2, v2], idx) => (
              <tr key={l1} style={{ background: idx % 2 === 0 ? '#FFFFFF' : '#FAFAFA', borderBottom: '1px solid #E5E7EB' }}>
                <td style={{ padding: '5px 8px', color: '#6B7280', fontWeight: 600, width: '22%' }}>{l1}</td>
                <td style={{ padding: '5px 8px', color: '#111827', fontWeight: 700, width: '28%', fontVariantNumeric: 'tabular-nums' }}>{v1}</td>
                <td style={{ padding: '5px 8px', color: '#6B7280', fontWeight: 600, width: '22%', borderLeft: '1px solid #E5E7EB' }}>{l2}</td>
                <td style={{ padding: '5px 8px', color: '#111827', fontWeight: 700, width: '28%', fontVariantNumeric: 'tabular-nums' }}>{v2}</td>
              </tr>
            ))}
            <tr>
              <td style={{ padding: '6px 8px', color: '#6B7280', fontWeight: 600 }}>Notes</td>
              <td colSpan={3} style={{ padding: '6px 8px', color: '#374151' }}>{report.notes || '—'}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
