import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPatientInList,
  getUrlPatientId,
  shouldAutoFetchPatient,
  resolvePatientFileResponseState,
  getDirectoryEmptyMessage,
} from './patientDirectoryHelpers.js';

test('shouldAutoFetchPatient waits for listLoaded and blocks stale unassigned IDs for scoped clinicians', () => {
  assert.equal(
    shouldAutoFetchPatient({ patientId: 99, patientsList: [], listLoaded: false, isScopedClinician: true }),
    false
  );
  assert.equal(
    shouldAutoFetchPatient({ patientId: 99, patientsList: [], listLoaded: true, isScopedClinician: true }),
    false
  );
  assert.equal(
    shouldAutoFetchPatient({ patientId: 99, patientsList: [{ id: 99 }], listLoaded: true, isScopedClinician: true }),
    true
  );
  assert.equal(
    shouldAutoFetchPatient({
      patientId: 99,
      patientsList: [],
      listLoaded: true,
      isScopedClinician: true,
      explicitUrlPatientId: 99,
    }),
    true
  );
  assert.equal(isPatientInList('42', [{ id: 42 }]), true);
  assert.equal(getUrlPatientId('?patient_id=15'), 15);
  assert.equal(getUrlPatientId('?patient_id=abc'), null);
});

test('resolvePatientFileResponseState handles 404 stale vs URL, 403 locked, and 500/network errors', () => {
  const locked = resolvePatientFileResponseState({
    status: 403,
    errorData: { code: 'patient_file_locked', detail: 'Enter Duty PIN' },
  });
  assert.equal(locked.viewState, 'locked');
  assert.equal(locked.clearSelection, false);
  assert.equal(locked.lockReason, 'Enter Duty PIN');

  const stale404 = resolvePatientFileResponseState({ status: 404, isExplicitUrl: false });
  assert.equal(stale404.viewState, 'empty');
  assert.equal(stale404.clearSelection, true);
  assert.equal(stale404.stopRetrying, true);
  assert.equal(stale404.errorMessage, '');

  const url404 = resolvePatientFileResponseState({ status: 404, isExplicitUrl: true });
  assert.equal(url404.viewState, 'error');
  assert.equal(url404.clearSelection, true);
  assert.equal(url404.errorMessage, 'This patient is not assigned to you.');

  const server500 = resolvePatientFileResponseState({ status: 500 });
  assert.equal(server500.viewState, 'error');
  assert.equal(server500.clearSelection, false);
  assert.equal(server500.errorMessage, 'Failed to load patient file data.');

  const netErr = resolvePatientFileResponseState({ status: 0 });
  assert.equal(netErr.viewState, 'error');
  assert.equal(netErr.errorMessage, 'Network error while loading patient file.');
});

test('getDirectoryEmptyMessage returns friendly empty message when no patients assigned and search is empty', () => {
  assert.equal(
    getDirectoryEmptyMessage({ patientsList: [], listLoading: false, listSearch: '' }),
    'No patients assigned right now. Your admin assigns patients through your duty roster.'
  );
  assert.equal(
    getDirectoryEmptyMessage({ patientsList: [], listLoading: false, listSearch: 'Ali' }),
    'No patient records found matching your search or clinical assignments.'
  );
});

