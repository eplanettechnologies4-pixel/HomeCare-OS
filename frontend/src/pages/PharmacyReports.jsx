import React, { useEffect, useState } from 'react';
import useStore from '../store/useStore';
import { apiFetch } from '../services/api';
import PharmacyReportModal from '../components/PharmacyReportModal';
import {
  buildPharmacySummaryCsv,
  formatDaysSubmittedRatio,
  formatPKR,
  getDefaultPharmacyReportRange,
  getKarachiTodayISO,
} from '../utils/adminOverviewHelpers';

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

  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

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

  // Fetch full audit & notes when a Daily row is clicked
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

  const handleDownloadCsv = () => {
    const csv = buildPharmacySummaryCsv(summary);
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
  };

  const pharmacies = summary?.pharmacies || [];
  const buckets = summary?.buckets || [];
  const totals = summary?.totals;
  const isSummaryUnavailable = Boolean(errorMsg) || summary?.available === false;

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
      `}</style>

      {/* Filter & Action Bar */}
      <div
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
            disabled={loading || isSummaryUnavailable || buckets.length === 0}
          >
            Download CSV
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
      <div className="pharmacy-summary-grid">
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
                  </div>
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
                  </div>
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
      <div style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: 8, marginBottom: 20 }}>
        <div style={{ padding: '14px 18px', borderBottom: '1px solid #e5e7eb', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 700, color: '#111827' }}>
              {GROUP_OPTIONS.find((g) => g.id === group)?.label} Pharmacy Breakdown
            </h3>
            <div style={{ fontSize: '0.76rem', color: '#6b7280', marginTop: 2 }}>
              Asia/Karachi dates{group === 'week' ? ' · Weeks run Monday to Sunday' : ''}
              {group === 'day' ? ' · Click any day row to inspect notes & audit history' : ''}
            </div>
          </div>
          <span style={{ fontSize: '0.78rem', color: '#6b7280' }}>
            {buckets.length} {buckets.length === 1 ? 'period' : 'periods'}
          </span>
        </div>

        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Period</th>
                {pharmacies.map((ph) => (
                  <th key={ph.id}>
                    {ph.name} (Sales / Exp / Net)
                  </th>
                ))}
                <th style={{ textAlign: 'right' }}>Combined (Sales / Exp / Net)</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={pharmacies.length + 2} style={{ textAlign: 'center', padding: 36, color: '#6b7280' }}>
                    Loading…
                  </td>
                </tr>
              ) : isSummaryUnavailable ? (
                <tr>
                  <td colSpan={pharmacies.length + 2} style={{ textAlign: 'center', padding: 36, color: '#6b7280' }}>
                    Not available
                  </td>
                </tr>
              ) : buckets.length === 0 ? (
                <tr>
                  <td colSpan={pharmacies.length + 2} style={{ textAlign: 'center', padding: 36, color: '#6b7280' }}>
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
                      <td className="ts" style={{ fontWeight: 700 }}>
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
                          <td key={ph.id}>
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
                                {(group === 'week' || group === 'month' || group === 'all') && (
                                  <div style={{ fontSize: '0.72rem', color: '#6b7280' }}>
                                    {formatDaysSubmittedRatio(cell?.days_submitted, cell?.days_expected)}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                        );
                      })}

                      <td className="ts" style={{ textAlign: 'right' }}>
                        <div style={{ fontWeight: 700 }}>{formatPKR(bucket.combined?.net)}</div>
                        <div style={{ fontSize: '0.74rem', color: '#6b7280' }}>
                          Sales {formatPKR(bucket.combined?.sales)} · Exp {formatPKR(bucket.combined?.expense)}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Daily Detail Panel (shown when a Daily row is clicked) */}
      {group === 'day' && selectedDate && (
        <div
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
                Daily Report Details — {selectedDate}
              </h3>
              <div style={{ fontSize: '0.78rem', color: '#6b7280', marginTop: 2 }}>
                Per-pharmacy figures, notes, submission metadata, and audit history
              </div>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedDate(null)}>
              Close Details
            </button>
          </div>

          {dayError && (
            <div style={{ fontSize: '0.82rem', color: '#b91c1c', marginBottom: 12 }}>
              {dayError}
            </div>
          )}

          {dayLoading ? (
            <div style={{ fontSize: '0.84rem', color: '#6b7280' }}>Loading daily report details…</div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
              {pharmacies.map((ph) => {
                const rep = dayReports.find((r) => r.pharmacy === ph.id);
                return (
                  <div
                    key={ph.id}
                    style={{ border: '1px solid #e5e7eb', borderRadius: 6, padding: 14, background: '#fafafa' }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <strong style={{ fontSize: '0.9rem', color: '#111827' }}>{ph.name}</strong>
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

                    {!rep ? (
                      <div style={{ fontSize: '0.82rem', color: '#6b7280', fontStyle: 'italic' }}>
                        Not submitted
                      </div>
                    ) : (
                      <div style={{ fontSize: '0.82rem', color: '#374151', display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <div>
                          Sales: <strong>{formatPKR(rep.daily_sales)}</strong> · Expense:{' '}
                          <strong>{formatPKR(rep.daily_expense)}</strong> · Net:{' '}
                          <strong>{formatPKR(rep.net)}</strong>
                        </div>
                        <div>Notes: {rep.notes || '—'}</div>
                        <div style={{ fontSize: '0.76rem', color: '#6b7280' }}>
                          Submitted by: {rep.submitted_by_name || '—'} ({new Date(rep.created_at).toLocaleString()})
                        </div>
                        <div style={{ fontSize: '0.76rem', color: '#6b7280' }}>
                          Last edited by: {rep.updated_by_name || '—'} ({new Date(rep.updated_at).toLocaleString()})
                        </div>

                        {rep.audit_logs?.length > 0 && (
                          <div style={{ marginTop: 8, borderTop: '1px solid #e5e7eb', paddingTop: 8 }}>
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
                                      Prev: Sales {formatPKR(a.previous_values.daily_sales)}, Exp {formatPKR(a.previous_values.daily_expense)}
                                    </div>
                                  )}
                                  <div>
                                    New: Sales {formatPKR(a.new_values?.daily_sales)}, Exp {formatPKR(a.new_values?.daily_expense)}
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

