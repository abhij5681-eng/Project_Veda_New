from datetime import datetime, date, timedelta, timezone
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
