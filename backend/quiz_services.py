import json
import re
from typing import List, Optional, Dict
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel
from db_services import get_supabase, get_subject_text, get_embedding
from llm_router import llm_router
from security import require_auth_user
from datetime import datetime, timedelta, timezone

router = APIRouter(prefix="/api/quiz", tags=["Quiz"])


class UpdateMasteryRequest(BaseModel):
    concept_id: str
    is_correct: bool
    user_email: Optional[str] = None
    workspace_id: Optional[str] = None
    question_text: Optional[str] = None


class ProactiveQuizRequest(BaseModel):
    user_email: str
    workspace_id: str
    language: str = "English"
    recent_messages: Optional[List[Dict[str, str]]] = []


class QuizRequest(BaseModel):
    user_id: str
    workspace_id: str
    language: str = "English"


def _parse_iso(ts: Optional[str]) -> Optional[datetime]:
    if not ts:
        return None
    try:
        dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return None


def _is_concept_due(concept: dict, now_utc: datetime) -> bool:
    status = concept.get("status") or "Untested"
    if status == "Untested":
        return False
    if status == "Weak":
        return True
    next_rev = _parse_iso(concept.get("next_review_at"))
    return True if next_rev is None else next_rev <= now_utc


def _compute_sm2_schedule(concept: dict, is_correct: bool, now_utc: datetime) -> dict:
    attempts = (concept.get("total_attempts") or 0) + 1
    corrects = (concept.get("correct_count") or 0) + (1 if is_correct else 0)
    reps = concept.get("repetition_count") or 0
    ease = float(concept.get("ease_factor") or 2.5)
    prev_interval = concept.get("interval_days") or 0

    if is_correct:
        reps += 1
        if reps == 1:
            interval_days = 1
        elif reps == 2:
            interval_days = 6
        else:
            interval_days = max(6, round(prev_interval * ease))
        ease = min(3.0, round(ease + 0.1, 2))
        next_review_at = now_utc + timedelta(days=interval_days)
    else:
        reps = 0
        interval_days = 0
        ease = max(1.3, round(ease - 0.2, 2))
        next_review_at = now_utc + timedelta(hours=4)

    accuracy = corrects / attempts
    if attempts < 2:
        status = "Moderate" if is_correct else "Weak"
    elif accuracy >= 0.8 and reps >= 2:
        status = "Strong"
    elif accuracy >= 0.5 and is_correct:
        status = "Moderate"
    else:
        status = "Weak"

    return {
        "total_attempts": attempts,
        "correct_count": corrects,
        "repetition_count": reps,
        "ease_factor": ease,
        "interval_days": interval_days,
        "next_review_at": next_review_at.isoformat(),
        "status": status,
        "last_tested_at": now_utc.isoformat(),
        "updated_at": now_utc.isoformat(),
    }


def _parse_and_validate_mcq(raw_text: str, fallback_concept: str = "") -> dict:
    cleaned = raw_text.strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned).strip()

    data = json.loads(cleaned)
    if not isinstance(data, dict):
        raise ValueError("Quiz payload is not a JSON object")

    question = str(data.get("question") or "").strip()
    options = data.get("options")
    correct_answer = str(data.get("correct_answer") or "").strip()
    concept_tested = str(data.get("concept_tested") or fallback_concept).strip()

    if not question or not isinstance(options, list) or len(options) != 4 or not correct_answer:
        raise ValueError("Quiz JSON missing required question, 4 options, or correct_answer")

    cleaned_options = [str(opt).strip() for opt in options]
    if correct_answer not in cleaned_options:
        # Case-insensitive fallback match before rejecting
        matched = next((opt for opt in cleaned_options if opt.lower() == correct_answer.lower()), None)
        if not matched:
            raise ValueError("Quiz JSON correct_answer does not match any option")
        correct_answer = matched

    data["question"] = question
    data["options"] = cleaned_options
    data["correct_answer"] = correct_answer
    data["concept_tested"] = concept_tested
    return data


