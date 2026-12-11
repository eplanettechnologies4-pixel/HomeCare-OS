import React, { useEffect, useState } from 'react';
import { apiFetch } from '../services/api';
import useStore from '../store/useStore';
import { formatPKR, getOverviewBoxTarget } from '../utils/adminOverviewHelpers';
import AdminVisitsMap from './AdminVisitsMap';

function ViewAffordance({ text = 'View →' }) {
  return (
    <span
      style={{
        fontSize: '0.72rem',
        fontWeight: 600,
        color: 'var(--primary, #6D28D9)',
        whiteSpace: 'nowrap',
      }}
    >
      {text}
    </span>
  );
}

function ReportBox({ label, value, detail, loading, unavailable, reason, action, viewText = 'View →', onClick }) {
  const isClickable = typeof onClick === 'function';
  const handleKeyDown = (e) => {
    if (!isClickable) return;
    if (e.target !== e.currentTarget && ['BUTTON', 'A', 'INPUT', 'SELECT'].includes(e.target.tagName)) {
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onClick();
    }
  };

  return (
    <div
      className={`admin-report-box${isClickable ? ' admin-report-box--clickable' : ''}`}
      role={isClickable ? 'button' : undefined}
      tabIndex={isClickable ? 0 : undefined}
      onClick={isClickable ? onClick : undefined}
      onKeyDown={handleKeyDown}
    >
      <div>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <div
            style={{
              fontSize: '0.72rem',
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
              color: '#6b7280',
            }}
          >
            {label}
          </div>
          {action || (isClickable ? <ViewAffordance text={viewText} /> : null)}
        </div>

        <div
          style={{
            fontSize: '1.75rem',
            fontWeight: 700,
            color: '#111827',
            lineHeight: 1.2,
            marginTop: 10,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {loading ? 'Loading…' : unavailable ? 'Not available' : value}
        </div>
      </div>

      <div
        style={{
          fontSize: '0.8rem',
          color: '#4b5563',
          lineHeight: 1.45,
          marginTop: 10,
        }}
      >
        {loading
          ? 'Fetching summary…'
          : unavailable
          ? reason
            ? `Metric could not be computed (${reason})`
            : 'Metric could not be computed'
          : detail}
      </div>
    </div>
  );
}

export default function AdminOverview() {
  const liveVisits = useStore((s) => s.liveVisits);
  const fetchLiveVisits = useStore((s) => s.fetchLiveVisits);
  const navigateWithTarget = useStore((s) => s.navigateWithTarget);

  const [period, setPeriod] = useState('month'); // 'month' | 'today'
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [summaryError, setSummaryError] = useState('');

  const [mapLoading, setMapLoading] = useState(true);
  const [mapError, setMapError] = useState('');

  useEffect(() => {
    let active = true;
    apiFetch(`/dashboard/admin-overview/?period=${encodeURIComponent(period)}`)
      .then((res) => {
        if (!res.ok) throw new Error(`Overview request failed (${res.status})`);
        return res.json();
      })
      .then((data) => {
        if (!active) return;
        setSummary(data);
        setSummaryError('');
      })
      .catch((err) => {
        if (!active) return;
        setSummaryError(err.message || 'Not available');
        setSummary(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [period]);

  useEffect(() => {
    let active = true;
    fetchLiveVisits()
      .then((list) => {
        if (!active) return;
        setMapError(Array.isArray(list) ? '' : 'Not available');
      })
      .catch(() => {
        if (active) setMapError('Not available');
      })
      .finally(() => {
        if (active) setMapLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchLiveVisits]);

  const boxes = summary?.boxes || {};

  const admitted = boxes.admitted_patients;
  const shortTerm = boxes.short_term_and_visits;
  const pharmacy = boxes.pharmacy;
  const equipment = boxes.equipment_rentals;
  const revenue = boxes.revenue;
  const lab = boxes.lab;
  const crm = boxes.crm;

  const isUnavailable = (box) => Boolean(summaryError) || !box || box.available === false;

  const pharmacyBranchLines =
    pharmacy?.available && Array.isArray(pharmacy.branches)
      ? pharmacy.branches.map((b) =>
          b.has_report_today
            ? `${b.pharmacy_name}: Sales ${formatPKR(b.daily_sales)} · Exp ${formatPKR(b.daily_expense)}${
                b.total_profit !== null && b.total_profit !== undefined
                  ? ` · Profit ${formatPKR(b.total_profit)}`
                  : ''
              }`
            : `${b.pharmacy_name}: Report not submitted`,
        )
      : [];

  return (
    <div style={{ width: '100%', maxWidth: '100%', minWidth: 0, boxSizing: 'border-box' }}>
      <style>{`
        .admin-overview-grid {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 16px;
          margin-bottom: 20px;
          width: 100%;
          max-width: 100%;
          min-width: 0;
          box-sizing: border-box;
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
          min-height: 136px;
          min-width: 0;
          max-width: 100%;
          box-sizing: border-box;
          overflow-wrap: anywhere;
          transition: transform 150ms ease, box-shadow 150ms ease, border-color 150ms ease;
        }
        .admin-report-box:hover {
          transform: translateY(-2px);
          box-shadow: 0 6px 16px rgba(109, 40, 217, 0.12);
          border-color: var(--primary, #6D28D9);
        }
        .admin-report-box--clickable {
          cursor: pointer;
        }
        .admin-report-box--clickable:focus-visible {
          outline: 2px solid var(--primary, #6D28D9);
          outline-offset: 2px;
        }
        @media (max-width: 1024px) {
          .admin-overview-grid {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
        }
        @media (max-width: 640px) {
          .admin-overview-grid {
            grid-template-columns: minmax(0, 1fr);
          }
        }
      `}</style>

      <div className="admin-overview-grid">
        {/* 1. Total admitted patients */}
        <ReportBox
          label="Total Admitted Patients"
          loading={loading}
          unavailable={isUnavailable(admitted)}
          reason={admitted?.reason}
          onClick={() => navigateWithTarget(getOverviewBoxTarget('admitted_patients'))}
          viewText="View Long Term →"
          value={admitted?.total_admitted ?? 0}
          detail={`On active roster today: ${admitted?.on_active_roster_today ?? 0}`}
        />

        {/* 2. Short-term services + active visits */}
        <ReportBox
          label="Short-Term Services"
          loading={loading}
          unavailable={isUnavailable(shortTerm)}
          reason={shortTerm?.reason}
          onClick={() => navigateWithTarget(getOverviewBoxTarget('short_term_and_visits', 'all'))}
          viewText="View Short Term →"
          value={shortTerm?.short_term_30_days ?? shortTerm?.short_term_this_month ?? 0}
          detail={
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
                {[
                  { id: 'today', label: `Today: ${shortTerm?.short_term_today ?? 0}` },
                  { id: '7d', label: `7 days: ${shortTerm?.short_term_7_days ?? 0}` },
                  { id: '30d', label: `30 days: ${shortTerm?.short_term_30_days ?? shortTerm?.short_term_this_month ?? 0}` },
                ].map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigateWithTarget(getOverviewBoxTarget('short_term_and_visits', chip.id));
                    }}
                    style={{
                      border: '1px solid #DDD6FE',
                      background: '#F5F3FF',
                      color: '#5B21B6',
                      borderRadius: 6,
                      padding: '2px 7px',
                      fontSize: '0.73rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
              <div>
                Active visits now: {shortTerm?.active_visits_total ?? 0} (Long-term:{' '}
                {shortTerm?.active_long_term ?? 0} · Short-term: {shortTerm?.active_short_term ?? 0})
              </div>
            </>
          }
        />

        {/* 3. Pharmacy (today) — clickable card navigating to Pharmacy Reports */}
        <ReportBox
          label="Pharmacy (Today)"
          loading={loading}
          unavailable={isUnavailable(pharmacy)}
          reason={pharmacy?.reason}
          onClick={() => navigateWithTarget(getOverviewBoxTarget('pharmacy'))}
          value={
            pharmacy?.entered_count > 0
              ? formatPKR(pharmacy?.combined_net)
              : 'Report not submitted'
          }
          action={<ViewAffordance text="View all reports →" />}
          detail={
            <>
              <div>
                Combined: Sales {formatPKR(pharmacy?.combined_sales ?? 0)} · Exp{' '}
                {formatPKR(pharmacy?.combined_expense ?? 0)}
                {pharmacy?.combined_profit !== null && pharmacy?.combined_profit !== undefined
                  ? ` · Profit ${formatPKR(pharmacy.combined_profit)}`
                  : ''}
              </div>
              {pharmacyBranchLines.map((line) => (
                <div key={line}>{line}</div>
              ))}
            </>
          }
        />

        {/* 4. Equipment rentals */}
        <ReportBox
          label="Equipment Rentals"
          loading={loading}
          unavailable={isUnavailable(equipment)}
          reason={equipment?.reason}
          onClick={() => navigateWithTarget(getOverviewBoxTarget('equipment_rentals'))}
          viewText="View Rented →"
          value={equipment?.active_out ?? 0}
          detail={`Active out with patients · Requested: ${equipment?.requested_count ?? 0} · Pickup pending: ${equipment?.pickup_pending_count ?? 0}`}
        />

        {/* 5. Revenue (Net formula) */}
        <ReportBox
          label={`Revenue (${period === 'today' ? 'Today' : 'This Month'})`}
          loading={loading}
          unavailable={isUnavailable(revenue)}
          reason={revenue?.reason}
          onClick={() => navigateWithTarget(getOverviewBoxTarget('revenue'))}
          value={formatPKR(revenue?.net_revenue)}
          action={
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <div
                style={{ display: 'inline-flex', border: '1px solid #d1d5db', borderRadius: 4, overflow: 'hidden' }}
                onClick={(e) => e.stopPropagation()}
              >
                {[
                  { id: 'today', label: 'Today' },
                  { id: 'month', label: 'This month' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setLoading(true);
                      setPeriod(opt.id);
                    }}
                    style={{
                      border: 'none',
                      padding: '2px 8px',
                      fontSize: '0.7rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                      background: period === opt.id ? '#111827' : '#ffffff',
                      color: period === opt.id ? '#ffffff' : '#4b5563',
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <ViewAffordance text="View →" />
            </div>
          }
          detail={
            <>
              <div>
                Home-care collected: {formatPKR(revenue?.homecare_collected)} · Pharmacy sales:{' '}
                {formatPKR(revenue?.pharmacy_sales)} · Pharmacy expense:{' '}
                {formatPKR(revenue?.pharmacy_expense)}
              </div>
              <div style={{ color: '#6b7280', fontSize: '0.74rem', marginTop: 2 }}>
                Net = Home-care collected + Pharmacy sales − Pharmacy expense
              </div>
            </>
          }
        />

        {/* 6. Lab */}
        <ReportBox
          label="Lab"
          loading={loading}
          unavailable={isUnavailable(lab)}
          reason={lab?.reason}
          onClick={() => navigateWithTarget(getOverviewBoxTarget('lab'))}
          viewText="View Pending →"
          value={lab?.pending_orders ?? 0}
          detail={`Pending orders · Reports ready today: ${lab?.reports_ready_today ?? 0}`}
        />

        {/* 7. CRM */}
        <ReportBox
          label="CRM Leads"
          loading={loading}
          unavailable={isUnavailable(crm)}
          reason={crm?.reason}
          onClick={() => navigateWithTarget(getOverviewBoxTarget('crm'))}
          value={crm?.new_this_month ?? 0}
          detail={`New this month · Active / open: ${crm?.open_leads ?? 0} · Converted this month: ${crm?.converted_this_month ?? 0}`}
        />
      </div>

      <AdminVisitsMap
        liveVisits={liveVisits}
        loading={mapLoading}
        error={mapError}
        onOpenLiveTracking={() => navigateWithTarget(getOverviewBoxTarget('map'))}
      />
    </div>
  );
}
