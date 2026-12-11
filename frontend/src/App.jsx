import React, { lazy, Suspense } from 'react';
import { Shield, Smartphone } from 'lucide-react';
import Sidebar from './components/Sidebar';
import Topbar from './components/Topbar';
import ChunkErrorBoundary from './components/ChunkErrorBoundary';
import useStore from './store/useStore';
import { ROLE_CONFIG } from './data/mockData';
import Login         from './pages/Login';
import FamilyPortal  from './pages/FamilyPortal';
import ForcePasswordChangeScreen from './components/ForcePasswordChangeScreen';
import { isClinicianRole, normalizeRole, getClinicianConfig } from './config/clinicianRoleConfig';
import { isAdminMergedPatientFileRole, resolvePageNavigationTarget } from './utils/navigationRoleHelpers';
import { useRealtimeEvents } from './hooks/useRealtimeEvents';

// Code-split page components for faster initial load
const Overview            = lazy(() => import('./pages/Overview'));
const LiveTracking        = lazy(() => import('./pages/LiveTracking'));
const Bookings            = lazy(() => import('./pages/Bookings'));
const Staff               = lazy(() => import('./pages/Staff'));
const StaffDuties         = lazy(() => import('./pages/StaffDuties'));
const Patients            = lazy(() => import('./pages/Patients'));
const Patient360          = lazy(() => import('./pages/Patient360'));
const Therapy             = lazy(() => import('./pages/Therapy'));
const AdminHR             = lazy(() => import('./pages/AdminHR'));
const Accounts            = lazy(() => import('./pages/Accounts'));
const Billing             = lazy(() => import('./pages/Billing'));
const CRM                 = lazy(() => import('./pages/CRM'));
const Reports             = lazy(() => import('./pages/Reports'));
const Analytics           = lazy(() => import('./pages/Analytics'));
const UserManagement      = lazy(() => import('./pages/UserManagement'));
const LMS                 = lazy(() => import('./pages/LMS'));
const MyTrainings         = lazy(() => import('./pages/MyTrainings'));
const Pharmacy            = lazy(() => import('./pages/Pharmacy'));
const PharmacyReports     = lazy(() => import('./pages/PharmacyReports'));
const PharmacyDailyReport = lazy(() => import('./pages/PharmacyDailyReport'));
const Equipment           = lazy(() => import('./pages/Equipment'));
const LabOrders           = lazy(() => import('./pages/LabOrders'));
const FormBuilder         = lazy(() => import('./pages/FormBuilder'));
const NurseHome           = lazy(() => import('./pages/NurseHome'));
const NursePatientDetail  = lazy(() => import('./pages/NursePatientDetail'));
const NurseDocs           = lazy(() => import('./pages/NurseDocs'));
const NurseReviews        = lazy(() => import('./pages/NurseReviews'));
const NurseComplaints     = lazy(() => import('./pages/NurseComplaints'));
const NurseLeave          = lazy(() => import('./pages/NurseLeave'));
const NursePermission     = lazy(() => import('./pages/NursePermission'));
const NurseResignation    = lazy(() => import('./pages/NurseResignation'));
const NurseTimesheet      = lazy(() => import('./pages/NurseTimesheet'));
const NursePolicies       = lazy(() => import('./pages/NursePolicies'));
const NurseCallHelp       = lazy(() => import('./pages/NurseCallHelp'));
const ClinicianHome       = lazy(() => import('./pages/ClinicianHome'));
const ClinicianPatientChart = lazy(() => import('./pages/ClinicianPatientChart'));
const PatientFile         = lazy(() => import('./pages/PatientFile'));
const ActivateStaff       = lazy(() => import('./pages/ActivateStaff'));
const MyOnboarding        = lazy(() => import('./pages/MyOnboarding'));

function PageSkeleton() {
  return (
    <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ height: 80, background: '#F1F5F9', borderRadius: 16, opacity: 0.6 }} />
      <div style={{ height: 280, background: '#F1F5F9', borderRadius: 16, opacity: 0.6 }} />
    </div>
  );
}

