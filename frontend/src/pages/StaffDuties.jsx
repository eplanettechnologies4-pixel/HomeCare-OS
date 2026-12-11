import React, { useState, useEffect, useMemo } from 'react';
import {
  Search, Plus, Settings, X, UserPlus, CheckCircle2, AlertCircle
} from 'lucide-react';
import useStore from '../store/useStore';
import { apiFetch } from '../services/api';
import AddPatientModal from '../components/AddPatientModal';
import AddStaffUserModal from '../components/AddStaffUserModal';
import BulkAssignDutyPanel from '../components/BulkAssignDutyPanel';
import StaffProfileView from '../components/StaffProfileView';
import EditStaffModal from '../components/EditStaffModal';
import StaffOnboardingDrawer from '../components/StaffOnboardingDrawer';
import DeactivateStaffModal from '../components/DeactivateStaffModal';
import {
  filterAndSortLongTermPatients,
  getStaffSheetActionVisibility,
} from '../utils/staffSheetHelpers';

const RECENT_LT_KEY = 'eh_recent_lt_patient_ids';

function loadRecentPatientIds() {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_LT_KEY) || '[]');
    return Array.isArray(raw) ? raw.map(Number).filter((n) => !Number.isNaN(n)) : [];
  } catch {
    return [];
  }
}

