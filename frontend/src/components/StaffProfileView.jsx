import React, { useState, useEffect } from 'react';
import {
  ArrowLeft, User, Phone, Mail, Calendar, Clock, Shield, AlertCircle,
  CheckCircle, FileText, Activity, Users, Plus, UserMinus, ShieldAlert,
  Award, Edit3, Lock, ExternalLink
} from 'lucide-react';
import { apiFetch } from '../services/api';
import useStore from '../store/useStore';
import StaffIdCard from './StaffIdCard';
import AssignPatientModal from './AssignPatientModal';
import DeactivateStaffModal from './DeactivateStaffModal';
import ScheduleDutyModal from './ScheduleDutyModal';
import StaffOnboardingDrawer from './StaffOnboardingDrawer';
import EditStaffModal from './EditStaffModal';
import { getStageBadge } from '../utils/staffLifecycleHelpers';
import { getLiveStatusBadge, canAssignPatient, canScheduleDuty } from '../utils/staffDirectoryHelpers';
import { getPinStatusMeta } from '../utils/pinHelpers';

export default function StaffProfileView({ staffId, onBack, currentRole, initialTab = 'overview' }) {
  const [profileData, setProfileData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorStatus, setErrorStatus] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const normalizedInitialTab = initialTab === 'documents' ? 'onboarding' : (initialTab || 'overview');
  const [activeTab, setActiveTab] = useState(normalizedInitialTab);

  // Feedback form state
  const [fbSource, setFbSource] = useState('management');
  const [fbRating, setFbRating] = useState(5);
  const [fbComment, setFbComment] = useState('');
  const [fbSubmitting, setFbSubmitting] = useState(false);
  const [fbError, setFbError] = useState('');

  // Modals state
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [showDeactivateModal, setShowDeactivateModal] = useState(false);
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [showOnboardingDrawer, setShowOnboardingDrawer] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [unassigningPatientId, setUnassigningPatientId] = useState(null);
  const [actionNotice, setActionNotice] = useState('');
  const [dutyPins, setDutyPins] = useState([]);
  const [revealedPins, setRevealedPins] = useState({});
  const [pinBusyId, setPinBusyId] = useState(null);

  const isAdminOrSuper = ['super_admin', 'admin'].includes(currentRole);
  const canAddFeedback = ['super_admin', 'admin', 'care_manager'].includes(currentRole);
  const fetchStaff = useStore((s) => s.fetchStaff);

  const handleAddProfileFeedback = async (e) => {
    e.preventDefault();
    setFbError('');
    const reqIds = profileData?.feedback_requirements || {};
    const targetReqId = fbSource === 'management' ? reqIds.management_req_id : reqIds.family_req_id;
    if (!targetReqId) {
      setFbError('Feedback checklist item is not initialized for this staff member.');
      return;
    }
    if (!fbComment.trim()) {
      setFbError('Feedback comment is required.');
      return;
    }
    setFbSubmitting(true);
    try {
      const res = await apiFetch(`/staff/requirements/${targetReqId}/add-feedback/`, {
        method: 'POST',
        body: JSON.stringify({
          source: fbSource,
          rating: Number(fbRating) || 5,
          comment: fbComment.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFbError(json.error || json.detail || 'Could not record feedback.');
      } else {
        setFbComment('');
        setFbRating(5);
        setActionNotice('Feedback recorded successfully.');
        await loadProfile();
      }
    } catch (err) {
      setFbError(err?.message || 'Network error recording feedback.');
    } finally {
      setFbSubmitting(false);
    }
  };

  const loadProfile = async () => {
    setLoading(true);
    setErrorStatus(null);
    setErrorMessage('');
    try {
      const res = await apiFetch(`/staff/members/${staffId}/profile/`);
      if (res.status === 403) {
        setErrorStatus(403);
        setErrorMessage('You do not have permission to view this staff member profile.');
        setLoading(false);
        return;
      }
      if (!res.ok) {
        setErrorStatus(res.status);
        setErrorMessage('Failed to load staff profile.');
        setLoading(false);
        return;
      }
      const data = await res.json();
      setProfileData(data);
    } catch (err) {
      setErrorStatus(500);
      setErrorMessage(err.message || 'Network error loading profile.');
    } finally {
      setLoading(false);
    }
  };

  const loadDutyPins = async () => {
    if (!isAdminOrSuper || !staffId) return;
    try {
      const res = await apiFetch(`/staff/duty-pins/?staff_id=${staffId}`);
      if (res.ok) {
        const data = await res.json();
        setDutyPins(data.results || []);
      }
    } catch (_) {
      // ignore
    }
  };

  useEffect(() => {
    if (staffId) {
      loadProfile();
      loadDutyPins();
    }
  }, [staffId]);

  const handleRevealPin = async (pinObj) => {
    setPinBusyId(pinObj.id);
    try {
      const res = await apiFetch(`/staff/duty-pins/${pinObj.id}/reveal/`);
      if (res.ok) {
        const data = await res.json();
        setRevealedPins((prev) => ({ ...prev, [pinObj.id]: data.pin }));
      }
    } finally {
      setPinBusyId(null);
    }
  };

  const handleRegeneratePin = async (pinObj) => {
    if (!window.confirm('Regenerate this Duty PIN? The old PIN and any active file unlock sessions for this duty will end immediately.')) {
      return;
    }
    setPinBusyId(pinObj.id);
    try {
      const res = await apiFetch(`/staff/duty-pins/${pinObj.id}/regenerate/`, { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setRevealedPins((prev) => ({ ...prev, [data.id]: data.pin }));
        setActionNotice('Duty PIN regenerated.');
        loadDutyPins();
        setTimeout(() => setActionNotice(''), 3000);
      }
    } finally {
      setPinBusyId(null);
    }
  };

  const handleRevokePin = async (pinObj) => {
    if (!window.confirm('Revoke this Duty PIN? Any active patient file unlock sessions for this duty will end immediately.')) {
      return;
    }
    setPinBusyId(pinObj.id);
    try {
      const res = await apiFetch(`/staff/duty-pins/${pinObj.id}/revoke/`, { method: 'POST', body: JSON.stringify({ reason: 'admin_revoked' }) });
      if (res.ok) {
        setActionNotice('Duty PIN revoked.');
        loadDutyPins();
        setTimeout(() => setActionNotice(''), 3000);
      }
    } finally {
      setPinBusyId(null);
    }
  };

  const handleUnassignPatient = async (p) => {
    if (!window.confirm(`Are you sure you want to unassign ${p.patient_name} from this staff member?`)) {
      return;
    }
    setUnassigningPatientId(p.patient_id);
    try {
      const payload = {
        patient_id: p.patient_id,
        booking_id: p.booking_id || null,
      };
      const res = await apiFetch(`/staff/members/${staffId}/unassign-patient/`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok) {
        setActionNotice(`Unassigned from ${p.patient_name}`);
        loadProfile();
        if (fetchStaff) fetchStaff();
        setTimeout(() => setActionNotice(''), 3000);
      } else {
        alert(data.detail || data.error || 'Failed to unassign patient.');
      }
    } catch (err) {
      alert(err.message || 'Error unassigning patient.');
    } finally {
      setUnassigningPatientId(null);
    }
  };

  const handleReactivate = async () => {
    if (!window.confirm(`Reactivate account for ${staff.full_name}? Access will be restored.`)) {
      return;
    }
    try {
      const res = await apiFetch(`/staff/members/${staffId}/reactivate/`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setActionNotice('Staff account reactivated successfully.');
        loadProfile();
        if (fetchStaff) fetchStaff();
        setTimeout(() => setActionNotice(''), 3000);
      } else {
        alert(data.detail || data.error || 'Failed to reactivate account.');
      }
    } catch (err) {
      alert(err.message || 'Error reactivating account.');
    }
  };

  if (loading) {
    return (
      <div style={{ padding: 32, textAlign: 'center', color: 'var(--status-grey)' }}>
        <div style={{ fontSize: '1rem', fontWeight: 600 }}>Loading staff profile...</div>
      </div>
    );
  }

  if (errorStatus === 403) {
    return (
      <div style={{ padding: 40, maxWidth: 560, margin: '40px auto', textAlign: 'center' }} className="card">
        <div style={{ width: 56, height: 56, borderRadius: '50%', background: '#fee2e2', color: '#dc2626', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
          <Lock size={28} />
        </div>
        <h2 style={{ fontSize: '1.3rem', color: '#991b1b', marginBottom: 8 }}>Access Restricted (403)</h2>
        <p style={{ fontSize: '0.88rem', color: '#64748b', lineHeight: 1.5, marginBottom: 20 }}>
          {errorMessage || 'You do not have administrative permission to view this staff member profile.'}
        </p>
        <button className="btn btn-primary" onClick={onBack} style={{ margin: '0 auto' }}>
          <ArrowLeft size={14} style={{ marginRight: 6 }} /> Return to Staff Directory
        </button>
      </div>
    );
  }

  if (!profileData || !profileData.staff) {
    return (
      <div style={{ padding: 40, textAlign: 'center' }}>
        <p style={{ color: '#dc2626' }}>Staff profile could not be found.</p>
        <button className="btn btn-ghost" onClick={onBack}>
          <ArrowLeft size={14} /> Back to Directory
        </button>
      </div>
    );
  }

  const staff = profileData.staff;
  const stageBadge = getStageBadge(staff.lifecycle_stage);
  const liveBadge = getLiveStatusBadge(staff.live_status, staff.is_active);
  const assignCheck = canAssignPatient(staff);
  const dutyCheck = canScheduleDuty(staff);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Top Bar with Back Button & Breadcrumbs */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={onBack}
          style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--teal-800)', fontWeight: 600 }}
        >
          <ArrowLeft size={15} /> Back to Staff Directory
        </button>
        {actionNotice && (
          <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', color: '#166534', padding: '4px 12px', borderRadius: 6, fontSize: '0.8rem', fontWeight: 600 }}>
            ✓ {actionNotice}
          </div>
        )}
      </div>

      {/* Profile Header Card */}
      <div className="card" style={{ padding: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
          <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
            {staff.photo ? (
              <img
                src={staff.photo}
                alt={staff.full_name}
                style={{ width: 72, height: 72, borderRadius: 12, objectFit: 'cover', border: '2px solid var(--amber-500)', boxShadow: '0 4px 10px rgba(0,0,0,0.1)' }}
              />
            ) : (
              <div
                className="avatar"
                style={{ width: 72, height: 72, fontSize: '1.6rem', borderRadius: 12, background: 'var(--teal-700)', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700 }}
              >
                {(staff.full_name || staff.username || 'S').split(' ').map((n) => n[0]).join('')}
              </div>
            )}
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
                <h1 style={{ margin: 0, fontSize: '1.4rem', fontFamily: 'var(--font-heading)', color: 'var(--teal-900)' }}>
                  {staff.full_name || staff.username}
                </h1>
                <span className={`badge ${stageBadge.className}`} style={{ fontSize: '0.74rem', fontWeight: 700 }}>
                  {stageBadge.label}
                </span>
                <span className={`badge ${liveBadge.className}`} style={{ fontSize: '0.74rem' }}>
                  {liveBadge.label}
                </span>
                {!staff.is_active && (
                  <span className="badge badge-red" style={{ fontSize: '0.74rem', fontWeight: 800 }}>
                    Deactivated
                  </span>
                )}
              </div>
              <div style={{ fontSize: '0.85rem', color: 'var(--status-grey)', display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                <span><strong>Role:</strong> {staff.role_display}</span>
                <span><strong>ID:</strong> {staff.employee_id}</span>
                {staff.phone && <span><strong>Phone:</strong> {staff.phone}</span>}
                {staff.email && <span><strong>Email:</strong> {staff.email}</span>}
                {staff.hire_date && <span><strong>Joined:</strong> {staff.hire_date}</span>}
              </div>
            </div>
          </div>

          {/* Header Action Buttons (Admin & Super Admin) */}
          {isAdminOrSuper && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setShowAssignModal(true)}
                disabled={!assignCheck.allowed}
                title={assignCheck.reason || 'Assign Patient'}
              >
                <Plus size={13} style={{ marginRight: 4 }} /> Assign Patient
              </button>

              {dutyCheck.allowed && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setShowScheduleModal(true)}
                  style={{ color: 'var(--teal-800)', borderColor: '#cbd5e1' }}
                >
                  <Calendar size={13} style={{ marginRight: 4 }} /> Schedule Duty
                </button>
              )}

              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowEditModal(true)}
                style={{ color: '#b87320', borderColor: '#fef3c7' }}
              >
                <Edit3 size={13} style={{ marginRight: 4 }} /> Edit
              </button>

              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowOnboardingDrawer(true)}
                style={{ color: 'var(--teal-700)', borderColor: '#cbd5e1' }}
              >
                <FileText size={13} style={{ marginRight: 4 }} /> Onboarding
              </button>

              {staff.is_active ? (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => setShowDeactivateModal(true)}
                  title="Deactivate staff account"
                >
                  <ShieldAlert size={13} style={{ marginRight: 4 }} /> Deactivate
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ color: '#16a34a', borderColor: '#bbf7d0' }}
                  onClick={handleReactivate}
                >
                  <CheckCircle size={13} style={{ marginRight: 4 }} /> Reactivate
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Profile Navigation Tabs */}
      <div className="tabs-bar">
        {[
          { id: 'overview',     label: 'Overview',                icon: User },
          { id: 'patients',     label: `Patients & Assignments (${(profileData.assigned_patients || []).length})`, icon: Users },
          { id: 'duties',       label: `Duty & Roster (${(profileData.duties || []).length})`, icon: Calendar },
          { id: 'onboarding',   label: 'Onboarding & Documents',  icon: FileText },
          { id: 'feedback',     label: `Feedback (${(profileData.feedbacks || []).length})`, icon: Award },
          { id: 'attendance',   label: `Attendance & Leave (${(profileData.attendance || []).length})`, icon: Clock },
          { id: 'activity',     label: `Activity Log (${(profileData.activity_logs || []).length})`, icon: Activity },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              className={`tab-item${activeTab === t.id ? ' active' : ''}`}
              onClick={() => setActiveTab(t.id)}
              style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <Icon size={14} /> {t.label}
            </button>
          );
        })}
      </div>

      {/* ── TAB 1: OVERVIEW ──────────────────────────────────────────────── */}
      {activeTab === 'overview' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 20 }}>
          {/* Personal & Professional Identity Card */}
          <div className="card" style={{ padding: 20 }}>
            <h3 className="card-title" style={{ marginBottom: 14 }}>Professional & Personal Profile</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: '0.84rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #f1f5f9', paddingBottom: 6 }}>
                <span style={{ color: 'var(--status-grey)' }}>Specialization:</span>
                <span style={{ fontWeight: 600 }}>{staff.specialization || 'General Care'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #f1f5f9', paddingBottom: 6 }}>
                <span style={{ color: 'var(--status-grey)' }}>License / Registration #:</span>
                <span style={{ fontWeight: 600 }}>{staff.license_number || staff.pnc_number || staff.pmdc_number || 'Informational / On File'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #f1f5f9', paddingBottom: 6 }}>
                <span style={{ color: 'var(--status-grey)' }}>National ID / CNIC:</span>
                <span style={{ fontWeight: 600 }}>{staff.national_id || staff.cnic || '—'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #f1f5f9', paddingBottom: 6 }}>
                <span style={{ color: 'var(--status-grey)' }}>Gender / Blood Group:</span>
                <span style={{ fontWeight: 600 }}>{staff.gender || '—'} · {staff.blood_group || '—'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #f1f5f9', paddingBottom: 6 }}>
                <span style={{ color: 'var(--status-grey)' }}>Emergency Contact:</span>
                <span style={{ fontWeight: 600 }}>{staff.emergency_contact_name || staff.emergency_contact || 'On file with HR'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #f1f5f9', paddingBottom: 6 }}>
                <span style={{ color: 'var(--status-grey)' }}>Assigned Branch:</span>
                <span style={{ fontWeight: 600 }}>{staff.branch_name || staff.branch || 'Main Regional Branch'}</span>
              </div>
            </div>
          </div>

          {/* Lifecycle & Progression History */}
          <div className="card" style={{ padding: 20 }}>
            <h3 className="card-title" style={{ marginBottom: 14 }}>Lifecycle Stage History</h3>
            {!(profileData.stage_events || []).length ? (
              <div style={{ fontSize: '0.82rem', color: 'var(--status-grey)' }}>
                No stage transitions recorded yet.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {(profileData.stage_events || []).map((ev) => (
                  <div key={ev.id} style={{ padding: '8px 12px', background: 'var(--sage-50)', borderRadius: 6, fontSize: '0.82rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontWeight: 700, color: 'var(--teal-900)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        {ev.from_stage || 'Start'} → {ev.to_stage}
                        {ev.is_override && (
                          <span className="badge badge-amber" style={{ fontSize: '0.66rem' }}>OVERRIDE</span>
                        )}
                      </span>
                      <span style={{ fontSize: '0.72rem', color: 'var(--status-grey)' }}>
                        {(ev.decided_at || ev.created_at) ? new Date(ev.decided_at || ev.created_at).toLocaleDateString() : '—'}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.76rem', color: '#475569', marginTop: 2 }}>
                      By: <strong>{ev.decided_by_name || ev.actor_name || 'System'}</strong>
                    </div>
                    {(ev.note || ev.reason) && (
                      <div style={{ fontSize: '0.74rem', color: '#64748b', fontStyle: 'italic', marginTop: 2 }}>
                        &ldquo;{ev.note || ev.reason}&rdquo;
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Digital Staff ID Card Preview */}
          <div className="card" style={{ padding: 20, gridColumn: '1 / -1' }}>
            <h3 className="card-title" style={{ marginBottom: 12 }}>Digital Staff ID Card</h3>
            <div style={{ maxWidth: 500, margin: '0 auto' }}>
              <StaffIdCard staffMember={staff} />
            </div>
          </div>
        </div>
      )}

      {/* ── TAB 2: PATIENTS & ASSIGNMENTS ───────────────────────────────── */}
      {activeTab === 'patients' && (
        <div className="card" style={{ padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <div>
              <h3 className="card-title">Assigned Patients</h3>
              <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--status-grey)' }}>
                Active and scheduled patient assignments via care manager links and clinical booking consultations.
              </p>
            </div>
            {isAdminOrSuper && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setShowAssignModal(true)}
                disabled={!assignCheck.allowed}
              >
                <Plus size={14} style={{ marginRight: 4 }} /> Assign Patient
              </button>
            )}
          </div>

          {!(profileData.assigned_patients || []).length ? (
            <div style={{ padding: 32, textAlign: 'center', color: 'var(--status-grey)', fontSize: '0.85rem' }}>
              No patients are currently assigned to this staff member.
            </div>
          ) : (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Patient</th>
                    <th>MRN</th>
                    <th>Role / Relationship</th>
                    <th>Service / Booking</th>
                    <th>Scheduled Date</th>
                    <th>Status</th>
                    {isAdminOrSuper && <th style={{ textAlign: 'right' }}>Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {(profileData.assigned_patients || []).map((p, idx) => (
                    <tr key={idx}>
                      <td style={{ fontWeight: 600, color: 'var(--teal-900)' }}>
                        {p.patient_name}
                      </td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>
                        {p.mr_number || '—'}
                      </td>
                      <td>
                        <span className="badge badge-teal" style={{ fontSize: '0.72rem' }}>
                          {p.relationship}
                        </span>
                      </td>
                      <td style={{ fontSize: '0.82rem' }}>
                        {p.service_type || 'Care Management'}
                      </td>
                      <td style={{ fontSize: '0.82rem', color: '#64748b' }}>
                        {p.scheduled_time ? new Date(p.scheduled_time).toLocaleString() : 'Active Assignment'}
                      </td>
                      <td>
                        <span className="badge badge-green" style={{ fontSize: '0.7rem' }}>
                          {p.status || 'Active'}
                        </span>
                      </td>
                      {isAdminOrSuper && (
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ color: '#dc2626', borderColor: '#fecaca', fontSize: '0.72rem', padding: '2px 8px' }}
                            disabled={unassigningPatientId === p.patient_id}
                            onClick={() => handleUnassignPatient(p)}
                          >
                            <UserMinus size={12} style={{ marginRight: 4 }} />
                            {unassigningPatientId === p.patient_id ? 'Unassigning...' : 'Unassign'}
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── TAB 3: DUTY & ROSTER ────────────────────────────────────────── */}
      {activeTab === 'duties' && (
        <div className="card" style={{ padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <div>
              <h3 className="card-title">Published Duties &amp; Roster Schedule</h3>
              <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--status-grey)' }}>
                Official published roster duties and patient visits.
              </p>
            </div>
            {isAdminOrSuper && dutyCheck.allowed && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setShowScheduleModal(true)}
              >
                <Plus size={14} style={{ marginRight: 4 }} /> Schedule Duty
              </button>
            )}
          </div>

          {!(profileData.duties || []).length ? (
            <div style={{ padding: 32, textAlign: 'center', color: 'var(--status-grey)', fontSize: '0.85rem' }}>
              No published duties found for this staff member.
            </div>
          ) : (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Shift</th>
                    <th>Timing</th>
                    <th>Patients</th>
                    <th>Duty Type</th>
                    {isAdminOrSuper && <th>Duty PIN</th>}
                  </tr>
                </thead>
                <tbody>
                  {(profileData.duties || []).map((d) => {
                    const matchedPin = dutyPins.find((pinObj) => pinObj.roster_assignment_id === d.id) || null;
                    const pinMeta = matchedPin ? getPinStatusMeta(matchedPin.status) : null;
                    const revealed = matchedPin ? revealedPins[matchedPin.id] : null;
                    return (
                    <tr key={d.id}>
                      <td style={{ fontWeight: 600 }}>{d.date}</td>
                      <td>{d.shift_name || 'Standard'}</td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>
                        {d.start_time} – {d.end_time}
                      </td>
                      <td>
                        {d.patients && d.patients.length > 0 ? (
                          <span>{d.patients.map((pt) => pt.name).join(', ')}</span>
                        ) : (
                          <span style={{ color: 'var(--status-grey)' }}>None (Clinic/Standby)</span>
                        )}
                      </td>
                      <td>
                        <span className={`badge ${d.is_off ? 'badge-grey' : 'badge-green'}`} style={{ fontSize: '0.7rem' }}>
                          {d.is_off ? 'Off' : 'On Duty'}
                        </span>
                      </td>
                      {isAdminOrSuper && (
                        <td>
                          {matchedPin ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span style={{ fontSize: '0.72rem', fontWeight: 700, padding: '2px 7px', borderRadius: 6, background: pinMeta.bg, color: pinMeta.color }}>
                                {pinMeta.label}
                              </span>
                              {revealed && (
                                <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 800, color: '#6D28D9', fontSize: '0.82rem' }}>
                                  {revealed}
                                </span>
                              )}
                              {!matchedPin.is_revoked && (
                                <>
                                  <button type="button" className="btn btn-ghost btn-sm" style={{ fontSize: '0.7rem', padding: '2px 6px' }} disabled={pinBusyId === matchedPin.id} onClick={() => handleRevealPin(matchedPin)}>
                                    Reveal
                                  </button>
                                  <button type="button" className="btn btn-ghost btn-sm" style={{ fontSize: '0.7rem', padding: '2px 6px' }} disabled={pinBusyId === matchedPin.id} onClick={() => handleRegeneratePin(matchedPin)}>
                                    Regenerate
                                  </button>
                                  <button type="button" className="btn btn-ghost btn-sm" style={{ fontSize: '0.7rem', padding: '2px 6px', color: '#dc2626' }} disabled={pinBusyId === matchedPin.id} onClick={() => handleRevokePin(matchedPin)}>
                                    Revoke
                                  </button>
                                </>
                              )}
                            </div>
                          ) : (
                            <span style={{ color: 'var(--status-grey)', fontSize: '0.75rem' }}>—</span>
                          )}
                        </td>
                      )}
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── TAB 4: ONBOARDING & DOCUMENTS ───────────────────────────────── */}
      {activeTab === 'onboarding' && (
        <div className="card" style={{ padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <div>
              <h3 className="card-title">Lifecycle &amp; Document Checklist</h3>
              <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--status-grey)' }}>
                Requirements checklist and verification status adhering to strict role permissions.
              </p>
            </div>
            {isAdminOrSuper && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ color: 'var(--teal-700)', borderColor: '#cbd5e1' }}
                onClick={() => setShowOnboardingDrawer(true)}
              >
                <FileText size={14} style={{ marginRight: 4 }} /> Open Full Checklist Drawer
              </button>
            )}
          </div>

          {!profileData.onboarding ? (
            <div style={{ padding: 32, textAlign: 'center', color: 'var(--status-grey)', fontSize: '0.85rem' }}>
              Onboarding checklist is not accessible for this role or not initialized.
            </div>
          ) : (
            <div>
              <div style={{ display: 'flex', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
                <div style={{ padding: '8px 16px', background: 'var(--sage-50)', borderRadius: 8, fontSize: '0.84rem' }}>
                  <strong>Stage:</strong> {profileData.onboarding.staff?.lifecycle_stage_display || staff.lifecycle_stage || 'Not reviewed'}
                </div>
                <div style={{ padding: '8px 16px', background: 'var(--sage-50)', borderRadius: 8, fontSize: '0.84rem' }}>
                  <strong>Trainee Docs:</strong> {profileData.onboarding.progress?.trainee_to_probation?.completed || 0} of {profileData.onboarding.progress?.trainee_to_probation?.total || 0}
                </div>
                <div style={{ padding: '8px 16px', background: 'var(--sage-50)', borderRadius: 8, fontSize: '0.84rem' }}>
                  <strong>Probation Checks:</strong> {profileData.onboarding.progress?.probation_to_active?.completed || 0} of {profileData.onboarding.progress?.probation_to_active?.total || 0}
                </div>
                <div style={{ padding: '8px 16px', background: 'var(--sage-50)', borderRadius: 8, fontSize: '0.84rem' }}>
                  <strong>Blood Group:</strong> {staff.blood_group || 'Not recorded'}
                </div>
              </div>

              {/* Requirements Table */}
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Requirement</th>
                      <th>Stage / Gate</th>
                      <th>Category</th>
                      <th>Status</th>
                      <th>Verified By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(profileData.onboarding.requirements || []).map((req) => (
                      <tr key={req.id}>
                        <td style={{ fontWeight: 600 }}>{req.requirement_type?.label || req.title || req.code}</td>
                        <td style={{ fontSize: '0.78rem', color: '#475569' }}>{req.requirement_type?.gate_display || req.requirement_type?.gate || '—'}</td>
                        <td style={{ fontSize: '0.8rem', color: '#64748b' }}>{req.requirement_type?.kind_display || req.kind || '—'}</td>
                        <td>
                          <span
                            className={`badge ${
                              req.status === 'verified'
                                ? 'badge-green'
                                : req.status === 'waived'
                                ? 'badge-teal'
                                : req.status === 'submitted'
                                ? 'badge-amber'
                                : 'badge-grey'
                            }`}
                            style={{ fontSize: '0.72rem' }}
                          >
                            {req.status_display || req.status}
                          </span>
                        </td>
                        <td style={{ fontSize: '0.8rem', color: '#64748b' }}>
                          {req.verified_by_name || (req.status === 'waived' ? `Waived: ${req.waiver_reason || 'Approved'}` : '—')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── TAB 4B: FEEDBACK (MANAGEMENT & PATIENT FAMILY) ───────────────── */}
      {activeTab === 'feedback' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {canAddFeedback && (
            <form className="card" onSubmit={handleAddProfileFeedback} style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h3 className="card-title" style={{ margin: 0 }}>Record Management / Patient Family Feedback</h3>
              {fbError && (
                <div style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#991B1B', padding: '8px 10px', borderRadius: 6, fontSize: '0.82rem' }}>
                  {fbError}
                </div>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                <div>
                  <label className="form-label">Feedback Source</label>
                  <select className="form-select" value={fbSource} onChange={(e) => setFbSource(e.target.value)}>
                    <option value="management">Management Feedback</option>
                    <option value="patient_family">Patient Family Feedback</option>
                  </select>
                </div>
                <div>
                  <label className="form-label">Rating (1–5)</label>
                  <select className="form-select" value={fbRating} onChange={(e) => setFbRating(Number(e.target.value))}>
                    {[5, 4, 3, 2, 1].map((n) => (
                      <option key={n} value={n}>{n} / 5</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="form-label">Comments *</label>
                <textarea
                  rows={2}
                  className="form-input"
                  placeholder="Enter management or patient family feedback notes..."
                  value={fbComment}
                  onChange={(e) => setFbComment(e.target.value)}
                  required
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-primary btn-sm" disabled={fbSubmitting}>
                  {fbSubmitting ? 'Saving…' : 'Add Feedback'}
                </button>
              </div>
            </form>
          )}

          <div className="card" style={{ padding: 20 }}>
            <h3 className="card-title" style={{ marginBottom: 12 }}>Recorded Feedback ({(profileData.feedbacks || []).length})</h3>
            {!(profileData.feedbacks || []).length ? (
              <div style={{ fontSize: '0.84rem', color: 'var(--status-grey)' }}>
                No management or patient family feedback recorded yet.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {(profileData.feedbacks || []).map((fb) => (
                  <div key={fb.id} style={{ padding: '10px 14px', borderRadius: 8, background: '#F8FAFC', border: '1px solid #E2E8F0', fontSize: '0.83rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <span className={`badge ${fb.source === 'management' ? 'badge-teal' : 'badge-green'}`} style={{ fontSize: '0.7rem' }}>
                        {fb.source_display || fb.source}
                      </span>
                      <span style={{ fontWeight: 700, color: '#0F172A' }}>{fb.rating} / 5</span>
                    </div>
                    <div style={{ color: '#334155' }}>{fb.comment}</div>
                    <div style={{ fontSize: '0.73rem', color: '#64748B', marginTop: 4 }}>
                      Recorded by {fb.entered_by_name || 'Staff'} · {fb.created_at ? new Date(fb.created_at).toLocaleDateString() : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── TAB 5: ATTENDANCE & LEAVE ────────────────────────────────────── */}
      {activeTab === 'attendance' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* Attendance Records */}
          <div className="card" style={{ padding: 20 }}>
            <h3 className="card-title" style={{ marginBottom: 12 }}>Recent Attendance Records</h3>
            {!(profileData.attendance || []).length ? (
              <div style={{ fontSize: '0.82rem', color: 'var(--status-grey)' }}>No attendance records found.</div>
            ) : (
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Status</th>
                      <th>Check In</th>
                      <th>Check Out</th>
                      <th>Field Hours</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(profileData.attendance || []).map((att) => (
                      <tr key={att.id}>
                        <td>{att.date}</td>
                        <td>
                          <span className={`badge ${att.status === 'present' ? 'badge-green' : 'badge-amber'}`} style={{ fontSize: '0.72rem' }}>
                            {att.status}
                          </span>
                        </td>
                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>{att.check_in_time || '—'}</td>
                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>{att.check_out_time || '—'}</td>
                        <td style={{ fontWeight: 600 }}>{att.field_hours ? `${att.field_hours}h` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Leave Requests */}
          <div className="card" style={{ padding: 20 }}>
            <h3 className="card-title" style={{ marginBottom: 12 }}>Leave Requests</h3>
            {!(profileData.leave || []).length ? (
              <div style={{ fontSize: '0.82rem', color: 'var(--status-grey)' }}>No leave requests submitted.</div>
            ) : (
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Leave Type</th>
                      <th>Start Date</th>
                      <th>End Date</th>
                      <th>Status</th>
                      <th>Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(profileData.leave || []).map((l) => (
                      <tr key={l.id}>
                        <td style={{ fontWeight: 600 }}>{l.leave_type_display || l.leave_type}</td>
                        <td>{l.start_date}</td>
                        <td>{l.end_date}</td>
                        <td>
                          <span className={`badge ${l.status === 'approved' ? 'badge-green' : l.status === 'rejected' ? 'badge-red' : 'badge-amber'}`} style={{ fontSize: '0.72rem' }}>
                            {l.status}
                          </span>
                        </td>
                        <td style={{ fontSize: '0.8rem', color: '#64748b' }}>{l.reason || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── TAB 6: ACTIVITY LOG ─────────────────────────────────────────── */}
      {activeTab === 'activity' && (
        <div className="card" style={{ padding: 20 }}>
          <h3 className="card-title" style={{ marginBottom: 14 }}>Staff Activity &amp; Audit Trail</h3>
          {!(profileData.activity_logs || []).length ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--status-grey)', fontSize: '0.84rem' }}>
              No audit log entries found for this staff member.
            </div>
          ) : (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Action</th>
                    <th>Performed By</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {(profileData.activity_logs || []).map((act) => (
                    <tr key={act.id}>
                      <td style={{ fontSize: '0.78rem', color: 'var(--status-grey)' }}>
                        {new Date(act.timestamp).toLocaleString()}
                      </td>
                      <td>
                        <span className="badge badge-teal" style={{ fontSize: '0.72rem' }}>
                          {act.action}
                        </span>
                      </td>
                      <td style={{ fontWeight: 600, fontSize: '0.82rem' }}>
                        {act.actor_name || 'System'}
                      </td>
                      <td style={{ fontSize: '0.78rem', fontFamily: 'var(--font-mono)', color: '#475569', maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {act.details || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Modals */}
      {showAssignModal && (
        <AssignPatientModal
          staff={staff}
          isOpen={showAssignModal}
          onClose={() => setShowAssignModal(false)}
          onSuccess={() => {
            setShowAssignModal(false);
            loadProfile();
            if (fetchStaff) fetchStaff();
          }}
        />
      )}

      {showDeactivateModal && (
        <DeactivateStaffModal
          staff={staff}
          isOpen={showDeactivateModal}
          onClose={() => setShowDeactivateModal(false)}
          onSuccess={() => {
            setShowDeactivateModal(false);
            loadProfile();
            if (fetchStaff) fetchStaff();
          }}
        />
      )}

      {showScheduleModal && (
        <ScheduleDutyModal
          staff={staff}
          isOpen={showScheduleModal}
          onClose={() => setShowScheduleModal(false)}
          onSuccess={() => {
            setShowScheduleModal(false);
            loadProfile();
            if (fetchStaff) fetchStaff();
          }}
        />
      )}

      {showOnboardingDrawer && (
        <StaffOnboardingDrawer
          staff={staff}
          isOpen={showOnboardingDrawer}
          onClose={() => setShowOnboardingDrawer(false)}
          onUpdated={() => {
            loadProfile();
            if (fetchStaff) fetchStaff();
          }}
        />
      )}

      {showEditModal && (
        <EditStaffModal
          staff={staff}
          onClose={() => setShowEditModal(false)}
          onUpdated={() => {
            setShowEditModal(false);
            loadProfile();
            if (fetchStaff) fetchStaff();
          }}
        />
      )}
    </div>
  );
}

