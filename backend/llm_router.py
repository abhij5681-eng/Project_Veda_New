import os
import time
import uuid
import random
import logging
import threading
from dataclasses import dataclass
from typing import Any, Dict, Generator, List, Optional
from google import genai
from google.genai import types
from groq import Groq
from db_services import get_supabase

logger = logging.getLogger("veda.llm_router")
if not logger.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("[%(asctime)s] %(levelname)s %(message)s"))
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)


@dataclass
class ProviderHealth:
    name: str
    state: str = "CLOSED"  # CLOSED, OPEN, HALF_OPEN
    failure_count: int = 0
    opened_at: float = 0.0
    cooldown_sec: float = 60.0
    total_requests: int = 0
    total_failures: int = 0
    avg_latency_ms: float = 0.0

    def allow_request(self) -> bool:
        if self.state == "CLOSED":
            return True
        if self.state == "OPEN":
            if (time.monotonic() - self.opened_at) >= self.cooldown_sec:
                self.state = "HALF_OPEN"
                return True  # Allow single probe request
            return False
        if self.state == "HALF_OPEN":
            # Only one probe allowed while HALF_OPEN; block concurrent stampede
            return False
        return True

    def record_success(self, latency_ms: float) -> None:
        self.total_requests += 1
        self.failure_count = 0
        self.state = "CLOSED"
        self.avg_latency_ms = (
            latency_ms if self.avg_latency_ms == 0 else (0.8 * self.avg_latency_ms + 0.2 * latency_ms)
        )

    def record_failure(self, is_quota: bool = False) -> None:
        self.total_requests += 1
        self.total_failures += 1
        self.failure_count += 1
        if is_quota or self.failure_count >= 2 or self.state == "HALF_OPEN":
            self.state = "OPEN"
            self.opened_at = time.monotonic()


