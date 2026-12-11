/**
 * Pure navigation & role-redirection helpers for Patient File + Long Term unification.
 * Admin-type roles (super_admin, admin, branch_manager, care_manager) open Patient Files
 * inside Patients > Long Term; all other roles keep their existing navigation untouched.
 */

export const ADMIN_MERGED_PATIENT_FILE_ROLES = [
  'super_admin',
  'admin',
  'branch_manager',
  'care_manager',
];

export function isAdminMergedPatientFileRole(role) {
  return ADMIN_MERGED_PATIENT_FILE_ROLES.includes(role);
}

/**
 * Resolves navigation targets cleanly so any navigation to 'patient-file'
 * for the four admin-type roles redirects to Patients > Long Term (with optional patient file open).
 */
export function resolvePageNavigationTarget(target = {}, role = null, selectedPatient = null) {
  const safeTarget = target && typeof target === 'object' ? { ...target } : { page: 'overview' };
  const requestedPage = safeTarget.page || 'overview';

  if (requestedPage === 'patient-file' && isAdminMergedPatientFileRole(role)) {
    const resolvedPatientId =
      safeTarget.patientId !== undefined
        ? safeTarget.patientId
        : safeTarget.id !== undefined
        ? safeTarget.id
        : selectedPatient?.care_type === 'LONG_TERM' || !selectedPatient?.care_type
        ? (selectedPatient?.id ?? null)
        : null;

    return {
      ...safeTarget,
      page: 'patients',
      patientsTab: 'LONG_TERM',
      longTermFilePatientId: resolvedPatientId,
    };
  }

  return safeTarget;
}
