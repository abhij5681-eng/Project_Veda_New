import io
import os
from pypdf import PdfReader
from docx import Document
from pptx import Presentation
from google import genai
from google.genai import types

# Initialize Gemini client using your existing environment variable
client = genai.Client(api_key=os.environ.get("GEMINI_API_KEY"))

SUPPORTED_EXTENSIONS = {".pdf", ".pptx", ".docx", ".txt", ".md", ".png", ".jpg", ".jpeg", ".webp"}
VISION_MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash"]


def _extract_pdf(file_bytes: bytes) -> str:
    reader = PdfReader(io.BytesIO(file_bytes))
    pages = []
    for idx, page in enumerate(reader.pages, start=1):
        text = (page.extract_text() or "").strip()
        if text:
            pages.append(f"[Page {idx}]\n{text}")
    return "\n\n".join(pages)


def _extract_docx(file_bytes: bytes) -> str:
    doc = Document(io.BytesIO(file_bytes))
    blocks = []

    for para in doc.paragraphs:
        text = para.text.strip()
        if text:
            blocks.append(text)

    for table_idx, table in enumerate(doc.tables, start=1):
        rows_text = []
        for row in table.rows:
            cells = [cell.text.strip().replace("\n", " ") for cell in row.cells]
            if any(cells):
                rows_text.append(" | ".join(cells))
        if rows_text:
            blocks.append(f"[Table {table_idx}]\n" + "\n".join(rows_text))

    return "\n\n".join(blocks)


def _extract_pptx(file_bytes: bytes) -> str:
    prs = Presentation(io.BytesIO(file_bytes))
    slides_output = []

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
            slides_output.append("\n".join(slide_parts))

    return "\n\n".join(slides_output)


def _extract_image_with_gemini(file_bytes: bytes, mime_type: str, filename: str) -> str:
    prompt = (
        "You are indexing an academic study image into a student's knowledge base. "
        "1) Transcribe all visible text, headings, labels, code, and mathematical equations accurately. "
        "2) If the image contains a diagram, flowchart, architecture, graph, or chart, explain its components, "
        "relationships, and key takeaways clearly so a student can study and be quizzed on it."
    )

    last_error = None
    for model_name in VISION_MODELS:
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=[
                    types.Part.from_bytes(data=file_bytes, mime_type=mime_type),
                    prompt,
                ],
            )
            extracted = (response.text or "").strip()
            if extracted:
                return f"[Visual Study Material: {filename}]\n{extracted}"
        except Exception as e:
            print(f"Vision extraction failed on {model_name}, trying next fallback: {e}")
            last_error = e

    if last_error:
        raise last_error
    return ""


def extract_text_from_upload(file_bytes: bytes, filename: str, content_type: str = "") -> str:
    """
    Unified entry point for parsing PDF, PPTX, DOCX, TXT, MD, and Image files
    into clean text ready for chunking and pgvector embedding.
    """
    ext = os.path.splitext(filename.lower())[1]

    if ext not in SUPPORTED_EXTENSIONS:
        raise ValueError(
            f"Unsupported file format '{ext}'. Allowed formats: {', '.join(sorted(SUPPORTED_EXTENSIONS))}"
        )

    if ext == ".pdf":
        return _extract_pdf(file_bytes)

    if ext == ".docx":
        return _extract_docx(file_bytes)

    if ext == ".pptx":
        return _extract_pptx(file_bytes)

    if ext in {".txt", ".md"}:
        return file_bytes.decode("utf-8", errors="ignore").strip()

    if ext in {".png", ".jpg", ".jpeg", ".webp"}:
        mime_map = {
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".webp": "image/webp",
        }
        mime_type = content_type if content_type.startswith("image/") else mime_map[ext]
        return _extract_image_with_gemini(file_bytes, mime_type, filename)

    return ""