@router.get("/mastery")
def get_concept_mastery(user_email: str, workspace_id: str, http_request: Request):
    authed_email = require_auth_user(http_request, user_email)
    try:
        supabase = get_supabase()
        now_utc = datetime.now(timezone.utc)
        res = (
            supabase.table("concept_mastery")
            .select("*")
            .eq("user_email", authed_email)
            .eq("workspace_id", workspace_id)
            .execute()
        )

        concepts = res.data or []
        due_count = 0
        for c in concepts:
            due = _is_concept_due(c, now_utc)
            c["is_due"] = due
            if due:
                due_count += 1

        def _dashboard_sort_key(c: dict):
            status = c.get("status") or "Untested"
            if status == "Weak":
                bucket = 0
            elif c.get("is_due"):
                bucket = 1
            elif status == "Untested":
                bucket = 2
            else:
                bucket = 3
            return (bucket, c.get("next_review_at") or "")

        concepts.sort(key=_dashboard_sort_key)

        total_concepts = len(concepts)
        strong_count = sum(1 for c in concepts if c.get("status") == "Strong")
        moderate_count = sum(1 for c in concepts if c.get("status") == "Moderate")
        weak_count = sum(1 for c in concepts if c.get("status") == "Weak")
        untested_count = sum(1 for c in concepts if c.get("status") not in {"Strong", "Moderate", "Weak"})

        total_attempts = sum(c.get("total_attempts", 0) for c in concepts)
        total_correct = sum(c.get("correct_count", 0) for c in concepts)
        overall_accuracy = round((total_correct / total_attempts) * 100) if total_attempts > 0 else 0

        return {
            "status": "success",
            "summary": {
                "total_concepts": total_concepts,
                "strong": strong_count,
                "moderate": moderate_count,
                "weak": weak_count,
                "untested": untested_count,
                "due_for_review": due_count,
                "total_attempts": total_attempts,
                "total_correct": total_correct,
                "overall_accuracy": overall_accuracy,
            },
            "concepts": concepts,
        }
    except HTTPException:
        raise
    except Exception as e:
        print(f"Fetch Mastery Error: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to fetch mastery data: {str(e)}")


@router.post("/generate")
def generate_quiz_question(request: QuizRequest, http_request: Request):
    authed_email = require_auth_user(http_request, request.user_id)
    try:
        supabase = get_supabase()
        now_utc = datetime.now(timezone.utc)

        session_response = (
            supabase.table("quiz_sessions")
            .select("*")
            .eq("user_id", authed_email)
            .eq("workspace_id", request.workspace_id)
            .eq("is_active", True)
            .execute()
        )

        if not session_response.data:
            new_session = (
                supabase.table("quiz_sessions")
                .insert({"user_id": authed_email, "workspace_id": request.workspace_id})
                .execute()
            )
            session_data = new_session.data[0]
        else:
            session_data = session_response.data[0]

        session_id = session_data["id"]
        concepts_tested = session_data.get("concepts_tested", []) or []
        previous_questions = session_data.get("previous_questions", []) or []

        existing_concepts_res = (
            supabase.table("concept_mastery")
            .select("*")
            .eq("user_email", authed_email)
            .eq("workspace_id", request.workspace_id)
            .execute()
        )
        existing_concepts = existing_concepts_res.data or []
        recent_set = {c.strip().lower() for c in concepts_tested[-4:]}
        due_names = [
            c["concept_name"]
            for c in existing_concepts
            if _is_concept_due(c, now_utc) and c["concept_name"].strip().lower() not in recent_set
        ]
        existing_names = [c["concept_name"] for c in existing_concepts]

        rag_context = get_subject_text(request.workspace_id, authed_email)
        if not rag_context:
            raise HTTPException(status_code=400, detail="No study notes found in this workspace to generate a quiz.")

        if due_names:
            concept_hint = (
                f"Prioritize choosing `concept_tested` from these concepts due for spaced-repetition review: {due_names[:8]}. "
                f"All workspace concepts: {existing_names}."
            )
        elif existing_names:
            concept_hint = f"Choose `concept_tested` from this list of workspace concepts (avoiding {concepts_tested[-4:]} if others exist): {existing_names}."
        else:
            concept_hint = "Provide a concise 2-4 word concept name in English for `concept_tested`."

        system_prompt = f"""You are an expert educational tutor generating a multiple-choice quiz question grounded ONLY in the Grounded Syllabus Context for workspace "{request.workspace_id}".

Constraints:
1. Generate EXACTLY ONE brand-new multiple-choice question testing the source material.
2. DO NOT test any of these recently tested concepts unless all concepts are exhausted: {concepts_tested[-6:]}
3. STRICT ANTI-DUPLICATION: You MUST NOT repeat, paraphrase, or ask about the exact same fact/answer as ANY of these previous questions:
{json.dumps(previous_questions[-20:], ensure_ascii=False)}
4. Ask about a DIFFERENT detail, mechanism, comparison, or scenario from the Grounded Syllabus Context.
5. Provide exactly 4 options.
6. {concept_hint}
7. CRITICAL: The text for question, options, and correct_answer MUST be translated and written in {request.language}.

Return ONLY a raw JSON object matching this exact structure (keep dictionary keys in English):
{{
    "question": "The translated question text in {request.language}",
    "options": ["Option A", "Option B", "Option C", "Option D"],
    "correct_answer": "The exact string matching the correct option from options array",
    "concept_tested": "Concept name in English"
}}"""

        raw_text = llm_router.generate_text(
            task_type="manual_quiz",
            system_prompt=system_prompt,
            rag_chunks=[rag_context[:14000]],
            user_prompt=f"Generate one brand-new, non-duplicate multiple-choice question in {request.language} (attempt #{len(previous_questions) + 1}).",
            modality="text",
            json_mode=True,
        )

        quiz_data = _parse_and_validate_mcq(raw_text)

        tested_name = quiz_data["concept_tested"]
        matched_concept = next(
            (c for c in existing_concepts if c["concept_name"].strip().lower() == tested_name.lower()),
            None,
        )
        if matched_concept:
            quiz_data["concept_id"] = matched_concept["id"]
        elif tested_name:
            now_iso = now_utc.isoformat()
            inserted = (
                supabase.table("concept_mastery")
                .upsert(
                    {
                        "user_email": authed_email,
                        "workspace_id": request.workspace_id,
                        "concept_name": tested_name,
                        "status": "Untested",
                        "correct_count": 0,
                        "total_attempts": 0,
                        "repetition_count": 0,
                        "ease_factor": 2.5,
                        "interval_days": 0,
                        "next_review_at": now_iso,
                        "updated_at": now_iso,
                    },
                    on_conflict="user_email,workspace_id,concept_name",
                )
                .execute()
            )
            if inserted.data:
                quiz_data["concept_id"] = inserted.data[0]["id"]

        new_concepts = (concepts_tested + [tested_name])[-30:]
        new_questions = (previous_questions + [quiz_data["question"]])[-30:]

        supabase.table("quiz_sessions").update(
            {
                "concepts_tested": new_concepts,
                "previous_questions": new_questions,
            }
        ).eq("id", session_id).eq("user_id", authed_email).execute()

        return quiz_data

    except HTTPException:
        raise
    except Exception as e:
        print(f"Quiz Generation Error: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to generate quiz question: {str(e)}")


