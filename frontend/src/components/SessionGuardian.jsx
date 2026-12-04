import React, { useState, useEffect, useCallback } from 'react';
import { Eye, Sparkles, Clock } from 'lucide-react';

export default function SessionGuardian({ onForceLogout }) {
  const [showOracle, setShowOracle] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(30 * 60);

  const WARNING_TIME = 30 * 60 * 1000; // 30 minutes
  const LOGOUT_TIME = 60 * 60 * 1000;  // 60 minutes

  const acknowledgeOracle = useCallback(() => {
    setShowOracle(false);
    setSecondsLeft(30 * 60);
  }, []);

  useEffect(() => {
    let warningTimer;
    let logoutTimer;

    const resetTimers = () => {
      if (showOracle) return;

      clearTimeout(warningTimer);
      clearTimeout(logoutTimer);

      warningTimer = setTimeout(() => {
        setSecondsLeft(Math.floor((LOGOUT_TIME - WARNING_TIME) / 1000));
        setShowOracle(true);
      }, WARNING_TIME);
      logoutTimer = setTimeout(() => onForceLogout(), LOGOUT_TIME);
    };

    resetTimers();

    window.addEventListener('mousemove', resetTimers);
    window.addEventListener('keydown', resetTimers);
    window.addEventListener('click', resetTimers);
    window.addEventListener('scroll', resetTimers);

    return () => {
      clearTimeout(warningTimer);
      clearTimeout(logoutTimer);
      window.removeEventListener('mousemove', resetTimers);
      window.removeEventListener('keydown', resetTimers);
      window.removeEventListener('click', resetTimers);
      window.removeEventListener('scroll', resetTimers);
    };
  }, [onForceLogout, showOracle]);

  useEffect(() => {
    if (!showOracle) return;
    const interval = setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [showOracle]);

  if (!showOracle) return null;

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const secs = String(secondsLeft % 60).padStart(2, '0');

  return (
    <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.85)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', backdropFilter: 'blur(4px)' }}>
      <div style={{ background: 'var(--bg-panel)', border: '1px solid var(--primary, #6366f1)', width: '100%', maxWidth: '400px', borderRadius: '16px', padding: '2.5rem', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '1.25rem', boxShadow: '0 0 40px rgba(99, 102, 241, 0.2)' }}>
        
        <div style={{ position: 'relative' }}>
          <Eye size={60} color="var(--primary, #6366f1)" strokeWidth={1.5} />
          <Sparkles size={22} color="#10b981" style={{ position: 'absolute', top: -8, right: -8 }} />
        </div>

        <div>
          <h2 style={{ color: 'var(--text-main)', fontSize: '1.45rem', fontWeight: '700', marginBottom: '0.5rem' }}>
            The Oracle Beckons
          </h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.95rem', lineHeight: '1.5', margin: 0 }}>
            Your connection to Veda is fading due to inactivity. Confirm your presence before your session closes.
          </p>
        </div>

        <div style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '0.45rem',
          padding: '0.4rem 0.9rem',
          borderRadius: '999px',
          background: 'rgba(245, 158, 11, 0.14)',
          border: '1px solid rgba(245, 158, 11, 0.35)',
          color: '#f59e0b',
          fontSize: '0.85rem',
          fontWeight: '600'
        }}>
          <Clock size={15} /> Auto-logout in {mins}:{secs}
        </div>

        <button 
          onClick={acknowledgeOracle} 
          style={{ background: 'var(--primary, #6366f1)', color: '#ffffff', border: 'none', padding: '0.75rem 2rem', fontSize: '1.05rem', fontWeight: '600', borderRadius: '8px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem', transition: 'transform 0.1s' }}
          onMouseDown={(e) => e.currentTarget.style.transform = 'scale(0.95)'}
          onMouseUp={(e) => e.currentTarget.style.transform = 'scale(1)'}
        >
          I am still here!
        </button>
      </div>
    </div>
  );
}