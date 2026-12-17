const API_BASE = "https://veda-ulx4.onrender.com/api";
const ROOT_BASE = API_BASE.replace(/\/api$/, "");
const ALLOWED_UPLOAD_EXTENSIONS = ['.pdf', '.pptx', '.docx', '.txt', '.md', '.png', '.jpg', '.jpeg', '.webp'];

export function getAuthToken() {
  return localStorage.getItem('veda_token') || '';
}

export function setAuthToken(token) {
  if (token) {
    localStorage.setItem('veda_token', token);
  }
}

export function clearAuthToken() {
  localStorage.removeItem('veda_token');
}

function authHeaders(extra = {}) {
  const token = getAuthToken();
  return token ? { ...extra, Authorization: `Bearer ${token}` } : { ...extra };
}

function checkAuthStatus(res) {
  if (res.status === 401) {
    clearAuthToken();
    window.dispatchEvent(new Event('veda-auth-expired'));
  }
}

export async function wakeBackendIfAsleep(maxAttempts = 8, delayMs = 4000) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(`${ROOT_BASE}/health`, {
        signal: controller.signal,
        cache: "no-store",
      });
      clearTimeout(timer);
      if (res.ok) return true;
    } catch {
      // Backend still waking up on Render
    }
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  return false;
}

export async function loginUser(email, password) {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
  });
  if (!res.ok) throw new Error("Login failed");
  const data = await res.json();
  if (data.access_token) {
    setAuthToken(data.access_token);
  }
  return data;
}

export async function requestOtp(email, password) {
  const res = await fetch(`${API_BASE}/auth/send-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.detail || "Failed to send OTP");
  }
  return res.json();
}

export async function verifyOtp(email, otp, password) {
  const res = await fetch(`${API_BASE}/auth/verify-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: email.trim().toLowerCase(), otp: otp.trim(), password }),
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.detail || "Failed to verify OTP");
  }
  return res.json();
}

export async function requestPasswordResetOtp(email) {
  const res = await fetch(`${API_BASE}/auth/forgot-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: email.trim().toLowerCase() }),
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.detail || "Failed to send reset code");
  }
  return res.json();
}

export async function resetPasswordWithOtp(email, otp, newPassword) {
  const res = await fetch(`${API_BASE}/auth/reset-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: email.trim().toLowerCase(),
      otp: otp.trim(),
      new_password: newPassword
    }),
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.detail || "Failed to reset password");
  }
  return res.json();
}

export async function getInventory(userEmail, onWakingChange = null) {
  const fetchOnce = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(`${API_BASE}/inventory/${encodeURIComponent(userEmail)}`, {
        signal: controller.signal,
        headers: authHeaders({
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'Pragma': 'no-cache',
          'Expires': '0'
        })
      });
      clearTimeout(timer);
      checkAuthStatus(res);
      if (res.status === 401) {
        const err = new Error("Session expired");
        err.isAuthError = true;
        throw err;
      }
      if (!res.ok) throw new Error("Failed to load inventory");
      return res.json();
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  };

  try {
    return await fetchOnce();
  } catch (firstErr) {
    if (firstErr.isAuthError) throw firstErr;
    if (onWakingChange) onWakingChange(true);
    try {
      const awake = await wakeBackendIfAsleep();
      if (!awake) throw firstErr;
      return await fetchOnce();
    } finally {
      if (onWakingChange) onWakingChange(false);
    }
  }
}

export async function uploadFile(userEmail, subject, file) {
  const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
  if (!ALLOWED_UPLOAD_EXTENSIONS.includes(ext)) {
    throw new Error(`Unsupported file format (${ext}). Allowed: PDF, PPTX, DOCX, TXT, MD, PNG, JPG, WEBP.`);
  }

  const formData = new FormData();
  formData.append("user_email", userEmail);
  formData.append("subject", subject);
  formData.append("file", file);

  const res = await fetch(`${API_BASE}/upload`, {
    method: "POST",
    headers: authHeaders(),
    body: formData,
  });
  checkAuthStatus(res);

  if (!res.ok) {
    let errorMessage = "Failed to upload file";
    try {
      const errorData = await res.json();
      errorMessage = errorData.detail || errorData.message || errorMessage;
    } catch {}
    throw new Error(errorMessage);
  }

  return res.json();
}

export async function saveScreenshotToKnowledgeBase(
  userEmail,
  subject,
  imageBase64,
  imageMime = "image/png",
  noteTitle = ""
) {
  const formData = new FormData();
  formData.append("user_email", userEmail);
  formData.append("subject", subject);
  formData.append("note_title", noteTitle.trim());
  formData.append("image_base64", imageBase64);
  formData.append("image_mime", imageMime || "image/png");

  const res = await fetch(`${API_BASE}/knowledge/save-screenshot`, {
    method: "POST",
    headers: authHeaders(),
    body: formData,
  });
  checkAuthStatus(res);

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || "Failed to save screenshot to Knowledge Base.");
  }

  return data;
}

