from datetime import datetime, date, timedelta, timezone
from math import ceil
from typing import Optional
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from db_services import get_supabase
from security import require_auth_user

router = APIRouter(prefix="/api/proactive", tags=["Proactive"])


class LogReviewSessionReq(BaseModel):
    user_email: str
    workspace_id: str
    cards_reviewed: int = 1
    correct_count: int = 0


class CreateStudyGoalReq(BaseModel):
    user_email: str
    workspace_id: str
    title: str
    exam_date: str  # YYYY-MM-DD
    daily_target_cards: int = 15


def _parse_iso_utc(ts: Optional[str]) -> Optional[datetime]:
    if not ts:
        return None
    try:
        dt = datetime.fromisoformat(str(ts).replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return None


def _compute_streak(session_dates: set[date]) -> int:
    """Computes consecutive active study days ending today or yesterday."""
    if not session_dates:
        return 0

    today = datetime.now(timezone.utc).date()
    if today in session_dates:
        cursor = today
    elif (today - timedelta(days=1)) in session_dates:
        cursor = today - timedelta(days=1)
    else:
        return 0

    streak = 0
    while cursor in session_dates:
        streak += 1
        cursor -= timedelta(days=1)
    return streak


@router.get("/due-summary")
def get_due_summary(user_email: str, request: Request):
    """Returns overdue SM-2 review counts grouped by workspace plus daily streak."""
    authed_email = require_auth_user(request, user_email)
    supabase = get_supabase()
    now_utc = datetime.now(timezone.utc)
    today_str = now_utc.date().isoformat()

    try:
        mastery_res = (
            supabase.table("concept_mastery")
            .select("workspace_id, concept_name, status, next_review_at")
            .eq("user_email", authed_email)
            .execute()
        )
        rows = mastery_res.data or []
    except Exception as e:
        print(f"Due summary mastery query error: {e}")
        rows = []

    by_workspace: dict[str, dict] = {}
    total_due = 0

    for row in rows:
        ws = row.get("workspace_id")
        if not ws:
            continue
        status = row.get("status") or "Untested"
        next_rev = _parse_iso_utc(row.get("next_review_at"))
        is_due = status in ("Weak", "Moderate", "Strong") and (
            next_rev is None or next_rev <= now_utc
        )

        entry = by_workspace.setdefault(
            ws, {"workspace_id": ws, "due_count": 0, "weak_count": 0}
        )
        if status == "Weak":
            entry["weak_count"] += 1
        if is_due:
            entry["due_count"] += 1
            total_due += 1

    due_workspaces = sorted(
        [v for v in by_workspace.values() if v["due_count"] > 0],
        key=lambda x: (-x["due_count"], -x["weak_count"], x["workspace_id"].lower()),
    )

    try:
        sessions_res = (
            supabase.table("review_sessions")
            .select("session_date, cards_reviewed")
            .eq("user_email", authed_email)
            .order("session_date", desc=True)
            .limit(180)
            .execute()
        )
        session_rows = sessions_res.data or []
    except Exception as e:
        print(f"Due summary streak query error: {e}")
        session_rows = []

    session_dates: set[date] = set()
    reviewed_today = 0

    for s in session_rows:
        d_str = s.get("session_date")
        if not d_str:
            continue
        try:
            d_obj = date.fromisoformat(str(d_str)[:10])
            session_dates.add(d_obj)
            if d_obj.isoformat() == today_str:
                reviewed_today += int(s.get("cards_reviewed") or 0)
        except Exception:
            continue

    return {
        "total_due": total_due,
        "due_workspaces": due_workspaces,
        "streak_days": _compute_streak(session_dates),
        "reviewed_today": reviewed_today,
    }


@router.post("/log-session")
def log_review_session(req: LogReviewSessionReq, request: Request):
    """Records a completed review session for streak tracking."""
    authed_email = require_auth_user(request, req.user_email)
    supabase = get_supabase()

    if req.cards_reviewed < 1:
        raise HTTPException(status_code=400, detail="cards_reviewed must be at least 1.")

    today_str = datetime.now(timezone.utc).date().isoformat()
    try:
        supabase.table("review_sessions").insert(
            {
                "user_email": authed_email,
                "workspace_id": req.workspace_id,
                "cards_reviewed": req.cards_reviewed,
                "correct_count": max(0, min(req.correct_count, req.cards_reviewed)),
                "session_date": today_str,
            }
        ).execute()
    except Exception as e:
        print(f"Log review session error: {e}")
        raise HTTPException(status_code=500, detail="Failed to log review session.")

    return get_due_summary(authed_email, request)


# --- PHASE 3, STEP 2: STUDY GOALS & EXAM COUNTDOWN ---
@router.get("/goals")
def get_study_goals(user_email: str, request: Request):
    """Returns active study goals enriched with days remaining and daily pacing targets."""
    authed_email = require_auth_user(request, user_email)
    supabase = get_supabase()
    today = datetime.now(timezone.utc).date()

    try:
        goals_res = (
            supabase.table("study_goals")
            .select("id, workspace_id, title, exam_date, daily_target_cards, status, created_at")
            .eq("user_email", authed_email)
            .eq("status", "active")
            .order("exam_date", desc=False)
            .execute()
        )
        goals = goals_res.data or []
    except Exception as e:
        print(f"Get study goals error: {e}")
        return {"goals": []}

    try:
        mastery_res = (
            supabase.table("concept_mastery")
            .select("workspace_id, status")
            .eq("user_email", authed_email)
            .execute()
        )
        mastery_rows = mastery_res.data or []
    except Exception:
        mastery_rows = []

    pending_by_ws: dict[str, int] = {}
    for row in mastery_rows:
        ws = row.get("workspace_id")
        if not ws:
            continue
        if (row.get("status") or "Untested") != "Strong":
            pending_by_ws[ws] = pending_by_ws.get(ws, 0) + 1

    enriched = []
    for g in goals:
        try:
            exam_dt = date.fromisoformat(str(g.get("exam_date"))[:10])
        except Exception:
            continue

        days_left = (exam_dt - today).days
        ws_id = g.get("workspace_id") or ""
        pending_concepts = pending_by_ws.get(ws_id, 0)
        base_target = int(g.get("daily_target_cards") or 15)

        if days_left <= 0:
            recommended_today = pending_concepts if pending_concepts > 0 else base_target
            pace_status = "exam_day" if days_left == 0 else "overdue"
        else:
            pace_from_concepts = ceil(pending_concepts / days_left) if pending_concepts > 0 else 0
            recommended_today = max(1, pace_from_concepts) if pending_concepts > 0 else base_target
            pace_status = "urgent" if days_left <= 3 else "on_track"

        enriched.append(
            {
                "id": g["id"],
                "workspace_id": ws_id,
                "title": g.get("title") or ws_id,
                "exam_date": exam_dt.isoformat(),
                "days_left": days_left,
                "pending_concepts": pending_concepts,
                "daily_target_cards": base_target,
                "recommended_today": recommended_today,
                "pace_status": pace_status,
            }
        )

    return {"goals": enriched}


@router.post("/goals")
def create_study_goal(req: CreateStudyGoalReq, request: Request):
    """Creates a new study goal / exam countdown."""
    authed_email = require_auth_user(request, req.user_email)
    supabase = get_supabase()

    title = req.title.strip()[:80]
    if not title:
        raise HTTPException(status_code=400, detail="Goal title is required.")

    try:
        exam_dt = date.fromisoformat(req.exam_date.strip()[:10])
    except Exception:
        raise HTTPException(status_code=400, detail="exam_date must be YYYY-MM-DD.")

    target_cards = max(1, min(int(req.daily_target_cards or 15), 200))

    try:
        supabase.table("study_goals").insert(
            {
                "user_email": authed_email,
                "workspace_id": req.workspace_id,
                "title": title,
                "exam_date": exam_dt.isoformat(),
                "daily_target_cards": target_cards,
                "status": "active",
            }
        ).execute()
    except Exception as e:
        print(f"Create study goal error: {e}")
        raise HTTPException(status_code=500, detail="Failed to create study goal.")

    return get_study_goals(authed_email, request)


@router.delete("/goals/{goal_id}")
def delete_study_goal(goal_id: str, user_email: str, request: Request):
    """Deletes a study goal owned by the authenticated user."""
    authed_email = require_auth_user(request, user_email)
    supabase = get_supabase()

    try:
        supabase.table("study_goals").delete().eq("id", goal_id).eq("user_email", authed_email).execute()
    except Exception as e:
        print(f"Delete study goal error: {e}")
        raise HTTPException(status_code=500, detail="Failed to delete study goal.")

    return get_study_goals(authed_email, request)
