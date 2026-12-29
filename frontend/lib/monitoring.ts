/**
 * Env-gated frontend Sentry error reporter with strict PII & credential scrubbing.
 * Never transmits passwords, JWT tokens, cookies, emails, phone numbers, or complaint descriptions.
 */

const SENTRY_DSN = (process.env.NEXT_PUBLIC_SENTRY_DSN || "").trim();
const SENTRY_ENV =
  (process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || "").trim() ||
  process.env.NODE_ENV ||
  "development";

const SENSITIVE_KEY_RE =
  /(password|passwd|secret|token|cookie|authorization|auth|email|phone|mobile|address|description|complaint|custom_fields|name)/i;
const EMAIL_RE = /\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/g;
const PHONE_RE = /(?:\+?91[\s\-]?)?[6-9]\d{4}[\s\-]?\d{5}\b/g;
const BEARER_RE = /(Bearer\s+)[A-Za-z0-9\-_=]+\.[A-Za-z0-9\-_=]+\.[A-Za-z0-9\-_=]+/gi;

export function scrubClientText(input: string): string {
  return input
    .replace(BEARER_RE, "$1[REDACTED_JWT]")
    .replace(EMAIL_RE, "[REDACTED_EMAIL]")
    .replace(PHONE_RE, "[REDACTED_PHONE]")
    .slice(0, 600);
}

export function scrubClientValue(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[TRUNCATED]";
  if (value === null || value === undefined || typeof value === "boolean" || typeof value === "number") {
    return value;
  }
  if (typeof value === "string") {
    return scrubClientText(value);
  }
  if (Array.isArray(value)) {
    return value.slice(0, 30).map((item) => scrubClientValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 40)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = scrubClientValue(v, depth + 1);
      }
    }
    return out;
  }
  return scrubClientText(String(value));
}

function buildSentryStoreEndpoint(dsn: string): { url: string; publicKey: string } | null {
  try {
    const parsed = new URL(dsn);
    const publicKey = parsed.username;
    const projectId = parsed.pathname.replace(/^\/+|\/+$/g, "").split("/").pop() || "";
    if (!publicKey || !projectId) return null;
    return {
      url: `${parsed.protocol}//${parsed.host}/api/${projectId}/store/?sentry_key=${encodeURIComponent(publicKey)}&sentry_version=7`,
      publicKey,
    };
  } catch {
    return null;
  }
}

export function reportFrontendError(
  error: unknown,
  context?: Record<string, unknown>,
): void {
  if (!SENTRY_DSN || typeof window === "undefined") return;
  const target = buildSentryStoreEndpoint(SENTRY_DSN);
  if (!target) return;

  const errObj = error instanceof Error ? error : new Error(String(error || "Unknown UI error"));
  const safeUrl = `${window.location.origin}${scrubClientText(window.location.pathname)}`;

  const payload = {
    event_id: crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "") : String(Date.now()),
    timestamp: new Date().toISOString(),
    platform: "javascript",
    level: "error",
    environment: SENTRY_ENV,
    exception: {
      values: [
        {
          type: errObj.name || "Error",
          value: scrubClientText(errObj.message || "Unexpected application error"),
        },
      ],
    },
    request: {
      url: safeUrl,
    },
    extra: scrubClientValue(context || {}),
  };

  try {
    void fetch(target.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // Monitoring failures must never disrupt fallback UI.
  }
}
