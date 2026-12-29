"""Production traffic-management primitives for LokVani AI FastAPI backend.

Provides:
- SlidingWindowRateLimiter: per-client sliding-window rate limiter with bounded buckets.
- CircuitBreaker: fail-fast circuit breaker (CLOSED -> OPEN -> HALF_OPEN) for external APIs.
- TTLCache: thread-safe LRU cache-aside store with per-entry TTL and prefix invalidation.
- BulkheadExecutor: bounded ThreadPoolExecutor + Semaphore isolation per workload class.
"""

from __future__ import annotations

from collections import OrderedDict, deque
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import math
import threading
import time
from typing import Callable, Deque, Generic, Optional, TypeVar
from weakref import WeakSet

from fastapi import HTTPException, Request, Response, status

from app import config

T = TypeVar("T")

_RATE_LIMITERS: WeakSet["SlidingWindowRateLimiter"] = WeakSet()
_NAMED_RATE_LIMITERS: dict[tuple[str, int, int], "SlidingWindowRateLimiter"] = {}
_NAMED_RATE_LOCK = threading.Lock()
_CIRCUIT_BREAKERS: WeakSet["CircuitBreaker"] = WeakSet()


class CircuitOpenError(RuntimeError):
    """Raised when a circuit breaker is OPEN and rejects calls immediately."""


class BulkheadFullError(RuntimeError):
    """Raised when an isolated bulkhead concurrency cap is saturated."""


class SlidingWindowRateLimiter:
    """Thread-safe sliding-window rate limiter with bounded client bucket storage."""

    def __init__(self, max_requests: int, window_seconds: int, max_clients: int = 10_000) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.max_clients = max_clients
        self._buckets: OrderedDict[str, Deque[float]] = OrderedDict()
        self._lock = threading.Lock()
        _RATE_LIMITERS.add(self)

    def check(self, key: str, max_requests_override: Optional[int] = None) -> tuple[bool, int, int]:
        """Return (allowed, remaining, retry_after_seconds) for key."""
        now = time.monotonic()
        cutoff = now - self.window_seconds
        effective_limit = max(1, max_requests_override if max_requests_override is not None else self.max_requests)

        with self._lock:
            bucket = self._buckets.get(key)
            if bucket is None:
                while len(self._buckets) >= self.max_clients:
                    self._buckets.popitem(last=False)
                bucket = deque()
                self._buckets[key] = bucket
            else:
                self._buckets.move_to_end(key)

            while bucket and bucket[0] <= cutoff:
                bucket.popleft()

            if len(bucket) >= effective_limit:
                retry_after = max(1, int(self.window_seconds - (now - bucket[0])) + 1)
                return False, 0, retry_after

            bucket.append(now)
            remaining = max(0, effective_limit - len(bucket))
            return True, remaining, 0

    def clear(self) -> None:
        with self._lock:
            self._buckets.clear()


def reset_all_rate_limiters() -> None:
    """Clear all active rate-limiter buckets (for controlled load/test isolation)."""
    for limiter in list(_RATE_LIMITERS):
        limiter.clear()


def _resolve_client_ip(request: Request) -> str:
    peer_ip = request.client.host if request.client else "unknown"
    if config.TRUST_PROXY_HEADERS and peer_ip in config.TRUSTED_PROXY_IPS:
        forwarded_for = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
        if forwarded_for:
            return forwarded_for
    return peer_ip


def rate_limit(scope: str, max_requests: int, window_seconds: int = 60) -> Callable:
    """Create a FastAPI dependency enforcing a sliding-window rate limit per client IP."""
    limiter = SlidingWindowRateLimiter(max_requests=max_requests, window_seconds=window_seconds)

    def _dependency(request: Request, response: Response) -> None:
        scaled_limit = max(1, math.ceil(max_requests * config.RATE_LIMIT_SCALE))
        if not config.RATE_LIMIT_ENABLED:
            response.headers["X-RateLimit-Limit"] = str(scaled_limit)
            response.headers["X-RateLimit-Remaining"] = str(scaled_limit)
            return
        client_ip = _resolve_client_ip(request)
        allowed, remaining, retry_after = limiter.check(
            f"{scope}:{client_ip}",
            max_requests_override=scaled_limit,
        )
        response.headers["X-RateLimit-Limit"] = str(scaled_limit)
        response.headers["X-RateLimit-Remaining"] = str(remaining)
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Too many requests — please try again later. (Retry after {retry_after}s)",
                headers={
                    "Retry-After": str(retry_after),
                    "X-RateLimit-Limit": str(scaled_limit),
                    "X-RateLimit-Remaining": "0",
                },
            )

    return _dependency


