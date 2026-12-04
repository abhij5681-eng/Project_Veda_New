import React, { useState } from 'react';
import { loginUser, requestOtp, verifyOtp } from '../api';
import { Key, Eye, EyeOff, ArrowLeft } from 'lucide-react';

export default function Auth({ onLoginSuccess }) {
  const [isLoginView, setIsLoginView] = useState(true);
  const [signupStage, setSignupStage] = useState('details'); // 'details' | 'otp'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [otp, setOtp] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

  const switchAuthMode = (toLogin) => {
    setIsLoginView(toLogin);
    setSignupStage('details');
    setError('');
    setMessage('');
    setOtp('');
    setShowPassword(false);
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await loginUser(email, password);
      onLoginSuccess(res.user_email);
    } catch (err) {
      setError('Login failed. Please check your credentials.');
    } finally {
      setLoading(false);
    }
  };

  const handleSendOtp = async (e) => {
    e.preventDefault();
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    setLoading(true);
    setError('');
    setMessage('');
    try {
      await requestOtp(email, password);
      setMessage('✅ Verification code sent to your email!');
      setSignupStage('otp');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await verifyOtp(email, otp, password);
      setMessage('🎉 Account created! Please log in.');
      setSignupStage('details');
      setIsLoginView(true);
      setOtp('');
      setPassword('');
      setShowPassword(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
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
        
        {/* Brand Banner & Contextual Heading */}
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
            {isLoginView
              ? 'Welcome to Project Veda'
              : signupStage === 'details'
                ? 'Create Your Account'
                : 'Verify Your Email'}
          </h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginTop: '0.35rem' }}>
            {isLoginView
              ? 'Sign in to access your personal AI tutor'
              : signupStage === 'details'
                ? 'Start learning smarter with your personal AI tutor'
                : `Enter the 6-digit code sent to ${email}`}
          </p>
        </div>

        {/* Status Alerts */}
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

        {/* Auth Forms */}
        {isLoginView ? (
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
            <button type="submit" className="btn-primary" disabled={loading} style={{ marginTop: '0.25rem' }}>
              {loading ? 'Authenticating...' : 'Log In'}
            </button>
          </form>
        ) : signupStage === 'details' ? (
          <form onSubmit={handleSendOtp} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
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
            <button type="submit" className="btn-primary" disabled={loading} style={{ marginTop: '0.25rem' }}>
              {loading ? 'Sending Code...' : 'Sign Up'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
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
            <button
              type="button"
              onClick={() => { setSignupStage('details'); setError(''); setMessage(''); }}
              style={{
                width: 'auto',
                alignSelf: 'center',
                background: 'transparent',
                border: 'none',
                color: 'var(--text-muted)',
                fontSize: '0.85rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.35rem',
                marginTop: '0.15rem'
              }}
            >
              <ArrowLeft size={15} /> Change email address
            </button>
          </form>
        )}

        {/* Centered Single-Line Bottom Mode Switcher */}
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
          {isLoginView ? (
            <>
              <span>Don&apos;t have an account?</span>
              <button
                type="button"
                onClick={() => switchAuthMode(false)}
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
              <span>Already have an account?</span>
              <button
                type="button"
                onClick={() => switchAuthMode(true)}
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