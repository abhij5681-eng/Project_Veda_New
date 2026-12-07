import json
from typing import List, Optional, Dict
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from db_services import get_supabase, get_subject_text, get_embedding
from llm_router import llm_router
from datetime import datetime, timezone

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


def _parse_and_validate_mcq(raw_text: str, fallback_concept: str = "") -> dict:
    cleaned = raw_text.strip()
    if cleaned.startswith("```json"):
        cleaned = cleaned[7:-3].strip()
    elif cleaned.startswith("```"):
        cleaned = cleaned[3:-3].strip()

    data = json.loads(cleaned)
    if not isinstance(data, dict):
        raise ValueError("Quiz payload is not a JSON object")

    question = str(data.get("question") or "").strip()
    options = data.get("options")
    correct_answer = str(data.get("correct_answer") or "").strip()
    concept_tested = str(data.get("concept_tested") or fallback_concept).strip()

    if not question or not isinstance(options, list) or len(options) != 4 or not correct_answer:
        raise ValueError("Quiz JSON missing required question, 4 options, or correct_answer")

    data["question"] = question
    data["options"] = [str(opt).strip() for opt in options]
    data["correct_answer"] = correct_answer
    data["concept_tested"] = concept_tested
    return data


@router.get("/mastery")
async def get_concept_mastery(user_email: str, workspace_id: str):
    """Fetches per-concept mastery stats and overall summary for the Learner Dashboard."""
    try:
        supabase = get_supabase()
        res = (
            supabase.table("concept_mastery")
            .select("*")
            .eq("user_email", user_email)
            .eq("workspace_id", workspace_id)
            .order("last_tested_at", desc=True, nullsfirst=False)
            .execute()
        )

        concepts = res.data or []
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
                "total_attempts": total_attempts,
                "total_correct": total_correct,
                "overall_accuracy": overall_accuracy,
            },
            "concepts": concepts,
        }
    except Exception as e:
        print(f"Fetch Mastery Error: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to fetch mastery data: {str(e)}")


@router.post("/generate")
async def generate_quiz_question(request: QuizRequest):
    try:
        supabase = get_supabase()

        # 1. Fetch or Create Active Quiz Session
        session_response = (
            supabase.table("quiz_sessions")
            .select("*")
            .eq("user_id", request.user_id)
            .eq("workspace_id", request.workspace_id)
            .eq("is_active", True)
            .execute()
        )

        if not session_response.data:
            new_session = (
                supabase.table("quiz_sessions")
                .insert({"user_id": request.user_id, "workspace_id": request.workspace_id})
                .execute()
            )
            session_data = new_session.data[0]
        else:
            session_data = session_response.data[0]

        session_id = session_data["id"]
        concepts_tested = session_data.get("concepts_tested", []) or []
        previous_questions = session_data.get("previous_questions", []) or []

        # 2. Fetch existing workspace concepts so questions map directly to Dashboard concepts
        existing_concepts_res = (
            supabase.table("concept_mastery")
            .select("*")
            .eq("user_email", request.user_id)
            .eq("workspace_id", request.workspace_id)
            .execute()
        )
        existing_concepts = existing_concepts_res.data or []
        existing_names = [c["concept_name"] for c in existing_concepts]

        # 3. Retrieve Subject Context from Notes
        rag_context = get_subject_text(request.workspace_id, request.user_id)
        if not rag_context:
            raise HTTPException(status_code=400, detail="No study notes found in this workspace to generate a quiz.")

        # 4. Construct Strict JSON Prompt with Priority-Preserving RAG Chunks
        concept_hint = (
            f"Choose `concept_tested` from this list of workspace concepts if applicable: {existing_names}. Otherwise provide a concise 2-4 word concept name in English."
            if existing_names
            else "Provide a concise 2-4 word concept name in English for `concept_tested`."
        )

        system_prompt = f"""You are an expert educational tutor generating a multiple-choice quiz question grounded ONLY in the Grounded Syllabus Context for workspace "{request.workspace_id}".

Constraints:
1. Generate EXACTLY ONE multiple-choice question testing the source material.
2. DO NOT test any of these previously tested concepts: {concepts_tested[-15:]}
3. DO NOT repeat or substantially rephrase any of these previous questions: {previous_questions[-15:]}
4. Provide exactly 4 options.
5. {concept_hint}
6. CRITICAL: The text for question, options, and correct_answer MUST be translated and written in {request.language}.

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
            user_prompt=f"Generate one non-duplicate multiple-choice question in {request.language}.",
            modality="text",
            json_mode=True,
        )

        # Validate schema BEFORE updating concept_mastery or quiz_sessions (atomic consistency)
        quiz_data = _parse_and_validate_mcq(raw_text)

        # 5. Resolve or Create concept_id in concept_mastery
        tested_name = quiz_data["concept_tested"]
        matched_concept = next(
            (c for c in existing_concepts if c["concept_name"].strip().lower() == tested_name.lower()),
            None,
        )
        if matched_concept:
            quiz_data["concept_id"] = matched_concept["id"]
        elif tested_name:
            now_iso = datetime.now(timezone.utc).isoformat()
            inserted = (
                supabase.table("concept_mastery")
                .upsert(
                    {
                        "user_email": request.user_id,
                        "workspace_id": request.workspace_id,
                        "concept_name": tested_name,
                        "status": "Untested",
                        "correct_count": 0,
                        "total_attempts": 0,
                        "updated_at": now_iso,
                    },
                    on_conflict="user_email,workspace_id,concept_name",
                )
                .execute()
            )
            if inserted.data:
                quiz_data["concept_id"] = inserted.data[0]["id"]

        # 6. Persist anti-duplicate session state only after full validation succeeds
        new_concepts = concepts_tested + [tested_name]
        new_questions = previous_questions + [quiz_data["question"]]

        supabase.table("quiz_sessions").update(
            {
                "concepts_tested": new_concepts,
                "previous_questions": new_questions,
            }
        ).eq("id", session_id).execute()

        return quiz_data

    except HTTPException:
        raise
    except Exception as e:
        print(f"Quiz Generation Error: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to generate quiz question: {str(e)}")


@router.post("/proactive")
async def generate_proactive_question(request: ProactiveQuizRequest):
    try:
        supabase = get_supabase()

        concept_res = (
            supabase.table("concept_mastery")
            .select("*")
            .eq("user_email", request.user_email)
            .eq("workspace_id", request.workspace_id)
            .order("last_tested_at", desc=False, nullsfirst=True)
            .execute()
        )

        if not concept_res.data:
            return {"status": "skip", "message": "No concepts extracted yet."}

        priority_rank = {"Weak": 0, "Untested": 1, "Moderate": 2, "Strong": 3}
        sorted_concepts = sorted(
            concept_res.data,
            key=lambda c: priority_rank.get(c.get("status") or "Untested", 1),
        )
        target_concept = sorted_concepts[0]
        concept_name = target_concept["concept_name"]
        concept_status = target_concept.get("status") or "Untested"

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
                "match_email": request.user_email,
                "match_subject": request.workspace_id,
                "match_count": 3,
            },
        ).execute()

        if not docs_res.data:
            return {"status": "skip", "message": "Concept text not found in workspace documents."}

        rag_chunks = [doc["content"] for doc in docs_res.data]

        session_response = (
            supabase.table("quiz_sessions")
            .select("*")
            .eq("user_id", request.user_email)
            .eq("workspace_id", request.workspace_id)
            .eq("is_active", True)
            .execute()
        )

        previous_questions = []
        if session_response.data:
            previous_questions = session_response.data[0].get("previous_questions", []) or []
        else:
            supabase.table("quiz_sessions").insert(
                {"user_id": request.user_email, "workspace_id": request.workspace_id}
            ).execute()

        difficulty_guidance = (
            "The student previously struggled with this concept (Weak mastery). Ask a clear, foundational reinforcement question."
            if concept_status == "Weak"
            else "The student already shows Strong mastery of this concept. Ask an applied or scenario-based conceptual question."
            if concept_status == "Strong"
            else "Ask a clear, moderately challenging conceptual question."
        )

        system_prompt = f"""You are an expert tutor creating a proactive check-in MCQ grounded ONLY in the Grounded Syllabus Context for workspace "{request.workspace_id}", focusing on '{concept_name}'.
{difficulty_guidance}

