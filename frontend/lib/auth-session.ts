"use client";

import { useMemo, useSyncExternalStore } from "react";

export type UserRole = "user" | "admin";

export interface AuthSession {
  token: string;
  role: UserRole;
  name: string;
  email: string;
}

const AUTH_EVENT = "lokvani-auth-changed";
const KEYS = {
  token: "token",
  role: "role",
  name: "lokvani_user_name",
  email: "lokvani_user_email",
} as const;

const LEGACY_AUTH_KEYS: Record<string, string> = {
  samadhan_user_name: KEYS.name,
  samadhan_user_email: KEYS.email,
  samadhan_admin_authority_id: "lokvani_admin_authority_id",
  samadhan_admin_level: "lokvani_admin_level",
  samadhan_admin_level_label: "lokvani_admin_level_label",
  samadhan_admin_body_name: "lokvani_admin_body_name",
  samadhan_admin_role_title: "lokvani_admin_role_title",
  samadhan_admin_username: "lokvani_admin_username",
};

export function migrateLegacyAuthStorage() {
  if (typeof window === "undefined") return;
  for (const [legacyKey, currentKey] of Object.entries(LEGACY_AUTH_KEYS)) {
    const legacyValue = localStorage.getItem(legacyKey);
    if (legacyValue !== null && localStorage.getItem(currentKey) === null) {
      localStorage.setItem(currentKey, legacyValue);
    }
    localStorage.removeItem(legacyKey);
  }
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    return JSON.parse(atob(padded)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function getSerializedAuth(): string {
  if (typeof window === "undefined") return "";
  migrateLegacyAuthStorage();
  const token = localStorage.getItem(KEYS.token);
  const roleRaw = localStorage.getItem(KEYS.role);
  if (!token || (roleRaw !== "user" && roleRaw !== "admin")) return "";
  if (token.startsWith("demo.") || token.startsWith("admin.")) {
    clearAuthSession();
    return "";
  }

  const payload = decodeJwtPayload(token);
  const exp = typeof payload?.exp === "number" ? payload.exp : null;
  if (exp && exp * 1000 < Date.now()) {
    clearAuthSession();
    return "";
  }

  const email =
    localStorage.getItem(KEYS.email) ||
    (typeof payload?.sub === "string" ? payload.sub : "") ||
    (roleRaw === "admin" ? "collector.apex@district.gov.in" : "citizen@example.com");
  const name =
    localStorage.getItem(KEYS.name) ||
    (typeof payload?.name === "string" ? payload.name : "") ||
    (roleRaw === "admin" ? "District Collector" : "Citizen Resident");

  return JSON.stringify({
    token,
    role: roleRaw,
    name,
    email,
  } satisfies AuthSession);
}

function subscribeAuth(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(AUTH_EVENT, onStoreChange);
  window.addEventListener("samadhan:unauthorized", onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(AUTH_EVENT, onStoreChange);
    window.removeEventListener("samadhan:unauthorized", onStoreChange);
  };
}

export function setAuthSession(session: AuthSession) {
  if (typeof window === "undefined") return;
  localStorage.setItem(KEYS.token, session.token);
  localStorage.setItem(KEYS.role, session.role);
  localStorage.setItem(KEYS.name, session.name);
  localStorage.setItem(KEYS.email, session.email);
  window.dispatchEvent(new Event(AUTH_EVENT));
}

export function clearAuthSession() {
  if (typeof window === "undefined") return;
  localStorage.removeItem(KEYS.token);
  localStorage.removeItem(KEYS.role);
  localStorage.removeItem(KEYS.name);
  localStorage.removeItem(KEYS.email);
  Object.keys(LEGACY_AUTH_KEYS).forEach((key) => localStorage.removeItem(key));
  window.dispatchEvent(new Event(AUTH_EVENT));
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
