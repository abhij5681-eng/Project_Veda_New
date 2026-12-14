import os
import re
from datetime import datetime, timezone
from typing import List

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from google import genai
from google.genai import types
import jwt
from supabase import Client, create_client

router = APIRouter(prefix="/api/knowledge", tags=["Knowledge Base"])
security = HTTPBearer()

# Environment Configuration
SUPABASE_URL = os.environ["SUPABASE_URL"]
SUPABASE_KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
GEMINI_API_KEY = os.environ["GEMINI_API_KEY"]
JWT_SECRET = os.environ["JWT_SECRET"]
JWT_ALGORITHM = os.getenv("JWT_ALGORITHM", "HS256")

MAX_SCREENSHOT_BYTES = 8 * 1024 * 1024  # 8 MB cap for Render 512 MB RAM safety
ALLOWED_IMAGE_TYPES = {
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/webp",
}

supabase: Client = create_client(SUPABASE_URL, SUPABASE_KEY)
gemini_client = genai.Client(api_key=GEMINI_API_KEY)


def get_current_user_email(
    credentials: HTTPAuthorizationCredentials = Depends(security),
) -> str:
    """Decodes the Bearer JWT and returns the authenticated user's email."""
    token = credentials.credentials
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        email = payload.get("email") or payload.get("sub")
        if not email or "@" not in str(email):
            raise HTTPException(status_code=401, detail="Invalid token payload: missing user email.")
        return str(email).strip().lower()
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(status_code=401, detail="Session expired. Please log in again.") from exc
    except jwt.InvalidTokenError as exc:
        raise HTTPException(status_code=401, detail="Invalid authentication token.") from exc


def split_markdown_into_chunks(
    text: str,
    chunk_size: int = 900,
    chunk_overlap: int = 150,
) -> List[str]:
    """Splits structured Markdown notes into overlapping semantic chunks."""
    cleaned = re.sub(r"\n{3,}", "\n\n", text).strip()
    if not cleaned:
        return []

    if len(cleaned) <= chunk_size:
        return [cleaned]

    chunks: List[str] = []
    start = 0
    text_length = len(cleaned)

    while start < text_length:
        end = min(start + chunk_size, text_length)
        if end < text_length:
            paragraph_break = cleaned.rfind("\n\n", start, end)
            sentence_break = cleaned.rfind(". ", start, end)
            line_break = cleaned.rfind("\n", start, end)

            if paragraph_break > start + (chunk_size // 2):
                end = paragraph_break
            elif sentence_break > start + (chunk_size // 2):
                end = sentence_break + 1
            elif line_break > start + (chunk_size // 2):
                end = line_break

        chunk = cleaned[start:end].strip()
        if chunk:
            chunks.append(chunk)

        if end >= text_length:
            break
        start = max(end - chunk_overlap, start + 1)

    return chunks


def extract_notes_from_screenshot(
    image_bytes: bytes,
    mime_type: str,
    subject_name: str,
) -> str:
    """Uses Gemini 2.5 Flash Vision to transcribe a study screenshot into clean Markdown."""
    prompt = (
        f"You are an academic knowledge-base indexer for the subject '{subject_name}'. "
        "Transcribe and structure all educational content visible in this screenshot into "
        "clean, accurate Markdown notes for retrieval-augmented generation (RAG). "
        "Preserve all headings, bullet points, mathematical formulas (in LaTeX), code blocks, "
        "tables, and concise explanations of any diagrams or charts. "
        "Output ONLY the structured Markdown notes without introductory or closing remarks."
    )

    response = gemini_client.models.generate_content(
        model="gemini-2.5-flash",
        contents=[
            types.Part.from_bytes(data=image_bytes, mime_type=mime_type),
            prompt,
        ],
    )
    return (response.text or "").strip()


def generate_768d_embeddings(chunks: List[str]) -> List[List[float]]:
    """Generates 768-dimensional document embeddings via gemini-embedding-001."""
    embed_response = gemini_client.models.embed_content(
        model="gemini-embedding-001",
        contents=chunks,
        config=types.EmbedContentConfig(
            task_type="RETRIEVAL_DOCUMENT",
            output_dimensionality=768,
        ),
    )

    if not embed_response.embeddings or len(embed_response.embeddings) != len(chunks):
        raise RuntimeError("Embedding count mismatch returned by Gemini API.")

    return [list(item.values) for item in embed_response.embeddings]


@router.post("/save-screenshot")
async def save_screenshot_to_knowledge_base(
    file: UploadFile = File(...),
    subject_name: str = Form(...),
    note_title: str = Form(default=""),
    user_email: str = Depends(get_current_user_email),
):
    clean_subject = subject_name.strip()
    if not clean_subject:
        raise HTTPException(status_code=400, detail="subject_name is required.")

    content_type = (file.content_type or "").lower()
    if content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported image type '{content_type}'. Use PNG, JPEG, or WebP.",
        )

    image_bytes = await file.read()
    if not image_bytes:
        raise HTTPException(status_code=400, detail="Uploaded screenshot file is empty.")
    if len(image_bytes) > MAX_SCREENSHOT_BYTES:
        raise HTTPException(
            status_code=413,
            detail="Screenshot exceeds the 8 MB upload limit.",
        )

    try:
        extracted_markdown = extract_notes_from_screenshot(
            image_bytes=image_bytes,
            mime_type=content_type,
            subject_name=clean_subject,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Gemini Vision transcription failed: {str(exc)}",
        ) from exc

    if not extracted_markdown:
        raise HTTPException(
            status_code=422,
            detail="No readable academic text or diagram content found in the screenshot.",
        )

    timestamp_label = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    resolved_title = note_title.strip() or f"Pasted Screenshot ({timestamp_label})"
    formatted_document = f"## Source: {resolved_title}\n\n{extracted_markdown}"

    chunks = split_markdown_into_chunks(formatted_document)
    if not chunks:
        raise HTTPException(status_code=422, detail="Extracted note produced zero indexable chunks.")

    try:
        vectors = generate_768d_embeddings(chunks)
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Gemini embedding generation failed: {str(exc)}",
        ) from exc

    rows_to_insert = [
        {
            "user_email": user_email,
            "subject_name": clean_subject,
            "content_text": chunk_text,
            "embedding": vector,
        }
        for chunk_text, vector in zip(chunks, vectors)
    ]

    try:
        supabase.table("document_chunks").insert(rows_to_insert).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to save screenshot chunks to Supabase: {str(exc)}",
        ) from exc

    return {
        "status": "saved",
        "title": resolved_title,
        "subject_name": clean_subject,
        "chunks_indexed": len(rows_to_insert),
        "extracted_preview": extracted_markdown[:240],
    }