def enforce_rate_limit_key(
    scope: str,
    key: str,
    max_requests: int,
    window_seconds: int = 60,
) -> None:
    """Enforce a sliding-window rate limit keyed by an arbitrary composite identifier (e.g., IP+email)."""
    if not config.RATE_LIMIT_ENABLED:
        return
    bucket_spec = (scope, max_requests, window_seconds)
    with _NAMED_RATE_LOCK:
        limiter = _NAMED_RATE_LIMITERS.get(bucket_spec)
        if limiter is None:
            limiter = SlidingWindowRateLimiter(max_requests=max_requests, window_seconds=window_seconds)
            _NAMED_RATE_LIMITERS[bucket_spec] = limiter
    scaled_limit = max(1, math.ceil(max_requests * config.RATE_LIMIT_SCALE))
    allowed, _remaining, retry_after = limiter.check(
        f"{scope}:{key}",
        max_requests_override=scaled_limit,
    )
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many requests — please try again later. (Retry after {retry_after}s)",
            headers={
                "Retry-After": str(retry_after),
                "X-RateLimit-Limit": str(scaled_limit),
                "X-RateLimit-Remaining": "0",
            },
        )


@dataclass
class CircuitBreakerStats:
    state: str
    failures: int
    opened_at: Optional[float]


class CircuitBreaker:
    """Thread-safe circuit breaker protecting external third-party HTTP/LLM calls."""

    def __init__(
        self,
        name: str,
        failure_threshold: int = 3,
        recovery_timeout: float = 30.0,
    ) -> None:
        self.name = name
        self.failure_threshold = failure_threshold
        self.recovery_timeout = recovery_timeout
        self._state = "CLOSED"
        self._failures = 0
        self._opened_at: Optional[float] = None
        self._half_open_in_flight = False
        self._lock = threading.Lock()
        _CIRCUIT_BREAKERS.add(self)

    def _before_call(self) -> None:
        with self._lock:
            if self._state == "OPEN":
                elapsed = time.monotonic() - (self._opened_at or 0.0)
                if elapsed >= self.recovery_timeout:
                    if self._half_open_in_flight:
                        raise CircuitOpenError(f"Circuit '{self.name}' probe already in flight")
                    self._state = "HALF_OPEN"
                    self._half_open_in_flight = True
                else:
                    raise CircuitOpenError(f"Circuit '{self.name}' is OPEN")
            elif self._state == "HALF_OPEN":
                if self._half_open_in_flight:
                    raise CircuitOpenError(f"Circuit '{self.name}' probe already in flight")
                self._half_open_in_flight = True

    def _on_success(self) -> None:
        with self._lock:
            self._state = "CLOSED"
            self._failures = 0
            self._opened_at = None
            self._half_open_in_flight = False

    def _on_failure(self) -> None:
        with self._lock:
            self._half_open_in_flight = False
            self._failures += 1
            if self._state == "HALF_OPEN" or self._failures >= self.failure_threshold:
                self._state = "OPEN"
                self._opened_at = time.monotonic()

    def call(self, fn: Callable[[], T]) -> T:
        """Execute fn under circuit-breaker protection."""
        self._before_call()
        try:
            result = fn()
        except Exception:
            self._on_failure()
            raise
        self._on_success()
        return result

    def snapshot(self) -> CircuitBreakerStats:
        with self._lock:
            return CircuitBreakerStats(
                state=self._state,
                failures=self._failures,
                opened_at=self._opened_at,
            )


