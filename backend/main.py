import io
import os
import re
from datetime import datetime, timedelta, timezone
from typing import List, Optional
from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI, HTTPException, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
import edge_tts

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
    delete_file         
)
from auth_services import hash_password, verify_password, generate_otp, send_otp_email
from ai_services import ask_veda_stream, generate_with_failover_stream, extract_concepts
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

class TtsReq(BaseModel):
    text: str
    language: str = "English"

TTS_VOICE_MAP = {
    "English": "en-IN-NeerjaNeural",      # Natural Indian English neural voice (or "en-US-AriaNeural")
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
    text = re.sub(r'\*\(Sources?:.*?\)\*', '', raw_text, flags=re.IGNORECASE)
    # 2. Strip Markdown formatting symbols (*, #, _, `)
    text = re.sub(r'[*#_`~]+', '', text)
    # 3. Turn numbered/bullet list prefixes into clean pauses
    text = re.sub(r'^\s*[-•]\s+', '', text, flags=re.MULTILINE)
    # 4. Ensure newlines after headings or bullet points end with punctuation so neural TTS pauses properly
    lines = []
    for line in text.splitlines():
        line = line.strip()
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
    
    supabase.table("otp_requests").upsert({
        "email": req.email, 
        "otp_code": otp,
        "expires_at": expires
    }).execute()
    
    if send_otp_email(req.email, otp):
        return {"message": "OTP sent successfully"}
    raise HTTPException(status_code=500, detail="Failed to send OTP")

@app.post("/api/auth/verify-otp")
def verify_otp(req: VerifyOtpReq):
    supabase = get_supabase()
    otp_res = supabase.table("otp_requests").select("*").eq("email", req.email).eq("otp_code", req.otp).execute()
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
    supabase.table("user_preferences").upsert({
        "email": req.email,
        "chat_color": req.chat_color,
        "language": req.language
    }).execute()
    return {"status": "success"}

@app.get("/api/user/preferences/{email}")
def get_preferences(email: str):
    supabase = get_supabase()
    res = supabase.table("user_preferences").select("*").eq("email", email).execute()
    if res.data:
        return res.data[0]
    return {"chat_color": "#6366f1", "language": "English"}

# --- WORKSPACE & INGESTION ENDPOINTS ---
@app.get("/api/inventory/{user_email}")
def fetch_inventory(user_email: str):
    return get_inventory(user_email)

@app.delete("/api/workspace")
def remove_workspace(subject: str, user_email: str):
    delete_workspace(subject, user_email)
    return {"status": "workspace deleted"}

@app.post("/api/upload")
async def upload_file(
    user_email: str = Form(...),
    subject: str = Form(...),
    file: UploadFile = File(...)
):
    ext = os.path.splitext(file.filename.lower())[1]
    if ext not in SUPPORTED_EXTENSIONS:
        return {
            "message": f"Unsupported file format ({ext}): {file.filename}",
            "status": "ignored"
        }

    try:
        contents = await file.read()

        extracted_text = extract_text_from_upload(
            file_bytes=contents,
            filename=file.filename,
            content_type=file.content_type or ""
        )

        if not extracted_text or not extracted_text.strip():
            raise HTTPException(
                status_code=400,
                detail=f"Could not extract readable text from {file.filename}."
            )

        chunks = process_raw_text(extracted_text)
        upload_to_supabase_storage(user_email, subject, file.filename, contents)
        
        supabase = get_supabase()
        for chunk in chunks:
            embedding = get_embedding(chunk)
            supabase.table("veda_documents").insert({
                "user_email": user_email,
                "subject": subject,
                "source": file.filename,
                "content": chunk,
                "embedding": embedding
            }).execute()
            
        try:
            print(f"🧠 Extracting concepts from {file.filename}...")
            full_text = "\n".join(chunks)[:30000]
            concepts = extract_concepts(full_text)
            
            if concepts:
                concept_rows = [
                    {
                        "user_email": user_email,
                        "workspace_id": subject,
                        "concept_name": concept,
                        "status": "Untested",
                        "correct_count": 0,
                        "total_attempts": 0
                    }
                    for concept in concepts
                ]
                supabase.table("concept_mastery").upsert(concept_rows).execute()
                print(f"✅ Extracted and saved {len(concepts)} concepts to database!")
        except Exception as e:
            print(f"Warning: Concept extraction failed: {e}")
            
        return {"message": f"Successfully uploaded {file.filename}", "status": "success"}
        
    except HTTPException:
        raise
    except Exception as e:
        print(f"Upload error: {e}")
        raise HTTPException(status_code=500, detail=str(e))
    
@app.delete("/api/file")
async def delete_document(
    filename: str, 
    subject: str, 
    user_email: str
):
    try:
        supabase = get_supabase()
        file_path = f"{user_email}/{subject}/{filename}"
        supabase.storage.from_("veda_pdfs").remove([file_path])
        delete_file(user_email, subject, filename)
        return {"message": f"Successfully deleted {filename} from storage and memory"}
    except Exception as e:
        print(f"Delete error: {e}")
        raise HTTPException(status_code=500, detail=str(e))

# --- CHAT & TEACHER TOOLS ENDPOINTS ---
@app.get("/api/chat/history")
def get_chat_history(user_email: str, subject: str):
    return load_chat_history(user_email, subject)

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
                    "content": msg["content"]
                } 
                for msg in req.messages
            ]
            supabase.table("chat_history").insert(new_rows).execute()
            
        return {"status": "success"}
    except Exception as e:
        print(f"Edit error: {e}")
        raise HTTPException(status_code=500, detail="Failed to save edited message")

@app.post("/api/chat/stream")
def chat_stream(req: ChatReq):
    chat_history = load_chat_history(req.user_email, req.subject)
    save_chat_message(req.user_email, req.subject, "user", req.question)

    def event_generator():
        full_response = ""
        for chunk in ask_veda_stream(req.user_email, req.question, req.subject, chat_history, req.language):
            full_response += chunk
            yield chunk
        save_chat_message(req.user_email, req.subject, "assistant", full_response)

    return StreamingResponse(event_generator(), media_type="text/plain")

@app.post("/api/tools/generate")
def generate_tool(req: ToolReq):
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
        prompt = f"You are Veda. Provide a concise, structured study guide with Main Themes, Core Concepts, and Critical Takeaways based on these notes. You MUST write the entire study guide in {req.language}:\n\n{subject_text[:30000]}"

    def event_generator():
        full_response = ""
        for chunk in generate_with_failover_stream(prompt):
            full_response += chunk
            yield chunk
        save_chat_message(req.user_email, req.subject, "assistant", full_response)

    return StreamingResponse(event_generator(), media_type="text/plain")

@app.post("/api/tts")
def text_to_speech(req: TtsReq):
    clean_text = _clean_text_for_tts(req.text)
    if not clean_text:
        raise HTTPException(status_code=400, detail="No readable text provided.")

    lang_code = TTS_LANGUAGE_MAP.get(req.language, "en")
    try:
        tts = gTTS(text=clean_text, lang=lang_code, slow=False)
        mp3_fp = io.BytesIO()
        tts.write_to_fp(mp3_fp)
        mp3_fp.seek(0)
        return StreamingResponse(mp3_fp, media_type="audio/mpeg")
    except Exception as e:
        print(f"TTS Error: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to generate speech: {str(e)}")