const PAGE_META = {
  'overview':       { title: 'Overview',            subtitle: 'Live operations at a glance' },
  'bookings':       { title: 'Bookings',            subtitle: 'Manage all patient visit bookings' },
  'live-tracking':  { title: 'Live Tracking',       subtitle: 'Real-time field staff GPS tracking' },
  'staff':          { title: 'Staff',               subtitle: 'Staff directory, roster and attendance' },
  'staff-duties':   { title: 'Staff Duties',        subtitle: 'Unified Staff Sheet & Duty Assignment' },
  'patients':       { title: 'Patients (EMR)',      subtitle: 'Electronic medical records' },
  'patient-360':    { title: 'Patient 360° Profile',subtitle: 'Comprehensive medical record & history' },
  'therapy':        { title: 'Therapy Services',    subtitle: 'Physio, Speech, Psychology, Dietetics' },
  'pharmacy':       { title: 'Pharmacy Orders',     subtitle: 'Medicine ordering, Rx verification & delivery tracking' },
  'pharmacy-reports': { title: 'Pharmacy Reports',  subtitle: 'Daily, weekly, monthly & all-time pharmacy financial summaries' },
  'pharmacy-daily-report': { title: 'Daily Report', subtitle: 'Pharmacy daily sales and expense submission' },
  'equipment':      { title: 'Equipment Rentals',   subtitle: 'Hospital equipment leasing, delivery & deposit refunds' },
  'lab-orders':     { title: 'Diagnostic Lab Orders',subtitle: 'At-home sample collection, phlebotomy & digital reports' },
  'forms':          { title: 'Form Builder',        subtitle: 'Dynamic forms, custom clinical intakes & surveys' },
  'admin-hr':       { title: 'Admin / HR',          subtitle: 'Announcements, docs, training & payroll' },
  'lms':            { title: 'Training / LMS',       subtitle: 'Course library, staff assignments & certificates' },
  'accounts':       { title: 'Accounts',            subtitle: 'Payments, invoices and revenue' },
  'billing':        { title: 'Billing & Invoicing', subtitle: 'Patient billing packages, invoices & ledger' },
  'crm':            { title: 'CRM / Leads Pipeline',subtitle: 'Inquiries, follow-ups, and lead conversion' },
  'reports':        { title: 'Reports',             subtitle: 'Operational reports and export' },
  'analytics':      { title: 'Analytics',           subtitle: 'Executive KPIs, trends, and service breakdown' },
  'users':          { title: 'Users & Permissions', subtitle: 'User accounts, role matrix, and audit trail' },
  'patient-file':   { title: 'Patient File',        subtitle: 'Electronic Medical Record & Clinical File' },
  'nurse-patient-detail': { title: 'Patient Clinical Chart', subtitle: 'Bedside care, MAR, vitals & doctor notes' },
  'patient-chart':  { title: 'Patient Clinical Chart', subtitle: 'Electronic Medical Record & Clinical History' },
  'my-docs':        { title: 'My Documents',        subtitle: 'Digital staff card, credentials & SOPs' },
  'my-reviews':     { title: 'My Reviews',          subtitle: 'Patient and family feedback ratings' },
  'my-trainings':   { title: 'My Trainings',        subtitle: 'Mandatory clinical courses & certifications' },
  'my-complaints':  { title: 'My Complaints',       subtitle: 'Confidential workplace & operational feedback' },
  'call-help':      { title: 'Call Help',           subtitle: 'Shift supervisor & emergency clinical hotline' },
  'leave-application': { title: 'Leave Application',subtitle: 'Annual, sick, and emergency leave requests' },
  'permission':     { title: 'Permission Request',  subtitle: 'Short partial-shift leave by time range' },
  'resignation':    { title: 'Resignation Notice',  subtitle: 'Employment transition & notice period' },
  'my-timesheet':   { title: 'My Timesheet',        subtitle: 'Electronic attendance and overtime records' },
  'company-policies': { title: 'Company Policies',  subtitle: 'Clinical hygiene & standard operating procedures' },
  'my-onboarding':    { title: 'My Onboarding',     subtitle: 'Trainee document submission and verification checklist' },
};

const PAGE_COMPONENTS = {
  'overview':       Overview,
  'bookings':       Bookings,
  'live-tracking':  LiveTracking,
  'staff':          Staff,
  'staff-duties':   StaffDuties,
  'patients':       Patients,
  'patient-360':    Patient360,
  'therapy':        Therapy,
  'pharmacy':       Pharmacy,
  'pharmacy-reports': PharmacyReports,
  'pharmacy-daily-report': PharmacyDailyReport,
  'equipment':      Equipment,
  'lab-orders':     LabOrders,
  'forms':          FormBuilder,
  'admin-hr':       AdminHR,
  'lms':            LMS,
  'accounts':       Accounts,
  'billing':        Billing,
  'crm':            CRM,
  'reports':        Reports,
  'analytics':      Analytics,
  'users':          UserManagement,
  'patient-file':   PatientFile,
  'nurse-patient-detail': NursePatientDetail,
  'patient-chart':  ClinicianPatientChart,
  'my-docs':        NurseDocs,
  'my-reviews':     NurseReviews,
  'my-trainings':   MyTrainings,
  'my-complaints':  NurseComplaints,
  'call-help':      NurseCallHelp,
  'leave-application': NurseLeave,
  'permission':     NursePermission,
  'resignation':    NurseResignation,
  'my-timesheet':   NurseTimesheet,
  'company-policies': NursePolicies,
  'my-onboarding':  MyOnboarding,
};

