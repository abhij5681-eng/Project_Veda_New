import React, { useState, useEffect } from 'react';
import { Sun, Moon, ArrowLeft, PaintBucket, Layout, Globe, RotateCcw, BookOpen, User, Check } from 'lucide-react';

const PREMIUM_COLORS = [
  '#3b82f6', '#0ea5e9', '#06b6d4', '#14b8a6', 
  '#10b981', '#84cc16', '#f59e0b', '#f97316', 
  '#ef4444', '#f43f5e', '#ec4899', '#d946ef',
  '#a855f7', '#8b5cf6', '#6366f1', '#64748b'
];

const SUPPORTED_LANGUAGES = [
  { value: 'English', label: 'English' },
  { value: 'Spanish', label: 'Español (Spanish)' },
  { value: 'French', label: 'Français (French)' },
  { value: 'German', label: 'Deutsch (German)' },
  { value: 'Arabic', label: 'العربية (Arabic)' },
  { value: 'Mandarin', label: '中文 (Mandarin)' },
  { value: 'Japanese', label: '日本語 (Japanese)' },
  { value: 'Hindi', label: 'हिन्दी (Hindi)' },
  { value: 'Bengali', label: 'বাংলা (Bengali)' },
  { value: 'Marathi', label: 'मराठी (Marathi)' },
  { value: 'Telugu', label: 'తెలుగు (Telugu)' },
  { value: 'Tamil', label: 'தமிழ் (Tamil)' },
  { value: 'Gujarati', label: 'ગુજરાતી (Gujarati)' },
  { value: 'Urdu', label: 'اردو (Urdu)' },
  { value: 'Kannada', label: 'ಕನ್ನಡ (Kannada)' },
  { value: 'Odia', label: 'ଓଡ଼ିଆ (Odia)' },
  { value: 'Malayalam', label: 'മലയാളം (Malayalam)' },
  { value: 'Punjabi', label: 'ਪੰਜਾਬੀ (Punjabi)' }
];

