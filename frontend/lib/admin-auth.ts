"use client";

import { useMemo, useSyncExternalStore } from "react";
import type { AuthorityTierLevel } from "@/lib/grievance-store";

export interface AdminCredentialRecord {
  id: string;
  authorityId: string;
  level: AuthorityTierLevel;
  levelLabel: string;
  rank: number;
  bodyName: string;
  department: string;
  roleTitle: string;
  username: string;
  email: string;
  password: string;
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

export const ADMIN_CREDENTIALS: AdminCredentialRecord[] = [
  {
    id: "cred-district",
    authorityId: "auth-district-collector",
    level: "DISTRICT",
    levelLabel: "Level 1 · District Apex",
    rank: 1,
    bodyName: "District Collectorate Apex",
    department: "Apex Collectorate & Disaster Control",
    roleTitle: "District Magistrate & Collector",
    username: "district.collector",
    email: "district.collector@nanded.gov.in",
    password: "District@101",
  },
  {
    id: "cred-tahsil",
    authorityId: "auth-tahsil-nanded",
    level: "TAHSIL",
    levelLabel: "Level 2 · Tahsil Authority",
    rank: 2,
    bodyName: "Nanded Urban Tahsil Authority",
    department: "Sub-Divisional Magistracy & Town Coordination",
    roleTitle: "Tahsildar & Town Nodal Officer",
    username: "tahsil.nanded",
    email: "tahsil.nanded@nanded.gov.in",
    password: "Tahsil@202",
  },
  {
    id: "cred-hospital",
    authorityId: "auth-health",
    level: "LOCAL_BODY",
    levelLabel: "Level 3 · Local Body",
    rank: 3,
    bodyName: "District Civil Hospital Management",
    department: "Hospital Operations, ICU Oxygen & Clinical Safety",
    roleTitle: "Medical Superintendent",
    username: "hospital.body",
    email: "hospital.body@nanded.gov.in",
    password: "Hospital@301",
  },
  {
    id: "cred-fire",
    authorityId: "auth-fire",
    level: "LOCAL_BODY",
    levelLabel: "Level 3 · Local Body",
    rank: 4,
    bodyName: "Fire Brigade & Emergency Rescue",
    department: "Fire Suppression, Gas Leaks & Structural Rescue",
    roleTitle: "Chief Fire Officer",
    username: "fire.body",
    email: "fire.body@nanded.gov.in",
    password: "Fire@302",
  },
  {
    id: "cred-water",
    authorityId: "auth-water",
    level: "LOCAL_BODY",
    levelLabel: "Level 3 · Local Body",
    rank: 5,
    bodyName: "Water Supply & Drainage Board",
    department: "Potable Pipelines, Water Lab & Trunk Sewers",
    roleTitle: "Executive Water Engineer",
    username: "water.body",
    email: "water.body@nanded.gov.in",
    password: "Water@303",
  },
  {
    id: "cred-sanitation",
    authorityId: "auth-sanitation",
    level: "LOCAL_BODY",
    levelLabel: "Level 3 · Local Body",
    rank: 6,
    bodyName: "Solid Waste & Sanitation Wing",
    department: "Compactor Fleets, Drain Desilting & Hygiene",
    roleTitle: "Chief Sanitary Inspector",
    username: "sanitation.body",
    email: "sanitation.body@nanded.gov.in",
    password: "Sanit@304",
  },
  {
    id: "cred-pwd",
    authorityId: "auth-pwd",
    level: "LOCAL_BODY",
    levelLabel: "Level 3 · Local Body",
    rank: 7,
    bodyName: "PWD Roads & Bridges Division",
    department: "Road Patchwork, Flyovers, Footpaths & Culverts",
    roleTitle: "Superintending Engineer (PWD)",
    username: "pwd.body",
    email: "pwd.body@nanded.gov.in",
    password: "Pwd@305",
  },
  {
    id: "cred-msedcl",
    authorityId: "auth-msedcl",
    level: "LOCAL_BODY",
    levelLabel: "Level 3 · Local Body",
    rank: 8,
    bodyName: "MSEDCL Electrical & Streetlight Grid",
    department: "11kV Transformers, Feeder Lines & LED Streetlights",
    roleTitle: "Divisional Electrical Engineer",
    username: "msedcl.body",
    email: "msedcl.body@nanded.gov.in",
    password: "Power@306",
  },
];

const AUTH_EVENT = "samadhan-auth-changed";

const ADMIN_KEYS = {
  token: "token",
  role: "role",
  name: "samadhan_user_name",
  email: "samadhan_user_email",
  authorityId: "samadhan_admin_authority_id",
  level: "samadhan_admin_level",
  levelLabel: "samadhan_admin_level_label",
  bodyName: "samadhan_admin_body_name",
  roleTitle: "samadhan_admin_role_title",
  username: "samadhan_admin_username",
} as const;

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const json = atob(padded);
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function setAdminBodySession(cred: AdminCredentialRecord, customToken?: string): AdminSession {
  const payload = btoa(
    JSON.stringify({
      sub: cred.email,
      role: "admin",
      name: cred.bodyName,
      authorityId: cred.authorityId,
      level: cred.level,
    })
  );
  const token = customToken || `admin.${payload}.sig`;
  const session: AdminSession = {
    token,
    role: "admin",
    authorityId: cred.authorityId,
    level: cred.level,
    levelLabel: cred.levelLabel,
    bodyName: cred.bodyName,
    roleTitle: cred.roleTitle,
    username: cred.username,
    subject: cred.email,
  };

  if (typeof window !== "undefined") {
    localStorage.setItem(ADMIN_KEYS.token, token);
    localStorage.setItem(ADMIN_KEYS.role, "admin");
    localStorage.setItem(ADMIN_KEYS.name, cred.bodyName);
    localStorage.setItem(ADMIN_KEYS.email, cred.email);
    localStorage.setItem(ADMIN_KEYS.authorityId, cred.authorityId);
    localStorage.setItem(ADMIN_KEYS.level, cred.level);
    localStorage.setItem(ADMIN_KEYS.levelLabel, cred.levelLabel);
    localStorage.setItem(ADMIN_KEYS.bodyName, cred.bodyName);
    localStorage.setItem(ADMIN_KEYS.roleTitle, cred.roleTitle);
    localStorage.setItem(ADMIN_KEYS.username, cred.username);
    window.dispatchEvent(new Event(AUTH_EVENT));
  }

  return session;
}

export function authenticateAdminBody(
  identifier: string,
  password: string,
  selectedLevel?: AuthorityTierLevel
): { ok: true; session: AdminSession; record: AdminCredentialRecord } | { ok: false; error: string } {
  const idClean = identifier.trim().toLowerCase();
  const matched = ADMIN_CREDENTIALS.find(
    (c) => c.username.toLowerCase() === idClean || c.email.toLowerCase() === idClean
  );

  if (!matched) {
    return {
      ok: false,
      error: "Unknown officer username or department email. Select a tier credential below or enter a provisioned username.",
    };
  }

  if (selectedLevel && matched.level !== selectedLevel) {
    return {
      ok: false,
      error: `Account '${matched.username}' belongs to ${matched.levelLabel}, not ${selectedLevel}. Switch level tab or use matching credentials.`,
    };
  }

  if (matched.password !== password) {
    return {
      ok: false,
      error: `Incorrect password for ${matched.bodyName} (${matched.username}).`,
    };
  }

  const session = setAdminBodySession(matched);
  return { ok: true, session, record: matched };
}

export function getAdminSession(): AdminSession | null {
  if (typeof window === "undefined") return null;
  const token = localStorage.getItem(ADMIN_KEYS.token);
  const role = localStorage.getItem(ADMIN_KEYS.role);
  if (!token || role !== "admin") return null;

  const payload = decodeJwtPayload(token);
  const jwtRole = typeof payload?.role === "string" ? payload.role : role;
  if (jwtRole && jwtRole !== "admin") return null;

  const exp = typeof payload?.exp === "number" ? payload.exp : null;
  if (exp && exp * 1000 < Date.now()) {
    clearAdminSession();
    return null;
  }

  const authorityId =
    localStorage.getItem(ADMIN_KEYS.authorityId) ||
    (typeof payload?.authorityId === "string" ? payload.authorityId : "") ||
    "auth-district-collector";
  const matchedCred =
    ADMIN_CREDENTIALS.find((c) => c.authorityId === authorityId) ?? ADMIN_CREDENTIALS[0];

  const levelRaw = localStorage.getItem(ADMIN_KEYS.level);
  const level: AuthorityTierLevel =
    levelRaw === "DISTRICT" || levelRaw === "TAHSIL" || levelRaw === "LOCAL_BODY"
      ? levelRaw
      : matchedCred.level;

  const subject =
    localStorage.getItem(ADMIN_KEYS.email) ||
    (typeof payload?.sub === "string" && payload.sub.trim() ? payload.sub : matchedCred.email);

  return {
    token,
    role: "admin",
    authorityId: matchedCred.authorityId,
    level,
    levelLabel: localStorage.getItem(ADMIN_KEYS.levelLabel) || matchedCred.levelLabel,
    bodyName: localStorage.getItem(ADMIN_KEYS.bodyName) || matchedCred.bodyName,
    roleTitle: localStorage.getItem(ADMIN_KEYS.roleTitle) || matchedCred.roleTitle,
    username: localStorage.getItem(ADMIN_KEYS.username) || matchedCred.username,
    subject,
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
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(AUTH_EVENT, onStoreChange);
  };
}

export function useAdminSession(): AdminSession | null {
  const serialized = useSyncExternalStore(
    subscribeAdminAuth,
    getSerializedAdminSession,
    () => ""
  );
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
  localStorage.removeItem(ADMIN_KEYS.token);
  localStorage.removeItem(ADMIN_KEYS.role);
  localStorage.removeItem(ADMIN_KEYS.name);
  localStorage.removeItem(ADMIN_KEYS.email);
  localStorage.removeItem(ADMIN_KEYS.authorityId);
  localStorage.removeItem(ADMIN_KEYS.level);
  localStorage.removeItem(ADMIN_KEYS.levelLabel);
  localStorage.removeItem(ADMIN_KEYS.bodyName);
  localStorage.removeItem(ADMIN_KEYS.roleTitle);
  localStorage.removeItem(ADMIN_KEYS.username);
  window.dispatchEvent(new Event(AUTH_EVENT));
}
