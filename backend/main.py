import io
import os
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import List, Optional
from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI, HTTPException, UploadFile, File, Form, Request, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
import edge_tts

from ingestion_worker import run_background_ingestion
from llm_router import llm_router
from db_services import (
    delete_workspace,
    process_pdf,
    process_raw_text,
    get_embedding,
    get_supabase,
    upload_to_supabase_storage,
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
    extract_concepts,
    get_learner_mastery_profile,
    build_proactive_workspace_nudge,
)
from quiz_services import router as quiz_router
from document_parser import extract_text_from_upload, SUPPORTED_EXTENSIONS

app = FastAPI(title="Project Veda API")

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


class ChatReq(BaseModel):
    user_email: str
    subject: str
    question: str
    language: str = "English"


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
    chat_color: str
    language: str
    display_name: Optional[str] = ""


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


def _clean_text_for_tts(raw_text: str) -> str:
    # 1. Remove source citations like *(Sources: file.pdf)*
    text = re.sub(r"\*\(Sources?:.*?\)\*", "", raw_text, flags=re.IGNORECASE)
    # 2. Convert LaTeX math symbols & Unicode arrows into natural spoken words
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
    # 3. Remove horizontal divider lines (--- or ***)
    text = re.sub(r"^\s*[-*_]{3,}\s*$", "", text, flags=re.MULTILINE)
    # 4. Strip Markdown formatting symbols (*, #, _, `, ~) and leftover $
    text = re.sub(r"[*#_`~$]+", "", text)
    # 5. Turn bullet prefixes into clean sentences
    text = re.sub(r"^\s*[-•◦]\s+", "", text, flags=re.MULTILINE)
    # 6. Collapse extra spaces and ensure natural sentence pauses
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
async def text_to_speech(req: TtsReq):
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
def login(req: LoginReq):
    supabase = get_supabase()
    res = supabase.table("custom_users").select("*").eq("email", req.email).execute()
    if res.data and verify_password(req.password, res.data[0]["password_hash"]):
        return {"status": "success", "user_email": req.email}
    raise HTTPException(status_code=401, detail="Invalid credentials")


@app.post("/api/auth/send-otp")
def request_otp(req: SignupReq):
    supabase = get_supabase()
    existing = supabase.table("custom_users").select("email").eq("email", req.email).execute()
    if existing.data:
        raise HTTPException(status_code=400, detail="Account already exists")

    otp = generate_otp()
    expires = (datetime.now(timezone.utc) + timedelta(minutes=10)).isoformat()

    supabase.table("otp_requests").upsert(
        {
            "email": req.email,
            "otp_code": otp,
            "expires_at": expires,
        }
    ).execute()

    if send_otp_email(req.email, otp):
        return {"message": "OTP sent successfully"}
    raise HTTPException(status_code=500, detail="Failed to send OTP")


@app.post("/api/auth/verify-otp")
def verify_otp(req: VerifyOtpReq):
    supabase = get_supabase()
    otp_res = (
        supabase.table("otp_requests")
        .select("*")
        .eq("email", req.email)
        .eq("otp_code", req.otp)
        .execute()
    )
    if otp_res.data:
        hashed_pw = hash_password(req.password)
        supabase.table("custom_users").insert({"email": req.email, "password_hash": hashed_pw}).execute()
        supabase.table("otp_requests").delete().eq("email", req.email).execute()
        return {"status": "success", "message": "Account created!"}
    raise HTTPException(status_code=400, detail="Invalid OTP code")


# --- PREFERENCES ENDPOINTS ---
@app.post("/api/user/preferences")
def update_preferences(req: PreferencesReq):
    supabase = get_supabase()
    clean_name = (req.display_name or "").strip()[:60]
    supabase.table("user_preferences").upsert(
        {
            "email": req.email,
            "chat_color": req.chat_color,
            "language": req.language,
            "display_name": clean_name,
        }
    ).execute()
    return {"status": "success", "display_name": clean_name}


@app.get("/api/user/preferences/{email}")
def get_preferences(email: str):
    supabase = get_supabase()
    res = supabase.table("user_preferences").select("*").eq("email", email).execute()
    if res.data:
        return res.data[0]
    return {"chat_color": "#6366f1", "language": "English", "display_name": ""}


# --- WORKSPACE & ASYNC INGESTION ENDPOINTS ---
@app.get("/api/inventory/{user_email}")
def fetch_inventory(user_email: str):
    return get_inventory(user_email)


