import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Search, UserCheck, Calendar, Clock, Phone, MapPin, Car,
  CheckCircle2, AlertCircle, Plus, KeyRound, Copy, Users, FileText
} from 'lucide-react';
import useStore from '../store/useStore';
import { apiFetch } from '../services/api';
import AddPatientModal from '../components/AddPatientModal';
import {
  SERVICE_CATEGORIES,
  getItemsByCategory,
  findCatalogItem,
} from '../data/serviceCatalog';
import { buildDutyPinShareMessage } from '../utils/pinHelpers';

const SHIFT_PRESETS = [
  { name: 'Morning (8h)', start: '08:00', end: '16:00' },
  { name: 'Evening (8h)', start: '16:00', end: '00:00' },
  { name: 'Night (8h)', start: '00:00', end: '08:00' },
  { name: '12h Day', start: '08:00', end: '20:00' },
  { name: '12h Night', start: '20:00', end: '08:00' },
];

const WEEKDAYS = [
  { key: 'mon', label: 'Mon' },
  { key: 'tue', label: 'Tue' },
  { key: 'wed', label: 'Wed' },
  { key: 'thu', label: 'Thu' },
  { key: 'fri', label: 'Fri' },
  { key: 'sat', label: 'Sat' },
  { key: 'sun', label: 'Sun' },
];

function transportBadgeLabel(mode, driverName) {
  if (mode === 'company_daily') {
    return driverName ? `Company Daily (${driverName})` : 'By Company — Daily';
  }
  if (mode === 'by_patient') {
    return 'By Patient';
  }
  return 'No Transport';
}

