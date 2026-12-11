import React, { useEffect, useState } from 'react';
import useStore from '../store/useStore';
import { apiFetch } from '../services/api';
import { PharmacyClosingSheetForm } from '../components/PharmacyClosingSheet';
import {
  canPharmacyUserEditReport,
  formatPKR,
  getKarachiTodayISO,
} from '../utils/adminOverviewHelpers';
import {
  buildClosingSheetPayload,
  computeCashCounted,
  formatClosingPKR,
  formStateFromReport,
  getKarachiNowTimeInput,
  isLegacyEmptyReport,
  validateClosingSheetForm,
} from '../utils/pharmacyClosingSheetHelpers';

function extractApiFieldErrors(data) {
  if (!data || typeof data !== 'object') return {};
  const mapped = {};
  Object.entries(data).forEach(([k, v]) => {
    if (k === 'detail' || k === 'error') return;
    if (Array.isArray(v) && v.length > 0) mapped[k] = String(v[0]);
    else if (typeof v === 'string') mapped[k] = v;
  });
  return mapped;
}

export default function PharmacyDailyReport() {
  const currentUser = useStore((s) => s.currentUser);
  const todayKarachi = getKarachiTodayISO();
  const defaultClosingName =
    (currentUser?.full_name || currentUser?.name || currentUser?.username || '').trim();

  const [branch, setBranch] = useState(null);
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [editingReport, setEditingReport] = useState(null);
  const [values, setValues] = useState(() =>
    formStateFromReport(null, {
      defaultUserFullName: defaultClosingName,
      defaultDate: todayKarachi,
      defaultTime: getKarachiNowTimeInput(),
    }),
  );
  const [fieldErrors, setFieldErrors] = useState({});
  const [confirming, setConfirming] = useState(false);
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
    setConfirming(false);
    setFieldErrors({});
    setFormError('');
    setValues(
      formStateFromReport(null, {
        defaultUserFullName: defaultClosingName,
        defaultDate: getKarachiTodayISO(),
        defaultTime: getKarachiNowTimeInput(),
      }),
    );
  };

  const handleStartEdit = (rep) => {
    setEditingReport(rep);
    setConfirming(false);
    setFieldErrors({});
    setFormError('');
    setFormSuccess('');
    setValues(
      formStateFromReport(rep, {
        defaultUserFullName: defaultClosingName,
        defaultDate: rep.report_date,
        defaultTime: getKarachiNowTimeInput(),
      }),
    );
  };

  const handleChangeField = (key, val) => {
    setValues((prev) => ({ ...prev, [key]: val }));
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setFormError('');
  };

  const matchingExistingForDate = !editingReport
    ? reports.find((r) => r.report_date === values.report_date)
    : editingReport;
  const targetReport = editingReport || matchingExistingForDate || null;
  const isLegacyExisting = Boolean(targetReport && isLegacyEmptyReport(targetReport));

  const handleReviewSubmit = (e) => {
    e.preventDefault();
    setFormError('');
    setFormSuccess('');

    if (targetReport && !canPharmacyUserEditReport(targetReport.report_date, todayKarachi)) {
      setFormError('Pharmacy accounts can only edit reports for today or yesterday (Asia/Karachi).');
      return;
    }

    const check = validateClosingSheetForm(values, {
      isLegacyUnfilledEdit: isLegacyExisting,
      todayKarachiISO: todayKarachi,
    });
    setFieldErrors(check.errors);
    if (!check.valid) {
      setFormError('Please fix the highlighted closing sheet fields before continuing.');
      return;
    }
    setConfirming(true);
  };

  const handleConfirmSubmit = async () => {
    setFormError('');
    setFormSuccess('');

    if (targetReport && !canPharmacyUserEditReport(targetReport.report_date, todayKarachi)) {
      setFormError('Pharmacy accounts can only edit reports for today or yesterday (Asia/Karachi).');
      setConfirming(false);
      return;
    }

    setSubmitting(true);
    try {
      const payload = buildClosingSheetPayload(values, {
        pharmacyId: branch?.id || currentUser?.pharmacy_id || null,
        isLegacyUnfilledEdit: isLegacyExisting,
      });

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
        const apiFieldErrs = extractApiFieldErrors(data);
        setFieldErrors(apiFieldErrs);
        const firstFieldMsg = Object.values(apiFieldErrs)[0];
        setFormError(data.detail || data.error || firstFieldMsg || 'Failed to save daily report.');
        setConfirming(false);
      } else {
        setFormSuccess(
          targetReport
            ? `Updated Daily Pharmacy Report for ${data.report_date}.`
            : `Submitted Daily Pharmacy Report for ${data.report_date}.`,
        );
        resetForm();
        await refreshData();
      }
    } catch (err) {
      setFormError(err.message || 'Network error while saving report.');
      setConfirming(false);
    } finally {
      setSubmitting(false);
    }
  };

  const pharmacyDisplayName = branch?.name || currentUser?.pharmacy_name || 'Assigned Pharmacy';
  const pharmacyLocation = branch?.location || currentUser?.pharmacy_location || '';

  return (
    <div style={{ maxWidth: 1020 }}>
      <div style={{ marginBottom: 18 }}>
        <h2 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 700, color: '#111827' }}>
          Daily Pharmacy Report
        </h2>
        <p style={{ margin: '4px 0 0', fontSize: '0.84rem', color: '#6b7280' }}>
          {pharmacyDisplayName}
          {pharmacyLocation ? ` · ${pharmacyLocation}` : ''} · Edits are allowed for today and yesterday only (Asia/Karachi).
        </p>
      </div>

      {loadError && (
        <div style={{ marginBottom: 16, padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 6, color: '#b91c1c', fontSize: '0.85rem' }}>
          {loadError}
        </div>
      )}

      {/* Daily Closing Sheet Card */}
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
        <PharmacyClosingSheetForm
          heading={
            editingReport
              ? `Daily Pharmacy Report — Edit (${editingReport.report_date})`
              : matchingExistingForDate
              ? `Daily Pharmacy Report — Update (${matchingExistingForDate.report_date})`
              : 'Daily Pharmacy Report'
          }
          branchName={pharmacyDisplayName}
          branchLocation={pharmacyLocation}
          values={values}
          onChangeField={handleChangeField}
          fieldErrors={fieldErrors}
          dateDisabled={Boolean(editingReport)}
          todayKarachi={todayKarachi}
          isLegacyExisting={isLegacyExisting}
          confirming={confirming}
          submitting={submitting}
          onReviewSubmit={handleReviewSubmit}
          onConfirmSubmit={handleConfirmSubmit}
          onCancelConfirm={() => setConfirming(false)}
          onCancelEdit={editingReport ? resetForm : null}
          submitLabel={targetReport ? 'Review Changes' : 'Review & Submit Report'}
          confirmLabel={targetReport ? 'Confirm & Update Report' : 'Confirm & Submit Report'}
        />

        {formError && (
          <div style={{ marginTop: 12, fontSize: '0.82rem', color: '#b91c1c', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 6, padding: '8px 10px' }}>
            {formError}
          </div>
        )}
        {formSuccess && (
          <div style={{ marginTop: 12, fontSize: '0.82rem', color: '#065f46', background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: 6, padding: '8px 10px' }}>
            {formSuccess}
          </div>
        )}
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
                <th>Invoices</th>
                <th>Total Sale</th>
                <th>Total Profit</th>
                <th>Total Expense</th>
                <th>Cash Counted</th>
                <th>Closing Person</th>
                <th style={{ textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan="8" style={{ textAlign: 'center', padding: 28, color: '#6b7280' }}>
                    Loading reports…
                  </td>
                </tr>
              ) : reports.length === 0 ? (
                <tr>
                  <td colSpan="8" style={{ textAlign: 'center', padding: 28, color: '#6b7280' }}>
                    No daily reports submitted yet.
                  </td>
                </tr>
              ) : (
                reports.map((rep) => {
                  const editable = canPharmacyUserEditReport(rep.report_date, todayKarachi);
                  const cc =
                    rep.cash_counted != null
                      ? rep.cash_counted
                      : computeCashCounted(rep.cash_in_counter, rep.cash_in_account);
                  return (
                    <tr key={rep.id}>
                      <td className="ts" style={{ fontWeight: 600 }}>{rep.report_date}</td>
                      <td className="ts" style={{ fontSize: '0.78rem', color: '#4b5563' }}>
                        {rep.first_invoice || rep.last_invoice
                          ? `${rep.first_invoice || '—'} → ${rep.last_invoice || '—'}`
                          : '—'}
                      </td>
                      <td className="ts">{formatPKR(rep.daily_sales)}</td>
                      <td className="ts">
                        {rep.total_profit != null ? formatClosingPKR(rep.total_profit) : '—'}
                      </td>
                      <td className="ts">{formatPKR(rep.daily_expense)}</td>
                      <td className="ts" style={{ fontWeight: 600 }}>
                        {cc != null ? formatClosingPKR(cc) : '—'}
                      </td>
                      <td style={{ fontSize: '0.8rem', color: '#4b5563' }}>
                        {rep.closing_person_name
                          ? `${rep.closing_person_name}${rep.closing_person_initials ? ` (${rep.closing_person_initials})` : ''}`
                          : rep.updated_by_name || rep.submitted_by_name || '—'}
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
