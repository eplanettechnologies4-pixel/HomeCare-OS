import { create } from 'zustand';
import {
  ALERT_RULES, INITIAL_PERMISSION_MATRIX, ATTENDANCE_THRESHOLDS
} from '../data/mockData';
import { SERVICE_CATALOG_ITEMS } from '../data/serviceCatalog';
import { apiFetch, setTokenGetter, setStoreRef } from '../services/api';
import { resolvePageNavigationTarget } from '../utils/navigationRoleHelpers';

const rawBase = import.meta.env.VITE_API_URL || import.meta.env.VITE_API_BASE_URL || (import.meta.env.DEV ? 'http://localhost:8000/api' : '/api');
const API_BASE = rawBase.endsWith('/api') ? rawBase : `${rawBase.replace(/\/+$/, '')}/api`;

const savedToken = typeof window !== 'undefined' ? localStorage.getItem('access_token') : null;
const savedRefresh = typeof window !== 'undefined' ? localStorage.getItem('refresh_token') : null;
let savedUser = null;
try {
  savedUser = typeof window !== 'undefined' ? JSON.parse(localStorage.getItem('currentUser') || 'null') : null;
} catch (e) { }
const savedRole = typeof window !== 'undefined'
  ? (localStorage.getItem('currentRole') || savedUser?.role || 'nurse')
  : 'nurse';

export const CLINICIAN_OR_FAMILY_ROLES = new Set([
  'nurse', 'doctor', 'physiotherapist', 'physio',
  'speech_therapist', 'speech', 'psychotherapist', 'psychologist',
  'dietician', 'nutritionist', 'patient_family', 'pharmacy'
]);
export const isClinicianOrFamily = (role) => CLINICIAN_OR_FAMILY_ROLES.has(String(role || '').trim().toLowerCase());

async function fetchAllPaginated(initialPath) {
  const collected = [];
  let nextPath = initialPath;
  let guard = 0;
  while (nextPath && guard < 20) {
    guard += 1;
    const res = await apiFetch(nextPath);
    if (!res.ok) break;
    const data = await res.json();
    if (Array.isArray(data)) {
      return data;
    }
    const items = data.results || [];
    collected.push(...items);
    if (!data.next) break;
    try {
      const parsed = new URL(data.next, 'http://localhost');
      const apiIdx = parsed.pathname.indexOf('/api/');
      const relPath = apiIdx >= 0 ? parsed.pathname.slice(apiIdx + 4) : parsed.pathname;
      nextPath = `${relPath}${parsed.search || ''}`;
    } catch {
      break;
    }
  }
  return collected;
}