export default function App() {
  const isAuthenticated = useStore((s) => s.isAuthenticated);
  const activePage      = useStore((s) => s.activePage);
  const currentRole     = useStore((s) => s.currentRole);
  const currentUser     = useStore((s) => s.currentUser);
  const userToken       = useStore((s) => s.userToken);
  const fetchAllData    = useStore((s) => s.fetchAllData);

  // Wire unified WebSocket events channel (ws://<host>/ws/events/?token=<JWT>)
  useRealtimeEvents(isAuthenticated ? userToken : null);

  // Dev-only shell remount tracker: logs if App shell unmounts and remounts
  React.useEffect(() => {
    if (import.meta.env.DEV) {
      window.__appShellMountCount = (window.__appShellMountCount || 0) + 1;
      if (window.__appShellMountCount > 1) {
        console.warn(`[DEV] <AppShell> remounted! (Total mounts: ${window.__appShellMountCount})`);
      }
    }
  }, []);

  React.useEffect(() => {
    if (isAuthenticated && !isClinicianRole(currentRole) && currentRole !== 'pharmacy') {
      fetchAllData();
    }
  }, [isAuthenticated, currentRole, fetchAllData]);

  // Route guard: redirect restricted roles to their dedicated screens
  React.useEffect(() => {
    if (currentRole === 'pharmacy' && activePage !== 'pharmacy-daily-report') {
      useStore.getState().setActivePage('pharmacy-daily-report');
      return;
    }
    if (currentRole === 'nurse' && activePage === 'lms') {
      useStore.getState().setActivePage('my-trainings');
    }
    if (currentUser?.lifecycle_stage === 'trainee') {
      if (!['overview', 'my-onboarding'].includes(activePage)) {
        useStore.getState().setActivePage('overview');
      }
      return;
    }
    if (isAdminMergedPatientFileRole(currentRole) && activePage === 'patient-file') {
      const store = useStore.getState();
      const target = resolvePageNavigationTarget({ page: 'patient-file' }, currentRole, store.selectedPatient);
      store.navigateWithTarget(target);
    }
  }, [currentRole, activePage, currentUser?.lifecycle_stage]);

  // Public Staff Account Activation Route (/activate)
  const isActivateRoute = (typeof window !== 'undefined') && (
    window.location.pathname.startsWith('/activate') ||
    window.location.hash.includes('activate') ||
    activePage === 'activate'
  );
  if (isActivateRoute) {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <ActivateStaff />
      </Suspense>
    );
  }

  // Unauthenticated → Login Screen directly (no public website)
  if (!isAuthenticated) {
    return <Login />;
  }

  // Mobile-Only Account Guard: Field staff configured for mobile only must use the mobile app
  if (currentUser?.platform_allowed === 'mobile') {
    return (
      <div style={{ display: 'flex', minHeight: '100vh', width: '100vw', alignItems: 'center', justifyContent: 'center', background: 'var(--teal-900)', fontFamily: 'var(--font-body)', padding: 20 }}>
        <div className="card" style={{ maxWidth: 520, textAlign: 'center', padding: 40, borderTop: '4px solid var(--status-amber)' }}>
          <div style={{ width: 64, height: 64, borderRadius: '50%', background: 'rgba(245, 158, 11, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 20px', color: 'var(--status-amber)' }}>
            <Smartphone size={32} />
          </div>
          <h2 style={{ fontSize: '1.4rem', fontWeight: 800, color: 'var(--teal-900)', marginBottom: 12 }}>
            Mobile App Access Only
          </h2>
          <p style={{ fontSize: '0.92rem', color: 'var(--status-grey)', lineHeight: 1.6, marginBottom: 20 }}>
            Hello <strong>{currentUser.full_name || currentUser.username}</strong>. Your account is configured for <strong>Mobile Only</strong> access ({currentUser.role_display || 'Field Staff'}). Field visits, vitals recording, and clinical shift tasks must be performed through the <strong>HomeCare OS Mobile App</strong>.
          </p>
          <div style={{ background: 'var(--sage-50)', padding: 16, borderRadius: 'var(--radius-md)', marginBottom: 24, textAlign: 'left', fontSize: '0.85rem', color: 'var(--teal-800)' }}>
            <div>📱 <strong>Mobile App:</strong> Available on iOS & Android field devices</div>
            <div style={{ marginTop: 6 }}>🔒 <strong>Platform Allowed:</strong> Mobile Only</div>
          </div>
          <button className="btn btn-primary" style={{ width: '100%' }} onClick={() => useStore.getState().logout()}>
            Sign Out & Return to Login
          </button>
        </div>
      </div>
    );
  }

  // Force password change on first login when must_change_password is true
  if (currentUser?.must_change_password) {
    return <ForcePasswordChangeScreen />;
  }

  // Patient / Family Role → Family Portal Screen
  if (currentRole === 'patient_family' || activePage === 'family-portal') {
    return <FamilyPortal />;
  }

  // Role Access Guard: Check if the current role is authorized to view this page
  const allowedNav = ROLE_CONFIG[currentRole]?.nav || ['overview'];
  const isSuperAdmin = currentRole === 'super_admin' && currentUser?.role === 'super_admin';
  const clinician = isClinicianRole(currentRole);
  const clinicianConfig = clinician ? getClinicianConfig(currentRole) : null;
  const isNurse = normalizeRole(currentRole) === 'nurse';
  const isSupportOrFamilyRole = ['accountant', 'crm_executive', 'patient_family', 'pharmacy'].includes(currentRole);
  const isTrainee = currentUser?.lifecycle_stage === 'trainee';
  const isAllowed = currentRole === 'pharmacy'
    ? activePage === 'pharmacy-daily-report'
    : isTrainee
    ? ['overview', 'my-onboarding'].includes(activePage)
    : (
        isSuperAdmin ||
        allowedNav.includes(activePage) ||
        (activePage === 'patient-file' && (!isSupportOrFamilyRole && !isAdminMergedPatientFileRole(currentRole))) ||
        (activePage === 'patient-chart' && clinician) ||
        (activePage === 'nurse-patient-detail' && isNurse) ||
        (activePage === 'patient-360' && allowedNav.includes('patients')) ||
        (clinician && (activePage === 'pharmacy' || activePage === 'equipment'))
      );

  if (!isAllowed) {
    return (
      <div className="app-shell">
        <Sidebar />
        <div className="main-area">
          <Topbar pageTitle="Access Restricted" pageSubtitle="Insufficient Permissions" />
          <main className="page-content" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '60vh' }}>
            <div className="card" style={{ maxWidth: 480, textAlign: 'center', padding: 36, borderTop: '4px solid var(--status-red)' }}>
              <div style={{ width: 56, height: 56, borderRadius: '50%', background: 'rgba(239, 68, 68, 0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px', color: 'var(--status-red)' }}>
                <Shield size={28} />
              </div>
              <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--teal-900)', marginBottom: 8 }}>Access Restricted</h2>
              <p style={{ fontSize: '0.88rem', color: 'var(--status-grey)', lineHeight: 1.5, marginBottom: 20 }}>
                This module (<strong>{PAGE_META[activePage]?.title || activePage}</strong>) is locked down for Super Administrator access only. Your current role is <strong>{ROLE_CONFIG[currentRole]?.label || currentRole}</strong>.
              </p>
              <button className="btn btn-primary" onClick={() => useStore.getState().setActivePage('overview')}>
                Return to Overview
              </button>
            </div>
          </main>
        </div>
      </div>
    );
  }

  let PageComponent = PAGE_COMPONENTS[activePage] || Overview;
  let meta = PAGE_META[activePage] || { title: 'eHealth', subtitle: 'Hospital at Home' };

  if (activePage === 'overview') {
    if (isNurse) {
      PageComponent = NurseHome;
      meta = { title: 'Nurses Portal', subtitle: 'Live Clinical Duty Dashboard & Schedule' };
    } else if (clinician) {
      PageComponent = ClinicianHome;
      meta = { title: clinicianConfig?.title || 'Clinician Portal', subtitle: 'Live Clinical Duty Dashboard & Schedule' };
    } else {
      PageComponent = Overview;
    }
  } else if (activePage === 'patient-file' && isAdminMergedPatientFileRole(currentRole)) {
    PageComponent = Patients;
    meta = { title: 'Patients (EMR)', subtitle: 'Long Term (patient files) & Short Term Services' };
  } else if (activePage === 'patient-file' || activePage === 'patient-chart' || activePage === 'nurse-patient-detail') {
    PageComponent = PatientFile;
    meta = { title: 'Patient File', subtitle: 'Electronic Medical Record & Clinical File' };
  }

  return (
    <div className="app-shell">
      <Sidebar />
      <div className="main-area">
        <Topbar pageTitle={meta.title} pageSubtitle={meta.subtitle} />
        <main className="page-content">
          <ChunkErrorBoundary>
            <Suspense fallback={<PageSkeleton />}>
              <PageComponent />
            </Suspense>
          </ChunkErrorBoundary>
        </main>
      </div>
    </div>
  );
}
