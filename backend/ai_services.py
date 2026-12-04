import os
import json
from datetime import datetime, timezone
from google import genai
from google.genai import types
from db_services import get_supabase, get_embedding, get_subject_text

client = genai.Client(
    api_key=os.environ.get("GEMINI_API_KEY")
)


def generate_with_failover_stream(prompt):
    response = client.models.generate_content_stream(
        model='gemini-3.5-flash-lite',
        contents=prompt
    )
    for chunk in response:
        if chunk.text:
            yield chunk.text


def _ensure_workspace_concepts(user_email: str, workspace_id: str) -> list:
    """Fetches concept_mastery rows; auto-backfills from veda_documents if notes exist but concepts are empty."""
    supabase = get_supabase()
    try:
        res = (
            supabase.table("concept_mastery")
            .select("concept_name, status, correct_count, total_attempts")
            .eq("user_email", user_email)
            .eq("workspace_id", workspace_id)
            .execute()
        )
        rows = res.data or []
        if rows:
            return rows

        # Auto-backfill if notes exist in veda_documents but concept_mastery has 0 rows
        existing_text = get_subject_text(workspace_id, user_email)
        if existing_text and existing_text.strip():
            concepts = extract_concepts(existing_text)
            if concepts:
                now_iso = datetime.now(timezone.utc).isoformat()
                concept_rows = [
                    {
                        "user_email": user_email,
                        "workspace_id": workspace_id,
                        "concept_name": str(c).strip(),
                        "status": "Untested",
                        "correct_count": 0,
                        "total_attempts": 0,
                        "updated_at": now_iso
                    }
                    for c in concepts if str(c).strip()
                ]
                if concept_rows:
                    supabase.table("concept_mastery").upsert(
                        concept_rows,
                        on_conflict="user_email,workspace_id,concept_name",
                        ignore_duplicates=True
                    ).execute()
                    refreshed = (
                        supabase.table("concept_mastery")
                        .select("concept_name, status, correct_count, total_attempts")
                        .eq("user_email", user_email)
                        .eq("workspace_id", workspace_id)
                        .execute()
                    )
                    return refreshed.data or []
    except Exception as e:
        print(f"Mastery profile lookup/backfill error: {e}")

    return []


def get_learner_mastery_profile(user_email: str, workspace_id: str) -> dict:
    """Fetches and structures the student's concept_mastery state for adaptive tutoring."""
    rows = _ensure_workspace_concepts(user_email, workspace_id)

    weak, moderate, strong, untested = [], [], [], []
    total_correct = 0
    total_attempts = 0

    for r in rows:
        name = (r.get("concept_name") or "").replace("_", " ").strip()
        if not name:
            continue
        status = r.get("status") or "Untested"
        correct = r.get("correct_count") or 0
        attempts = r.get("total_attempts") or 0
        total_correct += correct
        total_attempts += attempts

        if status == "Weak":
            weak.append(name)
        elif status == "Moderate":
            moderate.append(name)
        elif status == "Strong":
            strong.append(name)
        else:
            untested.append(name)

    overall_accuracy = round((total_correct / total_attempts) * 100) if total_attempts > 0 else 0

    return {
        "has_concepts": len(rows) > 0,
        "has_assessments": total_attempts > 0,
        "overall_accuracy": overall_accuracy,
        "weak": weak[:10],
        "moderate": moderate[:5],
        "strong": strong[:10],
        "untested": untested[:10],
        "total_concepts": len(rows),
    }


def _build_adaptive_pedagogy_block(profile: dict) -> str:
    """Creates capped, edge-case-safe pedagogical adaptation instructions for Gemini."""
    if not profile["has_concepts"] or not profile["has_assessments"]:
        return """
    ADAPTIVE PEDAGOGY PROFILE (BASELINE / NEW LEARNER):
- No prior quiz performance data exists yet for this workspace.
- Use BALANCED GUIDED MODE: give clear, well-structured explanations grounded strictly in the notes, establish foundational intuition first, and end with one helpful next-step suggestion or gentle comprehension question.
    """

    weak_str = ", ".join(profile["weak"]) if profile["weak"] else "None"
    mod_str = ", ".join(profile["moderate"]) if profile["moderate"] else "None"
    strong_str = ", ".join(profile["strong"]) if profile["strong"] else "None"

    return f"""
    ADAPTIVE PEDAGOGY PROFILE (LIVE LEARNER STATE):
- Overall Workspace Accuracy: {profile['overall_accuracy']}%
- Weak Concepts (Needs Scaffolding): {weak_str}
- Moderate Concepts (Developing): {mod_str}
- Strong Concepts (Mastered): {strong_str}

    ADAPTIVE TEACHING RULES:
1. If the student's question touches any WEAK concept, switch to SCAFFOLDING MODE for that concept: break it down step-by-step from first principles, use simple analogies grounded in the notes, avoid sudden jargon jumps, and end with a gentle 1-line check-for-understanding question.
2. If the student's question touches any STRONG concept, switch to MASTERY / SOCRATIC MODE for that concept: skip basic textbook definitions, focus on edge cases, system trade-offs, or deeper connections present in the notes, and pose an applied follow-up challenge.
3. If a question compares a Weak concept and a Strong concept, scaffold the Weak part while keeping the Strong part concise.
4. STRICT RAG GROUNDING: Adapt ONLY your pedagogical depth, pacing, and follow-up style. Every factual claim, rule, and example MUST come strictly from the Textbook Context below.
    """


