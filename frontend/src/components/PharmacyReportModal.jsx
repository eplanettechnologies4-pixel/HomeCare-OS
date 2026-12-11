import React, { useState, useEffect, useCallback } from 'react';
import useStore from '../store/useStore';
import { apiFetch } from '../services/api';
import { PharmacyClosingSheetForm } from './PharmacyClosingSheet';
import { formatPKR, getKarachiTodayISO } from '../utils/adminOverviewHelpers';
import {
  buildClosingSheetPayload,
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

export default function PharmacyReportModal({
  isOpen,
  initialPharmacyId = null,
  initialDate = null,
  onClose,
  onSaved,
}) {
  const currentUser = useStore((s) => s.currentUser);
  const todayKarachi = getKarachiTodayISO();
  const defaultClosingName =
    (currentUser?.full_name || currentUser?.name || currentUser?.username || '').trim();

  const [pharmacies, setPharmacies] = useState([]);
  const [selectedPharmacyId, setSelectedPharmacyId] = useState('');
  const [reportDate, setReportDate] = useState(initialDate || todayKarachi);
  const [existingReport, setExistingReport] = useState(null);

  const [values, setValues] = useState(() =>
    formStateFromReport(null, {
      defaultUserFullName: defaultClosingName,
      defaultDate: initialDate || todayKarachi,
      defaultTime: getKarachiNowTimeInput(),
    }),
  );
  const [fieldErrors, setFieldErrors] = useState({});
  const [confirming, setConfirming] = useState(false);

  const [loadingBranches, setLoadingBranches] = useState(false);
  const [loadingReport, setLoadingReport] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  // Inline rename / edit location state
  const [editingBranch, setEditingBranch] = useState(false);
  const [branchNameDraft, setBranchNameDraft] = useState('');
  const [branchLocationDraft, setBranchLocationDraft] = useState('');
  const [savingBranch, setSavingBranch] = useState(false);

  const loadBranches = useCallback(async () => {
    setLoadingBranches(true);
    try {
      const res = await apiFetch('/pharmacy/branches/');
      if (!res.ok) throw new Error('Unable to load pharmacy list');
      const data = await res.json();
      const list = Array.isArray(data) ? data : (data.results || []);
      setPharmacies(list);
      const preferred =
        list.find((p) => Number(p.id) === Number(initialPharmacyId)) || list[0];
      if (preferred) {
        setSelectedPharmacyId(String(preferred.id));
        setBranchNameDraft(preferred.name || '');
        setBranchLocationDraft(preferred.location || '');
      }
    } catch (err) {
      setError(err.message || 'Failed to load pharmacies.');
    } finally {
      setLoadingBranches(false);
    }
  }, [initialPharmacyId]);

  const loadReportForSelection = useCallback(
    async (pharmacyId, dateStr) => {
      if (!pharmacyId || !dateStr) {
        setExistingReport(null);
        return;
      }
      setLoadingReport(true);
      setError('');
      setFieldErrors({});
      setConfirming(false);
      setStatusMsg('');
      try {
        const params = new URLSearchParams({
          pharmacy: String(pharmacyId),
          report_date: dateStr,
        });
        const res = await apiFetch(`/pharmacy/daily-reports/?${params.toString()}`);
        if (!res.ok) throw new Error('Unable to check existing report.');
        const data = await res.json();
        const rows = Array.isArray(data) ? data : (data.results || []);
        const found = rows[0] || null;
        setExistingReport(found);
        setValues(
          formStateFromReport(found, {
            defaultUserFullName: defaultClosingName,
            defaultDate: dateStr,
            defaultTime: getKarachiNowTimeInput(),
          }),
        );
      } catch (err) {
        setError(err.message || 'Failed to load existing report.');
      } finally {
        setLoadingReport(false);
      }
    },
    [defaultClosingName],
  );

  useEffect(() => {
    if (isOpen) {
      const targetDate = initialDate || getKarachiTodayISO();
      setReportDate(targetDate);
      setError('');
      setFieldErrors({});
      setConfirming(false);
      setStatusMsg('');
      setEditingBranch(false);
      loadBranches();
    }
  }, [isOpen, initialDate, loadBranches]);

  useEffect(() => {
    if (isOpen && selectedPharmacyId && reportDate) {
      const currentBranch = pharmacies.find((p) => String(p.id) === String(selectedPharmacyId));
      if (currentBranch) {
        setBranchNameDraft(currentBranch.name || '');
        setBranchLocationDraft(currentBranch.location || '');
      }
      loadReportForSelection(selectedPharmacyId, reportDate);
    }
  }, [isOpen, selectedPharmacyId, reportDate, pharmacies, loadReportForSelection]);

  if (!isOpen) return null;

  const selectedBranchObj = pharmacies.find((p) => String(p.id) === String(selectedPharmacyId)) || null;
  const isLegacyExisting = Boolean(existingReport && isLegacyEmptyReport(existingReport));

  const handleSaveBranchDetails = async () => {
    const trimmedName = branchNameDraft.trim();
    const trimmedLocation = branchLocationDraft.trim();
    if (!trimmedName || !selectedPharmacyId) {
      setError('Pharmacy name cannot be empty.');
      return;
    }
    setSavingBranch(true);
    setError('');
    try {
      const res = await apiFetch(`/pharmacy/branches/${selectedPharmacyId}/`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: trimmedName,
          location: trimmedLocation || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.name?.[0] || data.location?.[0] || data.detail || 'Could not update pharmacy details.');
      } else {
        setPharmacies((prev) =>
          prev.map((p) => (String(p.id) === String(selectedPharmacyId) ? data : p)),
        );
        setEditingBranch(false);
        setStatusMsg(
          `Updated pharmacy "${data.name}"${data.location ? ` (${data.location})` : ''}.`,
        );
        if (onSaved) onSaved();
      }
    } catch (err) {
      setError(err.message || 'Network error updating pharmacy.');
    } finally {
      setSavingBranch(false);
    }
  };

  const handleChangeField = (key, val) => {
    if (key === 'report_date') {
      setReportDate(val);
    }
    setValues((prev) => ({ ...prev, [key]: val }));
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setError('');
  };

  const handleReviewSubmit = (e) => {
    e.preventDefault();
    setError('');
    setStatusMsg('');

    if (!selectedPharmacyId) {
      setError('Please select a pharmacy.');
      return;
    }

    const check = validateClosingSheetForm(values, {
      isLegacyUnfilledEdit: isLegacyExisting,
      todayKarachiISO: todayKarachi,
    });
    setFieldErrors(check.errors);
    if (!check.valid) {
      setError('Please fix the highlighted closing sheet fields.');
      return;
    }
    setConfirming(true);
  };

  const handleConfirmSubmit = async () => {
    setError('');
    setStatusMsg('');
    setSubmitting(true);
    try {
      const payload = buildClosingSheetPayload(values, {
        pharmacyId: Number(selectedPharmacyId),
        isLegacyUnfilledEdit: isLegacyExisting,
      });
      const url = existingReport
        ? `/pharmacy/daily-reports/${existingReport.id}/`
        : '/pharmacy/daily-reports/';
      const method = existingReport ? 'PATCH' : 'POST';

      const res = await apiFetch(url, {
        method,
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        const apiErrs = extractApiFieldErrors(data);
        setFieldErrors(apiErrs);
        const firstFieldMsg = Object.values(apiErrs)[0];
        setError(data.detail || data.error || firstFieldMsg || 'Unable to save pharmacy daily report.');
        setConfirming(false);
      } else {
        setExistingReport(data);
        setValues(
          formStateFromReport(data, {
            defaultUserFullName: defaultClosingName,
            defaultDate: data.report_date,
            defaultTime: getKarachiNowTimeInput(),
          }),
        );
        setConfirming(false);
        setStatusMsg(
          existingReport
            ? 'Daily pharmacy report updated and audit entry recorded.'
            : 'Daily pharmacy report submitted.',
        );
        if (onSaved) onSaved(data);
      }
    } catch (err) {
      setError(err.message || 'Network error while saving report.');
      setConfirming(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div
        className="modal"
        style={{
          width: 680,
          maxWidth: '96vw',
          maxHeight: '92vh',
          overflowY: 'auto',
          border: '1px solid #d1d5db',
          boxShadow: 'none',
          background: '#ffffff',
        }}
      >
        <div
          className="modal-header"
          style={{ borderBottom: '1px solid #e5e7eb', padding: '14px 20px' }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: '#111827' }}>
              Daily Pharmacy Report
            </h3>
            <div style={{ fontSize: '0.78rem', color: '#6b7280', marginTop: 2 }}>
              Closing sheet entry & edit for administrators (Asia/Karachi)
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            disabled={submitting}
          >
            Close
          </button>
        </div>

        <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Pharmacy selector + rename/location edit */}
          <div style={{ background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: 6, padding: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <label style={{ fontSize: '0.8rem', fontWeight: 600, color: '#374151' }}>
                Select Pharmacy Branch
              </label>
              {selectedPharmacyId && !editingBranch && (
                <button
                  type="button"
                  onClick={() => setEditingBranch(true)}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    fontSize: '0.75rem',
                    color: '#6D28D9',
                    fontWeight: 600,
                    cursor: 'pointer',
                    textDecoration: 'underline',
                  }}
                >
                  Edit branch name / location
                </button>
              )}
            </div>

            {loadingBranches ? (
              <div style={{ fontSize: '0.8rem', color: '#6b7280' }}>Loading pharmacies…</div>
            ) : (
              <select
                className="form-select"
                value={selectedPharmacyId}
                disabled={confirming || submitting}
                onChange={(e) => setSelectedPharmacyId(e.target.value)}
                required
              >
                {pharmacies.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}{p.location ? ` (${p.location})` : ''}
                  </option>
                ))}
              </select>
            )}

            {editingBranch && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto auto', gap: 8, marginTop: 10, alignItems: 'center' }}>
                <input
                  type="text"
                  className="form-input"
                  value={branchNameDraft}
                  onChange={(e) => setBranchNameDraft(e.target.value)}
                  placeholder="Branch name"
                />
                <input
                  type="text"
                  className="form-input"
                  value={branchLocationDraft}
                  onChange={(e) => setBranchLocationDraft(e.target.value)}
                  placeholder="Branch location (e.g. F-7 Markaz, Islamabad)"
                />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={handleSaveBranchDetails}
                  disabled={savingBranch}
                >
                  {savingBranch ? 'Saving…' : 'Save'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setEditingBranch(false)}
                >
                  Cancel
                </button>
              </div>
            )}
          </div>

          {loadingReport ? (
            <div style={{ fontSize: '0.82rem', color: '#6b7280', padding: '12px 0' }}>
              Checking existing entry…
            </div>
          ) : (
            <PharmacyClosingSheetForm
              heading=""
              branchName={selectedBranchObj?.name || ''}
              branchLocation={selectedBranchObj?.location || ''}
              values={values}
              onChangeField={handleChangeField}
              fieldErrors={fieldErrors}
              todayKarachi={todayKarachi}
              isLegacyExisting={isLegacyExisting}
              confirming={confirming}
              submitting={submitting}
              onReviewSubmit={handleReviewSubmit}
              onConfirmSubmit={handleConfirmSubmit}
              onCancelConfirm={() => setConfirming(false)}
              onCancelEdit={onClose}
              submitLabel={existingReport ? 'Review Changes' : 'Review & Submit Report'}
              confirmLabel={existingReport ? 'Confirm & Update Report' : 'Confirm & Save Report'}
              childrenTop={
                existingReport && (
                  <div
                    style={{
                      fontSize: '0.78rem',
                      color: '#374151',
                      background: '#f9fafb',
                      border: '1px solid #e5e7eb',
                      borderRadius: 6,
                      padding: '8px 10px',
                    }}
                  >
                    Editing existing report for <strong>{existingReport.pharmacy_name}</strong> on{' '}
                    <strong>{existingReport.report_date}</strong>
                    {existingReport.updated_by_name ? ` (last updated by ${existingReport.updated_by_name})` : ''}.
                  </div>
                )
              }
            />
          )}

          {error && (
            <div style={{ fontSize: '0.8rem', color: '#b91c1c', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 6, padding: '8px 10px' }}>
              {error}
            </div>
          )}
          {statusMsg && (
            <div style={{ fontSize: '0.8rem', color: '#065f46', background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: 6, padding: '8px 10px' }}>
              {statusMsg}
            </div>
          )}

          {/* Edit History */}
          {existingReport?.audit_logs?.length > 0 && (
            <div style={{ borderTop: '1px solid #e5e7eb', paddingTop: 10 }}>
              <div style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#6b7280', marginBottom: 6 }}>
                Edit History ({existingReport.audit_logs.length})
              </div>
              <div style={{ maxHeight: 150, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                {existingReport.audit_logs.map((entry) => (
                  <div
                    key={entry.id}
                    style={{ fontSize: '0.74rem', color: '#4b5563', border: '1px solid #f3f4f6', borderRadius: 4, padding: '6px 8px' }}
                  >
                    <div>
                      <strong>{entry.action === 'created' ? 'Submitted' : 'Edited'}</strong> by{' '}
                      <strong>{entry.actor_name || 'Admin'}</strong> on{' '}
                      {new Date(entry.created_at).toLocaleString()}
                    </div>
                    <div>
                      Sale: {formatPKR(entry.new_values?.daily_sales)} · Exp: {formatPKR(entry.new_values?.daily_expense)}
                      {entry.new_values?.total_profit != null && ` · Profit: ${formatClosingPKR(entry.new_values.total_profit)}`}
                      {entry.new_values?.cash_counted != null && ` · Cash Counted: ${formatClosingPKR(entry.new_values.cash_counted)}`}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