function saveRecentPatientId(id, prev = []) {
  const num = Number(id);
  if (Number.isNaN(num)) return prev;
  const next = [num, ...prev.filter((x) => x !== num)].slice(0, 12);
  try {
    localStorage.setItem(RECENT_LT_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota
  }
  return next;
}

function formatTransportSummary(patient, override) {
  const mode = override?.transportMode || patient?.default_transport_mode || 'none';
  if (mode === 'company_daily') {
    const drvName = override?.driverName || patient?.default_driver_name || 'Company Driver';
    const drvPhone = override?.driverPhone || patient?.driver_phone || '';
    return `By company (${drvName}${drvPhone ? ` · ${drvPhone}` : ''})`;
  }
  if (mode === 'by_patient') return 'By patient';
  return 'None';
}

export default function StaffDuties() {
  const patients = useStore((s) => s.patients) || [];
  const staff = useStore((s) => s.staff) || [];
  const currentRole = useStore((s) => s.currentRole);
  const dutyTargetPatientId = useStore((s) => s.dutyTargetPatientId);
  const setDutyTargetPatientId = useStore((s) => s.setDutyTargetPatientId);
  const fetchPatients = useStore((s) => s.fetchPatients);
  const fetchStaff = useStore((s) => s.fetchStaff);
  const fetchBookings = useStore((s) => s.fetchBookings);
  const reactivateStaffMember = useStore((s) => s.reactivateStaffMember);

  const [selectedPatientId, setSelectedPatientId] = useState(() => dutyTargetPatientId || null);
  const [recentPatientIds, setRecentPatientIds] = useState(loadRecentPatientIds);
  const [patientQuery, setPatientQuery] = useState('');
  const [patientDropdownOpen, setPatientDropdownOpen] = useState(false);

  // Per-assignment Team & Transport override popover
  const [gearOpen, setGearOpen] = useState(false);
  const [assignmentOverride, setAssignmentOverride] = useState({
    supervisorId: '',
    buddyId: '',
    transportMode: 'none',
    driverId: '',
    driverPickupTime: '',
    transportNotes: '',
    notes: '',
    isPublished: true,
  });

  // Modals / Profile view
  const [showAddPatient, setShowAddPatient] = useState(false);
  const [showAddStaff, setShowAddStaff] = useState(false);
  const [viewingProfile, setViewingProfile] = useState(null); // { id, initialTab }
  const [editingStaff, setEditingStaff] = useState(null);
  const [onboardingStaff, setOnboardingStaff] = useState(null);
  const [deactivatingStaff, setDeactivatingStaff] = useState(null);
  const [regenSlip, setRegenSlip] = useState(null);
  const [placementModal, setPlacementModal] = useState(null);
  const [placementStage, setPlacementStage] = useState('active');
  const [placementReason, setPlacementReason] = useState('Existing staff classification');
  const [placementBusy, setPlacementBusy] = useState(false);
  const [placementError, setPlacementError] = useState('');
  const [toast, setToast] = useState('');
  const [errorToast, setErrorToast] = useState('');

  useEffect(() => {
    if (patients.length === 0) fetchPatients();
    if (staff.length === 0) fetchStaff();
  }, [patients.length, staff.length, fetchPatients, fetchStaff]);

  const recordRecentPatient = (pid) => {
    setRecentPatientIds((prev) => saveRecentPatientId(pid, prev));
  };

  useEffect(() => {
    if (dutyTargetPatientId) {
      setSelectedPatientId(Number(dutyTargetPatientId));
      recordRecentPatient(dutyTargetPatientId);
      setDutyTargetPatientId(null);
    }
  }, [dutyTargetPatientId, setDutyTargetPatientId]);

  const longTermMatches = useMemo(
    () => filterAndSortLongTermPatients(patients, patientQuery, recentPatientIds).slice(0, 12),
    [patients, patientQuery, recentPatientIds]
  );

  const activePatient = useMemo(
    () =>
      (patients || []).find(
        (p) => Number(p.id) === Number(selectedPatientId) && p.care_type === 'LONG_TERM'
      ) || null,
    [patients, selectedPatientId]
  );

  // Sync gear popover defaults whenever selected patient changes (edits apply to THIS assignment only)
  useEffect(() => {
    setAssignmentOverride({
      supervisorId: activePatient?.default_supervisor ? String(activePatient.default_supervisor) : '',
      buddyId: '',
      transportMode: activePatient?.default_transport_mode || 'none',
      driverId: activePatient?.default_driver ? String(activePatient.default_driver) : '',
      driverPickupTime: '',
      transportNotes: '',
      notes: '',
      isPublished: true,
    });
    setGearOpen(false);
  }, [activePatient?.id]);

  const supervisors = useMemo(
    () => (staff || []).filter((s) => s.is_active && ['admin', 'care_manager', 'doctor', 'nurse'].includes(s.role)),
    [staff]
  );
  const activeClinicalStaff = useMemo(
    () =>
      (staff || []).filter(
        (s) =>
          s.is_active &&
          ['nurse', 'doctor', 'physio', 'physiotherapist', 'speech', 'speech_therapist', 'psychologist', 'psychotherapist', 'dietician', 'nutritionist'].includes(s.role)
      ),
    [staff]
  );
  const drivers = useMemo(
    () => (staff || []).filter((s) => s.is_active && s.role === 'delivery_rider'),
    [staff]
  );

  const roleVis = getStaffSheetActionVisibility(currentRole, {});
  const canAddPatient = ['super_admin', 'admin', 'branch_manager', 'care_manager'].includes(currentRole);

  const selectedDriverObj = drivers.find((d) => String(d.id) === String(assignmentOverride.driverId));
  const selectedSupervisorObj = supervisors.find((s) => String(s.id) === String(assignmentOverride.supervisorId));

  const overrideWithDisplay = {
    ...assignmentOverride,
    driverName: selectedDriverObj?.full_name || activePatient?.default_driver_name || '',
    driverPhone: selectedDriverObj?.phone || activePatient?.driver_phone || '',
  };

  const handleRegenerateCode = async (member) => {
    if (!window.confirm(`Regenerate one-time activation code for ${member.full_name}? Previous unused codes will be invalidated.`)) {
      return;
    }
    try {
      const res = await apiFetch(`/staff/members/${member.id}/regenerate-code/`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setRegenSlip({ ...data, staffName: member.full_name });
      } else {
        setErrorToast(data.error || data.detail || 'Could not regenerate code.');
      }
    } catch (err) {
      setErrorToast(err?.message || 'Network error regenerating code.');
    }
  };

  const handleReactivate = async (member) => {
    if (!window.confirm(`Reactivate ${member.full_name}? Their login access will be restored.`)) return;
    const res = await reactivateStaffMember(member.id);
    if (res?.success) {
      setToast(`${member.full_name} has been reactivated.`);
      await fetchStaff();
    } else {
      setErrorToast(res?.error || 'Could not reactivate staff member.');
    }
  };

  const handleOpenPlacement = (mode, staffIds, staffLabel, initialStage = 'active') => {
    setPlacementStage(initialStage);
    setPlacementReason('Existing staff classification');
    setPlacementError('');
    setPlacementModal({ mode, staffIds, staffLabel });
  };

  const handleConfirmPlacement = async (e) => {
    e.preventDefault();
    if (!placementModal) return;
    const reason = placementReason.trim();
    if (reason.length < 5) {
      setPlacementError('Reason must be at least 5 characters.');
      return;
    }
    setPlacementBusy(true);
    setPlacementError('');
    try {
      const res = placementModal.mode === 'single'
        ? await apiFetch(`/staff/members/${placementModal.staffIds[0]}/set-initial-stage/`, {
            method: 'POST',
            body: JSON.stringify({ stage: placementStage, reason }),
          })
        : await apiFetch('/staff/members/set-initial-stage-bulk/', {
            method: 'POST',
            body: JSON.stringify({ staff_ids: placementModal.staffIds, stage: placementStage, reason }),
          });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPlacementError(data.detail || data.error || `Stage placement failed (${res.status}).`);
        return;
      }
      setPlacementModal(null);
      setToast(`Updated initial stage for ${placementModal.staffLabel}.`);
      await fetchStaff();
    } catch (err) {
      setPlacementError(err?.message || 'Network error setting initial stage.');
    } finally {
      setPlacementBusy(false);
    }
  };

  if (viewingProfile) {
    return (
      <StaffProfileView
        staffId={viewingProfile.id}
        initialTab={viewingProfile.initialTab || 'overview'}
        currentRole={currentRole}
        onBack={() => {
          setViewingProfile(null);
          fetchStaff();
        }}
      />
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* ── COMPACT ONE-ROW TOOLBAR ───────────────────────────────────────── */}
      <div
        className="card"
        style={{
          padding: '10px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
          overflow: 'visible',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', flex: '1 1 560px', minWidth: 0 }}>
          {/* Long-Term Patient Search Dropdown (Recently Used First) */}
          <div style={{ position: 'relative', width: 250, minWidth: 200 }}>
            <div className="search-input-wrap">
              <Search size={14} />
              <input
                type="text"
                className="form-input search-input"
                style={{ height: 32, fontSize: '0.8rem' }}
                placeholder="Search Long-Term patient…"
                value={patientQuery}
                onFocus={() => setPatientDropdownOpen(true)}
                onBlur={() => setTimeout(() => setPatientDropdownOpen(false), 160)}
                onChange={(e) => {
                  setPatientQuery(e.target.value);
                  setPatientDropdownOpen(true);
                }}
              />
            </div>

            {patientDropdownOpen && (
              <div
                style={{
                  position: 'absolute',
                  top: 36,
                  left: 0,
                  zIndex: 50,
                  width: 340,
                  maxHeight: 260,
                  overflowY: 'auto',
                  background: '#FFFFFF',
                  border: '1px solid #CBD5E1',
                  borderRadius: 10,
                  boxShadow: '0 12px 28px rgba(15, 23, 42, 0.16)',
                  padding: 4,
                }}
              >
                {longTermMatches.length === 0 ? (
                  <div style={{ padding: '10px 12px', fontSize: '0.78rem', color: '#64748B' }}>
                    No Long-Term patients match.
                  </div>
                ) : (
                  longTermMatches.map((p) => {
                    const isSelected = Number(p.id) === Number(selectedPatientId);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setSelectedPatientId(p.id);
                          recordRecentPatient(p.id);
                          setPatientQuery('');
                          setPatientDropdownOpen(false);
                        }}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          width: '100%',
                          padding: '7px 10px',
                          border: 'none',
                          borderRadius: 6,
                          background: isSelected ? '#EDE9FE' : 'transparent',
                          cursor: 'pointer',
                          textAlign: 'left',
                          gap: 8,
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: '0.8rem', color: '#1E1B4B', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {p.full_name}
                          </div>
                          <div style={{ fontSize: '0.7rem', color: '#64748B', fontFamily: 'var(--font-mono)' }}>
                            {p.phone || 'No phone'}
                          </div>
                        </div>
                        <span className="badge badge-teal" style={{ fontSize: '0.67rem', fontFamily: 'var(--font-mono)', flexShrink: 0 }}>
                          {p.mr_number}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Selected Patient Pill + 1-Line Summary + Gear Popover */}
          {activePatient ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', position: 'relative' }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '4px 10px',
                  borderRadius: 999,
                  background: '#F5F3FF',
                  border: '1px solid #C4B5FD',
                  color: '#4C1D95',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                }}
              >
                <span>{activePatient.full_name}</span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.7rem', color: '#6D28D9' }}>{activePatient.mr_number}</span>
                <button
                  type="button"
                  onClick={() => setSelectedPatientId(null)}
                  title="Clear selected patient"
                  style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: '#6D28D9', display: 'inline-flex' }}
                >
                  <X size={13} />
                </button>
              </span>

              <span style={{ fontSize: '0.75rem', color: '#475569', whiteSpace: 'nowrap' }}>
                <strong>CM:</strong> {activePatient.care_manager_name || 'Unassigned'}
                {' · '}
                <strong>Sup:</strong> {selectedSupervisorObj?.full_name || activePatient.default_supervisor_name || 'None'}
                {' · '}
                <strong>Transport:</strong> {formatTransportSummary(activePatient, overrideWithDisplay)}
              </span>

              {/* Small Gear: "Change for this assignment" Popover */}
              <div style={{ position: 'relative' }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setGearOpen((v) => !v)}
                  title="Change for this assignment"
                  style={{ height: 28, fontSize: '0.73rem', gap: 4, padding: '0 8px' }}
                >
                  <Settings size={13} /> Change for this assignment
                </button>

                {gearOpen && (
                  <>
                    <div onClick={() => setGearOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
                    <div
                      style={{
                        position: 'absolute',
                        top: 34,
                        left: 0,
                        zIndex: 50,
                        width: 340,
                        maxWidth: '90vw',
                        background: '#FFFFFF',
                        border: '1px solid #CBD5E1',
                        borderRadius: 10,
                        boxShadow: '0 14px 32px rgba(15, 23, 42, 0.2)',
                        padding: 14,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontWeight: 800, fontSize: '0.82rem', color: '#1E1B4B' }}>
                          Change for This Assignment Only
                        </span>
                        <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => setGearOpen(false)}>
                          <X size={13} />
                        </button>
                      </div>
                      <div style={{ fontSize: '0.71rem', color: '#64748B' }}>
                        Prefilled from patient defaults. Edits apply only to assignments submitted here.
                      </div>

                      <div>
                        <label className="form-label" style={{ fontSize: '0.74rem' }}>Shift Supervisor</label>
                        <select
                          className="form-select"
                          value={assignmentOverride.supervisorId}
                          onChange={(e) => setAssignmentOverride((o) => ({ ...o, supervisorId: e.target.value }))}
                        >
                          <option value="">None (Independent)</option>
                          {supervisors.map((s) => (
                            <option key={s.id} value={s.id}>{s.full_name} ({s.role_display || s.role})</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="form-label" style={{ fontSize: '0.74rem' }}>Buddy Staff</label>
                        <select
                          className="form-select"
                          value={assignmentOverride.buddyId}
                          onChange={(e) => setAssignmentOverride((o) => ({ ...o, buddyId: e.target.value }))}
                        >
                          <option value="">None</option>
                          {activeClinicalStaff.map((s) => (
                            <option key={s.id} value={s.id}>{s.full_name} ({s.role_display || s.role})</option>
                          ))}
                        </select>
                      </div>

                      <div className="grid-2" style={{ gap: 8 }}>
                        <div>
                          <label className="form-label" style={{ fontSize: '0.74rem' }}>Transport Mode</label>
                          <select
                            className="form-select"
                            value={assignmentOverride.transportMode}
                            onChange={(e) => setAssignmentOverride((o) => ({ ...o, transportMode: e.target.value }))}
                          >
                            <option value="none">None</option>
                            <option value="company_daily">By Company — Daily</option>
                            <option value="by_patient">By Patient</option>
                          </select>
                        </div>
                        <div>
                          <label className="form-label" style={{ fontSize: '0.74rem' }}>Pickup Time</label>
                          <input
                            type="time"
                            className="form-input"
                            disabled={assignmentOverride.transportMode === 'none'}
                            value={assignmentOverride.driverPickupTime}
                            onChange={(e) => setAssignmentOverride((o) => ({ ...o, driverPickupTime: e.target.value }))}
                          />
                        </div>
                      </div>

                      {assignmentOverride.transportMode === 'company_daily' && (
                        <div>
                          <label className="form-label" style={{ fontSize: '0.74rem' }}>Company Driver</label>
                          <select
                            className="form-select"
                            value={assignmentOverride.driverId}
                            onChange={(e) => setAssignmentOverride((o) => ({ ...o, driverId: e.target.value }))}
                          >
                            <option value="">Select Driver…</option>
                            {drivers.map((d) => (
                              <option key={d.id} value={d.id}>{d.full_name} ({d.phone || 'Driver'})</option>
                            ))}
                          </select>
                        </div>
                      )}

                      <div>
                        <label className="form-label" style={{ fontSize: '0.74rem' }}>Assignment Notes</label>
                        <input
                          type="text"
                          className="form-input"
                          placeholder="Shift handover instructions…"
                          value={assignmentOverride.notes}
                          onChange={(e) => setAssignmentOverride((o) => ({ ...o, notes: e.target.value }))}
                        />
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => setGearOpen(false)}>
                          Done
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          ) : (
            <span style={{ fontSize: '0.76rem', color: '#64748B' }}>
              Search &amp; select a Long-Term patient (or pick inside any row)
            </span>
          )}
        </div>

        {/* Right Creation Actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          {canAddPatient && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowAddPatient(true)}
              style={{ height: 32, fontSize: '0.77rem', gap: 5, fontWeight: 700, borderColor: '#C4B5FD', color: '#4C1D95' }}
            >
              <Plus size={14} /> Add Patient
            </button>
          )}
          {roleVis.canAddStaff && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setShowAddStaff(true)}
              style={{ height: 32, fontSize: '0.77rem', gap: 5, fontWeight: 700 }}
            >
              <UserPlus size={14} /> Add Staff
            </button>
          )}
        </div>
      </div>

      {/* Feedback banners */}
      {toast && (
        <div style={{ background: '#F0FDF4', border: '1px solid #86EFAC', color: '#166534', padding: '7px 12px', borderRadius: 8, fontSize: '0.8rem', fontWeight: 600, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><CheckCircle2 size={14} /> {toast}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setToast('')}><X size={13} /></button>
        </div>
      )}
      {errorToast && (
        <div style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#991B1B', padding: '7px 12px', borderRadius: 8, fontSize: '0.8rem', fontWeight: 600, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><AlertCircle size={14} /> {errorToast}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setErrorToast('')}><X size={13} /></button>
        </div>
      )}

      {/* ── UNIFIED STAFF SHEET ────────────────────────────────────────────── */}
      <BulkAssignDutyPanel
        patient={activePatient}
        patients={patients}
        recentPatientIds={recentPatientIds}
        onTrackRecentPatient={recordRecentPatient}
        assignmentOverrides={assignmentOverride}
        staff={staff}
        currentRole={currentRole}
        onRefreshStaff={fetchStaff}
        onAssigned={async () => {
          await Promise.all([fetchPatients(), fetchBookings(), fetchStaff()]);
        }}
        onViewProfile={(member, initialTab = 'overview') =>
          setViewingProfile({ id: member.id, initialTab })
        }
        onEditStaff={(member) => setEditingStaff(member)}
        onOpenOnboarding={(member) => setOnboardingStaff(member)}
        onDeactivateStaff={(member) => setDeactivatingStaff(member)}
        onReactivateStaff={handleReactivate}
        onRegenCode={handleRegenerateCode}
        onOpenPlacement={handleOpenPlacement}
      />

      {/* ── MODALS & DRAWERS ───────────────────────────────────────────────── */}
      {showAddPatient && (
        <AddPatientModal
          initialCareType="LONG_TERM"
          onClose={() => {
            setShowAddPatient(false);
            fetchPatients();
          }}
        />
      )}

      {showAddStaff && (
        <AddStaffUserModal
          onClose={() => setShowAddStaff(false)}
          onSuccess={async (created) => {
            setShowAddStaff(false);
            await fetchStaff();
            if (created?.id) {
              setViewingProfile({ id: created.id, initialTab: 'onboarding' });
            }
          }}
        />
      )}

      {editingStaff && (
        <EditStaffModal
          staff={editingStaff}
          onClose={() => setEditingStaff(null)}
          onUpdated={async () => {
            setEditingStaff(null);
            await fetchStaff();
          }}
        />
      )}

      {onboardingStaff && (
        <StaffOnboardingDrawer
          staff={onboardingStaff}
          isOpen={Boolean(onboardingStaff)}
          onClose={() => setOnboardingStaff(null)}
          onUpdated={async () => {
            await fetchStaff();
          }}
        />
      )}

      {deactivatingStaff && (
        <DeactivateStaffModal
          staff={deactivatingStaff}
          isOpen={Boolean(deactivatingStaff)}
          onClose={() => setDeactivatingStaff(null)}
          onSuccess={async () => {
            const name = deactivatingStaff.full_name;
            setDeactivatingStaff(null);
            setToast(`${name} has been deactivated.`);
            await fetchStaff();
          }}
        />
      )}

      {placementModal && (
        <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && !placementBusy && setPlacementModal(null)}>
          <div className="modal" style={{ width: 440 }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: '1rem', color: '#1E1B4B' }}>
                Set Initial Stage — {placementModal.staffLabel}
              </h3>
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => setPlacementModal(null)} disabled={placementBusy}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleConfirmPlacement}>
              <div className="modal-body" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <p style={{ margin: 0, fontSize: '0.81rem', color: '#475569' }}>
                  One-time classification for existing staff whose stage is currently <strong>Not reviewed</strong>.
                </p>
                {placementError && (
                  <div style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#991B1B', padding: '8px 10px', borderRadius: 6, fontSize: '0.8rem' }}>
                    {placementError}
                  </div>
                )}
                <div>
                  <label className="form-label">Initial Stage *</label>
                  <select className="form-select" value={placementStage} onChange={(e) => setPlacementStage(e.target.value)}>
                    <option value="trainee">Trainee</option>
                    <option value="probation">Probation</option>
                    <option value="active">Senior (Active)</option>
                  </select>
                </div>
                <div>
                  <label className="form-label">Reason (min 5 characters) *</label>
                  <input
                    type="text"
                    className="form-input"
                    value={placementReason}
                    onChange={(e) => setPlacementReason(e.target.value)}
                    required
                  />
                </div>
              </div>
              <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn btn-ghost" onClick={() => setPlacementModal(null)} disabled={placementBusy}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={placementBusy || placementReason.trim().length < 5}>
                  {placementBusy ? 'Saving…' : 'Confirm Stage Placement'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {regenSlip && (
        <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && setRegenSlip(null)}>
          <div className="modal" style={{ width: 420 }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: '1rem' }}>New Activation Code — {regenSlip.staffName}</h3>
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => setRegenSlip(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ padding: 20, textAlign: 'center' }}>
              <div style={{ fontSize: '0.8rem', color: '#475569', marginBottom: 8 }}>
                Share this one-time code for activation at <code>/activate</code> (shown once):
              </div>
              <div style={{ fontSize: '1.6rem', fontWeight: 900, letterSpacing: '0.14em', fontFamily: 'var(--font-mono)', color: '#1E1B4B', padding: '12px 16px', background: '#F5F3FF', borderRadius: 8, border: '1.5px solid #DDD6FE' }}>
                {regenSlip.activation_code}
              </div>
            </div>
            <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-primary" onClick={() => setRegenSlip(null)}>Done</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
