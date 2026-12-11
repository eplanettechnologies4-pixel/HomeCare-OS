import React, { useState, useEffect } from 'react';
import { X, AlertCircle } from 'lucide-react';
import useStore from '../store/useStore';
import LocationPicker from './LocationPicker';

export default function EditPatientModal({ patient, onClose, onUpdated }) {
  const updatePatient = useStore((s) => s.updatePatient);
  const staff = useStore((s) => s.staff) || [];
  const fetchStaff = useStore((s) => s.fetchStaff);

  useEffect(() => {
    if (staff.length === 0) fetchStaff();
  }, [staff.length, fetchStaff]);

  const careManagers = staff.filter((s) => s.is_active && ['care_manager', 'doctor', 'branch_manager', 'admin'].includes(s.role));
  const supervisors = staff.filter((s) => s.is_active && ['admin', 'care_manager', 'doctor', 'nurse'].includes(s.role));
  const drivers = staff.filter((s) => s.is_active && s.role === 'delivery_rider');

  const [form, setForm] = useState({
    full_name: patient.full_name || '',
    age: patient.age ?? '',
    gender: patient.gender || (patient.gender_display === 'Female' ? 'F' : 'M'),
    national_id: patient.national_id || '',
    email: patient.email || '',
    blood_type: patient.blood_type || 'O+',
    phone: patient.phone || '',
    area_city: patient.area_city || '',
    primary_diagnosis: patient.primary_diagnosis || '',
    allergies: patient.allergies || '',
    address: patient.address || '',
    latitude: patient.latitude || 33.6844,
    longitude: patient.longitude || 73.0479,
    emergency_contact_name: patient.emergency_contact_name || '',
    emergency_contact_phone: patient.emergency_contact_phone || '',
    emergency_contact_relation: patient.emergency_contact_relation || '',
    admission_date: patient.admission_date || '',
    expected_end_date: patient.expected_end_date || '',
    required_shift: patient.required_shift || '',
    nurses_needed: patient.nurses_needed ?? '',
    services_needed: patient.services_needed || '',
    special_instructions: patient.special_instructions || '',
    assigned_care_manager: patient.assigned_care_manager ? String(patient.assigned_care_manager) : '',
    default_supervisor: patient.default_supervisor ? String(patient.default_supervisor) : '',
    default_driver: patient.default_driver ? String(patient.default_driver) : '',
    default_transport_mode: patient.default_transport_mode || 'none',
    is_active: patient.is_active !== undefined ? patient.is_active : true,
  });

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const isLongTerm = patient.care_type === 'LONG_TERM';

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');

    const nameParts = (form.full_name || '').trim().split(/\s+/);
    const first_name = nameParts[0] || 'Unknown';
    const last_name = nameParts.slice(1).join(' ') || '.';
    const parsedAge = parseInt(form.age, 10);
    const computedDob = !Number.isNaN(parsedAge) && String(form.age).trim() !== ''
      ? `${new Date().getFullYear() - parsedAge}-01-01`
      : (patient.date_of_birth || null);

    const payload = {
      first_name,
      last_name,
      date_of_birth: computedDob,
      gender: form.gender,
      national_id: form.national_id.trim(),
      email: form.email.trim(),
      blood_type: form.blood_type,
      phone: form.phone,
      area_city: form.area_city.trim(),
      primary_diagnosis: form.primary_diagnosis,
      allergies: form.allergies,
      address: form.address,
      latitude: form.latitude,
      longitude: form.longitude,
      emergency_contact_name: form.emergency_contact_name.trim(),
      emergency_contact_phone: form.emergency_contact_phone.trim(),
      emergency_contact_relation: form.emergency_contact_relation.trim(),
      special_instructions: form.special_instructions.trim(),
      assigned_care_manager: form.assigned_care_manager ? Number(form.assigned_care_manager) : null,
      is_active: form.is_active,
    };

    if (isLongTerm) {
      payload.admission_date = form.admission_date || null;
      payload.expected_end_date = form.expected_end_date || null;
      payload.required_shift = form.required_shift || null;
      payload.nurses_needed = form.nurses_needed !== '' ? Number(form.nurses_needed) : null;
      payload.services_needed = form.services_needed.trim();
      payload.default_supervisor = form.default_supervisor ? Number(form.default_supervisor) : null;
      payload.default_transport_mode = form.default_transport_mode || 'none';
      payload.default_driver = form.default_transport_mode === 'company_daily' && form.default_driver
        ? Number(form.default_driver)
        : null;
    }

    try {
      await updatePatient(patient.id, payload);
      setSaving(false);
      if (onUpdated) onUpdated({ ...patient, ...payload, full_name: form.full_name });
      onClose();
    } catch (err) {
      setSaving(false);
      setError(err.message || 'Failed to update patient record.');
    }
  };

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width: 680, maxWidth: '95vw', maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}>
        <div className="modal-header" style={{ background: '#611F8C', color: 'white' }}>
          <div>
            <h3 style={{ margin: 0, color: 'white', fontFamily: 'var(--font-heading)' }}>
              Edit Patient Information
            </h3>
            <div style={{ fontSize: '0.75rem', opacity: 0.85 }}>
              MR Number: {patient.mr_number || `P-000${patient.id}`}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-sm"
            onClick={onClose}
            style={{ color: 'white', borderColor: 'rgba(255,255,255,0.3)' }}
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <div className="modal-body" style={{ padding: 22, overflowY: 'auto', flex: 1 }}>
            {error && (
              <div style={{ background: '#fef2f2', border: '1px solid #fca5a5', color: '#b91c1c', padding: 10, borderRadius: 6, marginBottom: 16, fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertCircle size={16} />
                {error}
              </div>
            )}

            <div className="grid-2" style={{ gap: 12 }}>
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Full Name *</label>
                <input
                  type="text"
                  className="form-input"
                  value={form.full_name}
                  onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                  required
                />
              </div>
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Phone Number *</label>
                <input
                  type="text"
                  className="form-input"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  required
                />
              </div>
            </div>

            <div className="grid-3" style={{ gap: 12 }}>
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Age (Years)</label>
                <input
                  type="number"
                  className="form-input"
                  value={form.age}
                  onChange={(e) => setForm({ ...form, age: e.target.value === '' ? '' : (parseInt(e.target.value, 10) || '') })}
                />
              </div>
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Gender</label>
                <select
                  className="form-select"
                  value={form.gender}
                  onChange={(e) => setForm({ ...form, gender: e.target.value })}
                >
                  <option value="M">Male</option>
                  <option value="F">Female</option>
                  <option value="O">Other</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Blood Type</label>
                <select
                  className="form-select"
                  value={form.blood_type}
                  onChange={(e) => setForm({ ...form, blood_type: e.target.value })}
                >
                  {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((bt) => (
                    <option key={bt} value={bt}>{bt}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid-3" style={{ gap: 12 }}>
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>CNIC / B-Form</label>
                <input
                  type="text"
                  className="form-input"
                  value={form.national_id}
                  onChange={(e) => setForm({ ...form, national_id: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Email</label>
                <input
                  type="email"
                  className="form-input"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Area / City</label>
                <input
                  type="text"
                  className="form-input"
                  value={form.area_city}
                  onChange={(e) => setForm({ ...form, area_city: e.target.value })}
                />
              </div>
            </div>

            <div className="grid-2" style={{ gap: 12 }}>
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>
                  Primary Diagnosis / Condition {isLongTerm ? '*' : ''}
                </label>
                <input
                  type="text"
                  className="form-input"
                  value={form.primary_diagnosis}
                  onChange={(e) => setForm({ ...form, primary_diagnosis: e.target.value })}
                  required={isLongTerm}
                />
              </div>
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Allergies / Special Warnings</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. Penicillin, NSAIDs, None"
                  value={form.allergies}
                  onChange={(e) => setForm({ ...form, allergies: e.target.value })}
                />
              </div>
            </div>

            <div className="grid-3" style={{ gap: 12 }}>
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Guardian Name</label>
                <input
                  type="text"
                  className="form-input"
                  value={form.emergency_contact_name}
                  onChange={(e) => setForm({ ...form, emergency_contact_name: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Guardian Phone</label>
                <input
                  type="text"
                  className="form-input"
                  value={form.emergency_contact_phone}
                  onChange={(e) => setForm({ ...form, emergency_contact_phone: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Guardian Relation</label>
                <input
                  type="text"
                  className="form-input"
                  value={form.emergency_contact_relation}
                  onChange={(e) => setForm({ ...form, emergency_contact_relation: e.target.value })}
                />
              </div>
            </div>

            {isLongTerm && (
              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, padding: 14, marginBottom: 14 }}>
                <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#1E1B4B', textTransform: 'uppercase', marginBottom: 10 }}>
                  Admission, Services &amp; Team Defaults
                </div>
                <div className="grid-4" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: 10 }}>
                  <div className="form-group">
                    <label className="form-label">Admission Date</label>
                    <input type="date" className="form-input" value={form.admission_date} onChange={(e) => setForm({ ...form, admission_date: e.target.value })} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Expected End Date</label>
                    <input type="date" className="form-input" value={form.expected_end_date} onChange={(e) => setForm({ ...form, expected_end_date: e.target.value })} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Required Shift</label>
                    <select className="form-select" value={form.required_shift} onChange={(e) => setForm({ ...form, required_shift: e.target.value })}>
                      <option value="">Not specified</option>
                      <option value="morning">Morning</option>
                      <option value="night">Night</option>
                      <option value="24h">24 Hours</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Nurses Needed</label>
                    <input type="number" min="1" max="10" className="form-input" value={form.nurses_needed} onChange={(e) => setForm({ ...form, nurses_needed: e.target.value })} />
                  </div>
                </div>
                <div className="form-group">
                  <label className="form-label">Services Needed</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="e.g. 24h Skilled Nursing, Physiotherapy"
                    value={form.services_needed}
                    onChange={(e) => setForm({ ...form, services_needed: e.target.value })}
                  />
                </div>
                <div className="grid-2" style={{ gap: 10 }}>
                  <div className="form-group">
                    <label className="form-label">Care Manager</label>
                    <select className="form-select" value={form.assigned_care_manager} onChange={(e) => setForm({ ...form, assigned_care_manager: e.target.value })}>
                      <option value="">Unassigned</option>
                      {careManagers.map((cm) => <option key={cm.id} value={cm.id}>{cm.full_name}</option>)}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Default Supervisor</label>
                    <select className="form-select" value={form.default_supervisor} onChange={(e) => setForm({ ...form, default_supervisor: e.target.value })}>
                      <option value="">None</option>
                      {supervisors.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
                    </select>
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Default Transport</label>
                    <select className="form-select" value={form.default_transport_mode} onChange={(e) => setForm({ ...form, default_transport_mode: e.target.value })}>
                      <option value="none">No Transport Needed</option>
                      <option value="company_daily">By Company — Daily</option>
                      <option value="by_patient">By Patient</option>
                    </select>
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Default Driver</label>
                    <select className="form-select" value={form.default_driver} onChange={(e) => setForm({ ...form, default_driver: e.target.value })} disabled={form.default_transport_mode !== 'company_daily'}>
                      <option value="">None</option>
                      {drivers.map((d) => <option key={d.id} value={d.id}>{d.full_name} ({d.phone || 'Driver'})</option>)}
                    </select>
                  </div>
                </div>
              </div>
            )}

            <div className="form-group">
              <label className="form-label" style={{ fontWeight: 600 }}>Special Instructions</label>
              <textarea
                rows={2}
                className="form-textarea"
                value={form.special_instructions}
                onChange={(e) => setForm({ ...form, special_instructions: e.target.value })}
              />
            </div>

            <LocationPicker
              latitude={form.latitude}
              longitude={form.longitude}
              address={form.address}
              onChange={({ latitude, longitude, address }) => {
                setForm((prev) => ({
                  ...prev,
                  latitude,
                  longitude,
                  address,
                }));
              }}
              height={190}
              label="Residential Address & GPS Pin"
              required
            />

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" style={{ fontWeight: 600 }}>Patient Status</label>
              <select
                className="form-select"
                value={form.is_active ? 'active' : 'inactive'}
                onChange={(e) => setForm({ ...form, is_active: e.target.value === 'active' })}
              >
                <option value="active">Active (Under Home Care)</option>
                <option value="inactive">Inactive / Discharged</option>
              </select>
            </div>
          </div>

          <div className="modal-footer" style={{ borderTop: '1px solid var(--sage-200)', display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              style={{ background: '#611F8C' }}
              disabled={saving}
            >
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