export async function fetchUploadStatus(userEmail, subject) {
  const params = new URLSearchParams({ user_email: userEmail, subject });
  const res = await fetch(`${API_BASE}/upload/status?${params.toString()}`, {
    headers: authHeaders(),
  });
  checkAuthStatus(res);
  if (!res.ok) return { jobs: [] };
  return res.json();
}

export async function getChatHistory(userEmail, subject) {
  const res = await fetch(
    `${API_BASE}/chat/history?user_email=${encodeURIComponent(userEmail)}&subject=${encodeURIComponent(subject)}`,
    { headers: authHeaders() }
  );
  checkAuthStatus(res);
  if (!res.ok) return [];
  return res.json();
}

export async function getProactiveNudge(userEmail, subject, language = "English") {
  const params = new URLSearchParams({ user_email: userEmail, subject, language });
  const res = await fetch(`${API_BASE}/chat/nudge?${params.toString()}`, {
    headers: authHeaders(),
  });
  checkAuthStatus(res);
  if (!res.ok) throw new Error("Failed to fetch proactive nudge");
  return res.json();
}

export async function streamVedaChat(
  userEmail,
  subject,
  question,
  onChunk,
  language = "English",
  imagePayload = null
) {
  const body = {
    user_email: userEmail,
    subject,
    question: question || "",
    language,
  };
  if (imagePayload && imagePayload.base64) {
    body.image_base64 = imagePayload.base64;
    body.image_mime = imagePayload.mimeType || "image/png";
  }

  const response = await fetch(`${API_BASE}/chat/stream`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
  });
  checkAuthStatus(response);
  if (!response.ok) throw new Error("Chat request failed");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    onChunk(decoder.decode(value, { stream: true }));
  }
}

export async function generateToolStream(userEmail, subject, toolType, onChunk, language = "English") {
  const response = await fetch(`${API_BASE}/tools/generate`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ user_email: userEmail, subject, tool_type: toolType, language }),
  });
  checkAuthStatus(response);
  if (!response.ok) throw new Error("Tool generation failed");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let fullText = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    fullText += decoder.decode(value, { stream: true });
    onChunk(fullText);
  }
  return fullText;
}

export async function deleteFile(userEmail, subject, filename) {
  const res = await fetch(
    `${API_BASE}/file?filename=${encodeURIComponent(filename)}&subject=${encodeURIComponent(subject)}&user_email=${encodeURIComponent(userEmail)}`,
    { method: "DELETE", headers: authHeaders() }
  );
  checkAuthStatus(res);
  if (!res.ok) throw new Error("Failed to delete file");
  return res.json();
}

export async function deleteWorkspace(userEmail, subject) {
  const res = await fetch(
    `${API_BASE}/workspace?subject=${encodeURIComponent(subject)}&user_email=${encodeURIComponent(userEmail)}`,
    { method: "DELETE", headers: authHeaders() }
  );
  checkAuthStatus(res);
  if (!res.ok) throw new Error("Failed to delete workspace");
  return res.json();
}

export async function replaceChatHistory(userEmail, subject, messages) {
  const res = await fetch(`${API_BASE}/chat/history`, {
    method: "PUT",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ user_email: userEmail, subject, messages }),
  });
  checkAuthStatus(res);
  if (!res.ok) throw new Error("Failed to update history");
  return res.json();
}

export async function getUserPreferences(email) {
  if (!email) return null;
  try {
    const res = await fetch(`${API_BASE}/user/preferences/${encodeURIComponent(email)}`, {
      headers: authHeaders(),
    });
    checkAuthStatus(res);
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function updateUserPreferences(email, preferences) {
  if (!email) return;
  const res = await fetch(`${API_BASE}/user/preferences`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ email, ...preferences }),
  });
  checkAuthStatus(res);
  if (!res.ok) throw new Error("Failed to save preferences");
  return res.json();
}

export const generateQuizQuestion = async (userEmail, activeSubject, language = "English") => {
  const response = await fetch(`${API_BASE}/quiz/generate`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ user_id: userEmail, workspace_id: activeSubject, language })
  });
  checkAuthStatus(response);
  if (!response.ok) throw new Error("Failed to generate quiz");
  return response.json();
};

export const fetchProactiveQuestion = async (userEmail, activeSubject, language = "English", recentMessages = []) => {
  const response = await fetch(`${API_BASE}/quiz/proactive`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      user_email: userEmail,
      workspace_id: activeSubject,
      language,
      recent_messages: recentMessages
    })
  });
  checkAuthStatus(response);
  if (!response.ok) throw new Error("Failed to fetch background question");
  return response.json();
};

export const fetchConceptMastery = async (userEmail, workspaceId) => {
  const params = new URLSearchParams({ user_email: userEmail, workspace_id: workspaceId });
  const response = await fetch(`${API_BASE}/quiz/mastery?${params.toString()}`, {
    headers: authHeaders(),
  });
  checkAuthStatus(response);
  if (!response.ok) throw new Error("Failed to load concept mastery");
  return response.json();
};

