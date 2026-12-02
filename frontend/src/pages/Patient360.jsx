import React, { useState, useEffect } from 'react';
import {
  User, Activity, Pill, FileText, FlaskConical, DollarSign, Clock,
  Calendar, Phone, MapPin, Heart, Shield, Edit, Edit3, Trash2, MoreVertical, Download,
  CheckCircle, ChevronRight, File, Plus, AlertTriangle, UserCheck, RefreshCw, FolderHeart
} from 'lucide-react';
import useStore from '../store/useStore';
import { apiFetch } from '../services/api';
import UniversalPrintButton from '../components/UniversalPrintButton';
import EditPatientModal from '../components/EditPatientModal';
import PatientSourceBadge from '../components/PatientSourceBadge';
import PermanentPatientModal from '../components/PermanentPatientModal';
import { format } from 'date-fns';
import DailyReportForm from '../components/DailyReportForm';
import { getAllergyInfo } from '../utils/allergyHelpers';

import NursesNotesFormA from '../components/NursesNotesFormA';
import VitalsRecordFormB from '../components/VitalsRecordFormB';
import MarSheetFormC from '../components/MarSheetFormC';
import VisitFeedbackTab from '../components/VisitFeedbackTab';
import ManagerChecklistTab from '../components/ManagerChecklistTab';
import PrescriptionsTab from '../components/PrescriptionsTab';

function safeInitials(name, fallback = 'PT') {
  const cleaned = String(name || '').trim();
  if (!cleaned) return fallback;
  return cleaned.split(/\s+/).map((n) => n[0]).filter(Boolean).slice(0, 2).join('').toUpperCase() || fallback;
}

function safeFormatDate(dt, fmt = 'dd MMM yyyy HH:mm') {
  if (!dt) return '—';
  try {
    const parsed = new Date(dt);
    if (Number.isNaN(parsed.getTime())) return String(dt);
    return format(parsed, fmt);
  } catch {
    return String(dt);
  }
}