@app.delete("/api/workspace")
def remove_workspace(subject: str, user_email: str):
    delete_workspace(subject, user_email)
    try:
        supabase = get_supabase()
        supabase.table("concept_mastery").delete().eq("user_email", user_email).eq("workspace_id", subject).execute()
        supabase.table("quiz_sessions").delete().eq("user_id", user_email).eq("workspace_id", subject).execute()
        supabase.table("document_jobs").delete().eq("user_email", user_email).eq("workspace_id", subject).execute()
        supabase.table("shared_workspaces").delete().eq("owner_email", user_email).eq("workspace_id", subject).execute()
    except Exception as e:
        print(f"Warning: Secondary workspace cleanup error: {e}")
    return {"status": "workspace deleted"}


# --- SHAREABLE WORKSPACE ENDPOINTS ---
@app.post("/api/share/create")
def create_share_link(req: ShareWorkspaceReq):
    """Generates or returns an existing read-only share token for a workspace."""
    supabase = get_supabase()
    existing = (
        supabase.table("shared_workspaces")
        .select("share_token")
        .eq("owner_email", req.user_email)
        .eq("workspace_id", req.subject)
        .eq("is_active", True)
        .execute()
    )
    if existing.data:
        return {"share_token": existing.data[0]["share_token"], "workspace_id": req.subject}

    token = secrets.token_urlsafe(12)
    supabase.table("shared_workspaces").upsert(
        {
            "share_token": token,
            "owner_email": req.user_email,
            "workspace_id": req.subject,
            "is_active": True,
        },
        on_conflict="owner_email,workspace_id",
    ).execute()
    return {"share_token": token, "workspace_id": req.subject}


@app.get("/api/share/{share_token}")
def get_shared_workspace(share_token: str):
    """Fetches public read-only metadata, indexed file list, and concepts for a shared workspace."""
    supabase = get_supabase()
    share_res = (
        supabase.table("shared_workspaces")
        .select("owner_email, workspace_id, is_active")
        .eq("share_token", share_token)
        .eq("is_active", True)
        .execute()
    )
    if not share_res.data:
        raise HTTPException(status_code=404, detail="Shared workspace not found or link expired.")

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
async def shared_chat_stream(req: SharedChatReq, request: Request):
    """Streams RAG responses against a shared workspace without altering the owner's chat history or mastery."""
    supabase = get_supabase()
    share_res = (
        supabase.table("shared_workspaces")
        .select("owner_email, workspace_id")
        .eq("share_token", req.share_token)
        .eq("is_active", True)
        .execute()
    )
    if not share_res.data:
        raise HTTPException(status_code=404, detail="Shared workspace not found.")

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

class CloneSharedReq(BaseModel):
    share_token: str
    target_email: str