@router.post("/proactive")
def generate_proactive_question(request: ProactiveQuizRequest, http_request: Request):
    authed_email = require_auth_user(http_request, request.user_email)
    try:
        supabase = get_supabase()
        now_utc = datetime.now(timezone.utc)

        concept_res = (
            supabase.table("concept_mastery")
            .select("*")
            .eq("user_email", authed_email)
            .eq("workspace_id", request.workspace_id)
            .execute()
        )

        if not concept_res.data:
            return {"status": "skip", "message": "No concepts extracted yet."}

        session_response = (
            supabase.table("quiz_sessions")
            .select("*")
            .eq("user_id", authed_email)
            .eq("workspace_id", request.workspace_id)
            .eq("is_active", True)
            .execute()
        )

        if session_response.data:
            session_data = session_response.data[0]
            session_id = session_data["id"]
            concepts_tested = session_data.get("concepts_tested", []) or []
            previous_questions = session_data.get("previous_questions", []) or []
        else:
            inserted_session = (
                supabase.table("quiz_sessions")
                .insert({"user_id": authed_email, "workspace_id": request.workspace_id})
                .execute()
            )
            session_id = inserted_session.data[0]["id"]
            concepts_tested = []
            previous_questions = []

        recently_tested = {c.strip().lower() for c in concepts_tested[-2:]} if len(concept_res.data) > 1 else set()

        def _sm2_sort_key(c: dict):
            status = c.get("status") or "Untested"
            next_rev = _parse_iso(c.get("next_review_at")) or now_utc
            is_recent = 1 if c.get("concept_name", "").strip().lower() in recently_tested else 0
            if status == "Weak":
                bucket = 0
            elif status in ("Moderate", "Strong") and next_rev <= now_utc:
                bucket = 1
            elif status == "Untested":
                bucket = 2
            else:
                bucket = 3
            return (is_recent, bucket, next_rev)

        sorted_concepts = sorted(concept_res.data, key=_sm2_sort_key)
        target_concept = sorted_concepts[0]
        concept_name = target_concept["concept_name"]
        concept_status = target_concept.get("status") or "Untested"
        is_due_review = _is_concept_due(target_concept, now_utc) and concept_status in ("Moderate", "Strong")

        recent_user_turns = [
            msg.get("content", "").strip()
            for msg in (request.recent_messages or [])[-4:]
            if msg.get("role") == "user" and msg.get("content")
        ]
        if recent_user_turns:
            chat_topic = " ".join(recent_user_turns)[:400]
            rag_query = f"{concept_name}. Recent study discussion: {chat_topic}"
        else:
            rag_query = concept_name

        query_embedding = get_embedding(rag_query)
        docs_res = supabase.rpc(
            "match_veda_documents",
            {
                "query_embedding": query_embedding,
                "match_email": authed_email,
                "match_subject": request.workspace_id,
                "match_count": 3,
            },
        ).execute()

        if not docs_res.data:
            return {"status": "skip", "message": "Concept text not found in workspace documents."}

        rag_chunks = [doc["content"] for doc in docs_res.data]

        if concept_status == "Weak":
            difficulty_guidance = "The student previously struggled with this concept (Weak mastery). Ask a clear, foundational reinforcement question."
        elif is_due_review:
            difficulty_guidance = "This concept is due for spaced-repetition active recall before memory decays. Ask a crisp retention check question testing core understanding."
        elif concept_status == "Strong":
            difficulty_guidance = "The student already shows Strong mastery of this concept. Ask an applied or scenario-based conceptual question."
        else:
            difficulty_guidance = "Ask a clear, moderately challenging conceptual question."

        system_prompt = f"""You are an expert tutor creating a proactive check-in MCQ grounded ONLY in the Grounded Syllabus Context for workspace "{request.workspace_id}", focusing on '{concept_name}'.
{difficulty_guidance}

Constraints:
1. Generate EXACTLY ONE brand-new multiple-choice question strictly supported by the Grounded Syllabus Context.
2. DO NOT invent facts outside the Grounded Syllabus Context.
3. STRICT ANTI-DUPLICATION: You MUST NOT repeat, rephrase, or test the exact same fact/answer as ANY of these previously asked questions:
{json.dumps(previous_questions[-20:], ensure_ascii=False)}
4. Ask about a DIFFERENT facet, step, comparison, or consequence in the Grounded Syllabus Context.
5. Provide exactly 4 options.
6. CRITICAL: The question, options, and correct_answer MUST be written in {request.language}.

Return ONLY a raw JSON object matching this exact structure:
{{
    "question": "The translated question text in {request.language}",
    "options": ["Option A", "Option B", "Option C", "Option D"],
    "correct_answer": "The exact string matching the correct option",
    "concept_tested": "{concept_name}"
}}"""

        raw_text = llm_router.generate_text(
            task_type="proactive_quiz",
            system_prompt=system_prompt,
            rag_chunks=rag_chunks,
            user_prompt=f"Generate one brand-new, non-duplicate proactive MCQ for '{concept_name}' in {request.language} (question #{len(previous_questions) + 1}).",
            modality="text",
            json_mode=True,
        )

        quiz_data = _parse_and_validate_mcq(raw_text, fallback_concept=concept_name)

        new_concepts = (concepts_tested + [concept_name])[-30:]
        new_questions = (previous_questions + [quiz_data["question"]])[-30:]
        supabase.table("quiz_sessions").update(
            {
                "concepts_tested": new_concepts,
                "previous_questions": new_questions,
            }
        ).eq("id", session_id).eq("user_id", authed_email).execute()

        quiz_data["status"] = "success"
        quiz_data["concept_id"] = target_concept["id"]
        quiz_data["is_due_review"] = is_due_review
        return quiz_data

    except HTTPException:
        raise
    except Exception as e:
        print(f"Proactive Generation Error: {e}")
        return {"status": "error", "detail": str(e)}


