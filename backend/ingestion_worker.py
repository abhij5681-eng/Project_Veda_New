import time
from datetime import datetime, timezone
from db_services import (
    get_supabase,
    process_raw_text,
    get_embedding,
    upload_to_supabase_storage,
)
from document_parser import extract_text_from_upload
from ai_services import extract_concepts

MAX_CHUNKS = 300


def _update_job(job_id: str, **fields) -> None:
    supabase = get_supabase()
    fields["updated_at"] = datetime.now(timezone.utc).isoformat()
    supabase.table("document_jobs").update(fields).eq("id", job_id).execute()


def _delete_ids_batched(supabase, table_name: str, ids: list, batch_size: int = 100) -> None:
    for i in range(0, len(ids), batch_size):
        supabase.table(table_name).delete().in_("id", ids[i : i + batch_size]).execute()


def run_background_ingestion(
    job_id: str,
    user_email: str,
    subject: str,
    filename: str,
    content_type: str,
    file_bytes: bytes,
) -> None:
    """Validates, extracts, embeds with non-destructive swap, stores original file, and maps concepts."""
    supabase = get_supabase()
    try:
        _update_job(job_id, status="processing", processed_chunks=0, error_message=None)

        # 1. Validate & extract text BEFORE uploading to storage
        extracted_text = extract_text_from_upload(
            file_bytes=file_bytes,
            filename=filename,
            content_type=content_type,
        )
        if not extracted_text or not extracted_text.strip():
            raise ValueError(f"No readable text could be extracted from '{filename}'.")

        chunks = process_raw_text(extracted_text)
        if len(chunks) > MAX_CHUNKS:
            raise ValueError(f"Document exceeds the {MAX_CHUNKS}-chunk indexing limit ({len(chunks)} chunks).")
        total = len(chunks)
        _update_job(job_id, total_chunks=total)

        # 2. Store original file only after validation and extraction succeed
        upload_to_supabase_storage(user_email, subject, filename, file_bytes)

        # 3. Non-destructive re-upload: snapshot old IDs, insert new chunks first, delete old only on success
        existing_res = (
            supabase.table("veda_documents")
            .select("id")
            .eq("user_email", user_email)
            .eq("subject", subject)
            .eq("source", filename)
            .execute()
        )
        old_ids = [row["id"] for row in (existing_res.data or []) if "id" in row]
        inserted_ids = []
        batch = []

        try:
            for idx, chunk in enumerate(chunks, start=1):
                embedding = get_embedding(chunk)
                batch.append({
                    "user_email": user_email,
                    "subject": subject,
                    "source": filename,
                    "content": chunk,
                    "embedding": embedding,
                })

                if len(batch) >= 10 or idx == total:
                    ins_res = supabase.table("veda_documents").insert(batch).execute()
                    inserted_ids.extend(
                        row["id"] for row in (ins_res.data or []) if "id" in row
                    )
                    batch.clear()
                    _update_job(job_id, processed_chunks=idx)
                    time.sleep(0.15)
        except Exception:
            if inserted_ids:
                try:
                    _delete_ids_batched(supabase, "veda_documents", inserted_ids)
                except Exception as cleanup_err:
                    print(f"[IngestionWorker] Rollback cleanup error for {filename}: {cleanup_err}")
            raise

        if old_ids:
            _delete_ids_batched(supabase, "veda_documents", old_ids)

        # 4. Extract & upsert syllabus concepts with SM-2 defaults into concept_mastery
        full_text = "\n".join(chunks)[:30000]
        concepts = extract_concepts(full_text)
        if concepts:
            now_iso = datetime.now(timezone.utc).isoformat()
            concept_rows = [
                {
                    "user_email": user_email,
                    "workspace_id": subject,
                    "concept_name": str(c).strip(),
                    "status": "Untested",
                    "correct_count": 0,
                    "total_attempts": 0,
                    "repetition_count": 0,
                    "ease_factor": 2.5,
                    "interval_days": 0,
                    "next_review_at": now_iso,
                    "updated_at": now_iso,
                }
                for c in concepts
                if str(c).strip()
            ]
            if concept_rows:
                supabase.table("concept_mastery").upsert(
                    concept_rows,
                    on_conflict="user_email,workspace_id,concept_name",
                    ignore_duplicates=True,
                ).execute()

        _update_job(job_id, status="completed", processed_chunks=total)

    except Exception as exc:
        print(f"[IngestionWorker] Job {job_id} failed for {filename}: {exc}")
        _update_job(job_id, status="failed", error_message=str(exc)[:300])
