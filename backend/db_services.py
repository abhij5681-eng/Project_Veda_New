import os
import io
import threading
import PyPDF2
from supabase import create_client, Client
from google import genai
from google.genai import types

_thread_local = threading.local()


def get_embedding(text: str):
    """Generates 384-d embeddings with automatic Primary -> Backup Gemini key failover."""
    keys = [
        k.strip()
        for k in [os.getenv("GEMINI_API_KEY", ""), os.getenv("GEMINI_API_KEY_BACKUP", "")]
        if k and k.strip()
    ]
    last_err = None
    for api_key in keys:
        try:
            client = genai.Client(api_key=api_key)
            response = client.models.embed_content(
                model="gemini-embedding-001",
                contents=text,
                config=types.EmbedContentConfig(output_dimensionality=384),
            )
            return response.embeddings[0].values
        except Exception as e:
            last_err = e
            continue
    raise last_err or RuntimeError("No valid Gemini API key configured for embeddings.")


def get_supabase() -> Client:
    """Returns a thread-local Supabase client to avoid cross-thread socket collisions."""
    client = getattr(_thread_local, "supabase_client", None)
    if client is None:
        url = os.environ.get("SUPABASE_URL")
        key = os.environ.get("SUPABASE_KEY")
        if not url or not key:
            raise RuntimeError("SUPABASE_URL and SUPABASE_KEY must be set.")
        client = create_client(url, key)
        _thread_local.supabase_client = client
    return client


def process_pdf(file_bytes):
    """Extracts text from PDF bytes and splits it into manageable chunks."""
    reader = PyPDF2.PdfReader(io.BytesIO(file_bytes))
    text = ""
    for page in reader.pages:
        page_text = page.extract_text()
        if page_text:
            text += page_text + "\n"

    chunk_size = 1000
    chunks = [text[i:i + chunk_size] for i in range(0, len(text), chunk_size)]
    return chunks


def process_raw_text(data):
    """Splits either a decoded string or raw UTF-8 bytes into overlapping chunks."""
    if isinstance(data, bytes):
        text = data.decode('utf-8', errors='ignore')
    else:
        text = str(data)

    chunk_size = 1000
    overlap = 150
    chunks = []
    start = 0
    while start < len(text):
        end = start + chunk_size
        chunk = text[start:end].strip()
        if chunk:
            chunks.append(chunk)
        start += chunk_size - overlap
    return chunks


def upload_to_supabase_storage(user_email, subject_name, filename, file_bytes):
    """Uploads the raw file to Supabase Storage."""
    supabase = get_supabase()
    folder_path = f"{user_email}/{subject_name}/{filename}"
    try:
        supabase.storage.from_("veda_pdfs").upload(
            file=file_bytes,
            path=folder_path,
            file_options={"content-type": "application/octet-stream"}
        )
    except Exception as e:
        print(f"Storage upload note (file might already exist): {e}")


def delete_workspace(subject_name, user_email):
    """Wipes the workspace completely from Supabase (Vectors, Storage, and History)."""
    supabase = get_supabase()
    try:
        supabase.table("veda_documents").delete().eq("user_email", user_email).eq("subject", subject_name).execute()
    except Exception as e:
        print(f"Error deleting vector records: {e}")

    if supabase:
        try:
            supabase.table("chat_history").delete().eq("email", user_email).eq("subject", subject_name).execute()
        except Exception as e:
            print(f"Error deleting chat history: {e}")

        try:
            folder_path = f"{user_email}/{subject_name}"
            files_res = supabase.storage.from_("veda_pdfs").list(folder_path)
            if files_res:
                file_paths = [f"{folder_path}/{file['name']}" for file in files_res]
                supabase.storage.from_("veda_pdfs").remove(file_paths)
        except Exception as e:
            print(f"Error deleting storage files: {e}")


def replace_chat_history(user_email, subject, messages):
    """Used for the 'Edit Message' time-machine feature (atomic RPC)."""
    supabase = get_supabase()
    if supabase:
        try:
            cleaned_messages = [
                {"role": m["role"], "content": m["content"]}
                for m in (messages or [])
            ]
            supabase.rpc(
                "replace_chat_history",
                {
                    "p_email": user_email,
                    "p_subject": subject,
                    "p_messages": cleaned_messages,
                },
            ).execute()
        except Exception as e:
            print(f"Error replacing chat history: {e}")


def get_inventory(user_email: str) -> dict:
    supabase = get_supabase()
    inventory = {}

    # 1. Load workspaces & files from uploaded documents
    docs_res = (
        supabase.table("veda_documents")
        .select("subject, source")
        .eq("user_email", user_email)
        .execute()
    )
    for row in (docs_res.data or []):
        sub = row.get("subject")
        src = row.get("source")
        if not sub:
            continue
        inventory.setdefault(sub, [])
        if src and src not in inventory[sub]:
            inventory[sub].append(src)

    # 2. Also include workspaces that have chat history (e.g., screenshot-only chats)
    chat_res = (
        supabase.table("chat_history")
        .select("subject")
        .eq("email", user_email)
        .execute()
    )
    for row in (chat_res.data or []):
        sub = row.get("subject")
        if sub and sub not in inventory:
            inventory[sub] = []

    return inventory


def load_chat_history(user_email: str, subject: str, limit: int = 50):
    """Fetches the most recent chat history from Supabase in chronological order."""
    supabase = get_supabase()
    response = (
        supabase.table("chat_history")
        .select("id, role, content, created_at")
        .eq("email", user_email)
        .eq("subject", subject)
        .order("id", desc=True)
        .limit(limit)
        .execute()
    )
    rows = response.data or []
    rows.reverse()
    return rows


def save_chat_message(user_email, subject, role, content):
    """Saves a single message turn to Supabase."""
    supabase = get_supabase()
    try:
        supabase.table("chat_history").insert({
            "email": user_email,
            "subject": subject,
            "role": role,
            "content": content
        }).execute()
    except Exception as e:
        print(f"Error saving chat message: {e}")


def get_subject_text(subject, user_email):
    """Retrieves all text for a subject (used for Quiz/Study Guide generation)."""
    supabase = get_supabase()
    try:
        response = supabase.table("veda_documents").select("content").eq("user_email", user_email).eq("subject", subject).execute()
        text = ""
        if response.data:
            for row in response.data:
                text += row['content'] + "\n"
        return text
    except Exception as e:
        print(f"Error getting subject text: {e}")
        return ""


def delete_file(user_email, subject_name, filename):
    """Deletes a specific file's vectors and removes it from Supabase storage."""
    supabase = get_supabase()

    # 1. Delete only the vectors associated with this specific file
    try:
        supabase.table("veda_documents").delete().eq("user_email", user_email).eq("subject", subject_name).eq("source", filename).execute()
    except Exception as e:
        print(f"Error deleting file vectors: {e}")

    # 2. Delete the actual file from the Supabase storage bucket
    if supabase:
        try:
            file_path = f"{user_email}/{subject_name}/{filename}"
            supabase.storage.from_("veda_pdfs").remove([file_path])
        except Exception as e:
            print(f"Error deleting storage file: {e}")
