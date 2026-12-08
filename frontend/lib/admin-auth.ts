"use client";

import { useMemo, useSyncExternalStore } from "react";
import type { AuthorityTierLevel } from "@/lib/grievance-store";
import { migrateLegacyAuthStorage } from "@/lib/auth-session";

export interface ProvisionedAuthority {
  id: string;
  rank: number;
  tier_level: AuthorityTierLevel;
  name: string;
  head_title: string;
  contact_email: string;
}

export interface AdminSession {
  token: string;
  role: "admin";
  authorityId: string;
  level: AuthorityTierLevel;
  levelLabel: string;
  bodyName: string;
  roleTitle: string;
  username: string;
  subject: string;
}

const AUTH_EVENT = "lokvani-auth-changed";
const ADMIN_KEYS = {
  token: "token",
  role: "role",
  name: "lokvani_user_name",
  email: "lokvani_user_email",
  authorityId: "lokvani_admin_authority_id",
  level: "lokvani_admin_level",
  levelLabel: "lokvani_admin_level_label",
  bodyName: "lokvani_admin_body_name",
  roleTitle: "lokvani_admin_role_title",
  username: "lokvani_admin_username",
} as const;

function authorityLevelLabel(level: AuthorityTierLevel, rank: number): string {
  const label = level === "DISTRICT" ? "District Apex" : level === "TAHSIL" ? "Tahsil Authority" : "Local Body";
  return `Level ${rank} · ${label}`;
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const encoded = token.split(".")[1];
    if (!encoded) return null;
    const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    return JSON.parse(atob(padded)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function setAdminBodySession(token: string, user: {
  name: string;
  email: string;
  authority: ProvisionedAuthority;
}): AdminSession {
  const authority = user.authority;
  const session: AdminSession = {
    token,
    role: "admin",
    authorityId: authority.id,
    level: authority.tier_level,
    levelLabel: authorityLevelLabel(authority.tier_level, authority.rank),
    bodyName: authority.name,
    roleTitle: authority.head_title,
    username: user.email,
    subject: user.email,
  };
  if (typeof window !== "undefined") {
    localStorage.setItem(ADMIN_KEYS.token, token);
    localStorage.setItem(ADMIN_KEYS.role, "admin");
    localStorage.setItem(ADMIN_KEYS.name, user.name);
    localStorage.setItem(ADMIN_KEYS.email, user.email);
    localStorage.setItem(ADMIN_KEYS.authorityId, authority.id);
    localStorage.setItem(ADMIN_KEYS.level, authority.tier_level);
    localStorage.setItem(ADMIN_KEYS.levelLabel, session.levelLabel);
    localStorage.setItem(ADMIN_KEYS.bodyName, authority.name);
    localStorage.setItem(ADMIN_KEYS.roleTitle, authority.head_title);
    localStorage.setItem(ADMIN_KEYS.username, user.email);
    window.dispatchEvent(new Event(AUTH_EVENT));
  }
  return session;
}

export function getAdminSession(): AdminSession | null {
  if (typeof window === "undefined") return null;
  migrateLegacyAuthStorage();
  const token = localStorage.getItem(ADMIN_KEYS.token);
  if (!token || localStorage.getItem(ADMIN_KEYS.role) !== "admin") return null;
  // Drop sessions created by the previous browser-only demo login.
  if (token.startsWith("admin.") || token.startsWith("demo.")) {
    clearAdminSession();
    return null;
  }
  const expiresAt = decodeJwtPayload(token)?.exp;
  if (typeof expiresAt === "number" && expiresAt * 1000 < Date.now()) {
    clearAdminSession();
    return null;
  }
  const level = localStorage.getItem(ADMIN_KEYS.level);
  const authorityId = localStorage.getItem(ADMIN_KEYS.authorityId);
  if (!authorityId || (level !== "DISTRICT" && level !== "TAHSIL" && level !== "LOCAL_BODY")) return null;
  return {
    token,
    role: "admin",
    authorityId,
    level,
    levelLabel: localStorage.getItem(ADMIN_KEYS.levelLabel) || "Provisioned Authority",
    bodyName: localStorage.getItem(ADMIN_KEYS.bodyName) || "Authority Desk",
    roleTitle: localStorage.getItem(ADMIN_KEYS.roleTitle) || "Officer",
    username: localStorage.getItem(ADMIN_KEYS.username) || localStorage.getItem(ADMIN_KEYS.email) || "",
    subject: localStorage.getItem(ADMIN_KEYS.email) || "",
  };
}

function getSerializedAdminSession(): string {
  const session = getAdminSession();
  return session ? JSON.stringify(session) : "";
}

function subscribeAdminAuth(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(AUTH_EVENT, onStoreChange);
  window.addEventListener("samadhan:unauthorized", onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(AUTH_EVENT, onStoreChange);
    window.removeEventListener("samadhan:unauthorized", onStoreChange);
  };
}

export function useAdminSession(): AdminSession | null {
  const serialized = useSyncExternalStore(subscribeAdminAuth, getSerializedAdminSession, () => "");
  return useMemo(() => {
    if (!serialized) return null;
    try {
      return JSON.parse(serialized) as AdminSession;
    } catch {
      return null;
    }
  }, [serialized]);
}

export function clearAdminSession() {
  if (typeof window === "undefined") return;
  migrateLegacyAuthStorage();
  Object.values(ADMIN_KEYS).forEach((key) => localStorage.removeItem(key));
  window.dispatchEvent(new Event(AUTH_EVENT));
}
