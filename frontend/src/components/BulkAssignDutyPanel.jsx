import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  CheckCircle2, AlertCircle, AlertTriangle,
  KeyRound, Copy, ShieldAlert, X, Check, CopyCheck, Search,
  Eye, Edit3, FileText, MoreHorizontal, RefreshCw, UserMinus, UserCheck,
  Award, Columns3
} from 'lucide-react';
import { apiFetch } from '../services/api';
import StaffSheet from './StaffSheet';
import {
  WEEKDAY_KEYS,
  PERIOD_OPTIONS,
  computePeriodEndDate,
  getLifecycleStageDisplay,
} from '../utils/dutyScheduleHelpers';
import {
  START_PRESET_OPTIONS,
  resolveStartPresetDate,
  groupRowsForBulkAssign,
  filterAndSortLongTermPatients,
  getStaffSheetActionVisibility,
  normalizeSheetRoleKey,
} from '../utils/staffSheetHelpers';
import { formatDocsCompleteness } from '../utils/staffDirectoryLifecycleHelpers';
import { buildDutyPinShareMessage } from '../utils/pinHelpers';

const COMPACT_DAYS = [
  { key: 'mon', short: 'M', label: 'Mon' },
  { key: 'tue', short: 'T', label: 'Tue' },
  { key: 'wed', short: 'W', label: 'Wed' },
  { key: 'thu', short: 'T', label: 'Thu' },
  { key: 'fri', short: 'F', label: 'Fri' },
  { key: 'sat', short: 'S', label: 'Sat' },
  { key: 'sun', short: 'S', label: 'Sun' },
];

const CLINICAL_KEYS = new Set(['doctor', 'nurse', 'physio', 'speech', 'psychologist', 'dietician']);

/**
 * Compact inline patient search cell inside every staff row (LONG_TERM patients only, recent first).
 */
function RowPatientSearchCell({ patients = [], recentPatientIds = [], selectedPatientId, disabled = false, onSelectPatient }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const selectedObj = useMemo(
    () => (patients || []).find((p) => Number(p.id) === Number(selectedPatientId)) || null,
    [patients, selectedPatientId]
  );

  const matches = useMemo(
    () => filterAndSortLongTermPatients(patients, query, recentPatientIds).slice(0, 10),
    [patients, query, recentPatientIds]
  );

  if (disabled) {
    return <span style={{ color: '#94A3B8', fontSize: '0.73rem' }}>—</span>;
  }

  return (
    <div style={{ position: 'relative', minWidth: 150 }}>
      {!open ? (
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3, width: '100%' }}>
          <button
            type="button"
            className="eh-sheet-ctrl"
            onClick={() => {
              setQuery('');
              setOpen(true);
            }}
            style={{
              width: '100%',
              textAlign: 'left',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 4,
              cursor: 'pointer',
              borderColor: selectedObj ? '#A78BFA' : '#CBD5E1',
              background: selectedObj ? '#FAF5FF' : '#FFFFFF',
              color: selectedObj ? '#4C1D95' : '#64748B',
              fontWeight: selectedObj ? 700 : 500,
              maxWidth: 155,
            }}
            title={selectedObj ? `${selectedObj.full_name} (${selectedObj.mr_number})` : 'Search Long-Term patient'}
          >
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Search size={11} style={{ flexShrink: 0 }} />
              {selectedObj ? selectedObj.full_name : 'Select patient…'}
            </span>
          </button>
          {selectedObj && (
            <button
              type="button"
              onClick={() => onSelectPatient('')}
              title="Clear row patient"
              style={{ background: 'none', border: 'none', padding: 2, cursor: 'pointer', color: '#94A3B8', lineHeight: 1 }}
            >
              <X size={11} />
            </button>
          )}
        </div>
      ) : (
        <div style={{ position: 'relative' }}>
          <input
            type="text"
            autoFocus
            className="eh-sheet-ctrl"
            style={{ width: 155 }}
            placeholder="Name, MR#, phone…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onBlur={() => setTimeout(() => setOpen(false), 160)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setOpen(false);
              if (e.key === 'Enter' && matches[0]) {
                e.preventDefault();
                onSelectPatient(matches[0].id);
                setOpen(false);
              }
            }}
          />
          <div
            style={{
              position: 'absolute',
              top: 28,
              left: 0,
              zIndex: 40,
              width: 245,
              maxHeight: 190,
              overflowY: 'auto',
              background: '#FFFFFF',
              border: '1px solid #CBD5E1',
              borderRadius: 8,
              boxShadow: '0 10px 24px rgba(15, 23, 42, 0.16)',
              padding: 4,
            }}
          >
            {matches.length === 0 ? (
              <div style={{ padding: '6px 8px', fontSize: '0.73rem', color: '#64748B' }}>
                No Long-Term patients match.
              </div>
            ) : (
              matches.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onSelectPatient(p.id);
                    setOpen(false);
                  }}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    width: '100%',
                    padding: '5px 8px',
                    border: 'none',
                    borderRadius: 5,
                    background: Number(p.id) === Number(selectedPatientId) ? '#EDE9FE' : 'transparent',
                    cursor: 'pointer',
                    textAlign: 'left',
                    fontSize: '0.73rem',
                    gap: 6,
                  }}
                >
                  <span style={{ fontWeight: 700, color: '#1E1B4B', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {p.full_name}
                  </span>
                  <span style={{ fontSize: '0.67rem', color: '#64748B', fontFamily: 'var(--font-mono)', flexShrink: 0 }}>
                    {p.mr_number}
                  </span>
                </button>
              ))
            )}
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
  fontSize: '0.77rem',
  color: '#1E293B',
  textAlign: 'left',
};

