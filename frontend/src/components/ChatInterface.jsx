import React, { useState, useEffect, useRef } from 'react';
import {
  getChatHistory,
  getProactiveNudge,
  streamVedaChat,
  generateToolStream,
  replaceChatHistory,
  generateQuizQuestion,
  fetchProactiveQuestion,
  updateConceptMastery,
  fetchConceptMastery,
  fetchTtsAudio,
  getShareStatus,
  createShareLink,
  revokeShareLink,
  logReviewSession
} from '../api';
import SaveScreenshotToNotesButton from './SaveScreenshotToNotesButton';
import {
  Send,
  ScrollText,
  FileQuestion,
  BarChart3,
  Pencil,
  Sparkles,
  Menu,
  X,
  Volume2,
  Square,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  CircleDashed,
  BellOff,
  Compass,
  Eye,
  EyeOff,
  Copy,
  Check,
  BookMarked,
  Clock,
  Flame,
  Share2,
  Link2Off,
  Printer,
  ImagePlus,
  Trash2
} from 'lucide-react';

const MAX_PASTED_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

const SUBSCRIPT_MAP = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄',
  '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
  'a': 'ₐ', 'e': 'ₑ', 'h': 'ₕ', 'i': 'ᵢ', 'j': 'ⱼ',
  'k': 'ₖ', 'l': 'ₗ', 'm': 'ₘ', 'n': 'ₙ', 'o': 'ₒ',
  'p': 'ₚ', 'r': 'ᵣ', 's': 'ₛ', 't': 'ₜ', 'u': 'ᵤ',
  'v': 'ᵥ', 'x': 'ₓ'
};

const SUPERSCRIPT_MAP = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
  '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
  '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾',
  'n': 'ⁿ', 'i': 'ⁱ'
};

const toSubscript = (s) =>
  String(s).split('').map((ch) => SUBSCRIPT_MAP[ch] || ch).join('');

const toSuperscript = (s) =>
  String(s).split('').map((ch) => SUPERSCRIPT_MAP[ch] || ch).join('');

const cleanLatexExpr = (expr) =>
  String(expr || '')
    .replace(/\\(?:text|mathrm|mathbf|mathit|operatorname|ce)\{([^{}]*)\}/g, '$1')
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)/($2)')
    .replace(/\\sqrt\{([^{}]+)\}/g, '√($1)')
    .replace(/\\rightarrow|\\to/g, '→')
    .replace(/\\leftarrow/g, '←')
    .replace(/\\leftrightarrow/g, '↔')
    .replace(/\\Rightarrow/g, '⇒')
    .replace(/\\Leftarrow/g, '⇐')
    .replace(/\\Leftrightarrow/g, '⇔')
    .replace(/\\ge|\\geq/g, '≥')
    .replace(/\\le|\\leq/g, '≤')
    .replace(/\\neq|\\ne/g, '≠')
    .replace(/\\approx/g, '≈')
    .replace(/\\times/g, '×')
    .replace(/\\cdot/g, '·')
    .replace(/\\div/g, '÷')
    .replace(/\\pm/g, '±')
    .replace(/\\infty/g, '∞')
    .replace(/\\degree|\^\\circ/g, '°')
    .replace(/\\alpha/g, 'α')
    .replace(/\\beta/g, 'β')
    .replace(/\\gamma/g, 'γ')
    .replace(/\\delta/g, 'δ')
    .replace(/\\Delta/g, 'Δ')
    .replace(/\\theta/g, 'θ')
    .replace(/\\lambda/g, 'λ')
    .replace(/\\mu/g, 'μ')
    .replace(/\\pi/g, 'π')
    .replace(/\\sigma/g, 'σ')
    .replace(/\\omega/g, 'ω')
    .replace(/\\Omega/g, 'Ω')
    .replace(/_\{([^{}]+)\}/g, (_, g) => toSubscript(g))
    .replace(/_([0-9a-zA-Z+\-=()])/g, (_, g) => toSubscript(g))
    .replace(/\^\{([^{}]+)\}/g, (_, g) => toSuperscript(g))
    .replace(/\^([0-9ni+\-=()])/g, (_, g) => toSuperscript(g))
    .replace(/[{}]/g, '')
    .trim();

const sanitizeMathSymbols = (str) =>
  String(str || '')
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => cleanLatexExpr(expr))
    .replace(/\$([^$\n]+?)\$/g, (_, expr) => cleanLatexExpr(expr))
    .replace(/\\rightarrow/g, '→')
    .replace(/\\leftarrow/g, '←')
    .replace(/\\leftrightarrow/g, '↔')
    .replace(/\\Rightarrow/g, '⇒')
    .replace(/\\ge/g, '≥')
    .replace(/\\le/g, '≤')
    .replace(/\\neq/g, '≠')
    .replace(/\\times/g, '×');

const escapeHtml = (str) =>
  String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const markdownToPrintHtml = (mdText) => {
  const lines = String(mdText || '').split('\n');
  const htmlParts = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      htmlParts.push('<div style="height:8px"></div>');
      continue;
    }
    const fmt = (s) =>
      escapeHtml(sanitizeMathSymbols(s))
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/`(.+?)`/g, '<code>$1</code>')
        .replace(/\*(.+?)\*/g, '<em>$1</em>');

    if (trimmed === '---' || trimmed === '***') {
      htmlParts.push('<hr/>');
    } else if (trimmed.startsWith('### ')) {
      htmlParts.push(`<h3>${fmt(trimmed.slice(4))}</h3>`);
    } else if (trimmed.startsWith('## ')) {
      htmlParts.push(`<h2>${fmt(trimmed.slice(3))}</h2>`);
    } else if (trimmed.startsWith('# ')) {
      htmlParts.push(`<h1>${fmt(trimmed.slice(2))}</h1>`);
    } else if (/^[-*•]\s+/.test(trimmed)) {
      htmlParts.push(`<div class="bullet">• ${fmt(trimmed.replace(/^[-*•]\s+/, ''))}</div>`);
    } else {
      htmlParts.push(`<p>${fmt(trimmed)}</p>`);
    }
  }
  return htmlParts.join('\n');
};

