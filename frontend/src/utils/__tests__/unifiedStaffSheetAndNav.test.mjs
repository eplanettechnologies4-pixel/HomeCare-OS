import assert from 'node:assert/strict';
import test from 'node:test';
import { ROLE_CONFIG } from '../../data/mockData.js';
import {
  isAdminMergedPatientFileRole,
  resolvePageNavigationTarget,
} from '../navigationRoleHelpers.js';
import {
  filterAndSortLongTermPatients,
  getStaffSheetActionVisibility,
  groupRowsForBulkAssign,
  buildUtf8BomCsv,
  computePatientProfileCompleteness,
} from '../staffSheetHelpers.js';

const EXPECTED_NAV_BEFORE_MERGED_CHANGE = {
  super_admin:     ['overview', 'bookings', 'live-tracking', 'staff', 'staff-duties', 'patients', 'patient-file', 'patient-360', 'therapy', 'pharmacy', 'pharmacy-reports', 'equipment', 'lab-orders', 'forms', 'admin-hr', 'accounts', 'billing', 'crm', 'lms', 'reports', 'analytics', 'users'],
  admin:           ['overview', 'bookings', 'live-tracking', 'staff-duties', 'patients', 'patient-file', 'patient-360', 'therapy', 'pharmacy', 'pharmacy-reports', 'equipment', 'lab-orders', 'forms', 'admin-hr', 'crm', 'lms', 'reports', 'analytics'],
  branch_manager:  ['overview', 'bookings', 'live-tracking', 'staff-duties', 'patients', 'patient-file', 'patient-360', 'pharmacy', 'equipment', 'lab-orders', 'lms', 'reports', 'analytics'],
  care_manager:    ['overview', 'bookings', 'live-tracking', 'staff-duties', 'patients', 'patient-file', 'patient-360', 'therapy', 'pharmacy', 'equipment', 'lab-orders'],
  doctor:          ['overview', 'patient-file', 'patient-chart', 'pharmacy', 'equipment', 'lab-orders', 'my-docs', 'my-timesheet', 'leave-application', 'company-policies', 'call-help'],
  physiotherapist: ['overview', 'patient-file', 'patient-chart', 'pharmacy', 'equipment', 'my-docs', 'my-timesheet', 'leave-application', 'company-policies', 'call-help'],
  speech_therapist:['overview', 'patient-file', 'patient-chart', 'pharmacy', 'equipment', 'my-docs', 'my-timesheet', 'leave-application', 'company-policies', 'call-help'],
  psychotherapist: ['overview', 'patient-file', 'patient-chart', 'pharmacy', 'equipment', 'my-docs', 'my-timesheet', 'leave-application', 'company-policies', 'call-help'],
  nurse:           ['overview', 'patient-file', 'nurse-patient-detail', 'patient-chart', 'my-docs', 'my-reviews', 'my-trainings', 'my-complaints', 'call-help', 'leave-application', 'permission', 'resignation', 'my-timesheet', 'company-policies', 'bookings', 'live-tracking', 'patients', 'patient-360', 'pharmacy', 'equipment', 'lab-orders'],
  dietician:       ['overview', 'patient-file', 'patient-chart', 'pharmacy', 'equipment', 'my-docs', 'my-timesheet', 'leave-application', 'company-policies', 'call-help'],
  accountant:      ['overview', 'accounts', 'billing', 'pharmacy-reports', 'reports', 'analytics'],
  crm_executive:   ['overview', 'crm', 'reports', 'analytics'],
  pharmacy:        ['pharmacy-daily-report'],
  patient_family:  ['family-portal'],
};

test('ROLE_CONFIG snapshot: ONLY super_admin, admin, branch_manager, care_manager lost patient-file', () => {
  const rolesWithChangedNav = [];
  for (const [roleKey, beforeNav] of Object.entries(EXPECTED_NAV_BEFORE_MERGED_CHANGE)) {
    const afterNav = ROLE_CONFIG[roleKey]?.nav;
    assert.ok(Array.isArray(afterNav), `Missing ROLE_CONFIG.${roleKey}.nav`);
    if (isAdminMergedPatientFileRole(roleKey)) {
      rolesWithChangedNav.push(roleKey);
      assert.deepEqual(
        afterNav,
        beforeNav.filter((item) => item !== 'patient-file'),
        `Expected ${roleKey} nav to match baseline minus patient-file`
      );
      assert.equal(afterNav.includes('patient-file'), false);
    } else {
      assert.deepEqual(
        afterNav,
        beforeNav,
        `Non-admin role ${roleKey} nav MUST remain identical`
      );
    }
  }
  assert.deepEqual(rolesWithChangedNav, ['super_admin', 'admin', 'branch_manager', 'care_manager']);
});

