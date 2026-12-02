import React, { useEffect, useState } from 'react';
import useStore from '../store/useStore';
import { apiFetch } from '../services/api';
import {
  canPharmacyUserEditReport,
  formatPKR,
  getKarachiTodayISO,
} from '../utils/adminOverviewHelpers';

export default function PharmacyDailyReport() {
  const currentUser = useStore((s) => s.currentUser);
  const todayKarachi = getKarachiTodayISO();

  const [branch, setBranch] = useState(null);
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Form state
  const [editingReport, setEditingReport] = useState(null);
  const [reportDate, setReportDate] = useState(todayKarachi);
  const [dailySales, setDailySales] = useState('');
  const [dailyExpense, setDailyExpense] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');

  const refreshData = async () => {
    try {
      const [branchRes, repRes] = await Promise.all([
        apiFetch('/pharmacy/branches/'),
        apiFetch('/pharmacy/daily-reports/?page_size=30'),
      ]);
      if (!branchRes.ok || !repRes.ok) {
        throw new Error('Unable to load pharmacy daily reports.');
      }
      const branchData = await branchRes.json();
      const branches = Array.isArray(branchData) ? branchData : (branchData.results || []);
      setBranch(branches[0] || null);

      const repData = await repRes.json();
      const repList = Array.isArray(repData) ? repData : (repData.results || []);
      setReports(repList.slice(0, 30));
      setLoadError('');
    } catch (err) {
      setLoadError(err.message || 'Failed to load pharmacy daily reports.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    Promise.all([
      apiFetch('/pharmacy/branches/'),
      apiFetch('/pharmacy/daily-reports/?page_size=30'),
    ])
      .then(async ([branchRes, repRes]) => {
        if (!branchRes.ok || !repRes.ok) {
          throw new Error('Unable to load pharmacy daily reports.');
        }
        const branchData = await branchRes.json();
        const repData = await repRes.json();
        if (!active) return;
        const branches = Array.isArray(branchData) ? branchData : (branchData.results || []);
        setBranch(branches[0] || null);
        const repList = Array.isArray(repData) ? repData : (repData.results || []);
        setReports(repList.slice(0, 30));
        setLoadError('');
      })
      .catch((err) => {
        if (active) setLoadError(err.message || 'Failed to load pharmacy daily reports.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const resetForm = () => {
    setEditingReport(null);
    setReportDate(getKarachiTodayISO());
    setDailySales('');
    setDailyExpense('');
    setNotes('');
    setFormError('');
  };

  const handleStartEdit = (rep) => {
    setEditingReport(rep);
    setReportDate(rep.report_date);
    setDailySales(String(rep.daily_sales ?? '0'));
    setDailyExpense(String(rep.daily_expense ?? '0'));
    setNotes(rep.notes || '');
    setFormError('');
    setFormSuccess('');
  };

  const salesNum = Number(dailySales);
  const expenseNum = Number(dailyExpense);
  const netPreview =
    dailySales !== '' &&
    dailyExpense !== '' &&
    Number.isFinite(salesNum) &&
    Number.isFinite(expenseNum)
      ? salesNum - expenseNum
      : null;

  const matchingExistingForDate = !editingReport
    ? reports.find((r) => r.report_date === reportDate)
    : editingReport;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setFormSuccess('');

    if (!reportDate) {
      setFormError('Report date is required.');
      return;
    }
    if (reportDate > todayKarachi) {
      setFormError('Report date cannot be in the future (Asia/Karachi).');
      return;
    }
    if (dailySales === '' || !Number.isFinite(salesNum) || salesNum < 0) {
      setFormError('Total sales must be a non-negative number.');
      return;
    }
    if (dailyExpense === '' || !Number.isFinite(expenseNum) || expenseNum < 0) {
      setFormError('Total expense must be a non-negative number.');
      return;
    }

    const targetReport = editingReport || matchingExistingForDate;
    if (targetReport && !canPharmacyUserEditReport(targetReport.report_date, todayKarachi)) {
      setFormError('Pharmacy accounts can only edit reports for today or yesterday (Asia/Karachi).');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        report_date: reportDate,
        daily_sales: salesNum.toFixed(2),
        daily_expense: expenseNum.toFixed(2),
        notes: notes.trim(),
      };
      if (branch?.id) {
        payload.pharmacy = branch.id;
      }

      const url = targetReport
        ? `/pharmacy/daily-reports/${targetReport.id}/`
        : '/pharmacy/daily-reports/';
      const method = targetReport ? 'PATCH' : 'POST';

      const res = await apiFetch(url, {
        method,
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(
          data.detail ||
            data.report_date?.[0] ||
            data.daily_sales?.[0] ||
            data.daily_expense?.[0] ||
            'Failed to save daily report.',
        );
      } else {
        setFormSuccess(
          targetReport
            ? `Updated report for ${data.report_date}.`
            : `Submitted daily report for ${data.report_date}.`,
        );
        resetForm();
        await refreshData();
      }
    } catch (err) {
      setFormError(err.message || 'Network error while saving report.');
    } finally {
      setSubmitting(false);
    }
  };

  const pharmacyDisplayName = branch?.name || currentUser?.pharmacy_name || 'Assigned Pharmacy';

  return (
    <div style={{ maxWidth: 980 }}>
      <div style={{ marginBottom: 20 }}>
        <h2 style={{ margin: 0, fontSize: '1.3rem', fontWeight: 700, color: '#111827' }}>
          {pharmacyDisplayName} — Daily Report
        </h2>
        <p style={{ margin: '4px 0 0', fontSize: '0.84rem', color: '#6b7280' }}>
          Submit total daily sales and expenses (Asia/Karachi). Edits are allowed for today and yesterday only.
        </p>
      </div>

      {loadError && (
        <div style={{ marginBottom: 16, padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 6, color: '#b91c1c', fontSize: '0.85rem' }}>
          {loadError}
        </div>
      )}

      {/* Daily Entry Form */}
      <div
        style={{
          background: '#ffffff',
          border: '1px solid #e5e7eb',
          borderTop: '3px solid var(--primary, #6D28D9)',
          borderRadius: 8,
          padding: 20,
          marginBottom: 24,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div style={{ fontSize: '0.88rem', fontWeight: 700, color: '#111827' }}>
            {editingReport
              ? `Edit Report (${editingReport.report_date})`
              : matchingExistingForDate
              ? `Update Existing Report (${matchingExistingForDate.report_date})`
              : 'Submit Daily Figures'}
          </div>
          {editingReport && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={resetForm}>
              Cancel Edit
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
            <div>
              <label className="form-label" style={{ fontSize: '0.8rem' }}>Report Date</label>
              <input
                type="date"
                className="form-input"
                value={reportDate}
                max={todayKarachi}
                disabled={Boolean(editingReport)}
                onChange={(e) => setReportDate(e.target.value)}
                required
              />
            </div>

            <div>
              <label className="form-label" style={{ fontSize: '0.8rem' }}>Total Sales (PKR)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                className="form-input"
                placeholder="0"
                value={dailySales}
                onChange={(e) => setDailySales(e.target.value)}
                required
              />
            </div>

            <div>
              <label className="form-label" style={{ fontSize: '0.8rem' }}>Total Expense (PKR)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                className="form-input"
                placeholder="0"
                value={dailyExpense}
                onChange={(e) => setDailyExpense(e.target.value)}
                required
              />
            </div>
          </div>

          <div>
            <label className="form-label" style={{ fontSize: '0.8rem' }}>Notes (Optional)</label>
            <textarea
              className="form-input"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional daily closing notes"
            />
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 12,
              background: '#f9fafb',
              border: '1px solid #e5e7eb',
              borderRadius: 6,
              padding: '8px 12px',
              fontSize: '0.84rem',
            }}
          >
            <span>
              Calculated Net (Sales − Expense):{' '}
              <strong>{netPreview !== null ? formatPKR(netPreview) : '—'}</strong>
            </span>
            <button type="submit" className="btn btn-primary btn-sm" disabled={submitting || loading}>
              {submitting
                ? 'Saving…'
                : editingReport || matchingExistingForDate
                ? 'Save Changes'
                : 'Submit Daily Report'}
            </button>
          </div>

          {formError && (
            <div style={{ fontSize: '0.82rem', color: '#b91c1c', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 6, padding: '8px 10px' }}>
              {formError}
            </div>
          )}
          {formSuccess && (
            <div style={{ fontSize: '0.82rem', color: '#065f46', background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: 6, padding: '8px 10px' }}>
              {formSuccess}
            </div>
          )}
        </form>
      </div>

      {/* Last 30 Reports List */}
      <div style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: 8 }}>
        <div style={{ padding: '14px 18px', borderBottom: '1px solid #e5e7eb', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700, color: '#111827' }}>
            Last 30 Daily Reports
          </h3>
          <span style={{ fontSize: '0.78rem', color: '#6b7280' }}>{reports.length} shown</span>
        </div>

        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Total Sales</th>
                <th>Total Expense</th>
                <th>Net</th>
                <th>Notes</th>
                <th>Updated By</th>
                <th style={{ textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan="7" style={{ textAlign: 'center', padding: 28, color: '#6b7280' }}>
                    Loading reports…
                  </td>
                </tr>
              ) : reports.length === 0 ? (
                <tr>
                  <td colSpan="7" style={{ textAlign: 'center', padding: 28, color: '#6b7280' }}>
                    No daily reports submitted yet.
                  </td>
                </tr>
              ) : (
                reports.map((rep) => {
                  const editable = canPharmacyUserEditReport(rep.report_date, todayKarachi);
                  return (
                    <tr key={rep.id}>
                      <td className="ts" style={{ fontWeight: 600 }}>{rep.report_date}</td>
                      <td className="ts">{formatPKR(rep.daily_sales)}</td>
                      <td className="ts">{formatPKR(rep.daily_expense)}</td>
                      <td className="ts" style={{ fontWeight: 700 }}>{formatPKR(rep.net)}</td>
                      <td style={{ fontSize: '0.82rem', color: '#4b5563' }}>{rep.notes || '—'}</td>
                      <td style={{ fontSize: '0.8rem', color: '#6b7280' }}>
                        {rep.updated_by_name || rep.submitted_by_name || '—'}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {editable ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => handleStartEdit(rep)}
                          >
                            Edit
                          </button>
                        ) : (
                          <span style={{ fontSize: '0.75rem', color: '#9ca3af' }}>Locked</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