def build_proactive_workspace_nudge(user_email: str, workspace_id: str, language: str = "English") -> dict:
    """Builds a context-aware proactive welcome/study nudge based on workspace files and concept_mastery."""
    try:
        supabase = get_supabase()
        docs_res = (
            supabase.table("veda_documents")
            .select("source")
            .eq("user_email", user_email)
            .eq("subject", workspace_id)
            .limit(20)
            .execute()
        )
        sources = sorted({row["source"] for row in (docs_res.data or []) if row.get("source")})
    except Exception as e:
        print(f"Nudge document check error: {e}")
        sources = []

    if not sources:
        return {
            "status": "empty",
            "mode": "onboarding",
            "title": f"Welcome to {workspace_id}",
            "message": "Upload your lecture notes, slides, or diagrams in the sidebar so I can map your concepts and build a personalized study plan.",
            "actions": []
        }

    profile = get_learner_mastery_profile(user_email, workspace_id)

    # Guard: Notes exist, but concept extraction has not produced items yet
    if not profile["has_concepts"]:
        return {
            "status": "ready",
            "mode": "exploration",
            "title": f"Notes Ready in {workspace_id}",
            "message": f"I've indexed {len(sources)} file(s) in {workspace_id}. Ask any question below, generate an adaptive study guide, or take a quick baseline quiz.",
            "actions": [
                {
                    "id": "diagnostic_quiz",
                    "label": "Quick Baseline Check",
                    "type": "quiz"
                },
                {
                    "id": "study_guide",
                    "label": "Generate Study Guide",
                    "type": "study_guide"
                }
            ]
        }

    # Case 1: Student has Weak concepts -> Proactive Remediation Nudge
    if profile["weak"]:
        focus_concept = profile["weak"][0]
        secondary = f" and {profile['weak'][1]}" if len(profile["weak"]) > 1 else ""
        return {
            "status": "ready",
            "mode": "remediation",
            "focus_concept": focus_concept,
            "title": f"Priority Focus: {focus_concept.title()}",
            "message": f"You're at {profile['overall_accuracy']}% overall accuracy in {workspace_id}. Let's strengthen {focus_concept}{secondary} with a quick step-by-step breakdown or targeted practice check.",
            "actions": [
                {
                    "id": "scaffold_weak",
                    "label": f"Explain {focus_concept.title()} Step-by-Step",
                    "type": "prompt",
                    "prompt": f"Can you walk me through {focus_concept} step-by-step using simple examples from my notes, and then test my understanding?"
                },
                {
                    "id": "quiz_priority",
                    "label": "Practice Weak Concepts",
                    "type": "quiz"
                }
            ]
        }

    # Case 2: Student has Moderate or Untested concepts -> Guided Exploration / Diagnostic Nudge
    if profile["moderate"] or profile["untested"]:
        topic_pool = profile["moderate"] + profile["untested"]
        top_topics = topic_pool[:3]
        first_topic = top_topics[0]
        topics_preview = ", ".join(t.title() for t in top_topics)
        return {
            "status": "ready",
            "mode": "exploration",
            "focus_concept": first_topic,
            "title": "Ready to Study Your Notes",
            "message": f"I've indexed {len(sources)} file(s) covering {topics_preview}. Would you like a guided walkthrough of {first_topic.title()} or a quick baseline check?",
            "actions": [
                {
                    "id": "walkthrough_first",
                    "label": f"Walk Me Through {first_topic.title()}",
                    "type": "prompt",
                    "prompt": f"Give me a clear, structured walkthrough of {first_topic} based on my uploaded notes."
                },
                {
                    "id": "diagnostic_quiz",
                    "label": "Quick Baseline Check",
                    "type": "quiz"
                }
            ]
        }

    # Case 3: All mapped concepts are genuinely Strong -> Mastery Challenge Nudge
    top_strong = profile["strong"][0] if profile["strong"] else workspace_id
    return {
        "status": "ready",
        "mode": "mastery",
        "focus_concept": top_strong,
        "title": f"Mastery Mode ({profile['overall_accuracy']}% Accuracy)",
        "message": f"You've mastered all tracked concepts in {workspace_id}! Ready for an applied edge-case challenge or a rapid exam cheat sheet?",
        "actions": [
            {
                "id": "mastery_challenge",
                "label": "Challenge Me on Edge Cases",
                "type": "prompt",
                "prompt": f"Ask me an advanced, applied question testing edge cases and deeper connections across {workspace_id} from my notes."
            },
            {
                "id": "study_guide",
                "label": "Generate Exam Cheat Sheet",
                "type": "study_guide"
            }
        ]
    }


