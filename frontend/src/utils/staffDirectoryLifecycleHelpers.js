/**
 * Pure helpers for Staff Directory, Lifecycle completeness, next-stage requirements,
 * and Create ID login code validation. Framework-free for direct Node unit testing.
 */

export const ALL_STAFF_ROLE_OPTIONS = [
  { key: 'doctor', label: 'Doctor' },
  { key: 'nurse', label: 'Nurse' },
  { key: 'physio', label: 'Physiotherapist' },
  { key: 'speech', label: 'Speech Therapist' },
  { key: 'psychologist', label: 'Psychologist' },
  { key: 'dietician', label: 'Dietician' },
  { key: 'care_manager', label: 'Care Manager' },
  { key: 'branch_manager', label: 'Branch Manager' },
  { key: 'admin', label: 'Admin' },
  { key: 'super_admin', label: 'Super Admin' },
  { key: 'accountant', label: 'Accountant' },
  { key: 'crm_executive', label: 'CRM Executive' },
  { key: 'pharmacy', label: 'Pharmacy' },
  { key: 'lab_tech', label: 'Lab Technician' },
  { key: 'delivery_rider', label: 'Delivery Rider' },
];

export const LOGIN_CODE_REGEX = /^[a-z0-9._-]{4,20}$/;

/**
 * Validate a Create ID login code:
 * lowercase letters, digits, dot (.), underscore (_), hyphen (-), 4 to 20 chars.
 */
export function validateLoginCode(rawValue) {
  const value = String(rawValue || '').trim();
  if (!value) {
    return { valid: false, normalized: '', error: 'Login code is required.' };
  }
  if (value.length < 4 || value.length > 20) {
    return { valid: false, normalized: value, error: 'Login code must be 4 to 20 characters.' };
  }
  if (!LOGIN_CODE_REGEX.test(value)) {
    return {
      valid: false,
      normalized: value,
      error: 'Use only lowercase letters, digits, dot (.), underscore (_), or hyphen (-).',
    };
  }
  return { valid: true, normalized: value, error: '' };
}

/**
 * Format documents completeness for the staff member's current stage ("x of y").
 */
export function formatDocsCompleteness(staff) {
  if (!staff) return { completed: 0, required: 0, label: '—' };
  const required = Number(staff.docs_required || 0);
  const completed = Number(staff.docs_completed || 0);
  if (required <= 0) {
    return { completed: 0, required: 0, label: '—' };
  }
  return {
    completed,
    required,
    label: `${completed} of ${required}`,
  };
}

/**
 * Compute next-stage metadata and requirement met/missing list from an onboarding payload.
 */
export function getNextStageRequirements(lifecycleStage, requirements = []) {
  const stage = lifecycleStage || null;
  let nextStage = null;
  let nextStageLabel = '';
  let gate = null;

  if (stage === 'trainee') {
    nextStage = 'probation';
    nextStageLabel = 'Probation';
    gate = 'trainee_to_probation';
  } else if (stage === 'probation') {
    nextStage = 'active';
    nextStageLabel = 'Senior';
    gate = 'probation_to_active';
  } else {
    return {
      currentStage: stage,
      nextStage: null,
      nextStageLabel: '',
      gate: null,
      items: [],
      metCount: 0,
      totalCount: 0,
      allMet: false,
      missingLabels: [],
    };
  }

  const gateReqs = (requirements || []).filter(
    (r) => r?.requirement_type?.gate === gate && r?.requirement_type?.is_active !== false
  );

  const items = gateReqs.map((r) => {
    const rt = r.requirement_type || {};
    const docCount = Array.isArray(r.documents) ? r.documents.length : 0;
    const reqCount = Number(rt.required_count || 1);
    let met = false;
    if (r.status === 'waived') {
      met = true;
    } else if (r.status === 'verified') {
      met = rt.kind === 'document' && reqCount > 1 ? docCount >= reqCount : true;
    }
    return {
      id: r.id,
      code: rt.code || '',
      label: rt.label || '',
      kind: rt.kind || 'document',
      status: r.status || 'pending',
      met,
      docCount,
      requiredCount: reqCount,
      maxCount: rt.max_count || reqCount,
    };
  });

  const metCount = items.filter((i) => i.met).length;
  const missingLabels = items.filter((i) => !i.met).map((i) => i.label);

  return {
    currentStage: stage,
    nextStage,
    nextStageLabel,
    gate,
    items,
    metCount,
    totalCount: items.length,
    allMet: items.length > 0 && missingLabels.length === 0,
    missingLabels,
  };
}

/**
 * Filter staff directory rows by search, role, stage, and active/inactive status.
 */
export function filterDirectoryStaff(staffList = [], { search = '', role = 'all', stage = 'all', status = 'all' } = {}) {
  const q = String(search || '').trim().toLowerCase();
  return (staffList || []).filter((s) => {
    if (role !== 'all' && s.role !== role) return false;
    if (stage !== 'all') {
      if (stage === 'null') {
        if (s.lifecycle_stage != null && s.lifecycle_stage !== '') return false;
      } else if (s.lifecycle_stage !== stage) {
        return false;
      }
    }
    if (status === 'active' && !s.is_active) return false;
    if (status === 'inactive' && s.is_active) return false;
    if (q) {
      const hay = `${s.full_name || ''} ${s.phone || ''} ${s.employee_id || ''} ${s.login_code || s.username || ''} ${s.role_display || s.role || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}
