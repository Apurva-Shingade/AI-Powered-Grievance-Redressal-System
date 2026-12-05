import contextlib
import hashlib
import os
import secrets
import sys
from typing import Any


_client = None


def _get_client():
    global _client
    if not os.getenv("LANGFUSE_PUBLIC_KEY") or not os.getenv("LANGFUSE_SECRET_KEY"):
        return None
    if _client is not None:
        return _client
    try:
        from langfuse import get_client

        _client = get_client()
        return _client
    except Exception:
        return None


def stable_trace_id(seed: str) -> str:
    return hashlib.sha256(seed.encode("utf-8")).hexdigest()[:32]


@contextlib.contextmanager
def observe_policy(*, operation: str, seed: str, category: str | None = None, tier: str | None = None):
    """Export only an allowlisted set of non-user, non-report metadata."""
    client = _get_client()
    if client is None:
        yield {"trace_id": None, "trace_url": None}
        return
    trace_id = stable_trace_id(seed)
    safe_metadata: dict[str, Any] = {"operation": operation[:80]}
    if category:
        safe_metadata["category"] = category[:100]
    if tier:
        safe_metadata["tier"] = tier[:40]
    observation = None
    try:
        trace_context = {"trace_id": trace_id, "parent_span_id": secrets.token_hex(8)}
        observation = client.start_as_current_observation(
            as_type="span",
            name=operation[:80],
            metadata=safe_metadata,
            trace_context=trace_context,
        )
        observation.__enter__()
    except Exception:
        # Telemetry is best-effort and must never break citizen intake.
        if observation is not None:
            try:
                observation.__exit__(*sys.exc_info())
            except Exception:
                pass
        yield {"trace_id": None, "trace_url": None}
        return
    trace_url = None
    try:
        trace_url = client.get_trace_url(trace_id=trace_id)
    except Exception:
        trace_url = None
    try:
        yield {"trace_id": trace_id, "trace_url": trace_url}
    except BaseException:
        try:
            observation.__exit__(*sys.exc_info())
        except Exception:
            pass
        raise
    else:
        try:
            observation.__exit__(None, None, None)
        except Exception:
            pass
