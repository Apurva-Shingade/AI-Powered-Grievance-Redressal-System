"""Production traffic-management primitives for SamadhanAI FastAPI backend.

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
import threading
import time
from typing import Callable, Deque, Generic, Optional, TypeVar

from fastapi import HTTPException, Request, Response, status

T = TypeVar("T")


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

    def check(self, key: str) -> tuple[bool, int, int]:
        """Return (allowed, remaining, retry_after_seconds) for key."""
        now = time.monotonic()
        cutoff = now - self.window_seconds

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

            if len(bucket) >= self.max_requests:
                retry_after = max(1, int(self.window_seconds - (now - bucket[0])) + 1)
                return False, 0, retry_after

            bucket.append(now)
            remaining = max(0, self.max_requests - len(bucket))
            return True, remaining, 0


def rate_limit(scope: str, max_requests: int, window_seconds: int = 60) -> Callable:
    """Create a FastAPI dependency enforcing a sliding-window rate limit per client IP."""
    limiter = SlidingWindowRateLimiter(max_requests=max_requests, window_seconds=window_seconds)

    def _dependency(request: Request, response: Response) -> None:
        forwarded_for = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
        client_ip = forwarded_for or (request.client.host if request.client else "unknown")
        allowed, remaining, retry_after = limiter.check(f"{scope}:{client_ip}")
        response.headers["X-RateLimit-Limit"] = str(max_requests)
        response.headers["X-RateLimit-Remaining"] = str(remaining)
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Rate limit exceeded for {scope}. Retry after {retry_after}s.",
                headers={
                    "Retry-After": str(retry_after),
                    "X-RateLimit-Limit": str(max_requests),
                    "X-RateLimit-Remaining": "0",
                },
            )

    return _dependency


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
        self._lock = threading.Lock()

    def get(self, key: str) -> Optional[T]:
        now = time.monotonic()
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                return None
            expires_at, value = entry
            if expires_at <= now:
                self._store.pop(key, None)
                return None
            self._store.move_to_end(key)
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
        cached = self.get(key)
        if cached is not None:
            return cached
        value = loader()
        return self.set(key, value, ttl_seconds)

    def invalidate_prefix(self, prefix: str) -> int:
        with self._lock:
            keys = [k for k in self._store if k.startswith(prefix)]
            for key in keys:
                self._store.pop(key, None)
            return len(keys)

    def clear(self) -> None:
        with self._lock:
            self._store.clear()


class BulkheadPool:
    """Isolated bounded thread pool + admission semaphore per workload tier."""

    def __init__(self, name: str, max_workers: int, max_queued: int) -> None:
        self.name = name
        self._executor = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix=f"bh-{name}")
        self._slots = threading.BoundedSemaphore(max_workers + max_queued)

    def run(self, fn: Callable[[], T], timeout_seconds: Optional[float] = None) -> T:
        if not self._slots.acquire(blocking=False):
            raise BulkheadFullError(f"Bulkhead '{self.name}' is saturated")
        try:
            future = self._executor.submit(fn)
            return future.result(timeout=timeout_seconds)
        finally:
            self._slots.release()

    def shutdown(self) -> None:
        self._executor.shutdown(wait=False, cancel_futures=True)


# Shared application-level cache & isolated workload bulkheads.
app_cache: TTLCache = TTLCache(max_entries=1024)
external_ai_bulkhead = BulkheadPool(name="external-ai", max_workers=4, max_queued=8)
analytics_bulkhead = BulkheadPool(name="analytics", max_workers=2, max_queued=6)
