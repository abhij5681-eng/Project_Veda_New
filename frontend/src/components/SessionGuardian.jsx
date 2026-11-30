import React, { useState, useEffect, useCallback } from 'react';
import { Eye, Sparkles } from 'lucide-react';

export default function SessionGuardian({ onForceLogout }) {
  const [showOracle, setShowOracle] = useState(false);

  // ⚠️ FOR TESTING: Set to 5 seconds and 10 seconds
  // Change to (30 * 60 * 1000) and (60 * 60 * 1000) for production!
  const WARNING_TIME = 30 * 60 * 1000; // 30 minutes
  const LOGOUT_TIME = 60 * 60 * 1000;  // 60 minutes

  const acknowledgeOracle = useCallback(() => {
    setShowOracle(false);
  }, []);

  useEffect(() => {
    let warningTimer;
    let logoutTimer;

    const resetTimers = () => {
      // If the Oracle is currently blocking the screen, ignore background activity
      if (showOracle) return;

      clearTimeout(warningTimer);
      clearTimeout(logoutTimer);

      warningTimer = setTimeout(() => setShowOracle(true), WARNING_TIME);
      logoutTimer = setTimeout(() => onForceLogout(), LOGOUT_TIME);
    };

    // Start timers immediately
    resetTimers();

    // Listen for any signs of life
    window.addEventListener('mousemove', resetTimers);
    window.addEventListener('keydown', resetTimers);
    window.addEventListener('click', resetTimers);
    window.addEventListener('scroll', resetTimers);

    // Cleanup listeners when component unmounts
    return () => {
      clearTimeout(warningTimer);
      clearTimeout(logoutTimer);
      window.removeEventListener('mousemove', resetTimers);
      window.removeEventListener('keydown', resetTimers);
      window.removeEventListener('click', resetTimers);
      window.removeEventListener('scroll', resetTimers);
    };
  }, [onForceLogout, showOracle]);

  if (!showOracle) return null;

  return (
    <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.85)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', backdropFilter: 'blur(4px)' }}>
      <div style={{ background: 'var(--bg-panel)', border: '1px solid var(--primary, #6366f1)', width: '100%', maxWidth: '400px', borderRadius: '16px', padding: '2.5rem', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '1.5rem', boxShadow: '0 0 40px rgba(99, 102, 241, 0.2)' }}>
        
        <div style={{ position: 'relative' }}>
          <Eye size={64} color="var(--primary, #6366f1)" strokeWidth={1.5} />
          <Sparkles size={24} color="#10b981" style={{ position: 'absolute', top: -10, right: -10 }} />
        </div>

        <div>
          <h2 style={{ color: 'var(--text-main)', fontSize: '1.5rem', fontWeight: '700', marginBottom: '0.5rem' }}>
            The Oracle Beckons
          </h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '1rem', lineHeight: '1.5' }}>
            Your connection to Veda is fading due to inactivity. Move or speak to prove you are still here, lest the session be severed!
          </p>
        </div>

        <button 
          onClick={acknowledgeOracle} 
          style={{ background: 'var(--primary, #6366f1)', color: '#ffffff', border: 'none', padding: '0.75rem 2rem', fontSize: '1.1rem', fontWeight: '600', borderRadius: '8px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem', transition: 'transform 0.1s' }}
          onMouseDown={(e) => e.currentTarget.style.transform = 'scale(0.95)'}
          onMouseUp={(e) => e.currentTarget.style.transform = 'scale(1)'}
        >
          I am still here!
        </button>
      </div>
    </div>
  );
}