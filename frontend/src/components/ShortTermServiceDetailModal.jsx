import React, { useState, useEffect, useCallback } from 'react';
import {
  X, Clock, User, Phone, MapPin, FileText, ShieldCheck,
  AlertTriangle, CheckCircle2, Receipt, Plus, CornerDownRight, UserPlus
} from 'lucide-react';
import { apiFetch } from '../services/api';
import useStore from '../store/useStore';

function formatPkt(dtStr) {
  if (!dtStr) return '—';
  try {
    return `${new Date(dtStr).toLocaleString('en-GB', {
      timeZone: 'Asia/Karachi',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })} (PKT)`;
  } catch {
    return String(dtStr);
  }
}

export default function ShortTermServiceDetailModal({ booking, onClose, onUpdated }) {
  const currentRole = useStore((s) => s.currentRole);
  const navigateWithTarget = useStore((s) => s.navigateWithTarget);
  const fetchBookings = useStore((s) => s.fetchBookings);
  const convertPatientToLongTerm = useStore((s) => s.convertPatientToLongTerm);

  const [notes, setNotes] = useState([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [notesError, setNotesError] = useState('');

  const [showAddNote, setShowAddNote] = useState(false);
  const [correctsId, setCorrectsId] = useState(null);
  const [serviceGiven, setServiceGiven] = useState(booking?.requested_item || booking?.service_type_display || '');
  const [itemOrMed, setItemOrMed] = useState('');
  const [dose, setDose] = useState('');
  const [remarks, setRemarks] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const [overrideReason, setOverrideReason] = useState('');
  const [showOverrideForm, setShowOverrideForm] = useState(false);
  const [overriding, setOverriding] = useState(false);

  const [showAdmitConfirm, setShowAdmitConfirm] = useState(false);
  const [admitting, setAdmitting] = useState(false);
  const [actionBanner, setActionBanner] = useState(null);

  const canConvertLongTerm = ['super_admin', 'admin'].includes(currentRole);
  const canOverrideComplete = ['super_admin', 'admin', 'care_manager'].includes(currentRole);
  const canAddServiceNote = ['super_admin', 'admin', 'branch_manager', 'care_manager', 'nurse', 'doctor', 'physiotherapist', 'physio', 'speech_therapist', 'speech', 'psychotherapist', 'psychologist', 'dietician', 'nutritionist'].includes(currentRole);

  const loadNotes = useCallback(async () => {
    if (!booking?.id) return;
    setNotesLoading(true);
    setNotesError('');
    try {
      const res = await apiFetch(`/bookings/${booking.id}/service-notes/`);
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setNotes(Array.isArray(data.results) ? data.results : []);
      } else {
        setNotesError(data.detail || 'Could not load service notes.');
      }
    } catch {
      setNotesError('Network error while loading service notes.');
    } finally {
      setNotesLoading(false);
    }
  }, [booking?.id]);

  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

  if (!booking) return null;

  const patientId = booking.patient_id || booking.patient?.id || booking.patient;
  const patientName = booking.patient_name || 'Patient';
  const patientPhone = booking.patient_phone || booking.patient?.phone || '—';
  const isAlreadyLongTerm = booking.patient_care_type === 'LONG_TERM';

  const handleSaveNote = async (e) => {
    e.preventDefault();
    if (!serviceGiven.trim()) {
      setNotesError('Please enter the service given.');
      return;
    }
    setSavingNote(true);
    setNotesError('');
    try {
      const payload = {
        service_given: serviceGiven.trim(),
        item_or_medicine: itemOrMed.trim(),
        dose: dose.trim(),
        site_or_remarks: remarks.trim(),
      };
      if (correctsId) {
        payload.corrects = correctsId;
      }
      const res = await apiFetch(`/bookings/${booking.id}/service-notes/`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotesError(data.detail || 'Failed to save service note.');
      } else {
        setItemOrMed('');
        setDose('');
        setRemarks('');
        setCorrectsId(null);
        setShowAddNote(false);
        await loadNotes();
        await fetchBookings();
        if (onUpdated) onUpdated();
        setActionBanner({ type: 'success', text: 'Service note recorded.' });
      }
    } catch {
      setNotesError('Network error while saving service note.');
    } finally {
      setSavingNote(false);
    }
  };

  const handleAdminOverride = async (e) => {
    e.preventDefault();
    setOverriding(true);
    setNotesError('');
    try {
      const res = await apiFetch(`/bookings/${booking.id}/admin-complete-override/`, {
        method: 'POST',
        body: JSON.stringify({ reason: overrideReason.trim() || 'Admin completion override' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotesError(data.detail || 'Failed to complete booking override.');
      } else {
        setShowOverrideForm(false);
        setOverrideReason('');
        await fetchBookings();
        if (onUpdated) onUpdated();
        setActionBanner({ type: 'success', text: 'Booking marked completed via admin override.' });
      }
    } catch {
      setNotesError('Network error while completing override.');
    } finally {
      setOverriding(false);
    }
  };

  const handleConfirmAdmit = async () => {
    if (!patientId) return;
    setAdmitting(true);
    const res = await convertPatientToLongTerm(patientId);
    setAdmitting(false);
    if (res.success) {
      setShowAdmitConfirm(false);
      setActionBanner({ type: 'success', text: `${patientName} admitted as Long-Term Patient. Bookings and service notes preserved.` });
      if (onUpdated) onUpdated();
    } else {
      setNotesError(res.error || 'Failed to admit patient as long term.');
      setShowAdmitConfirm(false);
    }
  };

  return (
    <div>
      <div className="drawer-backdrop" onClick={onClose} />
      <div className="drawer" style={{ width: 640, maxWidth: '96vw' }}>
        <div className="drawer-header" style={{ background: '#4c1d95', padding: '18px 24px', color: 'white' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h2 style={{ fontFamily: 'var(--font-heading)', fontSize: '1.1rem', margin: 0, color: 'white' }}>
                {patientName}
              </h2>
              <span className="badge" style={{ background: 'rgba(255,255,255,0.2)', color: 'white', fontSize: '0.7rem' }}>
                {isAlreadyLongTerm ? 'Long Term' : 'Short-Term Service'}
              </span>
              {booking.patient_has_clinical_records && (
                <span className="badge" style={{ background: '#FEF3C7', color: '#92400E', fontSize: '0.68rem' }}>
                  Has earlier clinical records
                </span>
              )}
            </div>
            <div style={{ color: 'rgba(255,255,255,0.8)', fontSize: '0.78rem', marginTop: 4 }}>
              Booking #{booking.id} · {booking.patient_mr || 'MR-N/A'} · {booking.service_type_display || booking.service_type}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-sm"
            onClick={onClose}
            style={{ color: 'white', borderColor: 'rgba(255,255,255,0.35)' }}
          >
            <X size={15} />
          </button>
        </div>

        <div className="drawer-body" style={{ padding: '20px 24px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {actionBanner && (
            <div style={{
              padding: '10px 14px',
              borderRadius: 10,
              background: actionBanner.type === 'success' ? '#ECFDF5' : '#FEF2F2',
              border: `1px solid ${actionBanner.type === 'success' ? '#A7F3D0' : '#FECACA'}`,
              color: actionBanner.type === 'success' ? '#065F46' : '#991B1B',
              fontSize: '0.84rem',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}>
              <CheckCircle2 size={16} />
              <span>{actionBanner.text}</span>
            </div>
          )}

          {/* Details Summary */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 12, padding: 14 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.84rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#475569' }}>
                <Phone size={14} /> <strong>Contact:</strong> <span>{patientPhone}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#475569' }}>
                <MapPin size={14} /> <strong>Address:</strong> <span>{booking.address || '—'}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#475569' }}>
                <Clock size={14} /> <strong>Scheduled:</strong> <span>{formatPkt(booking.scheduled_time)}</span>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.84rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#475569' }}>
                <User size={14} /> <strong>Assigned Staff:</strong> <span>{booking.staff_name || booking.assigned_staff_name || 'Unassigned'}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#475569' }}>
                <FileText size={14} /> <strong>Requested Item:</strong> <span>{booking.requested_item || booking.service_type_display || '—'}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#475569' }}>
                <ShieldCheck size={14} /> <strong>Visit Check-in/Out:</strong>{' '}
                <span>
                  {booking.visit_checkin_time ? formatPkt(booking.visit_checkin_time) : 'Not started'}
                  {booking.visit_checkout_time ? ` → ${formatPkt(booking.visit_checkout_time)}` : ''}
                </span>
              </div>
            </div>
          </div>

          {/* Action Toolbar */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                onClose();
                navigateWithTarget({ page: 'billing' });
              }}
              style={{ gap: 6 }}
            >
              <Receipt size={14} /> View Billing ({booking.payment_status_display || booking.payment_status || 'Invoice'})
            </button>

            {canOverrideComplete && booking.status !== 'completed' && booking.status !== 'cancelled' && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowOverrideForm((v) => !v)}
                style={{ gap: 6, color: '#B45309', borderColor: '#FDE68A' }}
              >
                <AlertTriangle size={14} /> Admin Complete Override
              </button>
            )}

            {canConvertLongTerm && !isAlreadyLongTerm && patientId && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setShowAdmitConfirm(true)}
                style={{ gap: 6, marginLeft: 'auto' }}
              >
                <UserPlus size={14} /> Admit as long term
              </button>
            )}
          </div>

          {showOverrideForm && (
            <form onSubmit={handleAdminOverride} style={{ background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#92400E' }}>
                Complete Short-Term Booking Without Service Note (Audited)
              </div>
              <input
                className="form-input"
                placeholder="Reason for admin completion override..."
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                required
              />
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowOverrideForm(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={overriding}>
                  {overriding ? 'Completing...' : 'Confirm Override Complete'}
                </button>
              </div>
            </form>
          )}

          {/* Confirmation Dialog for Admit as Long Term */}
          {showAdmitConfirm && (
            <div style={{ background: '#F5F3FF', border: '1px solid #DDD6FE', borderRadius: 12, padding: 14 }}>
              <div style={{ fontWeight: 700, fontSize: '0.92rem', color: '#4C1D95', marginBottom: 6 }}>
                Admit {patientName} as Long-Term Patient?
              </div>
              <p style={{ fontSize: '0.83rem', color: '#475569', margin: '0 0 12px 0' }}>
                This converts the patient from Short Term to Long Term so they appear under Patient File and Long Term management. All existing bookings and short-term service notes will be preserved under “Earlier services”.
              </p>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowAdmitConfirm(false)} disabled={admitting}>Cancel</button>
                <button type="button" className="btn btn-primary btn-sm" onClick={handleConfirmAdmit} disabled={admitting}>
                  {admitting ? 'Admitting...' : 'Confirm Admit as Long Term'}
                </button>
              </div>
            </div>
          )}

          {/* Service Notes (Append-only) */}
          <div style={{ border: '1px solid #E2E8F0', borderRadius: 12, padding: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.94rem', color: '#0F172A' }}>
                  Service Notes ({notes.length})
                </div>
                <div style={{ fontSize: '0.75rem', color: '#64748B' }}>
                  Append-only record of treatment given during this visit
                </div>
              </div>
              {canAddServiceNote && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    setCorrectsId(null);
                    setShowAddNote((v) => !v);
                  }}
                  style={{ gap: 5 }}
                >
                  <Plus size={14} /> Add Service Note
                </button>
              )}
            </div>

            {notesError && (
              <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', padding: '8px 12px', borderRadius: 8, fontSize: '0.82rem', marginBottom: 10 }}>
                {notesError}
              </div>
            )}

            {showAddNote && (
              <form onSubmit={handleSaveNote} style={{ background: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: 10, padding: 12, marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {correctsId && (
                  <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#6D28D9', display: 'flex', alignItems: 'center', gap: 5 }}>
                    <CornerDownRight size={13} /> Writing correction addendum to Note #{correctsId}
                  </div>
                )}
                <div className="grid-2" style={{ gap: 8 }}>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.76rem' }}>Service Given *</label>
                    <input
                      className="form-input"
                      value={serviceGiven}
                      onChange={(e) => setServiceGiven(e.target.value)}
                      placeholder="e.g. IV Cannulation / IM Injection"
                      required
                    />
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.76rem' }}>Item / Medicine</label>
                    <input
                      className="form-input"
                      value={itemOrMed}
                      onChange={(e) => setItemOrMed(e.target.value)}
                      placeholder="e.g. Ceftriaxone 1g / 22G Cannula"
                    />
                  </div>
                </div>
                <div className="grid-2" style={{ gap: 8 }}>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.76rem' }}>Dose / Quantity</label>
                    <input
                      className="form-input"
                      value={dose}
                      onChange={(e) => setDose(e.target.value)}
                      placeholder="e.g. 1g IV / 100ml NS"
                    />
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.76rem' }}>Site / Remarks</label>
                    <input
                      className="form-input"
                      value={remarks}
                      onChange={(e) => setRemarks(e.target.value)}
                      placeholder="e.g. Left forearm, tolerated well"
                    />
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => { setShowAddNote(false); setCorrectsId(null); }}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={savingNote}>
                    {savingNote ? 'Saving...' : 'Save Service Note'}
                  </button>
                </div>
              </form>
            )}

            {notesLoading ? (
              <div style={{ fontSize: '0.84rem', color: '#64748B', padding: '12px 0' }}>Loading service notes...</div>
            ) : notes.length === 0 ? (
              <div style={{ fontSize: '0.84rem', color: '#64748B', padding: '10px 0' }}>
                No service notes recorded yet for this visit.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {notes.map((note) => (
                  <div key={note.id} style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 10, padding: '10px 12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ fontWeight: 700, fontSize: '0.86rem', color: '#0F172A' }}>
                        {note.service_given}
                        {note.corrects && (
                          <span style={{ marginLeft: 8, fontSize: '0.72rem', fontWeight: 600, color: '#6D28D9', background: '#F5F3FF', padding: '1px 7px', borderRadius: 999 }}>
                            Correction to #{note.corrects}
                          </span>
                        )}
                      </div>
                      {canAddServiceNote && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            setCorrectsId(note.id);
                            setServiceGiven(note.service_given || '');
                            setItemOrMed(note.item_or_medicine || '');
                            setDose(note.dose || '');
                            setRemarks('');
                            setShowAddNote(true);
                          }}
                          style={{ padding: '2px 8px', fontSize: '0.72rem' }}
                        >
                          Add Correction
                        </button>
                      )}
                    </div>
                    {(note.item_or_medicine || note.dose) && (
                      <div style={{ fontSize: '0.8rem', color: '#334155', marginTop: 4 }}>
                        {note.item_or_medicine ? `Item/Med: ${note.item_or_medicine}` : ''}
                        {note.item_or_medicine && note.dose ? ' · ' : ''}
                        {note.dose ? `Dose: ${note.dose}` : ''}
                      </div>
                    )}
                    {note.site_or_remarks && (
                      <div style={{ fontSize: '0.79rem', color: '#475569', marginTop: 3 }}>
                        {note.site_or_remarks}
                      </div>
                    )}
                    <div style={{ fontSize: '0.72rem', color: '#94A3B8', marginTop: 5 }}>
                      By {note.performed_by_name || note.recorded_by_name || 'Staff'} · {formatPkt(note.performed_at || note.created_at)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
