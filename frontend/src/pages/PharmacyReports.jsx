import React, { useEffect, useState } from 'react';
import useStore from '../store/useStore';
import { apiFetch } from '../services/api';
import PharmacyReportModal from '../components/PharmacyReportModal';
import { PharmacyClosingSheetCard } from '../components/PharmacyClosingSheet';
import {
  formatDaysSubmittedRatio,
  formatPKR,
  getDefaultPharmacyReportRange,
  getKarachiTodayISO,
} from '../utils/adminOverviewHelpers';
import {
  buildFullPharmacyCsv,
  formatClosingPKR,
} from '../utils/pharmacyClosingSheetHelpers';

const GROUP_OPTIONS = [
  { id: 'day', label: 'Daily' },
  { id: 'week', label: 'Weekly' },
  { id: 'month', label: 'Monthly' },
  { id: 'all', label: 'All time' },
];

export default function PharmacyReports() {
  const currentRole = useStore((s) => s.currentRole);
  const roleLower = String(currentRole || '').trim().toLowerCase();
  const canWrite = roleLower === 'admin' || roleLower === 'super_admin';
  const todayKarachi = getKarachiTodayISO();

  const [group, setGroup] = useState('day');
  const initialRange = getDefaultPharmacyReportRange('day', todayKarachi);
  const [fromDate, setFromDate] = useState(initialRange.from);
  const [toDate, setToDate] = useState(initialRange.to);
  const [pharmacyFilter, setPharmacyFilter] = useState('all');
  const [showMoreColumns, setShowMoreColumns] = useState(false);

  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const [exportingCsv, setExportingCsv] = useState(false);

  // Daily row detail panel state
  const [selectedDate, setSelectedDate] = useState(null);
  const [dayReports, setDayReports] = useState([]);
  const [dayLoading, setDayLoading] = useState(false);
  const [dayError, setDayError] = useState('');

  // Admin add/edit modal state
  const [modalConfig, setModalConfig] = useState({
    open: false,
    pharmacyId: null,
    date: null,
  });

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ group });
    if (fromDate) params.set('from', fromDate);
    if (toDate) params.set('to', toDate);
    if (pharmacyFilter && pharmacyFilter !== 'all') {
      params.set('pharmacy', pharmacyFilter);
    }

    apiFetch(`/pharmacy/report-summary/?${params.toString()}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.detail || `Request failed (${res.status})`);
        }
        return data;
      })
      .then((data) => {
        if (!active) return;
        setSummary(data);
        setErrorMsg('');
      })
      .catch((err) => {
        if (!active) return;
        setSummary(null);
        setErrorMsg(err.message || 'Not available');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [group, fromDate, toDate, pharmacyFilter, reloadTick]);

  // Fetch full audit & closing sheet details when a Daily row is clicked
  useEffect(() => {
    if (!selectedDate || group !== 'day') return undefined;
    let active = true;
    const params = new URLSearchParams({ report_date: selectedDate, page_size: '50' });
    if (pharmacyFilter && pharmacyFilter !== 'all') {
      params.set('pharmacy', pharmacyFilter);
    }

    apiFetch(`/pharmacy/daily-reports/?${params.toString()}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Failed to load day details');
        return Array.isArray(data) ? data : (data.results || []);
      })
      .then((rows) => {
        if (!active) return;
        setDayReports(rows);
        setDayError('');
      })
      .catch((err) => {
        if (!active) return;
        setDayReports([]);
        setDayError(err.message || 'Unable to load day details.');
      })
      .finally(() => {
        if (active) setDayLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedDate, group, pharmacyFilter, reloadTick]);

  const handleGroupChange = (nextGroup) => {
    const nextDefaults = getDefaultPharmacyReportRange(nextGroup, getKarachiTodayISO());
    setLoading(true);
    setSelectedDate(null);
    setGroup(nextGroup);
    setFromDate(nextDefaults.from);
    setToDate(nextDefaults.to);
  };

  const handleDownloadCsv = async () => {
    if (!summary) return;
    setExportingCsv(true);
    try {
      let dailyRows = [];
      if (group === 'day') {
        const params = new URLSearchParams({ page_size: '200' });
        if (summary.from) params.set('date_from', summary.from);
        if (summary.to) params.set('date_to', summary.to);
        if (pharmacyFilter && pharmacyFilter !== 'all') {
          params.set('pharmacy', pharmacyFilter);
        }
        const res = await apiFetch(`/pharmacy/daily-reports/?${params.toString()}`);
        if (res.ok) {
          const data = await res.json();
          dailyRows = Array.isArray(data) ? data : (data.results || []);
        }
      }
      const csv = buildFullPharmacyCsv(summary, dailyRows);
      if (!csv) return;
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const fLabel = summary?.from || fromDate || 'all';
      const tLabel = summary?.to || toDate || getKarachiTodayISO();
      link.download = `pharmacy-reports-${group}-${fLabel}-to-${tLabel}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } finally {
      setExportingCsv(false);
    }
  };

  const handlePrintSheet = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const pharmacies = summary?.pharmacies || [];
  const buckets = summary?.buckets || [];
  const totals = summary?.totals;
  const isSummaryUnavailable = Boolean(errorMsg) || summary?.available === false;

  const fmtOptPKR = (v) => (v !== null && v !== undefined && v !== '' ? formatClosingPKR(v) : '—');

  return (
    <div>
      <style>{`
        .pharmacy-summary-grid {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 16px;
          margin-bottom: 20px;
        }
        .admin-report-box {
          background: #ffffff;
          border: 1px solid #e5e7eb;
          border-top: 3px solid var(--primary, #6D28D9);
          border-radius: 8px;
          padding: 18px 20px;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          min-height: 132px;
          transition: transform 150ms ease, box-shadow 150ms ease, border-color 150ms ease;
        }
        .admin-report-box:hover {
          transform: translateY(-2px);
          box-shadow: 0 6px 16px rgba(109, 40, 217, 0.12);
          border-color: var(--primary, #6D28D9);
        }
        @media (max-width: 1024px) {
          .pharmacy-summary-grid {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
        }
        @media (max-width: 640px) {
          .pharmacy-summary-grid {
            grid-template-columns: 1fr;
          }
        }
        @media print {
          @page {
            size: auto;
            margin: 12mm;
          }
          .sidebar,
          .topbar,
          .no-print {
            display: none !important;
          }
          html, body, .app-shell, .main-area, .page-content {
            height: auto !important;
            overflow: visible !important;
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            width: 100% !important;
          }
          .pharmacy-print-area {
            border: none !important;
            padding: 0 !important;
            box-shadow: none !important;
          }
          .pharmacy-print-grid {
            display: grid !important;
            grid-template-columns: 1fr !important;
            gap: 16px !important;
          }
          .pharmacy-sheet-printable {
            page-break-inside: avoid;
            break-inside: avoid;
          }
        }
      `}</style>

      {/* Filter & Action Bar */}
      <div
        className="no-print"
        style={{
          background: '#ffffff',
          border: '1px solid #e5e7eb',
          borderRadius: 8,
          padding: '14px 16px',
          marginBottom: 18,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          {/* View switch */}
          <div style={{ display: 'inline-flex', border: '1px solid #d1d5db', borderRadius: 6, overflow: 'hidden' }}>
            {GROUP_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleGroupChange(opt.id)}
                style={{
                  border: 'none',
                  padding: '6px 12px',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  background: group === opt.id ? 'var(--primary, #6D28D9)' : '#ffffff',
                  color: group === opt.id ? '#ffffff' : '#374151',
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Date range */}
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', color: '#4b5563' }}>
            From
            <input
              type="date"
              className="form-input"
              style={{ padding: '4px 8px', fontSize: '0.8rem' }}
              value={fromDate}
              max={toDate || todayKarachi}
              onChange={(e) => {
                setLoading(true);
                setFromDate(e.target.value);
              }}
            />
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', color: '#4b5563' }}>
            To
            <input
              type="date"
              className="form-input"
              style={{ padding: '4px 8px', fontSize: '0.8rem' }}
              value={toDate}
              max={todayKarachi}
              onChange={(e) => {
                setLoading(true);
                setToDate(e.target.value);
              }}
            />
          </label>

          {/* Pharmacy filter */}
          <select
            className="form-select"
            style={{ width: 'auto', minWidth: 165, padding: '5px 10px', fontSize: '0.8rem' }}
            value={pharmacyFilter}
            onChange={(e) => {
              setLoading(true);
              setPharmacyFilter(e.target.value);
            }}
          >
            <option value="all">All pharmacies</option>
            {pharmacies.map((ph) => (
              <option key={ph.id} value={String(ph.id)}>
                {ph.name}
              </option>
            ))}
          </select>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={handleDownloadCsv}
            disabled={loading || exportingCsv || isSummaryUnavailable || buckets.length === 0}
          >
            {exportingCsv ? 'Exporting…' : 'Download CSV'}
          </button>
          {canWrite && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setModalConfig({ open: true, pharmacyId: null, date: todayKarachi })}
            >
              Add / edit report
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div
          className="no-print"
          style={{
            marginBottom: 16,
            padding: '10px 14px',
            background: '#fef2f2',
            border: '1px solid #fecaca',
            borderRadius: 6,
            color: '#b91c1c',
            fontSize: '0.84rem',
          }}
        >
          {errorMsg}
        </div>
      )}

      {/* Summary Row: Per Pharmacy + Combined */}
      <div className="pharmacy-summary-grid no-print">
        {loading ? (
          <div className="admin-report-box">
            <div style={{ fontSize: '0.72rem', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#6b7280' }}>
              Pharmacy Totals
            </div>
            <div style={{ fontSize: '1.5rem', fontWeight: 700, color: '#111827', marginTop: 10 }}>
              Loading…
            </div>
            <div style={{ fontSize: '0.8rem', color: '#4b5563', marginTop: 10 }}>
              Fetching summary…
            </div>
          </div>
        ) : isSummaryUnavailable ? (
          <div className="admin-report-box">
            <div style={{ fontSize: '0.72rem', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#6b7280' }}>
              Pharmacy Totals
            </div>
            <div style={{ fontSize: '1.5rem', fontWeight: 700, color: '#111827', marginTop: 10 }}>
              Not available
            </div>
            <div style={{ fontSize: '0.8rem', color: '#4b5563', marginTop: 10 }}>
              {summary?.reason || 'Summary could not be computed'}
            </div>
          </div>
        ) : (
          <>
            {(totals?.per_pharmacy || []).map((phTotal) => (
              <div key={phTotal.pharmacy_id} className="admin-report-box">
                <div>
                  <div style={{ fontSize: '0.72rem', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#6b7280' }}>
                    {phTotal.pharmacy_name} — Net ({summary?.from} to {summary?.to})
                  </div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 700, color: '#111827', marginTop: 10, fontVariantNumeric: 'tabular-nums' }}>
                    {formatPKR(phTotal.net)}
                  </div>
                </div>
                <div style={{ fontSize: '0.8rem', color: '#4b5563', marginTop: 10, lineHeight: 1.45 }}>
                  <div>
                    Sales: {formatPKR(phTotal.sales)} · Expense: {formatPKR(phTotal.expense)}
                    {phTotal.total_profit != null ? ` · Profit: ${formatClosingPKR(phTotal.total_profit)}` : ''}
                  </div>
                  {phTotal.cash_counted != null && (
                    <div>
                      Latest Cash Counted ({phTotal.latest_balance_date}):{' '}
                      <strong>{formatClosingPKR(phTotal.cash_counted)}</strong>
                    </div>
                  )}
                  <div>
                    Submitted: {formatDaysSubmittedRatio(phTotal.days_submitted, phTotal.days_expected)}
                    {phTotal.avg_daily_net !== null
                      ? ` · Avg net/submitted day: ${formatPKR(phTotal.avg_daily_net)}`
                      : ''}
                  </div>
                </div>
              </div>
            ))}

            {totals?.combined && (
              <div className="admin-report-box">
                <div>
                  <div style={{ fontSize: '0.72rem', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#6b7280' }}>
                    Combined Net ({summary?.from} to {summary?.to})
                  </div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 700, color: '#111827', marginTop: 10, fontVariantNumeric: 'tabular-nums' }}>
                    {formatPKR(totals.combined.net)}
                  </div>
                </div>
                <div style={{ fontSize: '0.8rem', color: '#4b5563', marginTop: 10, lineHeight: 1.45 }}>
                  <div>
                    Sales: {formatPKR(totals.combined.sales)} · Expense: {formatPKR(totals.combined.expense)}
                    {totals.combined.total_profit != null ? ` · Profit: ${formatClosingPKR(totals.combined.total_profit)}` : ''}
                  </div>
                  {totals.combined.cash_counted != null && (
                    <div>
                      Latest Combined Cash Counted ({totals.combined.latest_balance_date}):{' '}
                      <strong>{formatClosingPKR(totals.combined.cash_counted)}</strong>
                    </div>
                  )}
                  <div>
                    Reports submitted: {totals.combined.reports_submitted} of {totals.combined.reports_expected}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Grouped Table */}
      <div className="no-print" style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: 8, marginBottom: 20 }}>
        <div style={{ padding: '14px 18px', borderBottom: '1px solid #e5e7eb', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 700, color: '#111827' }}>
              {GROUP_OPTIONS.find((g) => g.id === group)?.label} Pharmacy Breakdown
            </h3>
            <div style={{ fontSize: '0.76rem', color: '#6b7280', marginTop: 2 }}>
              Asia/Karachi dates{group === 'week' ? ' · Weeks run Monday to Sunday' : ''}
              {group === 'day' ? ' · Click any day row to open its full closing sheet & print/PDF' : ''}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowMoreColumns((v) => !v)}
              style={{
                borderColor: showMoreColumns ? '#6D28D9' : undefined,
                color: showMoreColumns ? '#6D28D9' : undefined,
              }}
            >
              {showMoreColumns ? 'Fewer columns' : 'More columns'}
            </button>
            <span style={{ fontSize: '0.78rem', color: '#6b7280' }}>
              {buckets.length} {buckets.length === 1 ? 'period' : 'periods'}
            </span>
          </div>
        </div>

        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Period</th>
                {pharmacies.map((ph) => (
                  <React.Fragment key={ph.id}>
                    <th>{ph.name} (Sales / Exp / Net)</th>
                    {showMoreColumns && (
                      <>
                        <th>{ph.name} Profit</th>
                        <th>{ph.name} Deliv</th>
                        <th>{ph.name} Fuel</th>
                        <th>{ph.name} Purchase</th>
                        <th>{ph.name} Credit Sales</th>
                        <th>{ph.name} Pending Cash</th>
                        <th>{ph.name} Counter / Acct</th>
                      </>
                    )}
                  </React.Fragment>
                ))}
                <th style={{ textAlign: 'right' }}>Combined (Sales / Exp / Net)</th>
                {showMoreColumns && (
                  <>
                    <th style={{ textAlign: 'right' }}>Combined Profit</th>
                    <th style={{ textAlign: 'right' }}>Combined Latest Cash</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={pharmacies.length * (showMoreColumns ? 8 : 1) + (showMoreColumns ? 4 : 2)} style={{ textAlign: 'center', padding: 36, color: '#6b7280' }}>
                    Loading…
                  </td>
                </tr>
              ) : isSummaryUnavailable ? (
                <tr>
                  <td colSpan={pharmacies.length * (showMoreColumns ? 8 : 1) + (showMoreColumns ? 4 : 2)} style={{ textAlign: 'center', padding: 36, color: '#6b7280' }}>
                    Not available
                  </td>
                </tr>
              ) : buckets.length === 0 ? (
                <tr>
                  <td colSpan={pharmacies.length * (showMoreColumns ? 8 : 1) + (showMoreColumns ? 4 : 2)} style={{ textAlign: 'center', padding: 36, color: '#6b7280' }}>
                    No reports in this range
                  </td>
                </tr>
              ) : (
                buckets.map((bucket) => {
                  const isDaily = group === 'day';
                  const isSelected = isDaily && selectedDate === bucket.period;
                  return (
                    <tr
                      key={bucket.period}
                      onClick={() => {
                        if (!isDaily) return;
                        setDayLoading(true);
                        setSelectedDate(bucket.period);
                      }}
                      style={{
                        cursor: isDaily ? 'pointer' : 'default',
                        background: isSelected ? '#f5f3ff' : undefined,
                      }}
                    >
                      <td className="ts" style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                        <div>{bucket.label}</div>
                        {(group === 'week' || group === 'month') && (
                          <div style={{ fontSize: '0.72rem', fontWeight: 500, color: '#6b7280' }}>
                            {formatDaysSubmittedRatio(bucket.days_submitted, bucket.days_expected)}
                          </div>
                        )}
                      </td>

                      {pharmacies.map((ph) => {
                        const cell = bucket.by_pharmacy?.[String(ph.id)];
                        const notSubmitted = isDaily && !cell?.submitted;
                        return (
                          <React.Fragment key={ph.id}>
                            <td style={{ whiteSpace: 'nowrap' }}>
                              {notSubmitted ? (
                                <span style={{ fontSize: '0.8rem', color: '#6b7280', fontStyle: 'italic' }}>
                                  Not submitted
                                </span>
                              ) : (
                                <div>
                                  <div className="ts" style={{ fontSize: '0.82rem' }}>
                                    <strong>{formatPKR(cell?.sales)}</strong> / {formatPKR(cell?.expense)} /{' '}
                                    <strong>{formatPKR(cell?.net)}</strong>
                                  </div>
                                  {cell?.total_profit != null && !showMoreColumns && (
                                    <div style={{ fontSize: '0.71rem', color: '#4b5563' }}>
                                      Profit {formatClosingPKR(cell.total_profit)}
                                    </div>
                                  )}
                                  {(group === 'week' || group === 'month' || group === 'all') && (
                                    <div style={{ fontSize: '0.72rem', color: '#6b7280' }}>
                                      {formatDaysSubmittedRatio(cell?.days_submitted, cell?.days_expected)}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>

                            {showMoreColumns && (
                              notSubmitted ? (
                                <td colSpan="7" style={{ fontSize: '0.75rem', color: '#9ca3af', fontStyle: 'italic' }}>
                                  Not submitted
                                </td>
                              ) : (
                                <>
                                  <td className="ts" style={{ whiteSpace: 'nowrap' }}>{fmtOptPKR(cell?.total_profit)}</td>
                                  <td className="ts" style={{ whiteSpace: 'nowrap' }}>{cell?.home_deliveries != null ? cell.home_deliveries : '—'}</td>
                                  <td className="ts" style={{ whiteSpace: 'nowrap' }}>{fmtOptPKR(cell?.fuel_used)}</td>
                                  <td className="ts" style={{ whiteSpace: 'nowrap' }}>{fmtOptPKR(cell?.purchase)}</td>
                                  <td className="ts" style={{ whiteSpace: 'nowrap' }}>{fmtOptPKR(cell?.credit_sales)}</td>
                                  <td className="ts" style={{ whiteSpace: 'nowrap' }}>
                                    <div>{fmtOptPKR(cell?.pending_cash)}</div>
                                    {group !== 'day' && cell?.latest_balance_date && (
                                      <div style={{ fontSize: '0.68rem', color: '#6b7280' }}>
                                        as of {cell.latest_balance_date}
                                      </div>
                                    )}
                                  </td>
                                  <td className="ts" style={{ whiteSpace: 'nowrap', fontSize: '0.76rem' }}>
                                    <div>
                                      {fmtOptPKR(cell?.cash_in_counter)} / {fmtOptPKR(cell?.cash_in_account)}
                                    </div>
                                    {cell?.cash_counted != null && (
                                      <div style={{ color: '#4c1d95', fontWeight: 700 }}>
                                        Counted: {formatClosingPKR(cell.cash_counted)}
                                      </div>
                                    )}
                                  </td>
                                </>
                              )
                            )}
                          </React.Fragment>
                        );
                      })}

                      <td className="ts" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ fontWeight: 700 }}>{formatPKR(bucket.combined?.net)}</div>
                        <div style={{ fontSize: '0.74rem', color: '#6b7280' }}>
                          Sales {formatPKR(bucket.combined?.sales)} · Exp {formatPKR(bucket.combined?.expense)}
                        </div>
                      </td>

                      {showMoreColumns && (
                        <>
                          <td className="ts" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                            {fmtOptPKR(bucket.combined?.total_profit)}
                          </td>
                          <td className="ts" style={{ textAlign: 'right', whiteSpace: 'nowrap', fontSize: '0.76rem' }}>
                            <div>{fmtOptPKR(bucket.combined?.cash_counted)}</div>
                            {group !== 'day' && bucket.combined?.latest_balance_date && (
                              <div style={{ fontSize: '0.68rem', color: '#6b7280' }}>
                                latest {bucket.combined.latest_balance_date}
                              </div>
                            )}
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Daily Detail Panel (shown when a Daily row is clicked — printable as Closing Sheet) */}
      {group === 'day' && selectedDate && (
        <div
          className="pharmacy-print-area"
          style={{
            background: '#ffffff',
            border: '1px solid #e5e7eb',
            borderTop: '3px solid var(--primary, #6D28D9)',
            borderRadius: 8,
            padding: 20,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: '#111827' }}>
                Daily Pharmacy Closing Sheet — {selectedDate}
              </h3>
              <div style={{ fontSize: '0.78rem', color: '#6b7280', marginTop: 2 }}>
                Full branch closing sheet, submission metadata, and audit trail
              </div>
            </div>
            <div className="no-print" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={handlePrintSheet}>
                Print / Save as PDF
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedDate(null)}>
                Close Details
              </button>
            </div>
          </div>

          {dayError && (
            <div className="no-print" style={{ fontSize: '0.82rem', color: '#b91c1c', marginBottom: 12 }}>
              {dayError}
            </div>
          )}

          {dayLoading ? (
            <div style={{ fontSize: '0.84rem', color: '#6b7280' }}>Loading daily report details…</div>
          ) : (
            <div className="pharmacy-print-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 16 }}>
              {pharmacies.map((ph) => {
                const rep = dayReports.find((r) => r.pharmacy === ph.id);
                return (
                  <div
                    key={ph.id}
                    style={{ border: '1px solid #e5e7eb', borderRadius: 6, padding: 14, background: '#fafafa' }}
                  >
                    <div className="no-print" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <strong style={{ fontSize: '0.9rem', color: '#111827' }}>
                        {ph.name}{ph.location ? ` (${ph.location})` : ''}
                      </strong>
                      {canWrite && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() =>
                            setModalConfig({ open: true, pharmacyId: ph.id, date: selectedDate })
                          }
                        >
                          {rep ? 'Edit Report' : 'Add Report'}
                        </button>
                      )}
                    </div>

                    <PharmacyClosingSheetCard
                      pharmacyName={ph.name}
                      pharmacyLocation={ph.location}
                      report={rep}
                    />

                    {rep && (
                      <div style={{ fontSize: '0.76rem', color: '#6b7280', display: 'flex', flexDirection: 'column', gap: 2, marginTop: 4 }}>
                        <div>
                          Submitted by: {rep.submitted_by_name || '—'} ({new Date(rep.created_at).toLocaleString()})
                        </div>
                        <div>
                          Last edited by: {rep.updated_by_name || '—'} ({new Date(rep.updated_at).toLocaleString()})
                        </div>

                        {rep.audit_logs?.length > 0 && (
                          <div className="no-print" style={{ marginTop: 8, borderTop: '1px solid #e5e7eb', paddingTop: 8 }}>
                            <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', color: '#6b7280', marginBottom: 4 }}>
                              Audit History ({rep.audit_logs.length})
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                              {rep.audit_logs.map((a) => (
                                <div key={a.id} style={{ fontSize: '0.74rem', color: '#4b5563', background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: 4, padding: '6px 8px' }}>
                                  <div>
                                    <strong>{a.action === 'created' ? 'Created' : 'Updated'}</strong> by{' '}
                                    <strong>{a.actor_name || 'User'}</strong> on {new Date(a.created_at).toLocaleString()}
                                  </div>
                                  {a.previous_values && (
                                    <div>
                                      Prev: Sale {formatPKR(a.previous_values.daily_sales)}, Exp {formatPKR(a.previous_values.daily_expense)}
                                      {a.previous_values.total_profit != null && `, Profit ${formatClosingPKR(a.previous_values.total_profit)}`}
                                      {a.previous_values.cash_counted != null && `, Cash Counted ${formatClosingPKR(a.previous_values.cash_counted)}`}
                                    </div>
                                  )}
                                  <div>
                                    New: Sale {formatPKR(a.new_values?.daily_sales)}, Exp {formatPKR(a.new_values?.daily_expense)}
                                    {a.new_values?.total_profit != null && `, Profit ${formatClosingPKR(a.new_values.total_profit)}`}
                                    {a.new_values?.cash_counted != null && `, Cash Counted ${formatClosingPKR(a.new_values.cash_counted)}`}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {canWrite && (
        <PharmacyReportModal
          isOpen={modalConfig.open}
          initialPharmacyId={modalConfig.pharmacyId}
          initialDate={modalConfig.date}
          onClose={() => setModalConfig({ open: false, pharmacyId: null, date: null })}
          onSaved={() => {
            setLoading(true);
            setReloadTick((t) => t + 1);
          }}
        />
      )}
    </div>
  );
}
