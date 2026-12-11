import assert from 'node:assert/strict';
import test from 'node:test';
import {
  groupStaffByRoleForSheet,
  getTomorrowIso,
  getNextMondayIso,
  resolveStartPresetDate,
  computeShiftRangeSelection,
  groupRowsForBulkAssign,
  escapeCsvCell,
  buildUtf8BomCsv,
} from '../staffSheetHelpers.js';

test('groupStaffByRoleForSheet orders clinical roles first then other roles', () => {
  const input = [
    { id: 1, role: 'accountant', full_name: 'Acc One' },
    { id: 2, role: 'dietician', full_name: 'Diet One' },
    { id: 3, role: 'nurse', full_name: 'Nurse One' },
    { id: 4, role: 'physiotherapist', full_name: 'Physio One' },
    { id: 5, role: 'doctor', full_name: 'Doc One' },
    { id: 6, role: 'psychologist', full_name: 'Psych One' },
    { id: 7, role: 'speech_therapist', full_name: 'Speech One' },
    { id: 8, role: 'nurse', full_name: 'Nurse Two' },
    { id: 9, role: 'delivery_rider', full_name: 'Rider One' },
  ];

  const allGroups = groupStaffByRoleForSheet(input, { clinicalOnly: false });
  assert.deepEqual(
    allGroups.map((g) => g.key),
    ['doctor', 'nurse', 'physio', 'speech', 'psychologist', 'dietician', 'accountant', 'delivery_rider'],
  );
  assert.equal(allGroups.find((g) => g.key === 'nurse').count, 2);

  const clinicalGroups = groupStaffByRoleForSheet(input, { clinicalOnly: true });
  assert.deepEqual(
    clinicalGroups.map((g) => g.key),
    ['doctor', 'nurse', 'physio', 'speech', 'psychologist', 'dietician'],
  );
});

test('getTomorrowIso, getNextMondayIso, and resolveStartPresetDate', () => {
  // 2026-12-10 is Thursday -> Tomorrow is 2026-12-11, Next Monday is 2026-12-14
  assert.equal(getTomorrowIso('2026-12-10'), '2026-12-11');
  assert.equal(getNextMondayIso('2026-12-10'), '2026-12-14');

  // 2026-12-13 is Sunday -> Next Monday is 2026-12-14
  assert.equal(getNextMondayIso('2026-12-13'), '2026-12-14');

  // 2026-12-14 is Monday -> Next Monday is strictly next week (2026-12-21)
  assert.equal(getNextMondayIso('2026-12-14'), '2026-12-21');

  assert.equal(resolveStartPresetDate('today', '2026-12-10'), '2026-12-10');
  assert.equal(resolveStartPresetDate('tomorrow', '2026-12-10'), '2026-12-11');
  assert.equal(resolveStartPresetDate('next_monday', '2026-12-10'), '2026-12-14');
  assert.equal(resolveStartPresetDate('pick_date', '2026-12-10', '2026-12-25'), '2026-12-25');
});

test('computeShiftRangeSelection selects and unselects contiguous range', () => {
  const ordered = [10, 20, 30, 40, 50];
  const sel = computeShiftRangeSelection(ordered, [10], 10, 40, true);
  assert.deepEqual(sel.sort((a, b) => a - b), [10, 20, 30, 40]);

  const unsel = computeShiftRangeSelection(ordered, sel, 30, 20, false);
  assert.deepEqual(unsel.sort((a, b) => a - b), [10, 40]);
});

test('groupRowsForBulkAssign groups identical (patient, shift, period, days, start) and splits >20', () => {
  const rows = [
    { staffId: 1, patientId: 100, shiftKind: 'morning', period: '4_weeks', repeatDays: ['wed', 'mon'], startPreset: 'today' },
    { staffId: 2, patientId: 100, shiftKind: 'morning', period: '4_weeks', repeatDays: ['mon', 'wed'], startPreset: 'today' },
    { staffId: 3, patientId: 100, shiftKind: 'night', period: '1_week', repeatDays: ['mon', 'wed'], startPreset: 'tomorrow' },
    { staffId: 4, patientId: 200, shiftKind: 'morning', period: '4_weeks', repeatDays: ['mon', 'wed'], startPreset: 'today' },
    { staffId: 5, patientId: null, shiftKind: 'morning', period: '1_week', repeatDays: ['mon'], startPreset: 'today' },
    { staffId: 6, patientId: 100, shiftKind: 'morning', period: '1_week', repeatDays: [], startPreset: 'today' },
  ];

  const { batches, invalidRows } = groupRowsForBulkAssign(rows, {
    referenceIsoDate: '2026-12-10',
    defaultPatientId: null,
    maxStaffPerCall: 20,
  });

  assert.equal(invalidRows.length, 2);
  assert.equal(invalidRows[0].code, 'patient_required');
  assert.equal(invalidRows[1].code, 'days_required');

  assert.equal(batches.length, 3);
  const firstBatch = batches[0];
  assert.deepEqual(firstBatch.staffIds, [1, 2]);
  assert.equal(firstBatch.patientId, 100);
  assert.equal(firstBatch.period, '4_weeks');
  assert.equal(firstBatch.startDate, '2026-12-10');
  assert.equal(firstBatch.resolvedEndDate, '2027-01-06');
  assert.deepEqual(firstBatch.repeatDays, ['mon', 'wed']);

  // Verify splitting when > 20 staff share identical settings
  const manyRows = Array.from({ length: 25 }, (_, i) => ({
    staffId: 100 + i,
    patientId: 555,
    shiftKind: '24h',
    period: '2_weeks',
    repeatDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
    startPreset: 'next_monday',
  }));
  const splitRes = groupRowsForBulkAssign(manyRows, {
    referenceIsoDate: '2026-12-10',
    maxStaffPerCall: 20,
  });
  assert.equal(splitRes.batches.length, 2);
  assert.equal(splitRes.batches[0].staffIds.length, 20);
  assert.equal(splitRes.batches[1].staffIds.length, 5);
});

test('buildUtf8BomCsv adds UTF-8 BOM and properly quotes commas, quotes, and newlines', () => {
  assert.equal(escapeCsvCell('plain'), 'plain');
  assert.equal(escapeCsvCell('Smith, Jr.'), '"Smith, Jr."');
  assert.equal(escapeCsvCell('She said "Hi"'), '"She said ""Hi"""');
  assert.equal(escapeCsvCell('Line 1\nLine 2'), '"Line 1\nLine 2"');

  const csv = buildUtf8BomCsv(
    ['Name', 'Role', 'Note'],
    [
      ['Dr. Ayesha, MD', 'Doctor', 'Senior "Lead"'],
      ['Nurse Bilal', 'Nurse', 'Clean'],
    ],
  );
  assert.equal(csv.startsWith('\uFEFF'), true);
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], 'Name,Role,Note');
  assert.equal(lines[1], '"Dr. Ayesha, MD",Doctor,"Senior ""Lead"""');
  assert.equal(lines[2], 'Nurse Bilal,Nurse,Clean');
});