export default function Patient360() {
  const selectedPatient = useStore((s) => s.selectedPatient);
  const patients        = useStore((s) => s.patients);
  const patient         = selectedPatient || patients[0];
  const setActivePage   = useStore((s) => s.setActivePage);

  const allBookings     = useStore((s) => s.bookings);
  const allInvoices     = useStore((s) => s.invoices);
  const allDailyReports = useStore((s) => s.dailyReports);
  const allStoreVitals  = useStore((s) => s.vitals);
  const allStoreMarMeds = useStore((s) => s.marMedications);
  const staff           = useStore((s) => s.staff);

  const currentRole        = useStore((s) => s.currentRole);
  const deletePatient      = useStore((s) => s.deletePatient);
  const setSelectedPatient = useStore((s) => s.setSelectedPatient);
  const createPatientPortalUser    = useStore((s) => s.createPatientPortalUser);
  const resetPatientPortalPassword = useStore((s) => s.resetPatientPortalPassword);

  const [activeTab, setActiveTab] = useState('overview');
  const [showNewReportModal, setShowNewReportModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [portalResult, setPortalResult]   = useState(null);
  const [portalLoading, setPortalLoading] = useState(false);
  const [hubData, setHubData]             = useState(null);
  const [liveVitals, setLiveVitals]       = useState([]);

  useEffect(() => {
    if (!patient?.id) {
      setHubData(null);
      setLiveVitals([]);
      return;
    }
    let cancelled = false;
    apiFetch(`/patients/${patient.id}/patient-file/`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) setHubData(data);
      })
      .catch(() => {});
    apiFetch(`/patients/${patient.id}/vitals/`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          const items = Array.isArray(data) ? data : (data.results || []);
          setLiveVitals(items);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [patient?.id]);

  if (!patient) {
    return (
      <div style={{ padding: 48, textAlign: 'center' }}>
        <p style={{ color: 'var(--status-grey)', fontSize: '0.95rem' }}>No patient selected.</p>
        <button className="btn btn-primary" onClick={() => setActivePage('patients')} style={{ marginTop: 12 }}>
          Back to Patients List
        </button>
      </div>
    );
  }

  const effPatient = hubData?.patient ? { ...patient, ...hubData.patient } : patient;
  const pFullName = effPatient.full_name || `${effPatient.first_name || ''} ${effPatient.last_name || ''}`.trim() || 'Patient';

  const bookings = allBookings.filter(b => b.patient_id === effPatient.id || b.patient_name === pFullName || b.patient?.id === effPatient.id);
  const invoices = allInvoices.filter(i => i.patient_id === effPatient.id || i.patient_name === pFullName);
  const dailyReports = allDailyReports.filter(r => r.patient_id === effPatient.id || r.patient_name === pFullName);
  const storeVitals = liveVitals.length > 0 ? liveVitals : allStoreVitals.filter(v => v.patient_id === effPatient.id);
  const storeMarMeds = allStoreMarMeds.filter(m => m.patient_id === effPatient.id && !m.is_discontinued);
  const staffOnDuty = hubData?.staff_on_duty || [];
  const careManagerName = hubData?.care_manager?.name || effPatient.care_manager_name || 'Unassigned';

  const canDeletePatient = ['super_admin', 'admin'].includes(currentRole);
  const canEditPatient = ['super_admin', 'admin', 'branch_manager', 'care_manager'].includes(currentRole);

  const handleMakePermanent = async () => {
    const nameParts = (patient.full_name || 'patient').split(' ');
    const autoUsername = nameParts.slice(0, 2).join('.').toLowerCase().replace(/[^a-z0-9.]/g, '') || 'patient';
    const autoPassword = Array.from({ length: 12 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#!'[Math.floor(Math.random() * 61)]).join('');
    setPortalLoading(true);
    const res = await createPatientPortalUser(patient.id, autoUsername, autoPassword);
    setPortalLoading(false);
    if (res.success) {
      setPortalResult({
        patientName: patient.full_name,
        username: res.data?.username || autoUsername,
        password: res.data?.password || autoPassword,
        isNew: true,
      });
    } else {
      alert('Failed to create portal user: ' + (res.error || 'Unknown error'));
    }
  };

  const handleResetPassword = async () => {
    setPortalLoading(true);
    const res = await resetPatientPortalPassword(patient.id);
    setPortalLoading(false);
    if (res.success) {
      setPortalResult({
        patientName: patient.full_name,
        username: res.username,
        password: res.new_password,
        isNew: false,
      });
    } else {
      alert('Failed to reset password: ' + (res.error || 'Unknown error'));
    }
  };

  const handleDeletePatient = () => {
    if (window.confirm(`Are you sure you want to delete patient "${patient.full_name}" (${patient.mr_number || ''})?\n\nThis will permanently delete this patient record and cannot be undone.`)) {
      deletePatient(patient.id);
      setActivePage('patients');
    }
  };

  const allTabs = [
    { id: 'overview',      label: 'Overview' },
    { id: 'prescriptions', label: 'Prescriptions' },
    { id: 'notes',         label: 'Nurses Notes (Form A)' },
    { id: 'vitals',        label: 'Vitals History (Form B)' },
    { id: 'mar',           label: 'MAR Sheet / PRN Meds (Form C)' },
    { id: 'history',      label: 'Medical History' },
    { id: 'careplan',     label: 'Care Plan' },
    { id: 'reports',      label: 'Visit Reports' },
    { id: 'feedback',     label: 'Feedback History' },
    { id: 'quality',      label: 'Quality Checks' },
    { id: 'invoices',     label: 'Invoices' },
    { id: 'payments',     label: 'Payments' },
    { id: 'documents',    label: 'Documents' },
  ];

  // Role Field-Level Security: Nurse never sees financial tabs (Invoices/Payments)
  const tabs = allTabs.filter(t => {
    if (currentRole === 'nurse' && ['invoices', 'payments'].includes(t.id)) return false;
    if (currentRole === 'crm_executive' && ['history', 'vitals', 'notes', 'mar'].includes(t.id)) return false;
    return true;
  });

  const assignedNurse = staffOnDuty[0] || staff.find(s => s.role === 'nurse') || {
    full_name: 'Unassigned',
    phone: '—',
    role_display: 'Nurse',
  };
  const nurseDisplayName = assignedNurse.name || assignedNurse.full_name || 'Unassigned';



  return (
    <div>
      {/* Back button + Direct Patient File Link */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
        <button
          className="btn btn-ghost btn-sm"
          onClick={() => setActivePage('patients')}
        >
          ← Back to Patients Directory
        </button>
        {effPatient.care_type === 'LONG_TERM' && (
          <button
            className="btn btn-primary btn-sm"
            onClick={() => {
              setSelectedPatient(effPatient);
              setActivePage('patient-file');
            }}
            style={{ gap: 6 }}
          >
            <FolderHeart size={14} /> Open Full Patient File →
          </button>
        )}
      </div>

      {/* ── 360° Patient Header Bar ─────────────────────────────────────── */}
      <div className="card" style={{ padding: 24, marginBottom: 20 }}>
        <div style={{ display: 'flex', gap: 20, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          {/* Avatar */}
          <div className="avatar avatar-lg" style={{ width: 72, height: 72, fontSize: '1.6rem', background: 'var(--teal-700)', color: 'white' }}>
            {safeInitials(pFullName, 'PT')}
          </div>

          {/* Core Info */}
          <div style={{ flex: 1, minWidth: 260 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: '1.5rem', margin: 0, color: 'var(--teal-800)' }}>
                {pFullName}
              </h1>
              <span className="badge badge-teal" style={{ fontFamily: 'var(--font-mono)' }}>
                P-000{effPatient.id} / {effPatient.mr_number || '—'}
              </span>
              <span className={`badge ${effPatient.is_active ? 'badge-green' : 'badge-grey'}`}>
                {effPatient.is_active ? 'Active Patient' : 'Inactive'}
              </span>
              <PatientSourceBadge source={effPatient.source} />
            </div>

            <div style={{ display: 'flex', gap: 16, marginTop: 8, fontSize: '0.85rem', color: '#4b5563', flexWrap: 'wrap' }}>
              <span><strong>Age/Gender:</strong> {effPatient.age ?? '—'}y ({effPatient.gender_display || effPatient.gender || '—'})</span>
              <span><strong>Blood Group:</strong> {effPatient.blood_type || '—'}</span>
              <span><strong>Care Manager:</strong> {careManagerName}</span>
            </div>

            <div style={{ display: 'flex', gap: 16, marginTop: 6, fontSize: '0.82rem', color: 'var(--status-grey)', flexWrap: 'wrap' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Phone size={13} /> {effPatient.phone || '—'}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><MapPin size={13} /> {effPatient.address || '—'}</span>
            </div>
          </div>

          {/* Quick Actions & Universal Print Button */}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <UniversalPrintButton type="patient_summary" data={patient} label="Print Summary" variant="ghost" size="sm" />
            <UniversalPrintButton type="vitals_history" data={{ patient, vitals: storeVitals }} label="Print Vitals Report" variant="ghost" size="sm" />
            
            {/* Make Permanent Patient (for patients without portal login) or Reset Password */}
            {!patient.has_portal_account ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleMakePermanent}
                disabled={portalLoading}
                style={{ background: '#0f766e', borderColor: '#0f766e', gap: 6 }}
                title="Make Permanent Patient (Create Portal Account)"
              >
                <UserCheck size={14} /> {portalLoading ? 'Creating…' : 'Make Permanent Patient'}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={handleResetPassword}
                disabled={portalLoading}
                style={{ color: '#7c3aed', borderColor: '#ede9fe', gap: 6 }}
                title="Reset Portal Password"
              >
                <RefreshCw size={14} /> {portalLoading ? 'Resetting…' : 'Reset Password'}
              </button>
            )}

            {canEditPatient && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setShowEditModal(true)}
                style={{ color: '#b87320', borderColor: '#fef3c7', gap: 6 }}
                title="Edit Patient Profile"
              >
                <Edit3 size={14} /> Edit Profile
              </button>
            )}
            {canDeletePatient && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={handleDeletePatient}
                style={{ gap: 6 }}
                title="Delete Patient Record"
              >
                <Trash2 size={14} /> Delete Patient
              </button>
            )}
            <button className="btn btn-primary" onClick={() => setShowNewReportModal(true)}>
              <Plus size={14} /> Add Visit Report
            </button>
          </div>
        </div>
      </div>

      {/* ── 9 Navigation Tabs ───────────────────────────────────────────── */}
      <div className="tabs-bar" style={{ overflowX: 'auto', whiteSpace: 'nowrap' }}>
        {tabs.map(t => (
          <button
            key={t.id}
            className={`tab-item${activeTab === t.id ? ' active' : ''}`}
            onClick={() => setActiveTab(t.id)}
            style={{ background: 'none', border: 'none', cursor: 'pointer' }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* ── Tab Content ─────────────────────────────────────────────────── */}
      <div style={{ marginTop: 16 }}>

        {/* 1. OVERVIEW TAB */}
        {activeTab === 'overview' && (
          <div className="grid-2" style={{ gap: 20 }}>
            {/* Current Package Card */}
            <div className="card" style={{ padding: 20 }}>
              <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--teal-700)', marginBottom: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>Active Clinical EMR Scope</span>
                <span className="badge badge-teal">Long-Term Admission / Home Visit EMR</span>
              </div>
              <div className="info-row"><span className="info-label">Care Classification</span><span className="info-value font-semibold">{effPatient.care_type === 'LONG_TERM' ? 'Permanent / Long-Term Care' : 'Short-Term Service'}</span></div>
              <div className="info-row"><span className="info-label">Primary Diagnosis</span><span className="info-value">{effPatient.primary_diagnosis || 'Not recorded'}</span></div>
              <div className="info-row"><span className="info-label">Care Manager</span><span className="info-value">{careManagerName}</span></div>
              <div className="info-row"><span className="info-label">Active Bookings</span><span className="info-value">{bookings.length}</span></div>
            </div>

            {/* Assigned Nurse Card */}
            <div className="card" style={{ padding: 20 }}>
              <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--teal-700)', marginBottom: 12 }}>
                Assigned Roster / Duty Staff
              </div>
              <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
                <div className="avatar avatar-lg" style={{ background: 'var(--teal-700)', color: 'white' }}>
                  {safeInitials(nurseDisplayName, 'ST')}
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '1rem', color: 'var(--teal-800)' }}>{nurseDisplayName}</div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--status-grey)' }}>{assignedNurse.role_display || assignedNurse.role || 'Staff'}</div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--teal-700)', marginTop: 4, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Phone size={12} /> {assignedNurse.phone || '—'}
                  </div>
                </div>
              </div>
            </div>

            {/* MAR Medication Tasks Widget */}
            <div className="card" style={{ padding: 20, borderLeft: storeMarMeds.some(m => !m.days?.[7]?.given) ? '5px solid #f59e0b' : '5px solid var(--teal-700)' }}>
              <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--teal-800)', marginBottom: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Pill size={16} /> Today's Scheduled MAR Medications
                </span>
                <button className="btn btn-ghost btn-sm" onClick={() => setActiveTab('mar')}>Open MAR Sheet →</button>
              </div>
              {storeMarMeds.some(m => !m.days?.[7]?.given) ? (
                <div style={{ background: '#fffbeb', padding: 12, borderRadius: 8, fontSize: '0.82rem', color: '#92400e', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <AlertTriangle size={18} style={{ color: '#d97706', flexShrink: 0 }} />
                  <div>
                    <strong>Action Required:</strong> {storeMarMeds.filter(m => !m.days?.[7]?.given).length} active medication doses are pending administration today!
                  </div>
                </div>
              ) : (
                <div style={{ background: '#f0fdf4', padding: 12, borderRadius: 8, fontSize: '0.82rem', color: '#065f46', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <CheckCircle size={18} style={{ color: '#10b981', flexShrink: 0 }} />
                  <div>
                    All scheduled medication doses for today have been administered and signed by nursing staff.
                  </div>
                </div>
              )}
            </div>

            {/* Recent Vitals Summary Widget */}
            <div className="card" style={{ padding: 20 }}>
              <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--teal-800)', marginBottom: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Activity size={16} /> Most Recent Vitals Report
                </span>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <UniversalPrintButton type="vitals_history" data={{ patient, vitals: storeVitals }} label="Print Vitals Sheet" variant="ghost" size="sm" />
                  <button className="btn btn-ghost btn-sm" onClick={() => setActiveTab('vitals')}>Vitals History →</button>
                </div>
              </div>
              {storeVitals[0] ? (
                <div style={{ background: 'var(--sage-50)', padding: 12, borderRadius: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6, fontSize: '0.82rem' }}>
                    <span style={{ fontWeight: 700, color: 'var(--teal-800)' }}>Recorded by {storeVitals[0].recorded_by_name || 'Staff'}</span>
                    <span className="ts">{safeFormatDate(storeVitals[0].recorded_at, 'dd MMM HH:mm')}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 14, fontSize: '0.82rem', color: '#1f2937', flexWrap: 'wrap' }}>
                    <span>BP: <strong>{storeVitals[0].blood_pressure_systolic}/{storeVitals[0].blood_pressure_diastolic} mmHg</strong></span>
                    <span>Pulse: <strong>{storeVitals[0].heart_rate} bpm</strong></span>
                    <span>SpO2: <strong>{storeVitals[0].spo2}%</strong></span>
                    <span>BSR: <strong>{storeVitals[0].bsr} mg/dL</strong></span>
                  </div>
                  {storeVitals[0].anomalies?.length > 0 && (
                    <div style={{ marginTop: 8, fontSize: '0.74rem', color: 'var(--status-red)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4 }}>
                      ⚠️ AI Anomaly Flag: {storeVitals[0].anomalies.join(', ')}
                    </div>
                  )}
                </div>
              ) : (
                <p style={{ color: 'var(--status-grey)', fontSize: '0.82rem' }}>No vitals recorded yet.</p>
              )}
            </div>
          </div>
        )}

        {/* PRESCRIPTIONS TAB */}
        {activeTab === 'prescriptions' && (
          <PrescriptionsTab patient={patient} />
        )}

        {/* 2. FORM A: NURSES NOTES TAB */}
        {activeTab === 'notes' && (
          <NursesNotesFormA patient={patient} />
        )}

        {/* 3. FORM B: VITALS HISTORY TAB */}
        {activeTab === 'vitals' && (
          <VitalsRecordFormB patient={patient} />
        )}

        {/* 4. FORM C: MAR SHEET TAB */}
        {activeTab === 'mar' && (
          <MarSheetFormC patient={patient} />
        )}

        {/* FEEDBACK HISTORY TAB */}
        {activeTab === 'feedback' && (
          <VisitFeedbackTab patientId={patient.id} currentRole={currentRole} />
        )}

        {/* QUALITY CHECKS TAB */}
        {activeTab === 'quality' && (
          <ManagerChecklistTab patientId={patient.id} />
        )}

        {/* 5. MEDICAL HISTORY TAB */}
        {activeTab === 'history' && (
          <div className="card" style={{ padding: 20 }}>
            <h3 style={{ fontFamily: 'var(--font-heading)', color: 'var(--teal-700)', margin: '0 0 16px' }}>Medical History & Conditions</h3>
            <div className="info-row"><span className="info-label">Primary Diagnosis</span><span className="info-value font-semibold">{effPatient.primary_diagnosis || 'Not recorded'}</span></div>
            <div className="info-row"><span className="info-label">Brief History</span><span className="info-value">{hubData?.brief_history || effPatient.brief_history || 'No brief history recorded yet.'}</span></div>
            <div className="info-row"><span className="info-label">Allergies</span><span className="info-value" style={{ fontWeight: 600 }}>{getAllergyInfo(effPatient.allergy_status, effPatient.allergies).fullLabel}</span></div>
          </div>
        )}

        {/* 6. CARE PLAN TAB */}
        {activeTab === 'careplan' && (
          <div className="card" style={{ padding: 20 }}>
            <h3 style={{ fontFamily: 'var(--font-heading)', color: 'var(--teal-700)', margin: '0 0 12px' }}>Active Care Plan</h3>
            <p style={{ fontSize: '0.88rem', lineHeight: 1.6, color: '#374151', whiteSpace: 'pre-line' }}>
              {hubData?.care_plan || effPatient.care_plan || 'No care plan recorded yet.'}
            </p>
          </div>
        )}

        {/* 7. REPORTS TAB */}
        {activeTab === 'reports' && (
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">Daily Visit Reports</h3>
              <button className="btn btn-primary btn-sm" onClick={() => setShowNewReportModal(true)}>+ New Report</button>
            </div>
            <table className="data-table">
              <thead><tr><th>Date</th><th>Nurse</th><th>Status</th><th>Notes Summary</th><th>Action</th></tr></thead>
              <tbody>
                {dailyReports.length === 0 ? (
                  <tr><td colSpan="5" style={{ textAlign: 'center', padding: 24, color: 'var(--status-grey)' }}>No visit reports recorded yet.</td></tr>
                ) : dailyReports.map(r => (
                  <tr key={r.id}>
                    <td className="ts">{safeFormatDate(r.visit_date || r.created_at, 'dd MMM yyyy HH:mm')}</td>
                    <td style={{ fontWeight: 600 }}>{r.nurse_name || '—'}</td>
                    <td><span className={`badge ${r.status==='submitted'?'badge-green':'badge-amber'}`}>{r.status || 'submitted'}</span></td>
                    <td style={{ maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '0.82rem' }}>{r.notes || '—'}</td>
                    <td><button className="btn btn-ghost btn-sm">View Details</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* 6. INVOICES TAB */}
        {activeTab === 'invoices' && (
          <div className="card">
            <div className="card-header"><h3 className="card-title">Invoices for {patient.full_name}</h3></div>
            <table className="data-table">
              <thead><tr><th>Invoice #</th><th>Issued Date</th><th>Due Date</th><th>Total Amount</th><th>Paid</th><th>Status</th></tr></thead>
              <tbody>
                {invoices.map(inv => (
                  <tr key={inv.id}>
                    <td className="ts" style={{ fontWeight: 600 }}>{inv.invoice_number}</td>
                    <td className="ts">{inv.issued_date}</td>
                    <td className="ts">{inv.due_date}</td>
                    <td className="ts">PKR {inv.total?.toLocaleString()}</td>
                    <td className="ts" style={{ color: 'var(--status-green)' }}>PKR {inv.amount_paid?.toLocaleString()}</td>
                    <td><span className={`badge ${inv.status==='paid'?'badge-green':'badge-amber'}`}>{inv.status_display || inv.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* 7. PAYMENTS TAB */}
        {activeTab === 'payments' && (
          <div className="card">
            <div className="card-header"><h3 className="card-title">Payment Receipts</h3></div>
            <table className="data-table">
              <thead><tr><th>Receipt #</th><th>Date</th><th>Method</th><th>Amount</th><th>Reference</th></tr></thead>
              <tbody>
                {invoices.flatMap(inv => inv.payments || []).map((p, idx) => (
                  <tr key={idx}>
                    <td className="ts">RCPT-00{p.id || idx+1}</td>
                    <td className="ts">{p.received_at}</td>
                    <td>{p.method}</td>
                    <td className="ts" style={{ fontWeight: 700, color: 'var(--status-green)' }}>PKR {p.amount?.toLocaleString()}</td>
                    <td className="ts">{p.reference || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* 8. DOCUMENTS TAB */}
        {activeTab === 'documents' && (
          <div className="card" style={{ padding: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
              <h3 style={{ fontFamily: 'var(--font-heading)', color: 'var(--teal-700)', margin: 0 }}>Uploaded Visit Photos & Medical Documents</h3>
              {effPatient.care_type === 'LONG_TERM' && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    setSelectedPatient(effPatient);
                    setActivePage('patient-file');
                  }}
                >
                  View All Clinical Documents in Patient File →
                </button>
              )}
            </div>
            <p style={{ color: 'var(--status-grey)', fontSize: '0.85rem', margin: 0 }}>
              Open the Patient File hub to view, upload, and download signed clinical documents and medical records.
            </p>
          </div>
        )}

        {/* End of EMR Tabs */}

      </div>

      {/* Daily Report Form Modal */}
      {showNewReportModal && (
        <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && setShowNewReportModal(false)}>
          <div style={{ maxWidth: 700, width: '95vw', margin: '40px auto' }}>
            <DailyReportForm
              patient={patient}
              onSave={() => setShowNewReportModal(false)}
              onClose={() => setShowNewReportModal(false)}
            />
          </div>
        </div>
      )}

      {/* Edit Patient Modal */}
      {showEditModal && (
        <EditPatientModal
          patient={patient}
          onClose={() => setShowEditModal(false)}
          onUpdated={(updated) => {
            setSelectedPatient(updated);
          }}
        />
      )}

      {/* Permanent Patient / Portal Credentials Result Modal */}
      {portalResult && (
        <PermanentPatientModal
          data={portalResult}
          onClose={() => setPortalResult(null)}
        />
      )}
    </div>
  );
}