export default function StaffDuties() {
  const patients = useStore((s) => s.patients) || [];
  const staff = useStore((s) => s.staff) || [];
  const catalog = useStore((s) => s.catalog);
  const currentRole = useStore((s) => s.currentRole);
  const dutyTargetPatientId = useStore((s) => s.dutyTargetPatientId);
  const setDutyTargetPatientId = useStore((s) => s.setDutyTargetPatientId);
  const fetchPatients = useStore((s) => s.fetchPatients);
  const fetchStaff = useStore((s) => s.fetchStaff);
  const fetchBookings = useStore((s) => s.fetchBookings);
  const fetchCatalog = useStore((s) => s.fetchCatalog);
  const navigateWithTarget = useStore((s) => s.navigateWithTarget);
  const setSelectedPatient = useStore((s) => s.setSelectedPatient);

  const [showAddPatient, setShowAddPatient] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPatientId, setSelectedPatientId] = useState(dutyTargetPatientId || null);

  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryData, setSummaryData] = useState(null);

  const todayStr = new Date().toISOString().split('T')[0];

  // Duty assignment form state
  const [careTypeOverride, setCareTypeOverride] = useState('LONG_TERM');
  const [careManagerId, setCareManagerId] = useState('');
  const [staffId, setStaffId] = useState('');
  const [supervisorId, setSupervisorId] = useState('');
  const [buddyId, setBuddyId] = useState('');
  const [scheduleScope, setScheduleScope] = useState('weekly'); // 'single' | 'weekly' | 'monthly'
  const [weeks, setWeeks] = useState(1);
  const [repeatDays, setRepeatDays] = useState(['mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
  const [date, setDate] = useState(todayStr);
  const [repeatUntil, setRepeatUntil] = useState('');
  const [startTime, setStartTime] = useState('08:00');
  const [endTime, setEndTime] = useState('16:00');
  const [isPublished, setIsPublished] = useState(true);

  // Short-term service details
  const [targetBookingId, setTargetBookingId] = useState('');
  const [serviceType, setServiceType] = useState('short_service');
  const [requestedItem, setRequestedItem] = useState('');
  const [shiftDuration, setShiftDuration] = useState('2_hours');
  const [amount, setAmount] = useState('2500');
  const [paymentMethod, setPaymentMethod] = useState('cash_on_delivery');
  const [notes, setNotes] = useState('');

  // Transportation fields
  const [transportMode, setTransportMode] = useState('none'); // 'none' | 'company_daily' | 'by_patient'
  const [driverId, setDriverId] = useState('');
  const [driverPickupTime, setDriverPickupTime] = useState('');
  const [transportNotes, setTransportNotes] = useState('');

  // Submission status
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState(null);
  const [revealedPin, setRevealedPin] = useState(null);
  const [pinCopyState, setPinCopyState] = useState('');

  useEffect(() => {
    if (patients.length === 0) fetchPatients();
    if (staff.length === 0) fetchStaff();
    fetchCatalog();
  }, [patients.length, staff.length, fetchPatients, fetchStaff, fetchCatalog]);

  useEffect(() => {
    if (dutyTargetPatientId) {
      setSelectedPatientId(dutyTargetPatientId);
      setDutyTargetPatientId(null);
    }
  }, [dutyTargetPatientId, setDutyTargetPatientId]);

  const loadPatientSummary = useCallback(async (pid) => {
    if (!pid) {
      setSummaryData(null);
      return;
    }
    setSummaryLoading(true);
    try {
      const res = await apiFetch(`/staff/roster/patient-summary/${pid}/`);
      if (res.ok) {
        const json = await res.json();
        setSummaryData(json);
        const p = json.patient;
        if (p) {
          setCareTypeOverride(p.care_type === 'LONG_TERM' ? 'LONG_TERM' : 'SHORT_TERM');
          setCareManagerId(p.assigned_care_manager ? String(p.assigned_care_manager) : '');
          // Default to first pending short-term booking if short term
          if (p.care_type !== 'LONG_TERM' && Array.isArray(json.bookings)) {
            const pendingB = json.bookings.find((b) => b.care_type !== 'LONG_TERM' && b.status === 'pending');
            if (pendingB) {
              setTargetBookingId(String(pendingB.id));
              if (pendingB.service_type) setServiceType(pendingB.service_type);
              if (pendingB.requested_item) setRequestedItem(pendingB.requested_item);
              if (pendingB.amount != null) setAmount(String(pendingB.amount));
              if (pendingB.transport_mode) setTransportMode(pendingB.transport_mode);
            } else {
              setTargetBookingId('');
            }
          } else {
            setTargetBookingId('');
          }
        }
      }
    } catch {
      // fallback to store patient
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedPatientId) {
      setSubmitError('');
      setSubmitSuccess(null);
      setRevealedPin(null);
      loadPatientSummary(selectedPatientId);
    } else {
      setSummaryData(null);
    }
  }, [selectedPatientId, loadPatientSummary]);

  const filteredPatients = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return patients.slice(0, 12);
    return patients
      .filter((p) => {
        const hay = `${p.full_name || ''} ${p.mr_number || ''} ${p.phone || ''} ${p.primary_diagnosis || ''}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 20);
  }, [patients, searchQuery]);

  const activePatient = useMemo(() => {
    if (summaryData?.patient && Number(summaryData.patient.id) === Number(selectedPatientId)) {
      return summaryData.patient;
    }
    return patients.find((p) => Number(p.id) === Number(selectedPatientId)) || null;
  }, [summaryData, patients, selectedPatientId]);

  const clinicalStaff = useMemo(
    () =>
      staff.filter(
        (s) =>
          s.is_active &&
          s.lifecycle_stage !== 'trainee' &&
          ['nurse', 'doctor', 'physio', 'physiotherapist', 'speech', 'speech_therapist', 'psychologist', 'psychotherapist', 'dietician', 'nutritionist'].includes(s.role)
      ),
    [staff]
  );

  const careManagers = useMemo(
    () => staff.filter((s) => s.is_active && ['care_manager', 'doctor', 'branch_manager', 'admin'].includes(s.role)),
    [staff]
  );

  const drivers = useMemo(
    () => staff.filter((s) => s.is_active && s.role === 'delivery_rider'),
    [staff]
  );

  const supervisors = useMemo(
    () => staff.filter((s) => s.is_active && ['admin', 'care_manager', 'doctor', 'nurse'].includes(s.role)),
    [staff]
  );

  const toggleWeekday = (dayKey) => {
    setRepeatDays((prev) =>
      prev.includes(dayKey) ? prev.filter((d) => d !== dayKey) : [...prev, dayKey]
    );
  };

  const handleShortTermCategoryChange = (catId) => {
    setServiceType(catId);
    const items = getItemsByCategory(catId, catalog);
    const first = items[0];
    if (first) {
      setRequestedItem(first.name);
      if (first.price_min != null) setAmount(String(first.price_min));
    } else {
      setRequestedItem('');
    }
  };

  const handleShortTermItemChange = (itemName) => {
    setRequestedItem(itemName);
    const item = findCatalogItem(serviceType, itemName, catalog);
    if (item && item.price_min != null) {
      setAmount(String(item.price_min));
    }
  };

  const handleAssignSubmit = async (e) => {
    e.preventDefault();
    if (!activePatient) {
      setSubmitError('Search and select a patient first.');
      return;
    }
    if (careTypeOverride === 'LONG_TERM' && !staffId) {
      setSubmitError('Please select the primary Nurse / Staff member for the Long-Term roster.');
      return;
    }
    if (careTypeOverride === 'SHORT_TERM' && !staffId) {
      setSubmitError('Please select a Clinician / Staff member for this Short-Term shift.');
      return;
    }

    setSubmitting(true);
    setSubmitError('');
    setSubmitSuccess(null);
    setRevealedPin(null);

    try {
      const payload = {
        patient_id: activePatient.id,
        care_type: careTypeOverride,
        staff_id: Number(staffId),
        care_manager_id: careManagerId ? Number(careManagerId) : null,
        supervisor_id: supervisorId ? Number(supervisorId) : null,
        buddy_staff_id: buddyId ? Number(buddyId) : null,
        date,
        start_time: startTime,
        end_time: endTime,
        schedule_scope: careTypeOverride === 'LONG_TERM' ? scheduleScope : 'single',
        weeks: Number(weeks) || 1,
        repeat_days: careTypeOverride === 'LONG_TERM' && scheduleScope !== 'single' ? repeatDays : null,
        repeat_until: repeatUntil || null,
        is_published: isPublished,
        transport_mode: transportMode,
        transport_needed: transportMode !== 'none',
        driver_id: transportMode === 'company_daily' && driverId ? Number(driverId) : null,
        driver_pickup_time: transportMode !== 'none' && driverPickupTime ? driverPickupTime : null,
        transport_notes: transportNotes.trim(),
        notes: notes.trim(),
      };

      if (careTypeOverride === 'SHORT_TERM') {
        if (targetBookingId) payload.booking_id = Number(targetBookingId);
        payload.service_type = serviceType;
        payload.requested_item = requestedItem;
        payload.shift_duration = shiftDuration;
        payload.amount = amount;
        payload.payment_method = paymentMethod;
      }

      const res = await apiFetch('/staff/roster/assign-patient-duty/', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSubmitError(data.error || data.detail || 'Failed to assign duty.');
      } else {
        setSubmitSuccess(data);
        if (data.duty_pin_id && ['super_admin', 'admin'].includes(currentRole)) {
          try {
            const pinRes = await apiFetch(`/staff/duty-pins/${data.duty_pin_id}/reveal/`);
            if (pinRes.ok) {
              setRevealedPin(await pinRes.json());
            }
          } catch {
            // ignore pin reveal error
          }
        }
        await Promise.all([
          fetchPatients(),
          fetchBookings(),
          loadPatientSummary(activePatient.id),
        ]);
      }
    } catch (err) {
      setSubmitError(err?.message || 'Network error while assigning duty.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Header */}
      <div className="section-header" style={{ marginBottom: 4 }}>
        <div>
          <div style={{ display: 'inline-block', fontSize: '0.7rem', fontWeight: 800, color: '#6D28D9', background: '#F5F3FF', border: '1px solid #DDD6FE', padding: '2px 9px', borderRadius: 999, marginBottom: 4 }}>
            STEP 2 OF 2 · SEARCH PATIENT → AUTO-LOAD DATA → ASSIGN STAFF, CARE MANAGER & TRANSPORT
          </div>
          <h1 className="page-title">Staff Duties & Assignments</h1>
          <p className="page-subtitle">
            Search any patient to auto-fill details, then update Weekly/Monthly Roster (Long Term) or assign a Shift (Short Term)
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setShowAddPatient(true)}
          style={{ gap: 6 }}
        >
          <Plus size={15} /> Step 1: Add New Patient
        </button>
      </div>

      {/* Patient Search & Quick Picker Card */}
      <div className="card" style={{ padding: 18, borderTop: '4px solid #6D28D9' }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
          <div className="search-input-wrap" style={{ flex: '1 1 320px' }}>
            <Search size={15} />
            <input
              type="text"
              className="form-input search-input"
              placeholder="Search Patient by Name, MR#, Phone, or Diagnosis..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          {activePatient && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setSelectedPatient(activePatient);
                navigateWithTarget({
                  page: activePatient.care_type === 'LONG_TERM' ? 'patient-file' : 'patients',
                  patientsTab: activePatient.care_type === 'LONG_TERM' ? 'LONG_TERM' : 'SHORT_TERM',
                });
              }}
              style={{ gap: 5 }}
            >
              <FileText size={14} /> Open {activePatient.care_type === 'LONG_TERM' ? 'Patient File' : 'Short-Term List'} →
            </button>
          )}
        </div>

        {/* Clickable Patient Pills */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, maxHeight: 150, overflowY: 'auto' }}>
          {filteredPatients.length === 0 ? (
            <div style={{ fontSize: '0.84rem', color: 'var(--status-grey)', padding: '6px 2px' }}>
              No matching patients found. Click &ldquo;Step 1: Add New Patient&rdquo; to register one.
            </div>
          ) : (
            filteredPatients.map((p) => {
              const selected = Number(selectedPatientId) === Number(p.id);
              const isLt = p.care_type === 'LONG_TERM';
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedPatientId(p.id)}
                  style={{
                    padding: '7px 12px',
                    borderRadius: 10,
                    border: selected ? '1.5px solid #6D28D9' : '1px solid #CBD5E1',
                    background: selected ? '#F5F3FF' : '#FFFFFF',
                    color: selected ? '#4C1D95' : '#1E293B',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: '0.82rem',
                    fontWeight: selected ? 700 : 600,
                    textAlign: 'left',
                  }}
                >
                  <span>{p.full_name || `${p.first_name || ''} ${p.last_name || ''}`.trim()}</span>
                  <span style={{ fontSize: '0.72rem', color: '#64748B', fontFamily: 'var(--font-mono)' }}>{p.mr_number}</span>
                  <span
                    className={`badge ${isLt ? 'badge-teal' : 'badge-amber'}`}
                    style={{ fontSize: '0.66rem' }}
                  >
                    {isLt ? 'Long Term' : 'Short Term'}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Main Workspace: Only when a Patient is Selected */}
      {!activePatient ? (
        <div className="card" style={{ padding: 48, textAlign: 'center', color: 'var(--status-grey)' }}>
          <Users size={34} style={{ margin: '0 auto 10px', color: '#6D28D9' }} />
          <div style={{ fontWeight: 700, fontSize: '1rem', color: '#1E1B4B' }}>Select or Search a Patient Above</div>
          <p style={{ margin: '6px 0 0', fontSize: '0.86rem' }}>
            All patient demographics, address, diagnosis, Care Manager, and existing roster/shifts will auto-populate for assignment.
          </p>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.35fr) minmax(0, 1fr)', gap: 18, alignItems: 'start' }}>
          {/* LEFT: Auto-Populated Patient Strip + Assignment Form */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {/* Auto-populated Patient Card */}
            <div className="card" style={{ padding: 16, background: '#FAF5FF', border: '1px solid #DDD6FE' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <h2 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800, color: '#1E1B4B' }}>
                      {activePatient.full_name}
                    </h2>
                    <span className="badge badge-teal" style={{ fontFamily: 'var(--font-mono)', fontSize: '0.72rem' }}>
                      {activePatient.mr_number}
                    </span>
                    <span className={`badge ${activePatient.care_type === 'LONG_TERM' ? 'badge-green' : 'badge-amber'}`} style={{ fontSize: '0.7rem' }}>
                      {activePatient.care_type === 'LONG_TERM' ? 'Permanent (Long Term)' : 'Short Term'}
                    </span>
                  </div>
                  <div style={{ fontSize: '0.82rem', color: '#475569', marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 14 }}>
                    <span><strong>Age/Sex:</strong> {activePatient.age ?? '—'}y {activePatient.gender_display || activePatient.gender || ''}</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Phone size={12} /> {activePatient.phone || '—'}</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><MapPin size={12} /> {activePatient.address || '—'}</span>
                  </div>
                  <div style={{ fontSize: '0.82rem', color: '#334155', marginTop: 4 }}>
                    <strong>Diagnosis:</strong> {activePatient.primary_diagnosis || 'Not recorded'} ·{' '}
                    <strong>Current Care Manager:</strong> {activePatient.care_manager_name || 'Unassigned'}
                  </div>
                </div>
                {summaryLoading && <span style={{ fontSize: '0.76rem', color: '#6D28D9', fontWeight: 600 }}>Syncing patient schedule…</span>}
              </div>
            </div>

            {/* Duty Assignment Form */}
            <form className="card" onSubmit={handleAssignSubmit} style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <UserCheck size={17} style={{ color: '#6D28D9' }} />
                  {careTypeOverride === 'LONG_TERM'
                    ? 'Long-Term Roster Assignment (Weekly / Monthly)'
                    : 'Short-Term Service Shift Assignment'}
                </h3>
                <div style={{ display: 'flex', gap: 6 }}>
                  {[
                    { key: 'LONG_TERM', label: 'Long Term Roster' },
                    { key: 'SHORT_TERM', label: 'Short Term Shift' },
                  ].map((mode) => (
                    <button
                      key={mode.key}
                      type="button"
                      onClick={() => setCareTypeOverride(mode.key)}
                      style={{
                        padding: '4px 10px',
                        borderRadius: 8,
                        border: careTypeOverride === mode.key ? '1.5px solid #6D28D9' : '1px solid #CBD5E1',
                        background: careTypeOverride === mode.key ? '#6D28D9' : '#FFFFFF',
                        color: careTypeOverride === mode.key ? '#FFFFFF' : '#475569',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>

              {submitError && (
                <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', padding: '10px 12px', borderRadius: 8, fontSize: '0.84rem', display: 'flex', gap: 8, alignItems: 'center' }}>
                  <AlertCircle size={16} /> <span>{submitError}</span>
                </div>
              )}

              {submitSuccess && (
                <div style={{ background: '#ECFDF5', border: '1px solid #A7F3D0', color: '#065F46', padding: '12px 14px', borderRadius: 10, fontSize: '0.84rem' }}>
                  <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <CheckCircle2 size={16} /> {submitSuccess.message}
                  </div>
                  <div style={{ fontSize: '0.78rem', marginTop: 4 }}>
                    Transport: <strong>{transportBadgeLabel(submitSuccess.transport_mode)}</strong> · Bookings synced: {(submitSuccess.booking_ids || []).length}
                  </div>
                  {revealedPin?.pin && (
                    <div style={{ marginTop: 8, padding: '8px 10px', background: '#FFFFFF', borderRadius: 8, border: '1px solid #A7F3D0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                        <KeyRound size={14} /> Duty PIN: <code style={{ fontSize: '0.95rem' }}>{revealedPin.pin}</code>
                      </span>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          const txt = buildDutyPinShareMessage(revealedPin, activePatient.full_name);
                          navigator.clipboard?.writeText(txt);
                          setPinCopyState('Copied!');
                          setTimeout(() => setPinCopyState(''), 2000);
                        }}
                      >
                        <Copy size={13} /> {pinCopyState || 'Copy Share Text'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Primary Staff & Care Manager */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                <div>
                  <label className="form-label">Assigned Primary Staff *</label>
                  <select className="form-select" value={staffId} onChange={(e) => setStaffId(e.target.value)} required>
                    <option value="">Select Nurse / Clinician...</option>
                    {clinicalStaff.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.full_name} ({s.role_display || s.role})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="form-label">Care Manager (Coordinator)</label>
                  <select className="form-select" value={careManagerId} onChange={(e) => setCareManagerId(e.target.value)}>
                    <option value="">Unassigned</option>
                    {careManagers.map((cm) => (
                      <option key={cm.id} value={cm.id}>
                        {cm.full_name} ({cm.role_display || cm.role})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Optional Supervisor & Buddy */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                <div>
                  <label className="form-label">Shift Supervisor (Optional)</label>
                  <select className="form-select" value={supervisorId} onChange={(e) => setSupervisorId(e.target.value)}>
                    <option value="">None (Independent Duty)</option>
                    {supervisors.filter((s) => String(s.id) !== String(staffId)).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.full_name} ({s.role_display || s.role})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="form-label">Buddy Staff (Optional)</label>
                  <select className="form-select" value={buddyId} onChange={(e) => setBuddyId(e.target.value)}>
                    <option value="">None</option>
                    {clinicalStaff.filter((s) => String(s.id) !== String(staffId)).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.full_name} ({s.role_display || s.role})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* LONG-TERM WEEKLY / MONTHLY ROSTER CONTROLS */}
              {careTypeOverride === 'LONG_TERM' ? (
                <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 12, padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ fontWeight: 700, fontSize: '0.86rem', color: '#1E1B4B', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Calendar size={15} style={{ color: '#6D28D9' }} /> Weekly / Monthly Roster Update
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {[
                      { key: 'single', label: 'Single Day' },
                      { key: 'weekly', label: 'Weekly Roster' },
                      { key: 'monthly', label: 'Monthly Roster (30d)' },
                    ].map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setScheduleScope(opt.key)}
                        className={`btn btn-sm ${scheduleScope === opt.key ? 'btn-primary' : 'btn-ghost'}`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {scheduleScope !== 'single' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        <span style={{ fontSize: '0.78rem', fontWeight: 600, color: '#475569' }}>Roster Days:</span>
                        {WEEKDAYS.map((wd) => {
                          const active = repeatDays.includes(wd.key);
                          return (
                            <button
                              key={wd.key}
                              type="button"
                              onClick={() => toggleWeekday(wd.key)}
                              style={{
                                padding: '4px 9px',
                                borderRadius: 6,
                                border: active ? '1.5px solid #6D28D9' : '1px solid #CBD5E1',
                                background: active ? '#EDE9FE' : '#FFFFFF',
                                color: active ? '#4C1D95' : '#64748B',
                                fontSize: '0.75rem',
                                fontWeight: 700,
                                cursor: 'pointer',
                              }}
                            >
                              {wd.label}
                            </button>
                          );
                        })}
                      </div>
                      {scheduleScope === 'weekly' && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <label className="form-label" style={{ margin: 0 }}>Repeat Weeks:</label>
                          <select className="form-select" style={{ width: 150 }} value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>
                            <option value={1}>1 Week (7 days)</option>
                            <option value={2}>2 Weeks (14 days)</option>
                            <option value={3}>3 Weeks (21 days)</option>
                            <option value={4}>4 Weeks (28 days)</option>
                          </select>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Shift Presets & Dates/Times */}
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {SHIFT_PRESETS.map((pr) => (
                      <button
                        key={pr.name}
                        type="button"
                        onClick={() => { setStartTime(pr.start); setEndTime(pr.end); }}
                        className={`btn btn-sm ${startTime === pr.start && endTime === pr.end ? 'btn-primary' : 'btn-ghost'}`}
                        style={{ fontSize: '0.74rem' }}
                      >
                        {pr.name}
                      </button>
                    ))}
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: 10 }}>
                    <div>
                      <label className="form-label">{scheduleScope === 'single' ? 'Duty Date' : 'Start Date'}</label>
                      <input type="date" className="form-input" value={date} onChange={(e) => setDate(e.target.value)} required />
                    </div>
                    {scheduleScope !== 'single' && (
                      <div>
                        <label className="form-label">End Date (Optional)</label>
                        <input type="date" className="form-input" value={repeatUntil} onChange={(e) => setRepeatUntil(e.target.value)} />
                      </div>
                    )}
                    <div>
                      <label className="form-label">Start Time</label>
                      <input type="time" className="form-input" value={startTime} onChange={(e) => setStartTime(e.target.value)} required />
                    </div>
                    <div>
                      <label className="form-label">End Time</label>
                      <input type="time" className="form-input" value={endTime} onChange={(e) => setEndTime(e.target.value)} required />
                    </div>
                  </div>

                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer' }}>
                    <input type="checkbox" checked={isPublished} onChange={(e) => setIsPublished(e.target.checked)} style={{ accentColor: '#6D28D9' }} />
                    <span>Publish immediately (visible in Staff Portal & generates Duty PIN)</span>
                  </label>
                </div>
              ) : (
                /* SHORT-TERM SHIFT ASSIGNMENT CONTROLS */
                <div style={{ background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 12, padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ fontWeight: 700, fontSize: '0.86rem', color: '#92400E', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Clock size={15} /> Short-Term Shift / Service Details
                  </div>

                  {Array.isArray(summaryData?.bookings) && summaryData.bookings.some((b) => b.care_type !== 'LONG_TERM') && (
                    <div>
                      <label className="form-label">Link Existing Booking (or leave blank to create new shift)</label>
                      <select
                        className="form-select"
                        value={targetBookingId}
                        onChange={(e) => setTargetBookingId(e.target.value)}
                      >
                        <option value="">Create New Short-Term Shift Booking</option>
                        {summaryData.bookings
                          .filter((b) => b.care_type !== 'LONG_TERM')
                          .map((b) => (
                            <option key={b.id} value={b.id}>
                              #{b.id} · {b.service_type_display || b.service_type} ({b.status_display || b.status})
                            </option>
                          ))}
                      </select>
                    </div>
                  )}

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                    <div>
                      <label className="form-label">Service Category</label>
                      <select className="form-select" value={serviceType} onChange={(e) => handleShortTermCategoryChange(e.target.value)}>
                        {SERVICE_CATEGORIES.filter((c) => c.id !== 'long_term').map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="form-label">Service Item</label>
                      <select className="form-select" value={requestedItem} onChange={(e) => handleShortTermItemChange(e.target.value)}>
                        <option value="">General Service</option>
                        {getItemsByCategory(serviceType, catalog).map((it) => (
                          <option key={it.name} value={it.name}>
                            {it.name} ({it.price_text})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
                    <div>
                      <label className="form-label">Shift Date *</label>
                      <input type="date" className="form-input" value={date} onChange={(e) => setDate(e.target.value)} required />
                    </div>
                    <div>
                      <label className="form-label">Shift Start Time *</label>
                      <input type="time" className="form-input" value={startTime} onChange={(e) => setStartTime(e.target.value)} required />
                    </div>
                    <div>
                      <label className="form-label">Duration</label>
                      <select className="form-select" value={shiftDuration} onChange={(e) => setShiftDuration(e.target.value)}>
                        <option value="1_hour">1 Hour</option>
                        <option value="2_hours">2 Hours</option>
                        <option value="4_hours">4 Hours</option>
                        <option value="8_hours">8 Hours</option>
                        <option value="12_hours">12 Hours</option>
                      </select>
                    </div>
                    <div>
                      <label className="form-label">Amount (PKR)</label>
                      <input type="number" className="form-input" value={amount} onChange={(e) => setAmount(e.target.value)} />
                    </div>
                  </div>
                </div>
              )}

              {/* TRANSPORTATION REQUIREMENT (COMPANY DAILY vs BY PATIENT vs NONE) */}
              <div style={{ background: '#F0FDF4', border: '1px solid #BBF7D0', borderRadius: 12, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontWeight: 700, fontSize: '0.86rem', color: '#14532D', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Car size={16} /> Transportation Requirement
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {[
                    { key: 'none', label: 'No Transport Needed' },
                    { key: 'company_daily', label: 'By Company — Daily' },
                    { key: 'by_patient', label: 'By Patient' },
                  ].map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setTransportMode(opt.key)}
                      style={{
                        padding: '6px 12px',
                        borderRadius: 8,
                        border: transportMode === opt.key ? '1.5px solid #15803D' : '1px solid #CBD5E1',
                        background: transportMode === opt.key ? '#15803D' : '#FFFFFF',
                        color: transportMode === opt.key ? '#FFFFFF' : '#334155',
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {transportMode !== 'none' && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
                    {transportMode === 'company_daily' && (
                      <div>
                        <label className="form-label">Company Driver</label>
                        <select className="form-select" value={driverId} onChange={(e) => setDriverId(e.target.value)}>
                          <option value="">Select Company Driver...</option>
                          {drivers.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.full_name} ({d.phone || 'Driver'})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <div>
                      <label className="form-label">Pickup Time</label>
                      <input type="time" className="form-input" value={driverPickupTime} onChange={(e) => setDriverPickupTime(e.target.value)} />
                    </div>
                    <div>
                      <label className="form-label">Transport Notes</label>
                      <input
                        className="form-input"
                        placeholder={transportMode === 'by_patient' ? 'e.g. Family arranging daily pick & drop' : 'e.g. Company van pickup from office'}
                        value={transportNotes}
                        onChange={(e) => setTransportNotes(e.target.value)}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="form-label">Shift / Assignment Notes (Optional)</label>
                <input
                  className="form-input"
                  placeholder="Special shift instructions, handover notes, etc."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button type="submit" className="btn btn-primary" disabled={submitting} style={{ padding: '10px 22px', fontWeight: 800 }}>
                  {submitting
                    ? 'Saving Assignment...'
                    : careTypeOverride === 'LONG_TERM'
                    ? 'Assign & Update Weekly/Monthly Roster →'
                    : 'Assign Short-Term Shift →'}
                </button>
              </div>
            </form>
          </div>

          {/* RIGHT: Live Upcoming Roster & Bookings for Selected Patient */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="card" style={{ padding: 18 }}>
              <h3 style={{ margin: '0 0 10px 0', fontSize: '0.96rem', fontWeight: 800, color: '#1E1B4B' }}>
                Upcoming Roster Duties ({(summaryData?.upcoming_assignments || []).length})
              </h3>
              {(summaryData?.upcoming_assignments || []).length === 0 ? (
                <div style={{ fontSize: '0.83rem', color: 'var(--status-grey)', padding: '10px 0' }}>
                  No upcoming roster shifts scheduled for this patient yet.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 340, overflowY: 'auto' }}>
                  {summaryData.upcoming_assignments.map((a) => (
                    <div key={a.id} style={{ border: '1px solid #E2E8F0', borderRadius: 10, padding: '10px 12px', background: '#F8FAFC', fontSize: '0.8rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, color: '#0F172A' }}>
                        <span>{a.date} · {a.shift_name}</span>
                        <span className={`badge ${a.is_published ? 'badge-green' : 'badge-amber'}`} style={{ fontSize: '0.66rem' }}>
                          {a.is_published ? 'Published' : 'Draft'}
                        </span>
                      </div>
                      <div style={{ color: '#475569', marginTop: 3 }}>
                        Staff: <strong>{a.staff_name}</strong> ({a.staff_role})
                      </div>
                      <div style={{ color: '#475569', marginTop: 2 }}>
                        Transport: <strong>{transportBadgeLabel(a.transport_mode, a.transport_driver_name)}</strong>
                        {a.transport_pickup_time ? ` · Pickup ${a.transport_pickup_time}` : ''}
                      </div>
                      {a.transport_notes && (
                        <div style={{ color: '#64748B', fontSize: '0.75rem', marginTop: 2 }}>{a.transport_notes}</div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card" style={{ padding: 18 }}>
              <h3 style={{ margin: '0 0 10px 0', fontSize: '0.96rem', fontWeight: 800, color: '#1E1B4B' }}>
                Patient Service Bookings ({(summaryData?.bookings || []).length})
              </h3>
              {(summaryData?.bookings || []).length === 0 ? (
                <div style={{ fontSize: '0.83rem', color: 'var(--status-grey)', padding: '10px 0' }}>
                  No bookings recorded yet. Assigning a duty on the left will create & link the booking automatically.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 320, overflowY: 'auto' }}>
                  {summaryData.bookings.map((b) => (
                    <div key={b.id} style={{ border: '1px solid #E2E8F0', borderRadius: 10, padding: '10px 12px', background: '#FFFFFF', fontSize: '0.8rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 700 }}>
                        <span>#{b.id} · {b.service_type_display || b.service_type}</span>
                        <span className="badge badge-teal" style={{ fontSize: '0.66rem' }}>{b.status_display || b.status}</span>
                      </div>
                      <div style={{ color: '#475569', marginTop: 3 }}>
                        Staff: {b.staff_name || 'Unassigned'} · {b.care_type === 'LONG_TERM' ? 'Long Term' : 'Short Term'}
                      </div>
                      <div style={{ color: '#475569', marginTop: 2 }}>
                        Transport: <strong>{transportBadgeLabel(b.transport_mode, b.transport_driver_name)}</strong>
                        {b.care_manager_name ? ` · CM: ${b.care_manager_name}` : ''}
                      </div>
                      {b.care_type !== 'LONG_TERM' && b.status !== 'completed' && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            setCareTypeOverride('SHORT_TERM');
                            setTargetBookingId(String(b.id));
                            if (b.service_type) setServiceType(b.service_type);
                            if (b.requested_item) setRequestedItem(b.requested_item);
                            if (b.amount != null) setAmount(String(b.amount));
                            if (b.transport_mode) setTransportMode(b.transport_mode);
                          }}
                          style={{ marginTop: 6, padding: '3px 8px', fontSize: '0.73rem' }}
                        >
                          Load into Form to Assign/Update
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showAddPatient && (
        <AddPatientModal
          initialCareType={careTypeOverride || 'LONG_TERM'}
          onClose={() => setShowAddPatient(false)}
        />
      )}
    </div>
  );
}