export default function Settings({
  userEmail,
  displayName,
  onDisplayNameChange,
  theme,
  toggleTheme,
  chatColor,
  onChatColorChange,
  workspaceColor,
  onWorkspaceColorChange,
  language,
  onLanguageChange,
  onBack,
  isMobile
}) {
  const [nameInput, setNameInput] = useState(displayName || '');
  const [savingName, setSavingName] = useState(false);
  const [savedNameBadge, setSavedNameBadge] = useState(false);

  useEffect(() => {
    setNameInput(displayName || '');
  }, [displayName]);

  const handleSaveDisplayName = async (e) => {
    e.preventDefault();
    if (savingName) return;
    setSavingName(true);
    try {
      await onDisplayNameChange(nameInput);
      setSavedNameBadge(true);
      setTimeout(() => setSavedNameBadge(false), 2500);
    } catch (err) {
      alert('Failed to save display name. Please check your connection.');
    } finally {
      setSavingName(false);
    }
  };

  const handleResetDefaults = () => {
    if (theme !== 'dark') toggleTheme();
    onChatColorChange('#3b82f6');
    onWorkspaceColorChange('#10b981');
    onLanguageChange('English');
  };

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: 'var(--bg-dark)', overflowY: 'auto' }}>
      
      {/* Header */}
      <div style={{ flexShrink: 0, padding: isMobile ? '1rem' : '1.25rem 3rem', borderBottom: '1px solid var(--border)', background: 'var(--bg-panel)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <button onClick={onBack} style={{ background: 'transparent', color: 'var(--text-main)', display: 'flex', alignItems: 'center', padding: '0.5rem', borderRadius: '8px', border: '1px solid var(--border)', cursor: 'pointer' }}>
            <ArrowLeft size={18} />
          </button>
          <h2 style={{ fontSize: '1.25rem', fontWeight: '600', color: 'var(--text-main)', margin: 0 }}>Settings</h2>
        </div>

        <button
          onClick={handleResetDefaults}
          style={{
            background: 'transparent',
            border: '1px solid var(--border)',
            color: 'var(--text-muted)',
            padding: '0.45rem 0.85rem',
            borderRadius: '8px',
            fontSize: '0.82rem',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.4rem',
            cursor: 'pointer'
          }}
        >
          <RotateCcw size={14} /> Reset Defaults
        </button>
      </div>

      {/* Settings Content */}
      <div style={{ padding: isMobile ? '1.5rem 1rem' : '2.5rem 3rem', maxWidth: '800px', margin: '0 auto', width: '100%', display: 'flex', flexDirection: 'column', gap: '2.25rem' }}>
        
        {/* Profile & Display Name Section */}
        <section>
          <h3 style={{ fontSize: '1.05rem', color: 'var(--text-main)', marginBottom: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <User size={18} color={chatColor} /> Profile & Nickname
          </h3>
          <form onSubmit={handleSaveDisplayName} style={{ background: 'var(--bg-panel)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div>
              <p style={{ color: 'var(--text-main)', fontWeight: '600', fontSize: '0.95rem', margin: '0 0 0.25rem 0' }}>
                What should Veda call you?
              </p>
              <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', margin: 0 }}>
                Shown in your sidebar, personalized study greetings, and shared workspace links instead of your email address.
              </p>
            </div>

            <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', gap: '0.75rem', alignItems: isMobile ? 'stretch' : 'center' }}>
              <input
                type="text"
                placeholder="Enter your name or nickname (e.g., Abhijith)"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                maxLength={60}
                style={{
                  flex: 1,
                  padding: '0.7rem 0.95rem',
                  backgroundColor: 'var(--bg-dark)',
                  border: '1px solid var(--border)',
                  color: 'var(--text-main)',
                  fontSize: '0.95rem',
                  borderRadius: '8px'
                }}
              />
              <button
                type="submit"
                disabled={savingName || nameInput.trim() === (displayName || '')}
                className="btn-primary"
                style={{
                  width: isMobile ? '100%' : 'auto',
                  padding: '0.7rem 1.35rem',
                  backgroundColor: savedNameBadge ? '#10b981' : chatColor,
                  borderColor: savedNameBadge ? '#10b981' : chatColor,
                  color: '#ffffff',
                  fontSize: '0.9rem',
                  fontWeight: '600',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  flexShrink: 0
                }}
              >
                {savedNameBadge ? <><Check size={16} /> Saved</> : savingName ? 'Saving...' : 'Save Name'}
              </button>
            </div>

            {userEmail && (
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                Signed in as <span style={{ color: 'var(--text-main)', fontWeight: '500' }}>{userEmail}</span>
              </div>
            )}
          </form>
        </section>

        {/* Appearance Section */}
        <section>
          <h3 style={{ fontSize: '1.05rem', color: 'var(--text-main)', marginBottom: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Layout size={18} color={chatColor} /> Appearance
          </h3>
          <div style={{ background: 'var(--bg-panel)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--border)', display: 'flex', flexDirection: isMobile ? 'column' : 'row', justifyContent: 'space-between', alignItems: isMobile ? 'flex-start' : 'center', gap: '1rem' }}>
            <div>
              <p style={{ color: 'var(--text-main)', fontWeight: '600', fontSize: '0.95rem', margin: '0 0 0.25rem 0' }}>
                Theme Mode ({theme === 'dark' ? 'Dark' : 'Light'})
              </p>
              <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', margin: 0 }}>
                Choose between a bright reading theme or a high-contrast dark workspace.
              </p>
            </div>
            <button onClick={toggleTheme} style={{ width: isMobile ? '100%' : 'auto', padding: '0.7rem 1.35rem', backgroundColor: 'var(--bg-dark)', border: '1px solid var(--border)', color: 'var(--text-main)', fontSize: '0.9rem', fontWeight: '600', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.6rem', borderRadius: '8px', cursor: 'pointer', flexShrink: 0 }}>
              {theme === 'dark' ? <Sun size={17} color="#f59e0b" /> : <Moon size={17} color="#6366f1" />} 
              Switch to {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
            </button>
          </div>
        </section>

        {/* Language Section */}
        <section>
          <h3 style={{ fontSize: '1.05rem', color: 'var(--text-main)', marginBottom: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Globe size={18} color={chatColor} /> Language & Voice
          </h3>
          <div style={{ background: 'var(--bg-panel)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--border)' }}>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem', marginBottom: '1rem' }}>
              Choose the language Veda uses for explanations, study guides, quizzes, and neural voice playback.
            </p>
            <select
              value={language || 'English'}
              onChange={(e) => onLanguageChange(e.target.value)}
              style={{
                width: isMobile ? '100%' : '300px',
                padding: '0.75rem 1rem',
                backgroundColor: 'var(--bg-dark)',
                border: '1px solid var(--border)',
                color: 'var(--text-main)',
                fontSize: '0.95rem',
                borderRadius: '8px',
                outline: 'none',
                cursor: 'pointer',
                appearance: 'auto'
              }}
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.value} value={lang.value}>
                  {lang.label}
                </option>
              ))}
            </select>
          </div>
        </section>

        {/* Colors Section with Live Preview */}
        <section>
          <h3 style={{ fontSize: '1.05rem', color: 'var(--text-main)', marginBottom: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <PaintBucket size={18} color={chatColor} /> Personalization
          </h3>
          
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', background: 'var(--bg-panel)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--border)' }}>
            
            {/* Live Preview Box */}
            <div style={{ background: 'var(--bg-dark)', padding: '1rem 1.15rem', borderRadius: '10px', border: '1px solid var(--border)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '1rem' }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', padding: '0.45rem 0.85rem', borderRadius: '8px', backgroundColor: workspaceColor, color: '#ffffff', fontSize: '0.85rem', fontWeight: '600' }}>
                <BookOpen size={15} /> Active Subject Pill
              </div>
              <div style={{ padding: '0.55rem 0.95rem', borderRadius: '12px 12px 2px 12px', backgroundColor: chatColor, color: '#ffffff', fontSize: '0.85rem', fontWeight: '500' }}>
                Sample Student Message
              </div>
            </div>

            {/* Chat Color Picker */}
            <div>
              <p style={{ fontSize: '0.95rem', color: 'var(--text-main)', fontWeight: '500', marginBottom: '0.25rem' }}>Chat Bubble & Action Accent</p>
              <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', marginBottom: '1rem' }}>Applies to your chat bubbles, study guide headers, and primary action buttons.</p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
                {PREMIUM_COLORS.map((color) => (
                  <button
                    key={color}
                    onClick={() => onChatColorChange(color)}
                    style={{
                      width: '34px', height: '34px', borderRadius: '50%', backgroundColor: color,
                      border: chatColor === color ? '3px solid var(--text-main)' : '3px solid transparent',
                      cursor: 'pointer', padding: 0, transition: 'transform 0.1s ease',
                      transform: chatColor === color ? 'scale(1.15)' : 'scale(1)',
                      boxShadow: chatColor === color ? `0 0 15px ${color}60` : 'none'
                    }}
                    title="Select chat color"
                  />
                ))}
              </div>
            </div>

            <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '0.25rem 0' }} />

            {/* Workspace Color Picker */}
            <div>
              <p style={{ fontSize: '0.95rem', color: 'var(--text-main)', fontWeight: '500', marginBottom: '0.25rem' }}>Active Workspace Highlight</p>
              <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', marginBottom: '1rem' }}>Highlights your selected subject and file upload indicators in the sidebar.</p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
                {PREMIUM_COLORS.map((color) => (
                  <button
                    key={color}
                    onClick={() => onWorkspaceColorChange(color)}
                    style={{
                      width: '34px', height: '34px', borderRadius: '50%', backgroundColor: color,
                      border: workspaceColor === color ? '3px solid var(--text-main)' : '3px solid transparent',
                      cursor: 'pointer', padding: 0, transition: 'transform 0.1s ease',
                      transform: workspaceColor === color ? 'scale(1.15)' : 'scale(1)',
                      boxShadow: workspaceColor === color ? `0 0 15px ${color}60` : 'none'
                    }}
                    title="Select workspace color"
                  />
                ))}
              </div>
            </div>

          </div>
        </section>

      </div>
    </div>
  );
}