import React, { useState, useEffect, useRef } from 'react';
import { fetchSharedWorkspace, streamSharedChat } from '../api';
import {
  Send,
  FileText,
  Sparkles,
  BookOpen,
  ArrowRight,
  Loader2,
  AlertCircle,
  Download,
  Globe
} from 'lucide-react';

const SHARED_LANGUAGES = [
  'English',
  'Malayalam',
  'Hindi',
  'Tamil',
  'Telugu',
  'Kannada',
  'Bengali',
  'Marathi',
  'Gujarati',
  'Urdu',
  'Odia',
  'Punjabi',
  'Spanish',
  'French',
  'German',
  'Arabic',
  'Mandarin',
  'Japanese'
];

export default function SharedWorkspaceView({ shareToken, userEmail, onSaveToMyVeda, onExitShare }) {
  const langStorageKey = `veda_shared_lang_${shareToken}`;

  const [meta, setMeta] = useState(null);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [metaError, setMetaError] = useState('');
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [guestLanguage, setGuestLanguage] = useState(() => {
    try {
      return sessionStorage.getItem(langStorageKey) || 'English';
    } catch {
      return 'English';
    }
  });
  const messagesEndRef = useRef(null);

  useEffect(() => {
    try {
      sessionStorage.setItem(langStorageKey, guestLanguage);
    } catch {}
  }, [langStorageKey, guestLanguage]);

  useEffect(() => {
    let active = true;
    setLoadingMeta(true);
    setMetaError('');
    fetchSharedWorkspace(shareToken)
      .then((data) => {
        if (active) setMeta(data);
      })
      .catch((err) => {
        if (active) setMetaError(err.message || 'This shared study link is invalid or expired.');
      })
      .finally(() => {
        if (active) setLoadingMeta(false);
      });
    return () => { active = false; };
  }, [shareToken]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [messages, streaming]);

  const handleSaveClick = async () => {
    if (cloning) return;
    setCloning(true);
    try {
      await onSaveToMyVeda(shareToken);
    } catch (err) {
      alert(err.message || 'Could not import shared workspace.');
      setCloning(false);
    }
  };

  const handleSend = async (overridePrompt = null) => {
    const question = (overridePrompt || input).trim();
    if (!question || streaming || !meta) return;

    if (!overridePrompt) setInput('');
    const historySnapshot = messages.slice(-6);
    setMessages((prev) => [...prev, { role: 'user', content: question }, { role: 'assistant', content: '' }]);
    setStreaming(true);

    try {
      await streamSharedChat(
        shareToken,
        question,
        historySnapshot,
        (chunk) => {
          setMessages((prev) => {
            const last = { ...prev[prev.length - 1] };
            last.content += chunk;
            return [...prev.slice(0, -1), last];
          });
        },
        guestLanguage
      );
    } catch {
      setMessages((prev) => {
        const last = { ...prev[prev.length - 1] };
        last.content = '*(Unable to reach Veda right now. Please try again.)*';
        return [...prev.slice(0, -1), last];
      });
    } finally {
      setStreaming(false);
    }
  };

  if (loadingMeta) {
    return (
      <div style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-dark)', color: 'var(--text-muted)', gap: '0.75rem' }}>
        <Loader2 size={28} color="#8b5cf6" />
        <p>Loading shared study workspace...</p>
      </div>
    );
  }

  if (metaError || !meta) {
    return (
      <div style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-dark)', color: 'var(--text-main)', padding: '1.5rem', textAlign: 'center', gap: '1rem' }}>
        <AlertCircle size={40} color="#ef4444" />
        <h2 style={{ margin: 0 }}>Shared Workspace Unavailable</h2>
        <p style={{ color: 'var(--text-muted)', maxWidth: '420px' }}>{metaError}</p>
        <button
          onClick={onExitShare}
          className="btn-primary"
          style={{ width: 'auto', backgroundColor: '#8b5cf6', borderColor: '#8b5cf6', padding: '0.7rem 1.4rem' }}
        >
          Open Project Veda
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100dvh', width: '100vw', background: 'var(--bg-dark)', color: 'var(--text-main)' }}>
      {/* Top Banner */}
      <div style={{ flexShrink: 0, padding: '0.9rem 1.5rem', borderBottom: '1px solid var(--border)', background: 'var(--bg-panel)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <img src="/veda-icon.png" alt="Veda" style={{ width: '34px', height: '34px', borderRadius: '8px', objectFit: 'cover' }} />
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: '700' }}>{meta.workspace_id}</h2>
              <span style={{ fontSize: '0.7rem', fontWeight: '600', padding: '0.15rem 0.55rem', borderRadius: '999px', background: 'rgba(139, 92, 246, 0.16)', border: '1px solid rgba(139, 92, 246, 0.45)', color: '#c084fc' }}>
                Read-Only Study Deck • Shared by {meta.owner_label}
              </span>
            </div>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
              {meta.files.length} indexed source file{meta.files.length === 1 ? '' : 's'}
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <label
            title="Select study language"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              padding: '0.4rem 0.65rem',
              borderRadius: '8px',
              background: 'var(--bg-dark)',
              border: '1px solid var(--border)',
              color: 'var(--text-main)',
              fontSize: '0.8rem'
            }}
          >
            <Globe size={14} color="#8b5cf6" />
            <select
              value={guestLanguage}
              onChange={(e) => setGuestLanguage(e.target.value)}
              disabled={streaming}
              style={{
                background: 'transparent',
                color: 'var(--text-main)',
                border: 'none',
                outline: 'none',
                fontSize: '0.8rem',
                cursor: 'pointer'
              }}
            >
              {SHARED_LANGUAGES.map((lang) => (
                <option key={lang} value={lang} style={{ background: '#111827', color: '#f9fafb' }}>
                  {lang}
                </option>
              ))}
            </select>
          </label>

          <button
            onClick={handleSaveClick}
            disabled={cloning}
            style={{ width: 'auto', background: '#8b5cf6', color: '#fff', padding: '0.5rem 0.95rem', borderRadius: '8px', fontSize: '0.82rem', fontWeight: '600', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
          >
            {cloning ? (
              <><Loader2 size={14} /> Saving to Veda...</>
            ) : userEmail ? (
              <><Download size={14} /> Save & Continue in My Veda</>
            ) : (
              <><Download size={14} /> Log In & Save to My Veda</>
            )}
          </button>

          <button
            onClick={onExitShare}
            style={{ width: 'auto', background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-muted)', padding: '0.5rem 0.85rem', borderRadius: '8px', fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
          >
            My Workspaces <ArrowRight size={13} />
          </button>
        </div>
      </div>

      {/* Sources & Concepts Strip */}
      <div style={{ flexShrink: 0, padding: '0.75rem 1.5rem', borderBottom: '1px solid var(--border)', background: 'rgba(255,255,255,0.02)', display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
        <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)', fontWeight: '600', display: 'inline-flex', alignItems: 'center', gap: '0.3rem', marginRight: '0.25rem' }}>
          <BookOpen size={13} color="#8b5cf6" /> Study Materials:
        </span>
        {meta.files.map((f) => (
          <span key={f} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.75rem', padding: '0.22rem 0.6rem', borderRadius: '6px', background: 'var(--bg-panel)', border: '1px solid var(--border)' }}>
            <FileText size={12} color="#10b981" /> {f}
          </span>
        ))}
      </div>

      {/* Chat Stream */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem', maxWidth: '860px', width: '100%', margin: '0 auto' }}>
        {messages.length === 0 && (
          <div style={{ margin: 'auto', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem', maxWidth: '560px' }}>
            <Sparkles size={32} color="#8b5cf6" />
            <h3 style={{ margin: 0, fontSize: '1.35rem' }}>Ask Veda About {meta.workspace_id}</h3>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', margin: 0 }}>
              Ask quick questions here in guest mode ({guestLanguage}), or click <strong>Save & Continue in My Veda</strong> to clone these notes into your account for quizzes and spaced repetition.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '0.5rem', marginTop: '0.35rem' }}>
              <button
                onClick={() => handleSend(`Summarize the core concepts covered in ${meta.workspace_id}.`)}
                style={{ width: 'auto', background: 'var(--bg-panel)', border: '1px solid var(--border)', color: 'var(--text-main)', padding: '0.5rem 0.9rem', borderRadius: '999px', fontSize: '0.8rem' }}
              >
                Summarize this study deck
              </button>
              {meta.concepts.slice(0, 3).map((c) => (
                <button
                  key={c}
                  onClick={() => handleSend(`Explain ${c.replace(/_/g, ' ')} clearly with examples from the notes.`)}
                  style={{ width: 'auto', background: 'var(--bg-panel)', border: '1px solid var(--border)', color: 'var(--text-main)', padding: '0.5rem 0.9rem', borderRadius: '999px', fontSize: '0.8rem', textTransform: 'capitalize' }}
                >
                  Explain {c.replace(/_/g, ' ')}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m, idx) => (
          <div key={idx} style={{ display: 'flex', justifyContent: m.role === 'user' ? 'flex-end' : 'flex-start' }}>
            <div
              className={m.role === 'user' ? 'chat-bubble chat-user' : 'chat-bubble chat-veda'}
              style={{
                backgroundColor: m.role === 'user' ? '#8b5cf6' : undefined,
                maxWidth: '85%',
                whiteSpace: 'pre-wrap'
              }}
            >
              {m.content || (streaming && idx === messages.length - 1 ? <span className="cursor-blink" /> : null)}
            </div>
          </div>
        ))}
        <div ref={messagesEndRef} />
      </div>

      {/* Input Bar */}
      <div style={{ flexShrink: 0, padding: '1rem 1.5rem', borderTop: '1px solid var(--border)', background: 'var(--bg-panel)' }}>
        <div style={{ display: 'flex', gap: '0.5rem', maxWidth: '800px', margin: '0 auto' }}>
          <input
            style={{ flex: 1, padding: '0.9rem 1.15rem', fontSize: '0.95rem', background: 'var(--bg-dark)', color: 'var(--text-main)', border: '1px solid var(--border)', borderRadius: '8px' }}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSend()}
            placeholder={`Ask anything about ${meta.workspace_id} in ${guestLanguage}...`}
            disabled={streaming}
          />
          <button
            onClick={() => handleSend()}
            disabled={streaming || !input.trim()}
            className="btn-primary"
            style={{ width: 'auto', padding: '0 1.2rem', backgroundColor: '#8b5cf6', borderColor: '#8b5cf6' }}
          >
            <Send size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}