const useStore = create((set, get) => ({
  // ── Authentication State ──────────────────────────────────────────────────
  isAuthenticated: !!savedToken,
  currentUser: savedUser,
  userToken: savedToken,
  refreshToken: savedRefresh,
  failedLoginAttempts: 0,
  isLockedOut: false,

  login: async ({ emailOrPhone, password }) => {
    try {
      const res = await fetch(`${API_BASE}/auth/login/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Client-Platform': 'web',
        },
        body: JSON.stringify({
          username: emailOrPhone.trim(),
          password,
          platform: 'web',
        }),
      });
      const data = await res.json();
      if (res.ok) {
        const user = data.user;
        if (!user) {
          return { success: false, error: 'Authentication response was missing user profile.' };
        }
        // Reject mobile-only staff accounts from accessing web dashboard
        if (user.platform_allowed === 'mobile') {
          return {
            success: false,
            error: 'This account is configured for mobile app access only. Please log in using the HomeCare OS Mobile App.',
            isMobileOnly: true,
          };
        }
        if (data.access) {
          localStorage.setItem('access_token', data.access);
        }
        if (data.refresh) {
          localStorage.setItem('refresh_token', data.refresh);
        }
        localStorage.setItem('currentUser', JSON.stringify(user));
        localStorage.removeItem('selectedPatient');
        if (user.role) {
          try { localStorage.setItem('currentRole', user.role); } catch (e) { }
          if (user.role === 'pharmacy') {
            try { localStorage.setItem('activePage', 'pharmacy-daily-report'); } catch (e) { }
          }
        }
        set({
          isAuthenticated: true,
          currentUser: user,
          userToken: data.access,
          refreshToken: data.refresh,
          currentRole: user.role || 'nurse',
          activePage: user.role === 'pharmacy' ? 'pharmacy-daily-report' : 'overview',
          selectedPatient: null,
          failedLoginAttempts: 0,
          isLockedOut: false,
        });
        // fetchAllData is triggered by App.jsx's useEffect watching isAuthenticated.
        // Calling it here again would race against the store update — so we omit it.
        return { success: true, user, role: user.role };
      } else {
        const err = (data.detail && (Array.isArray(data.detail) ? data.detail[0] : data.detail)) ||
                    (data.non_field_errors && data.non_field_errors[0]) ||
                    'Incorrect username or password.';
        const isMobileOnly = data.code === 'mobile_only' || (Array.isArray(data.code) && data.code.includes('mobile_only'));
        return { success: false, error: err, isMobileOnly };
      }
    } catch (err) {
      return { success: false, error: 'Cannot connect to server. Please check that the backend is running.' };
    }
  },

  logout: () => {
    try {
      localStorage.removeItem('access_token');
      localStorage.removeItem('refresh_token');
      localStorage.removeItem('currentUser');
      localStorage.removeItem('currentRole');
      localStorage.removeItem('selectedPatient');
    } catch (e) { }
    set({
      isAuthenticated: false,
      currentUser: null,
      userToken: null,
      refreshToken: null,
      currentRole: 'nurse',
      activePage: 'overview',
      selectedPatient: null,
      staff: [],
      patients: [],
      bookings: [],
      liveVisits: [],
      alerts: [],
    });
  },

  // ── Role RBAC (defaults to rehydrated user's role, or safest restricted role 'nurse') ───────
  currentRole: savedRole,
  setCurrentRole: (role) => {
    const user = get().currentUser;
    // Only allow Super Admins to freely switch roles via dev selector
    if (user?.role === 'super_admin') {
      try { localStorage.setItem('currentRole', role); } catch (e) { }
      set({ currentRole: role });
    } else {
      console.warn('Role switching is restricted to Super Administrators.');
    }
  },

  // ── Active Page & Navigation Filters ─────────────────────────────────────
  activePage: typeof window !== 'undefined'
    ? ((['public-site', 'public-website', 'verify-staff', 'verify-cert'].includes(localStorage.getItem('activePage')) ? 'overview' : localStorage.getItem('activePage')) || 'overview')
    : 'overview',
  setActivePage: (page) => {
    const state = get();
    const resolved = resolvePageNavigationTarget({ page }, state.currentRole, state.selectedPatient);
    const nextPage = resolved.page || page;
    try { localStorage.setItem('activePage', nextPage); } catch (e) { }
    set({
      activePage: nextPage,
      ...(resolved.patientsTab !== undefined ? { patientsTab: resolved.patientsTab } : {}),
      ...(resolved.longTermFilePatientId !== undefined ? { longTermFilePatientId: resolved.longTermFilePatientId } : {}),
    });
  },
  patientsTab: 'LONG_TERM',
  setPatientsTab: (patientsTab) => set({ patientsTab }),
  longTermFilePatientId: null,
  setLongTermFilePatientId: (longTermFilePatientId) => set({ longTermFilePatientId }),
  shortTermPeriod: 'all',
  setShortTermPeriod: (shortTermPeriod) => set({ shortTermPeriod }),
  dutyTargetPatientId: null,
  setDutyTargetPatientId: (dutyTargetPatientId) => set({ dutyTargetPatientId }),
  staffDutiesTab: 'assign',
  setStaffDutiesTab: (staffDutiesTab) => set({ staffDutiesTab }),
  equipmentStatusFilter: '',
  setEquipmentStatusFilter: (equipmentStatusFilter) => set({ equipmentStatusFilter }),
  labStatusFilter: '',
  setLabStatusFilter: (labStatusFilter) => set({ labStatusFilter }),
  navigateWithTarget: (target = {}) => {
    const state = get();
    const resolved = resolvePageNavigationTarget(target, state.currentRole, state.selectedPatient);
    const page = resolved.page || 'overview';
    try { localStorage.setItem('activePage', page); } catch (e) { }
    set((s) => ({
      activePage: page,
      patientsTab: resolved.patientsTab !== undefined ? resolved.patientsTab : s.patientsTab,
      longTermFilePatientId: resolved.longTermFilePatientId !== undefined ? resolved.longTermFilePatientId : s.longTermFilePatientId,
      shortTermPeriod: resolved.shortTermPeriod !== undefined ? resolved.shortTermPeriod : s.shortTermPeriod,
      dutyTargetPatientId: resolved.dutyPatientId !== undefined ? resolved.dutyPatientId : s.dutyTargetPatientId,
      staffDutiesTab: resolved.staffDutiesTab !== undefined ? resolved.staffDutiesTab : s.staffDutiesTab,
      equipmentStatusFilter: resolved.equipmentStatusFilter !== undefined ? resolved.equipmentStatusFilter : s.equipmentStatusFilter,
      labStatusFilter: resolved.labStatusFilter !== undefined ? resolved.labStatusFilter : s.labStatusFilter,
    }));
  },

  // ── Alerts Feed ──────────────────────────────────────────────────────────
  alerts: [],
  dismissAlert: (id) => set((s) => ({ alerts: s.alerts.filter((a) => a.id !== id) })),
  addAlert: (alert) => set((s) => ({ alerts: [alert, ...s.alerts] })),

  // ── Live Visits (GPS state) ──────────────────────────────────────────────
  liveVisits: [],
  wsConnected: false,
  setWsConnected: (wsConnected) => set({ wsConnected }),

  fetchLiveVisits: async () => {
    if (isClinicianOrFamily(get().currentRole)) return null;
    try {
      const res = await apiFetch('/tracking/live-visits/');
      if (res.ok) {
        const data = await res.json();
        const items = Array.isArray(data) ? data : (data.results || []);
        const mapped = items.map((lv) => ({
          id: lv.booking || lv.id,
          booking: lv.booking || lv.id,
          staff_id: lv.staff,
          staff_name: lv.staff_name || 'Staff',
          staff_role: lv.staff_role || 'Nurse',
          staff_lat: parseFloat(lv.current_latitude) || null,
          staff_lng: parseFloat(lv.current_longitude) || null,
          current_latitude: parseFloat(lv.current_latitude) || null,
          current_longitude: parseFloat(lv.current_longitude) || null,
          patient_name: lv.patient_name || 'Patient',
          patient_initials: lv.patient_initials || '',
          patient_lat: lv.patient_lat ? parseFloat(lv.patient_lat) : null,
          patient_lng: lv.patient_lng ? parseFloat(lv.patient_lng) : null,
          patient_address: lv.patient_address,
          care_type: lv.care_type || '',
          care_type_display: lv.care_type_display || '',
          service_type: lv.service_type || '',
          service_type_display: lv.service_type_display || 'Home Care',
          actual_start_time: lv.actual_start_time || null,
          status: lv.booking_status || 'in_progress',
          status_display: lv.booking_status === 'in_progress' ? 'In Progress' : lv.booking_status === 'en_route' ? 'En Route' : 'Assigned',
          scheduled_time: lv.scheduled_time || new Date().toISOString(),
          eta_minutes: lv.eta_minutes,
          assigned_staff: { id: lv.staff, full_name: lv.staff_name, role_display: lv.staff_role },
          last_ping_at: lv.last_ping_at || lv.last_update,
          last_update: lv.last_update,
          is_stale: Boolean(lv.is_stale),
          speed: lv.speed != null ? parseFloat(lv.speed) : null,
          heading: lv.heading != null ? parseFloat(lv.heading) : null,
          accuracy_meters: lv.accuracy_meters != null ? parseFloat(lv.accuracy_meters) : null,
          battery_level: lv.battery_level != null ? parseInt(lv.battery_level, 10) : null,
        }));
        set({ liveVisits: mapped });
        return mapped;
      } else {
        set({ liveVisits: [] });
        return null;
      }
    } catch (err) {
      console.warn('[Store] fetchLiveVisits error:', err);
      set({ liveVisits: [] });
      return null;
    }
  },

  updateStaffLocation: (staffId, lat, lng) =>
    set((s) => ({
      liveVisits: s.liveVisits.map((v) =>
        String(v.assigned_staff?.id) === String(staffId) || String(v.staff_id) === String(staffId)
          ? { ...v, staff_lat: lat, staff_lng: lng, current_latitude: lat, current_longitude: lng, is_stale: false }
          : v
      ),
    })),

  // ── Staff Route Trails (real-time polyline history) ──────────────────────
  // Keyed by staff_id → array of {lat, lng, ts, speed, battery_level} (max 50 pings).
  // Written by the WS hook on every location_update; read by MiniMap & StaffProfilePanel.
  staffTrails: {},

  appendStaffPing: (staffId, lat, lng, extra = {}) =>
    set((s) => {
      const prev = s.staffTrails[staffId] || [];
      const next = [...prev, { lat, lng, ts: Date.now(), ...extra }].slice(-50);
      return { staffTrails: { ...s.staffTrails, [staffId]: next } };
    }),

  /**
   * Seed the trail with historical pings from the REST endpoint.
   */
  fetchStaffRoute: async (staffId, limit = 50, minutes = 30) => {
    try {
      const url = `/tracking/staff/${staffId}/route/?limit=${limit}${minutes ? `&minutes=${minutes}` : ''}`;
      const res = await apiFetch(url);
      if (res.ok) {
        const data = await res.json();
        const pings = (data.pings || []).map((p) => ({
          lat: parseFloat(p.lat),
          lng: parseFloat(p.lng),
          ts: new Date(p.ts).getTime(),
          speed: p.speed,
          heading: p.heading,
          battery_level: p.battery_level,
        }));
        if (pings.length > 0) {
          set((s) => ({
            staffTrails: {
              ...s.staffTrails,
              [staffId]: pings,
            },
          }));
        }
      }
    } catch (err) {
      console.warn('[Store] fetchStaffRoute error:', err);
    }
  },

  sosEvents: [],
  activeSosAlerts: [],

  fetchActiveSOS: async () => {
    if (isClinicianOrFamily(get().currentRole)) return;
    try {
      const res = await apiFetch('/tracking/sos/active/');
      if (res.ok) {
        const data = await res.json();
        const items = Array.isArray(data) ? data : (data.results || []);
        set({
          activeSosAlerts: items,
          sosEvents: items,
        });
      } else {
        set({ activeSosAlerts: [], sosEvents: [] });
      }
    } catch (err) {
      console.warn('[Store] fetchActiveSOS error:', err);
      set({ activeSosAlerts: [], sosEvents: [] });
    }
  },

  resolveSOSAlert: async (id, notes = '') => {
    try {
      const res = await apiFetch(`/tracking/sos/${id}/resolve/`, {
        method: 'POST',
        body: JSON.stringify({ notes }),
      });
      if (res.ok) {
        const resolved = await res.json();
        set((s) => ({
          activeSosAlerts: (s.activeSosAlerts || []).filter((a) => a.id !== id),
          sosEvents: s.sosEvents.map((e) =>
            e.id === id ? { ...e, status: 'resolved', resolved_at: new Date().toISOString(), notes } : e
          ),
        }));
        return { success: true, data: resolved };
      }
    } catch (err) {
      console.warn('[Store] resolveSOSAlert error:', err);
    }
    set((s) => ({
      activeSosAlerts: (s.activeSosAlerts || []).filter((a) => a.id !== id),
      sosEvents: s.sosEvents.map((e) =>
        e.id === id ? { ...e, status: 'resolved', resolved_at: new Date().toISOString(), notes } : e
      ),
    }));
    return { success: true };
  },

  resolveSOS: (id) =>
    set((s) => ({
      activeSosAlerts: (s.activeSosAlerts || []).filter((a) => a.id !== id),
      sosEvents: s.sosEvents.map((e) =>
        e.id === id ? { ...e, status: 'resolved', resolved_at: new Date().toISOString() } : e
      ),
    })),

  // ── Geofence Events ──────────────────────────────────────────────────────
  geofenceEvents: [],

  // ── Alert Rules ──────────────────────────────────────────────────────────
  alertRules: ALERT_RULES,

  fetchAlertRules: async () => {
    if (isClinicianOrFamily(get().currentRole)) return;
    try {
      const res = await apiFetch('/tracking/alert-rules/');
      if (res.ok) {
        const data = await res.json();
        const rule = Array.isArray(data) ? data[0] : (data.results ? data.results[0] : data);
        if (rule) {
          set({
            alertRules: {
              late_arrival_minutes: rule.late_arrival_minutes,
              no_show_minutes: rule.no_show_minutes,
              overstay_minutes: rule.overstay_minutes,
              ...rule,
            },
          });
        }
      }
    } catch (err) {
      console.warn('[Store] fetchAlertRules error:', err);
    }
  },

  saveAlertRules: async (rules) => {
    set({ alertRules: rules });
    try {
      const res = await apiFetch('/tracking/alert-rules/', {
        method: 'POST',
        body: JSON.stringify(rules),
      });
      if (res.ok) {
        const data = await res.json();
        set({ alertRules: data });
        return { success: true, data };
      }
    } catch (err) {
      console.warn('[Store] saveAlertRules error:', err);
    }
    return { success: true };
  },

  updateAlertRules: (rules) => set({ alertRules: rules }),

  // ── Bookings ─────────────────────────────────────────────────────────────
  bookings: [],
  selectedBooking: null,
  setSelectedBooking: (b) => set({ selectedBooking: b }),
  fetchBookings: async () => {
    if (isClinicianOrFamily(get().currentRole)) return get().bookings;
    try {
      const items = await fetchAllPaginated('/bookings/');
      const formatted = items.map((b) => ({
        ...b,
        patient_name: b.patient_name || (b.patient ? `${b.patient.first_name || ''} ${b.patient.last_name || ''}`.trim() : 'Unknown Patient'),
        patient_mr: b.patient_mr || b.patient?.mr_number || 'MR-N/A',
        staff_name: b.assigned_staff_name || (b.assigned_staff ? `${b.assigned_staff.first_name || ''} ${b.assigned_staff.last_name || ''}`.trim() : null),
      }));
      set({ bookings: formatted });
      return formatted;
    } catch (err) {
      console.warn('[Store] fetchBookings error:', err);
    }
    return get().bookings;
  },
  addBooking: (booking) => set((s) => ({ bookings: [booking, ...s.bookings] })),
  createBooking: async (bookingData) => {
    try {
      const res = await apiFetch('/bookings/', {
        method: 'POST',
        body: JSON.stringify(bookingData),
      });
      const data = await res.json();
      if (res.ok) {
        await get().fetchBookings();
        return { success: true, data };
      } else {
        const errorMsg = data.detail || JSON.stringify(data);
        return { success: false, error: errorMsg };
      }
    } catch (err) {
      return { success: false, error: err.message };
    }
  },
  assignNurseToBooking: async (bookingId, assignmentData) => {
    const assignedOnIso = assignmentData.assignedOn || new Date().toISOString();
    // 1. Optimistic update
    set((s) => ({
      bookings: s.bookings.map(b => b.id === bookingId ? {
        ...b,
        assigned_staff: assignmentData.staff,
        staff_name: assignmentData.staff?.full_name,
        staff_employee_id: assignmentData.staff?.employee_id,
        staff_designation: assignmentData.staff ? `${assignmentData.staff.role_display || assignmentData.staff.role} ${assignmentData.staff.specialization ? `(${assignmentData.staff.specialization})` : ''}`.trim() : null,
        backup_staff: assignmentData.backupStaff,
        backup_staff_name: assignmentData.backupStaff?.full_name,
        backup_staff_employee_id: assignmentData.backupStaff?.employee_id,
        backup_staff_designation: assignmentData.backupStaff ? `${assignmentData.backupStaff.role_display || assignmentData.backupStaff.role} ${assignmentData.backupStaff.specialization ? `(${assignmentData.backupStaff.specialization})` : ''}`.trim() : null,
        care_manager_name: assignmentData.careManagerName || b.care_manager_name,
        clinical_requirements: assignmentData.clinicalRequirements || b.clinical_requirements,
        recurring_days: assignmentData.recurringDays,
        nurse_instructions: assignmentData.instructions,
        notes: assignmentData.instructions || b.notes,
        assigned_on: assignedOnIso,
        status: assignmentData.status || 'assigned',
        status_display: assignmentData.status === 'confirmed' ? 'Confirmed' : assignmentData.status === 'en_route' ? 'En Route' : 'Assigned'
      } : b)
    }));

    // 2. Persist to backend API if staff id is available
    if (assignmentData.staff?.id) {
      try {
        await apiFetch(`/bookings/${bookingId}/assign_staff/`, {
          method: 'POST',
          body: JSON.stringify({
            staff_id: assignmentData.staff.id,
            backup_staff_id: assignmentData.backupStaff?.id || null,
            supervisor_id: assignmentData.supervisorId || assignmentData.supervisor?.id || null,
            buddy_staff_id: assignmentData.buddyStaffId || assignmentData.buddyStaff?.id || null,
            transport_driver_name: assignmentData.transportDriverName || '',
            transport_driver_phone: assignmentData.transportDriverPhone || '',
            transport_pickup_time: assignmentData.transportPickupTime || '',
            care_manager_name: assignmentData.careManagerName || '',
            clinical_requirements: assignmentData.clinicalRequirements || '',
            instructions: assignmentData.instructions || '',
            status: assignmentData.status || 'assigned',
            recurring_days: assignmentData.recurringDays || [],
            recurrence_end_date: assignmentData.recurrenceEndDate || null,
            generate_recurring: true,
          }),
        });
        await get().fetchBookings();
      } catch (err) {
        console.warn('[Store] assign_staff error:', err);
      }
    }
  },
  updateBookingStatus: async (bookingId, status) => {
    // 1. Optimistic update
    set((s) => ({
      bookings: s.bookings.map(b => b.id === bookingId ? {
        ...b,
        status,
        status_display: status === 'in_progress' ? 'In Progress' : status === 'completed' ? 'Completed' : status.charAt(0).toUpperCase() + status.slice(1)
      } : b)
    }));
    // 2. Persist to backend PATCH /bookings/{id}/
    try {
      await apiFetch(`/bookings/${bookingId}/`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await get().fetchBookings();
    } catch (err) {
      console.warn('[Store] updateBookingStatus error:', err);
    }
  },
  staff: [],
  selectedStaff: null,
  setSelectedStaff: (s_) => set({ selectedStaff: s_ }),
  fetchStaff: async () => {
    if (isClinicianOrFamily(get().currentRole)) return get().staff;
    try {
      const res = await apiFetch('/staff/members/');
      if (res.ok) {
        const data = await res.json();
        const items = Array.isArray(data) ? data : (data.results || []);
        set({ staff: items });
        return items;
      }
    } catch (err) {
      console.warn('[Store] fetchStaff error:', err);
    }
    return get().staff;
  },
  createStaffMember: async (staffData) => {
    try {
      const isFormData = typeof FormData !== 'undefined' && staffData instanceof FormData;
      const res = await apiFetch('/staff/members/', {
        method: 'POST',
        body: isFormData ? staffData : JSON.stringify(staffData),
      });
      const data = await res.json();
      if (res.ok) {
        await get().fetchStaff();
        return { success: true, data };
      } else {
        const errorMsg = data.username?.[0] || data.password?.[0] || data.password_confirm?.[0] || data.non_field_errors?.[0] || data.photo?.[0] || data.id_card_front?.[0] || data.id_card_back?.[0] || data.detail || (typeof data === 'string' ? data : JSON.stringify(data));
        return { success: false, error: errorMsg };
      }
    } catch (err) {
      return { success: false, error: err.message || 'Network error creating staff member' };
    }
  },
  toggleStaffStatus: async (staffId, reason = '') => {
    try {
      const payload = reason ? { reason } : {};
      const res = await apiFetch(`/staff/members/${staffId}/toggle-status/`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        await get().fetchStaff();
        return { success: true, data };
      }
      return { success: false, error: data.detail || data.error || 'Failed to update staff status' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },
  clearMustChangePassword: () => {
    set((s) => {
      const nextUser = s.currentUser ? { ...s.currentUser, must_change_password: false } : s.currentUser;
      try {
        if (nextUser) localStorage.setItem('currentUser', JSON.stringify(nextUser));
      } catch {
        // ignore storage errors
      }
      return { currentUser: nextUser };
    });
  },
  setStaffPassword: async (staffId, password, passwordConfirm) => {
    try {
      const res = await apiFetch(`/staff/members/${staffId}/set-password/`, {
        method: 'POST',
        body: JSON.stringify({ password, password_confirm: passwordConfirm }),
      });
      const data = await res.json();
      if (res.ok) {
        return { success: true, message: data.message };
      }
      const errorMsg = data.password?.[0] || data.password_confirm?.[0] || data.error || 'Failed to update password';
      return { success: false, error: errorMsg };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },
  updateStaffMember: async (staffId, updatedFields) => {
    try {
      const isFormData = typeof FormData !== 'undefined' && updatedFields instanceof FormData;
      const res = await apiFetch(`/staff/members/${staffId}/`, {
        method: 'PATCH',
        body: isFormData ? updatedFields : JSON.stringify(updatedFields),
      });
      if (res.ok) {
        await get().fetchStaff();
      }
    } catch (err) {
      console.warn('[Store] updateStaffMember API error, applying local state update:', err);
    }
    set((s) => {
      const updatedStaff = s.staff.map((m) => {
        if (m.id === staffId) {
          const merged = { ...m, ...updatedFields };
          if (updatedFields.first_name || updatedFields.last_name) {
            merged.full_name = `${updatedFields.first_name || m.first_name || ''} ${updatedFields.last_name || m.last_name || ''}`.trim() || merged.full_name;
          }
          return merged;
        }
        return m;
      });
      const nextSelected = s.selectedStaff && s.selectedStaff.id === staffId
        ? { ...s.selectedStaff, ...updatedFields, full_name: updatedStaff.find(m => m.id === staffId)?.full_name || s.selectedStaff.full_name }
        : s.selectedStaff;
      return { staff: updatedStaff, selectedStaff: nextSelected };
    });
    return { success: true };
  },
  deleteStaffMember: async (staffId) => {
    try {
      const res = await apiFetch(`/staff/members/${staffId}/`, {
        method: 'DELETE',
      });
      if (res.status === 409) {
        const data = await res.json().catch(() => ({}));
        return { success: false, conflict: true, error: data.detail || 'Cannot delete staff with records. Deactivate instead.' };
      }
      if (res.ok || res.status === 204) {
        await get().fetchStaff();
        set((s) => ({
          staff: s.staff.filter((m) => m.id !== staffId),
          selectedStaff: s.selectedStaff?.id === staffId ? null : s.selectedStaff,
        }));
        return { success: true };
      }
      const data = await res.json().catch(() => ({}));
      return { success: false, error: data.detail || 'Failed to delete staff member.' };
    } catch (err) {
      console.warn('[Store] deleteStaffMember API error:', err);
      return { success: false, error: err.message };
    }
  },

  deactivateStaffMember: async (staffId, reason) => {
    try {
      const res = await apiFetch(`/staff/members/${staffId}/deactivate/`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        await get().fetchStaff();
        return { success: true, message: data.message };
      }
      return { success: false, error: data.detail || data.error || 'Failed to deactivate staff.' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },

  reactivateStaffMember: async (staffId) => {
    try {
      const res = await apiFetch(`/staff/members/${staffId}/reactivate/`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        await get().fetchStaff();
        return { success: true, message: data.message };
      }
      return { success: false, error: data.detail || data.error || 'Failed to reactivate staff.' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },

  /**
   * Rate a staff member.
   * Optimistically updates the local staff array then persists to backend.
   * Called from the FamilyPortal after a completed visit.
   */
  rateStaff: async (staffId, newRating) => {
    // Optimistic update — recalculate rolling average with the new rating
    set((s) => ({
      staff: s.staff.map((m) => {
        if (String(m.id) !== String(staffId)) return m;
        // Simple rolling average: new_rating = (old * reviews + new) / (reviews + 1)
        const reviews = m.total_reviews || 10;
        const avg = ((parseFloat(m.rating) * reviews) + parseFloat(newRating)) / (reviews + 1);
        return { ...m, rating: parseFloat(avg.toFixed(2)), total_reviews: reviews + 1 };
      }),
    }));
    // Persist to backend (graceful failure — UI is already updated)
    try {
      await apiFetch(`/staff/members/${staffId}/rate/`, {
        method: 'POST',
        body: JSON.stringify({ rating: newRating }),
      });
    } catch (e) {
      console.warn('[Store] rateStaff persist error (non-fatal):', e);
    }
    return { success: true };
  },

  /**
   * Create a patient portal login (Django user with patient_family role).
   * Called from AddPatientModal after a patient record is created.
   * Returns { success, data, error }.
   */
  createPatientPortalUser: async (patientId, username) => {
    try {
      const payload = {};
      if (username) payload.username = username;
      const res = await apiFetch(`/patients/${patientId}/create_portal_user/`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));  
      if (res.ok) {
        // Refresh patients list so has_portal_account badge updates immediately
        await get().fetchPatients();
        const updated = get().patients.find((p) => p.id === patientId);
        if (updated && get().selectedPatient?.id === patientId) {
          set({ selectedPatient: updated });
        }
        return { success: true, data };
      }
      const errorMsg = data.detail || data.username?.[0] || data.error || JSON.stringify(data);
      return { success: false, error: errorMsg };
    } catch (err) {
      console.warn('[Store] createPatientPortalUser error:', err);
      return { success: false, error: err.message || 'Network error creating portal user.' };
    }
  },

  /**
   * Reset the portal password for a patient's linked family account.
   * Returns { success, username, new_password } on success.
   */
  resetPatientPortalPassword: async (patientId) => {
    try {
      const res = await apiFetch(`/patients/${patientId}/reset_portal_password/`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) return { success: true, username: data.username, new_password: data.new_password };
      const errorMsg = data.error || data.detail || 'Failed to reset portal password.';
      return { success: false, error: errorMsg };
    } catch (err) {
      console.warn('[Store] resetPatientPortalPassword error:', err);
      return { success: false, error: err.message || 'Network error resetting portal password.' };
    }
  },

  // ── LMS — Staff Training Module ────────────────────────────────────────────
  lmsCourses: [],
  lmsAssignments: [],
  staffTrainingData: {},   // keyed by staff_id
  lmsCertificates: [],
  staffCertificatesData: {}, // keyed by staff_id

  fetchCourses: async () => {
    try {
      const res = await apiFetch('/lms/courses/');
      if (res.ok) {
        const data = await res.json();
        const items = Array.isArray(data) ? data : (data.results || []);
        set({ lmsCourses: items });
        return items;
      }
    } catch (err) {
      console.warn('[Store] fetchCourses error:', err);
    }
    return get().lmsCourses;
  },

  createCourse: async (courseData) => {
    try {
      const res = await apiFetch('/lms/courses/', {
        method: 'POST',
        body: JSON.stringify(courseData),
      });
      const data = await res.json();
      if (res.ok) {
        await get().fetchCourses();
        return { success: true, data };
      }
      return { success: false, error: data.detail || JSON.stringify(data) };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },

  updateCourse: async (courseId, courseData) => {
    try {
      const res = await apiFetch(`/lms/courses/${courseId}/`, {
        method: 'PATCH',
        body: JSON.stringify(courseData),
      });
      const data = await res.json();
      if (res.ok) { await get().fetchCourses(); return { success: true, data }; }
      return { success: false, error: data.detail || JSON.stringify(data) };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },

  deleteCourse: async (courseId) => {
    try {
      const res = await apiFetch(`/lms/courses/${courseId}/`, { method: 'DELETE' });
      if (res.ok || res.status === 204) { await get().fetchCourses(); return { success: true }; }
      return { success: false, error: 'Failed to delete course' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },

  createLecture: async (lectureData) => {
    // lectureData may be a FormData (for file upload) or plain JSON
    try {
      const isFormData = lectureData instanceof FormData;
      const res = await apiFetch('/lms/lectures/', {
        method: 'POST',
        body: isFormData ? lectureData : JSON.stringify(lectureData),
        headers: isFormData ? {} : { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      if (res.ok) { await get().fetchCourses(); return { success: true, data }; }
      return { success: false, error: data.detail || JSON.stringify(data) };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },

  deleteLecture: async (lectureId) => {
    try {
      const res = await apiFetch(`/lms/lectures/${lectureId}/`, { method: 'DELETE' });
      if (res.ok || res.status === 204) { await get().fetchCourses(); return { success: true }; }
      return { success: false, error: 'Failed to delete lecture' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },

  assignCourse: async (courseId, staffIds, dueDate = null, isMandatory = false) => {
    try {
      const res = await apiFetch(`/lms/courses/${courseId}/assign/`, {
        method: 'POST',
        body: JSON.stringify({ staff_ids: staffIds, due_date: dueDate, is_mandatory: isMandatory }),
      });
      const data = await res.json();
      if (res.ok) { await get().fetchLmsAssignments(); return { success: true, data }; }
      return { success: false, error: data.error || data.detail || JSON.stringify(data) };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },

  fetchLmsAssignments: async (params = {}) => {
    try {
      let url = '/lms/assignments/';
      const qs = new URLSearchParams(params).toString();
      if (qs) url += '?' + qs;
      const res = await apiFetch(url);
      if (res.ok) {
        const data = await res.json();
        const items = Array.isArray(data) ? data : (data.results || []);
        set({ lmsAssignments: items });
        return items;
      }
    } catch (err) {
      console.warn('[Store] fetchLmsAssignments error:', err);
    }
    return get().lmsAssignments;
  },

  /**
   * Fetch all course assignments for a specific staff member.
   * Used by the Staff Profile Training tab.
   */
  fetchStaffTraining: async (staffId) => {
    try {
      const res = await apiFetch(`/lms/staff/${staffId}/training/`);
      if (res.ok) {
        const data = await res.json();
        set((s) => ({ staffTrainingData: { ...s.staffTrainingData, [staffId]: data } }));
        return data;
      }
    } catch (err) {
      console.warn('[Store] fetchStaffTraining error:', err);
    }
    return [];
  },

  /**
   * Watch-progress ping — mirrors the GPS 30-second ping architecture.
   * Called by the video player every 30 seconds.
   */
  postLectureProgress: async (lectureId, watchedSeconds, percentage, staffId = null) => {
    try {
      const body = { watched_seconds: watchedSeconds, percentage };
      if (staffId) body.staff_id = staffId;
      const res = await apiFetch(`/lms/lectures/${lectureId}/progress/`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      if (res.ok) return { success: true, data: await res.json() };
      return { success: false };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },

  /**
   * Download certificate PDF as a blob and trigger browser download.
   */
  downloadCertificate: async (assignmentId, certNumber = 'certificate') => {
    try {
      const { API_BASE, getAuthToken } = await import('../services/api.js');
      const token = getAuthToken();
      const res = await fetch(`${API_BASE}/lms/assignments/${assignmentId}/certificate/`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) return { success: false, error: 'Failed to download certificate' };
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${certNumber}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },

  /**
   * Fetch all certificates (LMS Course Completion + General Manual Certificates).
   */
  fetchCertificates: async (params = {}) => {
    try {
      let url = '/lms/certificates/';
      const qs = new URLSearchParams(params).toString();
      if (qs) url += '?' + qs;
      const res = await apiFetch(url);
      if (res.ok) {
        const data = await res.json();
        const items = Array.isArray(data) ? data : (data.results || []);
        set({ lmsCertificates: items });
        return items;
      }
    } catch (err) {
      console.warn('[Store] fetchCertificates error:', err);
    }
    return get().lmsCertificates;
  },

  /**
   * Manually generate a certificate via the Admin Certificate Generator Tool.
   */
  generateCertificate: async (certData) => {
    try {
      const res = await apiFetch('/lms/certificates/', {
        method: 'POST',
        body: JSON.stringify(certData),
      });
      const data = await res.json();
      if (res.ok) {
        await get().fetchCertificates();
        if (certData.staff) {
          await get().fetchStaffCertificates(certData.staff);
        }
        return { success: true, data };
      }

      // Parse validation errors into human-readable text
      let errorMsg = 'Failed to generate certificate.';
      if (typeof data === 'string') {
        errorMsg = data;
      } else if (data.error && typeof data.error === 'string') {
        errorMsg = data.error;
      } else if (data.detail && typeof data.detail === 'string') {
        errorMsg = data.detail;
      } else if (data.assignment) {
        const asgnErr = Array.isArray(data.assignment) ? data.assignment[0] : data.assignment;
        if (typeof asgnErr === 'string' && asgnErr.toLowerCase().includes('already exists')) {
          errorMsg = 'A certificate has already been issued for this course assignment.';
        } else {
          errorMsg = `Course Assignment error: ${asgnErr}`;
        }
      } else {
        const parts = [];
        for (const [k, v] of Object.entries(data)) {
          const val = Array.isArray(v) ? v.join(', ') : String(v);
          const field = k.replace(/_/g, ' ');
          parts.push(`${field}: ${val}`);
        }
        if (parts.length > 0) errorMsg = parts.join('; ');
      }
      return { success: false, error: errorMsg };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },

  /**
   * Fetch all certificates issued to a specific staff member.
   */
  fetchStaffCertificates: async (staffId) => {
    try {
      const res = await apiFetch(`/lms/staff/${staffId}/certificates/`);
      if (res.ok) {
        const data = await res.json();
        const items = Array.isArray(data) ? data : (data.results || []);
        set((s) => ({ staffCertificatesData: { ...s.staffCertificatesData, [staffId]: items } }));
        return items;
      }
    } catch (err) {
      console.warn('[Store] fetchStaffCertificates error:', err);
    }
    return [];
  },

  /**
   * Download any certificate directly by its certificate database ID or certificate_id.
   */
  downloadCertificateById: async (certId, filename = 'certificate') => {
    try {
      const { API_BASE, getAuthToken } = await import('../services/api.js');
      const token = getAuthToken();
      const res = await fetch(`${API_BASE}/lms/certificates/${certId}/download/`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) return { success: false, error: 'Failed to download certificate' };
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${filename}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },

  // ── Patients ──────────────────────────────────────────────────────────────
  patients: [],
  selectedPatient: typeof window !== 'undefined' ? JSON.parse(localStorage.getItem('selectedPatient') || 'null') : null,
  setSelectedPatient: (p) => {
    try {
      if (p) localStorage.setItem('selectedPatient', JSON.stringify(p));
      else localStorage.removeItem('selectedPatient');
    } catch (e) { }
    set({ selectedPatient: p });
  },
  fetchPatients: async () => {
    const role = get().currentRole;
    if (isClinicianOrFamily(role)) {
      if (role === 'patient_family') {
        set({ patients: [] });
        return [];
      }
      try {
        const items = await fetchAllPaginated('/staff-portal/patients/');
        set({ patients: items });
        return items;
      } catch (err) {
        console.warn('[Store] fetchPatients clinician error:', err);
      }
      set({ patients: [] });
      return [];
    }
    try {
      const items = await fetchAllPaginated('/patients/');
      set({ patients: items });
      return items;
    } catch (err) {
      console.warn('[Store] fetchPatients error:', err);
    }
    set({ patients: [] });
    return [];
  },
  createPatient: async (patientData) => {
    try {
      const res = await apiFetch('/patients/', {
        method: 'POST',
        body: JSON.stringify(patientData),
      });
      const data = await res.json();
      if (res.ok) {
        await get().fetchPatients();
        return { success: true, data };
      }
      const errorMsg = data.detail || (typeof data === 'object' ? Object.entries(data).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join(' | ') : String(data));
      return { success: false, error: errorMsg };
    } catch (err) {
      return { success: false, error: err.message || 'Network error creating patient' };
    }
  },
  addPatient: (patient) => set((s) => ({ patients: [patient, ...s.patients] })),
  updatePatient: async (id, updatedFields) => {
    try {
      const res = await apiFetch(`/patients/${id}/`, {
        method: 'PATCH',
        body: JSON.stringify(updatedFields),
      });
      if (res.ok) {
        await get().fetchPatients();
      }
    } catch (err) {
      console.warn('[Store] updatePatient API error, applying local state update:', err);
    }
    set((s) => {
      const updatedPatients = s.patients.map((p) => {
        if (p.id === id) {
          const merged = { ...p, ...updatedFields };
          if (updatedFields.first_name || updatedFields.last_name) {
            merged.full_name = `${updatedFields.first_name || p.first_name || ''} ${updatedFields.last_name || p.last_name || ''}`.trim() || merged.full_name;
          }
          return merged;
        }
        return p;
      });
      const nextSelected = s.selectedPatient && s.selectedPatient.id === id
        ? { ...s.selectedPatient, ...updatedFields, full_name: updatedPatients.find(p => p.id === id)?.full_name || s.selectedPatient.full_name }
        : s.selectedPatient;
      return { patients: updatedPatients, selectedPatient: nextSelected };
    });
    return { success: true };
  },
  deletePatient: async (id) => {
    try {
      const res = await apiFetch(`/patients/${id}/`, {
        method: 'DELETE',
      });
      if (res.ok || res.status === 204) {
        await get().fetchPatients();
      }
    } catch (err) {
      console.warn('[Store] deletePatient API error, applying local state delete:', err);
    }
    set((s) => ({
      patients: s.patients.filter((p) => p.id !== id),
      selectedPatient: s.selectedPatient?.id === id ? null : s.selectedPatient,
    }));
    return { success: true };
  },
  convertPatientToLongTerm: async (patientId) => {
    try {
      const res = await apiFetch(`/patients/${patientId}/convert-to-long-term/`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { success: false, error: data.detail || data.error || 'Failed to admit patient as long term.' };
      }
      await Promise.all([get().fetchPatients(), get().fetchBookings()]);
      set((s) => ({
        selectedPatient: s.selectedPatient?.id === patientId
          ? { ...s.selectedPatient, care_type: 'LONG_TERM' }
          : s.selectedPatient,
      }));
      return { success: true, data };
    } catch (err) {
      return { success: false, error: err?.message || 'Network error while converting patient.' };
    }
  },

  // ── Load All Active Data ──────────────────────────────────────────────────
  fetchAllData: async () => {
    const role = get().currentRole;
    if (isClinicianOrFamily(role)) {
      // Clinician and family portals call staff-portal/family endpoints only.
      // Global admin stores must not fetch or poll for clinical or family roles.
      return;
    }
    await Promise.allSettled([
      get().fetchStaff(),
      get().fetchPatients(),
      get().fetchBookings(),
      get().fetchLiveVisits(),
      get().fetchActiveSOS(),
      get().fetchAlertRules(),
      get().fetchInvoices(),
      get().fetchCatalog(),
    ]);
  },

  // ── Service Catalogue ─────────────────────────────────────────────────────
  // Defaults to offline fallback from serviceCatalog.js; updated dynamically via GET /api/services/catalog/
  catalog: SERVICE_CATALOG_ITEMS,
  catalogLoaded: false,
  fetchCatalog: async () => {
    if (isClinicianOrFamily(get().currentRole)) return get().catalog;
    try {
      let res = await apiFetch('/services/catalog/');
      if (!res.ok) {
        // Fallback to public endpoint if unauthenticated
        res = await apiFetch('/services/catalog/public/');
      }
      if (res.ok) {
        const data = await res.json();
        const items = Array.isArray(data) ? data : (data.results || []);
        if (items && items.length > 0) {
          const normalized = items.map((apiItem) => {
            const fallback = SERVICE_CATALOG_ITEMS.find(
              (fb) => fb.name.toLowerCase() === apiItem.name.toLowerCase() && fb.category === apiItem.category
            ) || SERVICE_CATALOG_ITEMS.find(
              (fb) => fb.name.toLowerCase() === apiItem.name.toLowerCase()
            );
            return {
              ...(fallback || {}),
              ...apiItem,
              price_min: apiItem.price_min != null ? Number(apiItem.price_min) : (fallback?.price_min ?? null),
              price_max: apiItem.price_max != null ? Number(apiItem.price_max) : (fallback?.price_max ?? null),
              price_text: apiItem.price_text || fallback?.price_text || '',
            };
          });
          set({ catalog: normalized, catalogLoaded: true });
          return normalized;
        }
      }
    } catch (err) {
      console.warn('[Store] fetchCatalog network error, retaining offline fallback catalogue:', err);
    }
    return get().catalog;
  },

  // ── CRM Leads ─────────────────────────────────────────────────────────────
  leads: [],

  addLead: (lead) => set((s) => ({ leads: [lead, ...s.leads] })),
  updateLeadStage: (id, newStage) => set((s) => ({
    leads: s.leads.map(l => l.id === id ? { ...l, stage: newStage } : l)
  })),

  // ── Billing Invoices ──────────────────────────────────────────────────────
  invoices: [],
  addInvoice: (inv) => set((s) => ({ invoices: [inv, ...s.invoices] })),
  recordInvoicePayment: async (invoiceId, payment) => {
    // 1. Optimistic update
    set((s) => ({
      invoices: s.invoices.map(inv => {
        if (inv.id === invoiceId) {
          const paid = (inv.amount_paid || 0) + Number(payment.amount || 0);
          const bal = (inv.total || 0) - paid;
          const st = bal <= 0 ? 'paid' : 'partial';
          return {
            ...inv,
            amount_paid: paid,
            balance_due: Math.max(0, bal),
            status: st,
            status_display: st.charAt(0).toUpperCase() + st.slice(1),
            payments: [...(inv.payments || []), payment]
          };
        }
        return inv;
      })
    }));

    // 2. Persist to backend
    try {
      const methodKey = (payment.method || 'cash').toLowerCase().replace(/\s+/g, '_');
      const res = await apiFetch(`/billing/invoices/${invoiceId}/record_payment/`, {
        method: 'POST',
        body: JSON.stringify({
          amount: payment.amount,
          method: methodKey,
          reference: payment.reference || '',
          notes: payment.notes || '',
        }),
      });
      if (res.ok) {
        await get().fetchInvoices();
        return { success: true };
      }
    } catch (err) {
      console.warn('[Store] recordInvoicePayment backend sync error:', err);
    }
    return { success: true };
  },
  sendInvoice: async (invoiceId) => {
    try {
      const res = await apiFetch(`/billing/invoices/${invoiceId}/send_invoice/`, {
        method: 'POST',
      });
      if (res.ok) {
        const data = await res.json();
        return { success: true, data };
      }
      return { success: false, error: 'Failed to send invoice' };
    } catch (err) {
      console.warn('[Store] sendInvoice error:', err);
      return { success: false, error: err.message };
    }
  },

  // ── Daily Patient Visit Reports ────────────────────────────────────────────
  dailyReports: [],
  addDailyReport: (report) => set((s) => ({ dailyReports: [report, ...s.dailyReports] })),

  // ── Patient EMR Clinical Forms (Form A, Form B, Form C) ───────────────────
  nurseNotes: [],
  addNurseNote: (newNote) => set((s) => {
    const user = s.currentUser;
    const authorName = user?.full_name || (s.currentRole === 'doctor' ? 'Doctor' : 'Staff Nurse');
    const authorRole = user?.role_display || (s.currentRole === 'doctor' ? 'Consultant Physician' : 'Registered Nurse');

    const entry = {
      id: Date.now(),
      patient_id: newNote.patient_id,
      doctor_name: newNote.doctor_name || 'Attending Physician',
      ward_room: newNote.ward_room || 'Home Care Bed',
      recorded_by_name: `${authorName}`,
      recorded_by_role: authorRole,
      recorded_at: newNote.recorded_at || new Date().toISOString(),
      note: newNote.note,
      is_flagged: Boolean(newNote.is_flagged),
      addenda: []
    };
    return { nurseNotes: [entry, ...s.nurseNotes] };
  }),

  addNurseAddendum: (noteId, addendumText) => set((s) => {
    const user = s.currentUser;
    const authorName = user?.full_name || (s.currentRole === 'doctor' ? 'Doctor' : 'Staff Nurse');
    const newAddendum = {
      id: `add-${Date.now()}`,
      text: addendumText,
      created_by: authorName,
      created_at: new Date().toISOString()
    };
    return {
      nurseNotes: s.nurseNotes.map(n => n.id === noteId ? { ...n, addenda: [...(n.addenda || []), newAddendum] } : n)
    };
  }),

  vitals: [],
  addVitalReading: (reading) => set((s) => {
    const user = s.currentUser;
    const authorName = user?.full_name ? `${user.full_name} (${user.role_display || 'Staff'})` : 'Staff Nurse';

    // AI Anomaly Detection Logic
    const anomalies = [];
    const sys = Number(reading.blood_pressure_systolic);
    const dia = Number(reading.blood_pressure_diastolic);
    const temp = Number(reading.temperature);
    const pulse = Number(reading.heart_rate);
    const spo2 = Number(reading.spo2);
    const bsr = Number(reading.bsr);

    if (sys && sys > 140) anomalies.push(`High Systolic BP (${sys} mmHg)`);
    if (sys && sys < 90) anomalies.push(`Low Systolic BP (${sys} mmHg)`);
    if (dia && dia > 90) anomalies.push(`High Diastolic BP (${dia} mmHg)`);
    if (temp && temp > 38.0) anomalies.push(`Fever Alert (${temp}°C)`);
    if (temp && temp < 35.5) anomalies.push(`Hypothermia Alert (${temp}°C)`);
    if (pulse && pulse > 100) anomalies.push(`Tachycardia (${pulse} bpm)`);
    if (pulse && pulse < 60) anomalies.push(`Bradycardia (${pulse} bpm)`);
    if (spo2 && spo2 < 95) anomalies.push(`Hypoxia Warning (SpO2 ${spo2}%)`);
    if (bsr && bsr > 180) anomalies.push(`Hyperglycemia (BSR ${bsr} mg/dL)`);
    if (bsr && bsr < 70) anomalies.push(`Hypoglycemia (BSR ${bsr} mg/dL)`);

    const newReading = {
      id: Date.now(),
      patient_id: reading.patient_id,
      consultant_name: reading.consultant_name || 'Attending Physician',
      ward_room: reading.ward_room || 'Home Care Bed',
      recorded_by_name: authorName,
      recorded_at: reading.recorded_at || new Date().toISOString(),
      blood_pressure_systolic: sys || null,
      blood_pressure_diastolic: dia || null,
      heart_rate: pulse || null,
      temperature: temp || null,
      spo2: spo2 || null,
      respiratory_rate: Number(reading.respiratory_rate) || null,
      weight_kg: Number(reading.weight_kg) || null,
      intake_ng: Number(reading.intake_ng) || 0,
      intake_iv: Number(reading.intake_iv) || 0,
      output_urine: Number(reading.output_urine) || 0,
      output_drain: Number(reading.output_drain) || 0,
      bsr: bsr || null,
      insulin: reading.insulin || '',
      notes: reading.notes || '',
      anomalies: anomalies
    };

    let updatedAlerts = s.alerts;
    if (anomalies.length > 0) {
      const alertItem = {
        id: `vitals-alert-${Date.now()}`,
        type: 'sos',
        severity: 'critical',
        title: `AI Vitals Anomaly Flagged — ${anomalies[0]}`,
        message: `Patient ID #${reading.patient_id || 'N/A'}: ${anomalies.join(', ')}. Recorded by ${authorName}.`,
        time: new Date().toISOString(),
        dismissible: true
      };
      updatedAlerts = [alertItem, ...s.alerts];
    }

    return {
      vitals: [newReading, ...s.vitals],
      alerts: updatedAlerts
    };
  }),

  marMedications: [],
  addMarMedication: (med) => set((s) => {
    const todayStr = new Date().toISOString().substring(0, 10);
    const newMed = {
      id: Date.now(),
      patient_id: med.patient_id,
      consultant_name: med.consultant_name || 'Attending Physician',
      ward_room: med.ward_room || 'Home Care Bed',
      brand_name: med.brand_name,
      generic_name: med.generic_name,
      dose: med.dose,
      route: med.route || 'PO (Oral)',
      frequency: med.frequency,
      start_date: med.start_date || todayStr,
      dc_date: med.dc_date || '',
      prescription_type: med.prescription_type || 'regular',
      is_discontinued: false,
      days: {
        1: { date: todayStr, given: false, time: null, nurse_name: null },
        2: { date: todayStr, given: false, time: null, nurse_name: null },
        3: { date: todayStr, given: false, time: null, nurse_name: null },
        4: { date: todayStr, given: false, time: null, nurse_name: null },
        5: { date: todayStr, given: false, time: null, nurse_name: null },
        6: { date: todayStr, given: false, time: null, nurse_name: null },
        7: { date: todayStr, given: false, time: null, nurse_name: null },
      }
    };
    return { marMedications: [newMed, ...s.marMedications] };
  }),

  administerMarDose: (medId, dayKey = 7) => set((s) => {
    const user = s.currentUser;
    const nurseName = user?.full_name ? `${user.full_name} (${user.role_display || 'Nurse'})` : 'Staff Nurse';
    const currentTimeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    return {
      marMedications: s.marMedications.map(med => {
        if (med.id === medId) {
          const updatedDays = { ...med.days };
          updatedDays[dayKey] = {
            ...updatedDays[dayKey],
            given: true,
            time: currentTimeStr,
            nurse_name: nurseName
          };
          return { ...med, days: updatedDays };
        }
        return med;
      })
    };
  }),

  discontinueMarMedication: (medId) => set((s) => ({
    marMedications: s.marMedications.map(m => m.id === medId ? { ...m, is_discontinued: true } : m)
  })),

  // ── User Management & RBAC Matrix ─────────────────────────────────────────
  systemUsers: [],
  addSystemUser: (user) => set((s) => ({ systemUsers: [user, ...s.systemUsers] })),
  toggleUserStatus: (id) => set((s) => ({
    systemUsers: s.systemUsers.map(u => u.id === id ? { ...u, status: u.status === 'active' ? 'suspended' : 'active' } : u)
  })),
  deleteSystemUser: (id) => set((s) => ({
    systemUsers: s.systemUsers.filter(u => u.id !== id)
  })),

  permissionMatrix: INITIAL_PERMISSION_MATRIX,
  togglePermission: (role, moduleName, permKey) => set((s) => ({
    permissionMatrix: {
      ...s.permissionMatrix,
      [role]: {
        ...s.permissionMatrix[role],
        [moduleName]: {
          ...s.permissionMatrix[role]?.[moduleName],
          [permKey]: !s.permissionMatrix[role]?.[moduleName]?.[permKey]
        }
      }
    }
  })),

  auditLogs: [],
  addAuditLog: (log) => set((s) => ({ auditLogs: [log, ...s.auditLogs] })),

  // ── Attendance & Leave Management ─────────────────────────────────────────
  leaveRequests: [],
  updateLeaveStatus: (id, newStatus) => set((s) => ({
    leaveRequests: s.leaveRequests.map(l => l.id === id ? { ...l, status: newStatus } : l)
  })),
  addLeaveRequest: (req) => set((s) => ({ leaveRequests: [req, ...s.leaveRequests] })),

  attendanceThresholds: ATTENDANCE_THRESHOLDS,
  updateAttendanceThresholds: (t) => set({ attendanceThresholds: t }),

  // ── CMS Content & Blog ────────────────────────────────────────────────────
  blogPosts: [],
  addBlogPost: (post) => set((s) => ({ blogPosts: [post, ...s.blogPosts] })),

  // ── Invoices & Real-Time Billing ──────────────────────────────────────────
  eventsWsConnected: false,
  setEventsWsConnected: (connected) => set({ eventsWsConnected: connected }),

  fetchInvoices: async () => {
    if (isClinicianOrFamily(get().currentRole)) {
      return [];
    }
    try {
      const res = await apiFetch('/billing/invoices/');
      if (res.ok) {
        const data = await res.json();
        const items = Array.isArray(data) ? data : (data.results || []);
        set({
          invoices: items.map(inv => ({
            ...inv,
            patient_name: inv.patient_name || (inv.patient ? `${inv.patient.first_name || ''} ${inv.patient.last_name || ''}`.trim() : 'Patient'),
            balance_due: Number(inv.balance_due ?? (Number(inv.total || 0) - Number(inv.amount_paid || 0))),
            isNew: false,
          }))
        });
      }
    } catch (err) {
      console.warn('[Store] fetchInvoices error:', err);
    }
  },

  handleRealtimeEvent: (payload) => {
    if (!payload || !payload.type) return;
    const { type, data } = payload;

    if (type === 'invoice.created') {
      const formatted = {
        ...data,
        isNew: true,
        patient_name: data.patient_name || `Patient #${data.patient_id || data.patient}`,
        balance_due: Number(data.balance ?? (Number(data.total || 0) - Number(data.paid_amount || 0))),
      };
      set((s) => ({
        invoices: [formatted, ...s.invoices.filter((i) => i.id !== data.id)],
      }));
      setTimeout(() => {
        set((s) => ({
          invoices: s.invoices.map((i) => (i.id === data.id ? { ...i, isNew: false } : i)),
        }));
      }, 6000);
    } else if (type === 'invoice.updated' || type === 'invoice.paid') {
      set((s) => ({
        invoices: s.invoices.map((i) => {
          if (i.id === data.id) {
            return {
              ...i,
              ...data,
              isUpdated: true,
              balance_due: Number(data.balance ?? (Number(data.total || 0) - Number(data.paid_amount || 0))),
            };
          }
          return i;
        }),
      }));
      setTimeout(() => {
        set((s) => ({
          invoices: s.invoices.map((i) => (i.id === data.id ? { ...i, isUpdated: false } : i)),
        }));
      }, 5000);
    } else if (type === 'form.submitted') {
      get().addAlert?.({
        id: Date.now(),
        type: 'info',
        title: 'New Form Submission',
        message: `Form "${data.template_title || 'Dynamic Form'}" was submitted by ${data.submitted_by_name || 'User'}`,
        timestamp: new Date().toISOString(),
      });
    } else if (type === 'course.assigned') {
      get().addAlert?.({
        id: Date.now(),
        type: 'info',
        title: 'Course Assigned',
        message: `New course assigned: "${data.course_title}"`,
        timestamp: new Date().toISOString(),
      });
    }
  },

  // ── Sidebar ───────────────────────────────────────────────────────────────
  sidebarOpen: false,
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
}));

// Wire centralized API client with the store's user token
setTokenGetter(() => useStore.getState()?.userToken);

// Wire store reference into the API refresh interceptor so it can:
//  - update userToken / refreshToken after a silent token refresh
//  - call logout() when the refresh token itself is expired
setStoreRef(useStore);

export default useStore;
