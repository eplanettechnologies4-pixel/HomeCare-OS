import React, { useState } from 'react';
import {
  Clock, MapPin, Phone, Play, Square, FileText, Plus,
  CheckCircle2, AlertCircle, CornerDownRight
} from 'lucide-react';
import apiFetch from '../services/api';

function formatPktTime(dtStr) {
  if (!dtStr) return '—';
  try {
    return `${new Date(dtStr).toLocaleString('en-GB', {
      timeZone: 'Asia/Karachi',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    })} (PKT)`;
  } catch {
    return String(dtStr);
  }
}

async function readOptionalGeo() {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return {};
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({}), 3500);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        clearTimeout(timer);
        resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      () => {
        clearTimeout(timer);
        resolve({});
      },
      { enableHighAccuracy: true, timeout: 3000, maximumAge: 60000 }
    );
  });
}

export default function ShortTermServiceCard({ service, allowVisitFlow = true, onUpdated }) {
  const bookingId = service.booking_id || service.id;
  const patientId = service.patient_id;
  const patientName = service.patient_name || 'Patient';
  const mrNumber = service.patient_mr || service.mr_number || 'MR-N/A';
  const phone = service.patient_phone || '';
  const address = service.address || service.location || '—';
  const serviceTitle = service.service_type_display || service.visit_type || 'Short-Term Service';
  const requestedItem = service.requested_item || '';
  const activeVisit = service.active_visit || null;
  const notes = Array.isArray(service.service_notes) ? service.service_notes : [];

  const [showNoteForm, setShowNoteForm] = useState(false);
  const [correctsId, setCorrectsId] = useState(null);
  const [serviceGiven, setServiceGiven] = useState(requestedItem || serviceTitle);
  const [itemOrMed, setItemOrMed] = useState('');
  const [dose, setDose] = useState('');
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const handleStartVisit = async () => {
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const geo = await readOptionalGeo();
      const res = await apiFetch('/staff-portal/visit/start/', {
        method: 'POST',
        body: JSON.stringify({
          patient_id: patientId,
          booking_id: bookingId,
          ...geo,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.detail || 'Could not start visit.');
      } else {
        setSuccessMsg('Visit started.');
        if (onUpdated) await onUpdated();
      }
    } catch {
      setErrorMsg('Network error starting visit.');
    } finally {
      setBusy(false);
    }
  };

  const handleEndVisit = async () => {
    if (!activeVisit?.id) return;
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const geo = await readOptionalGeo();
      const res = await apiFetch('/staff-portal/visit/end/', {
        method: 'POST',
        body: JSON.stringify({
          visit_id: activeVisit.id,
          ...geo,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.detail || 'Could not end visit.');
        if (data.code === 'service_note_required') {
          setShowNoteForm(true);
        }
      } else {
        setSuccessMsg('Visit completed.');
        if (onUpdated) await onUpdated();
      }
    } catch {
      setErrorMsg('Network error ending visit.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveServiceNote = async (e) => {
    e.preventDefault();
    if (!serviceGiven.trim()) {
      setErrorMsg('Please specify the service given.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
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
      const res = await apiFetch(`/bookings/${bookingId}/service-notes/`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.detail || 'Could not save service note.');
      } else {
        setItemOrMed('');
        setDose('');
        setRemarks('');
        setCorrectsId(null);
        setShowNoteForm(false);
        setSuccessMsg('Service note recorded.');
        if (onUpdated) await onUpdated();
      }
    } catch {
      setErrorMsg('Network error saving service note.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        background: '#FFFFFF',
        borderRadius: 16,
        border: activeVisit ? '2px solid #7C3AED' : '1px solid #DDD6FE',
        padding: 16,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        boxShadow: '0 2px 10px rgba(109, 40, 217, 0.05)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 800, fontSize: '0.96rem', color: '#1E1B4B' }}>{patientName}</span>
            <span style={{ fontSize: '0.72rem', fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: '#F5F3FF', color: '#6D28D9', border: '1px solid #DDD6FE' }}>
              Short-Term Service
            </span>
            <span style={{ fontSize: '0.72rem', fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: '#F1F5F9', color: '#334155' }}>
              {service.status_display || service.status}
            </span>
          </div>
          <div style={{ fontSize: '0.78rem', color: '#64748B', marginTop: 3 }}>
            {mrNumber} · Booking #{bookingId} · <strong>{serviceTitle}</strong>{requestedItem ? ` — ${requestedItem}` : ''}
          </div>
        </div>
        <div style={{ fontSize: '0.76rem', color: '#475569', display: 'flex', alignItems: 'center', gap: 5 }}>
          <Clock size={13} />
          <span>{formatPktTime(service.scheduled_time)}</span>
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: '0.8rem', color: '#475569' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <MapPin size={13} /> {address}
        </span>
        {phone && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Phone size={13} /> {phone}
          </span>
        )}
      </div>

      {service.special_instructions && (
        <div style={{ fontSize: '0.8rem', color: '#92400E', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 8, padding: '6px 10px' }}>
          Instructions: {service.special_instructions}
        </div>
      )}

      {errorMsg && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.8rem', color: '#991B1B', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 8, padding: '8px 10px' }}>
          <AlertCircle size={15} /> <span>{errorMsg}</span>
        </div>
      )}
      {successMsg && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.8rem', color: '#065F46', background: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: 8, padding: '8px 10px' }}>
          <CheckCircle2 size={15} /> <span>{successMsg}</span>
        </div>
      )}

      {/* Action Buttons (No Patient File / Vitals / MAR / Nurse Note buttons) */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        {allowVisitFlow && !activeVisit && service.status !== 'completed' && service.status !== 'cancelled' && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy}
            onClick={handleStartVisit}
            style={{ gap: 5 }}
          >
            <Play size={13} /> Start Visit
          </button>
        )}
        {allowVisitFlow && activeVisit && (
          <>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#065F46', background: '#DCFCE7', padding: '4px 10px', borderRadius: 999 }}>
              In Progress since {formatPktTime(activeVisit.checkin_time)}
            </span>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={busy}
              onClick={handleEndVisit}
              style={{ gap: 5 }}
            >
              <Square size={12} /> End Visit
            </button>
          </>
        )}
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => { setCorrectsId(null); setShowNoteForm((v) => !v); }}
          style={{ gap: 5 }}
        >
          <Plus size={13} /> {showNoteForm ? 'Close Note Form' : 'Record Service Note'}
        </button>
      </div>

      {/* Inline Append-only Service Note Form */}
      {showNoteForm && (
        <form onSubmit={handleSaveServiceNote} style={{ background: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {correctsId && (
            <div style={{ fontSize: '0.76rem', fontWeight: 700, color: '#6D28D9', display: 'flex', alignItems: 'center', gap: 4 }}>
              <CornerDownRight size={13} /> Correction addendum to Service Note #{correctsId}
            </div>
          )}
          <div className="grid-2" style={{ gap: 8 }}>
            <input
              className="form-input"
              placeholder="Service given *"
              value={serviceGiven}
              onChange={(e) => setServiceGiven(e.target.value)}
              required
            />
            <input
              className="form-input"
              placeholder="Item / medicine used"
              value={itemOrMed}
              onChange={(e) => setItemOrMed(e.target.value)}
            />
          </div>
          <div className="grid-2" style={{ gap: 8 }}>
            <input
              className="form-input"
              placeholder="Dose / quantity"
              value={dose}
              onChange={(e) => setDose(e.target.value)}
            />
            <input
              className="form-input"
              placeholder="Site / remarks"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setShowNoteForm(false); setCorrectsId(null); }}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? 'Saving...' : 'Save Service Note'}
            </button>
          </div>
        </form>
      )}

      {/* Existing Append-Only Service Notes */}
      {notes.length > 0 && (
        <div style={{ borderTop: '1px solid #E2E8F0', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#475569', display: 'flex', alignItems: 'center', gap: 5 }}>
            <FileText size={12} /> Recorded Service Notes ({notes.length})
          </div>
          {notes.map((n) => (
            <div key={n.id} style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 8, padding: '8px 10px', fontSize: '0.78rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <span style={{ fontWeight: 700, color: '#0F172A' }}>
                  {n.service_given}
                  {n.corrects ? ` (Correction to #${n.corrects})` : ''}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setCorrectsId(n.id);
                    setServiceGiven(n.service_given || '');
                    setItemOrMed(n.item_or_medicine || '');
                    setDose(n.dose || '');
                    setRemarks('');
                    setShowNoteForm(true);
                  }}
                  style={{ padding: '1px 7px', fontSize: '0.7rem' }}
                >
                  Correct
                </button>
              </div>
              {(n.item_or_medicine || n.dose || n.site_or_remarks) && (
                <div style={{ color: '#475569', marginTop: 2 }}>
                  {[n.item_or_medicine, n.dose, n.site_or_remarks].filter(Boolean).join(' · ')}
                </div>
              )}
              <div style={{ fontSize: '0.7rem', color: '#94A3B8', marginTop: 2 }}>
                {n.performed_by_name || 'Staff'} · {formatPktTime(n.performed_at || n.created_at)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