def ask_veda_stream(user_email, question, subject_name, chat_history, language="English"):
    """Main RAG chat stream enriched with live student concept_mastery adaptation."""
    print(f"VEDA TRIGGERED! Requested Language: {language} | Workspace: {subject_name}")

    supabase = get_supabase()
    query_embedding = get_embedding(question)

    results = supabase.rpc(
        "match_veda_documents",
        {
            "query_embedding": query_embedding,
            "match_email": user_email,
            "match_subject": subject_name,
            "match_count": 4
        }
    ).execute()

    if not results.data:
        yield f"I don't have any notes on '{subject_name}' in your personal records to answer this yet."
        return

    context_parts = []
    for row in results.data:
        doc_text = row['content']
        source_name = row['source']
        context_parts.append(f"--- START SOURCE: {source_name} ---\n{doc_text}\n--- END SOURCE ---")

    context = "\n\n".join(context_parts)

    history_text = ""
    if chat_history:
        for msg in chat_history[-4:]:
            role = "Student" if msg["role"] == "user" else "Veda"
            history_text += f"{role}: {msg['content']}\n"

    mastery_profile = get_learner_mastery_profile(user_email, subject_name)
    adaptive_block = _build_adaptive_pedagogy_block(mastery_profile)

    prompt = f"""
    You are Veda, an experienced, warm, and adaptive human-like AI tutor.

    STRICT MULTILINGUAL DIRECTIVE:
    You MUST speak, think, and respond completely in {language}.
    Under NO circumstances are you allowed to tell the student to "stick to English."
    Even though the Textbook Context below may be written in English, you MUST translate your answers and explanations into {language}.

    {adaptive_block}

    BEHAVIOR 1: CONVERSATIONAL & MENTORSHIP
    If the student is greeting you, asking what to study next, or chatting casually, respond like a supportive personal mentor in {language}—proactively referencing their weak or untested concepts from the Adaptive Pedagogy Profile when helpful. Do not include citations for casual greetings.

    BEHAVIOR 2: ACADEMIC INSTRUCTION & QUIZ EVALUATION
    Answer using ONLY the provided Textbook Context below. Adapt your explanation depth according to the Adaptive Pedagogy Profile above.
    If a factual question cannot be answered from the notes, politely state in {language} that you couldn't find it in their uploaded notes.

    CITATION INSTRUCTION (FOR BEHAVIOR 2 ONLY):
    If you used the Textbook Context to answer an academic question, you MUST list the specific source file(s) you actually used at the very end of your response.
    Format it exactly like this: *(Sources: filename1.pdf, filename2.pdf)*

    Previous Conversation Context:
    {history_text if history_text else "No previous conversation."}

    Textbook Context ({subject_name}):
    {context}

    Student's Message: {question}
    """

    try:
        response = client.models.generate_content_stream(
            model='gemini-3.5-flash-lite',
            contents=prompt
        )
        for chunk in response:
            if chunk.text:
                yield chunk.text
    except Exception as e:
        error_msg = str(e)
        if "503" in error_msg:
            yield "\n\n*(System Note: Google's AI servers are currently experiencing heavy traffic. Please wait a moment and try asking again!)*"
        else:
            yield f"\n\n*(System Note: An AI connection error occurred: {error_msg})*"


def extract_concepts(text_content: str) -> list:
    """Analyzes document text and extracts core learning concepts."""
    try:
        prompt = f"""
        You are an expert educator analyzing study material.
        Extract the core learning concepts from the text below.
        
        Rules:
1. Return EXACTLY a JSON list of strings.
2. Each concept must be 2-4 words, written in snake_case.
3. Limit to the 10 most important overarching concepts.
4. Do not include markdown formatting or explanations, just the raw JSON array.
        
        Text:
        {text_content[:30000]}
        """

        response = client.models.generate_content(
            model='gemini-3.5-flash-lite',
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
            )
        )

        concepts = json.loads(response.text)
        return concepts if isinstance(concepts, list) else []

    except Exception as e:
        print(f"Concept Extraction Error: {e}")
        return []