class VedaLLMRouter:
    def __init__(self) -> None:
        self.gemini_primary_key = os.environ.get("GEMINI_API_KEY", "").strip()
        self.gemini_backup_key = os.environ.get("GEMINI_API_KEY_BACKUP", "").strip()
        self.groq_api_key = os.environ.get("GROQ_API_KEY", "").strip()

        self.gemini_primary = genai.Client(api_key=self.gemini_primary_key) if self.gemini_primary_key else None
        self.gemini_backup = genai.Client(api_key=self.gemini_backup_key) if self.gemini_backup_key else None
        self.groq_client = Groq(api_key=self.groq_api_key) if self.groq_api_key else None

        self.gemini_model = "gemini-3.5-flash-lite"
        self.groq_model = "openai/gpt-oss-120b"

        self.health: Dict[str, ProviderHealth] = {
            "gemini_primary": ProviderHealth("gemini_primary", cooldown_sec=60.0),
            "gemini_backup": ProviderHealth("gemini_backup", cooldown_sec=60.0),
            "groq_fallback": ProviderHealth("groq_fallback", cooldown_sec=45.0),
        }

    @staticmethod
    def _persist_telemetry(
        req_id: str,
        task_type: str,
        provider_used: str,
        attempts: int,
        failover_reason: str,
        latency_ms: float,
        is_success: bool,
    ) -> None:
        """Fire-and-forget telemetry insert so Supabase I/O never adds latency to LLM responses."""
        def _worker():
            try:
                supabase = get_supabase()
                supabase.table("llm_telemetry").insert({
                    "request_id": req_id,
                    "task_type": task_type,
                    "provider_used": provider_used,
                    "attempts": attempts,
                    "failover_reason": failover_reason,
                    "latency_ms": latency_ms,
                    "is_success": is_success,
                }).execute()
            except Exception as e:
                logger.debug("Telemetry write skipped: %s", e)

        threading.Thread(target=_worker, daemon=True).start()

    @staticmethod
    def _classify_error(err: Exception) -> str:
        msg = str(err).upper()
        if any(k in msg for k in ("429", "RESOURCE_EXHAUSTED", "RATE_LIMIT", "QUOTA")):
            return "quota"
        if any(k in msg for k in ("401", "403", "INVALID_API_KEY", "PERMISSION_DENIED")):
            return "auth"
        if any(k in msg for k in ("400", "INVALID_ARGUMENT", "CONTEXT_LENGTH", "TOKEN")):
            return "bad_request"
        if any(k in msg for k in ("503", "UNAVAILABLE", "502", "504", "TIMEOUT", "CONNECT", "RESET")):
            return "transient"
        return "unknown"

    @staticmethod
    def _trim_for_groq(
        system_prompt: str,
        rag_chunks: List[str],
        history: List[Dict[str, str]],
        user_prompt: str,
        max_chars: int = 16000,  # ~4,000 tokens, safely under Groq's 8,000 TPM ceiling
    ) -> List[Dict[str, str]]:
        """
        Priority-preserving prompt builder for Groq:
        1. Keep system_prompt + user_prompt intact.
        2. Keep top-ranked RAG syllabus chunks intact first.
        3. Keep only most recent conversation turns within remaining character budget.
        """
        budget = max_chars - len(system_prompt) - len(user_prompt) - 400
        kept_chunks: List[str] = []
        for chunk in rag_chunks:
            if len(chunk) <= budget:
                kept_chunks.append(chunk)
                budget -= len(chunk)
            elif budget > 300:
                kept_chunks.append(chunk[:budget] + "...")
                budget = 0
                break

        kept_history: List[Dict[str, str]] = []
        for turn in reversed(history[-6:]):
            text = turn.get("content", "")
            if len(text) + 40 <= budget:
                kept_history.insert(0, {"role": turn.get("role", "user"), "content": text})
                budget -= (len(text) + 40)
            else:
                break

        context_block = "\n\n".join(kept_chunks)
        final_system = system_prompt
        if context_block:
            final_system += f"\n\n### Grounded Syllabus Context:\n{context_block}"

        messages: List[Dict[str, str]] = [{"role": "system", "content": final_system}]
        messages.extend(kept_history)
        messages.append({"role": "user", "content": user_prompt})
        return messages

    def _candidate_tiers(self, modality: str) -> List[str]:
        tiers: List[str] = []
        if self.gemini_primary:
            tiers.append("gemini_primary")
        if self.gemini_backup:
            tiers.append("gemini_backup")
        if modality == "text" and self.groq_client:
            tiers.append("groq_fallback")
        return tiers

    def generate_text(
        self,
        *,
        task_type: str,
        user_prompt: str,
        system_prompt: str = "",
        rag_chunks: Optional[List[str]] = None,
        history: Optional[List[Dict[str, str]]] = None,
        contents: Any = None,
        modality: str = "text",
        json_mode: bool = False,
    ) -> str:
        """Non-streaming generation with circuit breakers, bounded jitter retries, and 3-tier failover."""
        req_id = uuid.uuid4().hex[:8]
        rag_chunks = rag_chunks or []
        history = history or []
        attempts = 0
        failover_reason = "none"

        tiers = self._candidate_tiers(modality)
        active_tiers = [t for t in tiers if self.health[t].allow_request()] or tiers

        for tier in active_tiers:
            max_tries = 2  # At most 1 transient retry per provider
            for try_idx in range(max_tries):
                attempts += 1
                t0 = time.monotonic()
                try:
                    if tier in ("gemini_primary", "gemini_backup"):
                        client = self.gemini_primary if tier == "gemini_primary" else self.gemini_backup
                        payload = contents if contents is not None else self._build_gemini_prompt(
                            system_prompt, rag_chunks, history, user_prompt
                        )
                        cfg = types.GenerateContentConfig(
                            response_mime_type="application/json" if json_mode else "text/plain"
                        )
                        resp = client.models.generate_content(
                            model=self.gemini_model,
                            contents=payload,
                            config=cfg,
                        )
                        text = (resp.text or "").strip()
                        if not text:
                            raise RuntimeError("Empty response returned by Gemini")
                    else:
                        messages = self._trim_for_groq(system_prompt, rag_chunks, history, user_prompt)
                        kwargs: Dict[str, Any] = {
                            "model": self.groq_model,
                            "messages": messages,
                            "temperature": 0.4 if json_mode else 0.6,
                        }
                        if json_mode:
                            kwargs["response_format"] = {"type": "json_object"}
                        resp = self.groq_client.chat.completions.create(**kwargs)
                        text = (resp.choices[0].message.content or "").strip()
                        if not text:
                            raise RuntimeError("Empty response returned by Groq")

                    latency_ms = round((time.monotonic() - t0) * 1000, 1)
                    self.health[tier].record_success(latency_ms)
                    logger.info(
                        "req=%s task=%s provider=%s attempts=%d reason=%s latency_ms=%.1f",
                        req_id, task_type, tier, attempts, failover_reason, latency_ms
                    )
                    self._persist_telemetry(req_id, task_type, tier, attempts, failover_reason, latency_ms, True)
                    return text

                except Exception as exc:
                    err_kind = self._classify_error(exc)
                    failover_reason = f"{tier}:{err_kind}"
                    is_quota = err_kind == "quota"
                    self.health[tier].record_failure(is_quota=is_quota)

                    if err_kind in ("quota", "auth", "bad_request") or try_idx == max_tries - 1:
                        break
                    backoff = (0.4 * (2 ** try_idx)) + random.uniform(0.05, 0.25)
                    time.sleep(backoff)

        logger.error("req=%s task=%s ALL_PROVIDERS_FAILED attempts=%d last_reason=%s", req_id, task_type, attempts, failover_reason)
        self._persist_telemetry(req_id, task_type, "none", attempts, failover_reason, 0.0, False)
        raise RuntimeError(
            "Veda's AI tutors are temporarily busy due to high demand. Your notes and progress are saved—please try again in a moment."
        )

    def stream_text(
        self,
        *,
        task_type: str,
        user_prompt: str,
        system_prompt: str = "",
        rag_chunks: Optional[List[str]] = None,
        history: Optional[List[Dict[str, str]]] = None,
    ) -> Generator[str, None, None]:
        """
        SSE-safe streaming generator:
        - Fails over cleanly if an error happens BEFORE the first token is yielded.
        - Never stitches conflicting provider streams if an error occurs AFTER streaming starts.
        """
        req_id = uuid.uuid4().hex[:8]
        rag_chunks = rag_chunks or []
        history = history or []
        attempts = 0
        failover_reason = "none"
        first_token_emitted = False

        tiers = self._candidate_tiers(modality="text")
        active_tiers = [t for t in tiers if self.health[t].allow_request()] or tiers

        for tier in active_tiers:
            attempts += 1
            t0 = time.monotonic()
            try:
                if tier in ("gemini_primary", "gemini_backup"):
                    client = self.gemini_primary if tier == "gemini_primary" else self.gemini_backup
                    payload = self._build_gemini_prompt(system_prompt, rag_chunks, history, user_prompt)
                    stream = client.models.generate_content_stream(
                        model=self.gemini_model,
                        contents=payload,
                    )
                    for chunk in stream:
                        if chunk.text:
                            first_token_emitted = True
                            yield chunk.text
                else:
                    messages = self._trim_for_groq(system_prompt, rag_chunks, history, user_prompt)
                    stream = self.groq_client.chat.completions.create(
                        model=self.groq_model,
                        messages=messages,
                        stream=True,
                        temperature=0.6,
                    )
                    for chunk in stream:
                        delta = chunk.choices[0].delta.content if chunk.choices else None
                        if delta:
                            first_token_emitted = True
                            yield delta

                if not first_token_emitted:
                    raise RuntimeError("Zero tokens emitted by stream")

                latency_ms = round((time.monotonic() - t0) * 1000, 1)
                self.health[tier].record_success(latency_ms)
                logger.info(
                    "req=%s task=%s provider=%s attempts=%d reason=%s latency_ms=%.1f",
                    req_id, task_type, tier, attempts, failover_reason, latency_ms
                )
                self._persist_telemetry(req_id, task_type, tier, attempts, failover_reason, latency_ms, True)
                return

            except Exception as exc:
                err_kind = self._classify_error(exc)
                failover_reason = f"{tier}:{err_kind}"
                self.health[tier].record_failure(is_quota=(err_kind == "quota"))

                if first_token_emitted:
                    latency_ms = round((time.monotonic() - t0) * 1000, 1)
                    logger.warning(
                        "req=%s task=%s mid_stream_abort provider=%s reason=%s",
                        req_id, task_type, tier, failover_reason
                    )
                    self._persist_telemetry(req_id, task_type, tier, attempts, failover_reason, latency_ms, False)
                    yield "\n\n*(Connection interrupted mid-response. Please click Regenerate to continue.)*"
                    return

        logger.error("req=%s task=%s ALL_STREAM_PROVIDERS_FAILED attempts=%d last_reason=%s", req_id, task_type, attempts, failover_reason)
        self._persist_telemetry(req_id, task_type, "none", attempts, failover_reason, 0.0, False)
        yield "Veda's AI tutors are temporarily busy due to high demand. Your workspace and notes are safe—please retry in a few seconds."

    @staticmethod
    def _build_gemini_prompt(
        system_prompt: str,
        rag_chunks: List[str],
        history: List[Dict[str, str]],
        user_prompt: str,
    ) -> str:
        parts: List[str] = []
        if system_prompt:
            parts.append(system_prompt)
        if rag_chunks:
            parts.append("### Grounded Syllabus Context:\n" + "\n\n".join(rag_chunks))
        if history:
            formatted_hist = "\n".join(
                f"{t.get('role', 'user').capitalize()}: {t.get('content', '')}" for t in history[-8:]
            )
            parts.append("### Recent Conversation:\n" + formatted_hist)
        parts.append(f"### Learner Prompt:\n{user_prompt}")
        return "\n\n".join(parts)


# Singleton router instance imported across VEDA's backend services
llm_router = VedaLLMRouter()