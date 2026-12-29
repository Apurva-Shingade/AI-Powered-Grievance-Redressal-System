"use client";

import { useMemo, useSyncExternalStore } from "react";
import {
  clearStoredAuthSessions,
  logoutSessionApi,
  parseJwtExpirationMs,
  SESSION_COOKIE_MARKER,
} from "@/lib/api";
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
  active: "lokvani_session_active",
  exp: "lokvani_session_exp",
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
  const label =
    level === "DISTRICT"
      ? "District Apex"
      : level === "TAHSIL"
      ? "Tahsil Authority"
      : "Local Body";
  return `Level ${rank} · ${label}`;
}

export function setAdminBodySession(
  token: string,
  user: {
    name: string;
    email: string;
    authority: ProvisionedAuthority;
  },
): AdminSession {
  const authority = user.authority;
  const session: AdminSession = {
    token: SESSION_COOKIE_MARKER,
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
    const prevEmail = localStorage.getItem(ADMIN_KEYS.email);
    const prevRole = localStorage.getItem(ADMIN_KEYS.role);
    if (prevEmail !== user.email || prevRole !== "admin") {
      localStorage.removeItem("lokvani_grievances_cache_v3");
      window.dispatchEvent(new Event("lokvani_sim_updated"));
    }
    localStorage.removeItem("token");
    const expMs = parseJwtExpirationMs(token) ?? Date.now() + 24 * 60 * 60 * 1000;
    localStorage.setItem(ADMIN_KEYS.active, "1");
    localStorage.setItem(ADMIN_KEYS.exp, String(expMs));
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
  const isActive = localStorage.getItem(ADMIN_KEYS.active) === "1";
  if (!isActive || localStorage.getItem(ADMIN_KEYS.role) !== "admin") return null;

  const rawExp = localStorage.getItem(ADMIN_KEYS.exp);
  const expMs = rawExp ? Number(rawExp) : NaN;
  if (Number.isFinite(expMs) && expMs <= Date.now()) {
    return null;
  }

  const level = localStorage.getItem(ADMIN_KEYS.level);
  const authorityId = localStorage.getItem(ADMIN_KEYS.authorityId);
  if (!authorityId || (level !== "DISTRICT" && level !== "TAHSIL" && level !== "LOCAL_BODY")) {
    return null;
  }
  return {
    token: SESSION_COOKIE_MARKER,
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
  window.addEventListener("lokvani:unauthorized", onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(AUTH_EVENT, onStoreChange);
    window.removeEventListener("lokvani:unauthorized", onStoreChange);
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

export function clearAdminSession(options?: { skipServerLogout?: boolean }) {
  if (typeof window === "undefined") return;
  clearStoredAuthSessions();
  window.dispatchEvent(new Event(AUTH_EVENT));
  if (!options?.skipServerLogout) {
    void logoutSessionApi();
  }
}