Constraints:
1. Generate EXACTLY ONE multiple-choice question strictly supported by the Grounded Syllabus Context.
2. DO NOT invent facts outside the Grounded Syllabus Context.
3. DO NOT test, repeat, or substantially rephrase ANY of these previously asked questions: {previous_questions[-15:]}
4. Provide exactly 4 options.
5. CRITICAL: The question, options, and correct_answer MUST be written in {request.language}.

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
            user_prompt=f"Generate one proactive concept check MCQ for '{concept_name}' in {request.language}.",
            modality="text",
            json_mode=True,
        )

        quiz_data = _parse_and_validate_mcq(raw_text, fallback_concept=concept_name)
        quiz_data["status"] = "success"
        quiz_data["concept_id"] = target_concept["id"]
        return quiz_data

    except Exception as e:
        print(f"Proactive Generation Error: {e}")
        return {"status": "error", "detail": str(e)}


@router.post("/update-mastery")
async def update_concept_mastery(request: UpdateMasteryRequest):
    try:
        supabase = get_supabase()

        res = supabase.table("concept_mastery").select("*").eq("id", request.concept_id).execute()
        if not res.data:
            return {"status": "error", "message": "Concept not found"}

        concept = res.data[0]
        attempts = concept["total_attempts"] + 1
        corrects = concept["correct_count"] + (1 if request.is_correct else 0)

        accuracy = corrects / attempts
        if attempts < 2:
            status = "Moderate" if request.is_correct else "Weak"
        elif accuracy >= 0.8:
            status = "Strong"
        elif accuracy >= 0.5:
            status = "Moderate"
        else:
            status = "Weak"

        now_iso = datetime.now(timezone.utc).isoformat()
        supabase.table("concept_mastery").update(
            {
                "total_attempts": attempts,
                "correct_count": corrects,
                "status": status,
                "last_tested_at": now_iso,
                "updated_at": now_iso,
            }
        ).eq("id", request.concept_id).execute()

        if request.user_email and request.workspace_id and request.question_text:
            session_res = (
                supabase.table("quiz_sessions")
                .select("*")
                .eq("user_id", request.user_email)
                .eq("workspace_id", request.workspace_id)
                .eq("is_active", True)
                .execute()
            )
            if session_res.data:
                session_data = session_res.data[0]
                prev_qs = session_data.get("previous_questions", []) or []
                if request.question_text not in prev_qs:
                    supabase.table("quiz_sessions").update(
                        {"previous_questions": prev_qs + [request.question_text]}
                    ).eq("id", session_data["id"]).execute()

        return {"status": "success", "new_level": status}

    except Exception as e:
        print(f"Mastery Update Error: {e}")
        return {"status": "error", "detail": str(e)}