import React, { useState, useEffect, useMemo } from 'react';
import { Search, X, AlertCircle, CheckCircle, TrendingUp, Pill, Activity, FileText, FlaskConical, DollarSign, Clock, Plus, Eye, Edit3, Trash2, Shield, RefreshCw, Copy, KeyRound, UserCheck, Calendar, UserPlus } from 'lucide-react';
import useStore from '../store/useStore';
import AddPatientModal from '../components/AddPatientModal';
import EditPatientModal from '../components/EditPatientModal';
import ScheduleDutyModal from '../components/ScheduleDutyModal';
import ShortTermServiceDetailModal from '../components/ShortTermServiceDetailModal';
import PatientSourceBadge from '../components/PatientSourceBadge';
import PermanentPatientModal from '../components/PermanentPatientModal';
import UniversalPrintButton from '../components/UniversalPrintButton';
import { format, formatDistanceToNow } from 'date-fns';
import { getAllergyInfo } from '../utils/allergyHelpers';
import {
  filterPatientsByCareTab,
  filterShortTermServiceRows,
  getCareTabCounts,
} from '../utils/adminOverviewHelpers';

export default function Patients() {
  const patients           = useStore((s) => s.patients);
  const fetchPatients      = useStore((s) => s.fetchPatients);
  const bookings           = useStore((s) => s.bookings);
  const fetchBookings      = useStore((s) => s.fetchBookings);
  const setSelectedPatient = useStore((s) => s.setSelectedPatient);
  const deletePatient      = useStore((s) => s.deletePatient);
  const setActivePage      = useStore((s) => s.setActivePage);
  const navigateWithTarget = useStore((s) => s.navigateWithTarget);
  const currentRole        = useStore((s) => s.currentRole);
  const patientsTab        = useStore((s) => s.patientsTab);
  const setPatientsTab     = useStore((s) => s.setPatientsTab);
  const shortTermPeriod    = useStore((s) => s.shortTermPeriod);
  const setShortTermPeriod = useStore((s) => s.setShortTermPeriod);
  const convertPatientToLongTerm = useStore((s) => s.convertPatientToLongTerm);
  const resetPatientPortalPassword = useStore((s) => s.resetPatientPortalPassword);
  const createPatientPortalUser    = useStore((s) => s.createPatientPortalUser);

  const [selected, setSelected]             = useState(null);
  const [editingPatient, setEditingPatient] = useState(null);
  const [dutyPatient, setDutyPatient]       = useState(null);
  const [search, setSearch]                 = useState('');
  const [statusFilter, setStatusFilter]     = useState('all');
  const [showAddModal, setShowAddModal]     = useState(false);
  const [selectedServiceBooking, setSelectedServiceBooking] = useState(null);
  const [admitTarget, setAdmitTarget]       = useState(null); // { patientId, patientName }
  const [admitting, setAdmitting]           = useState(false);
  const [portalResetResult, setPortalResetResult] = useState(null); // { patientName, username, password }
  const [portalCreating, setPortalCreating] = useState(null); // patientId being created
  const [portalResetting, setPortalResetting] = useState(null); // patientId being reset

  useEffect(() => {
    fetchPatients();
    fetchBookings();
  }, [fetchPatients, fetchBookings]);

  const canAddPatient    = ['super_admin', 'admin', 'branch_manager', 'care_manager'].includes(currentRole);
  const canEditPatient   = ['super_admin', 'admin', 'branch_manager', 'care_manager'].includes(currentRole);
  const canDeletePatient = ['super_admin', 'admin'].includes(currentRole);
  const canManagePortal  = ['super_admin', 'admin', 'branch_manager'].includes(currentRole);

  const handleCreatePortalLogin = async (p, e) => {
    e.stopPropagation();
    const nameParts = (p.full_name || 'patient').split(' ');
    const autoUsername = nameParts.slice(0, 2).join('.').toLowerCase().replace(/[^a-z0-9.]/g, '') || 'patient';
    const autoPassword = Array.from({ length: 12 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#!'[Math.floor(Math.random() * 61)]).join('');
    setPortalCreating(p.id);
    const res = await createPatientPortalUser(p.id, autoUsername, autoPassword);
    setPortalCreating(null);
    if (res.success) {
      setPortalResetResult({
        patientName: p.full_name,
        username: res.data?.username || autoUsername,
        password: res.data?.password || autoPassword,
        isNew: true,
      });
    } else {
      alert('Failed to create portal login: ' + (res.error || 'Unknown error'));
    }
  };

  const handleResetPortalPassword = async (p, e) => {
    e.stopPropagation();
    setPortalResetting(p.id);
    const res = await resetPatientPortalPassword(p.id);
    setPortalResetting(null);
    if (res.success) {
      setPortalResetResult({ patientName: p.full_name, username: res.username, password: res.new_password, isNew: false });
    } else {
      alert('Failed to reset portal password: ' + (res.error || 'Unknown error'));
    }
  };

  const handlePatientClick = (p) => {
    setSelectedPatient(p);
    setActivePage(p?.care_type === 'LONG_TERM' ? 'patient-file' : 'patient-360');
  };

  const handleDeletePatient = (p, e) => {
    e.stopPropagation();
    if (window.confirm(`Are you sure you want to delete patient "${p.full_name}" (${p.mr_number})?`)) {
      deletePatient(p.id);
    }
  };

  const canConvertLongTerm = ['super_admin', 'admin'].includes(currentRole);

  const handleConfirmRowAdmit = async () => {
    if (!admitTarget?.patientId) return;
    setAdmitting(true);
    const res = await convertPatientToLongTerm(admitTarget.patientId);
    setAdmitting(false);
    setAdmitTarget(null);
    if (!res.success) {
      alert(res.error || 'Failed to admit patient as long term.');
    }
  };

  const careCounts = useMemo(
    () => getCareTabCounts(patients, bookings),
    [patients, bookings]
  );

  const isShortTermTab = patientsTab === 'SHORT_TERM';

  const filteredLongTerm = useMemo(
    () => filterPatientsByCareTab(patients, 'LONG_TERM', search),
    [patients, search]
  );

  const filteredShortTerm = useMemo(
    () => filterShortTermServiceRows(bookings, {
      period: shortTermPeriod || 'all',
      status: statusFilter,
      search,
    }),
    [bookings, shortTermPeriod, statusFilter, search]
  );

  const periodOptions = [
    { key: 'today', label: 'Today' },
    { key: '7d', label: '7 Days' },
    { key: '30d', label: '30 Days' },
    { key: 'all', label: 'All Time' },
  ];

  return (
    <div>
      <div className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
        <div>
          <h1 className="page-title">Patients</h1>
          <p className="page-subtitle">
            {isShortTermTab
              ? `${filteredShortTerm.length} short-term service${filteredShortTerm.length === 1 ? '' : 's'} shown (${careCounts.shortTerm} total)`
              : `${filteredLongTerm.length} long-term admitted patient${filteredLongTerm.length === 1 ? '' : 's'}`}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          {/* Care-type segmented switch: Long Term on one side, Short Term on the other */}
          <div style={{
            display: 'inline-flex',
            background: '#F1F5F9',
            padding: 4,
            borderRadius: 12,
            border: '1px solid #E2E8F0',
            gap: 4,
          }}>
            {[
              { key: 'LONG_TERM', label: 'Long Term', count: careCounts.longTerm },
              { key: 'SHORT_TERM', label: 'Short Term', count: careCounts.shortTerm },
            ].map((t) => {
              const active = (patientsTab || 'LONG_TERM') === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setPatientsTab(t.key)}
                  style={{
                    padding: '7px 14px',
                    borderRadius: 9,
                    border: 'none',
                    background: active ? '#6D28D9' : 'transparent',
                    color: active ? '#FFFFFF' : '#475569',
                    fontWeight: active ? 700 : 600,
                    fontSize: '0.84rem',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    boxShadow: active ? '0 2px 6px rgba(109, 40, 217, 0.25)' : 'none',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <span>{t.label}</span>
                  <span style={{
                    padding: '1px 7px',
                    borderRadius: 999,
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    background: active ? 'rgba(255, 255, 255, 0.22)' : '#E2E8F0',
                    color: active ? '#FFFFFF' : '#334155',
                  }}>
                    {t.count}
                  </span>
                </button>
              );
            })}
          </div>

          {canAddPatient && (
            <button className="btn btn-primary" onClick={() => setShowAddModal(true)}>
              <Plus size={16} /> {isShortTermTab ? 'Add Short-Term Service' : 'Add Long-Term Patient'}
            </button>
          )}
        </div>
      </div>

      <div className="filter-bar" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <div className="search-input-wrap" style={{ flex: '1 1 240px', maxWidth: 320 }}>
          <Search size={13} />
          <input
            className="form-input search-input"
            placeholder={isShortTermTab ? 'Search patient, MR#, service, phone…' : 'Search name, MR#, diagnosis…'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ fontSize: '0.85rem' }}
          />
        </div>

        {isShortTermTab && (
          <>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {periodOptions.map((opt) => {
                const active = (shortTermPeriod || 'all') === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setShortTermPeriod(opt.key)}
                    style={{
                      padding: '6px 11px',
                      borderRadius: 8,
                      border: active ? '1.5px solid #6D28D9' : '1px solid #CBD5E1',
                      background: active ? '#6D28D9' : '#FFFFFF',
                      color: active ? '#FFFFFF' : '#475569',
                      fontSize: '0.78rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <select
              className="form-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              style={{ width: 'auto', minWidth: 145, fontSize: '0.82rem' }}
              aria-label="Filter short-term services by status"
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="assigned">Assigned</option>
              <option value="en_route">En Route</option>
              <option value="in_progress">In Progress</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
              <option value="late">Late</option>
              <option value="no_show">No Show</option>
            </select>
          </>
        )}
      </div>

      {!isShortTermTab ? (
      <div className="card">
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>MR #</th>
                <th>Patient</th>
                <th>Age / Gender</th>
                <th>Diagnosis</th>
                <th>Care Manager</th>
                <th>Bookings</th>
                <th>Status</th>
                <th>Portal</th>
                <th style={{ textAlign: 'center' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredLongTerm.length === 0 ? (
                <tr>
                  <td colSpan="9" style={{ textAlign: 'center', padding: '48px 20px', color: 'var(--status-grey)' }}>
                    <div style={{ fontWeight: 600, fontSize: '1rem', color: 'var(--teal-800)', marginBottom: 6 }}>
                      No Long-Term Patients Found
                    </div>
                    <p style={{ fontSize: '0.85rem', margin: 0 }}>
                      {search
                        ? 'No admitted long-term patients match your search criteria.'
                        : 'No long-term admitted patients registered yet. Click "Add Long-Term Patient" above.'}
                    </p>
                  </td>
                </tr>
              ) : (
                filteredLongTerm.map(p => {
                  const pBookings = bookings.filter(b => (b.patient_id || b.patient?.id) === p.id || b.patient_name === p.full_name);
                  return (
                    <tr key={p.id}>
                      <td className="ts">{p.mr_number}</td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <div className="avatar">{(p.full_name || 'Patient').split(' ').map(n=>n[0]).join('')}</div>
                          <div>
                            <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span>{p.full_name}</span>
                              <PatientSourceBadge source={p.source} />
                            </div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--status-grey)' }}>{p.phone}</div>
                          </div>
                        </div>
                      </td>
                      <td><span className="ts">{p.age}y</span> · {p.gender_display || (p.gender === 'M' ? 'Male' : 'Female')}</td>
                      <td style={{ maxWidth: 220 }}><div style={{ fontSize: '0.82rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.primary_diagnosis || '—'}</div></td>
                      <td style={{ fontSize: '0.85rem' }}>{p.care_manager_name || 'Unassigned'}</td>
                      <td><span className="badge badge-teal" style={{fontSize:'0.7rem'}}>{pBookings.length}</span></td>
                      <td><span className={`badge ${p.is_active?'badge-green':'badge-grey'}`}>{p.is_active?'Active':'Inactive'}</span></td>
                      {/* Portal Account Status */}
                      <td style={{ textAlign: 'center' }}>
                        {p.has_portal_account ? (
                          <span className="badge badge-green" style={{ fontSize: '0.68rem', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            <Shield size={10} /> Active
                          </span>
                        ) : (
                          <span className="badge badge-grey" style={{ fontSize: '0.68rem' }}>None</span>
                        )}
                        {p.portal_username && (
                          <div style={{ fontSize: '0.65rem', color: 'var(--status-grey)', marginTop: 2, fontFamily: 'var(--font-mono)' }}>{p.portal_username}</div>
                        )}
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <div style={{ display: 'flex', justifyContent: 'center', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                          {/* Make Permanent Patient Button (Primary action for public-source patients without portal account) */}
                          {canManagePortal && !p.has_portal_account && (
                            <button
                              className={`btn btn-sm ${p.source === 'public_website' || p.source === 'public_mobile_app' ? 'btn-primary' : 'btn-ghost'}`}
                              title="Make Permanent Patient (Create Portal Account)"
                              onClick={(e) => handleCreatePortalLogin(p, e)}
                              disabled={portalCreating === p.id}
                              style={
                                p.source === 'public_website' || p.source === 'public_mobile_app'
                                  ? { padding: '4px 10px', fontSize: '0.72rem', gap: 4, background: '#0f766e', borderColor: '#0f766e', color: 'white', whiteSpace: 'nowrap', fontWeight: 600 }
                                  : { padding: '4px 8px', fontSize: '0.72rem', gap: 3, color: '#0d9488', borderColor: '#ccfbf1', whiteSpace: 'nowrap' }
                              }
                            >
                              <UserCheck size={12} /> {portalCreating === p.id ? '…' : 'Make Permanent Patient'}
                            </button>
                          )}
                          {/* Reset Password Button for existing portal accounts */}
                          {canManagePortal && p.has_portal_account && (
                            <button
                              className="btn btn-ghost btn-sm"
                              title="Reset Portal Password"
                              onClick={(e) => handleResetPortalPassword(p, e)}
                              disabled={portalResetting === p.id}
                              style={{ padding: '4px 8px', fontSize: '0.72rem', gap: 3, color: '#7c3aed', borderColor: '#ede9fe', whiteSpace: 'nowrap' }}
                            >
                              <RefreshCw size={12} /> {portalResetting === p.id ? '…' : 'Reset Pwd'}
                            </button>
                          )}
                          {/* View Button */}
                          <button
                            className="btn btn-ghost btn-sm"
                            title="View Patient 360 Profile (V)"
                            onClick={() => handlePatientClick(p)}
                            style={{ padding: '4px 8px', fontSize: '0.75rem', gap: 4, color: 'var(--primary)' }}
                          >
                            <Eye size={13} /> View
                          </button>
                          {/* Print Vitals Report Button */}
                          <UniversalPrintButton
                            type="vitals_history"
                            data={{ patient: p, vitals: (useStore.getState().vitals || []).filter(v => v.patient_id === p.id) }}
                            label="Vitals"
                            variant="ghost"
                            size="sm"
                          />
                          {/* Edit Button */}
                          {canEditPatient && (
                            <button
                              className="btn btn-ghost btn-sm"
                              title="Assign Staff Duty & Transport"
                              onClick={() => navigateWithTarget({ page: 'staff-duties', dutyPatientId: p.id })}
                              style={{ padding: '4px 8px', fontSize: '0.75rem', gap: 4, color: '#0f766e', borderColor: '#ccfbf1' }}
                            >
                              <Calendar size={13} /> Assign Duty
                            </button>
                          )}
                          {canEditPatient && (
                            <button
                              className="btn btn-ghost btn-sm"
                              title="Edit Patient Record"
                              onClick={() => setEditingPatient(p)}
                              style={{ padding: '4px 8px', fontSize: '0.75rem', gap: 4, color: '#b87320', borderColor: '#fef3c7' }}
                            >
                              <Edit3 size={13} /> Edit
                            </button>
                          )}
                          {/* Delete Button */}
                          {canDeletePatient && (
                            <button
                              className="btn btn-danger btn-sm"
                              title="Delete Patient Record"
                              onClick={(e) => handleDeletePatient(p, e)}
                              style={{ padding: '4px 8px', fontSize: '0.75rem', gap: 4 }}
                            >
                              <Trash2 size={13} /> Delete
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      ) : (
      <div className="card">
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Booking #</th>
                <th>Patient</th>
                <th>Service</th>
                <th>Scheduled (PKT)</th>
                <th>Assigned Staff</th>
                <th>Notes</th>
                <th>Status</th>
                <th style={{ textAlign: 'center' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredShortTerm.length === 0 ? (
                <tr>
                  <td colSpan="8" style={{ textAlign: 'center', padding: '48px 20px', color: 'var(--status-grey)' }}>
                    <div style={{ fontWeight: 600, fontSize: '1rem', color: 'var(--teal-800)', marginBottom: 6 }}>
                      No Short-Term Services Found
                    </div>
                    <p style={{ fontSize: '0.85rem', margin: 0 }}>
                      {search || statusFilter !== 'all' || (shortTermPeriod && shortTermPeriod !== 'all')
                        ? 'No short-term service bookings match the active filters.'
                        : 'No short-term services recorded yet. Click "Add Short-Term Service" above to book one.'}
                    </p>
                  </td>
                </tr>
              ) : (
                filteredShortTerm.map((b) => {
                  const patientId = b.patient_id || b.patient?.id || b.patient;
                  const alreadyLongTerm = b.patient_care_type === 'LONG_TERM';
                  let schedLabel = '—';
                  if (b.scheduled_time) {
                    try {
                      schedLabel = new Date(b.scheduled_time).toLocaleString('en-GB', {
                        timeZone: 'Asia/Karachi',
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      });
                    } catch {
                      schedLabel = String(b.scheduled_time);
                    }
                  }
                  return (
                    <tr
                      key={b.id}
                      onClick={() => setSelectedServiceBooking(b)}
                      style={{ cursor: 'pointer' }}
                    >
                      <td className="ts">#{b.id}</td>
                      <td>
                        <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span>{b.patient_name || 'Patient'}</span>
                          {b.patient_has_clinical_records && (
                            <span className="badge badge-amber" style={{ fontSize: '0.66rem' }}>
                              Has earlier clinical records
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.74rem', color: 'var(--status-grey)' }}>
                          {b.patient_mr || 'MR-N/A'}{b.patient_phone ? ` · ${b.patient_phone}` : ''}
                        </div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600, fontSize: '0.84rem' }}>{b.service_type_display || b.service_type}</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--status-grey)' }}>{b.requested_item || '—'}</div>
                      </td>
                      <td className="ts" style={{ fontSize: '0.82rem' }}>{schedLabel}</td>
                      <td style={{ fontSize: '0.84rem' }}>{b.staff_name || b.assigned_staff_name || 'Unassigned'}</td>
                      <td>
                        <span className="badge badge-teal" style={{ fontSize: '0.72rem' }}>
                          {b.service_notes_count || 0} note{(b.service_notes_count || 0) === 1 ? '' : 's'}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${STATUS_BADGE_MAP[b.status] || 'badge-grey'}`} style={{ fontSize: '0.7rem' }}>
                          {b.status_display || b.status}
                        </span>
                      </td>
                      <td style={{ textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                        <div style={{ display: 'flex', justifyContent: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => setSelectedServiceBooking(b)}
                            style={{ padding: '4px 9px', fontSize: '0.74rem', gap: 4, color: 'var(--primary)' }}
                          >
                            <Eye size={13} /> Details
                          </button>
                          {canConvertLongTerm && !alreadyLongTerm && patientId && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => setAdmitTarget({ patientId, patientName: b.patient_name || 'this patient' })}
                              style={{ padding: '4px 9px', fontSize: '0.74rem', gap: 4 }}
                            >
                              <UserPlus size={13} /> Admit as long term
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {selected && <PatientDetail patient={selected} bookings={bookings} onClose={() => setSelected(null)} />}
      {showAddModal && (
        <AddPatientModal
          initialCareType={patientsTab || 'LONG_TERM'}
          onClose={() => setShowAddModal(false)}
        />
      )}
      {editingPatient && <EditPatientModal patient={editingPatient} onClose={() => setEditingPatient(null)} />}
      {selectedServiceBooking && (
        <ShortTermServiceDetailModal
          booking={bookings.find((item) => item.id === selectedServiceBooking.id) || selectedServiceBooking}
          onClose={() => setSelectedServiceBooking(null)}
          onUpdated={() => { fetchBookings(); fetchPatients(); }}
        />
      )}
      {admitTarget && (
        <div>
          <div className="drawer-backdrop" onClick={() => !admitting && setAdmitTarget(null)} />
          <div style={{
            position: 'fixed',
            top: '50%',
            left: '50%',
            transform: 'translate(-50%, -50%)',
            zIndex: 1002,
            background: '#FFFFFF',
            borderRadius: 16,
            padding: 24,
            width: 440,
            maxWidth: '92vw',
            boxShadow: '0 24px 60px rgba(15, 23, 42, 0.25)',
            border: '1px solid #DDD6FE',
          }}>
            <h3 style={{ margin: '0 0 8px 0', fontSize: '1.05rem', color: '#4C1D95' }}>
              Admit {admitTarget.patientName} as Long-Term Patient?
            </h3>
            <p style={{ margin: '0 0 16px 0', fontSize: '0.86rem', color: '#475569', lineHeight: 1.5 }}>
              This patient will move to Long Term care and appear in the Patient File directory. All existing bookings and short-term service notes will be preserved under “Earlier services”.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdmitTarget(null)} disabled={admitting}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={handleConfirmRowAdmit} disabled={admitting}>
                {admitting ? 'Admitting...' : 'Confirm Admit as Long Term'}
              </button>
            </div>
          </div>
        </div>
      )}
      <ScheduleDutyModal
        isOpen={Boolean(dutyPatient)}
        initialPatientId={dutyPatient?.id}
        onClose={() => setDutyPatient(null)}
        onSuccess={() => fetchPatients()}
      />

      {/* ── Permanent Patient / Portal Credentials Result Modal ──────────── */}
      {portalResetResult && (
        <PermanentPatientModal
          data={portalResetResult}
          onClose={() => setPortalResetResult(null)}
        />
      )}
    </div>
  );
}

const STATUS_BADGE_MAP = {
  pending:     'badge-amber',
  assigned:    'badge-teal',
  en_route:    'badge-amber',
  in_progress: 'badge-green',
  completed:   'badge-grey',
  cancelled:   'badge-grey',
  late:        'badge-red',
  no_show:     'badge-red',
};

function PatientDetail({ patient, bookings, onClose }) {
  const [tab, setTab] = useState('overview');

  const tabs = [
    { id: 'overview',      label: 'Overview',       icon: Activity },
    { id: 'prescriptions', label: 'Prescriptions',  icon: Pill },
    { id: 'vitals',        label: 'Vitals & I/O',   icon: TrendingUp },
    { id: 'notes',         label: 'Nurse Notes',    icon: FileText },
    { id: 'labs',          label: 'Labs',           icon: FlaskConical },
    { id: 'timeline',      label: 'Timeline',       icon: Clock },
    { id: 'accounts',      label: 'Accounts',       icon: DollarSign },
  ];

  const storeVitals         = useStore((s) => s.vitals || []);
  const storeNurseNotes     = useStore((s) => s.nurseNotes || []);
  const storePrescriptions  = useStore((s) => s.prescriptions || []);
  const storeLabResults     = useStore((s) => s.labResults || []);

  const patientVitals       = storeVitals.filter(v => v.patient_id === patient.id);
  const patientNotes        = storeNurseNotes.filter(n => n.patient_id === patient.id);
  const patientPrescriptions = storePrescriptions.filter(p => p.patient === patient.id);
  const patientLabs         = storeLabResults.filter(l => l.patient === patient.id);
  const patientBookings     = bookings.filter(b => b.patient?.id === patient.id || b.patient_name === patient.full_name);

  return (
    <div>
      <div className="drawer-backdrop" onClick={onClose} />
      <div className="drawer" style={{ width: 600 }}>
        {/* Header */}
        <div className="drawer-header" style={{ background: 'var(--teal-700)', padding: '18px 24px' }}>
          <div>
            <h2 style={{ fontFamily: 'var(--font-heading)', fontSize: '1.1rem', margin: 0, color: 'white' }}>{patient.full_name}</h2>
            <div style={{ color: 'rgba(255,255,255,0.7)', fontSize: '0.8rem', marginTop: 3 }}>
              <span className="ts">{patient.mr_number}</span> · {patient.age}y {patient.gender_display} · {patient.primary_diagnosis}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, marginLeft: 'auto', alignItems: 'center' }}>
            <span className={`badge ${patient.is_active ? 'badge-green' : 'badge-grey'}`}>
              {patient.is_active ? 'Active' : 'Inactive'}
            </span>
            <UniversalPrintButton type="patient_summary" data={patient} label="Print Summary" variant="ghost" size="sm" />
            <UniversalPrintButton type="vitals_history" data={{ patient, vitals: patientVitals }} label="Print Vitals Report" variant="ghost" size="sm" />
            <button className="btn btn-ghost btn-icon btn-sm" onClick={onClose} style={{ color: 'white', borderColor: 'rgba(255,255,255,0.3)' }}><X size={14} /></button>
          </div>
        </div>

        {/* Tabs */}
        <div className="tabs-bar" style={{ padding: '0 16px', background: 'white', borderBottom: '2px solid var(--sage-200)', marginBottom: 0, overflowX: 'auto' }}>
          {tabs.map(({ id, label, icon: Icon }) => (
            <button key={id} className={`tab-item${tab===id?' active':''}`}
              onClick={() => setTab(id)}
              style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5 }}>
              <Icon size={13} />{label}
            </button>
          ))}
        </div>

        <div className="drawer-body">
          {/* ── Overview ──────────────────────────────────────────────────── */}
          {tab === 'overview' && (
            <div>
              <div className="grid-2" style={{ gap: 12, marginBottom: 16 }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.875rem', color: 'var(--teal-700)', marginBottom: 8 }}>Demographics</div>
                  <div className="info-row"><span className="info-label">Date of Birth</span><span className="info-value ts">{patient.date_of_birth}</span></div>
                  <div className="info-row"><span className="info-label">Blood Type</span><span className="info-value">{patient.blood_type || '—'}</span></div>
                  <div className="info-row"><span className="info-label">Phone</span><span className="info-value">{patient.phone}</span></div>
                  <div className="info-row"><span className="info-label">Address</span><span className="info-value" style={{ fontSize: '0.8rem' }}>{patient.address}</span></div>
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.875rem', color: 'var(--teal-700)', marginBottom: 8 }}>Clinical</div>
                  <div className="info-row"><span className="info-label">Diagnosis</span><span className="info-value" style={{ fontSize: '0.82rem' }}>{patient.primary_diagnosis}</span></div>
                  <div className="info-row"><span className="info-label">Allergies</span><span className="info-value">{getAllergyInfo(patient.allergy_status, patient.allergies).fullLabel}</span></div>
                  <div className="info-row"><span className="info-label">Care Manager</span><span className="info-value">{patient.care_manager_name}</span></div>
                </div>
              </div>
              {/* Latest vitals summary */}
              {patientVitals[0] && (
                <div style={{ background: 'var(--sage-50)', borderRadius: 10, padding: 14, marginTop: 8 }}>
                  <div style={{ fontWeight: 700, fontSize: '0.875rem', color: 'var(--teal-700)', marginBottom: 10 }}>Latest Vitals</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
                    {[
                      { label: 'BP', value: `${patientVitals[0].blood_pressure_systolic}/${patientVitals[0].blood_pressure_diastolic}`, unit: 'mmHg' },
                      { label: 'HR', value: patientVitals[0].heart_rate, unit: 'bpm' },
                      { label: 'SpO₂', value: patientVitals[0].spo2, unit: '%' },
                      { label: 'BGL', value: patientVitals[0].blood_glucose, unit: 'mg/dL', alert: patientVitals[0].blood_glucose > 180 },
                    ].map(v => (
                      <div key={v.label} style={{ textAlign: 'center', background: 'white', padding: '10px 6px', borderRadius: 8 }}>
                        <div style={{ fontSize: '0.7rem', color: 'var(--status-grey)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{v.label}</div>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: '1.1rem', fontWeight: 700, color: v.alert ? 'var(--status-red)' : 'var(--teal-700)' }}>{v.value}</div>
                        <div style={{ fontSize: '0.65rem', color: 'var(--status-grey)' }}>{v.unit}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── Prescriptions ─────────────────────────────────────────────── */}
          {tab === 'prescriptions' && (
            <div>
              {patientPrescriptions.map(p => (
                <div key={p.id} style={{ padding: 14, borderRadius: 10, border: '1px solid var(--sage-200)', marginBottom: 10, background: 'white' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--teal-800)' }}>{p.medication}</div>
                      <div style={{ fontSize: '0.82rem', color: '#4b5563', marginTop: 2 }}>
                        <span className="badge badge-teal" style={{ fontSize: '0.68rem', marginRight: 6 }}>{p.dosage}</span>
                        {p.frequency} · {p.route}
                      </div>
                    </div>
                    <div className="ts" style={{ fontSize: '0.72rem' }}>{p.date.toString().substring(0,10)}</div>
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--status-grey)', marginTop: 6 }}>By: {p.prescribed_by} {p.notes && `· ${p.notes}`}</div>
                </div>
              ))}
            </div>
          )}

          {/* ── Vitals ────────────────────────────────────────────────────── */}
          {tab === 'vitals' && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <span style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--teal-800)' }}>
                  Frequent Vitals Monitoring Flowsheet
                </span>
                <UniversalPrintButton type="vitals_history" data={{ patient, vitals: patientVitals }} label="Print Vitals Report" variant="ghost" size="sm" />
              </div>
              {patientVitals.map(v => (
                <div key={v.id} style={{ padding: 14, borderRadius: 10, border: '1px solid var(--sage-200)', marginBottom: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>{v.recorded_by_name}</span>
                    <span className="ts">{format(new Date(v.recorded_at), 'dd MMM yyyy HH:mm')}</span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                    {[
                      { label: 'BP', value: `${v.blood_pressure_systolic}/${v.blood_pressure_diastolic} mmHg`, alert: v.blood_pressure_systolic > 140 },
                      { label: 'HR', value: `${v.heart_rate} bpm` },
                      { label: 'Temp', value: `${v.temperature}°C` },
                      { label: 'SpO₂', value: `${v.spo2}%`, alert: v.spo2 < 94 },
                      { label: 'BGL', value: `${v.blood_glucose} mg/dL`, alert: v.blood_glucose > 180 },
                      { label: 'Weight', value: `${v.weight_kg} kg` },
                    ].map(item => (
                      <div key={item.label} style={{ background: 'var(--sage-50)', padding: '8px 10px', borderRadius: 6 }}>
                        <div style={{ fontSize: '0.68rem', color: 'var(--status-grey)' }}>{item.label}</div>
                        <div style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: '0.9rem', color: item.alert ? 'var(--status-red)' : 'var(--teal-700)' }}>
                          {item.value} {item.alert && '⚠'}
                        </div>
                      </div>
                    ))}
                  </div>
                  {(v.intake_ml || v.output_ml) && (
                    <div style={{ marginTop: 10, padding: '8px 12px', background: 'var(--teal-50)', borderRadius: 6, fontSize: '0.82rem' }}>
                      I/O Balance: <strong>Intake {v.intake_ml}mL</strong> · <strong>Output {v.output_ml}mL</strong> = <strong style={{ color: v.intake_ml > v.output_ml ? 'var(--status-green)' : 'var(--status-red)' }}>
                        {v.intake_ml - v.output_ml > 0 ? '+' : ''}{v.intake_ml - v.output_ml}mL
                      </strong>
                    </div>
                  )}
                  {v.notes && <p style={{ marginTop: 8, fontSize: '0.8rem', color: '#4b5563' }}>{v.notes}</p>}
                </div>
              ))}
            </div>
          )}

          {/* ── Nurse Notes ───────────────────────────────────────────────── */}
          {tab === 'notes' && (
            <div>
              {patientNotes.map(n => (
                <div key={n.id} style={{ padding: 14, borderRadius: 10, border: `1px solid ${n.is_flagged ? 'var(--status-red)' : 'var(--sage-200)'}`, marginBottom: 12, background: n.is_flagged ? '#fff5f5' : 'white' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <span style={{ fontWeight: 600, fontSize: '0.85rem' }}>{n.recorded_by_name}</span>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      {n.is_flagged && <span className="badge badge-red" style={{ fontSize: '0.68rem' }}>⚑ Flagged</span>}
                      <span className="ts">{format(new Date(n.recorded_at), 'dd MMM HH:mm')}</span>
                    </div>
                  </div>
                  <p style={{ margin: 0, fontSize: '0.85rem', lineHeight: 1.6, color: '#374151' }}>{n.note}</p>
                </div>
              ))}
            </div>
          )}

          {/* ── Labs ─────────────────────────────────────────────────────── */}
          {tab === 'labs' && (
            <table className="data-table">
              <thead>
                <tr><th>Test</th><th>Result</th><th>Reference</th><th>Date</th><th>Flag</th></tr>
              </thead>
              <tbody>
                {patientLabs.map(l => (
                  <tr key={l.id}>
                    <td style={{ fontWeight: 600 }}>{l.test_name}</td>
                    <td className="ts" style={{ fontWeight: 700, color: l.is_abnormal ? 'var(--status-red)' : 'var(--teal-700)' }}>{l.result_value} {l.unit}</td>
                    <td className="ts" style={{ color: 'var(--status-grey)' }}>{l.reference_range}</td>
                    <td className="ts">{l.collected_at.toString().substring(0,10)}</td>
                    <td>{l.is_abnormal ? <span className="badge badge-red" style={{fontSize:'0.68rem'}}>Abnormal</span> : <span className="badge badge-green" style={{fontSize:'0.68rem'}}>Normal</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {/* ── Timeline ─────────────────────────────────────────────────── */}
          {tab === 'timeline' && (
            <div className="timeline">
              {patientBookings.map((b) => (
                <div key={b.id} className="timeline-item">
                  <div className="timeline-dot" style={{ background: b.status==='completed'?'var(--sage-100)':b.status==='in_progress'?'var(--status-green-bg)':'var(--amber-100)' }}>
                    <Clock size={13} />
                  </div>
                  <div className="timeline-content">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div style={{ fontWeight: 600, fontSize: '0.875rem' }}>{b.service_type_display}</div>
                      <span className={`badge ${STATUS_BADGE_MAP[b.status] || 'badge-grey'}`} style={{ fontSize: '0.68rem' }}>{b.status_display}</span>
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--status-grey)', marginTop: 2 }}>
                      {b.staff_name || 'Unassigned'} · <span className="ts">{(() => { try { return b.scheduled_time ? format(new Date(b.scheduled_time), 'dd MMM yyyy HH:mm') : '—'; } catch(e) { return '—'; } })()}</span>
                    </div>
                    <div style={{ fontSize: '0.78rem', color: '#374151', marginTop: 4 }}>PKR {b.amount?.toLocaleString()}</div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* ── Accounts ─────────────────────────────────────────────────── */}
          {tab === 'accounts' && (
            <div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 20 }}>
                {[
                  { label: 'Total Billed', value: patientBookings.reduce((s,b)=>s+b.amount,0).toLocaleString(), color: 'var(--teal-700)' },
                  { label: 'Total Paid',   value: patientBookings.reduce((s,b)=>s+b.amount_paid,0).toLocaleString(), color: 'var(--status-green)' },
                  { label: 'Balance Due',  value: patientBookings.reduce((s,b)=>s+b.balance_due,0).toLocaleString(), color: patientBookings.reduce((s,b)=>s+b.balance_due,0)>0?'var(--status-red)':'var(--status-grey)' },
                ].map(c => (
                  <div key={c.label} style={{ background: 'var(--sage-50)', padding: '14px', borderRadius: 10, textAlign: 'center' }}>
                    <div style={{ fontSize: '0.72rem', color: 'var(--status-grey)', textTransform: 'uppercase' }}>{c.label}</div>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: '1.2rem', fontWeight: 700, color: c.color }}>PKR {c.value}</div>
                  </div>
                ))}
              </div>
              <table className="data-table">
                <thead><tr><th>Booking</th><th>Service</th><th>Amount</th><th>Paid</th><th>Status</th></tr></thead>
                <tbody>
                  {patientBookings.map(b => (
                    <tr key={b.id}>
                      <td className="ts">#{b.id}</td>
                      <td>{b.service_type_display}</td>
                      <td className="ts">PKR {b.amount?.toLocaleString()}</td>
                      <td className="ts">PKR {b.amount_paid?.toLocaleString()}</td>
                      <td><span className={`badge ${b.payment_status==='advance'?'badge-green':b.balance_due>0?'badge-red':'badge-grey'}`} style={{fontSize:'0.68rem'}}>{b.payment_status_display}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