@router.post("/update-mastery")
def update_concept_mastery(request: UpdateMasteryRequest, http_request: Request):
    authed_email = require_auth_user(http_request, request.user_email)
    try:
        supabase = get_supabase()
        now_utc = datetime.now(timezone.utc)

        query = (
            supabase.table("concept_mastery")
            .select("*")
            .eq("id", request.concept_id)
            .eq("user_email", authed_email)
        )
        if request.workspace_id:
            query = query.eq("workspace_id", request.workspace_id)

        res = query.limit(1).execute()
        if not res.data:
            raise HTTPException(status_code=404, detail="Concept not found in this workspace.")

        concept = res.data[0]
        resolved_workspace = concept.get("workspace_id") or request.workspace_id

        sm2_update = _compute_sm2_schedule(concept, request.is_correct, now_utc)
        (
            supabase.table("concept_mastery")
            .update(sm2_update)
            .eq("id", request.concept_id)
            .eq("user_email", authed_email)
            .eq("workspace_id", resolved_workspace)
            .execute()
        )

        if resolved_workspace and request.question_text:
            session_res = (
                supabase.table("quiz_sessions")
                .select("*")
                .eq("user_id", authed_email)
                .eq("workspace_id", resolved_workspace)
                .eq("is_active", True)
                .execute()
            )
            if session_res.data:
                session_data = session_res.data[0]
                prev_qs = session_data.get("previous_questions", []) or []
                if request.question_text not in prev_qs:
                    supabase.table("quiz_sessions").update(
                        {"previous_questions": (prev_qs + [request.question_text])[-30:]}
                    ).eq("id", session_data["id"]).eq("user_id", authed_email).execute()

        return {
            "status": "success",
            "new_level": sm2_update["status"],
            "next_review_at": sm2_update["next_review_at"],
            "interval_days": sm2_update["interval_days"],
        }

    except HTTPException:
        raise
    except Exception as e:
        print(f"Mastery Update Error: {e}")
        return {"status": "error", "detail": str(e)}
