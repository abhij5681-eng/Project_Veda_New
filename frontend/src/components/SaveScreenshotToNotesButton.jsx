import React, { useState } from 'react';
import { BookmarkPlus, Check, Loader2, AlertCircle } from 'lucide-react';
import { saveScreenshotToKnowledgeBase } from '../api';

export default function SaveScreenshotToNotesButton({
  userEmail,
  subject,
  imageBase64,
  imageMime = 'image/png',
  chatColor = '#3b82f6',
  defaultTitle = '',
  onSaved
}) {
  const [status, setStatus] = useState('idle'); // 'idle' | 'saving' | 'saved' | 'error'
  const [chunksCount, setChunksCount] = useState(0);
  const [errorMessage, setErrorMessage] = useState('');
  const [customTitle, setCustomTitle] = useState(defaultTitle);
  const [showTitleInput, setShowTitleInput] = useState(false);

  if (!imageBase64 || !subject || !userEmail) {
    return null;
  }

  const handleSave = async () => {
    if (status === 'saving' || status === 'saved') return;

    setStatus('saving');
    setErrorMessage('');

    try {
      const data = await saveScreenshotToKnowledgeBase(
        userEmail,
        subject,
        imageBase64,
        imageMime,
        customTitle
      );

      setChunksCount(data.chunks_indexed || 1);
      setStatus('saved');
      setShowTitleInput(false);

      if (typeof onSaved === 'function') {
        onSaved(data);
      }
    } catch (err) {
      setStatus('error');
      setErrorMessage(err.message || 'Unexpected error while saving note.');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', marginTop: '0.35rem' }}>
      {showTitleInput && status !== 'saved' && (
        <input
          type="text"
          value={customTitle}
          onChange={(e) => setCustomTitle(e.target.value)}
          placeholder="Optional note title (e.g., Page Replacement Diagram)"
          disabled={status === 'saving'}
          style={{
            padding: '0.38rem 0.65rem',
            fontSize: '0.76rem',
            borderRadius: '6px',
            border: '1px solid var(--border)',
            backgroundColor: 'var(--bg-dark)',
            color: 'var(--text-main)',
            outline: 'none',
            width: '100%',
            maxWidth: '290px'
          }}
        />
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
        {status !== 'saved' && !showTitleInput && (
          <button
            type="button"
            onClick={() => setShowTitleInput(true)}
            disabled={status === 'saving'}
            style={{
              width: 'auto',
              background: 'transparent',
              border: '1px solid var(--border)',
              color: 'var(--text-muted)',
              fontSize: '0.72rem',
              padding: '0.26rem 0.55rem',
              borderRadius: '6px',
              cursor: 'pointer'
            }}
          >
            + Title
          </button>
        )}

        <button
          type="button"
          onClick={handleSave}
          disabled={status === 'saving' || status === 'saved'}
          title="Extract text & diagrams from this screenshot and index into your subject Knowledge Base"
          style={{
            width: 'auto',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.35rem',
            padding: '0.28rem 0.65rem',
            fontSize: '0.74rem',
            fontWeight: '600',
            borderRadius: '6px',
            border:
              status === 'saved'
                ? '1px solid #10b981'
                : status === 'error'
                ? '1px solid #ef4444'
                : `1px solid ${chatColor}`,
            backgroundColor:
              status === 'saved'
                ? 'rgba(16, 185, 129, 0.14)'
                : status === 'error'
                ? 'rgba(239, 68, 68, 0.14)'
                : `${chatColor}1f`,
            color:
              status === 'saved'
                ? '#10b981'
                : status === 'error'
                ? '#ef4444'
                : chatColor,
            cursor: status === 'saving' || status === 'saved' ? 'default' : 'pointer'
          }}
        >
          {status === 'saving' && (
            <>
              <Loader2 size={13} />
              <span>Indexing to Notes...</span>
            </>
          )}

          {status === 'saved' && (
            <>
              <Check size={13} />
              <span>Saved to Notes ({chunksCount} {chunksCount === 1 ? 'chunk' : 'chunks'})</span>
            </>
          )}

          {status === 'error' && (
            <>
              <AlertCircle size={13} />
              <span>Retry Save to Notes</span>
            </>
          )}

          {status === 'idle' && (
            <>
              <BookmarkPlus size={13} />
              <span>Save to Notes</span>
            </>
          )}
        </button>
      </div>

      {status === 'error' && errorMessage && (
        <div style={{ fontSize: '0.72rem', color: '#ef4444' }}>{errorMessage}</div>
      )}
    </div>
  );
}