class TTLCache(Generic[T]):
    """Bounded thread-safe LRU cache-aside store with TTL and prefix invalidation."""

    def __init__(self, max_entries: int = 512) -> None:
        self.max_entries = max_entries
        self._store: OrderedDict[str, tuple[float, T]] = OrderedDict()
        self._inflight: dict[str, list] = {}
        self._lock = threading.Lock()

    def _get_unlocked(self, key: str, now: float) -> tuple[bool, Optional[T]]:
        entry = self._store.get(key)
        if entry is None:
            return False, None
        expires_at, value = entry
        if expires_at <= now:
            self._store.pop(key, None)
            return False, None
        self._store.move_to_end(key)
        return True, value

    def get(self, key: str) -> Optional[T]:
        now = time.monotonic()
        with self._lock:
            _, value = self._get_unlocked(key, now)
            return value

    def set(self, key: str, value: T, ttl_seconds: float) -> T:
        expires_at = time.monotonic() + ttl_seconds
        with self._lock:
            if key in self._store:
                self._store.move_to_end(key)
            self._store[key] = (expires_at, value)
            while len(self._store) > self.max_entries:
                self._store.popitem(last=False)
        return value

    def get_or_set(self, key: str, ttl_seconds: float, loader: Callable[[], T]) -> T:
        # Single-flight per cache key prevents duplicate backend/DB work under traffic spikes.
        with self._lock:
            hit, value = self._get_unlocked(key, time.monotonic())
            if hit:
                return value  # type: ignore[return-value]
            inflight = self._inflight.get(key)
            if inflight is None:
                inflight = [threading.Lock(), 0]
                self._inflight[key] = inflight
            inflight[1] += 1
            key_lock: threading.Lock = inflight[0]

        key_lock.acquire()
        try:
            with self._lock:
                hit, value = self._get_unlocked(key, time.monotonic())
                if hit:
                    return value  # type: ignore[return-value]
            loaded = loader()
            return self.set(key, loaded, ttl_seconds)
        finally:
            key_lock.release()
            with self._lock:
                current = self._inflight.get(key)
                if current is not None:
                    current[1] -= 1
                    if current[1] <= 0:
                        self._inflight.pop(key, None)

    def invalidate_prefix(self, prefix: str) -> int:
        with self._lock:
            keys = [k for k in self._store if k.startswith(prefix)]
            for key in keys:
                self._store.pop(key, None)
            return len(keys)

    def clear(self) -> None:
        with self._lock:
            self._store.clear()

    def stats(self) -> dict[str, int]:
        now = time.monotonic()
        with self._lock:
            active = sum(1 for expires_at, _ in self._store.values() if expires_at > now)
            return {
                "entries": len(self._store),
                "active_entries": active,
                "max_entries": self.max_entries,
                "inflight_keys": len(self._inflight),
            }


class BulkheadPool:
    """Isolated bounded thread pool + admission semaphore per workload tier."""

    def __init__(self, name: str, max_workers: int, max_queued: int) -> None:
        self.name = name
        self.max_workers = max_workers
        self.max_queued = max_queued
        self.capacity = max_workers + max_queued
        self._executor = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix=f"bh-{name}")
        self._slots = threading.BoundedSemaphore(self.capacity)
        self._active = 0
        self._rejected = 0
        self._lock = threading.Lock()

    def run(self, fn: Callable[[], T], timeout_seconds: Optional[float] = None) -> T:
        if not self._slots.acquire(blocking=False):
            with self._lock:
                self._rejected += 1
            raise BulkheadFullError(f"Bulkhead '{self.name}' is saturated")
        with self._lock:
            self._active += 1
        try:
            future = self._executor.submit(fn)
            return future.result(timeout=timeout_seconds)
        finally:
            with self._lock:
                self._active -= 1
            self._slots.release()

    def snapshot(self) -> dict[str, int | str]:
        with self._lock:
            return {
                "name": self.name,
                "max_workers": self.max_workers,
                "max_queued": self.max_queued,
                "capacity": self.capacity,
                "in_flight": self._active,
                "rejected": self._rejected,
            }

    def shutdown(self) -> None:
        self._executor.shutdown(wait=False, cancel_futures=True)


def get_circuit_breaker_snapshots() -> dict[str, dict[str, object]]:
    """Return status snapshots for all registered circuit breakers."""
    return {
        breaker.name: {
            "state": stats.state,
            "failures": stats.failures,
        }
        for breaker in list(_CIRCUIT_BREAKERS)
        for stats in [breaker.snapshot()]
    }


# Shared application-level cache & isolated workload bulkheads.
app_cache: TTLCache = TTLCache(max_entries=1024)
external_ai_bulkhead = BulkheadPool(name="external-ai", max_workers=4, max_queued=8)
analytics_bulkhead = BulkheadPool(name="analytics", max_workers=2, max_queued=6)
