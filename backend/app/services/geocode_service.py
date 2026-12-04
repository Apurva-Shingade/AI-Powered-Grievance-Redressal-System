import json
import urllib.parse
import urllib.request

from app.core.resilience import (
    BulkheadFullError,
    CircuitBreaker,
    CircuitOpenError,
    app_cache,
    external_ai_bulkhead,
)

_nominatim_breaker = CircuitBreaker("nominatim", failure_threshold=3, recovery_timeout=60.0)
_DEFAULT_LOCATION = {"lat": 19.1692, "lng": 77.3197, "formatted": "Nanded, Maharashtra, India"}


def get_location(location_text: str):
    """Resolve location text to coordinates via Nominatim with caching, circuit-breaker, and bulkhead."""
    if not location_text or not location_text.strip():
        return dict(_DEFAULT_LOCATION)

    cleaned = " ".join(location_text.strip().split())
    cache_key = f"geocode:{cleaned.casefold()}"
    cached = app_cache.get(cache_key)
    if cached is not None:
        return dict(cached)

    fallback = {"lat": 19.1692, "lng": 77.3197, "formatted": cleaned}

    def _lookup():
        query = urllib.parse.quote(f"{cleaned}, India")
        url = f"https://nominatim.openstreetmap.org/search?q={query}&format=json&limit=1"
        req = urllib.request.Request(url, headers={"User-Agent": "HackFusion-Grievance-App/1.0"})
        with urllib.request.urlopen(req, timeout=3) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            if data:
                return {
                    "lat": float(data[0]["lat"]),
                    "lng": float(data[0]["lon"]),
                    "formatted": data[0].get("display_name", cleaned),
                }
        return None

    try:
        resolved = external_ai_bulkhead.run(
            lambda: _nominatim_breaker.call(_lookup),
            timeout_seconds=3.5,
        )
        if resolved:
            return dict(app_cache.set(cache_key, resolved, ttl_seconds=3600.0))
    except (CircuitOpenError, BulkheadFullError, Exception):
        pass

    return fallback
