"use client";

import { useMemo, useSyncExternalStore } from "react";

export type UserRole = "user" | "admin";

export interface AuthSession {
  token: string;
  role: UserRole;
  name: string;
  email: string;
}

const AUTH_EVENT = "samadhan-auth-changed";
const KEYS = {
  token: "token",
  role: "role",
  name: "samadhan_user_name",
  email: "samadhan_user_email",
} as const;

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
  const token = localStorage.getItem(KEYS.token);
  const roleRaw = localStorage.getItem(KEYS.role);
  if (!token || (roleRaw !== "user" && roleRaw !== "admin")) return "";

  const payload = decodeJwtPayload(token);
  const exp = typeof payload?.exp === "number" ? payload.exp : null;
  if (exp && exp * 1000 < Date.now()) {
    clearAuthSession();
    return "";
  }

  const email =
    localStorage.getItem(KEYS.email) ||
    (typeof payload?.sub === "string" ? payload.sub : "") ||
    (roleRaw === "admin" ? "collector.apex@district.gov.in" : "citizen@samadhan.in");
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
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(AUTH_EVENT, onStoreChange);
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

export function createDemoSession(role: UserRole, name?: string, email?: string): AuthSession {
  const finalEmail =
    email?.trim() ||
    (role === "admin" ? "collector.apex@district.gov.in" : "resident@samadhan.in");
  const finalName =
    name?.trim() || (role === "admin" ? "District Collector" : "Aarav Kulkarni");
  const payload = btoa(JSON.stringify({ sub: finalEmail, role, name: finalName }));
  const session: AuthSession = {
    token: `demo.${payload}.sig`,
    role,
    name: finalName,
    email: finalEmail,
  };
  setAuthSession(session);
  return session;
}

export function clearAuthSession() {
  if (typeof window === "undefined") return;
  localStorage.removeItem(KEYS.token);
  localStorage.removeItem(KEYS.role);
  localStorage.removeItem(KEYS.name);
  localStorage.removeItem(KEYS.email);
  localStorage.removeItem("samadhan_admin_authority_id");
  localStorage.removeItem("samadhan_admin_level");
  localStorage.removeItem("samadhan_admin_level_label");
  localStorage.removeItem("samadhan_admin_body_name");
  localStorage.removeItem("samadhan_admin_role_title");
  localStorage.removeItem("samadhan_admin_username");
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
