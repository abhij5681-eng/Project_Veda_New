import asyncio
import base64
import io
import os
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from typing import Optional
from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI, HTTPException, UploadFile, File, Form, Request, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse, JSONResponse
from pydantic import BaseModel
import edge_tts

from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.util import get_remote_address
from slowapi.errors import RateLimitExceeded

from security import create_access_token, require_auth_user
from ingestion_worker import run_background_ingestion
from llm_router import llm_router
from db_services import (
    delete_workspace,
    get_supabase,
    get_inventory,
    load_chat_history,
    save_chat_message,
    get_subject_text,
    delete_file,
)
from auth_services import hash_password, verify_password, generate_otp, send_otp_email
from ai_services import (
    ask_veda_stream,
    generate_with_failover_stream,
    get_learner_mastery_profile,
    build_proactive_workspace_nudge,
)
from quiz_services import router as quiz_router
from document_parser import SUPPORTED_EXTENSIONS, validate_upload_bytes
from screenshot_kb import router as screenshot_kb_router
from proactive_services import router as proactive_router

MAX_UPLOAD_BYTES = 15 * 1024 * 1024  # 15 MB
MAX_OTP_ATTEMPTS = 5

IS_PROD = os.getenv("ENV", "").strip().lower() == "production"

limiter = Limiter(key_func=get_remote_address)
app = FastAPI(
    title="Project Veda API",
    docs_url=None if IS_PROD else "/docs",
    redoc_url=None if IS_PROD else "/redoc",
    openapi_url=None if IS_PROD else "/openapi.json",
)
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

origins = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "https://project-veda-taupe.vercel.app",
]

frontend_url = os.getenv("FRONTEND_URL")
if frontend_url and frontend_url not in origins:
    origins.append(frontend_url)

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(quiz_router)
app.include_router(screenshot_kb_router)
app.include_router(proactive_router)


