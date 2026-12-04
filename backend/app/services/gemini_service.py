import hashlib
import os
import threading

from app.core.resilience import (
    BulkheadFullError,
    CircuitBreaker,
    CircuitOpenError,
    app_cache,
    external_ai_bulkhead,
)

_gemini_breaker = CircuitBreaker("gemini", failure_threshold=3, recovery_timeout=45.0)
_client_lock = threading.Lock()
_cached_client = None
_cached_api_key: str | None = None


def _get_genai_client(api_key: str):
    global _cached_client, _cached_api_key
    with _client_lock:
        if _cached_client is None or _cached_api_key != api_key:
            from google import genai

            _cached_client = genai.Client(api_key=api_key, http_options={"timeout": 6000})
            _cached_api_key = api_key
        return _cached_client


def _fallback_solution(category: str) -> str:
    return (
        f"{category} staff should verify the reported issue and location, document their findings, "
        "and recommend an appropriate remedy for human approval. Sensitive cases require District "
        "Authority oversight and must not be closed automatically."
    )


def generate_solution(title: str, description: str = "", category: str = "General") -> str:
    """Generate a draft field plan using google-genai with circuit-breaking, caching, and bulkhead isolation."""
    fallback = _fallback_solution(category)
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return fallback

    digest = hashlib.sha256(f"{category}|{title}|{description}".encode("utf-8")).hexdigest()[:24]
    cache_key = f"ai:solution:{digest}"
    cached = app_cache.get(cache_key)
    if cached is not None:
        return cached

    prompt = (
        "Draft a short decision-support plan for a government grievance.\n"
        "Do not decide that the report is false, reject it, or close it. Do not claim that\n"
        "field work has happened. For sensitive health or public-safety reports, require\n"
        "human District Authority review. Suggest verification steps and a possible remedy.\n\n"
        f"Category: {category}\n"
        f"Title: {title}\n"
        f"Description: {description}\n"
    )
    model_name = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")

    def _invoke() -> str:
        client = _get_genai_client(api_key)
        response = client.models.generate_content(model=model_name, contents=prompt)
        return (getattr(response, "text", None) or "").strip()

    try:
        generated = external_ai_bulkhead.run(
            lambda: _gemini_breaker.call(_invoke),
            timeout_seconds=7.0,
        )
        result = generated[:4000] if generated else fallback
        if generated:
            app_cache.set(cache_key, result, ttl_seconds=600.0)
        return result
    except (CircuitOpenError, BulkheadFullError, Exception):
        return fallback