const iconActionBtnStyle = {
  width: 24,
  height: 24,
  padding: 0,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: 5,
};

export default function BulkAssignDutyPanel({
  patient, // optional top-level selected LONG_TERM patient
  patients = [],
  recentPatientIds = [],
  onTrackRecentPatient,
  assignmentOverrides = null, // { supervisorId, buddyId, transportMode, driverId, driverPickupTime, transportNotes, notes, isPublished }
  staff = [],
  currentRole,
  onAssigned,
  onRefreshStaff,
  onViewProfile,
  onEditStaff,
  onOpenOnboarding,
  onDeactivateStaff,
  onReactivateStaff,
  onRegenCode,
  onOpenPlacement,
  preselectedStaffIds = [],
}) {
  const todayStr = new Date().toISOString().split('T')[0];

  // Duty config from single source of truth (/api/staff/roster/duty-config/)
  const [dutyConfig, setDutyConfig] = useState(null);
  const [configError, setConfigError] = useState('');

  // Per-row duty settings map
  const [rowConfigs, setRowConfigs] = useState({});
  const [lastEditedStaffId, setLastEditedStaffId] = useState(null);

  // Selected rows in sheet
  const [selectedStaffIds, setSelectedStaffIds] = useState(() =>
    (preselectedStaffIds || []).map(Number).filter((n) => !Number.isNaN(n))
  );

  // Filters & More columns visibility
  const [stageFilter, setStageFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [showMoreColsMenu, setShowMoreColsMenu] = useState(false);
  const [extraCols, setExtraCols] = useState({
    docs: true, // visible by default
    employee_id: false,
    login_code: false,
    upcoming: false,
    status: false,
  });

  // Row "..." menu state
  const [openMenuStaffId, setOpenMenuStaffId] = useState(null);

  // Availability cache keyed by `${shiftKind}|${startDate}|${endDate}|${daysKey}`
  const [availabilityCache, setAvailabilityCache] = useState({});

  // Submission & combined results
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [combinedReport, setCombinedReport] = useState(null);
  const [revealedPins, setRevealedPins] = useState({});
  const [copiedPinId, setCopiedPinId] = useState(null);

  // Load duty config once
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch('/staff/roster/duty-config/');
        if (!res.ok) throw new Error(`Failed to load duty config (${res.status})`);
        const data = await res.json();
        if (active) setDutyConfig(data);
      } catch (err) {
        if (active) setConfigError(err?.message || 'Could not load shift configuration.');
      }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    setCombinedReport(null);
    setSubmitError('');
  }, [patient?.id]);

  useEffect(() => {
    if (Array.isArray(preselectedStaffIds) && preselectedStaffIds.length > 0) {
      setSelectedStaffIds((prev) => Array.from(new Set([...prev, ...preselectedStaffIds.map(Number)])));
    }
  }, [preselectedStaffIds]);

  const maxStaffPerCall = dutyConfig?.max_staff_per_request || 20;
  const shiftsMap = dutyConfig?.shifts || {};

  const getDefaultRowConfig = useCallback(
    () => ({
      patientId: patient?.id ? Number(patient.id) : '',
      shiftKind: patient?.required_shift || 'morning',
      period: '1_week',
      repeatDays: [...WEEKDAY_KEYS],
      startPreset: 'today',
      customStartDate: todayStr,
      customEndDate: computePeriodEndDate(todayStr, '1_week'),
    }),
    [patient?.id, patient?.required_shift, todayStr]
  );

  const getRowConfig = useCallback(
    (staffId) => {
      const existing = rowConfigs[staffId];
      const base = getDefaultRowConfig();
      if (!existing) return base;
      return {
        ...base,
        ...existing,
        patientId: existing.patientId !== undefined && existing.patientId !== ''
          ? existing.patientId
          : base.patientId,
      };
    },
    [rowConfigs, getDefaultRowConfig]
  );

  const updateRowConfig = (staffId, patch) => {
    const numId = Number(staffId);
    setLastEditedStaffId(numId);
    if (patch.patientId && onTrackRecentPatient) {
      onTrackRecentPatient(Number(patch.patientId));
    }
    setRowConfigs((prev) => ({
      ...prev,
      [numId]: {
        ...getRowConfig(numId),
        ...patch,
      },
    }));
  };

  // Fill-down ("Apply to selected")
  const handleApplyToSelected = () => {
    if (selectedStaffIds.length === 0) return;
    const sourceId =
      lastEditedStaffId && selectedStaffIds.includes(Number(lastEditedStaffId))
        ? lastEditedStaffId
        : (lastEditedStaffId || selectedStaffIds[0]);
    const template = getRowConfig(sourceId);
    setRowConfigs((prev) => {
      const next = { ...prev };
      for (const sid of selectedStaffIds) {
        next[Number(sid)] = {
          ...template,
          repeatDays: [...template.repeatDays],
        };
      }
      return next;
    });
  };

  // Pre-filter by Stage and Status before passing to StaffSheet (Search & Role filter are inside StaffSheet)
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

  // Availability fetch for active clinical shifts
  const defaultAvailKey = useMemo(() => {
    const st = todayStr;
    const en = computePeriodEndDate(st, '1_week');
    return `morning|${st}|${en}|${WEEKDAY_KEYS.join(',')}`;
  }, [todayStr]);

  const activeAvailKeys = useMemo(() => {
    const keys = new Set([defaultAvailKey]);
    for (const sid of Object.keys(rowConfigs)) {
      const cfg = getRowConfig(Number(sid));
      const st = resolveStartPresetDate(cfg.startPreset, todayStr, cfg.customStartDate);
      const en = computePeriodEndDate(st, cfg.period, cfg.customEndDate);
      if (st && en && en >= st && cfg.repeatDays.length > 0) {
        keys.add(`${cfg.shiftKind}|${st}|${en}|${cfg.repeatDays.join(',')}`);
      }
    }
    return Array.from(keys).slice(0, 6);
  }, [defaultAvailKey, rowConfigs, getRowConfig, todayStr]);

  useEffect(() => {
    let active = true;
    (async () => {
      const missingKeys = activeAvailKeys.filter((k) => !availabilityCache[k]);
      if (missingKeys.length === 0) return;
      const fetched = {};
      await Promise.all(
        missingKeys.map(async (key) => {
          const [sk, dFrom, dTo, daysCsv] = key.split('|');
          try {
            const params = new URLSearchParams({ date_from: dFrom, date_to: dTo, shift_kind: sk });
            if (daysCsv && daysCsv.split(',').length < 7) params.set('repeat_days', daysCsv);
            const res = await apiFetch(`/staff/roster/availability/?${params.toString()}`);
            if (res.ok) {
              const json = await res.json();
              const byStaff = {};
              for (const r of json.staff || []) byStaff[r.staff_id] = r;
              fetched[key] = byStaff;
            }
          } catch {
            // ignore transient availability error
          }
        })
      );
      if (active && Object.keys(fetched).length > 0) {
        setAvailabilityCache((prev) => ({ ...prev, ...fetched }));
      }
    })();
    return () => { active = false; };
  }, [activeAvailKeys, availabilityCache]);

  const getAvailabilityForRow = (staffId) => {
    const cfg = getRowConfig(staffId);
    const st = resolveStartPresetDate(cfg.startPreset, todayStr, cfg.customStartDate);
    const en = computePeriodEndDate(st, cfg.period, cfg.customEndDate);
    const key = `${cfg.shiftKind}|${st}|${en}|${cfg.repeatDays.join(',')}`;
    const bucket = availabilityCache[key] || availabilityCache[defaultAvailKey];
    return bucket ? bucket[staffId] : null;
  };

  // Assignment execution
  const executeAssignmentForIds = async (targetStaffIds) => {
    if (!targetStaffIds || targetStaffIds.length === 0) return;
    setSubmitting(true);
    setSubmitError('');
    setCombinedReport(null);
    setRevealedPins({});

    const rowsToGroup = targetStaffIds.map((sid) => ({
      staffId: Number(sid),
      ...getRowConfig(Number(sid)),
    }));

    const { batches, invalidRows } = groupRowsForBulkAssign(rowsToGroup, {
      referenceIsoDate: todayStr,
      defaultPatientId: patient?.id || null,
      maxStaffPerCall,
    });

    const allResults = invalidRows.map((inv) => {
      const member = staff.find((s) => Number(s.id) === Number(inv.staffId));
      return {
        staff_id: inv.staffId,
        staff_name: member?.full_name || `Staff #${inv.staffId}`,
        status: 'skipped',
        code: inv.code,
        message: inv.message,
      };
    });

    if (batches.length === 0 && allResults.length > 0) {
      setCombinedReport({
        results: allResults,
        batchesCount: 0,
        summary: {
          total: allResults.length,
          created: 0,
          merged: 0,
          skipped: allResults.length,
          error: 0,
          all_succeeded: false,
        },
      });
      setSubmitting(false);
      return;
    }

    try {
      for (const batch of batches) {
        const batchPt = (patients || []).find((p) => Number(p.id) === Number(batch.patientId));
        const useTopOverride = Boolean(assignmentOverrides && patient && Number(batch.patientId) === Number(patient.id));
        const effSupervisorId = useTopOverride
          ? assignmentOverrides.supervisorId
          : (batchPt?.default_supervisor || '');
        const effBuddyId = useTopOverride ? assignmentOverrides.buddyId : '';
        const effTransportMode = useTopOverride
          ? (assignmentOverrides.transportMode || 'none')
          : (batchPt?.default_transport_mode || 'none');
        const effDriverId = useTopOverride
          ? assignmentOverrides.driverId
          : (batchPt?.default_driver || '');
        const effPickupTime = useTopOverride ? assignmentOverrides.driverPickupTime : '';
        const effTransportNotes = useTopOverride ? (assignmentOverrides.transportNotes || '') : '';
        const effNotes = useTopOverride ? (assignmentOverrides.notes || '') : '';
        const effPublished = useTopOverride ? Boolean(assignmentOverrides.isPublished) : true;

        const payload = {
          patient_id: batch.patientId,
          staff_ids: batch.staffIds,
          shift_kind: batch.shiftKind,
          date: batch.startDate,
          period: batch.period,
          end_date: batch.endDate,
          repeat_days: batch.repeatDays,
          supervisor_id: effSupervisorId ? Number(effSupervisorId) : null,
          buddy_staff_id: effBuddyId ? Number(effBuddyId) : null,
          driver_id: effTransportMode === 'company_daily' && effDriverId ? Number(effDriverId) : null,
          driver_pickup_time: effTransportMode !== 'none' && effPickupTime ? effPickupTime : null,
          transport_mode: effTransportMode,
          transport_needed: effTransportMode !== 'none',
          transport_notes: effTransportNotes.trim(),
          notes: effNotes.trim(),
          is_published: effPublished,
        };

        const res = await apiFetch('/staff/roster/assign-patient-duties-bulk/', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          for (const sid of batch.staffIds) {
            const member = staff.find((s) => Number(s.id) === Number(sid));
            allResults.push({
              staff_id: sid,
              staff_name: member?.full_name || `Staff #${sid}`,
              status: 'error',
              code: data.code || 'request_failed',
              message: data.error || data.detail || 'Assignment request failed.',
            });
          }
        } else {
          for (const item of data.results || []) {
            allResults.push({
              ...item,
              _startDate: batch.startDate,
              _shiftKind: batch.shiftKind,
            });
          }
        }
      }

      const counts = { created: 0, merged: 0, skipped: 0, error: 0 };
      for (const r of allResults) {
        if (counts[r.status] !== undefined) counts[r.status] += 1;
      }

      setCombinedReport({
        results: allResults,
        batchesCount: batches.length,
        summary: {
          total: allResults.length,
          ...counts,
          all_succeeded: counts.skipped === 0 && counts.error === 0,
        },
      });

      if (['super_admin', 'admin'].includes(currentRole)) {
        const pinIds = Array.from(new Set(allResults.map((r) => r.duty_pin_id).filter(Boolean)));
        const pinMap = {};
        await Promise.all(
          pinIds.map(async (pid) => {
            try {
              const pRes = await apiFetch(`/staff/duty-pins/${pid}/reveal/`);
              if (pRes.ok) pinMap[pid] = await pRes.json();
            } catch {
              // ignore individual pin reveal error
            }
          })
        );
        setRevealedPins(pinMap);
      }

      setAvailabilityCache({});
      if (onAssigned) await onAssigned();
      if (onRefreshStaff) await onRefreshStaff();
    } catch (err) {
      setSubmitError(err?.message || 'Network error assigning duties.');
    } finally {
      setSubmitting(false);
    }
  };

  const isMemberClinicalActive = (m) =>
    Boolean(m?.is_active) && CLINICAL_KEYS.has(normalizeSheetRoleKey(m?.role));

  const roleHeaderVis = getStaffSheetActionVisibility(currentRole, { is_active: true, role: 'nurse' });

  const sheetColumns = useMemo(() => {
    const cols = [
      {
        key: 'role',
        header: 'Role',
        csvValue: (s) => s.role_display || s.role || '',
        render: (s) => <span style={{ color: '#334155', fontSize: '0.76rem' }}>{s.role_display || s.role}</span>,
      },
      {
        key: 'phone',
        header: 'Phone',
        csvValue: (s) => s.phone || '',
        render: (s) => <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.74rem' }}>{s.phone || '—'}</span>,
      },
    ];

    if (extraCols.employee_id) {
      cols.push({
        key: 'employee_id',
        header: 'Emp ID',
        csvValue: (s) => s.employee_id || '',
        render: (s) => <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.73rem' }}>{s.employee_id || '—'}</span>,
      });
    }

    if (extraCols.login_code) {
      cols.push({
        key: 'login_code',
        header: 'Login',
        csvValue: (s) => s.login_code || s.username || '',
        render: (s) => <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.73rem', color: '#475569' }}>{s.login_code || s.username || '—'}</span>,
      });
    }

    cols.push({
      key: 'stage',
      header: 'Stage',
      csvValue: (s) => getLifecycleStageDisplay(s.lifecycle_stage).label,
      render: (s) => {
        const st = getLifecycleStageDisplay(s.lifecycle_stage);
        const vis = getStaffSheetActionVisibility(currentRole, s);
        const isUnstaged = s.lifecycle_stage === null || s.lifecycle_stage === '' || s.lifecycle_stage === undefined;
        return (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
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
            {st.needsSupervisor && (
              <span title="Trainee/Probation requires a Shift Supervisor or Buddy Staff" style={{ color: '#B45309', display: 'inline-flex' }}>
                <ShieldAlert size={13} />
              </span>
            )}
            {isUnstaged && vis.canSetStage && onOpenPlacement && (
              <select
                className="eh-sheet-ctrl"
                value=""
                onChange={(e) => {
                  const chosen = e.target.value;
                  if (chosen) onOpenPlacement('single', [Number(s.id)], s.full_name, chosen);
                }}
                style={{ height: 22, padding: '0 4px', fontSize: '0.69rem', color: '#4C1D95', borderColor: '#C4B5FD' }}
                title="One-time legacy staff stage placement"
              >
                <option value="">Set stage…</option>
                <option value="trainee">Trainee</option>
                <option value="probation">Probation</option>
                <option value="active">Senior</option>
              </select>
            )}
          </span>
        );
      },
    });

    if (extraCols.status) {
      cols.push({
        key: 'status',
        header: 'Status',
        csvValue: (s) => (s.is_active ? 'Active' : 'Inactive'),
        render: (s) => (
          <span className={`badge ${s.is_active ? 'badge-green' : 'badge-grey'}`} style={{ fontSize: '0.66rem', padding: '1px 6px' }}>
            {s.is_active ? 'Active' : 'Inactive'}
          </span>
        ),
      });
    }

    if (extraCols.docs) {
      cols.push({
        key: 'docs',
        header: 'Docs',
        csvValue: (s) => formatDocsCompleteness(s).label,
        render: (s) => <span style={{ fontWeight: 600, fontSize: '0.75rem' }}>{formatDocsCompleteness(s).label}</span>,
      });
    }

    if (extraCols.upcoming) {
      cols.push({
        key: 'upcoming',
        header: 'Duties',
        csvValue: (s) => String(s.upcoming_duties_count || 0),
        render: (s) => <span style={{ fontWeight: 700, fontSize: '0.75rem' }}>{s.upcoming_duties_count || 0}</span>,
      });
    }

    cols.push(
      {
        key: 'availability',
        header: 'Avail',
        csvValue: (s) => {
          if (!isMemberClinicalActive(s)) return s.is_active ? 'Non-clinical' : 'Inactive';
          const av = getAvailabilityForRow(s.id);
          if (!av) return 'Checking';
          return av.available ? 'Free' : `On duty (${av.conflicts.length})`;
        },
        render: (s) => {
          if (!isMemberClinicalActive(s)) {
            return <span style={{ color: '#94A3B8', fontSize: '0.72rem' }}>{s.is_active ? '—' : 'Inactive'}</span>;
          }
          const av = getAvailabilityForRow(s.id);
          if (!av) return <span style={{ color: '#94A3B8', fontSize: '0.73rem' }}>…</span>;
          if (av.available) {
            return (
              <span className="badge badge-green" style={{ fontSize: '0.66rem', padding: '1px 5px' }}>
                <Check size={10} /> Free
              </span>
            );
          }
          const tip = av.conflicts
            .map((c) => `${c.date}: ${c.window}${c.patient_initials ? ` (${c.patient_initials})` : ''}`)
            .join('\n');
          return (
            <span className="badge badge-amber" style={{ fontSize: '0.66rem', padding: '1px 5px', cursor: 'help' }} title={tip}>
              Busy ({av.conflicts.length})
            </span>
          );
        },
      },
      {
        key: 'patient',
        header: 'Patient (Long Term)',
        csvValue: (s) => {
          if (!isMemberClinicalActive(s)) return '';
          const cfg = getRowConfig(s.id);
          const pt = (patients || []).find((p) => Number(p.id) === Number(cfg.patientId));
          return pt ? `${pt.full_name} (${pt.mr_number})` : '';
        },
        render: (s) => {
          const cfg = getRowConfig(s.id);
          return (
            <RowPatientSearchCell
              patients={patients}
              recentPatientIds={recentPatientIds}
              selectedPatientId={cfg.patientId}
              disabled={!isMemberClinicalActive(s)}
              onSelectPatient={(pid) => updateRowConfig(s.id, { patientId: pid ? Number(pid) : '' })}
            />
          );
        },
      },
      {
        key: 'duty',
        header: 'Duty',
        csvValue: (s) => (isMemberClinicalActive(s) ? getRowConfig(s.id).shiftKind : ''),
        render: (s) => {
          if (!isMemberClinicalActive(s)) return <span style={{ color: '#94A3B8' }}>—</span>;
          const cfg = getRowConfig(s.id);
          const disabled = !cfg.patientId;
          return (
            <select
              className="eh-sheet-ctrl"
              disabled={disabled}
              title={disabled ? 'Select a patient first' : 'Select duty shift'}
              value={cfg.shiftKind}
              onChange={(e) => updateRowConfig(s.id, { shiftKind: e.target.value })}
            >
              {['morning', 'night', '24h'].map((k) => {
                const meta = shiftsMap[k];
                const lbl = meta
                  ? `${meta.label} (${meta.start_time}–${meta.end_time})`
                  : (k === '24h' ? '24 Hours' : k === 'night' ? 'Night' : 'Morning');
                return <option key={k} value={k}>{lbl}</option>;
              })}
            </select>
          );
        },
      },
      {
        key: 'period',
        header: 'Period',
        csvValue: (s) => (isMemberClinicalActive(s) ? getRowConfig(s.id).period : ''),
        render: (s) => {
          if (!isMemberClinicalActive(s)) return <span style={{ color: '#94A3B8' }}>—</span>;
          const cfg = getRowConfig(s.id);
          const disabled = !cfg.patientId;
          return (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <select
                className="eh-sheet-ctrl"
                disabled={disabled}
                title={disabled ? 'Select a patient first' : 'Select duty period'}
                value={cfg.period}
                onChange={(e) => updateRowConfig(s.id, { period: e.target.value })}
              >
                {PERIOD_OPTIONS.map((p) => (
                  <option key={p.key} value={p.key}>{p.label}</option>
                ))}
              </select>
              {cfg.period === 'custom' && (
                <input
                  type="date"
                  className="eh-sheet-ctrl"
                  disabled={disabled}
                  value={cfg.customEndDate}
                  onChange={(e) => updateRowConfig(s.id, { customEndDate: e.target.value })}
                  title="Custom end date"
                />
              )}
            </div>
          );
        },
      },
      {
        key: 'days',
        header: 'Days',
        csvValue: (s) => (isMemberClinicalActive(s) ? getRowConfig(s.id).repeatDays.join(' ') : ''),
        render: (s) => {
          if (!isMemberClinicalActive(s)) return <span style={{ color: '#94A3B8' }}>—</span>;
          const cfg = getRowConfig(s.id);
          const disabled = !cfg.patientId;
          return (
            <div style={{ display: 'inline-flex', gap: 2 }} title={disabled ? 'Select a patient first' : 'Toggle duty weekdays'}>
              {COMPACT_DAYS.map((d) => {
                const active = cfg.repeatDays.includes(d.key);
                return (
                  <button
                    key={d.key}
                    type="button"
                    disabled={disabled}
                    aria-label={d.label}
                    title={disabled ? 'Select a patient first' : d.label}
                    onClick={() => {
                      const nextDays = active
                        ? cfg.repeatDays.filter((x) => x !== d.key)
                        : [...cfg.repeatDays, d.key];
                      updateRowConfig(s.id, { repeatDays: nextDays });
                    }}
                    style={{
                      width: 20,
                      height: 22,
                      padding: 0,
                      fontSize: '0.66rem',
                      fontWeight: 800,
                      borderRadius: 4,
                      border: active ? '1px solid #6D28D9' : '1px solid #CBD5E1',
                      background: disabled ? '#F1F5F9' : active ? '#6D28D9' : '#FFFFFF',
                      color: disabled ? '#94A3B8' : active ? '#FFFFFF' : '#475569',
                      cursor: disabled ? 'not-allowed' : 'pointer',
                    }}
                  >
                    {d.short}
                  </button>
                );
              })}
            </div>
          );
        },
      },
      {
        key: 'start',
        header: 'Start',
        csvValue: (s) => {
          if (!isMemberClinicalActive(s)) return '';
          const cfg = getRowConfig(s.id);
          return resolveStartPresetDate(cfg.startPreset, todayStr, cfg.customStartDate);
        },
        render: (s) => {
          if (!isMemberClinicalActive(s)) return <span style={{ color: '#94A3B8' }}>—</span>;
          const cfg = getRowConfig(s.id);
          const disabled = !cfg.patientId;
          return (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <select
                className="eh-sheet-ctrl"
                disabled={disabled}
                title={disabled ? 'Select a patient first' : 'Select start date'}
                value={cfg.startPreset}
                onChange={(e) => updateRowConfig(s.id, { startPreset: e.target.value })}
              >
                {START_PRESET_OPTIONS.map((opt) => (
                  <option key={opt.key} value={opt.key}>{opt.label}</option>
                ))}
              </select>
              {cfg.startPreset === 'pick_date' && (
                <input
                  type="date"
                  className="eh-sheet-ctrl"
                  disabled={disabled}
                  value={cfg.customStartDate}
                  onChange={(e) => updateRowConfig(s.id, { customStartDate: e.target.value })}
                />
              )}
            </div>
          );
        },
      },
      {
        key: 'actions',
        header: 'Actions',
        headerClassName: 'eh-frozen-right',
        cellClassName: 'eh-frozen-right',
        headerStyle: { textAlign: 'center' },
        cellStyle: { whiteSpace: 'nowrap', textAlign: 'right', zIndex: openMenuStaffId ? 15 : 4 },
        render: (s) => {
          const vis = getStaffSheetActionVisibility(currentRole, s);
          const cfg = getRowConfig(s.id);
          const assignDisabled = !vis.canAssign || !cfg.patientId || cfg.repeatDays.length === 0 || submitting;
          const isOpen = openMenuStaffId === s.id;
          return (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, position: 'relative' }}>
              {vis.canManage && (
                <button
                  type="button"
                  className="eh-sheet-icon-btn eh-sheet-icon-btn--primary"
                  disabled={assignDisabled}
                  title={
                    !vis.canAssign
                      ? 'Duty assignment requires active clinical staff'
                      : !cfg.patientId
                      ? 'Select a patient first'
                      : `Assign duty to ${s.full_name}`
                  }
                  onClick={() => executeAssignmentForIds([Number(s.id)])}
                >
                  <UserCheck size={14} strokeWidth={2.2} />
                </button>
              )}

              {vis.canView && onViewProfile && (
                <button
                  type="button"
                  className="eh-sheet-icon-btn"
                  title="View staff profile"
                  onClick={() => onViewProfile(s, 'overview')}
                  style={{ color: '#4338CA' }}
                >
                  <Eye size={14} strokeWidth={2.1} />
                </button>
              )}

              {vis.canEdit && onEditStaff && (
                <button
                  type="button"
                  className="eh-sheet-icon-btn"
                  title="Edit staff"
                  onClick={() => onEditStaff(s)}
                  style={{ color: '#B45309' }}
                >
                  <Edit3 size={14} strokeWidth={2.1} />
                </button>
              )}

              {vis.canDetails && onOpenOnboarding && (
                <button
                  type="button"
                  className="eh-sheet-icon-btn"
                  title="Details: documents & lifecycle requirements"
                  onClick={() => onOpenOnboarding(s)}
                  style={{ color: '#0F766E' }}
                >
                  <FileText size={14} strokeWidth={2.1} />
                </button>
              )}

              {vis.canMoreMenu && (
                <>
                  <button
                    type="button"
                    className="eh-sheet-icon-btn"
                    title="More actions (Regenerate code / Deactivate)"
                    aria-label={`More actions for ${s.full_name}`}
                    onClick={() => setOpenMenuStaffId(isOpen ? null : s.id)}
                  >
                    <MoreHorizontal size={14} strokeWidth={2.2} />
                  </button>
                  {isOpen && (
                    <>
                      <div onClick={() => setOpenMenuStaffId(null)} style={{ position: 'fixed', inset: 0, zIndex: 30 }} />
                      <div
                        style={{
                          position: 'absolute',
                          right: 0,
                          top: 26,
                          zIndex: 35,
                          minWidth: 165,
                          background: '#FFFFFF',
                          border: '1px solid #CBD5E1',
                          borderRadius: 8,
                          boxShadow: '0 10px 24px rgba(15, 23, 42, 0.16)',
                          padding: 4,
                          textAlign: 'left',
                        }}
                      >
                        {vis.canRegenerateCode && onRegenCode && (
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuStaffId(null);
                              onRegenCode(s);
                            }}
                            style={menuItemStyle}
                          >
                            <RefreshCw size={13} /> Regenerate code
                          </button>
                        )}
                        {vis.canToggleActive && (
                          s.is_active ? (
                            onDeactivateStaff && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuStaffId(null);
                                  onDeactivateStaff(s);
                                }}
                                style={{ ...menuItemStyle, color: '#B91C1C' }}
                              >
                                <UserMinus size={13} /> Deactivate
                              </button>
                            )
                          ) : (
                            onReactivateStaff && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuStaffId(null);
                                  onReactivateStaff(s);
                                }}
                                style={{ ...menuItemStyle, color: '#15803D' }}
                              >
                                <CheckCircle2 size={13} /> Reactivate
                              </button>
                            )
                          )
                        )}
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          );
        },
      },
    );

    return cols;
  }, [
    extraCols,
    currentRole,
    patients,
    recentPatientIds,
    shiftsMap,
    submitting,
    openMenuStaffId,
    todayStr,
    availabilityCache,
    rowConfigs,
  ]);

  const anySelectedAssignable = useMemo(
    () =>
      selectedStaffIds.some((sid) => {
        const m = (staff || []).find((x) => Number(x.id) === Number(sid));
        return isMemberClinicalActive(m) && Boolean(getRowConfig(sid).patientId);
      }),
    [selectedStaffIds, staff, getRowConfig]
  );

  const unstagedSelectedIds = useMemo(
    () =>
      selectedStaffIds.filter((sid) => {
        const m = (staff || []).find((x) => Number(x.id) === Number(sid));
        return m && (m.lifecycle_stage === null || m.lifecycle_stage === '' || m.lifecycle_stage === undefined);
      }),
    [selectedStaffIds, staff]
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {configError && (
        <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', padding: '8px 12px', borderRadius: 8, fontSize: '0.82rem' }}>
          {configError}
        </div>
      )}

      {submitError && (
        <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', padding: '10px 14px', borderRadius: 10, fontSize: '0.83rem', display: 'flex', gap: 8, alignItems: 'center' }}>
          <AlertCircle size={16} /> <span>{submitError}</span>
        </div>
      )}

      {combinedReport && (
        <div className="card" style={{ padding: 12, border: `1.5px solid ${combinedReport.summary?.all_succeeded ? '#86EFAC' : '#FCD34D'}`, background: combinedReport.summary?.all_succeeded ? '#F0FDF4' : '#FFFBEB' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
            <div style={{ fontWeight: 800, fontSize: '0.85rem', color: '#0F172A', display: 'flex', alignItems: 'center', gap: 6 }}>
              {combinedReport.summary?.all_succeeded ? <CheckCircle2 size={16} style={{ color: '#16A34A' }} /> : <AlertTriangle size={16} style={{ color: '#D97706' }} />}
              Assignment Results ({combinedReport.batchesCount} batch{combinedReport.batchesCount === 1 ? '' : 'es'}): {combinedReport.summary?.created || 0} created · {combinedReport.summary?.merged || 0} merged · {combinedReport.summary?.skipped || 0} skipped · {combinedReport.summary?.error || 0} error
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCombinedReport(null)}>
              <X size={13} /> Dismiss
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {(combinedReport.results || []).map((r, idx) => {
              const tone =
                r.status === 'created' || r.status === 'merged'
                  ? { border: '#86EFAC', badge: 'badge-green' }
                  : r.status === 'skipped'
                  ? { border: '#FDE68A', badge: 'badge-amber' }
                  : { border: '#FCA5A5', badge: 'badge-red' };
              const pinInfo = r.duty_pin_id ? revealedPins[r.duty_pin_id] : null;
              return (
                <div key={`${r.staff_id}-${idx}`} style={{ padding: '7px 10px', borderRadius: 6, background: '#FFFFFF', border: `1px solid ${tone.border}`, fontSize: '0.79rem', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span><strong>{r.staff_name}</strong> — {r.message}</span>
                    <span className={`badge ${tone.badge}`} style={{ fontSize: '0.66rem', textTransform: 'uppercase' }}>{r.status}</span>
                  </div>
                  {pinInfo?.pin && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 8px', background: '#F0FDF4', borderRadius: 4, border: '1px solid #BBF7D0' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 700, color: '#065F46' }}>
                        <KeyRound size={12} /> Duty PIN: <code>{pinInfo.pin}</code>
                      </span>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '1px 6px', fontSize: '0.7rem' }}
                        onClick={() => {
                          const txt = buildDutyPinShareMessage({
                            date: r._startDate || todayStr,
                            shiftLabel: shiftsMap[r._shiftKind]?.label || r._shiftKind || 'Shift',
                            pin: pinInfo.pin,
                          });
                          navigator.clipboard?.writeText(txt);
                          setCopiedPinId(r.duty_pin_id);
                          setTimeout(() => setCopiedPinId(null), 2000);
                        }}
                      >
                        <Copy size={11} /> {copiedPinId === r.duty_pin_id ? 'Copied!' : 'Copy'}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── UNIFIED STAFF SHEET (Clinical + Directory Management) ─────────── */}
      <StaffSheet
        staff={preFilteredStaff}
        clinicalOnly={false}
        selectedIds={selectedStaffIds}
        onChangeSelectedIds={setSelectedStaffIds}
        columns={sheetColumns}
        csvFilename="staff-duties-sheet.csv"
        onNameClick={onViewProfile ? (s) => onViewProfile(s, 'overview') : null}
        extraFilters={
          <>
            <select
              className="form-select"
              style={{ height: 30, fontSize: '0.78rem', width: 132, paddingTop: 2, paddingBottom: 2 }}
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              aria-label="Filter by stage"
            >
              <option value="all">All Stages</option>
              <option value="trainee">Trainee</option>
              <option value="probation">Probation</option>
              <option value="active">Senior</option>
              <option value="null">Not reviewed</option>
            </select>
            <select
              className="form-select"
              style={{ height: 30, fontSize: '0.78rem', width: 118, paddingTop: 2, paddingBottom: 2 }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by status"
            >
              <option value="all">All Status</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </>
        }
        toolbarRight={
          <>
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowMoreColsMenu((v) => !v)}
                style={{ height: 30, fontSize: '0.75rem', gap: 4, whiteSpace: 'nowrap' }}
                title="Show or hide optional columns"
              >
                <Columns3 size={13} /> More columns
              </button>
              {showMoreColsMenu && (
                <>
                  <div onClick={() => setShowMoreColsMenu(false)} style={{ position: 'fixed', inset: 0, zIndex: 30 }} />
                  <div
                    style={{
                      position: 'absolute',
                      right: 0,
                      top: 34,
                      zIndex: 35,
                      width: 205,
                      background: '#FFFFFF',
                      border: '1px solid #CBD5E1',
                      borderRadius: 8,
                      boxShadow: '0 10px 24px rgba(15, 23, 42, 0.16)',
                      padding: 8,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                      fontSize: '0.77rem',
                    }}
                  >
                    {[
                      { key: 'docs', label: 'Documents (x of y)' },
                      { key: 'employee_id', label: 'Employee ID' },
                      { key: 'login_code', label: 'Login Code' },
                      { key: 'upcoming', label: 'Upcoming Duties' },
                      { key: 'status', label: 'Active / Inactive Status' },
                    ].map((opt) => (
                      <label key={opt.key} style={{ display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer', padding: '2px 4px' }}>
                        <input
                          type="checkbox"
                          checked={Boolean(extraCols[opt.key])}
                          onChange={(e) => setExtraCols((prev) => ({ ...prev, [opt.key]: e.target.checked }))}
                          style={{ accentColor: '#6D28D9' }}
                        />
                        <span>{opt.label}</span>
                      </label>
                    ))}
                  </div>
                </>
              )}
            </div>

            {roleHeaderVis.canSetStage && unstagedSelectedIds.length > 0 && onOpenPlacement && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() =>
                  onOpenPlacement(
                    'bulk',
                    unstagedSelectedIds,
                    `${unstagedSelectedIds.length} selected staff member${unstagedSelectedIds.length === 1 ? '' : 's'}`,
                    'active'
                  )
                }
                style={{ height: 30, fontSize: '0.75rem', gap: 4, color: '#4C1D95', borderColor: '#C4B5FD', background: '#FAF5FF', whiteSpace: 'nowrap' }}
              >
                <Award size={13} /> Set stage ({unstagedSelectedIds.length})
              </button>
            )}

            {roleHeaderVis.canManage && (
              <>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={selectedStaffIds.length < 2}
                  onClick={handleApplyToSelected}
                  title="Copy active row's Patient, Duty, Period, Days & Start to all ticked rows (Fill Down)"
                  style={{ height: 30, fontSize: '0.75rem', gap: 4, whiteSpace: 'nowrap' }}
                >
                  <CopyCheck size={13} /> Apply to selected
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={selectedStaffIds.length === 0 || !anySelectedAssignable || submitting}
                  title={!anySelectedAssignable ? 'Select a patient & active clinical staff first' : 'Assign duty to all ticked clinical staff'}
                  onClick={() => executeAssignmentForIds(selectedStaffIds)}
                  style={{ height: 30, fontSize: '0.75rem', fontWeight: 800, whiteSpace: 'nowrap' }}
                >
                  {submitting ? 'Assigning…' : `Assign all ticked (${selectedStaffIds.length})`}
                </button>
              </>
            )}
          </>
        }
      />
    </div>
  );
}
