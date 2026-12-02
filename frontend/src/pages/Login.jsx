import React, { useState } from 'react';
import { Eye, EyeOff, Lock, Mail, Shield, AlertCircle, CheckCircle, X, Key, Activity, Smartphone } from 'lucide-react';
import useStore from '../store/useStore';

export default function Login() {
  const login = useStore((s) => s.login);
  const setCurrentRole = useStore((s) => s.setCurrentRole);
  const setActivePage = useStore((s) => s.setActivePage);

  const [emailOrPhone, setEmailOrPhone] = useState('danish8090');
  const [password, setPassword] = useState('danish8090');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [isSuspended, setIsSuspended] = useState(false);
  const [isMobileOnly, setIsMobileOnly] = useState(false);

  // Forgot Password Modal state
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotStep, setForgotStep] = useState(1); // 1: Request, 2: Reset Form
  const [resetTarget, setResetTarget] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resetSuccess, setResetSuccess] = useState(false);

  const handleLoginSubmit = async (e) => {
    if (e) e.preventDefault();
    setErrorMsg('');
    setIsSuspended(false);
    setIsMobileOnly(false);
    setLoading(true);

    try {
      const res = await login({ emailOrPhone, password });
      setLoading(false);

      if (!res.success) {
        setErrorMsg(res.error || 'Authentication failed');
        if (res.isSuspended) setIsSuspended(true);
        if (res.isMobileOnly) setIsMobileOnly(true);
      } else {
        const role = res.role;
        if (role === 'patient_family') {
          setActivePage('family-portal');
        } else {
          setActivePage('overview');
        }
      }
    } catch (err) {
      setLoading(false);
      setErrorMsg('Login failed. Please check network connection.');
    }
  };

  const handleSendOtp = () => {
    if (!resetTarget) return;
    setForgotStep(2);
  };

  const handleConfirmReset = () => {
    if (!otpCode || !newPassword) return;
    setResetSuccess(true);
    setTimeout(() => {
      setShowForgotModal(false);
      setForgotStep(1);
      setResetSuccess(false);
      setPassword(newPassword);
    }, 1500);
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        width: '100%',
        position: 'relative',
        overflow: 'hidden',
        background: 'radial-gradient(circle at 15% 20%, rgba(168, 85, 247, 0.45) 0%, transparent 45%), radial-gradient(circle at 85% 80%, rgba(236, 72, 153, 0.28) 0%, transparent 50%), linear-gradient(135deg, #2E0249 0%, #4C1D95 45%, #6D28D9 100%)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '32px 16px',
      }}
    >
      {/* ── LAYERED AMBIENT GLOW ORBS ── */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          top: '-10%',
          left: '-6%',
          width: 420,
          height: 420,
          borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(192, 132, 252, 0.35) 0%, rgba(192, 132, 252, 0) 70%)',
          filter: 'blur(40px)',
          pointerEvents: 'none',
        }}
      />
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          bottom: '-12%',
          right: '-5%',
          width: 480,
          height: 480,
          borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(139, 92, 246, 0.4) 0%, rgba(139, 92, 246, 0) 70%)',
          filter: 'blur(50px)',
          pointerEvents: 'none',
        }}
      />

      {/* ── TWO-COLUMN GLASSY LOGIN CARD ── */}
      <div
        className="login-form-card"
        style={{
          position: 'relative',
          zIndex: 1,
          width: '100%',
          maxWidth: 880,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
          background: 'linear-gradient(145deg, rgba(255, 255, 255, 0.86) 0%, rgba(255, 255, 255, 0.72) 100%)',
          backdropFilter: 'blur(28px) saturate(180%)',
          WebkitBackdropFilter: 'blur(28px) saturate(180%)',
          border: '1.5px solid rgba(255, 255, 255, 0.92)',
          borderRadius: 26,
          boxShadow: '0 28px 72px rgba(15, 23, 42, 0.38), inset 0 1px 1px rgba(255, 255, 255, 0.95)',
          color: '#1E1B4B',
          overflow: 'hidden',
        }}
      >
        {/* ── LEFT SIDE: LOGO & HEADING ── */}
        <div
          style={{
            padding: '40px 34px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'flex-start',
            gap: 18,
            background: 'linear-gradient(160deg, rgba(255, 255, 255, 0.45) 0%, rgba(243, 232, 255, 0.35) 100%)',
            borderRight: '1px solid rgba(139, 92, 246, 0.16)',
          }}
        >
          <img
            src="/ehealth-logo-tagline.png"
            alt="eHealth — Healthcare for a Better Tomorrow"
            style={{ height: 78, maxWidth: '100%', width: 'auto', objectFit: 'contain', display: 'block' }}
          />
          <div>
            <h1 style={{ margin: '0 0 8px 0', fontSize: 26, fontWeight: 700, letterSpacing: '-0.02em', color: '#2E1065' }}>
              eHealth Hospital at Home
            </h1>
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: '#475569' }}>
              Unified clinical operations, patient files, staff duty rosters, and live field dispatch.
            </p>
          </div>
        </div>

        {/* ── RIGHT SIDE: LOGIN INPUTS ── */}
        <div style={{ padding: '36px 32px 28px' }}>
          <div className="login-header-group" style={{ textAlign: 'left', marginBottom: 20 }}>
            <h2 className="login-heading" style={{ margin: '0 0 4px 0', color: '#1E1B4B' }}>
              Welcome Back
            </h2>
            <p className="login-subheading" style={{ margin: 0, color: '#64748B' }}>
              Sign in with your staff or admin credentials
            </p>
          </div>

          {/* Inline Error / Suspended / Mobile-Only Alert */}
          {errorMsg && (
            <div
              className="login-alert-box"
              style={{
                background: isSuspended ? '#fff5f5' : (isMobileOnly ? 'rgba(245, 158, 11, 0.1)' : '#fff8f0'),
                borderColor: isSuspended ? 'var(--status-red)' : (isMobileOnly ? 'var(--status-amber)' : 'var(--amber-500)'),
                color: isSuspended ? 'var(--status-red)' : (isMobileOnly ? '#92400e' : '#b87320'),
              }}
            >
              {isMobileOnly ? (
                <Smartphone size={20} className="login-alert-icon" style={{ color: 'var(--status-amber)' }} />
              ) : (
                <AlertCircle size={18} className="login-alert-icon" />
              )}
              <div className="login-alert-text">{errorMsg}</div>
            </div>
          )}

          {/* Login Form */}
          <form onSubmit={handleLoginSubmit}>
            <div className="login-form-group">
              <label className="form-label" style={{ color: '#1E1B4B' }}>Email Address or Phone Number</label>
              <div className="login-input-wrapper">
                <Mail size={18} className="login-input-icon" style={{ color: '#6D28D9' }} />
                <input
                  type="text"
                  inputMode="email"
                  autoComplete="username"
                  enterKeyHint="next"
                  className="login-field"
                  placeholder="admin@homecareos.com or +92-300..."
                  value={emailOrPhone}
                  onChange={e => setEmailOrPhone(e.target.value)}
                  style={{
                    background: 'rgba(255, 255, 255, 0.72)',
                    border: '1.5px solid rgba(109, 40, 217, 0.28)',
                    color: '#1E1B4B',
                  }}
                  required
                />
              </div>
            </div>

            <div className="login-form-group">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <label className="form-label" style={{ marginBottom: 0, color: '#1E1B4B' }}>Password</label>
                <button
                  type="button"
                  className="login-forgot-btn"
                  style={{ color: '#6D28D9' }}
                  onClick={() => setShowForgotModal(true)}
                >
                  Forgot Password?
                </button>
              </div>
              <div className="login-input-wrapper">
                <Lock size={18} className="login-input-icon" style={{ color: '#6D28D9' }} />
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  enterKeyHint="go"
                  className="login-field login-field-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  style={{
                    background: 'rgba(255, 255, 255, 0.12)',
                    border: '1.5px solid rgba(255, 255, 255, 0.45)',
                    color: '#FFFFFF',
                  }}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="login-eye-btn"
                  style={{ color: 'rgba(255,255,255,0.85)' }}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            <div className="login-options-row">
              <label className="login-remember-label" style={{ color: 'rgba(255,255,255,0.9)' }}>
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={e => setRememberMe(e.target.checked)}
                  className="login-remember-checkbox"
                />
                Remember me on this device
              </label>
            </div>

            <button
              type="submit"
              className="btn btn-primary login-submit-btn"
              disabled={loading}
            >
              {loading ? 'Authenticating...' : 'Sign In to Dashboard →'}
            </button>

            <div style={{ marginTop: 12, textAlign: 'center' }}>
              <a
                href="/activate"
                style={{
                  fontSize: '0.82rem',
                  color: 'var(--teal-700)',
                  fontWeight: 600,
                  textDecoration: 'none',
                }}
              >
                New staff member? Activate your account with code →
              </a>
            </div>
          </form>

          {/* ── QUICK DEMO ACCOUNTS HELPER (1-Click Login Fill) ── */}
          <div style={{ marginTop: 20, paddingTop: 16, borderTop: '1px dashed #E5E7EB' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span style={{ fontSize: '11px', fontWeight: 700, color: '#6B7280', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Quick Demo Logins (1-Click Fill)
              </span>
              <span style={{ fontSize: '10px', color: '#9CA3AF' }}>Password: danish8090</span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {[
                { label: 'Super Admin', username: 'superadmin', role: 'super_admin', color: '#7C3AED', bg: '#FAF5FF', border: '#DDD6FE' },
                { label: 'Admin', username: 'admin', role: 'admin', color: '#4338CA', bg: '#EEF2FF', border: '#C7D2FE' },
                { label: 'Doctor', username: 'doctor', role: 'doctor', color: '#047857', bg: '#ECFDF5', border: '#A7F3D0' },
                { label: 'Nurse', username: 'nurse', role: 'nurse', color: '#0E7490', bg: '#ECFEFF', border: '#A5F3FC' },
                { label: 'Care Mgr', username: 'manager', role: 'care_manager', color: '#B45309', bg: '#FFFBEB', border: '#FDE68A' },
                { label: 'Branch Mgr', username: 'branch_manager', role: 'branch_manager', color: '#374151', bg: '#F3F4F6', border: '#E5E7EB' },
                { label: 'Physio', username: 'physio', role: 'physio', color: '#1D4ED8', bg: '#EFF6FF', border: '#BFDBFE' },
                { label: 'Speech', username: 'speech', role: 'speech', color: '#6D28D9', bg: '#F5F3FF', border: '#DDD6FE' },
                { label: 'Psych', username: 'psych', role: 'psychologist', color: '#BE185D', bg: '#FDF2F8', border: '#FBCFE8' },
                { label: 'Dietician', username: 'dietician', role: 'dietician', color: '#15803D', bg: '#F0FDF4', border: '#BBF7D0' },
                { label: 'Accountant', username: 'accountant', role: 'accountant', color: '#4B5563', bg: '#F9FAFB', border: '#E5E7EB' },
                { label: 'CRM', username: 'crm', role: 'crm_executive', color: '#C026D3', bg: '#FDF4FF', border: '#F5D0FE' },
                { label: 'Family', username: 'family', role: 'patient_family', color: '#0F766E', bg: '#F0FDFA', border: '#99F6E4' },
              ].map((acc) => (
                <button
                  key={acc.username}
                  type="button"
                  onClick={() => {
                    setEmailOrPhone(acc.username);
                    setPassword('danish8090');
                    setErrorMsg('');
                  }}
                  title={`Click to fill ${acc.label} (${acc.username})`}
                  style={{
                    fontSize: '11px',
                    fontWeight: 600,
                    padding: '3px 8px',
                    borderRadius: '6px',
                    color: acc.color,
                    background: acc.bg,
                    border: `1px solid ${acc.border}`,
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                  }}
                >
                  {acc.label}
                </button>
              ))}
            </div>
          </div>

          <div className="login-copyright">
            © 2026 eHealth Hospital at Home. All rights reserved.
          </div>
        </div>
      </div>

      {/* Forgot Password OTP Modal */}
      {showForgotModal && (
        <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && setShowForgotModal(false)}>
          <div className="modal login-modal-responsive">
            <div className="modal-header">
              <h3 style={{ margin: 0, fontFamily: 'var(--font-heading)', color: 'var(--teal-800)', fontSize: 'clamp(1.1rem, 2.5vw, 1.25rem)' }}>Password Reset Flow</h3>
              <button className="btn btn-ghost btn-icon" onClick={() => setShowForgotModal(false)} aria-label="Close modal"><X size={16} /></button>
            </div>
            <div className="modal-body" style={{ padding: '20px 18px' }}>
              {resetSuccess ? (
                <div style={{ textAlign: 'center', padding: '20px 0', color: 'var(--status-green)' }}>
                  <CheckCircle size={36} style={{ margin: '0 auto 10px' }} />
                  <div style={{ fontWeight: 700 }}>Password Reset Successfully!</div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--status-grey)', marginTop: 4 }}>You can now log in with your new password.</div>
                </div>
              ) : forgotStep === 1 ? (
                <div>
                  <p style={{ fontSize: '0.85rem', color: 'var(--status-grey)', marginBottom: 14 }}>
                    Enter your registered email address or phone number to receive a 6-digit OTP reset code.
                  </p>
                  <div className="form-group">
                    <label className="form-label">Email or Phone Number</label>
                    <input
                      className="form-input login-field"
                      style={{ paddingLeft: 14 }}
                      placeholder="admin@homecareos.com"
                      value={resetTarget}
                      onChange={e => setResetTarget(e.target.value)}
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <div style={{ background: 'var(--sage-50)', padding: 10, borderRadius: 6, fontSize: '0.8rem', marginBottom: 14, color: 'var(--teal-800)' }}>
                    OTP sent to: <strong>{resetTarget}</strong> (Demo OTP: 123456)
                  </div>
                  <div className="form-group" style={{ marginBottom: 14 }}>
                    <label className="form-label">Enter 6-Digit OTP Code</label>
                    <input className="form-input login-field" style={{ paddingLeft: 14 }} placeholder="123456" value={otpCode} onChange={e => setOtpCode(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">New Password</label>
                    <input type="password" className="form-input login-field" style={{ paddingLeft: 14 }} placeholder="Enter new password..." value={newPassword} onChange={e => setNewPassword(e.target.value)} />
                  </div>
                </div>
              )}
            </div>
            {!resetSuccess && (
              <div className="modal-footer" style={{ padding: '14px 18px', flexWrap: 'wrap' }}>
                <button className="btn btn-ghost" style={{ minHeight: 44 }} onClick={() => setShowForgotModal(false)}>Cancel</button>
                {forgotStep === 1 ? (
                  <button className="btn btn-primary" style={{ minHeight: 44 }} onClick={handleSendOtp} disabled={!resetTarget}>
                    Send OTP Reset Code →
                  </button>
                ) : (
                  <button className="btn btn-primary" style={{ minHeight: 44 }} onClick={handleConfirmReset} disabled={!otpCode || !newPassword}>
                    Confirm Password Reset
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
