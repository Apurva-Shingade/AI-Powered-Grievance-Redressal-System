import axios, { AxiosError, type InternalAxiosRequestConfig } from "axios";

import { emitNetworkEvent } from "@/hooks/use-network-status";

type RetryableRequestConfig = InternalAxiosRequestConfig & {
  __retryCount?: number;
};

const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
const IDEMPOTENT_METHODS = new Set(["get", "head", "options"]);
const RETRYABLE_AUTH_PATHS = new Set(["/auth/login", "/auth/register"]);
const MAX_GET_RETRIES = 2;
let inflightWakePromise: Promise<void> | null = null;

export function wakeBackendServer(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (inflightWakePromise) return inflightWakePromise;
  inflightWakePromise = fetch(`${API_BASE_URL}/healthz`, {
    method: "GET",
    cache: "no-store",
  })
    .then(() => {
      emitNetworkEvent({ status: "recovered" });
    })
    .catch(() => {
      // Best-effort cold-start wake-up; actual requests handle surfacing connectivity state.
    })
    .finally(() => {
      inflightWakePromise = null;
    });
  return inflightWakePromise;
}

export function parseJwtExpirationMs(token: string): number | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const decoded = JSON.parse(atob(padded)) as { exp?: unknown };
    return typeof decoded.exp === "number" ? decoded.exp * 1000 : null;
  } catch {
    return null;
  }
}

export function isJwtExpired(token: string | null | undefined): boolean {
  if (!token) return true;
  const expMs = parseJwtExpirationMs(token);
  if (expMs === null) return false;
  return expMs <= Date.now() + 5_000;
}

export const SESSION_COOKIE_MARKER = "httponly-cookie";

export function clearStoredAuthSessions(): void {
  if (typeof window === "undefined") return;
  [
    "token",
    "role",
    "name",
    "email",
    "lokvani_session_active",
    "lokvani_session_exp",
    "lokvani_user_name",
    "lokvani_user_email",
    "lokvani_admin_authority_id",
    "lokvani_admin_level",
    "lokvani_admin_level_label",
    "lokvani_admin_body_name",
    "lokvani_admin_role_title",
    "lokvani_admin_username",
    "lokvani_grievances_cache_v3",
  ].forEach((key) => localStorage.removeItem(key));
  window.dispatchEvent(new Event("lokvani_sim_updated"));
}

export async function logoutSessionApi(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    await api.post("/auth/logout", {}, { timeout: 10_000 });
  } catch {
    // Best-effort cookie invalidation; client metadata is cleared unconditionally.
  }
}

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  "http://localhost:8000"
).replace(/\/+$/, "");

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 60_000,
  withCredentials: true,
});

api.interceptors.request.use((config) => {
  if (typeof window !== "undefined") {
    config.headers["X-Requested-With"] = "XMLHttpRequest";
    if (localStorage.getItem("token")) {
      localStorage.removeItem("token");
    }
    const rawExp = localStorage.getItem("lokvani_session_exp");
    if (rawExp) {
      const expMs = Number(rawExp);
      if (Number.isFinite(expMs) && expMs <= Date.now() + 5_000) {
        clearStoredAuthSessions();
        window.dispatchEvent(new Event("lokvani:unauthorized"));
      }
    }
  }
  return config;
});

api.interceptors.response.use(
  (response) => {
    emitNetworkEvent({ status: "recovered" });
    return response;
  },
  async (error: AxiosError) => {
    const config = error.config as RetryableRequestConfig | undefined;
    const method = (config?.method || "get").toLowerCase();
    const status = error.response?.status;

    if (!error.response && typeof navigator !== "undefined" && !navigator.onLine) {
      emitNetworkEvent({
        status: "degraded",
        reason: "offline",
        detail: "Your device is offline. Reconnect to load updates or submit a grievance.",
      });
      return Promise.reject(error);
    }

    if (status === 401 && typeof window !== "undefined") {
      clearStoredAuthSessions();
      window.dispatchEvent(new Event("lokvani:unauthorized"));
      return Promise.reject(error);
    }

    const urlPath = (config?.url || "").split("?")[0];
    const isTimeout = error.code === "ECONNABORTED" || /timeout/i.test(error.message || "");
    const isRetryableAuthPost =
      method === "post" &&
      RETRYABLE_AUTH_PATHS.has(urlPath) &&
      (!error.response || isTimeout || (typeof status === "number" && (status === 502 || status === 503 || status === 504)));
    const shouldRetry =
      Boolean(config) &&
      (IDEMPOTENT_METHODS.has(method) || isRetryableAuthPost) &&
      (config?.__retryCount ?? 0) < MAX_GET_RETRIES &&
      (!error.response || isTimeout || (typeof status === "number" && RETRYABLE_STATUSES.has(status)));

    if (shouldRetry && config) {
      config.__retryCount = (config.__retryCount ?? 0) + 1;
      const retryAfterHeader = error.response?.headers?.["retry-after"];
      const retryAfterSec = retryAfterHeader ? Number.parseFloat(String(retryAfterHeader)) : NaN;
      const backoffMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(5_000, retryAfterSec * 1000)
          : Math.round((isRetryableAuthPost ? 1500 : 500) * 2 ** (config.__retryCount - 1) + Math.random() * 250);

      emitNetworkEvent({
        status: "degraded",
        reason: status === 429 ? "rate_limited" : isTimeout ? "timeout" : "server",
        detail:
          status === 429
            ? "High traffic detected. Waiting briefly before retrying…"
            : isRetryableAuthPost
            ? "Waking LokVani AI server from idle sleep — retrying sign-in…"
            : "Connection was interrupted. Retrying automatically…",
      });
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
      return api.request(config);
    }

    if (status === 429) {
      emitNetworkEvent({
        status: "degraded",
        reason: "rate_limited",
        detail: "Too many requests in a short burst. Please wait a moment and try again.",
      });
    } else if (isTimeout) {
      emitNetworkEvent({
        status: "degraded",
        reason: "timeout",
        detail: "Server response timed out over the current network.",
      });
    } else if (!error.response || status === 503 || status === 502 || status === 504) {
      emitNetworkEvent({
        status: "degraded",
        reason: "server",
        detail: "LokVani AI API is temporarily unreachable or busy.",
      });
    }

    return Promise.reject(error);
  },
);

