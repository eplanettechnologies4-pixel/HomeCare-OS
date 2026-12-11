import React, { useState, useMemo, useRef } from 'react';
import {
  Search, Download, ChevronDown, ChevronRight
} from 'lucide-react';
import {
  SHEET_ROLE_ORDER,
  normalizeSheetRoleKey,
  groupStaffByRoleForSheet,
  computeShiftRangeSelection,
  buildUtf8BomCsv,
} from '../utils/staffSheetHelpers';

/**
 * Shared Excel-like StaffSheet component used by both:
 *  - Assign Duty tab (inline patient + duty controls per row)
 *  - Staff Directory tab (management columns + legacy stage placement + "..." row menu)
 */
export default function StaffSheet({
  staff = [],
  clinicalOnly = false,
  selectedIds = [],
  onChangeSelectedIds,
  maxSelectionCap = Infinity,
  columns = [],
  csvColumns = null, // optional [{ header, getValue(staff) }]; defaults to columns with csvValue
  csvFilename = 'staff-sheet.csv',
  extraFilters = null,
  toolbarRight = null,
  onNameClick = null,
  emptyMessage = 'No staff members match your filters.',
}) {
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [collapsedGroups, setCollapsedGroups] = useState({});
  const lastClickedIdRef = useRef(null);

  // Base list restricted to clinical roles when clinicalOnly is true
  const baseStaff = useMemo(() => {
    if (!clinicalOnly) return staff || [];
    const clinicalKeys = new Set(SHEET_ROLE_ORDER.filter((r) => r.clinical).map((r) => r.key));
    return (staff || []).filter((s) => clinicalKeys.has(normalizeSheetRoleKey(s.role)));
  }, [staff, clinicalOnly]);

  // Role counts for role filter dropdown
  const roleOptionsWithCounts = useMemo(() => {
    const counts = {};
    for (const s of baseStaff) {
      const k = normalizeSheetRoleKey(s.role);
      counts[k] = (counts[k] || 0) + 1;
    }
    return SHEET_ROLE_ORDER
      .filter((r) => (!clinicalOnly || r.clinical) && (counts[r.key] > 0 || roleFilter === r.key))
      .map((r) => ({ ...r, count: counts[r.key] || 0 }));
  }, [baseStaff, clinicalOnly, roleFilter]);

  // Search + Role filter
  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    return baseStaff.filter((s) => {
      const rKey = normalizeSheetRoleKey(s.role);
      if (roleFilter !== 'all' && rKey !== roleFilter) return false;
      if (q) {
        const hay = `${s.full_name || ''} ${s.phone || ''} ${s.employee_id || ''} ${s.login_code || s.username || ''} ${s.role_display || s.role || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [baseStaff, roleFilter, search]);

  const groups = useMemo(
    () => groupStaffByRoleForSheet(filteredStaff, { clinicalOnly }),
    [filteredStaff, clinicalOnly]
  );

  // Ordered visible IDs (respecting collapsed groups) for shift-click range selection
  const orderedVisibleIds = useMemo(() => {
    const ids = [];
    for (const g of groups) {
      if (collapsedGroups[g.key]) continue;
      for (const m of g.members) ids.push(Number(m.id));
    }
    return ids;
  }, [groups, collapsedGroups]);

  const selectedSet = useMemo(() => new Set((selectedIds || []).map(Number)), [selectedIds]);

  const handleRowCheckboxClick = (staffId, shiftKey) => {
    if (!onChangeSelectedIds) return;
    const numId = Number(staffId);
    const willSelect = !selectedSet.has(numId);

    if (shiftKey && lastClickedIdRef.current !== null) {
      const next = computeShiftRangeSelection(
        orderedVisibleIds,
        selectedIds,
        lastClickedIdRef.current,
        numId,
        willSelect,
        maxSelectionCap,
      );
      onChangeSelectedIds(next);
    } else {
      if (willSelect) {
        if (selectedSet.size >= maxSelectionCap) return;
        onChangeSelectedIds([...selectedIds.map(Number), numId]);
      } else {
        onChangeSelectedIds(selectedIds.map(Number).filter((id) => id !== numId));
      }
    }
    lastClickedIdRef.current = numId;
  };

  const handleToggleGroupSelectAll = (groupMembers) => {
    if (!onChangeSelectedIds) return;
    const memberIds = groupMembers.map((m) => Number(m.id));
    const allInGroupSelected = memberIds.length > 0 && memberIds.every((id) => selectedSet.has(id));

    if (allInGroupSelected) {
      const removeSet = new Set(memberIds);
      onChangeSelectedIds(selectedIds.map(Number).filter((id) => !removeSet.has(id)));
    } else {
      const merged = [...selectedIds.map(Number)];
      for (const id of memberIds) {
        if (merged.length >= maxSelectionCap) break;
        if (!merged.includes(id)) merged.push(id);
      }
      onChangeSelectedIds(merged);
    }
  };

  const toggleGroupCollapse = (groupKey) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }));
  };

  const handleDownloadCsv = () => {
    const exportCols = csvColumns || [
      { header: 'Name', getValue: (s) => s.full_name || '' },
      ...columns
        .filter((c) => typeof c.csvValue === 'function')
        .map((c) => ({ header: c.csvHeader || c.header || c.key, getValue: c.csvValue })),
    ];
    const headers = exportCols.map((c) => c.header);
    const rows = groups.flatMap((g) =>
      g.members.map((s) => exportCols.map((c) => c.getValue(s)))
    );
    const csvText = buildUtf8BomCsv(headers, rows);
    const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = csvFilename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  const totalColumns = columns.length + 1; // +1 frozen checkbox+name column

  return (
    <div className="card" style={{ padding: 0, overflow: 'hidden', border: '1px solid #CBD5E1' }}>
      <style>{`
        .eh-sheet-wrap {
          overflow: auto;
          max-height: 70vh;
          position: relative;
        }
        .eh-sheet-table {
          width: 100%;
          border-collapse: separate;
          border-spacing: 0;
          font-size: 0.79rem;
        }
        .eh-sheet-table thead th {
          position: sticky;
          top: 0;
          z-index: 6;
          background: #F1F5F9;
          color: #334155;
          font-size: 0.71rem;
          font-weight: 800;
          text-transform: uppercase;
          letter-spacing: 0.03em;
          padding: 7px 10px;
          border-bottom: 1.5px solid #CBD5E1;
          white-space: nowrap;
          text-align: left;
        }
        .eh-sheet-table thead th.eh-frozen-col {
          left: 0;
          z-index: 8;
          border-right: 1.5px solid #CBD5E1;
        }
        .eh-sheet-table thead th.eh-frozen-right {
          position: sticky;
          right: 0;
          z-index: 8;
          border-left: 1.5px solid #CBD5E1;
        }
        .eh-sheet-row {
          height: 36px;
        }
        .eh-sheet-row td {
          padding: 3px 8px;
          height: 36px;
          border-bottom: 1px solid #E2E8F0;
          white-space: nowrap;
          vertical-align: middle;
          background: inherit;
        }
        .eh-sheet-row.eh-zebra-even {
          background: #FFFFFF;
        }
        .eh-sheet-row.eh-zebra-odd {
          background: #F8FAFC;
        }
        .eh-sheet-row.eh-row-selected {
          background: #EDE9FE !important;
        }
        .eh-sheet-row:hover {
          background: #F5F3FF !important;
        }
        .eh-sheet-row td.eh-frozen-col {
          position: sticky;
          left: 0;
          z-index: 4;
          background: inherit;
          border-right: 1.5px solid #CBD5E1;
          min-width: 190px;
          max-width: 230px;
        }
        .eh-sheet-row td.eh-frozen-right {
          position: sticky;
          right: 0;
          z-index: 4;
          background: inherit;
          border-left: 1.5px solid #CBD5E1;
        }
        .eh-sheet-icon-btn {
          width: 26px;
          height: 26px;
          padding: 0;
          margin: 0;
          border-radius: 6px;
          border: 1px solid #CBD5E1;
          background: #FFFFFF;
          color: #334155;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          flex-shrink: 0;
          transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
        }
        .eh-sheet-icon-btn:hover:not(:disabled) {
          background: #F1F5F9;
          border-color: #94A3B8;
          color: #0F172A;
        }
        .eh-sheet-icon-btn--primary {
          background: #6D28D9;
          border-color: #6D28D9;
          color: #FFFFFF;
        }
        .eh-sheet-icon-btn--primary:hover:not(:disabled) {
          background: #5B21B6;
          border-color: #5B21B6;
          color: #FFFFFF;
        }
        .eh-sheet-icon-btn:disabled {
          opacity: 0.45;
          cursor: not-allowed;
        }
        .eh-sheet-group-row td {
          background: #EEF2FF;
          border-bottom: 1px solid #C7D2FE;
          padding: 5px 10px;
          height: 30px;
          font-weight: 800;
          font-size: 0.74rem;
          color: #312E81;
          white-space: nowrap;
        }
        .eh-sheet-group-row td.eh-frozen-col {
          position: sticky;
          left: 0;
          z-index: 5;
          background: #EEF2FF;
        }
        .eh-sheet-ctrl {
          height: 26px;
          padding: 2px 6px;
          font-size: 0.75rem;
          border-radius: 5px;
          border: 1px solid #CBD5E1;
          background: #FFFFFF;
          color: #0F172A;
        }
        .eh-sheet-ctrl:disabled {
          background: #F1F5F9;
          color: #94A3B8;
          cursor: not-allowed;
        }
      `}</style>

      {/* ── TOP SHEET TOOLBAR ─────────────────────────────────────────── */}
      <div
        style={{
          padding: '10px 14px',
          background: '#FFFFFF',
          borderBottom: '1px solid #E2E8F0',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flex: '1 1 420px' }}>
          <div className="search-input-wrap" style={{ width: 240, minWidth: 180 }}>
            <Search size={14} />
            <input
              type="text"
              className="form-input search-input"
              style={{ height: 32, fontSize: '0.8rem' }}
              placeholder="Search name, phone, ID, login…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <select
            className="form-select"
            style={{ height: 32, fontSize: '0.8rem', width: 175, paddingTop: 3, paddingBottom: 3 }}
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
          >
            <option value="all">All Roles ({baseStaff.length})</option>
            {roleOptionsWithCounts.map((r) => (
              <option key={r.key} value={r.key}>
                {r.label} ({r.count})
              </option>
            ))}
          </select>

          {extraFilters}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {toolbarRight}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={handleDownloadCsv}
            style={{ height: 30, fontSize: '0.76rem', gap: 5, whiteSpace: 'nowrap' }}
            title="Export filtered rows as UTF-8 CSV for Excel"
          >
            <Download size={13} /> Download CSV
          </button>
        </div>
      </div>

      {/* ── SCROLLABLE SHEET GRID ─────────────────────────────────────── */}
      <div className="eh-sheet-wrap">
        <table className="eh-sheet-table">
          <thead>
            <tr>
              <th className="eh-frozen-col">Staff</th>
              {columns.map((col) => (
                <th
                  key={col.key}
                  className={col.headerClassName || undefined}
                  style={col.headerStyle || undefined}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.length === 0 ? (
              <tr>
                <td colSpan={totalColumns} style={{ textAlign: 'center', padding: 28, color: '#64748B' }}>
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              groups.map((grp) => {
                const isCollapsed = Boolean(collapsedGroups[grp.key]);
                const grpIds = grp.members.map((m) => Number(m.id));
                const selectedInGroup = grpIds.filter((id) => selectedSet.has(id)).length;
                const allGroupSelected = grpIds.length > 0 && selectedInGroup === grpIds.length;
                const someGroupSelected = selectedInGroup > 0 && !allGroupSelected;

                return (
                  <React.Fragment key={grp.key}>
                    <tr className="eh-sheet-group-row">
                      <td colSpan={totalColumns} className="eh-frozen-col">
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <input
                            type="checkbox"
                            checked={allGroupSelected}
                            ref={(el) => {
                              if (el) el.indeterminate = someGroupSelected;
                            }}
                            onChange={() => handleToggleGroupSelectAll(grp.members)}
                            title={`Select all in ${grp.label}`}
                            style={{ accentColor: '#4F46E5', width: 14, height: 14, cursor: 'pointer' }}
                          />
                          <button
                            type="button"
                            onClick={() => toggleGroupCollapse(grp.key)}
                            style={{
                              background: 'none',
                              border: 'none',
                              padding: 0,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              fontWeight: 800,
                              color: '#312E81',
                              fontSize: '0.75rem',
                            }}
                          >
                            {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                            <span>{grp.label} ({grp.count})</span>
                          </button>
                          {selectedInGroup > 0 && (
                            <span style={{ fontSize: '0.7rem', color: '#4F46E5', fontWeight: 700 }}>
                              · {selectedInGroup} selected
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>

                    {!isCollapsed &&
                      grp.members.map((s, idx) => {
                        const numId = Number(s.id);
                        const isSelected = selectedSet.has(numId);
                        const capReached = !isSelected && selectedSet.size >= maxSelectionCap;
                        const initials = (s.full_name || 'S')
                          .split(/\s+/)
                          .map((p) => p[0])
                          .join('')
                          .slice(0, 2)
                          .toUpperCase();

                        return (
                          <tr
                            key={s.id}
                            className={`eh-sheet-row ${idx % 2 === 0 ? 'eh-zebra-even' : 'eh-zebra-odd'}${isSelected ? ' eh-row-selected' : ''}`}
                          >
                            <td className="eh-frozen-col">
                              <div style={{ display: 'flex', alignItems: 'center', gap: 7, overflow: 'hidden' }}>
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  disabled={capReached}
                                  onClick={(e) => handleRowCheckboxClick(s.id, e.shiftKey)}
                                  onChange={() => {}}
                                  style={{ accentColor: '#6D28D9', width: 14, height: 14, cursor: capReached ? 'not-allowed' : 'pointer', flexShrink: 0 }}
                                />
                                {s.photo ? (
                                  <img
                                    src={s.photo}
                                    alt=""
                                    style={{ width: 22, height: 22, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
                                  />
                                ) : (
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
                                )}
                                {onNameClick ? (
                                  <button
                                    type="button"
                                    onClick={() => onNameClick(s)}
                                    style={{
                                      background: 'none', border: 'none', padding: 0,
                                      fontWeight: 700, color: '#1E1B4B', cursor: 'pointer',
                                      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                                      fontSize: '0.8rem',
                                    }}
                                    title={s.full_name}
                                  >
                                    {s.full_name}
                                  </button>
                                ) : (
                                  <span
                                    style={{ fontWeight: 700, color: '#1E1B4B', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                                    title={s.full_name}
                                  >
                                    {s.full_name}
                                  </span>
                                )}
                              </div>
                            </td>

                            {columns.map((col) => (
                              <td
                                key={col.key}
                                className={col.cellClassName || undefined}
                                style={col.cellStyle || undefined}
                              >
                                {col.render(s)}
                              </td>
                            ))}
                          </tr>
                        );
                      })}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* ── SHEET FOOTER ──────────────────────────────────────────────── */}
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
          Showing <strong>{filteredStaff.length}</strong> of <strong>{baseStaff.length}</strong> staff
        </span>
        <span>
          <strong>{selectedSet.size}</strong> selected
          {Number.isFinite(maxSelectionCap) ? ` (max ${maxSelectionCap})` : ''}
          {' · '}Tip: Shift+Click checkboxes to select a range
        </span>
      </div>
    </div>
  );
}
