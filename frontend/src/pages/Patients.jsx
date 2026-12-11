import React, { useState, useEffect, useMemo } from 'react';
import { Search, X, TrendingUp, Pill, Activity, FileText, FlaskConical, DollarSign, Clock, Plus, Eye, Edit3, Shield, RefreshCw, UserCheck, Calendar, UserPlus, Download } from 'lucide-react';
import useStore from '../store/useStore';
import AddPatientModal from '../components/AddPatientModal';
import EditPatientModal from '../components/EditPatientModal';
import ScheduleDutyModal from '../components/ScheduleDutyModal';
import ShortTermServiceDetailModal from '../components/ShortTermServiceDetailModal';
import PatientSourceBadge from '../components/PatientSourceBadge';
import PermanentPatientModal from '../components/PermanentPatientModal';
import UniversalPrintButton from '../components/UniversalPrintButton';
import PatientFile from './PatientFile';
import { format } from 'date-fns';
import { getAllergyInfo } from '../utils/allergyHelpers';
import {
  filterPatientsByCareTab,
  filterShortTermServiceRows,
  getCareTabCounts,
} from '../utils/adminOverviewHelpers';
import {
  computePatientProfileCompleteness,
  buildUtf8BomCsv,
} from '../utils/staffSheetHelpers';
import { isAdminMergedPatientFileRole } from '../utils/navigationRoleHelpers';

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
  const longTermFilePatientId    = useStore((s) => s.longTermFilePatientId);
  const setLongTermFilePatientId = useStore((s) => s.setLongTermFilePatientId);
  const shortTermPeriod    = useStore((s) => s.shortTermPeriod);
  const setShortTermPeriod = useStore((s) => s.setShortTermPeriod);
  const convertPatientToLongTerm = useStore((s) => s.convertPatientToLongTerm);
  const resetPatientPortalPassword = useStore((s) => s.resetPatientPortalPassword);
  const createPatientPortalUser    = useStore((s) => s.createPatientPortalUser);

  const isMergedAdminRole = isAdminMergedPatientFileRole(currentRole);

  const [selected, setSelected]             = useState(null);
  const [editingPatient, setEditingPatient] = useState(null);
  const [dutyPatient, setDutyPatient]       = useState(null);
  const [search, setSearch]                 = useState('');
  const [statusFilter, setStatusFilter]     = useState('all');
  const [ltStatusFilter, setLtStatusFilter] = useState('all'); // 'all' | 'active' | 'inactive'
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
  const canManagePortal  = ['super_admin', 'admin', 'branch_manager'].includes(currentRole);

  const handleCreatePortalLogin = async (p, e) => {
    e.stopPropagation();
    const nameParts = (p.full_name || 'patient').split(' ');
    const autoUsername = nameParts.slice(0, 2).join('.').toLowerCase().replace(/[^a-z0-9.]/g, '') || 'patient';
    setPortalCreating(p.id);
    const res = await createPatientPortalUser(p.id, autoUsername);
    setPortalCreating(null);
    if (res.success) {
      setPortalResetResult({
        patientName: p.full_name,
        username: res.data?.username || autoUsername,
        password: res.data?.password,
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
    if (p?.care_type === 'LONG_TERM' && isMergedAdminRole) {
      setPatientsTab('LONG_TERM');
      setLongTermFilePatientId(p.id);
      return;
    }
    setActivePage(p?.care_type === 'LONG_TERM' ? 'patient-file' : 'patient-360');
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
    () =>
      filterPatientsByCareTab(patients, 'LONG_TERM', search).filter((p) => {
        if (ltStatusFilter === 'active') return p.is_active !== false;
        if (ltStatusFilter === 'inactive') return p.is_active === false;
        return true;
      }),
    [patients, search, ltStatusFilter]
  );

  const filteredShortTerm = useMemo(
    () => filterShortTermServiceRows(bookings, {
      period: shortTermPeriod || 'all',
      status: statusFilter,
      search,
    }),
    [bookings, shortTermPeriod, statusFilter, search]
  );

  if (isMergedAdminRole && !isShortTermTab && longTermFilePatientId) {
    return (
      <PatientFile
        embeddedPatientId={longTermFilePatientId}
        onBackToDirectory={() => {
          setLongTermFilePatientId(null);
          setSelectedPatient(null);
          fetchPatients();
        }}
      />
    );
  }

  const periodOptions = [
    { key: 'today', label: 'Today' },
    { key: '7d', label: '7 Days' },
    { key: '30d', label: '30 Days' },
    { key: 'all', label: 'All Time' },
  ];

  const handleDownloadCsv = () => {
    if (!isShortTermTab) {
      const headers = [
        'Patient Name', 'MR #', 'Phone', 'Address', 'Area / City', 'Services',
        'Care Manager', 'Transport', 'Admitted', 'Shift', 'Status', 'Completeness',
      ];
      const rows = filteredLongTerm.map((p) => {
        const pBookings = bookings.filter((b) => (b.patient_id || b.patient?.id) === p.id || b.patient_name === p.full_name);
        const derivedService = p.services_needed
          || pBookings.map((b) => b.requested_item || b.service_type_display).filter(Boolean).slice(0, 2).join(', ')
          || '';
        const transportText =
          p.default_transport_mode === 'company_daily'
            ? `By company (${p.default_driver_name || 'Driver'})`
            : p.default_transport_mode === 'by_patient'
            ? 'By patient'
            : 'None';
        return [
          p.full_name || '',
          p.mr_number || '',
          p.phone || '',
          p.address || '',
          p.area_city || '',
          derivedService,
          p.care_manager_name || 'Unassigned',
          transportText,
          p.admission_date || '',
          p.required_shift_display || p.required_shift || '',
          p.is_active ? 'Active' : 'Inactive',
          `${computePatientProfileCompleteness(p)}%`,
        ];
      });
      const csv = buildUtf8BomCsv(headers, rows);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'long-term-patients-sheet.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      return;
    }

    const headers = [
      'Booking #', 'Patient Name', 'MR #', 'Phone', 'Service Category',
      'Service Item', 'Scheduled (PKT)', 'Assigned Staff', 'Notes', 'Status',
    ];
    const rows = filteredShortTerm.map((b) => [
      `#${b.id}`,
      b.patient_name || '',
      b.patient_mr || '',
      b.patient_phone || '',
      b.service_type_display || b.service_type || '',
      b.requested_item || '',
      b.scheduled_time || '',
      b.staff_name || b.assigned_staff_name || 'Unassigned',
      String(b.service_notes_count || 0),
      b.status_display || b.status || '',
    ]);
    const csv = buildUtf8BomCsv(headers, rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'short-term-services-sheet.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <style>{`
        .pt-sheet-wrap {
          overflow: auto;
          max-height: 70vh;
          position: relative;
        }
        .pt-sheet-table {
          width: 100%;
          border-collapse: separate;
          border-spacing: 0;
          font-size: 0.78rem;
        }
        .pt-sheet-table thead th {
          position: sticky;
          top: 0;
          z-index: 6;
          background: #F1F5F9;
          color: #334155;
          font-size: 0.7rem;
          font-weight: 800;
          text-transform: uppercase;
          letter-spacing: 0.03em;
          padding: 7px 10px;
          border-bottom: 1.5px solid #CBD5E1;
          border-right: 1px solid #E2E8F0;
          white-space: nowrap;
          text-align: left;
        }
        .pt-sheet-table thead th.pt-frozen-col {
          left: 0;
          z-index: 8;
          border-right: 1.5px solid #CBD5E1;
        }
        .pt-sheet-row {
          height: 36px;
        }
        .pt-sheet-row td {
          padding: 3px 10px;
          height: 36px;
          border-bottom: 1px solid #E2E8F0;
          border-right: 1px solid #F1F5F9;
          white-space: nowrap;
          vertical-align: middle;
          background: inherit;
        }
        .pt-sheet-row.pt-zebra-even {
          background: #FFFFFF;
        }
        .pt-sheet-row.pt-zebra-odd {
          background: #F8FAFC;
        }
        .pt-sheet-row:hover {
          background: #F5F3FF !important;
        }
        .pt-sheet-row td.pt-frozen-col {
          position: sticky;
          left: 0;
          z-index: 4;
          background: inherit;
          border-right: 1.5px solid #CBD5E1;
          min-width: 195px;
          max-width: 245px;
        }
        .pt-sheet-table thead th.pt-frozen-right {
          position: sticky;
          right: 0;
          z-index: 8;
          border-left: 1.5px solid #CBD5E1;
        }
        .pt-sheet-row td.pt-frozen-right {
          position: sticky;
          right: 0;
          z-index: 4;
          background: inherit;
          border-left: 1.5px solid #CBD5E1;
        }
        .pt-sheet-icon-btn {
          width: 26px;
          height: 26px;
          padding: 0;
          border-radius: 6px;
          border: 1px solid #CBD5E1;
          background: #FFFFFF;
          color: #334155;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          flex-shrink: 0;
        }
        .pt-sheet-icon-btn:hover:not(:disabled) {
          background: #F1F5F9;
          border-color: #94A3B8;
        }
        .pt-sheet-icon-btn--primary {
          background: #6D28D9;
          border-color: #6D28D9;
          color: #FFFFFF;
          width: auto;
          padding: 0 8px;
          gap: 4px;
          font-size: 0.72rem;
          font-weight: 700;
        }
        .pt-sheet-icon-btn--primary:hover:not(:disabled) {
          background: #5B21B6;
          border-color: #5B21B6;
        }
        .pt-sheet-icon-btn:disabled {
          opacity: 0.45;
          cursor: not-allowed;
        }
      `}</style>

      {/* Compact Sheet Header + Tabs + Action */}
      <div className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <h1 className="page-title" style={{ margin: 0 }}>Patients</h1>
          <div style={{
            display: 'inline-flex',
            background: '#F1F5F9',
            padding: 3,
            borderRadius: 10,
            border: '1px solid #E2E8F0',
            gap: 4,
          }}>
            {[
              { key: 'LONG_TERM', label: isMergedAdminRole ? 'Long Term (patient files)' : 'Long Term', count: careCounts.longTerm },
              { key: 'SHORT_TERM', label: 'Short Term', count: careCounts.shortTerm },
            ].map((t) => {
              const active = (patientsTab || 'LONG_TERM') === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    setPatientsTab(t.key);
                    if (t.key === 'SHORT_TERM') setLongTermFilePatientId(null);
                  }}
                  style={{
                    padding: '5px 12px',
                    borderRadius: 7,
                    border: 'none',
                    background: active ? '#6D28D9' : 'transparent',
                    color: active ? '#FFFFFF' : '#475569',
                    fontWeight: active ? 700 : 600,
                    fontSize: '0.8rem',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    boxShadow: active ? '0 2px 6px rgba(109, 40, 217, 0.25)' : 'none',
                  }}
                >
                  <span>{t.label}</span>
                  <span style={{
                    padding: '1px 6px',
                    borderRadius: 999,
                    fontSize: '0.7rem',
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
        </div>

        {canAddPatient && (
          <button className="btn btn-primary btn-sm" onClick={() => setShowAddModal(true)} style={{ height: 32, fontSize: '0.78rem', gap: 5, fontWeight: 700 }}>
            <Plus size={14} /> {isShortTermTab ? 'Add Short-Term Service' : 'Add Long-Term Patient'}
          </button>
        )}
      </div>

      {/* Unified Excel-Sheet Card (Toolbar + Grid + Footer) */}
      <div className="card" style={{ padding: 0, overflow: 'hidden', border: '1px solid #CBD5E1' }}>
        <div
          style={{
            padding: '8px 12px',
            background: '#FFFFFF',
            borderBottom: '1px solid #E2E8F0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', flex: '1 1 420px' }}>
            <div className="search-input-wrap" style={{ width: 250, minWidth: 180 }}>
              <Search size={13} />
              <input
                className="form-input search-input"
                style={{ height: 30, fontSize: '0.79rem' }}
                placeholder={isShortTermTab ? 'Search patient, MR#, service, phone…' : 'Search name, MR#, phone, diagnosis…'}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            {!isShortTermTab ? (
              <select
                className="form-select"
                value={ltStatusFilter}
                onChange={(e) => setLtStatusFilter(e.target.value)}
                style={{ height: 30, fontSize: '0.78rem', width: 120, paddingTop: 2, paddingBottom: 2 }}
                aria-label="Filter long-term patients by status"
              >
                <option value="all">All Status</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            ) : (
              <>
                <div style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
                  {periodOptions.map((opt) => {
                    const active = (shortTermPeriod || 'all') === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setShortTermPeriod(opt.key)}
                        style={{
                          height: 28,
                          padding: '0 9px',
                          borderRadius: 6,
                          border: active ? '1.5px solid #6D28D9' : '1px solid #CBD5E1',
                          background: active ? '#6D28D9' : '#FFFFFF',
                          color: active ? '#FFFFFF' : '#475569',
                          fontSize: '0.74rem',
                          fontWeight: 700,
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
                  style={{ height: 30, fontSize: '0.78rem', width: 135, paddingTop: 2, paddingBottom: 2 }}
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

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={handleDownloadCsv}
            style={{ height: 30, fontSize: '0.75rem', gap: 5, whiteSpace: 'nowrap' }}
            title="Export filtered rows as UTF-8 CSV for Excel"
          >
            <Download size={13} /> Download CSV
          </button>
        </div>

      {!isShortTermTab ? (
        <div className="pt-sheet-wrap">
          <table className="pt-sheet-table">
            <thead>
              <tr>
                <th className="pt-frozen-col">Patient</th>
                <th>MR #</th>
                <th>Phone</th>
                <th>Address &amp; Area</th>
                <th>Services</th>
                <th>Care Manager</th>
                <th>Transport</th>
                <th>Admitted</th>
                <th>Shift</th>
                <th>Status</th>
                <th>Comp.</th>
                <th className="pt-frozen-right" style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredLongTerm.length === 0 ? (
                <tr>
                  <td colSpan="12" style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--status-grey)' }}>
                    <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--teal-800)', marginBottom: 4 }}>
                      No Long-Term Patients Found
                    </div>
                    <p style={{ fontSize: '0.82rem', margin: 0 }}>
                      {search
                        ? 'No admitted long-term patients match your search criteria.'
                        : 'No long-term admitted patients registered yet. Click "Add Long-Term Patient" above.'}
                    </p>
                  </td>
                </tr>
              ) : (
                filteredLongTerm.map((p, idx) => {
                  const pBookings = bookings.filter((b) => (b.patient_id || b.patient?.id) === p.id || b.patient_name === p.full_name);
                  const derivedService = p.services_needed
                    || pBookings.map((b) => b.requested_item || b.service_type_display).filter(Boolean).slice(0, 2).join(', ')
                    || '—';
                  const transportText =
                    p.default_transport_mode === 'company_daily'
                      ? `By company (${p.default_driver_name || 'Driver'})`
                      : p.default_transport_mode === 'by_patient'
                      ? 'By patient'
                      : 'None';
                  const pct = computePatientProfileCompleteness(p);
                  const initials = (p.full_name || 'P').split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase();
                  return (
                    <tr
                      key={p.id}
                      className={`pt-sheet-row ${idx % 2 === 0 ? 'pt-zebra-even' : 'pt-zebra-odd'}`}
                    >
                      <td className="pt-frozen-col">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 7, overflow: 'hidden' }}>
                          <span
                            style={{
                              width: 22, height: 22, borderRadius: '50%',
                              background: '#EDE9FE', color: '#5B21B6',
                              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                              fontSize: '0.64rem', fontWeight: 800, flexShrink: 0,
                            }}
                          >
                            {initials}
                          </span>
                          <button
                            type="button"
                            onClick={() => handlePatientClick(p)}
                            style={{
                              background: 'none', border: 'none', padding: 0,
                              fontWeight: 700, color: '#1E1B4B', cursor: 'pointer',
                              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                              fontSize: '0.79rem',
                            }}
                            title={`${p.full_name} · ${p.age != null ? `${p.age}y` : 'Age —'} ${p.gender_display || ''}`}
                          >
                            {p.full_name}
                          </button>
                          {p.source && p.source !== 'admin_dashboard' && <PatientSourceBadge source={p.source} />}
                        </div>
                      </td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.74rem', color: '#334155' }}>{p.mr_number}</td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.74rem' }}>{p.phone || '—'}</td>
                      <td style={{ maxWidth: 185 }}>
                        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis' }} title={`${p.address || ''}${p.area_city ? ` (${p.area_city})` : ''}`}>
                          {p.address || '—'}{p.area_city ? ` · ${p.area_city}` : ''}
                        </div>
                      </td>
                      <td style={{ maxWidth: 165 }}>
                        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis' }} title={derivedService}>
                          {derivedService}
                        </div>
                      </td>
                      <td style={{ color: '#334155' }}>{p.care_manager_name || 'Unassigned'}</td>
                      <td>{transportText}</td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.74rem' }}>{p.admission_date || '—'}</td>
                      <td>{p.required_shift_display || p.required_shift || '—'}</td>
                      <td>
                        <span className={`badge ${p.is_active ? 'badge-green' : 'badge-grey'}`} style={{ fontSize: '0.66rem', padding: '1px 6px' }}>
                          {p.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${pct >= 70 ? 'badge-green' : pct >= 40 ? 'badge-amber' : 'badge-grey'}`} style={{ fontSize: '0.66rem', padding: '1px 6px' }}>
                          {pct}%
                        </span>
                      </td>
                      <td className="pt-frozen-right" style={{ textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <button
                            type="button"
                            className="pt-sheet-icon-btn pt-sheet-icon-btn--primary"
                            title="Open Patient File"
                            onClick={() => handlePatientClick(p)}
                          >
                            <Eye size={13} /> <span>File</span>
                          </button>
                          {canEditPatient && (
                            <button
                              type="button"
                              className="pt-sheet-icon-btn"
                              title="Edit Patient Record"
                              onClick={() => setEditingPatient(p)}
                              style={{ color: '#B45309' }}
                            >
                              <Edit3 size={13} />
                            </button>
                          )}
                          {canEditPatient && (
                            <button
                              type="button"
                              className="pt-sheet-icon-btn"
                              title="Assign Duty"
                              onClick={() => navigateWithTarget({ page: 'staff-duties', dutyPatientId: p.id })}
                              style={{ color: '#0F766E' }}
                            >
                              <Calendar size={13} />
                            </button>
                          )}
                          {canManagePortal && !p.has_portal_account && (
                            <button
                              type="button"
                              className="pt-sheet-icon-btn"
                              title="Create Family Portal Account"
                              onClick={(e) => handleCreatePortalLogin(p, e)}
                              disabled={portalCreating === p.id}
                              style={{ color: '#0D9488' }}
                            >
                              <UserCheck size={13} />
                            </button>
                          )}
                          {canManagePortal && p.has_portal_account && (
                            <button
                              type="button"
                              className="pt-sheet-icon-btn"
                              title="Reset Family Portal Password"
                              onClick={(e) => handleResetPortalPassword(p, e)}
                              disabled={portalResetting === p.id}
                              style={{ color: '#6D28D9' }}
                            >
                              <RefreshCw size={13} />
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
      ) : (
        <div className="pt-sheet-wrap">
          <table className="pt-sheet-table">
            <thead>
              <tr>
                <th className="pt-frozen-col">Patient (Booking #)</th>
                <th>MR #</th>
                <th>Phone</th>
                <th>Service</th>
                <th>Requested Item</th>
                <th>Scheduled (PKT)</th>
                <th>Assigned Staff</th>
                <th>Notes</th>
                <th>Status</th>
                <th className="pt-frozen-right" style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredShortTerm.length === 0 ? (
                <tr>
                  <td colSpan="10" style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--status-grey)' }}>
                    <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--teal-800)', marginBottom: 4 }}>
                      No Short-Term Services Found
                    </div>
                    <p style={{ fontSize: '0.82rem', margin: 0 }}>
                      {search || statusFilter !== 'all' || (shortTermPeriod && shortTermPeriod !== 'all')
                        ? 'No short-term service bookings match the active filters.'
                        : 'No short-term services recorded yet. Click "Add Short-Term Service" above to book one.'}
                    </p>
                  </td>
                </tr>
              ) : (
                filteredShortTerm.map((b, idx) => {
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
                      className={`pt-sheet-row ${idx % 2 === 0 ? 'pt-zebra-even' : 'pt-zebra-odd'}`}
                      onClick={() => setSelectedServiceBooking(b)}
                      style={{ cursor: 'pointer' }}
                    >
                      <td className="pt-frozen-col">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, overflow: 'hidden' }}>
                          <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.71rem', color: '#6D28D9', fontWeight: 700, flexShrink: 0 }}>
                            #{b.id}
                          </span>
                          <span style={{ fontWeight: 700, color: '#1E1B4B', overflow: 'hidden', textOverflow: 'ellipsis' }} title={b.patient_name || 'Patient'}>
                            {b.patient_name || 'Patient'}
                          </span>
                          {b.patient_has_clinical_records && (
                            <span className="badge badge-amber" style={{ fontSize: '0.62rem', padding: '0 4px', flexShrink: 0 }} title="Has earlier clinical records">
                              Prior Rx
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.74rem', color: '#475569' }}>{b.patient_mr || 'MR-N/A'}</td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.74rem' }}>{b.patient_phone || '—'}</td>
                      <td style={{ fontWeight: 600, color: '#334155' }}>{b.service_type_display || b.service_type}</td>
                      <td style={{ maxWidth: 165 }}>
                        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis' }} title={b.requested_item || '—'}>
                          {b.requested_item || '—'}
                        </div>
                      </td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.74rem' }}>{schedLabel}</td>
                      <td>{b.staff_name || b.assigned_staff_name || 'Unassigned'}</td>
                      <td>
                        <span className="badge badge-teal" style={{ fontSize: '0.66rem', padding: '1px 6px' }}>
                          {b.service_notes_count || 0} note{(b.service_notes_count || 0) === 1 ? '' : 's'}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${STATUS_BADGE_MAP[b.status] || 'badge-grey'}`} style={{ fontSize: '0.66rem', padding: '1px 6px' }}>
                          {b.status_display || b.status}
                        </span>
                      </td>
                      <td className="pt-frozen-right" style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <button
                            type="button"
                            className="pt-sheet-icon-btn"
                            title="Details & Assign Staff"
                            onClick={() => setSelectedServiceBooking(b)}
                            style={{ width: 'auto', padding: '0 8px', gap: 4, fontSize: '0.72rem', fontWeight: 700, color: '#4338CA' }}
                          >
                            <Eye size={13} /> <span>Details</span>
                          </button>
                          {canConvertLongTerm && !alreadyLongTerm && patientId && (
                            <button
                              type="button"
                              className="pt-sheet-icon-btn pt-sheet-icon-btn--primary"
                              title="Admit as Long-Term Patient"
                              onClick={() => setAdmitTarget({ patientId, patientName: b.patient_name || 'this patient' })}
                            >
                              <UserPlus size={13} /> <span>Admit LT</span>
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
      )}

        {/* Sheet Footer */}
        <div
          style={{
            padding: '7px 14px',
            background: '#F8FAFC',
            borderTop: '1px solid #E2E8F0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: '0.74rem',
            color: '#475569',
            fontWeight: 600,
          }}
        >
          <span>
            {isShortTermTab
              ? <>Showing <strong>{filteredShortTerm.length}</strong> of <strong>{careCounts.shortTerm}</strong> short-term services</>
              : <>Showing <strong>{filteredLongTerm.length}</strong> of <strong>{careCounts.longTerm}</strong> long-term patients</>}
          </span>
          <span>
            {isShortTermTab
              ? 'Click any row or Details to assign clinical staff or log service notes'
              : 'Click patient name or File to open Long-Term Medical File'}
          </span>
        </div>
      </div>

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
                  <div className="info-row"><span className="info-label">Date of Birth</span><span className="info-value ts">{patient.date_of_birth || '—'}</span></div>
                  <div className="info-row"><span className="info-label">Blood Type</span><span className="info-value">{patient.blood_type || '—'}</span></div>
                  <div className="info-row"><span className="info-label">Phone</span><span className="info-value">{patient.phone}</span></div>
                  <div className="info-row"><span className="info-label">Address</span><span className="info-value" style={{ fontSize: '0.8rem' }}>{patient.address}</span></div>
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.875rem', color: 'var(--teal-700)', marginBottom: 8 }}>Clinical</div>
                  <div className="info-row"><span className="info-label">Diagnosis</span><span className="info-value" style={{ fontSize: '0.82rem' }}>{patient.primary_diagnosis || '—'}</span></div>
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
