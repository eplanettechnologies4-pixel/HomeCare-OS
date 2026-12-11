import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  User, Phone, MapPin, Heart, AlertTriangle, Upload, X, CheckCircle,
  Shield, FileText, Clock, Stethoscope, HeartPulse, CreditCard, FileCheck,
  RefreshCw, KeyRound, Copy, UserCheck, Car, XCircle
} from 'lucide-react';
import useStore from '../store/useStore';
import { apiFetch } from '../services/api';
import LocationPicker from './LocationPicker';
import ScheduleDutyModal from './ScheduleDutyModal';
import { SERVICE_CATEGORIES, getItemsByCategory, findCatalogItem, PHARMACY_REQUIREMENTS_NOTE } from '../data/serviceCatalog';

// ── Utility: generate a slug username from a full name ────────────────────
function slugUsername(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .join('.')
    .slice(0, 20) || 'patient';
}

export default function AddPatientModal({ onClose, initialCareType = 'SHORT_TERM' }) {
  const isLongTermDefault = initialCareType === 'LONG_TERM';
  const patients                  = useStore((s) => s.patients);
  const staff                     = useStore((s) => s.staff);
  const catalog                   = useStore((s) => s.catalog);
  const fetchStaff                = useStore((s) => s.fetchStaff);
  const fetchPatients             = useStore((s) => s.fetchPatients);
  const fetchCatalog              = useStore((s) => s.fetchCatalog);
  const createPatient             = useStore((s) => s.createPatient);
  const createBooking             = useStore((s) => s.createBooking);
  const createPatientPortalUser   = useStore((s) => s.createPatientPortalUser);
  const setSelectedPatient        = useStore((s) => s.setSelectedPatient);
  const setActivePage             = useStore((s) => s.setActivePage);
  const navigateWithTarget        = useStore((s) => s.navigateWithTarget);

  useEffect(() => {
    fetchStaff();
    fetchPatients();
    fetchCatalog();
  }, [fetchStaff, fetchPatients, fetchCatalog]);

  const careManagers = staff.filter(s => s.is_active && ['care_manager', 'doctor', 'branch_manager', 'admin'].includes(s.role));
  const supervisors = staff.filter(s => s.is_active && ['admin', 'care_manager', 'doctor', 'nurse'].includes(s.role));
  const drivers = staff.filter(s => s.is_active && s.role === 'delivery_rider');

  // Full Standardized Intake State
  const [form, setForm] = useState({
    // Demographics & Location
    patient_name: '',
    patient_age: '',
    patient_dob: '',
    gender: 'M',
    national_id: '',
    phone: '',
    email: '',
    address: '',
    area_city: '',
    latitude: 33.5700,
    longitude: 73.1500,
    emergency_contact_name: '',
    emergency_contact_phone: '',
    emergency_contact_relation: '',
    blood_type: 'O+',

    // Clinical Intake
    diagnosis: '',
    allergies: 'NKDA',
    has_prescription: true,
    consult_doctor_needed: false,
    prescription_name: '',

    // Admission & Team Defaults (Long Term)
    admission_date: isLongTermDefault ? new Date().toISOString().split('T')[0] : '',
    expected_end_date: '',
    nurses_needed: '',
    required_shift: isLongTermDefault ? 'morning' : '',
    services_needed: '',
    default_supervisor_id: '',
    default_driver_id: '',
    default_transport_mode: 'none',

    // Required Service, Shift & Payment
    service_type: isLongTermDefault ? 'long_term' : 'doctors',
    care_type: initialCareType || 'SHORT_TERM',
    requested_item: isLongTermDefault ? 'Per month - 8h - Registered Nurse (RN)' : 'Online Specialist',
    service_mode: isLongTermDefault ? '' : 'online',
    provider_level: isLongTermDefault ? '' : 'specialist',
    shift_role: isLongTermDefault ? 'rn' : '',
    rental_period: '',
    delivery_charge: '',
    estimated_price: isLongTermDefault ? null : 3500,
    scheduled_time: '',
    shift_duration: isLongTermDefault ? '8_hours' : '4_hours',
    shift_frequency: isLongTermDefault ? 'monthly' : 'once',
    payment_method: 'cash_on_delivery',
    amount: isLongTermDefault ? '' : '3500',
    care_manager_id: '',

    // Optional Preferences
    gender_preference: 'any',
    consultant_name: '',
    consultant_details: '',
    notes: '',
  });

  const [prescriptionFile, setPrescriptionFile]         = useState(null);
  const [prescriptionPreview, setPrescriptionPreview]   = useState(null);
  const [validationError, setValidationError]           = useState('');
  const [duplicateWarning, setDuplicateWarning]         = useState('');
  const [isSubmitting, setIsSubmitting]                 = useState(false);
  const [includeInitialBooking, setIncludeInitialBooking] = useState(false);
  const [showScheduleDuty, setShowScheduleDuty]         = useState(false);

  // ── Portal Credentials State (server generates password via secrets) ───────
  const [portalForm, setPortalForm] = useState({
    create_portal_account: true,
    portal_username: '',
    copied: false,
  });
  const [createdPatientForNav, setCreatedPatientForNav] = useState(null);
  const [stepReport, setStepReport]                     = useState(null);
  const [retryingStep, setRetryingStep]                 = useState('');

  const isLongTerm = (form.care_type || 'SHORT_TERM') === 'LONG_TERM';

  // Profile completeness percentage across optional admission fields
  const completenessPct = useMemo(() => {
    const optionalChecks = isLongTerm
      ? [
          Boolean(form.patient_dob || form.patient_age),
          Boolean(form.national_id.trim()),
          Boolean(form.email.trim()),
          Boolean(form.area_city.trim()),
          Boolean(form.emergency_contact_name.trim()),
          Boolean(form.emergency_contact_phone.trim()),
          Boolean(form.emergency_contact_relation.trim()),
          Boolean(form.admission_date),
          Boolean(form.expected_end_date),
          Boolean(form.consultant_name.trim()),
          Boolean(form.nurses_needed),
          Boolean(form.required_shift),
          Boolean(form.care_manager_id),
          Boolean(form.default_supervisor_id),
          Boolean(form.default_driver_id || (form.default_transport_mode && form.default_transport_mode !== 'none')),
          Boolean(form.notes.trim()),
          Boolean(prescriptionFile),
        ]
      : [
          Boolean(form.patient_dob || form.patient_age),
          Boolean(form.national_id.trim()),
          Boolean(form.email.trim()),
          Boolean(form.area_city.trim()),
          Boolean(form.diagnosis.trim()),
          Boolean(form.emergency_contact_name.trim()),
          Boolean(form.emergency_contact_phone.trim()),
          Boolean(form.emergency_contact_relation.trim()),
          Boolean(form.notes.trim()),
          Boolean(prescriptionFile),
        ];
    const filled = optionalChecks.filter(Boolean).length;
    return Math.round((filled / optionalChecks.length) * 100);
  }, [form, isLongTerm, prescriptionFile]);

  // Auto-generate username from patient name
  useEffect(() => {
    if (form.patient_name?.length > 2) {
      setPortalForm((prev) => ({ ...prev, portal_username: slugUsername(form.patient_name) }));
    }
  }, [form.patient_name]);

  const set = (key, val) => {
    setForm(prev => {
      const next = { ...prev, [key]: val };

      // Two-way sync for Age and Date of Birth
      if (key === 'patient_age' && val) {
        const year = new Date().getFullYear() - Number(val);
        next.patient_dob = `${year}-01-01`;
      } else if (key === 'patient_dob' && val) {
        const birthYear = new Date(val).getFullYear();
        if (!isNaN(birthYear)) {
          next.patient_age = Math.max(0, new Date().getFullYear() - birthYear);
        }
      }
      return next;
    });

    // Live Duplicate Check on Name / Phone
    if (key === 'patient_name' || key === 'phone') {
      const nameMatch = key === 'patient_name' ? val.toLowerCase() : form.patient_name.toLowerCase();
      const phoneMatch = key === 'phone' ? val : form.phone;
      if (nameMatch.length > 3) {
        const existing = patients.find(p =>
          p.full_name?.toLowerCase() === nameMatch ||
          (phoneMatch.length > 8 && p.phone === phoneMatch)
        );
        if (existing) {
          setDuplicateWarning(`Warning: Patient "${existing.full_name}" (${existing.mr_number}) already exists with phone ${existing.phone}.`);
        } else {
          setDuplicateWarning('');
        }
      } else {
        setDuplicateWarning('');
      }
    }
  };

  const handleCategoryChange = (catId) => {
    const items = getItemsByCategory(catId, catalog);
    let firstItem = items[0] || null;
    let autoAmount = '';
    let estPrice = null;
    let mode = '';
    let level = '';
    let role = '';
    let period = '';
    let duration = form.shift_duration;
    let pkgType = form.package_type || 'per_month';

    if (catId === 'long_term') {
      pkgType = 'per_month';
      duration = '8_hours';
      role = 'rn';
      firstItem = findCatalogItem('long_term', 'Per month - 8h - Registered Nurse (RN)', catalog) || firstItem;
    }

    if (firstItem) {
      if (firstItem.price_min != null && firstItem.price_min === firstItem.price_max) {
        autoAmount = String(firstItem.price_min);
        estPrice = firstItem.price_min;
      }
      mode = firstItem.service_mode || (catId === 'doctors' ? 'online' : '');
      level = firstItem.provider_level || (catId === 'doctors' ? 'specialist' : '');
      if (catId !== 'long_term') role = firstItem.shift_role || '';
      period = firstItem.rental_period || (catId === 'equipment_rental' ? 'monthly' : '');
      if (firstItem.shift_duration && catId !== 'long_term') duration = firstItem.shift_duration;
    }

    setForm(f => ({
      ...f,
      service_type: catId,
      care_type: catId === 'long_term' ? 'LONG_TERM' : 'SHORT_TERM',
      package_type: pkgType,
      requested_item: firstItem ? firstItem.name : '',
      service_mode: mode,
      provider_level: level,
      shift_role: role,
      rental_period: period,
      shift_duration: duration,
      estimated_price: estPrice,
      amount: autoAmount,
    }));
  };

  const handleItemChange = (itemName) => {
    const item = findCatalogItem(form.service_type, itemName, catalog);
    let autoAmount = '';
    let estPrice = null;
    let mode = form.service_mode;
    let level = form.provider_level;
    let role = form.shift_role;
    let period = form.rental_period;
    let duration = form.shift_duration;
    let pkgType = form.package_type || 'per_month';

    if (item) {
      if (item.price_min != null && item.price_min === item.price_max) {
        autoAmount = String(item.price_min);
        estPrice = item.price_min;
      } else {
        autoAmount = '';
        estPrice = item.price_min || null;
      }
      if (item.service_mode) mode = item.service_mode;
      if (item.provider_level) level = item.provider_level;
      if (item.shift_role) role = item.shift_role;
      if (item.rental_period) period = item.rental_period;
      if (item.shift_duration) duration = item.shift_duration;
      if (item.package_type) pkgType = item.package_type;
      else if (itemName.startsWith('Per shift')) pkgType = 'per_shift';
      else if (itemName.startsWith('Per month')) pkgType = 'per_month';
    }

    setForm(f => ({
      ...f,
      requested_item: itemName,
      package_type: pkgType,
      service_mode: mode,
      provider_level: level,
      shift_role: role,
      rental_period: period,
      shift_duration: duration,
      estimated_price: estPrice,
      amount: autoAmount,
    }));
  };

  const handleDoctorFieldChange = (newMode, newLevel) => {
    let matchName = form.requested_item;
    if (form.requested_item !== 'Follow-up') {
      if (newMode === 'online' && newLevel === 'specialist') matchName = 'Online Specialist';
      else if (newMode === 'online' && newLevel === 'medical_officer') matchName = 'Online Medical Officer';
      else if (newMode === 'home' && newLevel === 'specialist') matchName = 'Home visit Specialist';
      else if (newMode === 'home' && newLevel === 'medical_officer') matchName = 'Home visit Medical Officer';
    }
    const item = findCatalogItem('doctors', matchName);
    setForm(f => ({
      ...f,
      service_mode: newMode,
      provider_level: newLevel,
      requested_item: matchName,
      estimated_price: item && item.price_min != null && item.price_min === item.price_max ? item.price_min : null,
      amount: item && item.price_min != null && item.price_min === item.price_max ? String(item.price_min) : '',
    }));
  };

  const handleNursingLongTermFieldChange = (newPkgType, newDuration, newRole) => {
    let role = newRole;
    // Auto-adjust not-offered combinations
    if (newDuration === '8_hours' && role === 'attendant') {
      role = 'rn';
    } else if (newDuration === '24_hours' && role === 'rn') {
      role = 'assistant';
    }
    const pkgPrefix = newPkgType === 'per_shift' ? 'Per shift' : 'Per month';
    const durPrefix = newDuration === '8_hours' ? '8h' : newDuration === '12_hours' ? '12h' : '24h';
    const roleName = role === 'rn' ? 'Registered Nurse (RN)' : (role === 'assistant' ? 'Nursing Assistant' : 'Nursing Attendant');
    const candidateName = `${pkgPrefix} - ${durPrefix} - ${roleName}`;
    const item = findCatalogItem('long_term', candidateName, catalog);
    setForm(f => ({
      ...f,
      package_type: newPkgType,
      shift_duration: newDuration,
      shift_role: role,
      requested_item: item ? candidateName : f.requested_item,
      estimated_price: item?.price_min ?? null,
      amount: item?.price_min ? String(item.price_min) : f.amount,
    }));
  };

  const handleUseCurrentGps = () => {
    setForm(f => ({
      ...f,
      latitude: 33.5762,
      longitude: 73.1485,
      address: f.address ? f.address : 'PWD Housing Scheme, Sector O-9, Islamabad'
    }));
  };

  const uploadPrescriptionDocument = async (patientId) => {
    if (!prescriptionFile) return { status: 'skipped' };
    try {
      const fd = new FormData();
      fd.append('title', `Prescription — ${form.patient_name.trim() || `Patient #${patientId}`}`);
      fd.append('file', prescriptionFile);
      fd.append('category', 'Prescription');
      fd.append('owner_type', 'patient');
      fd.append('patient', String(patientId));
      const res = await apiFetch('/documents/', { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        return { status: 'success', data };
      }
      const errMsg = data.detail || data.error || data.file?.[0] || `Upload failed (${res.status})`;
      return { status: 'failed', error: errMsg };
    } catch (err) {
      return { status: 'failed', error: err?.message || 'Network error uploading prescription.' };
    }
  };

  const buildBookingPayload = (patientId, careType) => {
    const selectedCm = careManagers.find((cm) => String(cm.id) === String(form.care_manager_id));
    const amt = Number(form.amount) || 2500;
    const paid = form.payment_method === 'advance' ? amt : 0;
    return {
      patient_id: Number(patientId),
      service_type: form.service_type || (careType === 'LONG_TERM' ? 'long_term' : 'short_service'),
      care_type: careType,
      requested_item: form.requested_item || '',
      service_mode: form.service_mode || '',
      provider_level: form.provider_level || '',
      shift_role: form.shift_role || '',
      rental_period: form.rental_period || '',
      estimated_price: form.estimated_price !== null && form.estimated_price !== undefined ? Number(form.estimated_price) : null,
      scheduled_time: form.scheduled_time ? new Date(form.scheduled_time).toISOString() : new Date().toISOString(),
      shift_duration: form.shift_duration || '4_hours',
      shift_frequency: form.shift_frequency || 'once',
      payment_method: form.payment_method || 'cash_on_delivery',
      status: 'pending',
      payment_status: form.payment_method === 'advance' ? 'advance' : 'pending',
      address: form.address,
      latitude: form.latitude,
      longitude: form.longitude,
      patient_dob: form.patient_dob || null,
      patient_age: form.patient_age ? Number(form.patient_age) : null,
      emergency_contact_name: form.emergency_contact_name || '',
      emergency_contact_phone: form.emergency_contact_phone || '',
      email: form.email || '',
      diagnosis: form.diagnosis || '',
      allergies: (form.allergies || '').trim() || 'NKDA',
      has_prescription: !!form.has_prescription,
      consult_doctor_needed: !!form.consult_doctor_needed,
      gender_preference: form.gender_preference || 'any',
      consultant_name: form.consultant_name || '',
      consultant_details: form.consultant_details || '',
      notes: form.delivery_charge ? `${form.notes || ''} [Delivery Charge: PKR ${form.delivery_charge}]`.trim() : (form.notes || ''),
      amount: amt,
      amount_paid: paid,
      care_manager_name: selectedCm?.full_name || 'Unassigned',
    };
  };

  const handleRetryStep = async (stepKey) => {
    if (!stepReport?.patient) return;
    const pid = stepReport.patient.id;
    const careType = stepReport.patient.care_type || form.care_type || 'SHORT_TERM';
    setRetryingStep(stepKey);
    try {
      if (stepKey === 'prescription') {
        const res = await uploadPrescriptionDocument(pid);
        setStepReport((prev) => ({ ...prev, prescription: res }));
      } else if (stepKey === 'booking') {
        const bRes = await createBooking(buildBookingPayload(pid, careType));
        setStepReport((prev) => ({
          ...prev,
          booking: bRes.success
            ? { status: 'success', data: bRes.data }
            : { status: 'failed', error: bRes.error || 'Could not create initial booking.' },
        }));
      } else if (stepKey === 'portal') {
        const uRes = await createPatientPortalUser(pid, portalForm.portal_username.trim() || undefined);
        setStepReport((prev) => ({
          ...prev,
          portal: uRes.success
            ? { status: 'success', data: uRes.data }
            : { status: 'failed', error: uRes.error || 'Could not create family portal account.' },
        }));
      }
    } finally {
      setRetryingStep('');
    }
  };

  const handleSubmit = async (e) => {
    if (e?.preventDefault) e.preventDefault();
    const goToStaffDuties = Boolean(e?.goToStaffDuties || e?.scheduleAfterSave);
    setValidationError('');

    const effCareType = form.care_type || 'SHORT_TERM';

    // Required to save: full name, phone, address, care type; diagnosis required only for LONG_TERM. Age/DOB optional.
    if (!form.patient_name.trim()) {
      setValidationError('Patient Full Name is required.');
      return;
    }
    if (!form.phone.trim()) {
      setValidationError('Patient Contact Number is required.');
      return;
    }
    if (!form.address.trim()) {
      setValidationError('Home Address is required.');
      return;
    }
    if (!effCareType) {
      setValidationError('Service Classification (Care Type) is required.');
      return;
    }
    if (effCareType === 'LONG_TERM' && !form.diagnosis.trim()) {
      setValidationError('Diagnosis or Medical Condition is required for Long Term patients.');
      return;
    }
    if (includeInitialBooking && !form.scheduled_time) {
      setValidationError('Start Date and Time is required when creating an initial service booking.');
      return;
    }

    setIsSubmitting(true);

    try {
      const nameParts = form.patient_name.trim().split(/\s+/);
      const first_name = nameParts[0] || 'Unknown';
      const last_name = nameParts.slice(1).join(' ') || '.';

      // 1. Create Patient Record in EMR
      const patientPayload = {
        first_name,
        last_name,
        date_of_birth: form.patient_dob || null,
        gender: form.gender || 'M',
        national_id: form.national_id.trim(),
        phone: form.phone.trim(),
        email: form.email.trim() || '',
        address: form.address.trim(),
        area_city: form.area_city.trim(),
        latitude: parseFloat(form.latitude) || 33.57,
        longitude: parseFloat(form.longitude) || 73.15,
        primary_diagnosis: form.diagnosis.trim(),
        allergies: (form.allergies || '').trim() || 'NKDA',
        blood_type: form.blood_type || '',
        emergency_contact_name: (form.emergency_contact_name || '').trim(),
        emergency_contact_phone: (form.emergency_contact_phone || '').trim(),
        emergency_contact_relation: (form.emergency_contact_relation || '').trim(),
        assigned_care_manager: form.care_manager_id ? Number(form.care_manager_id) : null,
        care_type: effCareType,
        staff_gender_preference: form.gender_preference || 'any',
        special_instructions: form.notes.trim(),
        is_active: true,
      };

      if (effCareType === 'LONG_TERM') {
        patientPayload.admission_date = form.admission_date || null;
        patientPayload.expected_end_date = form.expected_end_date || null;
        patientPayload.referring_doctor = form.consultant_name.trim();
        patientPayload.referring_doctor_details = form.consultant_details.trim();
        patientPayload.nurses_needed = form.nurses_needed ? Number(form.nurses_needed) : null;
        patientPayload.required_shift = form.required_shift || null;
        patientPayload.services_needed = (form.services_needed || '').trim();
        patientPayload.default_supervisor = form.default_supervisor_id ? Number(form.default_supervisor_id) : null;
        patientPayload.default_driver = form.default_driver_id ? Number(form.default_driver_id) : null;
        patientPayload.default_transport_mode = form.default_transport_mode || 'none';
      }

      const pRes = await createPatient(patientPayload);
      if (!pRes.success || !pRes.data) {
        setIsSubmitting(false);
        setValidationError(pRes.error || 'Could not save patient record. Please check required fields.');
        return;
      }

      const createdPatient = pRes.data;
      const patientId = createdPatient.id;

      // 2. Upload Prescription Document (if file chosen)
      let prescriptionResult = { status: 'skipped' };
      if (form.has_prescription && prescriptionFile) {
        prescriptionResult = await uploadPrescriptionDocument(patientId);
      }

      // 3. Optional Initial Booking
      let bookingResult = { status: 'skipped' };
      if (includeInitialBooking) {
        const bRes = await createBooking(buildBookingPayload(patientId, effCareType));
        bookingResult = bRes.success
          ? { status: 'success', data: bRes.data }
          : { status: 'failed', error: bRes.error || 'Could not create initial booking.' };
      }

      // 4. Family Portal Account (server-generated password via secrets)
      let portalResult = { status: 'skipped' };
      if (portalForm.create_portal_account) {
        const uRes = await createPatientPortalUser(patientId, portalForm.portal_username.trim() || undefined);
        portalResult = uRes.success
          ? { status: 'success', data: uRes.data }
          : { status: 'failed', error: uRes.error || 'Could not create family portal account.' };
      }

      setIsSubmitting(false);
      setCreatedPatientForNav(createdPatient);

      const anyFailed = [prescriptionResult, bookingResult, portalResult].some((r) => r.status === 'failed');
      const hasPortalSuccess = portalResult.status === 'success';

      if (!anyFailed && !hasPortalSuccess && goToStaffDuties) {
        if (onClose) onClose();
        setSelectedPatient(createdPatient);
        navigateWithTarget({ page: 'staff-duties', dutyPatientId: createdPatient.id, staffDutiesTab: 'assign' });
        return;
      }

      setStepReport({
        patient: createdPatient,
        goToStaffDuties,
        patientStep: { status: 'success' },
        prescription: prescriptionResult,
        booking: bookingResult,
        portal: portalResult,
      });
    } catch (err) {
      setIsSubmitting(false);
      setValidationError(err.message || 'Error onboarding patient. Please check your network.');
    }
  };

  // ── Step-by-Step Save Results & One-Time Portal Credentials Modal ─────────
  if (stepReport) {
    const anyFailed = [stepReport.prescription, stepReport.booking, stepReport.portal].some((r) => r?.status === 'failed');
    const portalData = stepReport.portal?.status === 'success' ? stepReport.portal.data : null;

    const renderStepRow = (label, stepObj, retryKey) => {
      if (!stepObj || stepObj.status === 'skipped') return null;
      const ok = stepObj.status === 'success';
      return (
        <div
          key={retryKey}
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
            padding: '10px 12px', borderRadius: 8,
            background: ok ? '#f0fdf4' : '#fef2f2',
            border: `1px solid ${ok ? '#86efac' : '#fca5a5'}`,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, flex: 1 }}>
            {ok ? (
              <CheckCircle size={16} style={{ color: '#16a34a', marginTop: 1, flexShrink: 0 }} />
            ) : (
              <XCircle size={16} style={{ color: '#dc2626', marginTop: 1, flexShrink: 0 }} />
            )}
            <div style={{ fontSize: '0.84rem' }}>
              <div style={{ fontWeight: 700, color: ok ? '#14532d' : '#991b1b' }}>
                {label}: {ok ? 'Saved' : 'Failed'}
              </div>
              {!ok && stepObj.error && (
                <div style={{ fontSize: '0.76rem', color: '#b91c1c', marginTop: 2 }}>{stepObj.error}</div>
              )}
            </div>
          </div>
          {!ok && retryKey && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={retryingStep === retryKey}
              onClick={() => handleRetryStep(retryKey)}
              style={{ borderColor: '#dc2626', color: '#dc2626', flexShrink: 0 }}
            >
              <RefreshCw size={12} /> {retryingStep === retryKey ? 'Retrying…' : 'Retry'}
            </button>
          )}
        </div>
      );
    };

    return (
      <div className="modal-backdrop">
        <div className="modal" style={{ width: 520 }}>
          <div
            className="modal-header"
            style={{
              background: anyFailed ? 'linear-gradient(135deg, #b45309, #92400e)' : 'linear-gradient(135deg, #0f766e, #115e59)',
              color: 'white',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {anyFailed ? <AlertTriangle size={20} style={{ color: '#fde68a' }} /> : <CheckCircle size={20} style={{ color: '#86efac' }} />}
              <div>
                <h3 style={{ margin: 0, color: 'white', fontFamily: 'var(--font-heading)' }}>
                  {anyFailed ? 'Patient Saved — Some Steps Failed' : 'Patient Registered Successfully'}
                </h3>
                <div style={{ fontSize: '0.75rem', opacity: 0.85 }}>
                  {stepReport.patient.full_name} ({stepReport.patient.mr_number})
                </div>
              </div>
            </div>
          </div>

          <div className="modal-body" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {renderStepRow('Patient Record', stepReport.patientStep, null)}
            {renderStepRow('Prescription Upload', stepReport.prescription, 'prescription')}
            {renderStepRow('Initial Service Booking', stepReport.booking, 'booking')}
            {renderStepRow('Family Portal Account', stepReport.portal, 'portal')}

            {portalData && (
              <div style={{ background: '#f0fdf4', border: '1.5px solid #86efac', borderRadius: 10, padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 12, marginTop: 4 }}>
                <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#065f46' }}>
                  One-Time Family Portal Credentials (Generated by Server)
                </div>
                <div>
                  <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#15803d', textTransform: 'uppercase', marginBottom: 4 }}>Username</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div style={{ flex: 1, fontFamily: 'var(--font-mono)', fontSize: '1rem', fontWeight: 800, color: '#065f46', background: 'white', padding: '6px 10px', borderRadius: 6, border: '1px solid #d1fae5' }}>
                      {portalData.username}
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => navigator.clipboard?.writeText(portalData.username)}
                      title="Copy username"
                    >
                      <Copy size={14} />
                    </button>
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#15803d', textTransform: 'uppercase', marginBottom: 4 }}>Temporary Password</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div style={{ flex: 1, fontFamily: 'var(--font-mono)', fontSize: '1rem', fontWeight: 800, color: '#065f46', background: 'white', padding: '6px 10px', borderRadius: 6, border: '1px solid #d1fae5' }}>
                      {portalData.password}
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => navigator.clipboard?.writeText(portalData.password)}
                      title="Copy password"
                    >
                      <Copy size={14} />
                    </button>
                  </div>
                </div>
                <div style={{ fontSize: '0.76rem', color: '#475569', display: 'flex', alignItems: 'flex-start', gap: 6 }}>
                  <AlertTriangle size={13} style={{ flexShrink: 0, color: '#f59e0b', marginTop: 2 }} />
                  <span>
                    Shown <strong>only once</strong>. The family user will be required to change this temporary password at first login.
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="modal-footer" style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                const pat = stepReport.patient;
                setStepReport(null);
                if (onClose) onClose();
                setSelectedPatient(pat);
                navigateWithTarget({ page: 'staff-duties', dutyPatientId: pat?.id, staffDutiesTab: 'assign' });
              }}
            >
              Next: Assign Staff Duties →
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => {
                const pat = stepReport.patient;
                setStepReport(null);
                if (onClose) onClose();
                setSelectedPatient(pat);
                navigateWithTarget({
                  page: pat?.care_type === 'LONG_TERM' ? 'patient-file' : 'patients',
                  patientsTab: pat?.care_type || 'SHORT_TERM',
                });
              }}
            >
              <UserCheck size={15} /> Done — View Patient
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && !isSubmitting && onClose()}>
      <div className="modal" style={{ width: 780, maxHeight: '92vh', display: 'flex', flexDirection: 'column' }}>
        
        {/* Header */}
        <div className="modal-header" style={{ paddingBottom: 12 }}>
          <div>
            <div style={{ display: 'inline-block', fontSize: '0.7rem', fontWeight: 800, color: '#6D28D9', background: '#F5F3FF', border: '1px solid #DDD6FE', padding: '2px 8px', borderRadius: 999, marginBottom: 4 }}>
              STEP 1 OF 2 · PATIENT REGISTRATION → NEXT: STAFF DUTIES
            </div>
            <h2 style={{ fontFamily: 'var(--font-heading)', fontSize: '1.2rem', margin: 0, color: 'var(--teal-800)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Stethoscope size={20} style={{ color: 'var(--teal-600)' }} />
              Add Patient
            </h2>
            <div style={{ fontSize: '0.78rem', color: 'var(--status-grey)', marginTop: 2 }}>
              Register patient details & classification first, then assign Staff, Care Manager & Transport in Staff Duties.
            </div>
            {/* Profile Completeness Indicator */}
            <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ flex: 1, maxWidth: 220, height: 6, background: '#E2E8F0', borderRadius: 999, overflow: 'hidden' }}>
                <div style={{ width: `${completenessPct}%`, height: '100%', background: completenessPct >= 70 ? '#0D9488' : '#7C3AED', transition: 'width 0.2s ease' }} />
              </div>
              <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>
                Profile completeness: {completenessPct}%
              </span>
            </div>
          </div>
          <button className="btn btn-ghost btn-icon" onClick={onClose} disabled={isSubmitting}><X size={16} /></button>
        </div>

        {/* Validation Alert */}
        {validationError && (
          <div style={{ margin: '0 24px 10px', background: '#fef2f2', border: '1px solid #f87171', color: '#b91c1c', borderRadius: 6, padding: '8px 14px', fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={16} style={{ flexShrink: 0 }} />
            <span>{validationError}</span>
          </div>
        )}

        {/* Duplicate Warning Alert */}
        {duplicateWarning && (
          <div style={{ margin: '0 24px 10px', background: '#fffbeb', border: '1px solid #f59e0b', color: '#92400e', borderRadius: 6, padding: '8px 14px', fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={16} style={{ flexShrink: 0 }} />
            <span>{duplicateWarning}</span>
          </div>
        )}

        {/* Scrollable Form Body */}
        <div className="modal-body" style={{ overflowY: 'auto', padding: '0 24px 20px' }}>

          {/* ── SECTION 0: PORTAL ACCESS (PATIENT LOGIN ACCOUNT) ─────────────── */}
          <div style={{
            marginBottom: 18, borderBottom: '1px solid #e5e7eb', paddingBottom: 16,
            background: portalForm.create_portal_account ? 'linear-gradient(135deg, #f0fdf4 0%, #ecfdf5 100%)' : 'transparent',
            border: portalForm.create_portal_account ? '1.5px solid #86efac' : '1.5px dashed #e5e7eb',
            borderRadius: 10, padding: '14px 16px', marginTop: 4,
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: portalForm.create_portal_account ? 14 : 0 }}>
              <div style={{ fontSize: '0.82rem', fontWeight: 800, color: '#065f46', textTransform: 'uppercase', letterSpacing: '0.04em', display: 'flex', alignItems: 'center', gap: 6 }}>
                <KeyRound size={14} style={{ color: '#0d9488' }} />
                0. Patient Portal Login Account
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <div style={{
                  width: 40, height: 22, borderRadius: 11, position: 'relative',
                  background: portalForm.create_portal_account ? '#0d9488' : '#d1d5db',
                  transition: 'background 0.2s', cursor: 'pointer',
                  flexShrink: 0,
                }}>
                  <div style={{
                    position: 'absolute', width: 18, height: 18, borderRadius: '50%', background: 'white',
                    top: 2, left: portalForm.create_portal_account ? 20 : 2,
                    transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                  }} />
                  <input
                    type="checkbox"
                    checked={portalForm.create_portal_account}
                    onChange={(e) => setPortalForm((p) => ({ ...p, create_portal_account: e.target.checked }))}
                    style={{ position: 'absolute', opacity: 0, width: '100%', height: '100%', cursor: 'pointer' }}
                  />
                </div>
                <span style={{ fontSize: '0.8rem', fontWeight: 700, color: portalForm.create_portal_account ? '#065f46' : '#6b7280' }}>
                  {portalForm.create_portal_account ? 'Enabled' : 'Disabled'}
                </span>
              </label>
            </div>

            {portalForm.create_portal_account && (
              <>
                <div style={{ fontSize: '0.78rem', color: '#047857', marginBottom: 12 }}>
                  The patient or family will use these credentials to log into the <strong>Family Portal</strong>. A strong temporary password is generated securely by the server and shown once after creation.
                </div>
                <div className="form-group" style={{ marginBottom: 8 }}>
                  <label className="form-label">Portal Username</label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      type="text"
                      className="form-input"
                      value={portalForm.portal_username}
                      onChange={(e) => setPortalForm((p) => ({ ...p, portal_username: e.target.value.toLowerCase().replace(/\s/g, '') }))}
                      placeholder="auto.generated"
                      style={{ fontFamily: 'var(--font-mono)', flex: 1 }}
                    />
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      title="Regenerate username"
                      onClick={() => setPortalForm((p) => ({ ...p, portal_username: slugUsername(form.patient_name || 'patient') }))}
                    >
                      <RefreshCw size={14} />
                    </button>
                  </div>
                </div>
                <div style={{ fontSize: '0.72rem', color: '#047857', display: 'flex', alignItems: 'center', gap: 5 }}>
                  <CheckCircle size={11} /> Password will be generated server-side and must be changed on first login.
                </div>
              </>
            )}
          </div>

          {/* ── SECTION 1: PATIENT DEMOGRAPHICS & LOCATION (REQUIRED) ─────────── */}
          <div style={{ marginBottom: 18, borderBottom: '1px solid #e5e7eb', paddingBottom: 16 }}>
            <div style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--teal-900)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
              <User size={15} style={{ color: 'var(--teal-600)' }} />
              1. Patient Demographics & Location (Required)
            </div>

            <div className="grid-3" style={{ gap: 10, marginBottom: 10 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Patient Full Name *</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. Tariq Mehmood"
                  value={form.patient_name}
                  onChange={e => set('patient_name', e.target.value)}
                  required
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Age (Years) (Optional)</label>
                <input
                  type="number"
                  className="form-input"
                  placeholder="65"
                  value={form.patient_age}
                  onChange={e => set('patient_age', e.target.value)}
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Date of Birth (Optional)</label>
                <input
                  type="date"
                  className="form-input"
                  value={form.patient_dob}
                  onChange={e => set('patient_dob', e.target.value)}
                />
              </div>
            </div>

            <div className="grid-3" style={{ gap: 10, marginBottom: 10 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Patient Contact Number *</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="+92-300-1234567"
                  value={form.phone}
                  onChange={e => set('phone', e.target.value)}
                  required
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">CNIC / B-Form (Optional)</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="61101-1234567-1"
                  value={form.national_id}
                  onChange={e => set('national_id', e.target.value)}
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Patient Email (Optional)</label>
                <input
                  type="email"
                  className="form-input"
                  placeholder="patient@example.com"
                  value={form.email}
                  onChange={e => set('email', e.target.value)}
                />
              </div>
            </div>

            <div className="grid-3" style={{ gap: 10, marginBottom: 10 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Area / City (Optional)</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. F-7, Islamabad"
                  value={form.area_city}
                  onChange={e => set('area_city', e.target.value)}
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Gender</label>
                <select className="form-select" value={form.gender} onChange={e => set('gender', e.target.value)}>
                  <option value="M">Male</option>
                  <option value="F">Female</option>
                </select>
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Blood Group</label>
                <select className="form-select" value={form.blood_type} onChange={e => set('blood_type', e.target.value)}>
                  {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map(bg => <option key={bg} value={bg}>{bg}</option>)}
                </select>
              </div>
            </div>

            {/* Reusable Interactive Location Picker */}
            <LocationPicker
              latitude={form.latitude}
              longitude={form.longitude}
              address={form.address}
              onChange={({ latitude, longitude, address }) => {
                setForm(prev => ({
                  ...prev,
                  latitude,
                  longitude,
                  address,
                }));
              }}
              height={230}
              label="Patient Residential Address & Location Pin"
              required
            />

            {/* Guardian / Emergency Contact */}
            <div className="grid-3" style={{ gap: 10 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Guardian / Contact Name</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. Asim Tariq"
                  value={form.emergency_contact_name}
                  onChange={e => set('emergency_contact_name', e.target.value)}
                />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Guardian Phone</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="+92-333-9876543"
                  value={form.emergency_contact_phone}
                  onChange={e => set('emergency_contact_phone', e.target.value)}
                />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Guardian Relation</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. Son, Daughter, Spouse"
                  value={form.emergency_contact_relation}
                  onChange={e => set('emergency_contact_relation', e.target.value)}
                />
              </div>
            </div>
          </div>

          {/* ── SECTION 2: CLINICAL INTAKE & PRESCRIPTIONS (REQUIRED) ─────────── */}
          <div style={{ marginBottom: 18, borderBottom: '1px solid #e5e7eb', paddingBottom: 16 }}>
            <div style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--teal-900)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
              <HeartPulse size={15} style={{ color: 'var(--status-red)' }} />
              2. Clinical Condition, Prescription & Allergies (Required)
            </div>

            <div className="grid-2" style={{ gap: 10, marginBottom: 10 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">
                  Diagnosis or Medical Condition {isLongTerm ? '*' : '(Optional for Short Term)'}
                </label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. Post-CVA Rehabilitation, Hypertension, Stage II Bed Sore"
                  value={form.diagnosis}
                  onChange={e => set('diagnosis', e.target.value)}
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Allergies (Drug/Food)</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. Penicillin, NSAIDs (Default NKDA if none)"
                  value={form.allergies}
                  onChange={e => set('allergies', e.target.value)}
                />
              </div>
            </div>

            {/* Prescription / Discharge Summary Protocol */}
            <div style={{ background: '#f8fafc', padding: 12, borderRadius: 8, border: '1px solid #e2e8f0', marginTop: 8 }}>
              <label className="form-label" style={{ marginBottom: 6 }}>
                Prescription of Medication or Hospital Discharge Summary Available? *
              </label>
              
              <div style={{ display: 'flex', gap: 14, marginBottom: 10 }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.85rem', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="modal_patient_prescription_check"
                    checked={form.has_prescription === true}
                    onChange={() => setForm(f => ({ ...f, has_prescription: true, consult_doctor_needed: false }))}
                    style={{ accentColor: 'var(--teal-700)' }}
                  />
                  <span>Yes, Prescription / Discharge Summary Available</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.85rem', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="modal_patient_prescription_check"
                    checked={form.has_prescription === false}
                    onChange={() => setForm(f => ({ ...f, has_prescription: false, consult_doctor_needed: true }))}
                    style={{ accentColor: 'var(--teal-700)' }}
                  />
                  <span>No Prescription Available</span>
                </label>
              </div>

              {form.has_prescription ? (
                /* Pic / File Upload if Yes */
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, background: '#fff', padding: 10, borderRadius: 6, border: '1px dashed var(--teal-400)' }}>
                  {prescriptionPreview ? (
                    <img
                      src={prescriptionPreview}
                      alt="Prescription preview"
                      style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 4, border: '1px solid var(--teal-300)' }}
                    />
                  ) : (
                    <Upload size={18} style={{ color: 'var(--teal-600)' }} />
                  )}
                  <div style={{ flex: 1, fontSize: '0.78rem' }}>
                    <div style={{ fontWeight: 600, color: 'var(--teal-800)' }}>Upload Prescription Picture (Pic) or Hospital Discharge Summary</div>
                    <div style={{ color: 'var(--status-grey)' }}>JPG, PNG or PDF up to 10MB</div>
                  </div>
                  <input
                    type="file"
                    id="add-patient-modal-rx-file"
                    accept="image/*,.pdf"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      if (e.target.files && e.target.files[0]) {
                        const file = e.target.files[0];
                        setPrescriptionFile(file);
                        set('prescription_name', file.name);
                        if (file.type.startsWith('image/')) {
                          setPrescriptionPreview(URL.createObjectURL(file));
                        } else {
                          setPrescriptionPreview(null);
                        }
                      }
                    }}
                  />
                  <label htmlFor="add-patient-modal-rx-file" className="btn btn-ghost btn-sm" style={{ cursor: 'pointer' }}>
                    {form.prescription_name ? 'Change File' : 'Choose File / Picture'}
                  </label>
                  {form.prescription_name && (
                    <span className="badge badge-green" style={{ fontSize: '0.72rem' }}>
                      ✓ {form.prescription_name}
                    </span>
                  )}
                </div>
              ) : (
                /* Consult a Doctor if No */
                <div style={{ background: '#fef3c7', border: '1px solid #f59e0b', borderRadius: 6, padding: '8px 12px', fontSize: '0.8rem', color: '#92400e', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', margin: 0 }}>
                    <input
                      type="checkbox"
                      checked={form.consult_doctor_needed}
                      onChange={e => set('consult_doctor_needed', e.target.checked)}
                      style={{ accentColor: '#d97706' }}
                    />
                    <span><strong>Consult a Doctor Required:</strong> Schedule initial clinical doctor review before medication administration.</span>
                  </label>
                </div>
              )}
            </div>
          </div>

          {/* ── SECTION 3: CLASSIFICATION, CARE MANAGER & OPTIONAL BOOKING ────── */}
          <div style={{ marginBottom: 18, borderBottom: '1px solid #e5e7eb', paddingBottom: 16 }}>
            <div style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--teal-900)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Clock size={15} style={{ color: 'var(--teal-600)' }} />
              3. Care Classification & Coordinator
            </div>

            <div className="grid-2" style={{ gap: 10, marginBottom: 12 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Service Classification *</label>
                <select
                  className="form-select"
                  value={form.care_type || 'SHORT_TERM'}
                  onChange={e => setForm(f => ({ ...f, care_type: e.target.value }))}
                >
                  <option value="SHORT_TERM">Short term service (One-off / Procedure)</option>
                  <option value="LONG_TERM">Long term (Permanent / Ongoing Care)</option>
                </select>
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Assigned Care Manager</label>
                <select className="form-select" value={form.care_manager_id} onChange={e => set('care_manager_id', e.target.value)}>
                  <option value="">Unassigned (Select in Step 2)</option>
                  {careManagers.map(cm => <option key={cm.id} value={cm.id}>{cm.full_name} ({cm.role_display})</option>)}
                </select>
              </div>
            </div>

            {isLongTerm && (
              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, padding: 12, marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#1E1B4B', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                  Admission Schedule &amp; Team Defaults (Long Term)
                </div>
                <div className="grid-4" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Admission Date</label>
                    <input type="date" className="form-input" value={form.admission_date} onChange={e => set('admission_date', e.target.value)} />
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Expected End Date</label>
                    <input type="date" className="form-input" value={form.expected_end_date} onChange={e => set('expected_end_date', e.target.value)} />
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Required Shift</label>
                    <select className="form-select" value={form.required_shift} onChange={e => set('required_shift', e.target.value)}>
                      <option value="">Not specified</option>
                      <option value="morning">Morning</option>
                      <option value="night">Night</option>
                      <option value="24h">24 Hours</option>
                    </select>
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Nurses Needed</label>
                    <input type="number" min="1" max="10" className="form-input" placeholder="e.g. 2" value={form.nurses_needed} onChange={e => set('nurses_needed', e.target.value)} />
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Default Shift Supervisor</label>
                    <select className="form-select" value={form.default_supervisor_id} onChange={e => set('default_supervisor_id', e.target.value)}>
                      <option value="">None</option>
                      {supervisors.map(s => <option key={s.id} value={s.id}>{s.full_name} ({s.role_display || s.role})</option>)}
                    </select>
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Default Transport Mode</label>
                    <select className="form-select" value={form.default_transport_mode} onChange={e => set('default_transport_mode', e.target.value)}>
                      <option value="none">No Transport Needed</option>
                      <option value="company_daily">By Company Daily</option>
                      <option value="by_patient">By Patient</option>
                    </select>
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Default Driver</label>
                    <select className="form-select" value={form.default_driver_id} onChange={e => set('default_driver_id', e.target.value)} disabled={form.default_transport_mode !== 'company_daily'}>
                      <option value="">None</option>
                      {drivers.map(d => <option key={d.id} value={d.id}>{d.full_name} ({d.phone || 'Driver'})</option>)}
                    </select>
                  </div>
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Services Needed</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="e.g. 24h Skilled Nursing, Wound Dressing, Physiotherapy"
                    value={form.services_needed}
                    onChange={e => set('services_needed', e.target.value)}
                  />
                </div>
              </div>
            )}

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: '0.84rem', fontWeight: 600, color: '#4C1D95', cursor: 'pointer', marginBottom: includeInitialBooking ? 12 : 0 }}>
              <input
                type="checkbox"
                checked={includeInitialBooking}
                onChange={(e) => setIncludeInitialBooking(e.target.checked)}
                style={{ accentColor: '#6D28D9' }}
              />
              <span>Also create an initial Service Booking now (optional — Staff Duties handles booking & roster)</span>
            </label>

            {includeInitialBooking && (
            <>
            {/* Category and Item Selectors */}
            <div className="grid-2" style={{ gap: 10, marginBottom: 10 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Service Category *</label>
                <select
                  className="form-select"
                  value={form.service_type}
                  onChange={e => handleCategoryChange(e.target.value)}
                >
                  {SERVICE_CATEGORIES.map(cat => (
                    <option key={cat.id} value={cat.id}>{cat.name}</option>
                  ))}
                </select>
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Service Item *</label>
                <select
                  className="form-select"
                  value={form.requested_item}
                  onChange={e => handleItemChange(e.target.value)}
                >
                  {getItemsByCategory(form.service_type, catalog).map(it => (
                    <option key={it.name} value={it.name}>
                      {it.name} ({it.price_text})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Category-Specific Extra Fields */}
            {/* 1. Doctors: online/home and specialist/medical officer */}
            {form.service_type === 'doctors' && (
              <div style={{ background: '#f0fdfa', border: '1px solid #99f6e4', borderRadius: 8, padding: '10px 12px', marginBottom: 10 }}>
                <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#0f766e', textTransform: 'uppercase', marginBottom: 6 }}>
                  Doctor Consultation Options
                </div>
                <div className="grid-2" style={{ gap: 10 }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label" style={{ fontSize: '0.76rem' }}>Consultation Mode *</label>
                    <select
                      className="form-select"
                      value={form.service_mode}
                      onChange={e => handleDoctorFieldChange(e.target.value, form.provider_level || 'specialist')}
                    >
                      <option value="online">Online Video Consultation</option>
                      <option value="home">Home Visit (within 5 km)</option>
                    </select>
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label" style={{ fontSize: '0.76rem' }}>Provider Level *</label>
                    <select
                      className="form-select"
                      value={form.provider_level}
                      onChange={e => handleDoctorFieldChange(form.service_mode || 'online', e.target.value)}
                    >
                      <option value="specialist">Specialist Consultant</option>
                      <option value="medical_officer">General Medical Officer</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* 2. Nursing Long Term: package type, shift duration and shift role */}
            {form.service_type === 'long_term' && (
              <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 8, padding: '10px 12px', marginBottom: 10 }}>
                <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#1e40af', textTransform: 'uppercase', marginBottom: 6 }}>
                  Long-Term Package & Shift Details
                </div>
                <div className="grid-3" style={{ gap: 10, marginBottom: 6 }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label" style={{ fontSize: '0.76rem' }}>Package Type *</label>
                    <select
                      className="form-select"
                      value={form.package_type || 'per_month'}
                      onChange={e => handleNursingLongTermFieldChange(e.target.value, form.shift_duration || '8_hours', form.shift_role || 'rn')}
                    >
                      <option value="per_month">Per month</option>
                      <option value="per_shift">Per shift</option>
                    </select>
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label" style={{ fontSize: '0.76rem' }}>Shift Duration *</label>
                    <select
                      className="form-select"
                      value={form.shift_duration}
                      onChange={e => handleNursingLongTermFieldChange(form.package_type || 'per_month', e.target.value, form.shift_role || 'rn')}
                    >
                      <option value="8_hours">8 Hours (Full Day or Night)</option>
                      <option value="12_hours">12 Hours (Day or Night Shift)</option>
                      <option value="24_hours">24 Hours (Full Bedside Care)</option>
                    </select>
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label" style={{ fontSize: '0.76rem' }}>Clinical Shift Role *</label>
                    <select
                      className="form-select"
                      value={form.shift_role}
                      onChange={e => handleNursingLongTermFieldChange(form.package_type || 'per_month', form.shift_duration || '8_hours', e.target.value)}
                    >
                      <option value="rn" disabled={form.shift_duration === '24_hours'}>
                        Registered Nurse (RN) {form.shift_duration === '24_hours' ? '(Not offered)' : ''}
                      </option>
                      <option value="assistant">Nursing Assistant</option>
                      <option value="attendant" disabled={form.shift_duration === '8_hours'}>
                        Nursing Attendant {form.shift_duration === '8_hours' ? '(Not offered)' : ''}
                      </option>
                    </select>
                  </div>
                </div>
                <div style={{ fontSize: '0.72rem', color: '#1e40af' }}>
                  ℹ️ <em>Includes transport, one doctor visit, one physiotherapist visit, 2 nursing supervisor visits and 24h monitoring.</em>
                </div>
              </div>
            )}

            {/* Pharmacy Requirements Note */}
            {form.service_type === 'medicine_delivery' && (
              <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 8, padding: '10px 12px', marginBottom: 10, fontSize: '0.78rem', color: '#c2410c' }}>
                <strong>Pharmacy & Supplies Policy:</strong> {PHARMACY_REQUIREMENTS_NOTE}
              </div>
            )}

            {/* 3. Equipment Rental: rental period and separate delivery charge field */}
            {form.service_type === 'equipment_rental' && (
              <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '10px 12px', marginBottom: 10 }}>
                <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#b45309', textTransform: 'uppercase', marginBottom: 6 }}>
                  Equipment Rental Details
                </div>
                <div className="grid-2" style={{ gap: 10, marginBottom: 6 }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label" style={{ fontSize: '0.76rem' }}>Rental Period *</label>
                    <select
                      className="form-select"
                      value={form.rental_period}
                      onChange={e => set('rental_period', e.target.value)}
                    >
                      <option value="monthly">Monthly Rental</option>
                      <option value="weekly">Weekly Rental</option>
                      <option value="daily">Daily Rental</option>
                    </select>
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label" style={{ fontSize: '0.76rem' }}>Delivery, Setup & Collection Charge (PKR)</label>
                    <input
                      type="number"
                      className="form-input"
                      placeholder="e.g. 2000"
                      value={form.delivery_charge}
                      onChange={e => set('delivery_charge', e.target.value)}
                    />
                  </div>
                </div>
                <div style={{ fontSize: '0.72rem', color: '#b45309' }}>
                  ℹ️ <em>Daily/weekly/monthly rental; delivery, setup and collection charged separately.</em>
                </div>
              </div>
            )}

            {/* Schedule, Duration, Frequency */}
            <div className="grid-3" style={{ gap: 10, marginBottom: 10 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Start Date & Time *</label>
                <input
                  type="datetime-local"
                  className="form-input"
                  value={form.scheduled_time}
                  onChange={e => set('scheduled_time', e.target.value)}
                  required
                />
              </div>

              {form.service_type !== 'long_term' && (
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Shift Duration *</label>
                  <select className="form-select" value={form.shift_duration} onChange={e => set('shift_duration', e.target.value)}>
                    <option value="1_hour">1 Hour (Procedure)</option>
                    <option value="2_hours">2 Hours</option>
                    <option value="4_hours">4 Hours (Half Day)</option>
                    <option value="8_hours">8 Hours (Full Day)</option>
                    <option value="12_hours">12 Hours (Extended)</option>
                    <option value="24_hours">24 Hours (Full Bedside)</option>
                  </select>
                </div>
              )}

              <div className="form-group" style={{ marginBottom: 0, gridColumn: form.service_type === 'long_term' ? 'span 2' : 'auto' }}>
                <label className="form-label">Shift Frequency *</label>
                <select className="form-select" value={form.shift_frequency} onChange={e => set('shift_frequency', e.target.value)}>
                  <option value="once">Once (Single Visit)</option>
                  <option value="daily">Daily</option>
                  <option value="alternate_days">Alternate Days</option>
                  <option value="twice_weekly">Twice Weekly</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly Admission</option>
                </select>
              </div>
            </div>

            {/* Payment Method, Rate & Care Manager */}
            <div className="grid-3" style={{ gap: 10 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Payment Method *</label>
                <select className="form-select" value={form.payment_method} onChange={e => set('payment_method', e.target.value)}>
                  <option value="cash_on_delivery">Cash on Service Arrival</option>
                  <option value="advance">Advance Online / Card Payment</option>
                  <option value="bank_transfer">Direct Bank Transfer / IBFT</option>
                  <option value="insurance">Corporate / Insurance Coverage</option>
                </select>
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label className="form-label">Rate / Amount (PKR) *</label>
                  {(() => {
                    const it = findCatalogItem(form.service_type, form.requested_item);
                    if (!it) return null;
                    if (it.price_min != null && it.price_min === it.price_max) {
                      return <span style={{ fontSize: '0.72rem', color: '#15803d', fontWeight: 600 }}>Catalogue: PKR {it.price_min.toLocaleString()}</span>;
                    }
                    if (it.price_min != null && it.price_min !== it.price_max) {
                      return <span style={{ fontSize: '0.72rem', color: '#b45309', fontWeight: 600 }}>Range: PKR {it.price_min.toLocaleString()} - {it.price_max.toLocaleString()}</span>;
                    }
                    return <span style={{ fontSize: '0.72rem', color: '#b45309', fontWeight: 600 }}>Price on request</span>;
                  })()}
                </div>
                <input
                  type="number"
                  className="form-input"
                  placeholder={(() => {
                    const it = findCatalogItem(form.service_type, form.requested_item);
                    if (it && it.price_min != null && it.price_min !== it.price_max) return `Enter PKR (${it.price_min}-${it.price_max})`;
                    if (it && it.price_min == null) return 'Enter agreed PKR amount';
                    return '2500';
                  })()}
                  value={form.amount}
                  onChange={e => set('amount', e.target.value)}
                  style={{
                    borderColor: (() => {
                      const it = findCatalogItem(form.service_type, form.requested_item);
                      if (it && (it.price_min == null || it.price_min !== it.price_max) && !form.amount) return '#f59e0b';
                      return undefined;
                    })()
                  }}
                  required
                />
                {(() => {
                  const it = findCatalogItem(form.service_type, form.requested_item);
                  if (it && (it.price_min == null || it.price_min !== it.price_max)) {
                    return (
                      <div style={{ fontSize: '0.72rem', color: '#b45309', marginTop: 3 }}>
                        ⚠️ Staff must type agreed PKR amount ({it.price_text || 'custom quote'}).
                      </div>
                    );
                  }
                  return (
                    <div style={{ fontSize: '0.72rem', color: 'var(--status-grey)', marginTop: 3 }}>
                      Auto-filled from catalogue (editable by staff).
                    </div>
                  );
                })()}
              </div>
            </div>
            </>
            )}
          </div>

          {/* ── SECTION 4: OPTIONAL FIELDS & CLINICAL PREFERENCES ─────────────── */}
          <div>
            <div style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--status-grey)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 10 }}>
              4. {isLongTerm ? 'Preferences, Referring Doctor & Instructions' : 'Special Instructions'}
            </div>

            {isLongTerm && (
              <>
                <div className="grid-2" style={{ gap: 10, marginBottom: 10 }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Staff Gender Preference (Optional)</label>
                    <select className="form-select" value={form.gender_preference} onChange={e => set('gender_preference', e.target.value)}>
                      <option value="any">No Preference (First Available)</option>
                      <option value="female">Female Staff Only</option>
                      <option value="male">Male Staff Only</option>
                    </select>
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Referring Consultant / Doctor Name (Optional)</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. Prof. Dr. Tariq Aziz (Cardiology)"
                      value={form.consultant_name}
                      onChange={e => set('consultant_name', e.target.value)}
                    />
                  </div>
                </div>

                <div className="form-group" style={{ marginBottom: 10 }}>
                  <label className="form-label">Referring Doctor Hospital / Contact Details (Optional)</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="e.g. Shifa International Hospital, +92-51-8463000"
                    value={form.consultant_details}
                    onChange={e => set('consultant_details', e.target.value)}
                  />
                </div>
              </>
            )}

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Special Instructions / Family Notes (Optional)</label>
              <textarea
                className="form-textarea"
                placeholder="Specific entry instructions, gate pass code, pet at home, family preferences..."
                value={form.notes}
                onChange={e => set('notes', e.target.value)}
                rows={2}
              />
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="modal-footer" style={{ borderTop: '1px solid #e5e7eb', padding: '14px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={isSubmitting}>Cancel</button>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => handleSubmit({ goToStaffDuties: false })}
              disabled={isSubmitting}
              style={{ padding: '8px 16px', fontWeight: 700, borderColor: '#0f766e', color: '#0f766e' }}
            >
              {isSubmitting ? 'Saving…' : 'Save Patient Only'}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => handleSubmit({ goToStaffDuties: true })}
              disabled={isSubmitting}
              style={{ padding: '8px 22px', fontWeight: 800 }}
            >
              {isSubmitting ? 'Saving Patient…' : 'Save & Next: Assign Staff Duties →'}
            </button>
          </div>
        </div>
      </div>
      <ScheduleDutyModal
        isOpen={showScheduleDuty}
        initialPatientId={createdPatientForNav?.id}
        onClose={() => {
          setShowScheduleDuty(false);
          if (onClose) onClose();
        }}
        onSuccess={() => {
          if (fetchPatients) fetchPatients();
        }}
      />
    </div>
  );
}
