export function isPatientInList(patientId, patientsList) {
  if (!patientId || !Array.isArray(patientsList)) return false;
  const target = Number(patientId);
  return patientsList.some((p) => Number(p?.id) === target);
}

export function getUrlPatientId(searchString = '') {
  if (!searchString) return null;
  try {
    const params = new URLSearchParams(searchString);
    const raw = params.get('patient_id') || params.get('patient') || params.get('id');
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function shouldAutoFetchPatient({
  patientId,
  patientsList,
  listLoaded,
  isScopedClinician,
  explicitUrlPatientId = null,
}) {
  if (!patientId) return false;
  if (explicitUrlPatientId && Number(explicitUrlPatientId) === Number(patientId)) {
    return true;
  }
  if (!isScopedClinician) {
    return true;
  }
  if (!listLoaded) {
    return false;
  }
  return isPatientInList(patientId, patientsList);
}

export function resolvePatientFileResponseState({
  status,
  errorData = {},
  isExplicitUrl = false,
}) {
  if (status === 403 && errorData?.code === 'patient_file_locked') {
    return {
      viewState: 'locked',
      clearSelection: false,
      stopRetrying: true,
      lockReason: errorData?.detail || 'Patient file locked. Get the PIN from your admin or supervisor.',
      errorMessage: '',
    };
  }
  if (status === 403) {
    return {
      viewState: 'error',
      clearSelection: false,
      stopRetrying: true,
      lockReason: '',
      errorMessage: 'You do not have permission to access internal patient files.',
    };
  }
  if (status === 404) {
    return {
      viewState: isExplicitUrl ? 'error' : 'empty',
      clearSelection: true,
      stopRetrying: true,
      lockReason: '',
      errorMessage: isExplicitUrl ? 'This patient is not assigned to you.' : '',
    };
  }
  if (status >= 500 || status === 0) {
    return {
      viewState: 'error',
      clearSelection: false,
      stopRetrying: false,
      lockReason: '',
      errorMessage: status === 0 ? 'Network error while loading patient file.' : 'Failed to load patient file data.',
    };
  }
  return {
    viewState: 'error',
    clearSelection: false,
    stopRetrying: false,
    lockReason: '',
    errorMessage: 'Failed to load patient file data.',
  };
}

export function getDirectoryEmptyMessage({ patientsList, listLoading, listSearch }) {
  if (listLoading) {
    return 'Loading assigned patient records...';
  }
  if ((!patientsList || patientsList.length === 0) && !String(listSearch || '').trim()) {
    return 'No patients assigned right now. Your admin assigns patients through your duty roster.';
  }
  return 'No patient records found matching your search or clinical assignments.';
}

