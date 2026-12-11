import assert from 'node:assert/strict';
import test from 'node:test';
import {
  WEEKDAY_KEYS,
  computePeriodEndDate,
  resolvePeriodDateList,
  formatDutyPreview,
  checkBulkSelectionCap,
  normalizeClinicalRoleGroup,
  getLifecycleStageDisplay,
} from '../dutyScheduleHelpers.js';

test('computePeriodEndDate covers 1_week, 2_weeks, 3_weeks, 4_weeks, 1_month, and custom', () => {
  assert.equal(computePeriodEndDate('2026-12-10', '1_week'), '2026-12-16');
  assert.equal(computePeriodEndDate('2026-12-10', '2_weeks'), '2026-12-23');
  assert.equal(computePeriodEndDate('2026-12-10', '3_weeks'), '2026-12-30');
  assert.equal(computePeriodEndDate('2026-12-10', '4_weeks'), '2027-01-06');
  assert.equal(computePeriodEndDate('2026-12-10', '1_month'), '2027-01-08');
  assert.equal(computePeriodEndDate('2026-12-10', 'custom', '2026-12-15'), '2026-12-15');
});

test('resolvePeriodDateList filters weekdays and enforces 60-day cap', () => {
  const all7 = resolvePeriodDateList('2026-12-10', '1_week', WEEKDAY_KEYS);
  assert.equal(all7.dates.length, 7);
  assert.equal(all7.dates[0], '2026-12-10');
  assert.equal(all7.dates[6], '2026-12-16');
  assert.equal(all7.capped, false);

  const monWedFri = resolvePeriodDateList('2026-12-10', '1_week', ['mon', 'wed', 'fri']);
  assert.deepEqual(monWedFri.dates, ['2026-12-11', '2026-12-14', '2026-12-16']);

  const emptyDays = resolvePeriodDateList('2026-12-10', '1_week', []);
  assert.equal(emptyDays.dates.length, 0);
  assert.match(emptyDays.error, /at least one day/i);

  const capped = resolvePeriodDateList('2026-12-10', 'custom', WEEKDAY_KEYS, '2027-03-31', 60);
  assert.equal(capped.dates.length, 60);
  assert.equal(capped.capped, true);
});

test('formatDutyPreview produces expected human summary', () => {
  const txt = formatDutyPreview('2026-12-10', '1_week', WEEKDAY_KEYS, '', 'Morning');
  assert.equal(txt, 'Thu 10 Dec to Wed 16 Dec, 7 days, Morning');
});

test('checkBulkSelectionCap deduplicates and enforces max 20', () => {
  const ok = checkBulkSelectionCap([1, 2, 2, 3], 20);
  assert.equal(ok.allowed, true);
  assert.equal(ok.count, 3);
  assert.equal(ok.remaining, 17);

  const over = checkBulkSelectionCap(Array.from({ length: 21 }, (_, i) => i + 1), 20);
  assert.equal(over.allowed, false);
  assert.equal(over.count, 21);
  assert.match(over.message, /20/);
});

test('normalizeClinicalRoleGroup and getLifecycleStageDisplay', () => {
  assert.equal(normalizeClinicalRoleGroup('physiotherapist'), 'physio');
  assert.equal(normalizeClinicalRoleGroup('delivery_rider'), null);
  assert.equal(getLifecycleStageDisplay('trainee').label, 'Trainee');
  assert.equal(getLifecycleStageDisplay('probation').needsSupervisor, true);
  assert.equal(getLifecycleStageDisplay('active').label, 'Senior');
  assert.equal(getLifecycleStageDisplay(null).label, 'Not reviewed');
});
