import React, { useState, useEffect, useCallback } from 'react';
import { apiFetch } from '../services/api';
import { formatPKR, getKarachiTodayISO } from '../utils/adminOverviewHelpers';

export default function PharmacyReportModal({
  isOpen,
  initialPharmacyId = null,
  initialDate = null,
  onClose,
  onSaved,
}) {
  const todayKarachi = getKarachiTodayISO();

  const [pharmacies, setPharmacies] = useState([]);
  const [selectedPharmacyId, setSelectedPharmacyId] = useState('');
  const [reportDate, setReportDate] = useState(initialDate || todayKarachi);
  const [dailySales, setDailySales] = useState('');
  const [dailyExpense, setDailyExpense] = useState('');
  const [notes, setNotes] = useState('');
  const [existingReport, setExistingReport] = useState(null);

  const [loadingBranches, setLoadingBranches] = useState(false);
  const [loadingReport, setLoadingReport] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  // Inline rename pharmacy state
  const [editingName, setEditingName] = useState(false);
  const [branchNameDraft, setBranchNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);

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
      }
    } catch (err) {
      setError(err.message || 'Failed to load pharmacies.');
    } finally {
      setLoadingBranches(false);
    }
  }, [initialPharmacyId]);

  const loadReportForSelection = useCallback(async (pharmacyId, dateStr) => {
    if (!pharmacyId || !dateStr) {
      setExistingReport(null);
      return;
    }
    setLoadingReport(true);
    setError('');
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
      if (found) {
        setDailySales(String(found.daily_sales ?? '0'));
        setDailyExpense(String(found.daily_expense ?? '0'));
        setNotes(found.notes || '');
      } else {
        setDailySales('');
        setDailyExpense('');
        setNotes('');
      }
    } catch (err) {
      setError(err.message || 'Failed to load existing report.');
    } finally {
      setLoadingReport(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setReportDate(initialDate || getKarachiTodayISO());
      setError('');
      setStatusMsg('');
      setEditingName(false);
      loadBranches();
    }
  }, [isOpen, initialDate, loadBranches]);

  useEffect(() => {
    if (isOpen && selectedPharmacyId && reportDate) {
      const currentBranch = pharmacies.find((p) => String(p.id) === String(selectedPharmacyId));
      if (currentBranch) {
        setBranchNameDraft(currentBranch.name || '');
      }
      loadReportForSelection(selectedPharmacyId, reportDate);
    }
  }, [isOpen, selectedPharmacyId, reportDate, pharmacies, loadReportForSelection]);

  if (!isOpen) return null;

  const salesNum = Number(dailySales);
  const expenseNum = Number(dailyExpense);
  const previewNet =
    dailySales !== '' &&
    dailyExpense !== '' &&
    Number.isFinite(salesNum) &&
    Number.isFinite(expenseNum)
      ? salesNum - expenseNum
      : null;

  const handleRenamePharmacy = async () => {
    const trimmed = branchNameDraft.trim();
    if (!trimmed || !selectedPharmacyId) return;
    setSavingName(true);
    setError('');
    try {
      const res = await apiFetch(`/pharmacy/branches/${selectedPharmacyId}/`, {
        method: 'PATCH',
        body: JSON.stringify({ name: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.name?.[0] || data.detail || 'Could not rename pharmacy.');
      } else {
        setPharmacies((prev) =>
          prev.map((p) => (String(p.id) === String(selectedPharmacyId) ? data : p)),
        );
        setEditingName(false);
        setStatusMsg(`Renamed pharmacy to "${data.name}".`);
        if (onSaved) onSaved();
      }
    } catch (err) {
      setError(err.message || 'Network error renaming pharmacy.');
    } finally {
      setSavingName(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setStatusMsg('');

    if (!selectedPharmacyId) {
      setError('Please select a pharmacy.');
      return;
    }
    if (!reportDate) {
      setError('Please choose a report date.');
      return;
    }
    if (reportDate > todayKarachi) {
      setError('Report date cannot be in the future (Asia/Karachi).');
      return;
    }
    if (dailySales === '' || !Number.isFinite(salesNum) || salesNum < 0) {
      setError('Please enter a non-negative Daily Sales amount in PKR.');
      return;
    }
    if (dailyExpense === '' || !Number.isFinite(expenseNum) || expenseNum < 0) {
      setError('Please enter a non-negative Daily Expense amount in PKR.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        pharmacy: Number(selectedPharmacyId),
        report_date: reportDate,
        daily_sales: salesNum.toFixed(2),
        daily_expense: expenseNum.toFixed(2),
        notes: notes.trim(),
      };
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
        const msg =
          data.detail ||
          data.daily_sales?.[0] ||
          data.daily_expense?.[0] ||
          data.report_date?.[0] ||
          'Unable to save pharmacy daily report.';
        setError(msg);
      } else {
        setExistingReport(data);
        setStatusMsg(
          existingReport
            ? 'Daily pharmacy report updated and audit entry recorded.'
            : 'Daily pharmacy report submitted.',
        );
        if (onSaved) onSaved(data);
      }
    } catch (err) {
      setError(err.message || 'Network error while saving report.');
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
          width: 560,
          maxWidth: '95vw',
          maxHeight: '90vh',
          overflowY: 'auto',
          border: '1px solid #d1d5db',
          boxShadow: 'none',
          background: '#ffffff',
        }}
      >
        <div
          className="modal-header"
          style={{ borderBottom: '1px solid #e5e7eb', padding: '16px 20px' }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: '#111827' }}>
              Pharmacy Daily Report
            </h3>
            <div style={{ fontSize: '0.78rem', color: '#6b7280', marginTop: 2 }}>
              Manual daily sales & expense entry (Asia/Karachi)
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

        <form onSubmit={handleSubmit} style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Pharmacy selector + rename */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <label style={{ fontSize: '0.8rem', fontWeight: 600, color: '#374151' }}>
                Pharmacy
              </label>
              {selectedPharmacyId && !editingName && (
                <button
                  type="button"
                  onClick={() => setEditingName(true)}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    fontSize: '0.75rem',
                    color: '#2563eb',
                    cursor: 'pointer',
                    textDecoration: 'underline',
                  }}
                >
                  Rename selected pharmacy
                </button>
              )}
            </div>

            {loadingBranches ? (
              <div style={{ fontSize: '0.8rem', color: '#6b7280' }}>Loading pharmacies…</div>
            ) : (
              <select
                className="form-select"
                value={selectedPharmacyId}
                onChange={(e) => setSelectedPharmacyId(e.target.value)}
                required
              >
                {pharmacies.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}

            {editingName && (
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <input
                  type="text"
                  className="form-input"
                  value={branchNameDraft}
                  onChange={(e) => setBranchNameDraft(e.target.value)}
                  placeholder="Enter pharmacy name"
                />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={handleRenamePharmacy}
                  disabled={savingName}
                >
                  {savingName ? 'Saving…' : 'Save Name'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setEditingName(false)}
                >
                  Cancel
                </button>
              </div>
            )}
          </div>

          {/* Date */}
          <div>
            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#374151', marginBottom: 4 }}>
              Report Date (Asia/Karachi)
            </label>
            <input
              type="date"
              className="form-input"
              value={reportDate}
              max={todayKarachi}
              onChange={(e) => setReportDate(e.target.value)}
              required
            />
          </div>

          {loadingReport ? (
            <div style={{ fontSize: '0.8rem', color: '#6b7280' }}>Checking existing entry…</div>
          ) : (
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
          )}

          {/* Sales & Expense */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#374151', marginBottom: 4 }}>
                Daily Sales (PKR)
              </label>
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
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#374151', marginBottom: 4 }}>
                Daily Expense (PKR)
              </label>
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

          <div
            style={{
              fontSize: '0.82rem',
              color: '#111827',
              background: '#f9fafb',
              border: '1px solid #e5e7eb',
              borderRadius: 6,
              padding: '8px 10px',
              display: 'flex',
              justifyContent: 'space-between',
            }}
          >
            <span>Calculated Net (Sales − Expense)</span>
            <strong>{previewNet !== null ? formatPKR(previewNet) : '—'}</strong>
          </div>

          {/* Notes */}
          <div>
            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#374151', marginBottom: 4 }}>
              Notes (Optional)
            </label>
            <textarea
              className="form-input"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional summary or reconciliation note"
            />
          </div>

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
              <div style={{ maxHeight: 140, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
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
                      Sales: {formatPKR(entry.new_values?.daily_sales)} · Expense: {formatPKR(entry.new_values?.daily_expense)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={submitting || loadingReport}>
              {submitting
                ? 'Saving…'
                : existingReport
                ? 'Update Existing Report'
                : 'Submit Daily Report'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