# --- SYSTEM HEALTH PROBES ---
@app.get("/health", tags=["System"])
async def health_check():
    """Lightweight liveness probe for Render and cold-start wake-up checks."""
    return {
        "status": "ok",
        "service": "project-veda-backend",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.get("/health/ready", tags=["System"])
async def readiness_check():
    """Verifies Supabase connectivity with a 3-second timeout."""
    def _ping_db():
        supabase = get_supabase()
        supabase.table("custom_users").select("email").limit(1).execute()

    try:
        await asyncio.wait_for(asyncio.to_thread(_ping_db), timeout=3.0)
        return {"status": "ready", "database": "connected"}
    except Exception:
        return JSONResponse(
            status_code=503,
            content={"status": "degraded", "database": "unreachable"},
        )


# --- REQUEST MODELS ---
class LoginReq(BaseModel):
    email: str
    password: str


class SignupReq(BaseModel):
    email: str
    password: str


class VerifyOtpReq(BaseModel):
    email: str
    otp: str
    password: str


class ForgotPasswordReq(BaseModel):
    email: str


class ResetPasswordReq(BaseModel):
    email: str
    otp: str
    new_password: str


class ChatReq(BaseModel):
    user_email: str
    subject: str
    question: str = ""
    language: str = "English"
    image_base64: Optional[str] = None
    image_mime: Optional[str] = None


class ToolReq(BaseModel):
    user_email: str
    subject: str
    tool_type: str
    language: str = "English"


class UpdateHistoryReq(BaseModel):
    user_email: str
    subject: str
    messages: list


class PreferencesReq(BaseModel):
    email: str
    chat_color: str = "#6366f1"
    language: str = "English"
    display_name: Optional[str] = ""
    theme: Optional[str] = "dark"
    workspace_color: Optional[str] = "#10b981"


class TtsReq(BaseModel):
    text: str
    language: str = "English"


class ShareWorkspaceReq(BaseModel):
    user_email: str
    subject: str


class SharedChatReq(BaseModel):
    share_token: str
    question: str
    language: str = "English"
    history: Optional[list] = []


class CloneSharedReq(BaseModel):
    share_token: str
    target_email: str


TTS_VOICE_MAP = {
    "English": "en-IN-NeerjaNeural",
    "Spanish": "es-ES-ElviraNeural",
    "French": "fr-FR-DeniseNeural",
    "German": "de-DE-KatjaNeural",
    "Arabic": "ar-SA-ZariyahNeural",
    "Mandarin": "zh-CN-XiaoxiaoNeural",
    "Japanese": "ja-JP-NanamiNeural",
    "Hindi": "hi-IN-SwaraNeural",
    "Bengali": "bn-IN-TanishaaNeural",
    "Marathi": "mr-IN-AarohiNeural",
    "Telugu": "te-IN-ShrutiNeural",
    "Tamil": "ta-IN-PallaviNeural",
    "Gujarati": "gu-IN-DhwaniNeural",
    "Urdu": "ur-PK-UzmaNeural",
    "Kannada": "kn-IN-SapnaNeural",
    "Odia": "or-IN-SubhasiniNeural",
    "Malayalam": "ml-IN-SobhanaNeural",
    "Punjabi": "pa-IN-GurpreetNeural",
}


def _is_otp_expired(expires_at_str: Optional[str]) -> bool:
    if not expires_at_str:
        return False
    try:
        dt = datetime.fromisoformat(expires_at_str.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return datetime.now(timezone.utc) > dt
    except Exception:
        return False


def _verify_otp_record(supabase, email: str, submitted_otp: str) -> None:
    """Validates OTP with expiration and brute-force attempt limits."""
    otp_res = (
        supabase.table("otp_requests")
        .select("*")
        .eq("email", email)
        .execute()
    )
    if not otp_res.data:
        raise HTTPException(status_code=400, detail="Invalid or expired OTP code.")

    record = otp_res.data[0]
    attempts = int(record.get("attempts") or 0)

    if attempts >= MAX_OTP_ATTEMPTS:
        supabase.table("otp_requests").delete().eq("email", email).execute()
        raise HTTPException(
            status_code=429,
            detail="Too many failed attempts. Please request a new OTP code.",
        )

    if _is_otp_expired(record.get("expires_at")):
        supabase.table("otp_requests").delete().eq("email", email).execute()
        raise HTTPException(
            status_code=400,
            detail="OTP code has expired. Please request a new one.",
        )

    if str(record.get("otp_code", "")).strip() != submitted_otp.strip():
        new_attempts = attempts + 1
        if new_attempts >= MAX_OTP_ATTEMPTS:
            supabase.table("otp_requests").delete().eq("email", email).execute()
            raise HTTPException(
                status_code=429,
                detail="Too many failed attempts. Please request a new OTP code.",
            )
        supabase.table("otp_requests").update({"attempts": new_attempts}).eq("email", email).execute()
        remaining = MAX_OTP_ATTEMPTS - new_attempts
        raise HTTPException(
            status_code=400,
            detail=f"Invalid OTP code. {remaining} attempt(s) remaining.",
        )


def _check_otp_cooldown(supabase, email: str, cooldown_sec: int = 60) -> None:
    """Blocks duplicate OTP requests within 60s using the existing 10-minute expires_at timestamp."""
    res = supabase.table("otp_requests").select("expires_at").eq("email", email).execute()
    if not res.data:
        return
    expires_str = res.data[0].get("expires_at")
    if not expires_str:
        return
    try:
        expires_dt = datetime.fromisoformat(expires_str.replace("Z", "+00:00"))
        if expires_dt.tzinfo is None:
            expires_dt = expires_dt.replace(tzinfo=timezone.utc)
        now_utc = datetime.now(timezone.utc)
        if now_utc >= expires_dt:
            supabase.table("otp_requests").delete().eq("email", email).execute()
            return
        created_approx = expires_dt - timedelta(minutes=10)
        elapsed = (now_utc - created_approx).total_seconds()
        if elapsed < cooldown_sec:
            remaining = max(1, min(cooldown_sec, int(round(cooldown_sec - elapsed))))
            raise HTTPException(
                status_code=429,
                detail=f"Please wait {remaining}s before requesting another code.",
            )
    except HTTPException:
        raise
    except Exception:
        pass


def _clean_text_for_tts(raw_text: str) -> str:
    text = re.sub(r"\*\(Sources?:.*?\)\*", "", raw_text, flags=re.IGNORECASE)
    symbol_replacements = [
        (r"\$\\rightarrow\$|\\rightarrow|→", " to "),
        (r"\$\\leftarrow\$|\\leftarrow|←", " from "),
        (r"\$\\leftrightarrow\$|\\leftrightarrow|↔", " and "),
        (r"\$\\Rightarrow\$|\\Rightarrow|⇒", " implies "),
        (r"\$\\ge\$|\\ge|≥", " is greater than or equal to "),
        (r"\$\\le\$|\\le|≤", " is less than or equal to "),
        (r"\$\\neq\$|\\neq|≠", " is not equal to "),
        (r"\$\\times\$|\\times|×", " times "),
    ]
    for pattern, spoken in symbol_replacements:
        text = re.sub(pattern, spoken, text)
    text = re.sub(r"^\s*[-*_]{3,}\s*$", "", text, flags=re.MULTILINE)
    text = re.sub(r"[*#_`~$]+", "", text)
    text = re.sub(r"^\s*[-•◦]\s+", "", text, flags=re.MULTILINE)
    lines = []
    for line in text.splitlines():
        line = re.sub(r"\s+", " ", line).strip()
        if not line:
            continue
        if line[-1] not in ".!?।؟。":
            line += "."
        lines.append(line)
    return " ".join(lines)


@app.post("/api/tts")
@limiter.limit("20/minute")
async def text_to_speech(req: TtsReq, request: Request):
    require_auth_user(request)
    clean_text = _clean_text_for_tts(req.text)
    if not clean_text:
        raise HTTPException(status_code=400, detail="No readable text provided.")

    voice = TTS_VOICE_MAP.get(req.language, "en-IN-NeerjaNeural")
    try:
        communicate = edge_tts.Communicate(clean_text, voice)
        mp3_fp = io.BytesIO()
        async for chunk in communicate.stream():
            if chunk["type"] == "audio":
                mp3_fp.write(chunk["data"])
        mp3_fp.seek(0)
        return StreamingResponse(mp3_fp, media_type="audio/mpeg")
    except Exception as e:
        print(f"TTS Error: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to generate speech: {str(e)}")


# --- AUTH ENDPOINTS ---
@app.post("/api/auth/login")
@limiter.limit("10/minute")
def login(req: LoginReq, request: Request):
    email = req.email.strip().lower()
    t0 = time.perf_counter()
    supabase = get_supabase()
    res = supabase.table("custom_users").select("email, password_hash").eq("email", email).execute()
    t1 = time.perf_counter()
    is_valid = bool(res.data) and verify_password(req.password, res.data[0]["password_hash"])
    t2 = time.perf_counter()
    print(f"[login-timing] db={t1 - t0:.3f}s bcrypt={t2 - t1:.3f}s")
    if is_valid:
        token = create_access_token(email)
        return {"status": "success", "user_email": email, "access_token": token}
    raise HTTPException(status_code=401, detail="Invalid credentials")


@app.post("/api/auth/send-otp")
@limiter.limit("5/minute")
def request_otp(req: SignupReq, request: Request):
    email = req.email.strip().lower()
    if len(req.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters.")
    supabase = get_supabase()
    existing = supabase.table("custom_users").select("email").eq("email", email).execute()
    if existing.data:
        raise HTTPException(status_code=400, detail="Account already exists")

    _check_otp_cooldown(supabase, email, cooldown_sec=60)

    otp = generate_otp()
    expires = (datetime.now(timezone.utc) + timedelta(minutes=10)).isoformat()

    supabase.table("otp_requests").upsert(
        {
            "email": email,
            "otp_code": otp,
            "expires_at": expires,
            "attempts": 0,
        }
    ).execute()

    if send_otp_email(email, otp):
        return {"message": "OTP sent successfully", "cooldown_seconds": 60}
    raise HTTPException(status_code=500, detail="Failed to send OTP")


@app.post("/api/auth/verify-otp")
@limiter.limit("10/minute")
def verify_otp(req: VerifyOtpReq, request: Request):
    email = req.email.strip().lower()
    if len(req.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters.")
    supabase = get_supabase()
    _verify_otp_record(supabase, email, req.otp)

    existing = supabase.table("custom_users").select("email").eq("email", email).execute()
    if existing.data:
        supabase.table("otp_requests").delete().eq("email", email).execute()
        raise HTTPException(status_code=400, detail="Account already exists")

    hashed_pw = hash_password(req.password)
    supabase.table("custom_users").insert({"email": email, "password_hash": hashed_pw}).execute()
    supabase.table("otp_requests").delete().eq("email", email).execute()
    return {"status": "success", "message": "Account created!"}


@app.post("/api/auth/forgot-password")
@limiter.limit("5/minute")
def forgot_password(req: ForgotPasswordReq, request: Request):
    email = req.email.strip().lower()
    supabase = get_supabase()
    existing = supabase.table("custom_users").select("email").eq("email", email).execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="No account found with that email address.")

    _check_otp_cooldown(supabase, email, cooldown_sec=60)

    otp = generate_otp()
    expires = (datetime.now(timezone.utc) + timedelta(minutes=10)).isoformat()

    supabase.table("otp_requests").upsert(
        {
            "email": email,
            "otp_code": otp,
            "expires_at": expires,
            "attempts": 0,
        }
    ).execute()

    if send_otp_email(email, otp):
        return {
            "status": "success",
            "message": "Password reset code sent to your email.",
            "cooldown_seconds": 60,
        }
    raise HTTPException(status_code=500, detail="Failed to send password reset code.")


@app.post("/api/auth/reset-password")
@limiter.limit("10/minute")
def reset_password(req: ResetPasswordReq, request: Request):
    email = req.email.strip().lower()
    if len(req.new_password) < 6:
        raise HTTPException(status_code=400, detail="New password must be at least 6 characters.")

    supabase = get_supabase()
    _verify_otp_record(supabase, email, req.otp)

    hashed_pw = hash_password(req.new_password)
    supabase.table("custom_users").update({"password_hash": hashed_pw}).eq("email", email).execute()
    supabase.table("otp_requests").delete().eq("email", email).execute()
    return {"status": "success", "message": "Password updated! You can now log in."}


# --- PREFERENCES ENDPOINTS ---
@app.post("/api/user/preferences")
def update_preferences(req: PreferencesReq, request: Request):
    email = require_auth_user(request, req.email)
    supabase = get_supabase()
    clean_name = (req.display_name or "").strip()[:60]
    supabase.table("user_preferences").upsert(
        {
            "email": email,
            "chat_color": req.chat_color,
            "language": req.language,
            "display_name": clean_name,
            "theme": req.theme or "dark",
            "workspace_color": req.workspace_color or "#10b981",
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
    ).execute()
    return {"status": "success", "display_name": clean_name}


@app.get("/api/user/preferences/{email}")
def get_preferences(email: str, request: Request):
    authed_email = require_auth_user(request, email)
    supabase = get_supabase()
    res = supabase.table("user_preferences").select("*").eq("email", authed_email).execute()
    if res.data:
        return res.data[0]
    return {
        "chat_color": "#6366f1",
        "language": "English",
        "display_name": "",
        "theme": "dark",
        "workspace_color": "#10b981",
    }


# --- WORKSPACE & ASYNC INGESTION ENDPOINTS ---
@app.get("/api/inventory/{user_email}")
def fetch_inventory(user_email: str, request: Request):
    authed_email = require_auth_user(request, user_email)
    return get_inventory(authed_email)


@app.delete("/api/workspace")
def remove_workspace(subject: str, user_email: str, request: Request):
    authed_email = require_auth_user(request, user_email)
    delete_workspace(subject, authed_email)
    try:
        supabase = get_supabase()
        supabase.table("concept_mastery").delete().eq("user_email", authed_email).eq("workspace_id", subject).execute()
        supabase.table("quiz_sessions").delete().eq("user_id", authed_email).eq("workspace_id", subject).execute()
        supabase.table("document_jobs").delete().eq("user_email", authed_email).eq("workspace_id", subject).execute()
        supabase.table("shared_workspaces").delete().eq("owner_email", authed_email).eq("workspace_id", subject).execute()
    except Exception as e:
        print(f"Warning: Secondary workspace cleanup error: {e}")
    return {"status": "workspace deleted"}


# --- SHAREABLE WORKSPACE ENDPOINTS ---
@app.get("/api/share/status")
def get_share_status(user_email: str, subject: str, request: Request):
    authed_email = require_auth_user(request, user_email)
    supabase = get_supabase()
    res = (
        supabase.table("shared_workspaces")
        .select("share_token, is_active")
        .eq("owner_email", authed_email)
        .eq("workspace_id", subject)
        .eq("is_active", True)
        .execute()
    )
    if res.data:
        return {"is_shared": True, "share_token": res.data[0]["share_token"]}
    return {"is_shared": False, "share_token": None}


@app.post("/api/share/create")
def create_share_link(req: ShareWorkspaceReq, request: Request):
    authed_email = require_auth_user(request, req.user_email)
    supabase = get_supabase()
    existing = (
        supabase.table("shared_workspaces")
        .select("share_token, is_active")
        .eq("owner_email", authed_email)
        .eq("workspace_id", req.subject)
        .execute()
    )
    if existing.data and existing.data[0].get("is_active"):
        return {"share_token": existing.data[0]["share_token"], "workspace_id": req.subject, "is_shared": True}

    token = secrets.token_urlsafe(12)
    supabase.table("shared_workspaces").delete().eq("owner_email", authed_email).eq("workspace_id", req.subject).execute()
    supabase.table("shared_workspaces").insert(
        {
            "share_token": token,
            "owner_email": authed_email,
            "workspace_id": req.subject,
            "is_active": True,
        }
    ).execute()
    return {"share_token": token, "workspace_id": req.subject, "is_shared": True}


@app.post("/api/share/revoke")
def revoke_share_link(req: ShareWorkspaceReq, request: Request):
    authed_email = require_auth_user(request, req.user_email)
    supabase = get_supabase()
    supabase.table("shared_workspaces").update({"is_active": False}).eq("owner_email", authed_email).eq("workspace_id", req.subject).execute()
    return {"status": "revoked", "is_shared": False}


@app.get("/api/share/{share_token}")
@limiter.limit("30/minute")
def get_shared_workspace(share_token: str, request: Request):
    supabase = get_supabase()
    share_res = (
        supabase.table("shared_workspaces")
        .select("owner_email, workspace_id, is_active")
        .eq("share_token", share_token)
        .eq("is_active", True)
        .execute()
    )
    if not share_res.data:
        raise HTTPException(status_code=404, detail="Shared workspace not found or link was revoked.")

    meta = share_res.data[0]
    owner_email = meta["owner_email"]
    workspace_id = meta["workspace_id"]

    pref_res = (
        supabase.table("user_preferences")
        .select("display_name")
        .eq("email", owner_email)
        .execute()
    )
    custom_name = (pref_res.data[0].get("display_name") or "").strip() if pref_res.data else ""
    owner_label = custom_name if custom_name else owner_email.split("@")[0]

    docs_res = (
        supabase.table("veda_documents")
        .select("source")
        .eq("user_email", owner_email)
        .eq("subject", workspace_id)
        .execute()
    )
    files = sorted({row["source"] for row in (docs_res.data or []) if row.get("source")})

    concepts_res = (
        supabase.table("concept_mastery")
        .select("concept_name")
        .eq("user_email", owner_email)
        .eq("workspace_id", workspace_id)
        .execute()
    )
    concepts = [row["concept_name"] for row in (concepts_res.data or []) if row.get("concept_name")]

    return {
        "share_token": share_token,
        "workspace_id": workspace_id,
        "owner_label": owner_label,
        "files": files,
        "concepts": concepts,
    }


@app.post("/api/share/chat/stream")
@limiter.limit("10/minute")
async def shared_chat_stream(req: SharedChatReq, request: Request):
    def _lookup_share():
        supabase = get_supabase()
        return (
            supabase.table("shared_workspaces")
            .select("owner_email, workspace_id")
            .eq("share_token", req.share_token)
            .eq("is_active", True)
            .execute()
        )

    share_res = await asyncio.to_thread(_lookup_share)
    if not share_res.data:
        raise HTTPException(status_code=404, detail="Shared workspace not found or link was revoked.")

    owner_email = share_res.data[0]["owner_email"]
    workspace_id = share_res.data[0]["workspace_id"]

    async def event_generator():
        for chunk in ask_veda_stream(
            owner_email,
            req.question,
            workspace_id,
            req.history or [],
            req.language,
            is_guest=True,
        ):
            if await request.is_disconnected():
                break
            yield chunk

    return StreamingResponse(event_generator(), media_type="text/plain")


@app.post("/api/share/clone")
@limiter.limit("10/minute")
def clone_shared_workspace(req: CloneSharedReq, request: Request):
    target_email = require_auth_user(request, req.target_email)
    supabase = get_supabase()
    share_res = (
        supabase.table("shared_workspaces")
        .select("owner_email, workspace_id")
        .eq("share_token", req.share_token)
        .eq("is_active", True)
        .execute()
    )
    if not share_res.data:
        raise HTTPException(status_code=404, detail="Shared workspace not found or link was revoked.")

    owner_email = share_res.data[0]["owner_email"]
    workspace_id = share_res.data[0]["workspace_id"]
    target_subject = workspace_id if owner_email == target_email else f"{workspace_id} (Shared)"

    if owner_email == target_email:
        return {"status": "success", "subject": workspace_id}

    docs_res = (
        supabase.table("veda_documents")
        .select("source, content, embedding")
        .eq("user_email", owner_email)
        .eq("subject", workspace_id)
        .execute()
    )
    docs = docs_res.data or []
    if docs:
        supabase.table("veda_documents").delete().eq("user_email", target_email).eq("subject", target_subject).execute()
        cloned_docs = [
            {
                "user_email": target_email,
                "subject": target_subject,
                "source": d["source"],
                "content": d["content"],
                "embedding": d["embedding"],
            }
            for d in docs
        ]
        for i in range(0, len(cloned_docs), 20):
            supabase.table("veda_documents").insert(cloned_docs[i : i + 20]).execute()

    concepts_res = (
        supabase.table("concept_mastery")
        .select("concept_name")
        .eq("user_email", owner_email)
        .eq("workspace_id", workspace_id)
        .execute()
    )
    now_iso = datetime.now(timezone.utc).isoformat()
    concept_rows = [
        {
            "user_email": target_email,
            "workspace_id": target_subject,
            "concept_name": c["concept_name"],
            "status": "Untested",
            "correct_count": 0,
            "total_attempts": 0,
            "repetition_count": 0,
            "ease_factor": 2.5,
            "interval_days": 0,
            "next_review_at": now_iso,
            "updated_at": now_iso,
        }
        for c in (concepts_res.data or [])
        if c.get("concept_name")
    ]
    if concept_rows:
        supabase.table("concept_mastery").upsert(
            concept_rows,
            on_conflict="user_email,workspace_id,concept_name",
            ignore_duplicates=True,
        ).execute()

    return {"status": "success", "subject": target_subject}


@app.post("/api/upload", status_code=202)
@limiter.limit("10/minute")
async def upload_file(
    request: Request,
    background_tasks: BackgroundTasks,
    user_email: str = Form(...),
    subject: str = Form(...),
    file: UploadFile = File(...),
):
    authed_email = require_auth_user(request, user_email)
    safe_filename = os.path.basename((file.filename or "").replace("\\", "/")).strip()
    ext = os.path.splitext(safe_filename.lower())[1]
    if not safe_filename or ext not in SUPPORTED_EXTENSIONS:
        return {
            "message": f"Unsupported file format ({ext}): {safe_filename}",
            "status": "ignored",
        }

    try:
        contents = await file.read(MAX_UPLOAD_BYTES + 1)
        if not contents:
            raise HTTPException(status_code=400, detail=f"Uploaded file '{safe_filename}' is empty.")
        if len(contents) > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="File exceeds the 15 MB upload limit.")

        try:
            detected_mime = await asyncio.to_thread(
                validate_upload_bytes,
                contents,
                safe_filename,
                file.content_type or "",
            )
        except ValueError as val_err:
            raise HTTPException(status_code=400, detail=str(val_err))

        def _create_job():
            supabase = get_supabase()
            now_iso = datetime.now(timezone.utc).isoformat()
            return (
                supabase.table("document_jobs")
                .upsert(
                    {
                        "user_email": authed_email,
                        "workspace_id": subject,
                        "filename": safe_filename,
                        "status": "queued",
                        "total_chunks": 0,
                        "processed_chunks": 0,
                        "error_message": None,
                        "updated_at": now_iso,
                    },
                    on_conflict="user_email,workspace_id,filename",
                )
                .execute()
            )

        job_res = await asyncio.to_thread(_create_job)
        job_id = job_res.data[0]["id"]

        background_tasks.add_task(
            run_background_ingestion,
            job_id=job_id,
            user_email=authed_email,
            subject=subject,
            filename=safe_filename,
            content_type=detected_mime or file.content_type or "",
            file_bytes=contents,
        )

        return {
            "message": f"Indexing started for {safe_filename}",
            "status": "queued",
            "job_id": job_id,
            "filename": safe_filename,
        }

    except HTTPException:
        raise
    except Exception as e:
        print(f"Upload queue error: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/upload/status")
def get_upload_status(user_email: str, subject: str, request: Request):
    authed_email = require_auth_user(request, user_email)
    supabase = get_supabase()
    res = (
        supabase.table("document_jobs")
        .select("id, filename, status, total_chunks, processed_chunks, error_message, updated_at")
        .eq("user_email", authed_email)
        .eq("workspace_id", subject)
        .order("updated_at", desc=True)
        .execute()
    )
    return {"jobs": res.data or []}


@app.delete("/api/file")
def delete_document(
    filename: str,
    subject: str,
    user_email: str,
    request: Request,
):
    authed_email = require_auth_user(request, user_email)
    try:
        supabase = get_supabase()
        file_path = f"{authed_email}/{subject}/{filename}"
        supabase.storage.from_("veda_pdfs").remove([file_path])
        delete_file(authed_email, subject, filename)
        supabase.table("document_jobs").delete().eq("user_email", authed_email).eq("workspace_id", subject).eq("filename", filename).execute()
        return {"message": f"Successfully deleted {filename} from storage and memory"}
    except Exception as e:
        print(f"Delete error: {e}")
        raise HTTPException(status_code=500, detail=str(e))


# --- CHAT, PROACTIVE NUDGE & ADAPTIVE TEACHER TOOLS ENDPOINTS ---
@app.get("/api/chat/history")
def get_chat_history(user_email: str, subject: str, request: Request):
    authed_email = require_auth_user(request, user_email)
    return load_chat_history(authed_email, subject)


@app.get("/api/chat/nudge")
def get_proactive_nudge(user_email: str, subject: str, request: Request, language: str = "English"):
    authed_email = require_auth_user(request, user_email)
    return build_proactive_workspace_nudge(authed_email, subject, language)


@app.put("/api/chat/history")
def update_chat_history(req: UpdateHistoryReq, request: Request):
    authed_email = require_auth_user(request, req.user_email)
    supabase = get_supabase()
    try:
        cleaned_messages = [
            {"role": msg["role"], "content": msg["content"]}
            for msg in (req.messages or [])
        ]
        supabase.rpc(
            "replace_chat_history",
            {
                "p_email": authed_email,
                "p_subject": req.subject,
                "p_messages": cleaned_messages,
            },
        ).execute()
        return {"status": "success"}
    except Exception as e:
        print(f"Edit error: {e}")
        raise HTTPException(status_code=500, detail="Failed to save edited message")


@app.post("/api/chat/stream")
@limiter.limit("30/minute")
async def chat_stream(req: ChatReq, request: Request):
    authed_email = require_auth_user(request, req.user_email)
    image_bytes = None
    image_mime = req.image_mime or "image/png"

    if req.image_base64:
        raw_b64 = req.image_base64.split(",", 1)[-1].strip()
        try:
            image_bytes = base64.b64decode(raw_b64, validate=True)
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid pasted image data.")
        if len(image_bytes) > 5 * 1024 * 1024:
            raise HTTPException(status_code=413, detail="Pasted image exceeds the 5 MB limit.")

    effective_question = (req.question or "").strip()
    if not effective_question and not image_bytes:
        raise HTTPException(status_code=400, detail="Please enter a question or paste an image.")
    if not effective_question and image_bytes:
        effective_question = "Please analyze this screenshot and explain it clearly."

    chat_history = await asyncio.to_thread(load_chat_history, authed_email, req.subject)
    saved_user_text = f"[Attached Screenshot]\n{effective_question}" if image_bytes else effective_question
    await asyncio.to_thread(save_chat_message, authed_email, req.subject, "user", saved_user_text)

    async def event_generator():
        full_response = ""
        for chunk in ask_veda_stream(
            authed_email,
            effective_question,
            req.subject,
            chat_history,
            req.language,
            image_bytes=image_bytes,
            image_mime=image_mime,
        ):
            if await request.is_disconnected():
                break
            full_response += chunk
            yield chunk
        if full_response.strip():
            await asyncio.to_thread(save_chat_message, authed_email, req.subject, "assistant", full_response)

    return StreamingResponse(event_generator(), media_type="text/plain")


@app.post("/api/tools/generate")
@limiter.limit("15/minute")
async def generate_tool(req: ToolReq, request: Request):
    authed_email = require_auth_user(request, req.user_email)
    subject_text = await asyncio.to_thread(get_subject_text, req.subject, authed_email)
    if not subject_text:
        raise HTTPException(status_code=400, detail="No content available for this workspace.")

    if req.tool_type == "quiz":
        prompt = f"""You are Veda, a human teacher. Start an interactive quiz based on the notes below.
        CRITICAL INSTRUCTIONS:
1. Generate EXACTLY ONE multiple-choice question.
2. Provide the question and options A, B, C, and D.
3. DO NOT output more than one question.
4. DO NOT provide the answer key or tell the student the correct answer yet.
5. You MUST write the question and all options entirely in {req.language}.

        Notes:
        {subject_text[:30000]}"""
    else:
        profile = await asyncio.to_thread(get_learner_mastery_profile, authed_email, req.subject)
        weak_list = ", ".join(profile["weak"]) if profile["weak"] else "None"
        mod_list = ", ".join(profile["moderate"]) if profile["moderate"] else "None"
        untested_list = ", ".join(profile["untested"]) if profile["untested"] else "None"
        strong_list = ", ".join(profile["strong"]) if profile["strong"] else "None"

        prompt = f"""You are Veda, a proactive adaptive AI tutor. Generate a structured **Adaptive Study Guide** for the workspace "{req.subject}" strictly grounded in the student's uploaded notes below.

STUDENT MASTERY TELEMETRY:
- Overall Accuracy: {profile['overall_accuracy']}%
- Weak Concepts (Need Deep Remediation): {weak_list}
- Moderate Concepts (Need Reinforcement): {mod_list}
- Untested Concepts (Not Quizzed Yet): {untested_list}
- Strong Concepts (Already Mastered): {strong_list}

FORMATTING & PEDAGOGY RULES:
1. Start the very first line with `# Adaptive Study Guide: {req.subject}` (translated into {req.language}).
2. Write the entire guide, all headings, and all translated concept names in {req.language}.
3. Use clean Markdown headings (`#`, `##`, `###`), bullet points (`-`), numbered steps (`1.`), and inline code ticks (`` ` ``). NEVER output raw LaTeX `$` commands like `$\rightarrow$`—use Unicode arrows (`→`, `←`, `↔`) instead.
4. STRICT RAG GROUNDING: Every definition, step, example, and trap MUST come strictly from the Uploaded Notes below. Never invent outside facts or pad sections if the notes are brief.
5. Organize dynamically based on telemetry (omit a tier if its concept list is "None"):
  - **If Weak Concepts exist:** Start with `## Priority Remediation (Weak Areas)` providing step-by-step intuitive breakdowns, concrete examples from the notes, and a **Common Exam/Viva Trap** for each weak concept.
  - **If Moderate or Untested Concepts exist:** Include `## Core Concept Roadmap` covering those concepts with clear definitions, key steps/comparisons, and practical takeaways from the notes.
  - **If Strong Concepts exist:** Include `## Rapid Revision Cheat Sheet (Mastered)` with concise bullet points and edge cases so the student skips redundant basics.
  - **If no concepts were extracted yet:** Organize into `## Main Themes`, `## Core Concepts`, and `## Critical Takeaways`.
  - End with `## Quick Active-Recall Check` containing 2 short self-check questions grounded in the notes. Format each answer on its own line starting strictly with `- Answer: ` (do not wrap it in parentheses).

Uploaded Notes ({req.subject}):
{subject_text[:30000]}"""

    async def event_generator():
        full_response = ""
        for chunk in generate_with_failover_stream(prompt):
            if await request.is_disconnected():
                break
            full_response += chunk
            yield chunk
        if full_response.strip():
            await asyncio.to_thread(save_chat_message, authed_email, req.subject, "assistant", full_response)

    return StreamingResponse(event_generator(), media_type="text/plain")


# --- OPERATIONAL TELEMETRY ENDPOINT (PROTECTED) ---
@app.get("/api/admin/telemetry")
def get_router_telemetry(request: Request, hours: int = 24):
    require_auth_user(request)
    since_iso = (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat()
    supabase = get_supabase()
    res = (
        supabase.table("llm_telemetry")
        .select("task_type, provider_used, attempts, failover_reason, latency_ms, is_success, created_at")
        .gte("created_at", since_iso)
        .order("created_at", desc=True)
        .limit(500)
        .execute()
    )
    rows = res.data or []
    total = len(rows)
    successes = sum(1 for r in rows if r.get("is_success"))
    failovers = sum(1 for r in rows if (r.get("attempts") or 1) > 1)

    by_provider = {}
    for r in rows:
        p = r.get("provider_used", "unknown")
        by_provider.setdefault(p, {"requests": 0, "avg_latency_ms": 0.0, "_sum_lat": 0.0})
        by_provider[p]["requests"] += 1
        by_provider[p]["_sum_lat"] += float(r.get("latency_ms") or 0)

    for p, stats in by_provider.items():
        stats["avg_latency_ms"] = round(stats["_sum_lat"] / stats["requests"], 1) if stats["requests"] else 0.0
        del stats["_sum_lat"]

    circuits = {
        name: {
            "state": h.state,
            "failure_count": h.failure_count,
            "avg_latency_ms": round(h.avg_latency_ms, 1),
        }
        for name, h in llm_router.health.items()
    }

    return {
        "window_hours": hours,
        "total_requests": total,
        "success_rate_pct": round((successes / total) * 100, 1) if total else 100.0,
        "failover_events": failovers,
        "by_provider": by_provider,
        "live_circuits": circuits,
        "recent_logs": rows[:20],
    }