const openPrintDocument = (title, bodyHtml) => {
  const win = window.open('', '_blank', 'width=860,height=920');
  if (!win) {
    alert('Popup blocked by browser. Please allow popups for this site to export PDF.');
    return;
  }
  win.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; background: #ffffff; margin: 32px auto; max-width: 760px; line-height: 1.6; }
    h1 { font-size: 22px; color: #1e1b4b; border-bottom: 2px solid #6366f1; padding-bottom: 8px; margin-bottom: 14px; }
    h2 { font-size: 16px; color: #111827; margin-top: 20px; margin-bottom: 8px; border-left: 4px solid #6366f1; padding-left: 10px; }
    h3 { font-size: 14px; color: #374151; margin-top: 14px; margin-bottom: 4px; }
    p, .bullet { font-size: 13px; margin: 4px 0; }
    .bullet { padding-left: 14px; }
    code { background: #f3f4f6; padding: 2px 5px; border-radius: 4px; font-family: monospace; font-size: 12px; }
    hr { border: none; border-top: 1px solid #e5e7eb; margin: 14px 0; }
    table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 12.5px; }
    th, td { border: 1px solid #d1d5db; padding: 8px 10px; text-align: left; }
    th { background: #f3f4f6; font-weight: 600; }
    .meta { font-size: 12px; color: #6b7280; margin-bottom: 18px; }
    .cards { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin: 14px 0 18px; }
    .card { border: 1px solid #d1d5db; border-radius: 8px; padding: 10px; text-align: center; }
    .card-val { font-size: 18px; font-weight: 700; margin-top: 4px; }
    @media print { body { margin: 16px; } }
  </style>
</head>
<body>
  <div class="meta">Project Veda • Generated ${escapeHtml(new Date().toLocaleString())}</div>
  ${bodyHtml}
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`);
  win.document.close();
};

const AnswerSpoiler = ({ answerText, chatColor, renderInline }) => {
  const [revealed, setRevealed] = useState(false);

  return (
    <div style={{ marginTop: '0.35rem', paddingLeft: '1.25rem' }}>
      <button
        type="button"
        onClick={() => setRevealed((prev) => !prev)}
        style={{
          width: 'auto',
          background: revealed ? 'rgba(16, 185, 129, 0.12)' : 'rgba(128, 128, 128, 0.14)',
          border: `1px solid ${revealed ? '#10b981' : 'var(--border)'}`,
          color: revealed ? '#10b981' : chatColor,
          padding: '0.3rem 0.7rem',
          borderRadius: '6px',
          fontSize: '0.78rem',
          fontWeight: '600',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '0.35rem',
          cursor: 'pointer'
        }}
      >
        {revealed ? <><EyeOff size={13} /> Hide Answer</> : <><Eye size={13} /> Reveal Answer</>}
      </button>
      {revealed && (
        <div style={{
          marginTop: '0.45rem',
          padding: '0.65rem 0.85rem',
          borderRadius: '8px',
          background: 'rgba(16, 185, 129, 0.08)',
          borderLeft: '3px solid #10b981',
          color: 'var(--text-main)',
          fontSize: '0.92rem'
        }}>
          {renderInline(answerText)}
        </div>
      )}
    </div>
  );
};

const TypewriterMessage = ({ content, isLast, loading, formatMessage }) => {
  const [displayed, setDisplayed] = useState(content);

  useEffect(() => {
    if (!isLast || !loading) {
      setDisplayed(content);
      return;
    }
    if (content.length > displayed.length) {
      const timeout = setTimeout(() => {
        setDisplayed(content.slice(0, displayed.length + 6));
      }, 12);
      return () => clearTimeout(timeout);
    }
  }, [content, displayed, isLast, loading]);

  return (
    <>
      {formatMessage(displayed)}
      {isLast && loading && <span className="cursor-blink"></span>}
    </>
  );
};

const formatNextReviewLabel = (concept) => {
  const status = concept.status || 'Untested';
  if (status === 'Untested') return 'Not quizzed yet';
  if (concept.is_due) return 'Due now';
  if (!concept.next_review_at) return 'Scheduled';

  const nextTime = new Date(concept.next_review_at).getTime();
  if (Number.isNaN(nextTime)) return 'Scheduled';

  const diffMs = nextTime - Date.now();
  if (diffMs <= 0) return 'Due now';

  const diffHours = Math.round(diffMs / (1000 * 60 * 60));
  if (diffHours < 24) return `In ${Math.max(1, diffHours)}h`;

  const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));
  return `In ${diffDays}d`;
};

export default function ChatInterface({
  userEmail,
  activeSubject,
  isMobile,
  onOpenSidebar,
  chatColor,
  language,
  onKnowledgeUpdated
}) {
  const [messages, setMessages] = useState([]);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [clearingChat, setClearingChat] = useState(false);

  // Instant in-memory cache per user+workspace
  const historyCacheRef = useRef({});

  // Pasted / Attached Screenshot State
  const [pastedImage, setPastedImage] = useState(null);
  const imageInputRef = useRef(null);

  const [isQuizOpen, setIsQuizOpen] = useState(false);
  const [quizData, setQuizData] = useState(null);
  const [quizLoading, setQuizLoading] = useState(false);
  const [selectedOption, setSelectedOption] = useState(null);

  const [isDashboardOpen, setIsDashboardOpen] = useState(false);
  const [dashboardData, setDashboardData] = useState(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);

  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [shareState, setShareState] = useState({ is_shared: false, share_token: null });
  const [shareBusy, setShareBusy] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);

  const [workspaceNudge, setWorkspaceNudge] = useState(null);
  const [nudgeDismissed, setNudgeDismissed] = useState(false);
  const [pendingCheckInCard, setPendingCheckInCard] = useState(null);
  const [snoozeCheckIns, setSnoozeCheckIns] = useState(false);

  const [editingIndex, setEditingIndex] = useState(null);
  const [editValue, setEditValue] = useState('');
  const [copiedIndex, setCopiedIndex] = useState(null);

  const [playingIndex, setPlayingIndex] = useState(null);
  const [ttsLoadingIndex, setTtsLoadingIndex] = useState(null);
  const audioRef = useRef(null);
  const audioCacheRef = useRef({});

  const messagesEndRef = useRef(null);
  const readingBufferRef = useRef(null);
  const idleFallbackRef = useRef(null);
  const inputRef = useRef(null);
  const activeSubjectRef = useRef(activeSubject);
  const isQuizOpenRef = useRef(isQuizOpen);
  const isDashboardOpenRef = useRef(isDashboardOpen);
  const loadingRef = useRef(loading);
  const snoozeRef = useRef(snoozeCheckIns);

  const [proactiveCache, setProactiveCache] = useState(null);
  const [messageCountSinceCheckIn, setMessageCountSinceCheckIn] = useState(0);
  const [lastQuizTime, setLastQuizTime] = useState(Date.now());

  const storageKey = userEmail && activeSubject ? `veda_proactive_${userEmail}_${activeSubject}` : null;
  const cacheKeyFor = (email, subject) => `${email}::${subject}`;

  useEffect(() => { activeSubjectRef.current = activeSubject; }, [activeSubject]);
  useEffect(() => { isQuizOpenRef.current = isQuizOpen; }, [isQuizOpen]);
  useEffect(() => { isDashboardOpenRef.current = isDashboardOpen; }, [isDashboardOpen]);
  useEffect(() => { loadingRef.current = loading; }, [loading]);
  useEffect(() => { snoozeRef.current = snoozeCheckIns; }, [snoozeCheckIns]);

  const attachImageFile = (file) => {
    if (!file || !file.type.startsWith('image/')) return;
    if (file.size > MAX_PASTED_IMAGE_BYTES) {
      alert('Image is too large (max 5 MB). Please crop or compress the screenshot.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      setPastedImage({
        dataUrl,
        base64,
        mimeType: file.type || 'image/png',
        name: file.name || 'screenshot.png'
      });
    };
    reader.readAsDataURL(file);
  };

  const handlePaste = (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        e.preventDefault();
        const file = item.getAsFile();
        if (file) attachImageFile(file);
        return;
      }
    }
  };

  const handleImageFileSelect = (e) => {
    const file = e.target.files?.[0];
    if (file) attachImageFile(file);
    e.target.value = null;
  };

  const stopAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    setPlayingIndex(null);
    setTtsLoadingIndex(null);
  };

  const handleToggleSpeech = async (index, text) => {
    if (playingIndex === index) {
      stopAudio();
      return;
    }

    stopAudio();
    const cacheKey = `${language}_${index}_${text.slice(0, 40)}`;

    try {
      let audioUrl = audioCacheRef.current[cacheKey];
      if (!audioUrl) {
        setTtsLoadingIndex(index);
        audioUrl = await fetchTtsAudio(text, language);
        audioCacheRef.current[cacheKey] = audioUrl;
      }

      const audio = new Audio(audioUrl);
      audioRef.current = audio;
      setTtsLoadingIndex(null);
      setPlayingIndex(index);

      audio.onended = () => {
        setPlayingIndex(null);
        audioRef.current = null;
      };
      audio.onerror = () => {
        setPlayingIndex(null);
        audioRef.current = null;
      };

      await audio.play();
    } catch (err) {
      console.error('TTS playback error:', err);
      stopAudio();
    }
  };

  const handleCopyGuide = async (index, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIndex(index);
      setTimeout(() => setCopiedIndex(null), 2000);
    } catch (err) {
      console.error('Clipboard copy failed:', err);
    }
  };

  const handleExportGuidePdf = (text) => {
    const html = markdownToPrintHtml(text);
    openPrintDocument(`Study Guide - ${activeSubject}`, html);
  };

  const handleExportMasteryReport = () => {
    if (!dashboardData || !dashboardData.summary) return;
    const s = dashboardData.summary;
    const rowsHtml = (dashboardData.concepts || [])
      .map((c) => {
        const attempts = c.total_attempts || 0;
        const correct = c.correct_count || 0;
        const pct = attempts > 0 ? `${Math.round((correct / attempts) * 100)}%` : '—';
        return `<tr>
          <td>${escapeHtml(c.concept_name.replace(/_/g, ' '))}</td>
          <td>${escapeHtml(c.status || 'Untested')}</td>
          <td>${attempts > 0 ? `${correct}/${attempts} (${pct})` : 'Not quizzed'}</td>
          <td>${c.repetition_count || 0}x</td>
          <td>${escapeHtml(formatNextReviewLabel(c))}</td>
        </tr>`;
      })
      .join('');

    const reportHtml = `
      <h1>Learner Mastery &amp; Spaced Repetition Report: ${escapeHtml(activeSubject)}</h1>
      <div class="cards">
        <div class="card"><div>Accuracy</div><div class="card-val">${s.overall_accuracy}%</div></div>
        <div class="card"><div>Due Today</div><div class="card-val">${s.due_for_review || 0}</div></div>
        <div class="card"><div>Strong</div><div class="card-val">${s.strong}</div></div>
        <div class="card"><div>Moderate</div><div class="card-val">${s.moderate}</div></div>
        <div class="card"><div>Weak</div><div class="card-val">${s.weak}</div></div>
      </div>
      <table>
        <thead>
          <tr><th>Concept</th><th>Status</th><th>Accuracy</th><th>Streak</th><th>Next Review</th></tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>`;
    openPrintDocument(`Mastery Report - ${activeSubject}`, reportHtml);
  };

  const openShareModal = async () => {
    setIsShareModalOpen(true);
    setShareCopied(false);
    setShareBusy(true);
    try {
      const status = await getShareStatus(userEmail, activeSubject);
      setShareState(status);
    } catch {
      setShareState({ is_shared: false, share_token: null });
    } finally {
      setShareBusy(false);
    }
  };

  const handleEnableShare = async () => {
    setShareBusy(true);
    try {
      const data = await createShareLink(userEmail, activeSubject);
      setShareState({ is_shared: true, share_token: data.share_token });
      const url = `${window.location.origin}/?share=${encodeURIComponent(data.share_token)}`;
      await navigator.clipboard.writeText(url).catch(() => {});
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2500);
    } catch {
      alert('Failed to generate share link. Please try again.');
    } finally {
      setShareBusy(false);
    }
  };

  const handleCopyShareUrl = async () => {
    if (!shareState.share_token) return;
    const url = `${window.location.origin}/?share=${encodeURIComponent(shareState.share_token)}`;
    try {
      await navigator.clipboard.writeText(url);
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2500);
    } catch {
      alert(`Copy this link: ${url}`);
    }
  };

  const handleRevokeShare = async () => {
    if (!window.confirm('Revoke this share link? Anyone with the current URL will immediately lose access.')) {
      return;
    }
    setShareBusy(true);
    try {
      await revokeShareLink(userEmail, activeSubject);
      setShareState({ is_shared: false, share_token: null });
      setShareCopied(false);
    } catch {
      alert('Failed to revoke share link.');
    } finally {
      setShareBusy(false);
    }
  };

  const clearTimers = () => {
    if (readingBufferRef.current) {
      clearTimeout(readingBufferRef.current);
      readingBufferRef.current = null;
    }
    if (idleFallbackRef.current) {
      clearTimeout(idleFallbackRef.current);
      idleFallbackRef.current = null;
    }
  };

  const refreshNudge = async (targetSubject) => {
    if (!userEmail || !targetSubject) return;
    try {
      const nudge = await getProactiveNudge(userEmail, targetSubject, language);
      if (activeSubjectRef.current === targetSubject) {
        setWorkspaceNudge(nudge);
        setNudgeDismissed(false);
      }
    } catch (err) {
      console.warn('Proactive nudge unavailable:', err);
    }
  };

  const handleClearChat = async () => {
    if (!activeSubject || loading || clearingChat || messages.length === 0) return;
    if (!window.confirm(`Clear all chat messages in "${activeSubject}"? Your uploaded notes and mastery progress will stay safe.`)) {
      return;
    }

    clearTimers();
    stopAudio();
    setClearingChat(true);
    try {
      await replaceChatHistory(userEmail, activeSubject, []);
      historyCacheRef.current[cacheKeyFor(userEmail, activeSubject)] = [];
      setMessages([]);
      setPendingCheckInCard(null);
      setPastedImage(null);
      setEditingIndex(null);
      setProactiveCache(null);
      setMessageCountSinceCheckIn(0);
      setLastQuizTime(Date.now());
      if (storageKey) {
        try {
          sessionStorage.removeItem(storageKey);
        } catch {}
      }
      refreshNudge(activeSubject);
    } catch {
      alert('Failed to clear chat history. Please check your connection.');
    } finally {
      setClearingChat(false);
    }
  };

  useEffect(() => {
    clearTimers();
    stopAudio();
    setWorkspaceNudge(null);
    setNudgeDismissed(false);
    setPendingCheckInCard(null);
    setPastedImage(null);
    setIsShareModalOpen(false);
    setShareState({ is_shared: false, share_token: null });
    setShareCopied(false);

    if (activeSubject && userEmail) {
      const targetSubject = activeSubject;
      const key = cacheKeyFor(userEmail, targetSubject);
      const cached = historyCacheRef.current[key];

      if (cached) {
        setMessages(cached);
        setIsHistoryLoading(false);
      } else {
        setMessages([]);
        setIsHistoryLoading(true);
      }

      getChatHistory(userEmail, targetSubject)
        .then((hist) => {
          const safeHist = Array.isArray(hist) ? hist : [];
          historyCacheRef.current[key] = safeHist;
          if (activeSubjectRef.current === targetSubject) {
            setMessages(safeHist);
          }
        })
        .finally(() => {
          if (activeSubjectRef.current === targetSubject) {
            setIsHistoryLoading(false);
          }
        });

      refreshNudge(targetSubject);
      closeQuiz();
      setIsDashboardOpen(false);
      setEditingIndex(null);

      try {
        const saved = sessionStorage.getItem(storageKey);
        if (saved) {
          const parsed = JSON.parse(saved);
          setProactiveCache(parsed.proactiveCache || null);
          setMessageCountSinceCheckIn(parsed.messageCountSinceCheckIn || 0);
          setLastQuizTime(parsed.lastQuizTime || Date.now());
        } else {
          setProactiveCache(null);
          setMessageCountSinceCheckIn(0);
          setLastQuizTime(Date.now());
        }
      } catch {
        setProactiveCache(null);
        setMessageCountSinceCheckIn(0);
        setLastQuizTime(Date.now());
      }
    }
    return () => {
      clearTimers();
      stopAudio();
    };
  }, [activeSubject, userEmail]);

  // Keep in-memory cache synced with current workspace messages
  useEffect(() => {
    if (userEmail && activeSubject && !isHistoryLoading) {
      historyCacheRef.current[cacheKeyFor(userEmail, activeSubject)] = messages;
    }
  }, [messages, userEmail, activeSubject, isHistoryLoading]);

  useEffect(() => {
    if (!storageKey) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({
        proactiveCache,
        messageCountSinceCheckIn,
        lastQuizTime
      }));
    } catch {}
  }, [storageKey, proactiveCache, messageCountSinceCheckIn, lastQuizTime]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [messages, loading, pendingCheckInCard]);

  useEffect(() => {
    if (!activeSubject || !userEmail || snoozeCheckIns || messages.length === 0) return;

    if (idleFallbackRef.current) clearTimeout(idleFallbackRef.current);
    idleFallbackRef.current = setTimeout(async () => {
      if (
        loadingRef.current ||
        isQuizOpenRef.current ||
        isDashboardOpenRef.current ||
        snoozeRef.current ||
        document.activeElement === inputRef.current
      ) {
        return;
      }

      if (proactiveCache) {
        setPendingCheckInCard(proactiveCache);
        return;
      }

      try {
        const targetSub = activeSubjectRef.current;
        const data = await fetchProactiveQuestion(userEmail, targetSub, language, messages.slice(-4));
        if (data.status === 'success' && activeSubjectRef.current === targetSub && !snoozeRef.current) {
          setPendingCheckInCard(data);
        }
      } catch {}
    }, 180000);

    return () => {
      if (idleFallbackRef.current) clearTimeout(idleFallbackRef.current);
    };
  }, [activeSubject, userEmail, messages.length, snoozeCheckIns, proactiveCache, language]);

  const renderInlineFormatting = (text) => {
    if (!text) return null;
    const normalized = sanitizeMathSymbols(text);
    const parts = normalized.split(/(\*\*[^*]+?\*\*|`[^`]+?`|\*[^*]+?\*)/g);
    return parts.map((part, idx) => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return <strong key={idx} style={{ fontWeight: '700', color: 'inherit' }}>{part.slice(2, -2)}</strong>;
      }
      if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
        return (
          <code
            key={idx}
            style={{
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
              fontSize: '0.86em',
              padding: '0.12rem 0.4rem',
              borderRadius: '5px',
              background: 'rgba(128, 128, 128, 0.16)',
              border: '1px solid var(--border)',
              color: 'var(--text-main)'
            }}
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
        return <em key={idx} style={{ fontStyle: 'italic', opacity: 0.92 }}>{part.slice(1, -1)}</em>;
      }
      return <span key={idx}>{part}</span>;
    });
  };

  const formatMessage = (text) => {
    if (!text) return null;
    let cleanText = text;
    if (cleanText.startsWith('{"result":"')) {
      cleanText = cleanText.replace(/^{"result":"/, '').replace(/"}$/, '').replace(/\\n/g, '\n').replace(/\\"/g, '"');
    }

    const lines = cleanText.split('\n');
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', lineHeight: '1.6' }}>
        {lines.map((rawLine, idx) => {
          const trimmed = rawLine.trim();
          if (!trimmed) return <div key={idx} style={{ height: '0.2rem' }} />;
          if (trimmed === '---' || trimmed === '***') {
            return <hr key={idx} style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '0.5rem 0' }} />;
          }

          const sourceMatch = trimmed.match(/^\*\(Sources?:\s*(.+?)\)\*$/i);
          if (sourceMatch) {
            return (
              <div key={idx} style={{ marginTop: '0.45rem', display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center' }}>
                <span style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  fontSize: '0.76rem',
                  fontWeight: '600',
                  padding: '0.25rem 0.65rem',
                  borderRadius: '999px',
                  background: `${chatColor}15`,
                  border: `1px solid ${chatColor}44`,
                  color: chatColor
                }}>
                  <BookMarked size={12} /> Sources: {sourceMatch[1]}
                </span>
              </div>
            );
          }

          if (trimmed.startsWith('### ')) {
            return (
              <h4 key={idx} style={{ fontSize: '1rem', fontWeight: '700', color: 'var(--text-main)', marginTop: '0.5rem', marginBottom: '0.1rem' }}>
                {renderInlineFormatting(trimmed.slice(4))}
              </h4>
            );
          }

          if (trimmed.startsWith('## ')) {
            const titleText = trimmed.slice(3);
            const isPriority = /priority|remediation|weak/i.test(titleText);
            const isCheat = /cheat|mastered|rapid/i.test(titleText);
            const isRecall = /active-recall|recall|check/i.test(titleText);
            const accent = isPriority ? '#ef4444' : isCheat ? '#10b981' : isRecall ? '#f59e0b' : chatColor;

            return (
              <div key={idx} style={{
                marginTop: '0.75rem',
                paddingBottom: '0.3rem',
                borderBottom: `1px solid ${accent}44`,
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem'
              }}>
                <span style={{ width: '4px', height: '16px', borderRadius: '2px', backgroundColor: accent, display: 'inline-block', flexShrink: 0 }} />
                <h3 style={{ fontSize: '1.08rem', fontWeight: '700', color: 'var(--text-main)', margin: 0 }}>
                  {renderInlineFormatting(titleText)}
                </h3>
              </div>
            );
          }

          if (trimmed.startsWith('# ')) {
            return (
              <h2 key={idx} style={{ fontSize: '1.22rem', fontWeight: '800', color: chatColor, margin: '0.2rem 0 0.35rem' }}>
                {renderInlineFormatting(trimmed.slice(2))}
              </h2>
            );
          }

          const answerMatch = trimmed.match(/^[-*•]?\s*\*?\(?\*?\*?Answer:\*?\*?\s*(.+?)\)?\*?$/i);
          if (answerMatch) {
            return (
              <AnswerSpoiler
                key={idx}
                answerText={answerMatch[1]}
                chatColor={chatColor}
                renderInline={renderInlineFormatting}
              />
            );
          }

          const leadingSpaces = rawLine.search(/\S/);
          const isNested = leadingSpaces >= 2;

          if (/^[-*•]\s+/.test(trimmed)) {
            const itemText = trimmed.replace(/^[-*•]\s+/, '');
            return (
              <div key={idx} style={{ display: 'flex', alignItems: 'flex-start', gap: '0.55rem', paddingLeft: isNested ? '1.35rem' : '0.35rem' }}>
                <span style={{ color: chatColor, fontWeight: '700', lineHeight: '1.5' }}>{isNested ? '◦' : '•'}</span>
                <div style={{ flex: 1 }}>{renderInlineFormatting(itemText)}</div>
              </div>
            );
          }

          const numMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
          if (numMatch) {
            return (
              <div key={idx} style={{ display: 'flex', alignItems: 'flex-start', gap: '0.55rem', paddingLeft: isNested ? '1.35rem' : '0.35rem' }}>
                <span style={{ color: chatColor, fontWeight: '700', minWidth: '1.25rem' }}>{numMatch[1]}</span>
                <div style={{ flex: 1 }}>{renderInlineFormatting(numMatch[2])}</div>
              </div>
            );
          }

          return <div key={idx}>{renderInlineFormatting(rawLine)}</div>;
        })}
      </div>
    );
  };

  const handleSend = async (overrideText = null) => {
    const rawText = overrideText !== null ? overrideText : input;
    const attachedImg = overrideText !== null ? null : pastedImage;
    if ((!rawText.trim() && !attachedImg) || !activeSubject) return;

    const userQ = rawText.trim() || 'Please analyze this screenshot and explain it clearly.';

    clearTimers();
    stopAudio();
    setPendingCheckInCard(null);
    if (overrideText === null) {
      setInput('');
      setPastedImage(null);
    }

    const targetSubject = activeSubject;
    setMessages((prev) => [
      ...prev,
      {
        role: 'user',
        content: userQ,
        imagePreview: attachedImg?.dataUrl || null,
        imageBase64: attachedImg?.base64 || null,
        imageMime: attachedImg?.mimeType || 'image/png'
      },
      { role: 'assistant', content: '' }
    ]);
    setLoading(true);

    try {
      await streamVedaChat(
        userEmail,
        targetSubject,
        userQ,
        (chunk) => {
          setMessages((prev) => {
            const last = { ...prev[prev.length - 1] };
            last.content += chunk;
            return [...prev.slice(0, -1), last];
          });
        },
        language,
        attachedImg ? { base64: attachedImg.base64, mimeType: attachedImg.mimeType } : null
      );

      const nextCount = messageCountSinceCheckIn + 1;
      setMessageCountSinceCheckIn(nextCount);
      const secondsSinceLastQuiz = (Date.now() - lastQuizTime) / 1000;

      if (!snoozeRef.current && nextCount >= 2 && secondsSinceLastQuiz >= 90) {
        const recentContext = [...messages, { role: 'user', content: userQ }].slice(-4);
        const questionPromise = proactiveCache
          ? Promise.resolve(proactiveCache)
          : fetchProactiveQuestion(userEmail, targetSubject, language, recentContext);

        questionPromise
          .then((data) => {
            if (
              data &&
              data.status === 'success' &&
              activeSubjectRef.current === targetSubject &&
              !snoozeRef.current &&
              !isQuizOpenRef.current
            ) {
              clearTimers();
              readingBufferRef.current = setTimeout(() => {
                if (activeSubjectRef.current === targetSubject && !isQuizOpenRef.current) {
                  setPendingCheckInCard(data);
                  setProactiveCache(null);
                  setMessageCountSinceCheckIn(0);
                  setLastQuizTime(Date.now());
                }
                readingBufferRef.current = null;
              }, 4000);
            }
          })
          .catch(() => {});
      } else if (nextCount === 1 && !proactiveCache && !snoozeRef.current) {
        const recentContext = [...messages, { role: 'user', content: userQ }].slice(-4);
        fetchProactiveQuestion(userEmail, targetSubject, language, recentContext)
          .then((data) => {
            if (data.status === 'success' && activeSubjectRef.current === targetSubject) {
              setProactiveCache(data);
            }
          })
          .catch(() => {});
      }
    } catch {
      setMessages((prev) => {
        const last = { ...prev[prev.length - 1] };
        last.content = '*(System Note: I cannot connect to the server right now.)*';
        return [...prev.slice(0, -1), last];
      });
    } finally {
      setLoading(false);
    }
  };

  const handleNudgeAction = (action) => {
    setNudgeDismissed(true);
    if (action.type === 'prompt' && action.prompt) {
      handleSend(action.prompt);
    } else if (action.type === 'quiz') {
      handlePracticeAdaptive();
    } else if (action.type === 'study_guide') {
      handleTool('summary');
    }
  };

  const handleAcceptCheckInCard = () => {
    if (!pendingCheckInCard) return;
    const card = pendingCheckInCard;
    setPendingCheckInCard(null);
    setQuizData(card);
    setSelectedOption(null);
    setIsQuizOpen(true);
    setLastQuizTime(Date.now());
  };

  const handleSaveEdit = async (index) => {
    const newText = editValue.trim();
    if (!newText) return;

    setEditingIndex(null);
    setLoading(true);

    const retainedHistory = messages.slice(0, index);

    try {
      await replaceChatHistory(userEmail, activeSubject, retainedHistory);
      historyCacheRef.current[cacheKeyFor(userEmail, activeSubject)] = retainedHistory;
      setMessages(retainedHistory);
      await handleSend(newText);
    } catch {
      alert('Failed to edit message. Please check your connection.');
      setLoading(false);
    }
  };

  const fetchNewQuizQuestion = async () => {
    setQuizLoading(true);
    setSelectedOption(null);
    try {
      const data = await generateQuizQuestion(userEmail, activeSubject, language);
      setQuizData(data);
    } catch {
      setQuizData(null);
    } finally {
      setQuizLoading(false);
    }
  };

  const openQuiz = () => {
    clearTimers();
    stopAudio();
    setPendingCheckInCard(null);
    setIsDashboardOpen(false);
    setIsQuizOpen(true);
    if (proactiveCache) {
      setQuizData(proactiveCache);
      setProactiveCache(null);
      setMessageCountSinceCheckIn(0);
      setLastQuizTime(Date.now());
    } else if (!quizData) {
      fetchNewQuizQuestion();
    }
  };

  const closeQuiz = () => {
    setIsQuizOpen(false);
    setQuizData(null);
    setSelectedOption(null);
  };

  const handleDeferQuiz = () => {
    if (quizData && !selectedOption) {
      setProactiveCache(quizData);
      setMessageCountSinceCheckIn(0);
      setLastQuizTime(Date.now());
    }
    closeQuiz();
  };

  const openDashboard = async () => {
    clearTimers();
    stopAudio();
    setIsDashboardOpen(true);
    setDashboardLoading(true);
    try {
      const data = await fetchConceptMastery(userEmail, activeSubject);
      setDashboardData(data);
    } catch {
      setDashboardData(null);
    } finally {
      setDashboardLoading(false);
    }
  };

  const handlePracticeAdaptive = async () => {
    setIsDashboardOpen(false);
    setPendingCheckInCard(null);
    setProactiveCache(null);
    setIsQuizOpen(true);
    setQuizLoading(true);
    setSelectedOption(null);
    try {
      const data = await fetchProactiveQuestion(userEmail, activeSubject, language, messages.slice(-4));
      if (data.status === 'success') {
        setQuizData(data);
      } else {
        await fetchNewQuizQuestion();
      }
    } catch {
      await fetchNewQuizQuestion();
    } finally {
      setQuizLoading(false);
    }
  };

  const handleTool = async (toolType) => {
    if (toolType === 'quiz') {
      openQuiz();
      return;
    }

    clearTimers();
    stopAudio();
    setPendingCheckInCard(null);
    setLoading(true);
    setMessages((prev) => [
      ...prev,
      { role: 'user', content: 'Please generate my personalized adaptive study guide.' },
      { role: 'assistant', content: '', isStudyGuide: true }
    ]);

    try {
      await generateToolStream(userEmail, activeSubject, toolType, (fullText) => {
        setMessages((prev) => {
          const last = { ...prev[prev.length - 1], isStudyGuide: true };
          last.content = fullText;
          return [...prev.slice(0, -1), last];
        });
      }, language);
    } catch {
      setMessages((prev) => {
        const last = { ...prev[prev.length - 1] };
        last.content = '*(System Note: Connection error.)*';
        return [...prev.slice(0, -1), last];
      });
    } finally {
      setLoading(false);
    }
  };

  const getStatusBadgeStyle = (status) => {
    if (status === 'Strong') {
      return { bg: 'rgba(16, 185, 129, 0.15)', border: '#10b981', color: '#10b981', icon: <CheckCircle2 size={14} /> };
    }
    if (status === 'Moderate') {
      return { bg: 'rgba(245, 158, 11, 0.15)', border: '#f59e0b', color: '#f59e0b', icon: <BarChart3 size={14} /> };
    }
    if (status === 'Weak') {
      return { bg: 'rgba(239, 68, 68, 0.15)', border: '#ef4444', color: '#ef4444', icon: <AlertTriangle size={14} /> };
    }
    return { bg: 'rgba(148, 163, 184, 0.12)', border: 'var(--border)', color: 'var(--text-muted)', icon: <CircleDashed size={14} /> };
  };

  if (!activeSubject) {
    return (
      <div style={{ '--primary': chatColor, flex: 1, display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: 'var(--bg-dark)' }}>
        {isMobile && (
          <div style={{ flexShrink: 0, padding: '1rem', borderBottom: '1px solid var(--border)', background: 'var(--bg-panel)' }}>
            <button onClick={onOpenSidebar} style={{ width: 'auto', background: 'transparent', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
              <Menu size={24} /> <span style={{ fontWeight: '600' }}>Menu</span>
            </button>
          </div>
        )}
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', padding: '1.5rem', textAlign: 'center' }}>
          Select or create a workspace in the sidebar to begin.
        </div>
      </div>
    );
  }

  const activeShareUrl = shareState.share_token
    ? `${window.location.origin}/?share=${encodeURIComponent(shareState.share_token)}`
    : '';

  return (
    <div style={{ position: 'relative', '--primary': chatColor, flex: 1, display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: 'var(--bg-dark)' }}>

      {/* SHARE & REVOKE WORKSPACE MODAL */}
      {isShareModalOpen && (
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.82)', zIndex: 55, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
          <div style={{ background: 'var(--bg-panel)', width: '100%', maxWidth: '500px', borderRadius: '12px', border: '1px solid var(--border)', padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.7)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Share2 size={18} color={chatColor} /> Share &ldquo;{activeSubject}&rdquo;
              </h3>
              <button onClick={() => setIsShareModalOpen(false)} style={{ width: 'auto', background: 'transparent', color: 'var(--text-muted)', padding: '0.3rem', border: '1px solid var(--border)', borderRadius: '6px' }}>
                <X size={16} />
              </button>
            </div>

            <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-muted)', lineHeight: '1.5' }}>
              Anyone with this link can study from your indexed notes in read-only mode or clone a copy into their own Veda account. Your private chat history and mastery scores are never shared.
            </p>

            {shareBusy ? (
              <div style={{ padding: '1.25rem 0', textAlign: 'center', color: 'var(--text-muted)' }}>
                <Loader2 size={20} color={chatColor} />
              </div>
            ) : shareState.is_shared && activeShareUrl ? (
              <>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <input
                    type="text"
                    readOnly
                    value={activeShareUrl}
                    style={{ flex: 1, fontSize: '0.82rem', padding: '0.6rem 0.75rem', background: 'var(--bg-dark)', color: 'var(--text-main)', border: '1px solid var(--border)', borderRadius: '7px' }}
                  />
                  <button
                    onClick={handleCopyShareUrl}
                    className="btn-primary"
                    style={{ width: 'auto', backgroundColor: shareCopied ? '#10b981' : chatColor, borderColor: shareCopied ? '#10b981' : chatColor, padding: '0.6rem 0.9rem', fontSize: '0.82rem' }}
                  >
                    {shareCopied ? <><Check size={14} /> Copied</> : <><Copy size={14} /> Copy</>}
                  </button>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '0.5rem', borderTop: '1px solid var(--border)' }}>
                  <span style={{ fontSize: '0.78rem', color: '#10b981', fontWeight: '600' }}>● Public read-only link active</span>
                  <button
                    onClick={handleRevokeShare}
                    style={{ width: 'auto', background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.35)', color: '#ef4444', padding: '0.45rem 0.85rem', borderRadius: '7px', fontSize: '0.8rem', fontWeight: '600' }}
                  >
                    <Link2Off size={14} /> Revoke Link
                  </button>
                </div>
              </>
            ) : (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '0.5rem', borderTop: '1px solid var(--border)' }}>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Sharing is currently off.</span>
                <button
                  onClick={handleEnableShare}
                  className="btn-primary"
                  style={{ width: 'auto', backgroundColor: chatColor, borderColor: chatColor, padding: '0.55rem 1.1rem', fontSize: '0.84rem' }}
                >
                  <Share2 size={14} /> Create Share Link
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* LEARNER DASHBOARD MODAL */}
      {isDashboardOpen && (
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.85)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
          <div style={{ background: 'var(--bg-panel)', width: '100%', maxWidth: '720px', maxHeight: '85vh', borderRadius: '12px', border: '1px solid var(--border)', padding: '1.75rem', display: 'flex', flexDirection: 'column', gap: '1.25rem', boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.7)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
              <div>
                <h3 style={{ color: 'var(--text-main)', fontSize: '1.25rem', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <BarChart3 color={chatColor} size={22} /> Learner Mastery & Spaced Repetition
                </h3>
                <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                  Workspace: {activeSubject}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                {dashboardData?.summary && (
                  <button
                    onClick={handleExportMasteryReport}
                    style={{ width: 'auto', background: 'transparent', color: 'var(--text-main)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.82rem', padding: '0.4rem 0.7rem', borderRadius: '8px', border: '1px solid var(--border)' }}
                  >
                    <Printer size={14} /> Export PDF
                  </button>
                )}
                <button onClick={() => setIsDashboardOpen(false)} style={{ width: 'auto', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.9rem', padding: '0.4rem 0.6rem', borderRadius: '8px', border: '1px solid var(--border)' }}>
                  Close <X size={16} />
                </button>
              </div>
            </div>

            {dashboardLoading ? (
              <div style={{ padding: '3rem 0', textAlign: 'center', color: 'var(--text-muted)' }}>
                <Loader2 size={24} color={chatColor} />
                <p style={{ marginTop: '0.75rem' }}>Loading concept mastery & review schedule...</p>
              </div>
            ) : dashboardData && dashboardData.summary ? (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(5, 1fr)', gap: '0.65rem' }}>
                  <div style={{ background: 'var(--bg-dark)', padding: '0.85rem', borderRadius: '8px', border: '1px solid var(--border)' }}>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Accuracy</div>
                    <div style={{ fontSize: '1.35rem', fontWeight: '700', color: chatColor, marginTop: '0.2rem' }}>
                      {dashboardData.summary.overall_accuracy}%
                    </div>
                  </div>
                  <div style={{ background: 'var(--bg-dark)', padding: '0.85rem', borderRadius: '8px', border: `1px solid ${(dashboardData.summary.due_for_review || 0) > 0 ? '#a855f7' : 'var(--border)'}` }}>
                    <div style={{ fontSize: '0.72rem', color: '#a855f7', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                      <Clock size={12} /> Due Today
                    </div>
                    <div style={{ fontSize: '1.35rem', fontWeight: '700', color: '#a855f7', marginTop: '0.2rem' }}>
                      {dashboardData.summary.due_for_review || 0}
                    </div>
                  </div>
                  <div style={{ background: 'var(--bg-dark)', padding: '0.85rem', borderRadius: '8px', border: '1px solid rgba(16, 185, 129, 0.35)' }}>
                    <div style={{ fontSize: '0.72rem', color: '#10b981' }}>Strong</div>
                    <div style={{ fontSize: '1.35rem', fontWeight: '700', color: '#10b981', marginTop: '0.2rem' }}>
                      {dashboardData.summary.strong}
                    </div>
                  </div>
                  <div style={{ background: 'var(--bg-dark)', padding: '0.85rem', borderRadius: '8px', border: '1px solid rgba(245, 158, 11, 0.35)' }}>
                    <div style={{ fontSize: '0.72rem', color: '#f59e0b' }}>Moderate</div>
                    <div style={{ fontSize: '1.35rem', fontWeight: '700', color: '#f59e0b', marginTop: '0.2rem' }}>
                      {dashboardData.summary.moderate}
                    </div>
                  </div>
                  <div style={{ background: 'var(--bg-dark)', padding: '0.85rem', borderRadius: '8px', border: '1px solid rgba(239, 68, 68, 0.35)', gridColumn: isMobile ? 'span 2' : 'auto' }}>
                    <div style={{ fontSize: '0.72rem', color: '#ef4444' }}>Weak</div>
                    <div style={{ fontSize: '1.35rem', fontWeight: '700', color: '#ef4444', marginTop: '0.2rem' }}>
                      {dashboardData.summary.weak}
                    </div>
                  </div>
                </div>

                <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.6rem', paddingRight: '0.25rem' }}>
                  {dashboardData.concepts.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)', background: 'var(--bg-dark)', borderRadius: '8px', border: '1px solid var(--border)' }}>
                      Upload study notes to extract concepts and start tracking mastery.
                    </div>
                  ) : (
                    dashboardData.concepts.map((c) => {
                      const badge = getStatusBadgeStyle(c.status);
                      const attempts = c.total_attempts || 0;
                      const correct = c.correct_count || 0;
                      const pct = attempts > 0 ? Math.round((correct / attempts) * 100) : 0;
                      const isDue = Boolean(c.is_due);
                      const streak = c.repetition_count || 0;
                      const reviewLabel = formatNextReviewLabel(c);

                      return (
                        <div key={c.id} style={{ background: 'var(--bg-dark)', padding: '0.85rem 1rem', borderRadius: '8px', border: `1px solid ${isDue ? 'rgba(168, 85, 247, 0.5)' : 'var(--border)'}`, display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                              <span style={{ color: 'var(--text-main)', fontWeight: '600', fontSize: '0.95rem', textTransform: 'capitalize' }}>
                                {c.concept_name.replace(/_/g, ' ')}
                              </span>
                              {isDue && (
                                <span style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '0.25rem',
                                  padding: '0.15rem 0.5rem',
                                  borderRadius: '999px',
                                  fontSize: '0.7rem',
                                  fontWeight: '700',
                                  background: 'rgba(168, 85, 247, 0.16)',
                                  border: '1px solid #a855f7',
                                  color: '#c084fc'
                                }}>
                                  <Clock size={11} /> Due for Review
                                </span>
                              )}
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                              {streak > 0 && (
                                <span
                                  title={`${streak} consecutive correct recall${streak > 1 ? 's' : ''}`}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '0.2rem',
                                    fontSize: '0.72rem',
                                    fontWeight: '600',
                                    color: '#f59e0b',
                                    background: 'rgba(245, 158, 11, 0.12)',
                                    padding: '0.18rem 0.45rem',
                                    borderRadius: '6px'
                                  }}
                                >
                                  <Flame size={12} /> {streak}x
                                </span>
                              )}
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', padding: '0.2rem 0.6rem', borderRadius: '999px', fontSize: '0.75rem', fontWeight: '600', background: badge.bg, border: `1px solid ${badge.border}`, color: badge.color }}>
                                {badge.icon} {c.status || 'Untested'}
                              </span>
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                            <div style={{ flex: 1, height: '6px', background: 'rgba(128,128,128,0.18)', borderRadius: '999px', overflow: 'hidden' }}>
                              <div style={{ width: `${pct}%`, height: '100%', background: badge.color, transition: 'width 0.3s ease' }} />
                            </div>
                            <span style={{ fontSize: '0.74rem', color: isDue ? '#c084fc' : 'var(--text-muted)', fontWeight: isDue ? '600' : '400', minWidth: '130px', textAlign: 'right' }}>
                              {attempts > 0 ? `${correct}/${attempts} (${pct}%) • ${reviewLabel}` : reviewLabel}
                            </span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {dashboardData.concepts.length > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '0.25rem', gap: '0.75rem', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                      SM-2 prioritizes weak concepts first, then concepts due for review.
                    </span>
                    <button onClick={handlePracticeAdaptive} className="btn-primary" style={{ width: 'auto', backgroundColor: chatColor, borderColor: chatColor, color: '#fff', padding: '0.7rem 1.25rem', borderRadius: '8px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: '600' }}>
                      <Sparkles size={16} /> {(dashboardData.summary.due_for_review || 0) > 0 ? `Review Due Concepts (${dashboardData.summary.due_for_review})` : 'Practice Priority Concepts'}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div style={{ color: '#ef4444', textAlign: 'center', padding: '2rem 0' }}>
                Unable to load mastery data right now.
              </div>
            )}
          </div>
        </div>
      )}

      {/* PROACTIVE & ON-DEMAND QUIZ MODAL */}
      {isQuizOpen && (
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.85)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
          <div style={{ background: 'var(--bg-panel)', width: '100%', maxWidth: '600px', borderRadius: '12px', border: '1px solid var(--border)', padding: '2rem', display: 'flex', flexDirection: 'column', gap: '1.5rem', boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.7)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                <h3 style={{ color: 'var(--text-main)', fontSize: '1.25rem', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <Sparkles color={chatColor} size={20} /> Adaptive Check from Veda
                </h3>
                <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                  {quizData?.is_due_review
                    ? `Spaced-repetition refresher in ${activeSubject}`
                    : `Tailored to your concept mastery in ${activeSubject}`}
                </span>
              </div>
              <button onClick={handleDeferQuiz} style={{ width: 'auto', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.9rem', padding: '0.5rem', borderRadius: '8px', border: '1px solid transparent' }} onMouseOver={(e) => e.currentTarget.style.border = '1px solid var(--border)'} onMouseOut={(e) => e.currentTarget.style.border = '1px solid transparent'}>
                {selectedOption ? 'Close' : 'Later'} <X size={16} />
              </button>
            </div>

            {quizLoading ? (
              <div style={{ padding: '3rem 0', textAlign: 'center', color: 'var(--text-muted)' }}>
                <span className="cursor-blink" style={{ display: 'inline-block', width: '12px', height: '12px', backgroundColor: chatColor, borderRadius: '50%' }}></span>
                <p style={{ marginTop: '1rem' }}>Generating an adaptive question...</p>
              </div>
            ) : quizData ? (
              <>
                <p style={{ color: 'var(--text-main)', fontSize: '1.1rem', lineHeight: '1.5' }}>
                  {sanitizeMathSymbols(quizData.question)}
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  {quizData.options.map((opt, idx) => {
                    const isCorrectAnswer = opt === quizData.correct_answer;
                    const showCorrect = selectedOption && isCorrectAnswer;
                    const showWrong = selectedOption && (selectedOption === opt) && !isCorrectAnswer;

                    let bgColor = chatColor;
                    let borderColor = chatColor;
                    let fontColor = '#ffffff';

                    if (selectedOption) {
                      if (showCorrect) {
                        bgColor = 'rgba(16, 185, 129, 0.2)';
                        borderColor = '#10b981';
                        fontColor = '#10b981';
                      } else if (showWrong) {
                        bgColor = 'rgba(239, 68, 68, 0.2)';
                        borderColor = '#ef4444';
                        fontColor = '#ef4444';
                      } else {
                        bgColor = 'rgba(128, 128, 128, 0.08)';
                        borderColor = 'var(--border)';
                        fontColor = 'var(--text-muted)';
                      }
                    }

                    return (
                      <button
                        key={idx}
                        onClick={() => {
                          setSelectedOption(opt);
                          const isCorrect = (opt === quizData.correct_answer);
                          if (quizData.concept_id) {
                            updateConceptMastery(quizData.concept_id, isCorrect, userEmail, activeSubject, quizData.question)
                              .then(() => refreshNudge(activeSubject));
                          }
                          logReviewSession(userEmail, activeSubject, 1, isCorrect ? 1 : 0)
                            .then(() => window.dispatchEvent(new Event('veda-review-logged')))
                            .catch(() => {});
                        }}
                        disabled={!!selectedOption}
                        style={{
                          padding: '1rem',
                          background: bgColor,
                          border: `1px solid ${borderColor}`,
                          borderRadius: '8px',
                          color: fontColor,
                          textAlign: 'left',
                          transition: 'all 0.2s',
                          cursor: selectedOption ? 'default' : 'pointer',
                          fontWeight: '500'
                        }}
                      >
                        {sanitizeMathSymbols(opt)}
                      </button>
                    );
                  })}
                </div>

                {selectedOption && (
                  <div style={{ marginTop: '1rem', padding: '1rem', borderRadius: '8px', background: selectedOption === quizData.correct_answer ? 'rgba(16, 185, 129, 0.1)' : 'rgba(239, 68, 68, 0.1)', border: `1px solid ${selectedOption === quizData.correct_answer ? '#10b981' : '#ef4444'}` }}>
                    <p style={{ color: selectedOption === quizData.correct_answer ? '#10b981' : '#ef4444', fontWeight: '600' }}>
                      {selectedOption === quizData.correct_answer ? '✨ Correct! Mastery score, streak & next review interval updated.' : `❌ Incorrect. The correct answer is: ${sanitizeMathSymbols(quizData.correct_answer)}`}
                    </p>
                  </div>
                )}

                {selectedOption && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.5rem' }}>
                    {selectedOption !== quizData.correct_answer && (
                      <button
                        onClick={() => {
                          const qText = quizData.question;
                          closeQuiz();
                          handleSend(`I missed this question: "${qText}". Can you explain the underlying concept step-by-step from my notes?`);
                        }}
                        style={{ width: 'auto', background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-main)', padding: '0.75rem 1rem', borderRadius: '8px', cursor: 'pointer' }}
                      >
                        Explain This Concept
                      </button>
                    )}
                    <button onClick={fetchNewQuizQuestion} className="btn-primary" style={{ width: 'auto', backgroundColor: chatColor, borderColor: chatColor, color: '#fff', padding: '0.75rem 1.5rem', borderRadius: '8px', cursor: 'pointer' }}>
                      Next Question
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div style={{ color: '#ef4444', textAlign: 'center', padding: '2rem 0' }}>Failed to generate a question based on current notes.</div>
            )}
          </div>
        </div>
      )}

      {/* TOP WORKSPACE HEADER */}
      <div style={{ flexShrink: 0, padding: isMobile ? '1rem' : '1rem 2rem', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'var(--bg-panel)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          {isMobile && (
            <button onClick={onOpenSidebar} style={{ width: 'auto', background: 'transparent', color: 'var(--text-main)', padding: '0.25rem', cursor: 'pointer' }}>
              <Menu size={24} />
            </button>
          )}
          <h2 style={{ fontSize: '1.1rem', fontWeight: '600', color: 'var(--text-main)' }}>{activeSubject}</h2>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <button
            onClick={openShareModal}
            title="Share or revoke read-only study link"
            style={{
              width: 'auto',
              background: shareState.is_shared ? 'rgba(16, 185, 129, 0.14)' : 'transparent',
              border: `1px solid ${shareState.is_shared ? '#10b981' : 'var(--border)'}`,
              color: shareState.is_shared ? '#10b981' : 'var(--text-main)',
              padding: '0.5rem',
              borderRadius: '8px',
              display: 'flex',
              alignItems: 'center',
              gap: '0.25rem',
              cursor: 'pointer'
            }}
          >
            <Share2 size={15} /> {!isMobile && 'Share'}
          </button>
          <button
            onClick={handleClearChat}
            disabled={loading || clearingChat || messages.length === 0}
            title="Clear chat history (keeps uploaded notes & mastery)"
            style={{
              width: 'auto',
              background: 'transparent',
              border: '1px solid var(--border)',
              color: messages.length > 0 ? 'var(--danger)' : 'var(--text-muted)',
              opacity: messages.length === 0 ? 0.45 : 1,
              padding: '0.5rem',
              borderRadius: '8px',
              display: 'flex',
              alignItems: 'center',
              gap: '0.25rem',
              cursor: messages.length > 0 && !loading ? 'pointer' : 'default'
            }}
          >
            {clearingChat ? <Loader2 size={15} /> : <Trash2 size={15} />}
          </button>
          <button
            onClick={() => setSnoozeCheckIns((prev) => !prev)}
            title={snoozeCheckIns ? 'Proactive check-ins paused (click to resume)' : 'Pause proactive check-ins for this session'}
            style={{
              width: 'auto',
              background: snoozeCheckIns ? 'rgba(245, 158, 11, 0.14)' : 'transparent',
              border: `1px solid ${snoozeCheckIns ? '#f59e0b' : 'var(--border)'}`,
              color: snoozeCheckIns ? '#f59e0b' : 'var(--text-muted)',
              padding: '0.5rem',
              borderRadius: '8px',
              display: 'flex',
              alignItems: 'center',
              gap: '0.25rem',
              cursor: 'pointer'
            }}
          >
            <BellOff size={15} />
          </button>
          <button onClick={() => handleTool('quiz')} style={{ width: 'auto', background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-main)', padding: '0.5rem', borderRadius: '8px', display: 'flex', alignItems: 'center', gap: '0.25rem', cursor: 'pointer' }}>
            <FileQuestion size={16} /> {!isMobile && 'Quiz Me'}
          </button>
          <button onClick={() => handleTool('summary')} style={{ width: 'auto', background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-main)', padding: '0.5rem', borderRadius: '8px', display: 'flex', alignItems: 'center', gap: '0.25rem', cursor: 'pointer' }}>
            <ScrollText size={16} /> {!isMobile && 'Study Guide'}
          </button>
          <button onClick={openDashboard} style={{ width: 'auto', background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-main)', padding: '0.5rem', borderRadius: '8px', display: 'flex', alignItems: 'center', gap: '0.25rem', cursor: 'pointer' }}>
            <BarChart3 size={16} /> {!isMobile && 'Dashboard'}
          </button>
        </div>
      </div>

      {/* PROACTIVE WORKSPACE STUDY NUDGE BANNER */}
      {workspaceNudge && !nudgeDismissed && (
        <div style={{
          flexShrink: 0,
          margin: isMobile ? '0.75rem 1rem 0' : '1rem 2rem 0',
          padding: '0.9rem 1.15rem',
          borderRadius: '10px',
          background: 'var(--bg-panel)',
          border: `1px solid ${chatColor}`,
          display: 'flex',
          flexDirection: isMobile ? 'column' : 'row',
          justifyContent: 'space-between',
          alignItems: isMobile ? 'flex-start' : 'center',
          gap: '0.75rem',
          boxShadow: '0 4px 16px rgba(0,0,0,0.12)'
        }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.65rem', flex: 1 }}>
            <Compass size={19} color={chatColor} style={{ flexShrink: 0, marginTop: '0.15rem' }} />
            <div>
              <div style={{ fontWeight: '600', fontSize: '0.9rem', color: 'var(--text-main)' }}>
                {workspaceNudge.title}
              </div>
              <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: '0.15rem', lineHeight: '1.4' }}>
                {workspaceNudge.message}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            {(workspaceNudge.actions || []).map((act) => (
              <button
                key={act.id}
                onClick={() => handleNudgeAction(act)}
                disabled={loading}
                style={{
                  width: 'auto',
                  padding: '0.45rem 0.8rem',
                  borderRadius: '7px',
                  fontSize: '0.8rem',
                  fontWeight: '600',
                  cursor: 'pointer',
                  background: act.id === workspaceNudge.actions[0]?.id ? chatColor : 'transparent',
                  color: act.id === workspaceNudge.actions[0]?.id ? '#ffffff' : 'var(--text-main)',
                  border: `1px solid ${act.id === workspaceNudge.actions[0]?.id ? chatColor : 'var(--border)'}`
                }}
              >
                {act.label}
              </button>
            ))}
            <button
              onClick={() => setNudgeDismissed(true)}
              title="Dismiss suggestion"
              style={{ width: 'auto', background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '0.25rem' }}
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {/* CHAT STREAM */}
      <div style={{ flex: 1, overflowY: 'auto', minHeight: 0, padding: isMobile ? '1rem' : '2rem', display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
        {isHistoryLoading && messages.length === 0 ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--text-muted)', gap: '0.6rem' }}>
            <Loader2 size={18} color={chatColor} />
            <span>Loading chat history...</span>
          </div>
        ) : messages.length === 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--text-muted)', gap: '1.25rem', marginTop: '1vh' }}>
            <div style={{
              width: '100%',
              maxWidth: '340px',
              backgroundColor: '#060714',
              borderRadius: '16px',
              overflow: 'hidden',
              border: '1px solid rgba(139, 92, 246, 0.45)',
              boxShadow: '0 14px 34px rgba(139, 92, 246, 0.28)'
            }}>
              <img
                src="/veda-banner.png"
                alt="Veda — Learn, Adapt, Grow"
                style={{ width: '100%', height: 'auto', objectFit: 'contain', display: 'block' }}
              />
            </div>
            <div style={{ textAlign: 'center' }}>
              <h2 style={{ color: 'var(--text-main)', fontSize: '1.75rem', fontWeight: '700', marginBottom: '0.35rem' }}>Project Veda</h2>
              <p style={{ color: chatColor, fontWeight: '600', letterSpacing: '1px', textTransform: 'uppercase', fontSize: '0.78rem' }}>
                Proactive Adaptive AI Tutor
              </p>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '0.6rem', maxWidth: '580px', marginTop: '0.35rem' }}>
              <button
                onClick={() => handleSend(`Summarize the key concepts from my ${activeSubject} notes.`)}
                style={{ width: 'auto', background: 'var(--bg-panel)', border: '1px solid var(--border)', color: 'var(--text-main)', padding: '0.55rem 0.95rem', borderRadius: '999px', fontSize: '0.82rem', cursor: 'pointer' }}
              >
                Summarize my notes
              </button>
              <button
                onClick={() => handleTool('summary')}
                style={{ width: 'auto', background: 'var(--bg-panel)', border: '1px solid var(--border)', color: 'var(--text-main)', padding: '0.55rem 0.95rem', borderRadius: '999px', fontSize: '0.82rem', cursor: 'pointer' }}
              >
                Generate Adaptive Study Guide
              </button>
              <button
                onClick={() => handleTool('quiz')}
                style={{ width: 'auto', background: 'var(--bg-panel)', border: '1px solid var(--border)', color: 'var(--text-main)', padding: '0.55rem 0.95rem', borderRadius: '999px', fontSize: '0.82rem', cursor: 'pointer' }}
              >
                Take a Quick Concept Check
              </button>
            </div>
          </div>
        )}

        {messages.map((m, i) => {
          const isStudyGuide = Boolean(
            m.role === 'assistant' &&
            (
              m.isStudyGuide ||
              (m.content && (
                /^#\s+/m.test(m.content.trim()) ||
                m.content.includes('## Quick Active-Recall Check')
              ))
            )
          );

          return (
            <div key={i} style={{ display: 'flex', justifyContent: m.role === 'user' ? 'flex-end' : 'flex-start' }}>
              {m.role === 'user' ? (
                editingIndex === i ? (
                  <div style={{ width: '100%', maxWidth: '80%', background: 'var(--bg-panel)', padding: '1rem', borderRadius: '12px', border: '1px solid var(--border)' }}>
                    <textarea
                      value={editValue}
                      onChange={(e) => setEditValue(e.target.value)}
                      style={{ width: '100%', background: 'var(--bg-dark)', border: '1px solid var(--border)', color: 'var(--text-main)', padding: '0.75rem', borderRadius: '8px', minHeight: '80px', resize: 'vertical', marginBottom: '0.5rem', outline: 'none' }}
                    />
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                      <button onClick={() => setEditingIndex(null)} style={{ width: 'auto', background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-main)', padding: '0.4rem 0.8rem', cursor: 'pointer' }}>Cancel</button>
                      <button onClick={() => handleSaveEdit(i)} className="btn-primary" style={{ width: 'auto', padding: '0.4rem 0.8rem', backgroundColor: chatColor, borderColor: chatColor, color: '#ffffff', cursor: 'pointer' }}>Save & Submit</button>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '0.35rem', maxWidth: '80%' }}>
                    <div className="chat-bubble chat-user" style={{ backgroundColor: chatColor, color: '#ffffff' }}>
                      {m.imagePreview && (
                        <img
                          src={m.imagePreview}
                          alt="Pasted screenshot"
                          style={{
                            maxWidth: '280px',
                            maxHeight: '200px',
                            borderRadius: '8px',
                            marginBottom: '0.5rem',
                            display: 'block',
                            border: '1px solid rgba(255,255,255,0.25)'
                          }}
                        />
                      )}
                      {formatMessage(m.content)}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                      {m.imageBase64 && (
                        <SaveScreenshotToNotesButton
                          userEmail={userEmail}
                          subject={activeSubject}
                          imageBase64={m.imageBase64}
                          imageMime={m.imageMime || 'image/png'}
                          chatColor={chatColor}
                          onSaved={() => {
                            if (typeof onKnowledgeUpdated === 'function') {
                              onKnowledgeUpdated();
                            }
                          }}
                        />
                      )}
                      <button
                        onClick={() => { setEditingIndex(i); setEditValue(m.content); }}
                        style={{ width: 'auto', background: 'transparent', color: 'var(--text-muted)', fontSize: '0.75rem', padding: '0', display: 'flex', alignItems: 'center', gap: '0.25rem', cursor: 'pointer' }}
                      >
                        <Pencil size={12} /> Edit
                      </button>
                    </div>
                  </div>
                )
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '0.45rem', maxWidth: isStudyGuide ? '92%' : '82%' }}>
                  <div
                    className="chat-bubble chat-veda"
                    style={{
                      maxWidth: '100%',
                      borderLeft: isStudyGuide ? `4px solid ${chatColor}` : undefined,
                      padding: isStudyGuide ? '1.25rem 1.5rem' : undefined
                    }}
                  >
                    <TypewriterMessage
                      content={m.content}
                      isLast={i === messages.length - 1}
                      loading={loading}
                      formatMessage={formatMessage}
                    />
                  </div>
                  {m.content && !(i === messages.length - 1 && loading) && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
                      <button
                        onClick={() => handleToggleSpeech(i, m.content)}
                        disabled={ttsLoadingIndex === i}
                        title={playingIndex === i ? 'Stop reading' : 'Read aloud'}
                        style={{
                          width: 'auto',
                          background: 'transparent',
                          color: playingIndex === i ? chatColor : 'var(--text-muted)',
                          fontSize: '0.75rem',
                          padding: '0.15rem 0.25rem',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.3rem',
                          cursor: 'pointer'
                        }}
                      >
                        {ttsLoadingIndex === i ? (
                          <><Loader2 size={13} /> Loading audio...</>
                        ) : playingIndex === i ? (
                          <><Square size={12} /> Stop</>
                        ) : (
                          <><Volume2 size={14} /> Listen</>
                        )}
                      </button>

                      {isStudyGuide && (
                        <>
                          <button
                            onClick={() => handleCopyGuide(i, m.content)}
                            style={{
                              width: 'auto',
                              background: 'transparent',
                              border: '1px solid var(--border)',
                              color: copiedIndex === i ? '#10b981' : 'var(--text-muted)',
                              fontSize: '0.75rem',
                              padding: '0.25rem 0.6rem',
                              borderRadius: '6px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.3rem',
                              cursor: 'pointer'
                            }}
                          >
                            {copiedIndex === i ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy Guide</>}
                          </button>

                          <button
                            onClick={() => handleExportGuidePdf(m.content)}
                            style={{
                              width: 'auto',
                              background: 'transparent',
                              border: '1px solid var(--border)',
                              color: 'var(--text-main)',
                              fontSize: '0.75rem',
                              padding: '0.25rem 0.6rem',
                              borderRadius: '6px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.3rem',
                              cursor: 'pointer'
                            }}
                          >
                            <Printer size={12} /> Export PDF
                          </button>

                          <button
                            onClick={handlePracticeAdaptive}
                            style={{
                              width: 'auto',
                              background: 'transparent',
                              border: `1px solid ${chatColor}`,
                              color: chatColor,
                              fontSize: '0.75rem',
                              fontWeight: '600',
                              padding: '0.25rem 0.65rem',
                              borderRadius: '6px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.3rem',
                              cursor: 'pointer'
                            }}
                          >
                            <Sparkles size={12} /> Practice Priority Concepts
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
        <div ref={messagesEndRef} />
      </div>

      {/* NON-BLOCKING EVENT-DRIVEN CONCEPT CHECK CARD */}
      {pendingCheckInCard && !isQuizOpen && (
        <div style={{
          flexShrink: 0,
          margin: isMobile ? '0 1rem 0.5rem' : '0 auto 0.65rem',
          width: isMobile ? 'auto' : '100%',
          maxWidth: '800px',
          padding: '0.75rem 1rem',
          borderRadius: '10px',
          background: 'var(--bg-panel)',
          border: `1px solid ${chatColor}`,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '0.75rem',
          boxShadow: '0 8px 24px rgba(0,0,0,0.2)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '0.85rem', color: 'var(--text-main)' }}>
            <Sparkles size={17} color={chatColor} style={{ flexShrink: 0 }} />
            <span>
              <strong>{pendingCheckInCard.is_due_review ? 'Spaced-Repetition Check ready' : 'Quick Concept Check ready'}</strong> based on your study progress.
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexShrink: 0 }}>
            <button
              onClick={handleAcceptCheckInCard}
              style={{ width: 'auto', background: chatColor, color: '#fff', border: 'none', padding: '0.4rem 0.8rem', borderRadius: '6px', fontSize: '0.8rem', fontWeight: '600', cursor: 'pointer' }}
            >
              Take Check-In
            </button>
            <button
              onClick={() => {
                setProactiveCache(pendingCheckInCard);
                setPendingCheckInCard(null);
              }}
              style={{ width: 'auto', background: 'transparent', color: 'var(--text-muted)', border: '1px solid var(--border)', padding: '0.4rem 0.65rem', borderRadius: '6px', fontSize: '0.8rem', cursor: 'pointer' }}
            >
              Later
            </button>
          </div>
        </div>
      )}

      {/* INPUT BAR WITH CTRL+V SCREENSHOT PASTE, ATTACH & SAVE TO NOTES */}
      <div style={{ flexShrink: 0, padding: isMobile ? '1rem' : '1.25rem 2rem', borderTop: '1px solid var(--border)', background: 'var(--bg-panel)' }}>
        <div style={{ maxWidth: '800px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
          {pastedImage && (
            <div style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.75rem',
              alignSelf: 'flex-start',
              background: 'var(--bg-dark)',
              border: `1px solid ${chatColor}`,
              borderRadius: '10px',
              padding: '0.5rem 0.7rem',
              flexWrap: 'wrap'
            }}>
              <img
                src={pastedImage.dataUrl}
                alt="Preview"
                style={{ width: '52px', height: '52px', objectFit: 'cover', borderRadius: '6px' }}
              />
              <div style={{ fontSize: '0.78rem', color: 'var(--text-main)' }}>
                <div style={{ fontWeight: '600' }}>Screenshot attached</div>
                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Ask a question or index straight to Notes</div>
                <SaveScreenshotToNotesButton
                  userEmail={userEmail}
                  subject={activeSubject}
                  imageBase64={pastedImage.base64}
                  imageMime={pastedImage.mimeType}
                  chatColor={chatColor}
                  onSaved={() => {
                    if (typeof onKnowledgeUpdated === 'function') {
                      onKnowledgeUpdated();
                    }
                  }}
                />
              </div>
              <button
                type="button"
                onClick={() => setPastedImage(null)}
                title="Remove image"
                style={{ width: 'auto', background: 'transparent', color: 'var(--text-muted)', padding: '0.25rem', borderRadius: '6px', alignSelf: 'flex-start' }}
              >
                <X size={15} />
              </button>
            </div>
          )}

          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <input
              ref={imageInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleImageFileSelect}
              style={{ display: 'none' }}
            />
            <button
              type="button"
              onClick={() => imageInputRef.current?.click()}
              disabled={loading}
              title="Attach screenshot or image (or press Ctrl+V in the box)"
              style={{
                width: 'auto',
                padding: '0.85rem',
                background: 'var(--bg-dark)',
                border: '1px solid var(--border)',
                color: pastedImage ? chatColor : 'var(--text-muted)',
                borderRadius: '8px',
                cursor: 'pointer'
              }}
            >
              <ImagePlus size={19} />
            </button>
            <input
              ref={inputRef}
              style={{ flex: 1, padding: '1rem 1.25rem', fontSize: '1rem', background: 'var(--bg-dark)', color: 'var(--text-main)', border: '1px solid var(--border)', borderRadius: '8px', outline: 'none' }}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                clearTimers();
              }}
              onPaste={handlePaste}
              onKeyDown={(e) => e.key === 'Enter' && handleSend()}
              placeholder="Ask Veda or paste a screenshot (Ctrl+V)..."
              disabled={loading}
            />
            <button
              onClick={() => handleSend()}
              disabled={loading || (!input.trim() && !pastedImage)}
              className="btn-primary"
              style={{ width: 'auto', padding: isMobile ? '0 1rem' : '0 1.25rem', height: '48px', backgroundColor: chatColor, borderColor: chatColor, color: '#ffffff', cursor: 'pointer' }}
            >
              <Send size={20} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
