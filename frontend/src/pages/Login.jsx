import React, { useState } from 'react';
import {
  Eye, EyeOff, Lock, Mail, Shield, AlertCircle, CheckCircle, X, Key, Activity, Smartphone,
  ShieldCheck, Zap, HeartPulse, Sparkles, UserCheck, Stethoscope, Users, Building2, Brain, Apple, Calculator, Briefcase, Home
} from 'lucide-react';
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
        background: 'radial-gradient(circle at 18% 18%, rgba(167, 139, 250, 0.38) 0%, transparent 45%), radial-gradient(circle at 82% 82%, rgba(237, 229, 255, 0.22) 0%, transparent 48%), linear-gradient(135deg, #4C1D95 0%, #5B21B6 48%, #6D28D9 100%)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px 16px',
        overflowX: 'hidden',
      }}
    >
      {/* Subtle abstract purple wave & soft lighting */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          background: 'radial-gradient(ellipse at 50% 0%, rgba(237, 229, 255, 0.16) 0%, transparent 60%)',
          pointerEvents: 'none',
        }}
      />
      <style>{`
        .eh-login-shell {
          position: relative;
          z-index: 1;
          width: 100%;
          max-width: 1180px;
          display: grid;
          grid-template-columns: 1.12fr 0.95fr;
          background: #FFFFFF;
          border-radius: 28px;
          border: 1px solid rgba(237, 229, 255, 0.7);
          box-shadow: 0 28px 72px rgba(30, 10, 69, 0.42);
          overflow: hidden;
        }
        @media (max-width: 960px) {
          .eh-login-shell {
            grid-template-columns: 1fr;
            max-width: 560px;
          }
          .eh-login-left {
            padding: 28px 24px !important;
          }
          .eh-login-right {
            padding: 28px 24px !important;
          }
        }
        .eh-login-input {
          width: 100%;
          padding: 12px 14px 12px 42px;
          border-radius: 12px;
          border: 1.5px solid #7C3AED;
          background: #FFFFFF;
          color: #5B21B6;
          -webkit-text-fill-color: #5B21B6;
          caret-color: #7C3AED;
          font-size: 0.92rem;
          font-weight: 500;
          outline: none;
          transition: border-color 0.18s ease, box-shadow 0.18s ease, background 0.18s ease;
        }
        .eh-login-input::placeholder {
          color: #A78BFA;
          -webkit-text-fill-color: #A78BFA;
        }
        .eh-login-input::selection,
        .eh-login-input::-moz-selection {
          background: #EDE5FF !important;
          color: #5B21B6 !important;
          -webkit-text-fill-color: #5B21B6 !important;
        }
        .eh-login-input:-webkit-autofill,
        .eh-login-input:-webkit-autofill:hover,
        .eh-login-input:-webkit-autofill:focus {
          -webkit-text-fill-color: #5B21B6 !important;
          -webkit-box-shadow: 0 0 0px 1000px #FFFFFF inset !important;
          transition: background-color 5000s ease-in-out 0s;
        }
        .eh-login-input:focus {
          border-color: #5B21B6;
          background: #FFFFFF;
          box-shadow: 0 0 0 4px rgba(124, 58, 237, 0.18);
        }
        .eh-login-btn {
          width: 100%;
          padding: 13px 18px;
          border: none;
          border-radius: 12px;
          background: linear-gradient(135deg, #5B21B6 0%, #7C3AED 100%);
          color: #FFFFFF;
          font-size: 0.95rem;
          font-weight: 700;
          cursor: pointer;
          box-shadow: 0 10px 24px rgba(91, 33, 182, 0.3);
          transition: transform 0.15s ease, box-shadow 0.15s ease, background 0.15s ease, opacity 0.15s ease;
        }
        .eh-login-btn:hover:not(:disabled) {
          transform: translateY(-1px);
          background: linear-gradient(135deg, #4C1D95 0%, #6D28D9 100%);
          box-shadow: 0 14px 28px rgba(76, 29, 149, 0.38);
        }
        .eh-login-btn:disabled {
          opacity: 0.7;
          cursor: not-allowed;
        }
        .eh-demo-btn {
          font-size: 11px;
          font-weight: 600;
          padding: 5px 10px;
          border-radius: 8px;
          color: #5B21B6;
          background: #F8F6FF;
          border: 1px solid #A78BFA;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          transition: all 0.15s ease;
        }
        .eh-demo-btn:hover {
          background: #EDE5FF;
          border-color: #7C3AED;
          transform: translateY(-1px);
        }
      `}</style>

      <div className="eh-login-shell">
        {/* ── LEFT SECTION: BRANDING AREA ── */}
        <div
          className="eh-login-left"
          style={{
            position: 'relative',
            padding: '36px 36px 28px',
            background: 'linear-gradient(160deg, #FFFFFF 0%, #F8F6FF 52%, #EDE5FF 100%)',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 18,
            overflow: 'hidden',
            borderRight: '1px solid #EDE5FF',
          }}
        >
          {/* Hospital PNG clearly visible, positioned higher at bottom-left behind doctor & feature cards */}
          <img
            src="/hospital.png"
            alt="eHealth Hospital Facility"
            aria-hidden="true"
            style={{
              position: 'absolute',
              left: 0,
              bottom: 72,
              width: 310,
              maxWidth: '62%',
              height: 'auto',
              objectFit: 'contain',
              opacity: 0.42,
              pointerEvents: 'none',
              zIndex: 0,
            }}
          />

          {/* Subtle decorative lavender circle */}
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              top: -60,
              right: -60,
              width: 240,
              height: 240,
              borderRadius: '50%',
              background: 'radial-gradient(circle, rgba(167, 139, 250, 0.22) 0%, rgba(167, 139, 250, 0) 70%)',
              pointerEvents: 'none',
            }}
          />

          {/* Top-left original eHealth logo + Heading */}
          <div style={{ position: 'relative', zIndex: 2 }}>
            <img
              src="/ehealth-logo-tagline.png"
              alt="eHealth — Healthcare for a Better Tomorrow"
              style={{ height: 54, maxWidth: '100%', width: 'auto', objectFit: 'contain', display: 'block', marginBottom: 14 }}
            />
            <h1 style={{ margin: '0 0 8px 0', fontSize: 'clamp(1.5rem, 2.3vw, 1.95rem)', fontWeight: 800, color: '#2E1065', letterSpacing: '-0.02em', lineHeight: 1.2 }}>
              eHealth Hospital at Home
            </h1>
            <p style={{ margin: 0, fontSize: '0.92rem', lineHeight: 1.55, color: '#5B4B80', maxWidth: 460 }}>
              Unified clinical operations, patient files, staff duty rosters, and live field dispatch.
            </p>
          </div>

          {/* Main Hero Visual: Large Prominent Transparent Doctor PNG positioned right & closer to bottom */}
          <div
            style={{
              position: 'relative',
              zIndex: 2,
              flex: 1,
              display: 'flex',
              justifyContent: 'flex-end',
              alignItems: 'flex-end',
              minHeight: 300,
              marginBottom: -18,
              paddingRight: 6,
            }}
          >
            <img
              src="/doctr.png"
              alt="eHealth Clinical Specialist"
              style={{
                width: '100%',
                maxWidth: 400,
                height: 365,
                objectFit: 'contain',
                objectPosition: 'right bottom',
                display: 'block',
                filter: 'drop-shadow(0 18px 32px rgba(91, 33, 182, 0.2))',
              }}
            />
          </div>

          {/* 4 Feature Highlights */}
          <div
            style={{
              position: 'relative',
              zIndex: 1,
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: 10,
            }}
          >
            {[
              { icon: ShieldCheck, label: 'Secure & Reliable' },
              { icon: Zap, label: 'Fast Access' },
              { icon: HeartPulse, label: 'Better Care' },
              { icon: Sparkles, label: 'Smarter Healthcare' },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.label}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: 'rgba(255, 255, 255, 0.88)',
                    border: '1px solid #EDE5FF',
                    boxShadow: '0 4px 12px rgba(91, 33, 182, 0.05)',
                  }}
                >
                  <div
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: 8,
                      background: '#EDE5FF',
                      color: '#5B21B6',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <Icon size={16} />
                  </div>
                  <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#24134D' }}>{item.label}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* ── RIGHT SECTION: LOGIN PANEL ── */}
        <div
          className="eh-login-right"
          style={{
            padding: '38px 36px 28px',
            background: '#FFFFFF',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
          }}
        >
          <div style={{ marginBottom: 22 }}>
            <h2 style={{ margin: '0 0 6px 0', fontSize: '1.55rem', fontWeight: 800, color: '#24134D', letterSpacing: '-0.01em' }}>
              Welcome Back
            </h2>
            <p style={{ margin: 0, fontSize: '0.9rem', color: '#64748B' }}>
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
                  className="eh-login-input"
                  placeholder="admin@homecareos.com or +92-300..."
                  value={emailOrPhone}
                  onChange={e => setEmailOrPhone(e.target.value)}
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
                  className="eh-login-input"
                  style={{ paddingRight: 42 }}
                  placeholder="••••••••"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="login-eye-btn"
                  style={{ color: '#7C3AED' }}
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
