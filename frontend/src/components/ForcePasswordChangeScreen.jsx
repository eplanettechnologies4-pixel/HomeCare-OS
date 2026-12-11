import React, { useState } from 'react';
import { Lock, AlertCircle, CheckCircle2, LogOut } from 'lucide-react';
import { apiFetch } from '../services/api';
import useStore from '../store/useStore';

export default function ForcePasswordChangeScreen() {
  const currentUser = useStore((s) => s.currentUser);
  const clearMustChangePassword = useStore((s) => s.clearMustChangePassword);
  const logout = useStore((s) => s.logout);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [validatorErrors, setValidatorErrors] = useState([]);
  const [successMsg, setSuccessMsg] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setValidatorErrors([]);
    setSuccessMsg('');

    if (!currentPassword || !newPassword || !confirmPassword) {
      setErrorMsg('Please fill in all password fields.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('New password and confirmation do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch('/auth/change-password/', {
        method: 'POST',
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (Array.isArray(data.password) && data.password.length > 0) {
          setValidatorErrors(data.password);
        } else {
          setErrorMsg(data.error || data.detail || 'Could not update password. Please check your current password.');
        }
        return;
      }

      setSuccessMsg('Password updated! Continuing to your dashboard…');
      setTimeout(() => {
        clearMustChangePassword();
      }, 400);
    } catch (err) {
      setErrorMsg(err?.message || 'Network error updating password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(135deg, #F5F3FF 0%, #EDE9FE 100%)',
        padding: 20,
      }}
    >
      <div className="card" style={{ width: '100%', maxWidth: 440, padding: 28, borderTop: '4px solid #6D28D9' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
          <div style={{ width: 40, height: 40, borderRadius: 10, background: '#EDE9FE', color: '#5B21B6', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Lock size={20} />
          </div>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 800, color: '#1E1B4B' }}>
              Set a New Password
            </h2>
            <div style={{ fontSize: '0.78rem', color: '#64748B' }}>
              Signed in as <strong>{currentUser?.username || currentUser?.full_name}</strong>
            </div>
          </div>
        </div>

        <p style={{ fontSize: '0.84rem', color: '#475569', marginTop: 4, marginBottom: 16, lineHeight: 1.5 }}>
          Your account was created with a temporary password. Please set your own personal password to continue.
        </p>

        {errorMsg && (
          <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', padding: '10px 12px', borderRadius: 8, fontSize: '0.82rem', marginBottom: 12, display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{errorMsg}</span>
          </div>
        )}

        {validatorErrors.length > 0 && (
          <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', padding: '10px 12px', borderRadius: 8, fontSize: '0.8rem', marginBottom: 12 }}>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>Password requirements not met:</div>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {validatorErrors.map((msg, idx) => (
                <li key={idx}>{msg}</li>
              ))}
            </ul>
          </div>
        )}

        {successMsg && (
          <div style={{ background: '#F0FDF4', border: '1px solid #86EFAC', color: '#166534', padding: '10px 12px', borderRadius: 8, fontSize: '0.82rem', marginBottom: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
            <CheckCircle2 size={16} />
            <span>{successMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Current (Temporary) Password</label>
            <input
              type="password"
              className="form-input"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
            />
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">New Password</label>
            <input
              type="password"
              className="form-input"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
            />
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Confirm New Password</label>
            <input
              type="password"
              className="form-input"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
            />
          </div>

          <button type="submit" className="btn btn-primary" disabled={submitting} style={{ marginTop: 4 }}>
            {submitting ? 'Updating Password…' : 'Save New Password & Continue'}
          </button>

          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => logout()}
            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
          >
            <LogOut size={14} /> Log Out
          </button>
        </form>
      </div>
    </div>
  );
}