@app.post("/api/share/clone")
def clone_shared_workspace(req: CloneSharedReq):
    """Copies indexed document chunks and concept list from a shared workspace into the recipient's account."""
    supabase = get_supabase()
    share_res = (
        supabase.table("shared_workspaces")
        .select("owner_email, workspace_id")
        .eq("share_token", req.share_token)
        .eq("is_active", True)
        .execute()
    )
    if not share_res.data:
        raise HTTPException(status_code=404, detail="Shared workspace not found.")

    owner_email = share_res.data[0]["owner_email"]
    workspace_id = share_res.data[0]["workspace_id"]
    target_subject = workspace_id if owner_email == req.target_email else f"{workspace_id} (Shared)"

    if owner_email == req.target_email:
        return {"status": "success", "subject": workspace_id}

    # 1. Copy indexed chunks + existing embeddings directly (zero re-embedding cost)
    docs_res = (
        supabase.table("veda_documents")
        .select("source, content, embedding")
        .eq("user_email", owner_email)
        .eq("subject", workspace_id)
        .execute()
    )
    docs = docs_res.data or []
    if docs:
        supabase.table("veda_documents").delete().eq("user_email", req.target_email).eq("subject", target_subject).execute()
        cloned_docs = [
            {
                "user_email": req.target_email,
                "subject": target_subject,
                "source": d["source"],
                "content": d["content"],
                "embedding": d["embedding"],
            }
            for d in docs
        ]
        for i in range(0, len(cloned_docs), 20):
            supabase.table("veda_documents").insert(cloned_docs[i : i + 20]).execute()

    # 2. Copy syllabus concepts with fresh SM-2 defaults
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
            "user_email": req.target_email,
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
async def upload_file(
    background_tasks: BackgroundTasks,
    user_email: str = Form(...),
    subject: str = Form(...),
    file: UploadFile = File(...),
):
    ext = os.path.splitext(file.filename.lower())[1]
    if ext not in SUPPORTED_EXTENSIONS:
        return {
            "message": f"Unsupported file format ({ext}): {file.filename}",
            "status": "ignored",
        }

    try:
        contents = await file.read()
        if not contents:
            raise HTTPException(status_code=400, detail=f"Uploaded file '{file.filename}' is empty.")

        supabase = get_supabase()
        now_iso = datetime.now(timezone.utc).isoformat()
        job_res = (
            supabase.table("document_jobs")
            .upsert(
                {
                    "user_email": user_email,
                    "workspace_id": subject,
                    "filename": file.filename,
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
        job_id = job_res.data[0]["id"]

        background_tasks.add_task(
            run_background_ingestion,
            job_id=job_id,
            user_email=user_email,
            subject=subject,
            filename=file.filename,
            content_type=file.content_type or "",
            file_bytes=contents,
        )

        return {
            "message": f"Indexing started for {file.filename}",
            "status": "queued",
            "job_id": job_id,
            "filename": file.filename,
        }

    except HTTPException:
        raise
    except Exception as e:
        print(f"Upload queue error: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/upload/status")
def get_upload_status(user_email: str, subject: str):
    """Returns active and recent background ingestion jobs for the workspace."""
    supabase = get_supabase()
    res = (
        supabase.table("document_jobs")
        .select("id, filename, status, total_chunks, processed_chunks, error_message, updated_at")
        .eq("user_email", user_email)
        .eq("workspace_id", subject)
        .order("updated_at", desc=True)
        .execute()
    )
    return {"jobs": res.data or []}


@app.delete("/api/file")
async def delete_document(
    filename: str,
    subject: str,
    user_email: str,
):
    try:
        supabase = get_supabase()
        file_path = f"{user_email}/{subject}/{filename}"
        supabase.storage.from_("veda_pdfs").remove([file_path])
        delete_file(user_email, subject, filename)
        supabase.table("document_jobs").delete().eq("user_email", user_email).eq("workspace_id", subject).eq("filename", filename).execute()
        return {"message": f"Successfully deleted {filename} from storage and memory"}
    except Exception as e:
        print(f"Delete error: {e}")
        raise HTTPException(status_code=500, detail=str(e))


# --- CHAT, PROACTIVE NUDGE & ADAPTIVE TEACHER TOOLS ENDPOINTS ---
@app.get("/api/chat/history")
def get_chat_history(user_email: str, subject: str):
    return load_chat_history(user_email, subject)


@app.get("/api/chat/nudge")
def get_proactive_nudge(user_email: str, subject: str, language: str = "English"):
    return build_proactive_workspace_nudge(user_email, subject, language)


@app.put("/api/chat/history")
def update_chat_history(req: UpdateHistoryReq):
    supabase = get_supabase()
    try:
        supabase.table("chat_history").delete().eq("email", req.user_email).eq("subject", req.subject).execute()

        if req.messages:
            new_rows = [
                {
                    "email": req.user_email,
                    "subject": req.subject,
                    "role": msg["role"],
                    "content": msg["content"],
                }
                for msg in req.messages
            ]
            supabase.table("chat_history").insert(new_rows).execute()

        return {"status": "success"}
    except Exception as e:
        print(f"Edit error: {e}")
        raise HTTPException(status_code=500, detail="Failed to save edited message")


@app.post("/api/chat/stream")
async def chat_stream(req: ChatReq, request: Request):
    chat_history = load_chat_history(req.user_email, req.subject)
    save_chat_message(req.user_email, req.subject, "user", req.question)

    async def event_generator():
        full_response = ""
        for chunk in ask_veda_stream(req.user_email, req.question, req.subject, chat_history, req.language):
            if await request.is_disconnected():
                break
            full_response += chunk
            yield chunk
        if full_response.strip():
            save_chat_message(req.user_email, req.subject, "assistant", full_response)

    return StreamingResponse(event_generator(), media_type="text/plain")


@app.post("/api/tools/generate")
async def generate_tool(req: ToolReq, request: Request):
    subject_text = get_subject_text(req.subject, req.user_email)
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
        profile = get_learner_mastery_profile(req.user_email, req.subject)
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
            save_chat_message(req.user_email, req.subject, "assistant", full_response)

    return StreamingResponse(event_generator(), media_type="text/plain")


# --- OPERATIONAL TELEMETRY ENDPOINT ---
@app.get("/api/admin/telemetry")
def get_router_telemetry(hours: int = 24):
    """Returns live circuit-breaker states and persistent 24h LLM routing metrics."""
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