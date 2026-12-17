import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  uploadFile,
  deleteFile,
  deleteWorkspace,
  fetchUploadStatus,
  getDueSummary,
  getStudyGoals,
  createStudyGoal,
  deleteStudyGoal
} from '../api';
import {
  BookOpen,
  Plus,
  LogOut,
  UploadCloud,
  Trash2,
  FileText,
  Image as ImageIcon,
  Presentation,
  X,
  Settings,
  FolderOpen,
  Loader2,
  AlertCircle,
  Flame,
  Clock,
  ChevronDown,
  ChevronUp,
  Target,
  Calendar
} from 'lucide-react';

const ALLOWED_EXTENSIONS = ['.pdf', '.pptx', '.docx', '.txt', '.md', '.png', '.jpg', '.jpeg', '.webp'];

export default function Sidebar({
  userEmail,
  displayName,
  inventory,
  activeSubject,
  setActiveSubject,
  refreshInventory,
  onLogout,
  isMobile,
  onClose,
  onOpenSettings,
  workspaceColor,
  isWakingBackend = false
}) {
  const [newSubject, setNewSubject] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const [hiddenFiles, setHiddenFiles] = useState([]);
  const [isDragging, setIsDragging] = useState(false);
  const [hoveredSubject, setHoveredSubject] = useState(null);
  const [ingestionJobs, setIngestionJobs] = useState([]);
  const [dueSummary, setDueSummary] = useState({ total_due: 0, due_workspaces: [], streak_days: 0, reviewed_today: 0 });
  const [showDueList, setShowDueList] = useState(false);

  // Study Goals state
  const [studyGoals, setStudyGoals] = useState([]);
  const [showGoals, setShowGoals] = useState(false);
  const [showGoalForm, setShowGoalForm] = useState(false);
  const [goalTitle, setGoalTitle] = useState('');
  const [goalDate, setGoalDate] = useState('');
  const [goalWorkspace, setGoalWorkspace] = useState('');
  const [savingGoal, setSavingGoal] = useState(false);

  const fileInputRef = useRef(null);
  const hadActiveJobsRef = useRef(false);

  const subjects = Array.from(
    new Set([
      ...Object.keys(inventory || {}),
      ...(activeSubject ? [activeSubject] : [])
    ])
  );
  const indexedFiles = activeSubject && inventory && inventory[activeSubject]
    ? inventory[activeSubject].filter((file) => !hiddenFiles.includes(file))
    : [];

  const jobMap = {};
  for (const job of ingestionJobs) {
    if (!hiddenFiles.includes(job.filename)) {
      jobMap[job.filename] = job;
    }
  }

  const combinedFileNames = Array.from(
    new Set([
      ...indexedFiles,
      ...ingestionJobs
        .filter((j) => j.status !== 'completed' && !hiddenFiles.includes(j.filename))
        .map((j) => j.filename)
    ])
  );

  const hasActiveJobs = ingestionJobs.some(
    (j) => j.status === 'queued' || j.status === 'processing'
  );

  const refreshDueSummary = useCallback(async () => {
    if (!userEmail) return;
    try {
      const data = await getDueSummary(userEmail);
      setDueSummary(data);
    } catch {
      // Non-blocking
    }
  }, [userEmail]);

  const refreshGoals = useCallback(async () => {
    if (!userEmail) return;
    try {
      const data = await getStudyGoals(userEmail);
      setStudyGoals(data.goals || []);
    } catch {
      // Non-blocking
    }
  }, [userEmail]);

  useEffect(() => {
    refreshDueSummary();
    refreshGoals();
  }, [refreshDueSummary, refreshGoals, inventory]);

  // Auto-refresh Due Today, Streak & Exam Goal pacing after any quiz answer
  useEffect(() => {
    const onReviewLogged = () => {
      refreshDueSummary();
      refreshGoals();
    };
    window.addEventListener('veda-review-logged', onReviewLogged);
    return () => window.removeEventListener('veda-review-logged', onReviewLogged);
  }, [refreshDueSummary, refreshGoals]);

  useEffect(() => {
    if (!goalWorkspace && activeSubject) {
      setGoalWorkspace(activeSubject);
    }
  }, [activeSubject, goalWorkspace]);

  const fetchJobStatuses = useCallback(async () => {
    if (!userEmail || !activeSubject) {
      setIngestionJobs([]);
      return;
    }
    try {
      const data = await fetchUploadStatus(userEmail, activeSubject);
      const jobs = data.jobs || [];
      setIngestionJobs(jobs);

      const stillActive = jobs.some((j) => j.status === 'queued' || j.status === 'processing');
      if (hadActiveJobsRef.current && !stillActive) {
        await refreshInventory();
        await refreshDueSummary();
        await refreshGoals();
        setUploadStatus('✨ Study materials indexed & ready!');
        setTimeout(() => setUploadStatus(''), 3500);
      }
      hadActiveJobsRef.current = stillActive;
    } catch (err) {
      console.error('Upload status poll error:', err);
    }
  }, [userEmail, activeSubject, refreshInventory, refreshDueSummary, refreshGoals]);

  useEffect(() => {
    hadActiveJobsRef.current = false;
    fetchJobStatuses();
  }, [fetchJobStatuses]);

  useEffect(() => {
    if (!hasActiveJobs) return;
    const interval = setInterval(fetchJobStatuses, 2500);
    return () => clearInterval(interval);
  }, [hasActiveJobs, fetchJobStatuses]);

  const handleCreateGoal = async (e) => {
    e.preventDefault();
    const targetWs = goalWorkspace || activeSubject || subjects[0] || '';
    if (!goalTitle.trim() || !goalDate || !targetWs) return;
    setSavingGoal(true);
    try {
      const data = await createStudyGoal(userEmail, targetWs, goalTitle.trim(), goalDate, 15);
      setStudyGoals(data.goals || []);
      setGoalTitle('');
      setGoalDate('');
      setShowGoalForm(false);
      setShowGoals(true);
    } catch (err) {
      alert(err.message || 'Failed to add study goal.');
    } finally {
      setSavingGoal(false);
    }
  };

  const handleDeleteGoal = async (goalId, e) => {
    e.stopPropagation();
    try {
      const data = await deleteStudyGoal(goalId, userEmail);
      setStudyGoals(data.goals || []);
    } catch {
      alert('Failed to remove study goal.');
    }
  };

  const handleCreateWorkspace = () => {
    if (newSubject.trim()) {
      setActiveSubject(newSubject.trim());
      setNewSubject('');
    }
  };

  const getFileIcon = (filename) => {
    const lower = filename.toLowerCase();
    if (lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.webp')) {
      return <ImageIcon size={14} color={workspaceColor} style={{ flexShrink: 0 }} />;
    }
    if (lower.endsWith('.pptx')) {
      return <Presentation size={14} color={workspaceColor} style={{ flexShrink: 0 }} />;
    }
    return <FileText size={14} color={workspaceColor} style={{ flexShrink: 0 }} />;
  };

  const processFiles = async (filesArray) => {
    if (filesArray.length === 0 || !activeSubject) return;

    const invalidFile = filesArray.find((file) => {
      const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
      return !ALLOWED_EXTENSIONS.includes(ext);
    });

    if (invalidFile) {
      setUploadStatus(`❌ Unsupported format: ${invalidFile.name}`);
      setTimeout(() => setUploadStatus(''), 4000);
      return;
    }

    setUploading(true);
    setUploadStatus(`📤 Queuing ${filesArray.length} file(s) for background indexing...`);

    try {
      for (const file of filesArray) {
        await uploadFile(userEmail, activeSubject, file);
        setHiddenFiles((prev) => prev.filter((f) => f !== file.name));
      }
      hadActiveJobsRef.current = true;
      await fetchJobStatuses();
      setUploadStatus('⚙️ Indexing in background...');
    } catch (err) {
      setUploadStatus(`❌ ${err.message || 'Failed to queue files.'}`);
      setTimeout(() => setUploadStatus(''), 4000);
    } finally {
      setUploading(false);
    }
  };

  const handleFileUpload = async (e) => {
    const files = Array.from(e.target.files);
    await processFiles(files);
    e.target.value = null;
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files);
    await processFiles(files);
  };

  const handleDeleteFile = async (filename) => {
    if (window.confirm(`Are you sure you want to remove "${filename}" from Veda's memory?`)) {
      setHiddenFiles((prev) => [...prev, filename]);
      setIngestionJobs((prev) => prev.filter((j) => j.filename !== filename));
      try {
        await deleteFile(userEmail, activeSubject, filename);
        await new Promise((resolve) => setTimeout(resolve, 400));
        await refreshInventory();
      } catch {
        alert('Failed to delete the file.');
        setHiddenFiles((prev) => prev.filter((f) => f !== filename));
      }
    }
  };

  const handleDeleteWorkspace = async (subjectToDelete, e) => {
    e.stopPropagation();
    if (window.confirm(`Are you sure you want to delete the entire "${subjectToDelete}" workspace?`)) {
      try {
        await deleteWorkspace(userEmail, subjectToDelete);
        if (activeSubject === subjectToDelete) {
          setActiveSubject(null);
          setIngestionJobs([]);
        }
        await new Promise((resolve) => setTimeout(resolve, 300));
        await refreshInventory();
        await refreshDueSummary();
        await refreshGoals();
      } catch {
        alert('Failed to delete the workspace.');
      }
    }
  };

  return (
    <div style={{
      width: '280px',
      backgroundColor: 'var(--bg-panel)',
      borderRight: '1px solid var(--border)',
      display: 'flex',
      flexDirection: 'column',
      height: '100dvh'
    }}>
      <div style={{ padding: '1.25rem 1.25rem 1rem', borderBottom: '1px solid var(--border)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <img
              src="/veda-icon.png"
              alt="Veda"
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '9px',
                objectFit: 'cover',
                border: '1px solid rgba(139, 92, 246, 0.4)',
                flexShrink: 0
              }}
            />
            <div>
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: '700', color: 'var(--text-main)' }}>
                Project Veda
              </h3>
              <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', display: 'block' }}>
                Proactive RAG AI Tutor
              </span>
            </div>
          </div>
          {isMobile && (
            <button onClick={onClose} style={{ width: 'auto', background: 'transparent', padding: '0.25rem', color: 'var(--text-muted)', cursor: 'pointer' }}>
              <X size={20} />
            </button>
          )}
        </div>

        <div
          onClick={onOpenSettings}
          title={displayName ? `${displayName} (${userEmail}) — Click to edit profile` : `${userEmail} — Click to set display name`}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            background: 'var(--bg-dark)',
            padding: '0.5rem 0.65rem',
            borderRadius: '7px',
            margin: '0.85rem 0',
            border: '1px solid var(--border)',
            cursor: 'pointer'
          }}
        >
          <span style={{ width: '7px', height: '7px', borderRadius: '50%', backgroundColor: '#10b981', flexShrink: 0 }} />
          <div style={{ overflow: 'hidden', flex: 1 }}>
            <p style={{ fontSize: '0.8rem', fontWeight: displayName ? '600' : '400', color: displayName ? 'var(--text-main)' : 'var(--text-muted)', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {displayName || userEmail}
            </p>
            {displayName && (
              <p style={{ fontSize: '0.67rem', color: 'var(--text-muted)', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {userEmail}
              </p>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button
            onClick={onOpenSettings}
            style={{
              flex: 1,
              padding: '0.48rem',
              backgroundColor: 'var(--bg-dark)',
              border: '1px solid var(--border)',
              color: 'var(--text-main)',
              fontSize: '0.82rem',
              borderRadius: '7px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.4rem',
              cursor: 'pointer'
            }}
          >
            <Settings size={14} /> Settings
          </button>
          <button
            onClick={onLogout}
            style={{
              flex: 1,
              padding: '0.48rem',
              backgroundColor: 'rgba(239, 68, 68, 0.1)',
              color: 'var(--danger)',
              fontSize: '0.82rem',
              borderRadius: '7px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.4rem',
              border: '1px solid rgba(239, 68, 68, 0.25)',
              cursor: 'pointer'
            }}
          >
            <LogOut size={14} /> Log Out
          </button>
        </div>
      </div>

      <div style={{ padding: '1.15rem 1rem', flex: 1, overflowY: 'auto' }}>
        {/* PHASE 3 STEP 1: DAILY REVIEW & STREAK CARD */}
        {(dueSummary.total_due > 0 || dueSummary.streak_days > 0 || dueSummary.reviewed_today > 0) && (
          <div style={{
            marginBottom: '0.75rem',
            borderRadius: '9px',
            background: 'var(--bg-dark)',
            border: `1px solid ${dueSummary.total_due > 0 ? 'rgba(168, 85, 247, 0.45)' : 'var(--border)'}`,
            overflow: 'hidden'
          }}>
            <button
              type="button"
              onClick={() => dueSummary.due_workspaces.length > 0 && setShowDueList((prev) => !prev)}
              style={{
                width: '100%',
                background: 'transparent',
                border: 'none',
                padding: '0.6rem 0.75rem',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.5rem',
                cursor: dueSummary.due_workspaces.length > 0 ? 'pointer' : 'default',
                color: 'var(--text-main)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.78rem', fontWeight: '600' }}>
                <Clock size={14} color={dueSummary.total_due > 0 ? '#a855f7' : 'var(--text-muted)'} />
                <span>{dueSummary.total_due > 0 ? `${dueSummary.total_due} Due Today` : 'All caught up'}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <span style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.2rem',
                  fontSize: '0.7rem',
                  fontWeight: '700',
                  color: '#f59e0b',
                  background: 'rgba(245, 158, 11, 0.12)',
                  padding: '0.12rem 0.45rem',
                  borderRadius: '999px'
                }}>
                  <Flame size={11} /> {dueSummary.streak_days}d
                </span>
                {dueSummary.due_workspaces.length > 0 && (
                  showDueList ? <ChevronUp size={14} color="var(--text-muted)" /> : <ChevronDown size={14} color="var(--text-muted)" />
                )}
              </div>
            </button>

            {showDueList && dueSummary.due_workspaces.length > 0 && (
              <div style={{ borderTop: '1px solid var(--border)', padding: '0.4rem 0.5rem', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                {dueSummary.due_workspaces.map((ws) => (
                  <button
                    key={ws.workspace_id}
                    type="button"
                    onClick={() => setActiveSubject(ws.workspace_id)}
                    style={{
                      width: '100%',
                      background: 'transparent',
                      border: 'none',
                      padding: '0.35rem 0.45rem',
                      borderRadius: '6px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: '0.76rem',
                      color: 'var(--text-main)',
                      cursor: 'pointer',
                      textAlign: 'left'
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '165px' }}>
                      {ws.workspace_id}
                    </span>
                    <span style={{ fontSize: '0.68rem', fontWeight: '700', color: '#c084fc' }}>
                      {ws.due_count} due
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* PHASE 3 STEP 2: STUDY GOALS & EXAM COUNTDOWN */}
        <div style={{
          marginBottom: '1rem',
          borderRadius: '9px',
          background: 'var(--bg-dark)',
          border: '1px solid var(--border)',
          overflow: 'hidden'
        }}>
          <div style={{
            padding: '0.55rem 0.75rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}>
            <button
              type="button"
              onClick={() => setShowGoals((prev) => !prev)}
              style={{
                background: 'transparent',
                border: 'none',
                padding: 0,
                display: 'flex',
                alignItems: 'center',
                gap: '0.45rem',
                fontSize: '0.78rem',
                fontWeight: '600',
                color: 'var(--text-main)',
                cursor: 'pointer'
              }}
            >
              <Target size={14} color={workspaceColor} />
              <span>Exam Goals ({studyGoals.length})</span>
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
              <button
                type="button"
                onClick={() => {
                  setShowGoals(true);
                  setShowGoalForm((prev) => !prev);
                }}
                title="Add exam goal"
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: workspaceColor,
                  cursor: 'pointer',
                  padding: '0.15rem',
                  display: 'flex'
                }}
              >
                <Plus size={14} />
              </button>
              <button
                type="button"
                onClick={() => setShowGoals((prev) => !prev)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  padding: '0.15rem',
                  display: 'flex'
                }}
              >
                {showGoals ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
            </div>
          </div>

          {showGoals && (
            <div style={{ borderTop: '1px solid var(--border)', padding: '0.55rem 0.65rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
              {showGoalForm && (
                <form onSubmit={handleCreateGoal} style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', paddingBottom: '0.45rem', borderBottom: '1px solid var(--border)' }}>
                  <input
                    type="text"
                    placeholder="e.g. DBMS Midterm"
                    value={goalTitle}
                    onChange={(e) => setGoalTitle(e.target.value)}
                    required
                    style={{
                      padding: '0.4rem 0.55rem',
                      fontSize: '0.76rem',
                      background: 'var(--bg-panel)',
                      color: 'var(--text-main)',
                      border: '1px solid var(--border)',
                      borderRadius: '6px',
                      outline: 'none'
                    }}
                  />
                  {subjects.length > 0 && (
                    <select
                      value={goalWorkspace || activeSubject || subjects[0]}
                      onChange={(e) => setGoalWorkspace(e.target.value)}
                      style={{
                        padding: '0.38rem 0.5rem',
                        fontSize: '0.74rem',
                        background: 'var(--bg-panel)',
                        color: 'var(--text-main)',
                        border: '1px solid var(--border)',
                        borderRadius: '6px'
                      }}
                    >
                      {subjects.map((sub) => (
                        <option key={sub} value={sub}>{sub}</option>
                      ))}
                    </select>
                  )}
                  <input
                    type="date"
                    value={goalDate}
                    onChange={(e) => setGoalDate(e.target.value)}
                    onClick={(e) => e.currentTarget.showPicker?.()}
                    required
                    style={{
                      padding: '0.38rem 0.55rem',
                      fontSize: '0.74rem',
                      background: 'var(--bg-panel)',
                      color: 'var(--text-main)',
                      border: '1px solid var(--border)',
                      borderRadius: '6px',
                      colorScheme: 'dark',
                      cursor: 'pointer'
                    }}
                  />
                  <div style={{ display: 'flex', gap: '0.35rem' }}>
                    <button
                      type="submit"
                      disabled={savingGoal || subjects.length === 0}
                      style={{
                        flex: 1,
                        padding: '0.36rem',
                        fontSize: '0.74rem',
                        fontWeight: '600',
                        borderRadius: '6px',
                        border: 'none',
                        background: workspaceColor,
                        color: '#fff',
                        cursor: 'pointer'
                      }}
                    >
                      {savingGoal ? 'Saving...' : 'Save Goal'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowGoalForm(false)}
                      style={{
                        padding: '0.36rem 0.6rem',
                        fontSize: '0.74rem',
                        borderRadius: '6px',
                        border: '1px solid var(--border)',
                        background: 'transparent',
                        color: 'var(--text-muted)',
                        cursor: 'pointer'
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {studyGoals.length === 0 && !showGoalForm ? (
                <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', textAlign: 'center', padding: '0.25rem 0' }}>
                  No exam goals yet. Click + to add one.
                </div>
              ) : (
                studyGoals.map((g) => {
                  const isUrgent = g.days_left <= 3;
                  const daysLabel =
                    g.days_left < 0
                      ? 'Past due'
                      : g.days_left === 0
                      ? 'Today'
                      : `${g.days_left}d left`;
                  return (
                    <div
                      key={g.id}
                      onClick={() => g.workspace_id && setActiveSubject(g.workspace_id)}
                      style={{
                        padding: '0.45rem 0.55rem',
                        borderRadius: '7px',
                        background: 'var(--bg-panel)',
                        border: `1px solid ${isUrgent ? 'rgba(239, 68, 68, 0.4)' : 'var(--border)'}`,
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.2rem'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.35rem' }}>
                        <span style={{ fontSize: '0.77rem', fontWeight: '600', color: 'var(--text-main)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {g.title}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => handleDeleteGoal(g.id, e)}
                          title="Delete goal"
                          style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '0.1rem' }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem', color: isUrgent ? 'var(--danger)' : workspaceColor, fontWeight: '600' }}>
                          <Calendar size={10} /> {daysLabel}
                        </span>
                        <span>~{g.recommended_today}/day</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: '0.45rem', marginBottom: '1.25rem' }}>
          <input
            type="text"
            placeholder="New Workspace..."
            value={newSubject}
            onChange={(e) => setNewSubject(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleCreateWorkspace()}
            style={{
              flex: 1,
              padding: '0.5rem 0.65rem',
              fontSize: '0.84rem',
              background: 'var(--bg-dark)',
              color: 'var(--text-main)',
              border: '1px solid var(--border)',
              borderRadius: '7px',
              outline: 'none'
            }}
          />
          <button
            onClick={handleCreateWorkspace}
            className="btn-primary"
            title="Create Workspace"
            style={{
              width: 'auto',
              padding: '0.5rem 0.65rem',
              backgroundColor: workspaceColor,
              borderColor: workspaceColor,
              borderRadius: '7px',
              cursor: 'pointer'
            }}
          >
            <Plus size={18} />
          </button>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem', padding: '0 0.4rem' }}>
          <h4 style={{ color: 'var(--text-muted)', fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '1px', margin: 0 }}>
            Your Workspaces
          </h4>
          <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{subjects.length}</span>
        </div>

        {isWakingBackend && (
          <div style={{
            padding: '0.65rem 0.75rem',
            marginBottom: '0.6rem',
            borderRadius: '8px',
            border: '1px solid rgba(99, 102, 241, 0.35)',
            background: 'rgba(99, 102, 241, 0.1)',
            color: 'var(--text-main)',
            fontSize: '0.76rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem'
          }}>
            <Loader2 size={14} style={{ flexShrink: 0, animation: 'spin 1s linear infinite' }} />
            <span>Waking up Veda server, loading workspaces...</span>
          </div>
        )}

        {subjects.length === 0 && !isWakingBackend ? (
          <div style={{
            padding: '1rem 0.75rem',
            borderRadius: '8px',
            border: '1px dashed var(--border)',
            textAlign: 'center',
            color: 'var(--text-muted)',
            fontSize: '0.8rem'
          }}>
            Create a subject above to start uploading notes.
          </div>
        ) : subjects.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
            {subjects.map((sub) => {
              const isActive = activeSubject === sub;
              const isHovered = hoveredSubject === sub;
              const fileCount = (inventory[sub] || []).length;

              return (
                <div
                  key={sub}
                  onClick={() => setActiveSubject(sub)}
                  onMouseEnter={() => setHoveredSubject(sub)}
                  onMouseLeave={() => setHoveredSubject(null)}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '0.6rem 0.75rem',
                    backgroundColor: isActive ? workspaceColor : isHovered ? 'var(--bg-dark)' : 'transparent',
                    color: isActive ? '#ffffff' : 'var(--text-main)',
                    borderRadius: '8px',
                    cursor: 'pointer',
                    transition: 'background-color 0.15s ease'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', overflow: 'hidden', flex: 1 }}>
                    <BookOpen size={15} style={{ flexShrink: 0 }} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '0.88rem', fontWeight: isActive ? '600' : '400' }}>
                      {sub}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                    {fileCount > 0 && (
                      <span style={{
                        fontSize: '0.68rem',
                        fontWeight: '600',
                        padding: '0.1rem 0.42rem',
                        borderRadius: '999px',
                        background: isActive ? 'rgba(255,255,255,0.22)' : 'var(--bg-dark)',
                        color: isActive ? '#ffffff' : 'var(--text-muted)'
                      }}>
                        {fileCount}
                      </span>
                    )}
                    <button
                      onClick={(e) => handleDeleteWorkspace(sub, e)}
                      title={`Delete ${sub}`}
                      style={{
                        width: 'auto',
                        padding: '0.2rem',
                        background: 'transparent',
                        color: isActive ? '#ffffff' : 'var(--danger)',
                        height: 'auto',
                        opacity: isActive || isHovered ? 0.85 : 0.45,
                        cursor: 'pointer'
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>

      {activeSubject && (
        <div style={{ padding: '1.15rem', borderTop: '1px solid var(--border)', background: 'var(--bg-dark)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
            <p style={{ fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '1px', margin: 0, color: 'var(--text-muted)' }}>
              Knowledge Base
            </p>
            <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
              {indexedFiles.length} file{indexedFiles.length === 1 ? '' : 's'}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginBottom: '0.9rem', maxHeight: '150px', overflowY: 'auto' }}>
            {combinedFileNames.length === 0 && (
              <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>No study files uploaded yet.</span>
            )}
            {combinedFileNames.map((file) => {
              const job = jobMap[file];
              const isInProgress = job && (job.status === 'queued' || job.status === 'processing');
              const isFailed = job && job.status === 'failed';
              const pct = job && job.total_chunks > 0
                ? Math.min(100, Math.round((job.processed_chunks / job.total_chunks) * 100))
                : 15;

              return (
                <div
                  key={file}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.35rem',
                    background: 'var(--bg-panel)',
                    padding: '0.45rem 0.65rem',
                    borderRadius: '6px',
                    fontSize: '0.78rem',
                    border: `1px solid ${isFailed ? 'rgba(239, 68, 68, 0.45)' : 'var(--border)'}`
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', overflow: 'hidden' }}>
                      {isInProgress ? (
                        <Loader2 size={14} color={workspaceColor} style={{ flexShrink: 0, animation: 'spin 1s linear infinite' }} />
                      ) : isFailed ? (
                        <AlertCircle size={14} color="var(--danger)" style={{ flexShrink: 0 }} />
                      ) : (
                        getFileIcon(file)
                      )}
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          maxWidth: '148px',
                          color: isFailed ? 'var(--danger)' : 'var(--text-main)'
                        }}
                        title={isFailed && job.error_message ? `${file}: ${job.error_message}` : file}
                      >
                        {file}
                      </span>
                    </div>
                    <button
                      onClick={() => handleDeleteFile(file)}
                      title={`Remove ${file}`}
                      style={{ width: 'auto', padding: '0.2rem', background: 'transparent', color: 'var(--danger)', height: 'auto', cursor: 'pointer' }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>

                  {isInProgress && (
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.66rem', color: 'var(--text-muted)', marginBottom: '0.2rem' }}>
                        <span>{job.status === 'queued' ? 'Queued...' : 'Indexing chunks'}</span>
                        <span>
                          {job.total_chunks > 0 ? `${job.processed_chunks}/${job.total_chunks}` : 'Parsing'}
                        </span>
                      </div>
                      <div style={{ width: '100%', height: '4px', backgroundColor: 'var(--bg-dark)', borderRadius: '999px', overflow: 'hidden' }}>
                        <div
                          style={{
                            width: `${pct}%`,
                            height: '100%',
                            backgroundColor: workspaceColor,
                            transition: 'width 0.3s ease'
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {isFailed && (
                    <span style={{ fontSize: '0.66rem', color: 'var(--danger)' }} title={job.error_message || 'Indexing failed'}>
                      Failed: {(job.error_message || 'Could not extract text').slice(0, 42)}
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.pptx,.docx,.txt,.md,.png,.jpg,.jpeg,.webp"
            multiple
            onChange={handleFileUpload}
            disabled={uploading}
            style={{ display: 'none' }}
          />

          <div
            onClick={() => !uploading && fileInputRef.current?.click()}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            style={{
              border: `1.5px dashed ${isDragging ? workspaceColor : 'var(--border)'}`,
              backgroundColor: isDragging ? `${workspaceColor}18` : 'var(--bg-panel)',
              borderRadius: '10px',
              padding: '0.95rem 0.75rem',
              textAlign: 'center',
              transition: 'all 0.2s ease',
              cursor: uploading ? 'wait' : 'pointer',
              opacity: uploading ? 0.75 : 1
            }}
          >
            <UploadCloud size={22} color={workspaceColor} style={{ marginBottom: '0.35rem' }} />
            <p style={{ fontSize: '0.8rem', color: 'var(--text-main)', margin: '0 0 0.2rem 0', fontWeight: '600' }}>
              {isDragging ? 'Drop study files here!' : 'Upload Notes or Slides'}
            </p>
            <p style={{ fontSize: '0.67rem', color: 'var(--text-muted)', margin: '0 0 0.6rem 0' }}>
              PDF, PPTX, DOCX, TXT, MD, PNG, JPG
            </p>
            <span style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              padding: '0.32rem 0.75rem',
              borderRadius: '6px',
              fontSize: '0.75rem',
              fontWeight: '600',
              background: `${workspaceColor}20`,
              color: workspaceColor,
              border: `1px solid ${workspaceColor}55`
            }}>
              <FolderOpen size={13} /> {uploading ? 'Queuing...' : 'Browse Files'}
            </span>
          </div>

          {uploadStatus && (
            <p style={{
              fontSize: '0.78rem',
              color: uploadStatus.includes('❌') ? 'var(--danger)' : 'var(--success)',
              marginTop: '0.65rem',
              marginBottom: 0,
              textAlign: 'center',
              fontWeight: '500'
            }}>
              {uploadStatus}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
