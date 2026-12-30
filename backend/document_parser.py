import io
import os
import zipfile
from pypdf import PdfReader
from docx import Document
from pptx import Presentation
from google.genai import types
from llm_router import llm_router

SUPPORTED_EXTENSIONS = {".pdf", ".pptx", ".docx", ".txt", ".md", ".png", ".jpg", ".jpeg", ".webp"}

MAX_PDF_PAGES = 100
MAX_PPTX_SLIDES = 150
MAX_DOCX_PARAGRAPHS = 5000
MAX_DOCX_TABLES = 200
MAX_EXTRACTED_CHARS = 250_000

MAX_ZIP_ENTRIES = 500
MAX_ZIP_ENTRY_BYTES = 25 * 1024 * 1024        # 25 MB per file inside archive
MAX_ZIP_UNCOMPRESSED_BYTES = 50 * 1024 * 1024  # 50 MB total uncompressed
MAX_ZIP_RATIO = 100.0                          # Max uncompressed:compressed ratio


def _detect_image_mime(file_bytes: bytes) -> str | None:
    if file_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if file_bytes.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if len(file_bytes) >= 12 and file_bytes[:4] == b"RIFF" and file_bytes[8:12] == b"WEBP":
        return "image/webp"
    return None


def _validate_ooxml_zip(file_bytes: bytes, ext: str) -> None:
    if not file_bytes.startswith((b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")):
        raise ValueError(f"Invalid {ext} file signature (expected a valid Office ZIP archive).")

    try:
        zf = zipfile.ZipFile(io.BytesIO(file_bytes))
    except zipfile.BadZipFile:
        raise ValueError(f"Malformed or corrupted {ext} archive.")

    with zf:
        infos = zf.infolist()
        if not infos:
            raise ValueError(f"Empty {ext} archive.")
        if len(infos) > MAX_ZIP_ENTRIES:
            raise ValueError(
                f"{ext} archive contains too many entries ({len(infos)} > {MAX_ZIP_ENTRIES})."
            )

        total_uncompressed = 0
        names = set()
        for info in infos:
            if info.flag_bits & 0x1:
                raise ValueError(f"Encrypted {ext} archives are not supported.")
            if info.file_size > MAX_ZIP_ENTRY_BYTES:
                raise ValueError(f"Entry '{info.filename}' exceeds the uncompressed size limit.")
            total_uncompressed += info.file_size
            names.add(info.filename)

        if total_uncompressed > MAX_ZIP_UNCOMPRESSED_BYTES:
            raise ValueError(
                f"{ext} uncompressed size ({total_uncompressed:,} bytes) exceeds safety limit."
            )

        ratio = total_uncompressed / max(len(file_bytes), 1)
        if ratio > MAX_ZIP_RATIO:
            raise ValueError(
                f"{ext} compression ratio ({ratio:.1f}:1) exceeds safety limit ({MAX_ZIP_RATIO:.0f}:1)."
            )

        if "[Content_Types].xml" not in names:
            raise ValueError(f"Invalid {ext} structure: missing [Content_Types].xml.")
        if ext == ".docx" and "word/document.xml" not in names:
            raise ValueError("Invalid .docx structure: missing word/document.xml.")
        if ext == ".pptx" and "ppt/presentation.xml" not in names:
            raise ValueError("Invalid .pptx structure: missing ppt/presentation.xml.")


def validate_upload_bytes(file_bytes: bytes, filename: str, content_type: str = "") -> str:
    """
    Validates file extension, magic bytes, OOXML ZIP expansion bounds, and PDF page limit.
    Returns detected MIME type for images (or empty string for non-images).
    Raises ValueError with a safe, user-facing message on invalid files.
    """
    ext = os.path.splitext((filename or "").lower())[1]
    if ext not in SUPPORTED_EXTENSIONS:
        raise ValueError(
            f"Unsupported file format '{ext}'. Allowed formats: {', '.join(sorted(SUPPORTED_EXTENSIONS))}"
        )

    if not file_bytes:
        raise ValueError(f"Uploaded file '{filename}' is empty.")

    if ext == ".pdf":
        header = file_bytes.lstrip(b"\xef\xbb\xbf \t\r\n")
        if not header.startswith(b"%PDF-"):
            raise ValueError("Invalid PDF file signature (missing %PDF- header).")
        try:
            reader = PdfReader(io.BytesIO(file_bytes))
            page_count = len(reader.pages)
        except Exception:
            raise ValueError("Malformed or unreadable PDF file.")
        if page_count == 0:
            raise ValueError("PDF file contains no pages.")
        if page_count > MAX_PDF_PAGES:
            raise ValueError(f"PDF exceeds the {MAX_PDF_PAGES}-page limit ({page_count} pages).")
        return "application/pdf"

    if ext in {".docx", ".pptx"}:
        _validate_ooxml_zip(file_bytes, ext)
        return content_type or ""

    if ext in {".txt", ".md"}:
        if b"\x00" in file_bytes[:4096]:
            raise ValueError(f"Binary content is not allowed in {ext} files.")
        return "text/plain"

    if ext in {".png", ".jpg", ".jpeg", ".webp"}:
        detected = _detect_image_mime(file_bytes)
        if not detected:
            raise ValueError(f"Invalid image file signature for '{filename}'.")
        return detected

    return ""


def _truncate_text(text: str) -> str:
    if len(text) > MAX_EXTRACTED_CHARS:
        return text[:MAX_EXTRACTED_CHARS]
    return text


def _extract_pdf(file_bytes: bytes) -> str:
    try:
        reader = PdfReader(io.BytesIO(file_bytes))
    except Exception:
        raise ValueError("Malformed or unreadable PDF file.")

    if len(reader.pages) > MAX_PDF_PAGES:
        raise ValueError(f"PDF exceeds the {MAX_PDF_PAGES}-page limit ({len(reader.pages)} pages).")

    pages = []
    total_chars = 0
    for idx, page in enumerate(reader.pages, start=1):
        text = (page.extract_text() or "").strip()
        if text:
            block = f"[Page {idx}]\n{text}"
            pages.append(block)
            total_chars += len(block)
            if total_chars >= MAX_EXTRACTED_CHARS:
                break
    return _truncate_text("\n\n".join(pages))


def _extract_docx(file_bytes: bytes) -> str:
    try:
        doc = Document(io.BytesIO(file_bytes))
    except Exception:
        raise ValueError("Malformed or unreadable DOCX file.")

    blocks = []
    total_chars = 0

    for para in doc.paragraphs[:MAX_DOCX_PARAGRAPHS]:
        text = para.text.strip()
        if text:
            blocks.append(text)
            total_chars += len(text)
            if total_chars >= MAX_EXTRACTED_CHARS:
                return _truncate_text("\n\n".join(blocks))

    for table_idx, table in enumerate(doc.tables[:MAX_DOCX_TABLES], start=1):
        rows_text = []
        for row in table.rows:
            cells = [cell.text.strip().replace("\n", " ") for cell in row.cells]
            if any(cells):
                rows_text.append(" | ".join(cells))
        if rows_text:
            block = f"[Table {table_idx}]\n" + "\n".join(rows_text)
            blocks.append(block)
            total_chars += len(block)
            if total_chars >= MAX_EXTRACTED_CHARS:
                break

    return _truncate_text("\n\n".join(blocks))


def _extract_pptx(file_bytes: bytes) -> str:
    try:
        prs = Presentation(io.BytesIO(file_bytes))
    except Exception:
        raise ValueError("Malformed or unreadable PPTX file.")

    if len(prs.slides) > MAX_PPTX_SLIDES:
        raise ValueError(f"PPTX exceeds the {MAX_PPTX_SLIDES}-slide limit ({len(prs.slides)} slides).")

    slides_output = []
    total_chars = 0

    for idx, slide in enumerate(prs.slides, start=1):
        title_text = ""
        if slide.shapes.title and slide.shapes.title.text:
            title_text = slide.shapes.title.text.strip()

        header = f"[Slide {idx}: {title_text}]" if title_text else f"[Slide {idx}]"
        slide_parts = [header]

        for shape in slide.shapes:
            if shape == slide.shapes.title:
                continue

            if shape.has_text_frame:
                for para in shape.text_frame.paragraphs:
                    line = para.text.strip()
                    if line:
                        slide_parts.append(line)

            if shape.has_table:
                for row in shape.table.rows:
                    cells = [c.text.strip().replace("\n", " ") for c in row.cells]
                    if any(cells):
                        slide_parts.append(" | ".join(cells))

        if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
            notes = slide.notes_slide.notes_text_frame.text.strip()
            if notes:
                slide_parts.append(f"Speaker Notes: {notes}")

        if len(slide_parts) > 1:
            block = "\n".join(slide_parts)
            slides_output.append(block)
            total_chars += len(block)
            if total_chars >= MAX_EXTRACTED_CHARS:
                break

    return _truncate_text("\n\n".join(slides_output))


def _extract_image_with_gemini(file_bytes: bytes, mime_type: str, filename: str) -> str:
    """
    Uses modality='multimodal' so llm_router fails over strictly between
    Gemini Primary and Gemini Backup (never routing images to text-only Groq).
    """
    prompt = (
        "You are indexing an academic study image into a student's knowledge base. "
        "1) Transcribe all visible text, headings, labels, code, and mathematical equations accurately. "
        "2) If the image contains a diagram, flowchart, architecture, graph, or chart, explain its components, "
        "relationships, and key takeaways clearly so a student can study and be quizzed on it."
    )

    extracted = llm_router.generate_text(
        task_type="diagram_caption",
        user_prompt=prompt,
        contents=[
            types.Part.from_bytes(data=file_bytes, mime_type=mime_type),
            prompt,
        ],
        modality="multimodal",
    )
    if extracted:
        return _truncate_text(f"[Visual Study Material: {filename}]\n{extracted}")
    return ""


def extract_text_from_upload(file_bytes: bytes, filename: str, content_type: str = "") -> str:
    """
    Unified entry point for validating and parsing PDF, PPTX, DOCX, TXT, MD, and Image files
    into bounded text ready for chunking and pgvector embedding.
    """
    detected_mime = validate_upload_bytes(file_bytes, filename, content_type)
    ext = os.path.splitext((filename or "").lower())[1]

    if ext == ".pdf":
        return _extract_pdf(file_bytes)

    if ext == ".docx":
        return _extract_docx(file_bytes)

    if ext == ".pptx":
        return _extract_pptx(file_bytes)

    if ext in {".txt", ".md"}:
        return _truncate_text(file_bytes.decode("utf-8", errors="ignore").strip())

    if ext in {".png", ".jpg", ".jpeg", ".webp"}:
        return _extract_image_with_gemini(file_bytes, detected_mime, filename)

    return ""
