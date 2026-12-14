import base64
import os
import re
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from google import genai
from google.genai import types

from db_services import get_supabase
from security import require_auth_user

router = APIRouter(prefix="/api/knowledge", tags=["Knowledge Base"])

VISION_MODEL = os.getenv("GEMINI_VISION_MODEL", "gemini-3.5-flash-lite")
EMBEDDING_MODEL = os.getenv("GEMINI_EMBEDDING_MODEL", "gemini-embedding-001")
EMBEDDING_DIMENSIONS = int(os.getenv("EMBEDDING_DIMENSIONS", "384"))
MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024  # Matches /api/chat/stream 5 MB limit
ALLOWED_IMAGE_TYPES = {
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/webp",
}


def _get_gemini_client() -> genai.Client:
    api_key = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
    if not api_key:
        raise RuntimeError("Missing GEMINI_API_KEY environment variable.")
    return genai.Client(api_key=api_key)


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
    subject: str,
) -> str:
    """Uses Gemini Vision to transcribe a study screenshot into clean Markdown."""
    client = _get_gemini_client()
    prompt = (
        f"You are an academic knowledge-base indexer for the subject '{subject}'. "
        "Transcribe and structure all educational content visible in this screenshot into "
        "clean, accurate Markdown notes for retrieval-augmented generation (RAG). "
        "Preserve all headings, bullet points, mathematical formulas, code blocks, "
        "tables, and concise explanations of any diagrams or charts. "
        "Output ONLY the structured Markdown notes without introductory or closing remarks."
    )

    response = client.models.generate_content(
        model=VISION_MODEL,
        contents=[
            types.Part.from_bytes(data=image_bytes, mime_type=mime_type),
            prompt,
        ],
    )
    return (response.text or "").strip()


def generate_embeddings(chunks: List[str]) -> List[List[float]]:
    """Generates 384-dimensional document embeddings via gemini-embedding-001."""
    client = _get_gemini_client()
    embed_response = client.models.embed_content(
        model=EMBEDDING_MODEL,
        contents=chunks,
        config=types.EmbedContentConfig(
            task_type="RETRIEVAL_DOCUMENT",
            output_dimensionality=EMBEDDING_DIMENSIONS,
        ),
    )

    if not embed_response.embeddings or len(embed_response.embeddings) != len(chunks):
        raise RuntimeError("Embedding count mismatch returned by Gemini API.")

    return [list(item.values) for item in embed_response.embeddings]


@router.post("/save-screenshot")
async def save_screenshot_to_knowledge_base(
    request: Request,
    user_email: str = Form(...),
    subject: str = Form(...),
    note_title: str = Form(default=""),
    file: Optional[UploadFile] = File(default=None),
    image_base64: Optional[str] = Form(default=None),
    image_mime: Optional[str] = Form(default="image/png"),
):
    authed_email = require_auth_user(request, user_email)
    clean_subject = subject.strip()
    if not clean_subject:
        raise HTTPException(status_code=400, detail="subject is required.")

    image_bytes: Optional[bytes] = None
    content_type = (image_mime or "image/png").lower().strip()

    if file is not None:
        content_type = (file.content_type or content_type).lower().strip()
        image_bytes = await file.read()
    elif image_base64:
        if image_base64.startswith("data:") and ";base64," in image_base64:
            header, raw_b64 = image_base64.split(";base64,", 1)
            content_type = header.replace("data:", "").lower().strip()
        else:
            raw_b64 = image_base64.strip()
        try:
            image_bytes = base64.b64decode(raw_b64, validate=True)
        except Exception as exc:
            raise HTTPException(status_code=400, detail="Invalid pasted image base64 data.") from exc

    if not image_bytes:
        raise HTTPException(status_code=400, detail="No screenshot image data provided.")

    if content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported image type '{content_type}'. Use PNG, JPEG, or WebP.",
        )

    if len(image_bytes) > MAX_SCREENSHOT_BYTES:
        raise HTTPException(
            status_code=413,
            detail="Screenshot exceeds the 5 MB upload limit.",
        )

    try:
        extracted_markdown = extract_notes_from_screenshot(
            image_bytes=image_bytes,
            mime_type=content_type,
            subject=clean_subject,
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
    source_label = note_title.strip() or f"Screenshot Note ({timestamp_label})"
    formatted_document = f"## Source: {source_label}\n\n{extracted_markdown}"

    chunks = split_markdown_into_chunks(formatted_document)
    if not chunks:
        raise HTTPException(status_code=422, detail="Extracted note produced zero indexable chunks.")

    try:
        vectors = generate_embeddings(chunks)
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Gemini embedding generation failed: {str(exc)}",
        ) from exc

    rows_to_insert = [
        {
            "user_email": authed_email,
            "subject": clean_subject,
            "source": source_label,
            "content": chunk_text,
            "embedding": vector,
        }
        for chunk_text, vector in zip(chunks, vectors)
    ]

    try:
        supabase = get_supabase()
        supabase.table("veda_documents").insert(rows_to_insert).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to save screenshot chunks to Supabase: {str(exc)}",
        ) from exc

    return {
        "status": "saved",
        "source": source_label,
        "subject": clean_subject,
        "chunks_indexed": len(rows_to_insert),
        "extracted_preview": extracted_markdown[:240],
    }