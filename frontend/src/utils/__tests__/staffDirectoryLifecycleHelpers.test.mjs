import assert from 'node:assert/strict';
import test from 'node:test';
import {
  validateLoginCode,
  formatDocsCompleteness,
  getNextStageRequirements,
  filterDirectoryStaff,
} from '../staffDirectoryLifecycleHelpers.js';

test('validateLoginCode enforces lowercase, digits, dot, underscore, hyphen, 4..20 chars', () => {
  assert.equal(validateLoginCode('ayesha.khan_01').valid, true);
  assert.equal(validateLoginCode('rn-22').valid, true);
  assert.equal(validateLoginCode('abc').valid, false);
  assert.equal(validateLoginCode('a'.repeat(21)).valid, false);
  assert.equal(validateLoginCode('UpperCase').valid, false);
  assert.equal(validateLoginCode('bad space').valid, false);
  assert.equal(validateLoginCode('').valid, false);
});

test('formatDocsCompleteness formats x of y or dash when not applicable', () => {
  assert.deepEqual(formatDocsCompleteness({ docs_completed: 7, docs_required: 9 }), {
    completed: 7,
    required: 9,
    label: '7 of 9',
  });
  assert.equal(formatDocsCompleteness({ docs_completed: 0, docs_required: 0 }).label, '—');
});

test('getNextStageRequirements computes trainee->probation and probation->senior gates', () => {
  const reqs = [
    { id: 1, status: 'verified', requirement_type: { code: 'id_card_or_bform', label: 'ID card', kind: 'document', gate: 'trainee_to_probation', required_count: 1, max_count: 1 }, documents: [{ id: 10 }] },
    { id: 2, status: 'pending', requirement_type: { code: 'guardian_id', label: 'Guardian ID', kind: 'document', gate: 'trainee_to_probation', required_count: 1, max_count: 2 }, documents: [] },
    { id: 3, status: 'verified', requirement_type: { code: 'training_completion', label: 'Training completion', kind: 'assessment', gate: 'probation_to_active', required_count: 1 } },
    { id: 4, status: 'verified', requirement_type: { code: 'exam_clearance', label: 'Exam clearance', kind: 'assessment', gate: 'probation_to_active', required_count: 1 } },
    { id: 5, status: 'verified', requirement_type: { code: 'competency_check', label: 'Confidence check', kind: 'assessment', gate: 'probation_to_active', required_count: 1 } },
    { id: 6, status: 'pending', requirement_type: { code: 'feedback_management', label: 'Feedback from management', kind: 'feedback', gate: 'active_ongoing', required_count: 1 } },
  ];

  const tGate = getNextStageRequirements('trainee', reqs);
  assert.equal(tGate.nextStage, 'probation');
  assert.equal(tGate.metCount, 1);
  assert.equal(tGate.totalCount, 2);
  assert.equal(tGate.allMet, false);
  assert.deepEqual(tGate.missingLabels, ['Guardian ID']);

  // Probation gate does NOT require active_ongoing feedback
  const pGate = getNextStageRequirements('probation', reqs);
  assert.equal(pGate.nextStage, 'active');
  assert.equal(pGate.nextStageLabel, 'Senior');
  assert.equal(pGate.metCount, 3);
  assert.equal(pGate.totalCount, 3);
  assert.equal(pGate.allMet, true);
});

test('filterDirectoryStaff filters by role, stage, status, and login_code search', () => {
  const rows = [
    { id: 1, full_name: 'Ayesha Nurse', role: 'nurse', phone: '0300111', employee_id: 'EMP-1', login_code: 'ayesha.n', lifecycle_stage: 'trainee', is_active: true },
    { id: 2, full_name: 'Tariq Acc', role: 'accountant', phone: '0300222', employee_id: 'EMP-2', login_code: 'tariq.acc', lifecycle_stage: null, is_active: false },
  ];
  assert.equal(filterDirectoryStaff(rows, { role: 'accountant' }).length, 1);
  assert.equal(filterDirectoryStaff(rows, { stage: 'null' }).length, 1);
  assert.equal(filterDirectoryStaff(rows, { status: 'inactive' }).length, 1);
  assert.equal(filterDirectoryStaff(rows, { search: 'ayesha.n' }).length, 1);
});
