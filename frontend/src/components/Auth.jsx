import React, { useState, useEffect } from 'react';
import {
  loginUser,
  requestOtp,
  verifyOtp,
  requestPasswordResetOtp,
  resetPasswordWithOtp
} from '../api';
import { Key, Eye, EyeOff, ArrowLeft, RefreshCw } from 'lucide-react';

export default function Auth({ onLoginSuccess }) {
  const [authMode, setAuthMode] = useState('login'); // 'login' | 'signup' | 'forgot'
  const [stage, setStage] = useState('details');     // 'details' | 'otp'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [otp, setOtp] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const applyCooldownFromError = (errMessage) => {
    const match = String(errMessage || '').match(/wait\s+(\d+)s/i);
    if (match) {
      setCooldown(Number(match[1]));
    }
  };

  const switchMode = (nextMode) => {
    setAuthMode(nextMode);
    setStage('details');
    setError('');
    setMessage('');
    setOtp('');
    setPassword('');
    setShowPassword(false);
    setCooldown(0);
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await loginUser(email, password);
      onLoginSuccess(res.user_email);
    } catch {
      setError('Login failed. Please check your email and password.');
    } finally {
      setLoading(false);
    }
  };

  const handleSendSignupOtp = async (e) => {
    if (e) e.preventDefault();
    if (cooldown > 0) return;
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    setLoading(true);
    setError('');
    setMessage('');
    try {
      const res = await requestOtp(email, password);
      setMessage('✅ Verification code sent to your email!');
      setCooldown(res?.cooldown_seconds || 60);
      setStage('otp');
    } catch (err) {
      setError(err.message);
      applyCooldownFromError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleVerifySignupOtp = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await verifyOtp(email, otp, password);
      setMessage('🎉 Account created! Please log in.');
      setAuthMode('login');
      setStage('details');
      setOtp('');
      setPassword('');
      setShowPassword(false);
      setCooldown(0);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleSendResetOtp = async (e) => {
    if (e) e.preventDefault();
    if (cooldown > 0) return;
    setLoading(true);
    setError('');
    setMessage('');
    try {
      const res = await requestPasswordResetOtp(email);
      setMessage('✅ Password reset code sent! Check your inbox.');
      setCooldown(res?.cooldown_seconds || 60);
      setStage('otp');
    } catch (err) {
      setError(err.message);
      applyCooldownFromError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmPasswordReset = async (e) => {
    e.preventDefault();
    if (password.length < 6) {
      setError('New password must be at least 6 characters.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      await resetPasswordWithOtp(email, otp, password);
      setMessage('✅ Password updated! Please log in with your new password.');
      setAuthMode('login');
      setStage('details');
      setOtp('');
      setPassword('');
      setShowPassword(false);
      setCooldown(0);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const getHeading = () => {
    if (authMode === 'login') return 'Welcome to Project Veda';
    if (authMode === 'signup') return stage === 'details' ? 'Create Your Account' : 'Verify Your Email';
    return stage === 'details' ? 'Reset Your Password' : 'Enter Reset Code';
  };

  const getSubheading = () => {
    if (authMode === 'login') return 'Sign in to access your personal AI tutor';
    if (authMode === 'signup') {
      return stage === 'details'
        ? 'Start learning smarter with your personal AI tutor'
        : `Enter the 6-digit code sent to ${email}`;
    }
    return stage === 'details'
      ? 'We will send a 6-digit reset code to your registered email'
      : `Enter the 6-digit code sent to ${email} and choose a new password`;
  };

  return (
    <div style={{
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      minHeight: '100vh',
      padding: '1rem',
      background: 'var(--bg-main, var(--bg-dark))',
      color: 'var(--text-main)'
    }}>
      <div style={{
        background: 'var(--bg-panel)',
        color: 'var(--text-main)',
        padding: '2.25rem',
        borderRadius: '16px',
        boxShadow: '0 20px 40px -12px rgba(0, 0, 0, 0.3)',
        width: '100%',
        maxWidth: '430px',
        border: '1px solid var(--border)'
      }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: '1.75rem', textAlign: 'center' }}>
          <div style={{
            width: '100%',
            backgroundColor: '#060714',
            borderRadius: '12px',
            overflow: 'hidden',
            marginBottom: '1.15rem',
            border: '1px solid rgba(139, 92, 246, 0.38)',
            boxShadow: '0 10px 25px rgba(139, 92, 246, 0.24)',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center'
          }}>
            <img
              src="/veda-banner.png"
              alt="Veda — Learn, Adapt, Grow"
              style={{
                width: '100%',
                height: 'auto',
                maxHeight: '220px',
                objectFit: 'contain',
                display: 'block'
              }}
            />
          </div>
          <h2 style={{ fontSize: '1.45rem', fontWeight: '700', color: 'var(--text-main)', margin: 0 }}>
            {getHeading()}
          </h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginTop: '0.35rem' }}>
            {getSubheading()}
          </p>
        </div>

        {error && (
          <p style={{
            color: 'var(--danger)',
            textAlign: 'center',
            fontSize: '0.88rem',
            marginBottom: '1rem',
            background: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
            padding: '0.6rem 0.75rem',
            borderRadius: '8px'
          }}>
            {error}
          </p>
        )}
        {message && (
          <p style={{
            color: 'var(--success)',
            textAlign: 'center',
            fontSize: '0.88rem',
            marginBottom: '1rem',
            background: 'rgba(16, 185, 129, 0.1)',
            border: '1px solid rgba(16, 185, 129, 0.25)',
            padding: '0.6rem 0.75rem',
            borderRadius: '8px'
          }}>
            {message}
          </p>
        )}

        {/* LOGIN FORM */}
        {authMode === 'login' && (
          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <input
              type="email"
              placeholder="Email Address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <input
                type={showPassword ? 'text' : 'password'}
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                style={{ width: '100%', paddingRight: '2.6rem' }}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                style={{
                  position: 'absolute',
                  right: '0.75rem',
                  width: 'auto',
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  padding: '0.2rem',
                  display: 'inline-flex',
                  alignItems: 'center'
                }}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '-0.35rem' }}>
              <button
                type="button"
                onClick={() => switchMode('forgot')}
                style={{
                  width: 'auto',
                  background: 'transparent',
                  border: 'none',
                  color: '#8b5cf6',
                  fontSize: '0.82rem',
                  padding: 0,
                  cursor: 'pointer'
                }}
              >
                Forgot password?
              </button>
            </div>
            <button type="submit" className="btn-primary" disabled={loading}>
              {loading ? 'Authenticating...' : 'Log In'}
            </button>
          </form>
        )}

        {/* SIGNUP FORM */}
        {authMode === 'signup' && stage === 'details' && (
          <form onSubmit={handleSendSignupOtp} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <input
              type="email"
              placeholder="Email Address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <input
                type={showPassword ? 'text' : 'password'}
                placeholder="Create Password (min 6 chars)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                style={{ width: '100%', paddingRight: '2.6rem' }}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                style={{
                  position: 'absolute',
                  right: '0.75rem',
                  width: 'auto',
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  padding: '0.2rem',
                  display: 'inline-flex',
                  alignItems: 'center'
                }}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            <button type="submit" className="btn-primary" disabled={loading || cooldown > 0} style={{ marginTop: '0.25rem' }}>
              {loading ? 'Sending Code...' : cooldown > 0 ? `Wait ${cooldown}s...` : 'Sign Up'}
            </button>
          </form>
        )}

        {authMode === 'signup' && stage === 'otp' && (
          <form onSubmit={handleVerifySignupOtp} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <input
              type="text"
              placeholder="6-digit OTP"
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              required
              maxLength={6}
              style={{ textAlign: 'center', letterSpacing: '4px', fontSize: '1.2rem' }}
            />
            <button type="submit" className="btn-primary" disabled={loading}>
              <Key size={18} /> {loading ? 'Verifying...' : 'Verify & Create Account'}
            </button>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
              <button
                type="button"
                onClick={() => { setStage('details'); setError(''); setMessage(''); }}
                style={{
                  width: 'auto',
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-muted)',
                  fontSize: '0.82rem',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.3rem',
                  padding: 0
                }}
              >
                <ArrowLeft size={14} /> Change email
              </button>
              <button
                type="button"
                onClick={() => handleSendSignupOtp()}
                disabled={loading || cooldown > 0}
                style={{
                  width: 'auto',
                  background: 'transparent',
                  border: 'none',
                  color: cooldown > 0 ? 'var(--text-muted)' : '#8b5cf6',
                  fontSize: '0.82rem',
                  fontWeight: '600',
                  cursor: cooldown > 0 ? 'default' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.3rem',
                  padding: 0
                }}
              >
                <RefreshCw size={13} /> {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend code'}
              </button>
            </div>
          </form>
        )}

        {/* FORGOT PASSWORD FORM */}
        {authMode === 'forgot' && stage === 'details' && (
          <form onSubmit={handleSendResetOtp} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <input
              type="email"
              placeholder="Registered Email Address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <button type="submit" className="btn-primary" disabled={loading || cooldown > 0}>
              {loading ? 'Sending Reset Code...' : cooldown > 0 ? `Wait ${cooldown}s...` : 'Send Reset Code'}
            </button>
          </form>
        )}

        {authMode === 'forgot' && stage === 'otp' && (
          <form onSubmit={handleConfirmPasswordReset} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <input
              type="text"
              placeholder="6-digit Reset Code"
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              required
              maxLength={6}
              style={{ textAlign: 'center', letterSpacing: '4px', fontSize: '1.2rem' }}
            />
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <input
                type={showPassword ? 'text' : 'password'}
                placeholder="New Password (min 6 chars)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                style={{ width: '100%', paddingRight: '2.6rem' }}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                style={{
                  position: 'absolute',
                  right: '0.75rem',
                  width: 'auto',
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  padding: '0.2rem',
                  display: 'inline-flex',
                  alignItems: 'center'
                }}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            <button type="submit" className="btn-primary" disabled={loading}>
              <Key size={18} /> {loading ? 'Updating Password...' : 'Reset Password'}
            </button>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
              <button
                type="button"
                onClick={() => { setStage('details'); setError(''); setMessage(''); }}
                style={{
                  width: 'auto',
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-muted)',
                  fontSize: '0.82rem',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.3rem',
                  padding: 0
                }}
              >
                <ArrowLeft size={14} /> Change email
              </button>
              <button
                type="button"
                onClick={() => handleSendResetOtp()}
                disabled={loading || cooldown > 0}
                style={{
                  width: 'auto',
                  background: 'transparent',
                  border: 'none',
                  color: cooldown > 0 ? 'var(--text-muted)' : '#8b5cf6',
                  fontSize: '0.82rem',
                  fontWeight: '600',
                  cursor: cooldown > 0 ? 'default' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.3rem',
                  padding: 0
                }}
              >
                <RefreshCw size={13} /> {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend code'}
              </button>
            </div>
          </form>
        )}

        {/* BOTTOM MODE SWITCHER */}
        <div style={{
          marginTop: '1.5rem',
          paddingTop: '1.25rem',
          borderTop: '1px solid var(--border)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          gap: '0.35rem',
          fontSize: '0.9rem',
          color: 'var(--text-muted)'
        }}>
          {authMode === 'login' ? (
            <>
              <span>Don&apos;t have an account?</span>
              <button
                type="button"
                onClick={() => switchMode('signup')}
                style={{
                  width: 'auto',
                  display: 'inline-flex',
                  alignItems: 'center',
                  background: 'transparent',
                  border: 'none',
                  color: '#8b5cf6',
                  fontWeight: '600',
                  cursor: 'pointer',
                  padding: 0,
                  fontSize: '0.9rem',
                  textDecoration: 'underline',
                  textUnderlineOffset: '3px'
                }}
              >
                Sign up
              </button>
            </>
          ) : (
            <>
              <span>Remembered your password?</span>
              <button
                type="button"
                onClick={() => switchMode('login')}
                style={{
                  width: 'auto',
                  display: 'inline-flex',
                  alignItems: 'center',
                  background: 'transparent',
                  border: 'none',
                  color: '#8b5cf6',
                  fontWeight: '600',
                  cursor: 'pointer',
                  padding: 0,
                  fontSize: '0.9rem',
                  textDecoration: 'underline',
                  textUnderlineOffset: '3px'
                }}
              >
                Log in
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}