/** Safely convert FastAPI string errors, network timeouts, or 422 Pydantic validation arrays into plain text. */
export function extractApiError(error: unknown, fallback: string): string {
  const axiosErr = error as {
    code?: string;
    message?: string;
    response?: { status?: number; headers?: Record<string, string>; data?: { detail?: unknown } };
  };

  if (!axiosErr?.response && typeof navigator !== "undefined" && !navigator.onLine) {
    return "You are currently offline. Check your connection and try again.";
  }

  if (axiosErr?.code === "ECONNABORTED" || (axiosErr?.message && /timeout/i.test(axiosErr.message))) {
    return "The server took too long to respond on this connection. Please retry.";
  }

  const status = axiosErr?.response?.status;
  if (status === 429) {
    const retryAfter = axiosErr?.response?.headers?.["retry-after"];
    return retryAfter
      ? `Rate limit reached due to high traffic. Please retry after ${retryAfter}s.`
      : "Too many requests in a short window. Please wait a moment and retry.";
  }
  if (status === 503 && !axiosErr?.response?.data?.detail) {
    return "Service is temporarily busy handling peak demand. Please retry shortly.";
  }

  const detail = axiosErr?.response?.data?.detail;

  if (typeof detail === "string" && detail.trim()) {
    return detail;
  }

  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (typeof item === "object" && item !== null && "msg" in item && typeof item.msg === "string") {
          const loc =
            "loc" in item && Array.isArray(item.loc)
              ? item.loc.filter((part: unknown) => part !== "body").join(".")
              : "";
          const cleanMsg = item.msg.replace(/^Value error,\s*/i, "");
          return loc ? `${loc}: ${cleanMsg}` : cleanMsg;
        }
        return "";
      })
      .filter(Boolean);
    if (messages.length > 0) return messages.join(" ");
  }

  if (typeof detail === "object" && detail !== null && "msg" in detail && typeof (detail as { msg?: unknown }).msg === "string") {
    return (detail as { msg: string }).msg;
  }

  if (!axiosErr?.response) {
    return "Cannot reach the LokVani AI API right now (the server may be waking up from idle sleep). Please wait a few seconds and retry.";
  }

  if (error instanceof Error && error.message && !error.message.startsWith("Request failed with status code")) {
    return error.message;
  }

  return fallback;
}

export type EmailOtpPurpose = "SIGNUP" | "PASSWORD_CHANGE";

export interface EmailOtpRequestResult {
  sent: boolean;
  purpose: EmailOtpPurpose;
  email_masked: string;
  expires_in_seconds: number;
  delivery_mode: "SMTP_EMAIL" | "SIMULATED_LOCAL";
  message: string;
  demo_otp_preview?: string | null;
}

export interface EmailOtpVerifyResult {
  verified: boolean;
  purpose: EmailOtpPurpose;
  verification_token: string;
  expires_at: string;
  message: string;
}

export async function requestEmailOtpApi(
  email: string,
  purpose: EmailOtpPurpose,
  turnstileToken?: string | null,
): Promise<EmailOtpRequestResult> {
  const res = await api.post<EmailOtpRequestResult>(
    "/auth/otp/request",
    {
      email: email.trim().toLowerCase(),
      purpose,
      ...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
    },
    { timeout: 45_000 },
  );
  return res.data;
}

export async function verifyEmailOtpApi(
  email: string,
  purpose: EmailOtpPurpose,
  otpCode: string,
): Promise<EmailOtpVerifyResult> {
  const res = await api.post<EmailOtpVerifyResult>(
    "/auth/otp/verify",
    {
      email: email.trim().toLowerCase(),
      purpose,
      otp_code: otpCode.trim(),
    },
    { timeout: 45_000 },
  );
  return res.data;
}

export async function changePasswordApi(payload: {
  currentPassword: string;
  newPassword: string;
  otpCode?: string;
  otpVerificationToken?: string;
}): Promise<{ updated: boolean; message: string }> {
  const res = await api.post<{ updated: boolean; message: string }>(
    "/auth/password/change",
    {
      current_password: payload.currentPassword,
      new_password: payload.newPassword,
      otp_code: payload.otpCode?.trim() || undefined,
      otp_verification_token: payload.otpVerificationToken || undefined,
    },
    { timeout: 45_000 },
  );
  return res.data;
}

export default api;