export const updateConceptMastery = async (conceptId, isCorrect, userEmail = null, workspaceId = null, questionText = null) => {
  try {
    const response = await fetch(`${API_BASE}/quiz/update-mastery`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        concept_id: conceptId,
        is_correct: isCorrect,
        user_email: userEmail,
        workspace_id: workspaceId,
        question_text: questionText
      })
    });
    checkAuthStatus(response);
    return response.json();
  } catch (error) {
    console.error("Failed to update Veda's memory:", error);
  }
};

export const fetchTtsAudio = async (text, language = "English") => {
  const response = await fetch(`${API_BASE}/tts`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ text, language })
  });
  checkAuthStatus(response);
  if (!response.ok) throw new Error("Failed to generate audio");
  const blob = await response.blob();
  return URL.createObjectURL(blob);
};

export async function getShareStatus(userEmail, subject) {
  const params = new URLSearchParams({ user_email: userEmail, subject });
  const res = await fetch(`${API_BASE}/share/status?${params.toString()}`, {
    headers: authHeaders(),
  });
  checkAuthStatus(res);
  if (!res.ok) return { is_shared: false, share_token: null };
  return res.json();
}

export async function createShareLink(userEmail, subject) {
  const res = await fetch(`${API_BASE}/share/create`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ user_email: userEmail, subject }),
  });
  checkAuthStatus(res);
  if (!res.ok) throw new Error("Failed to create share link");
  return res.json();
}

export async function revokeShareLink(userEmail, subject) {
  const res = await fetch(`${API_BASE}/share/revoke`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ user_email: userEmail, subject }),
  });
  checkAuthStatus(res);
  if (!res.ok) throw new Error("Failed to revoke share link");
  return res.json();
}

export async function fetchSharedWorkspace(shareToken) {
  const res = await fetch(`${API_BASE}/share/${encodeURIComponent(shareToken)}`);
  if (!res.ok) throw new Error("Shared workspace not found or link was revoked");
  return res.json();
}

export async function streamSharedChat(shareToken, question, history, onChunk, language = "English") {
  const response = await fetch(`${API_BASE}/share/chat/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ share_token: shareToken, question, history, language }),
  });
  if (!response.ok) throw new Error("Failed to query shared workspace");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    onChunk(decoder.decode(value, { stream: true }));
  }
}

export async function cloneSharedWorkspace(shareToken, targetEmail) {
  const res = await fetch(`${API_BASE}/share/clone`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ share_token: shareToken, target_email: targetEmail }),
  });
  checkAuthStatus(res);
  if (!res.ok) {
    let msg = "Failed to save shared workspace";
    try {
      const errData = await res.json();
      msg = errData.detail || msg;
    } catch {}
    throw new Error(msg);
  }
  return res.json();
}

// --- PHASE 3: PROACTIVE DAILY REVIEW & STREAK ---
export async function getDueSummary(userEmail) {
  if (!userEmail) return { total_due: 0, due_workspaces: [], streak_days: 0, reviewed_today: 0 };
  const params = new URLSearchParams({ user_email: userEmail });
  const res = await fetch(`${API_BASE}/proactive/due-summary?${params.toString()}`, {
    headers: authHeaders(),
  });
  checkAuthStatus(res);
  if (!res.ok) return { total_due: 0, due_workspaces: [], streak_days: 0, reviewed_today: 0 };
  return res.json();
}

export async function logReviewSession(userEmail, workspaceId, cardsReviewed = 1, correctCount = 0) {
  const res = await fetch(`${API_BASE}/proactive/log-session`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      user_email: userEmail,
      workspace_id: workspaceId,
      cards_reviewed: cardsReviewed,
      correct_count: correctCount,
    }),
  });
  checkAuthStatus(res);
  if (!res.ok) throw new Error("Failed to log review session");
  return res.json();
}

// --- PHASE 3, STEP 2: STUDY GOALS & EXAM COUNTDOWN ---
export async function getStudyGoals(userEmail) {
  if (!userEmail) return { goals: [] };
  const params = new URLSearchParams({ user_email: userEmail });
  const res = await fetch(`${API_BASE}/proactive/goals?${params.toString()}`, {
    headers: authHeaders(),
  });
  checkAuthStatus(res);
  if (!res.ok) return { goals: [] };
  return res.json();
}

export async function createStudyGoal(userEmail, workspaceId, title, examDate, dailyTargetCards = 15) {
  const res = await fetch(`${API_BASE}/proactive/goals`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      user_email: userEmail,
      workspace_id: workspaceId,
      title,
      exam_date: examDate,
      daily_target_cards: dailyTargetCards,
    }),
  });
  checkAuthStatus(res);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to create study goal");
  }
  return res.json();
}

export async function deleteStudyGoal(goalId, userEmail) {
  const params = new URLSearchParams({ user_email: userEmail });
  const res = await fetch(`${API_BASE}/proactive/goals/${encodeURIComponent(goalId)}?${params.toString()}`, {
    method: "DELETE",
    headers: authHeaders(),
  });
  checkAuthStatus(res);
  if (!res.ok) throw new Error("Failed to delete study goal");
  return res.json();
}
