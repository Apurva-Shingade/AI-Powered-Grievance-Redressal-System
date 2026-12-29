"use client";

import { useMemo, useSyncExternalStore } from "react";
import {
  clearStoredAuthSessions,
  logoutSessionApi,
  parseJwtExpirationMs,
  SESSION_COOKIE_MARKER,
} from "@/lib/api";

export type UserRole = "user" | "admin";

export interface AuthSession {
  token: string;
  role: UserRole;
  name: string;
  email: string;
}

const AUTH_EVENT = "lokvani-auth-changed";
const KEYS = {
  active: "lokvani_session_active",
  exp: "lokvani_session_exp",
  role: "role",
  name: "lokvani_user_name",
  email: "lokvani_user_email",
} as const;

export function migrateLegacyAuthStorage() {
  if (typeof window === "undefined") return;
  const legacyToken = localStorage.getItem("token");
  if (legacyToken !== null) {
    localStorage.removeItem("token");
    if (!localStorage.getItem(KEYS.active)) {
      clearStoredAuthSessions();
    }
  }
}

function getSerializedAuth(): string {
  if (typeof window === "undefined") return "";
  migrateLegacyAuthStorage();
  const isActive = localStorage.getItem(KEYS.active) === "1";
  const roleRaw = localStorage.getItem(KEYS.role);
  if (!isActive || (roleRaw !== "user" && roleRaw !== "admin")) return "";

  const rawExp = localStorage.getItem(KEYS.exp);
  const expMs = rawExp ? Number(rawExp) : NaN;
  if (Number.isFinite(expMs) && expMs <= Date.now()) {
    return "";
  }

  const email =
    localStorage.getItem(KEYS.email) ||
    (roleRaw === "admin" ? "collector.apex@district.gov.in" : "citizen@example.com");
  const name =
    localStorage.getItem(KEYS.name) ||
    (roleRaw === "admin" ? "District Collector" : "Citizen Resident");

  return JSON.stringify({
    token: SESSION_COOKIE_MARKER,
    role: roleRaw,
    name,
    email,
  } satisfies AuthSession);
}

function subscribeAuth(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(AUTH_EVENT, onStoreChange);
  window.addEventListener("lokvani:unauthorized", onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(AUTH_EVENT, onStoreChange);
    window.removeEventListener("lokvani:unauthorized", onStoreChange);
  };
}

export function setAuthSession(session: AuthSession) {
  if (typeof window === "undefined") return;
  const prevEmail = localStorage.getItem(KEYS.email);
  const prevRole = localStorage.getItem(KEYS.role);
  if (prevEmail !== session.email || prevRole !== session.role) {
    localStorage.removeItem("lokvani_grievances_cache_v3");
    window.dispatchEvent(new Event("lokvani_sim_updated"));
  }
  localStorage.removeItem("token");
  const expMs =
    parseJwtExpirationMs(session.token) ?? Date.now() + 24 * 60 * 60 * 1000;
  localStorage.setItem(KEYS.active, "1");
  localStorage.setItem(KEYS.exp, String(expMs));
  localStorage.setItem(KEYS.role, session.role);
  localStorage.setItem(KEYS.name, session.name);
  localStorage.setItem(KEYS.email, session.email);
  window.dispatchEvent(new Event(AUTH_EVENT));
}

export function clearAuthSession(options?: { skipServerLogout?: boolean }) {
  if (typeof window === "undefined") return;
  clearStoredAuthSessions();
  window.dispatchEvent(new Event(AUTH_EVENT));
  if (!options?.skipServerLogout) {
    void logoutSessionApi();
  }
}

export function useAuthSession(): AuthSession | null {
  const serialized = useSyncExternalStore(subscribeAuth, getSerializedAuth, () => "");
  return useMemo(() => {
    if (!serialized) return null;
    try {
      return JSON.parse(serialized) as AuthSession;
    } catch {
      return null;
    }
  }, [serialized]);
}
