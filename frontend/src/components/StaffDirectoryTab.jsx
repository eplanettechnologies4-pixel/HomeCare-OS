import React, { useState, useMemo } from 'react';
import {
  Plus, Eye, UserCheck, Edit3, FileText, RefreshCw,
  UserMinus, CheckCircle, X, MoreHorizontal, Award
} from 'lucide-react';
import useStore from '../store/useStore';
import { apiFetch } from '../services/api';
import StaffSheet from './StaffSheet';
import StaffProfileView from './StaffProfileView';
import EditStaffModal from './EditStaffModal';
import StaffOnboardingDrawer from './StaffOnboardingDrawer';
import DeactivateStaffModal from './DeactivateStaffModal';
import AddStaffUserModal from './AddStaffUserModal';
import { formatDocsCompleteness } from '../utils/staffDirectoryLifecycleHelpers';
import { getLifecycleStageDisplay } from '../utils/dutyScheduleHelpers';

export default function StaffDirectoryTab({
  staff = [],
  currentRole,
  onAssignPatientForStaff,
  onRefreshStaff,
}) {
  const reactivateStaffMember = useStore((s) => s.reactivateStaffMember);

  const canManage = ['super_admin', 'admin', 'branch_manager'].includes(currentRole);
  const canAdminOnly = ['super_admin', 'admin'].includes(currentRole);

  // Extra filters (Search & Role live inside StaffSheet)
  const [stageFilter, setStageFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState([]);

  // Row "..." menu state
  const [openMenuStaffId, setOpenMenuStaffId] = useState(null);

  // Modals / Profile view
  const [viewingProfile, setViewingProfile] = useState(null); // { id, initialTab }
  const [editingStaff, setEditingStaff] = useState(null);
  const [onboardingStaff, setOnboardingStaff] = useState(null);
  const [deactivatingStaff, setDeactivatingStaff] = useState(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [regenSlip, setRegenSlip] = useState(null);
  const [toast, setToast] = useState('');
  const [errorToast, setErrorToast] = useState('');

  // Legacy placement modal state (single or bulk)
  // { mode: 'single'|'bulk', staffIds: number[], staffLabel: string, stage: 'active'|'probation'|'trainee' }
  const [placementModal, setPlacementModal] = useState(null);
  const [placementStage, setPlacementStage] = useState('active');
  const [placementReason, setPlacementReason] = useState('Existing staff classification');
  const [placementBusy, setPlacementBusy] = useState(false);
  const [placementError, setPlacementError] = useState('');

  const preFilteredStaff = useMemo(
    () =>
      (staff || []).filter((s) => {
        if (stageFilter !== 'all') {
          if (stageFilter === 'null') {
            if (s.lifecycle_stage != null && s.lifecycle_stage !== '') return false;
          } else if (s.lifecycle_stage !== stageFilter) {
            return false;
          }
        }
        if (statusFilter === 'active' && !s.is_active) return false;
        if (statusFilter === 'inactive' && s.is_active) return false;
        return true;
      }),
    [staff, stageFilter, statusFilter]
  );

  const handleRegenerateCode = async (member) => {
    setOpenMenuStaffId(null);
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
    setOpenMenuStaffId(null);
    if (!window.confirm(`Reactivate ${member.full_name}? Their login access will be restored.`)) return;
    const res = await reactivateStaffMember(member.id);
    if (res?.success) {
      setToast(`${member.full_name} has been reactivated.`);
      if (onRefreshStaff) await onRefreshStaff();
    } else {
      setErrorToast(res?.error || 'Could not reactivate staff member.');
    }
  };

  const openSinglePlacement = (member, chosenStage) => {
    if (!chosenStage) return;
    setPlacementStage(chosenStage);
    setPlacementReason('Existing staff classification');
    setPlacementError('');
    setPlacementModal({
      mode: 'single',
      staffIds: [Number(member.id)],
      staffLabel: member.full_name,
    });
  };

  const openBulkPlacement = () => {
    const unstagedIds = selectedIds.filter((sid) => {
      const m = staff.find((s) => Number(s.id) === Number(sid));
      return m && (m.lifecycle_stage === null || m.lifecycle_stage === '' || m.lifecycle_stage === undefined);
    });
    const targetIds = unstagedIds.length > 0 ? unstagedIds : selectedIds;
    setPlacementStage('active');
    setPlacementReason('Existing staff classification');
    setPlacementError('');
    setPlacementModal({
      mode: 'bulk',
      staffIds: targetIds.map(Number),
      staffLabel: `${targetIds.length} selected staff member${targetIds.length === 1 ? '' : 's'}`,
    });
  };

  const handleConfirmPlacement = async (e) => {
    e.preventDefault();
    if (!placementModal) return;
    setPlacementError('');
    const reason = placementReason.trim();
    if (reason.length < 5) {
      setPlacementError('Reason must be at least 5 characters.');
      return;
    }

    setPlacementBusy(true);
    try {
      let res;
      if (placementModal.mode === 'single') {
        res = await apiFetch(`/staff/members/${placementModal.staffIds[0]}/set-initial-stage/`, {
          method: 'POST',
          body: JSON.stringify({ stage: placementStage, reason }),
        });
      } else {
        res = await apiFetch('/staff/members/set-initial-stage-bulk/', {
          method: 'POST',
          body: JSON.stringify({
            staff_ids: placementModal.staffIds,
            stage: placementStage,
            reason,
          }),
        });
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPlacementError(data.detail || data.error || `Stage placement failed (${res.status}).`);
        return;
      }

      setPlacementModal(null);
      setSelectedIds([]);
      setToast(`Updated initial stage for ${placementModal.staffLabel}.`);
      if (onRefreshStaff) await onRefreshStaff();
    } catch (err) {
      setPlacementError(err?.message || 'Network error setting initial stage.');
    } finally {
      setPlacementBusy(false);
    }
  };

  // Full Profile View
  if (viewingProfile) {
    return (
      <StaffProfileView
        staffId={viewingProfile.id}
        initialTab={viewingProfile.initialTab || 'overview'}
        currentRole={currentRole}
        onBack={() => {
          setViewingProfile(null);
          if (onRefreshStaff) onRefreshStaff();
        }}
      />
    );
  }

  const sheetColumns = [
    {
      key: 'role',
      header: 'Role',
      csvValue: (s) => s.role_display || s.role || '',
      render: (s) => <span style={{ color: '#334155' }}>{s.role_display || s.role}</span>,
    },
    {
      key: 'phone',
      header: 'Phone',
      csvValue: (s) => s.phone || '',
      render: (s) => <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}>{s.phone || '—'}</span>,
    },
    {
      key: 'employee_id',
      header: 'Employee ID',
      csvValue: (s) => s.employee_id || '',
      render: (s) => <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}>{s.employee_id || '—'}</span>,
    },
    {
      key: 'login_code',
      header: 'Login Code',
      csvValue: (s) => s.login_code || s.username || '',
      render: (s) => (
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem', color: '#475569' }}>
          {s.login_code || s.username || '—'}
        </span>
      ),
    },
    {
      key: 'stage',
      header: 'Stage',
      csvValue: (s) => getLifecycleStageDisplay(s.lifecycle_stage).label,
      render: (s) => {
        const st = getLifecycleStageDisplay(s.lifecycle_stage);
        const isUnstaged = s.lifecycle_stage === null || s.lifecycle_stage === '' || s.lifecycle_stage === undefined;
        return (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span
              className={`badge ${
                st.tone === 'green' ? 'badge-green' :
                st.tone === 'amber' ? 'badge-amber' :
                st.tone === 'purple' ? 'badge-teal' : 'badge-grey'
              }`}
              style={{ fontSize: '0.67rem', padding: '1px 6px' }}
            >
              {st.label}
            </span>
            {isUnstaged && canAdminOnly && (
              <select
                className="eh-sheet-ctrl"
                value=""
                onChange={(e) => openSinglePlacement(s, e.target.value)}
                style={{ height: 22, padding: '0 4px', fontSize: '0.7rem', color: '#4C1D95', borderColor: '#C4B5FD' }}
                title="One-time legacy staff stage placement"
              >
                <option value="">Set stage…</option>
                <option value="trainee">Trainee</option>
                <option value="probation">Probation</option>
                <option value="active">Senior</option>
              </select>
            )}
          </div>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      csvValue: (s) => (s.is_active ? 'Active' : 'Inactive'),
      render: (s) => (
        <span className={`badge ${s.is_active ? 'badge-green' : 'badge-grey'}`} style={{ fontSize: '0.67rem', padding: '1px 6px' }}>
          {s.is_active ? 'Active' : 'Inactive'}
        </span>
      ),
    },
    {
      key: 'docs',
      header: 'Docs',
      csvValue: (s) => formatDocsCompleteness(s).label,
      render: (s) => <span style={{ fontWeight: 600 }}>{formatDocsCompleteness(s).label}</span>,
    },
    {
      key: 'upcoming',
      header: 'Upcoming',
      csvValue: (s) => String(s.upcoming_duties_count || 0),
      render: (s) => <span style={{ fontWeight: 700 }}>{s.upcoming_duties_count || 0}</span>,
    },
    {
      key: 'actions',
      header: '',
      cellStyle: { width: 44, textAlign: 'right', position: 'relative' },
      render: (s) => {
        const isOpen = openMenuStaffId === s.id;
        return (
          <div style={{ position: 'relative', display: 'inline-block' }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-label={`Actions for ${s.full_name}`}
              onClick={() => setOpenMenuStaffId(isOpen ? null : s.id)}
              style={{ height: 24, width: 28, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <MoreHorizontal size={15} />
            </button>

            {isOpen && (
              <>
                <div
                  onClick={() => setOpenMenuStaffId(null)}
                  style={{ position: 'fixed', inset: 0, zIndex: 30 }}
                />
                <div
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: 26,
                    zIndex: 35,
                    minWidth: 175,
                    background: '#FFFFFF',
                    border: '1px solid #CBD5E1',
                    borderRadius: 8,
                    boxShadow: '0 10px 24px rgba(15, 23, 42, 0.16)',
                    padding: 4,
                    textAlign: 'left',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenuStaffId(null);
                      setViewingProfile({ id: s.id, initialTab: 'overview' });
                    }}
                    style={menuItemStyle}
                  >
                    <Eye size={13} /> Profile
                  </button>

                  {s.is_active && onAssignPatientForStaff && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuStaffId(null);
                        onAssignPatientForStaff(s);
                      }}
                      style={{ ...menuItemStyle, color: '#6D28D9', fontWeight: 700 }}
                    >
                      <UserCheck size={13} /> Assign
                    </button>
                  )}

                  {canManage && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuStaffId(null);
                        setEditingStaff(s);
                      }}
                      style={menuItemStyle}
                    >
                      <Edit3 size={13} /> Edit
                    </button>
                  )}

                  {canManage && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuStaffId(null);
                        setOnboardingStaff(s);
                      }}
                      style={menuItemStyle}
                    >
                      <FileText size={13} /> Onboarding &amp; docs
                    </button>
                  )}

                  {canAdminOnly && (
                    <button
                      type="button"
                      onClick={() => handleRegenerateCode(s)}
                      style={menuItemStyle}
                    >
                      <RefreshCw size={13} /> Regenerate code
                    </button>
                  )}

                  {canAdminOnly && (
                    s.is_active ? (
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuStaffId(null);
                          setDeactivatingStaff(s);
                        }}
                        style={{ ...menuItemStyle, color: '#B91C1C' }}
                      >
                        <UserMinus size={13} /> Deactivate
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleReactivate(s)}
                        style={{ ...menuItemStyle, color: '#15803D' }}
                      >
                        <CheckCircle size={13} /> Reactivate
                      </button>
                    )
                  )}
                </div>
              </>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {toast && (
        <div style={{ background: '#F0FDF4', border: '1px solid #86EFAC', color: '#166534', padding: '8px 14px', borderRadius: 8, fontSize: '0.82rem', fontWeight: 600, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{toast}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setToast('')}><X size={13} /></button>
        </div>
      )}

      {errorToast && (
        <div style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#991B1B', padding: '8px 14px', borderRadius: 8, fontSize: '0.82rem', fontWeight: 600, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{errorToast}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setErrorToast('')}><X size={13} /></button>
        </div>
      )}

      <StaffSheet
        staff={preFilteredStaff}
        clinicalOnly={false}
        selectedIds={selectedIds}
        onChangeSelectedIds={setSelectedIds}
        columns={sheetColumns}
        csvFilename="staff-directory-sheet.csv"
        onNameClick={(s) => setViewingProfile({ id: s.id, initialTab: 'overview' })}
        extraFilters={
          <>
            <select
              className="form-select"
              style={{ height: 32, fontSize: '0.8rem', width: 145, paddingTop: 3, paddingBottom: 3 }}
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
            >
              <option value="all">All Stages</option>
              <option value="trainee">Trainee</option>
              <option value="probation">Probation</option>
              <option value="active">Senior</option>
              <option value="null">Not reviewed</option>
            </select>
            <select
              className="form-select"
              style={{ height: 32, fontSize: '0.8rem', width: 130, paddingTop: 3, paddingBottom: 3 }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">All Status</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
            {!canManage && (
              <span className="badge badge-grey" style={{ fontSize: '0.68rem' }}>Read-Only</span>
            )}
          </>
        }
        toolbarRight={
          <>
            {canAdminOnly && selectedIds.length > 0 && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={openBulkPlacement}
                style={{ height: 30, fontSize: '0.76rem', gap: 5, color: '#4C1D95', borderColor: '#C4B5FD', background: '#FAF5FF' }}
              >
                <Award size={13} /> Set stage for selected ({selectedIds.length})
              </button>
            )}
            {canAdminOnly && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setShowAddModal(true)}
                style={{ height: 30, fontSize: '0.76rem', gap: 5 }}
              >
                <Plus size={13} /> Add Staff (Create ID)
              </button>
            )}
          </>
        }
      />

      {/* Legacy Initial Stage Placement Modal (Single or Bulk) */}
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
                  One-time classification for existing staff whose stage is currently <strong>Not reviewed</strong>. Normal lifecycle gates will apply to any future stage changes.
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

      {/* Reused Modals & Drawers */}
      {showAddModal && (
        <AddStaffUserModal
          onClose={() => setShowAddModal(false)}
          onSuccess={async (created) => {
            setShowAddModal(false);
            if (onRefreshStaff) await onRefreshStaff();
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
            if (onRefreshStaff) await onRefreshStaff();
          }}
        />
      )}

      {onboardingStaff && (
        <StaffOnboardingDrawer
          staff={onboardingStaff}
          currentRole={currentRole}
          onClose={() => setOnboardingStaff(null)}
          onUpdated={async () => {
            if (onRefreshStaff) await onRefreshStaff();
          }}
        />
      )}

      {deactivatingStaff && (
        <DeactivateStaffModal
          staff={deactivatingStaff}
          onClose={() => setDeactivatingStaff(null)}
          onDeactivated={async () => {
            setDeactivatingStaff(null);
            setToast(`${deactivatingStaff.full_name} has been deactivated.`);
            if (onRefreshStaff) await onRefreshStaff();
          }}
        />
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

const menuItemStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  width: '100%',
  padding: '6px 10px',
  border: 'none',
  borderRadius: 5,
  background: 'transparent',
  cursor: 'pointer',
  fontSize: '0.78rem',
  color: '#1E293B',
  textAlign: 'left',
};