test('resolvePageNavigationTarget redirects patient-file ONLY for the 4 admin roles', () => {
  for (const role of ['super_admin', 'admin', 'branch_manager', 'care_manager']) {
    const withId = resolvePageNavigationTarget({ page: 'patient-file', patientId: 42 }, role);
    assert.deepEqual(withId, {
      page: 'patient-file',
      patientId: 42,
      patientsTab: 'LONG_TERM',
      longTermFilePatientId: 42,
    }.page === 'patients' ? {} : {
      page: 'patients',
      patientId: 42,
      patientsTab: 'LONG_TERM',
      longTermFilePatientId: 42,
    });

    const withoutId = resolvePageNavigationTarget({ page: 'patient-file' }, role, { id: 99, care_type: 'LONG_TERM' });
    assert.equal(withoutId.page, 'patients');
    assert.equal(withoutId.patientsTab, 'LONG_TERM');
    assert.equal(withoutId.longTermFilePatientId, 99);
  }

  for (const role of ['doctor', 'nurse', 'physiotherapist']) {
    const untouched = resolvePageNavigationTarget({ page: 'patient-file', patientId: 42 }, role);
    assert.equal(untouched.page, 'patient-file');
    assert.equal(untouched.longTermFilePatientId, undefined);
  }
});

test('filterAndSortLongTermPatients excludes SHORT_TERM and puts recent patients first', () => {
  const patients = [
    { id: 1, full_name: 'Short Patient', mr_number: 'MR-01', care_type: 'SHORT_TERM', phone: '0300111' },
    { id: 2, full_name: 'Tariq Mahmood', mr_number: 'MR-02', care_type: 'LONG_TERM', phone: '0300222', area_city: 'F-7' },
    { id: 3, full_name: 'Saira Bano', mr_number: 'MR-03', care_type: 'LONG_TERM', phone: '0300333', area_city: 'G-10' },
    { id: 4, full_name: 'Ahmed Hassan', mr_number: 'MR-04', care_type: 'LONG_TERM', phone: '0300444', area_city: 'E-11' },
  ];

  const ordered = filterAndSortLongTermPatients(patients, '', [4, 2]);
  assert.deepEqual(ordered.map((p) => p.id), [4, 2, 3]);

  const searched = filterAndSortLongTermPatients(patients, 'f-7', [4, 2]);
  assert.deepEqual(searched.map((p) => p.id), [2]);

  const noShort = filterAndSortLongTermPatients(patients, 'Short');
  assert.equal(noShort.length, 0);
});

test('getStaffSheetActionVisibility enforces manage vs care_manager read-only permissions', () => {
  const activeNurse = { id: 1, role: 'nurse', is_active: true };
  const inactiveNurse = { id: 2, role: 'nurse', is_active: false };
  const accountant = { id: 3, role: 'accountant', is_active: true };

  // super_admin & admin: full management + Add Staff + Set stage + More menu
  for (const role of ['super_admin', 'admin']) {
    const v = getStaffSheetActionVisibility(role, activeNurse);
    assert.equal(v.canAssign, true);
    assert.equal(v.canView, true);
    assert.equal(v.canEdit, true);
    assert.equal(v.canDetails, true);
    assert.equal(v.canDetailsMutate, true);
    assert.equal(v.canAddStaff, true);
    assert.equal(v.canSetStage, true);
    assert.equal(v.canMoreMenu, true);

    assert.equal(getStaffSheetActionVisibility(role, inactiveNurse).canAssign, false);
    assert.equal(getStaffSheetActionVisibility(role, accountant).canAssign, false);
  }

  // branch_manager: can assign, edit, view, details; cannot Add Staff / Set stage / More menu
  const bm = getStaffSheetActionVisibility('branch_manager', activeNurse);
  assert.equal(bm.canAssign, true);
  assert.equal(bm.canEdit, true);
  assert.equal(bm.canAddStaff, false);
  assert.equal(bm.canSetStage, false);
  assert.equal(bm.canMoreMenu, false);

  // care_manager: read-only
  const cm = getStaffSheetActionVisibility('care_manager', activeNurse);
  assert.equal(cm.isReadOnly, true);
  assert.equal(cm.canAssign, false);
  assert.equal(cm.canView, true);
  assert.equal(cm.canEdit, false);
  assert.equal(cm.canDetails, true);
  assert.equal(cm.canDetailsMutate, false);
  assert.equal(cm.canAddStaff, false);
  assert.equal(cm.canSetStage, false);
  assert.equal(cm.canMoreMenu, false);
});

test('groupRowsForBulkAssign, buildUtf8BomCsv, and computePatientProfileCompleteness sanity', () => {
  const { batches } = groupRowsForBulkAssign(
    [
      { staffId: 1, patientId: 10, shiftKind: 'morning', period: '4_weeks', repeatDays: ['fri', 'mon'], startPreset: 'today' },
      { staffId: 2, patientId: 10, shiftKind: 'morning', period: '4_weeks', repeatDays: ['mon', 'fri'], startPreset: 'today' },
    ],
    { referenceIsoDate: '2026-12-11', maxStaffPerCall: 20 },
  );
  assert.equal(batches.length, 1);
  assert.deepEqual(batches[0].staffIds, [1, 2]);

  const csv = buildUtf8BomCsv(['Name', 'Phone'], [['Ali, Khan', '+92-300']]);
  assert.equal(csv.startsWith('\uFEFFName,Phone\r\n"Ali, Khan",+92-300'), true);

  assert.equal(computePatientProfileCompleteness({}), 0);
  assert.ok(computePatientProfileCompleteness({ admission_date: '2026-12-10', services_needed: 'Nursing' }) > 0);
});
