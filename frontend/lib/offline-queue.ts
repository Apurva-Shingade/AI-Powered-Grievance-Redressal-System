"use client";

import type { Locale } from "@/components/LanguageContext";

export const DRAFT_STORAGE_KEY = "lokvani_complaint_draft_v1";
export const PENDING_QUEUE_STORAGE_KEY = "lokvani_pending_queue";

export interface SavedDraftPhoto {
  name: string;
  type: string;
  size: number;
  dataUrl: string;
}

export interface ComplaintDraftV1 {
  description: string;
  locale: Locale;
  taluka: string;
  landmark?: string;
  referenceId?: string;
  targetPolicyStage?: "V1" | "V2" | "V3" | "V4";
  latitude: number | null;
  longitude: number | null;
  source: "Web Portal" | "Voice Dictation";
  customFields?: Record<string, string>;
  photo?: SavedDraftPhoto | null;
  savedAt: string;
}

export interface PendingComplaintItem {
  clientRequestId: string;
  description: string;
  ward: string;
  taluka: string;
  landmark: string;
  pinCode: string;
  latitude: number;
  longitude: number;
  source: "Web Portal" | "Voice Dictation";
  language: Locale;
  categoryId?: string;
  customFields?: Record<string, unknown>;
  photo?: SavedDraftPhoto | null;
  queuedAt: string;
  attempts: number;
  lastError?: string;
}

export function generateClientRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function dataUrlToFile(
  dataUrl: string,
  filename: string,
  mimeFallback = "image/jpeg"
): File | null {
  try {
    const parts = dataUrl.split(",");
    if (parts.length !== 2) return null;
    const headerMatch = /data:([^;]+);base64/.exec(parts[0]);
    const mime = headerMatch?.[1] || mimeFallback;
    const binary = atob(parts[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new File([bytes], filename || "evidence_before.jpg", { type: mime });
  } catch {
    return null;
  }
}

export function loadComplaintDraft(): ComplaintDraftV1 | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ComplaintDraftV1>;
    const hasText = Boolean(parsed.description && parsed.description.trim().length > 0);
    const hasGps =
      typeof parsed.latitude === "number" && typeof parsed.longitude === "number";
    const hasPhoto = Boolean(parsed.photo && (parsed.photo.dataUrl || parsed.photo.name));
    const hasTaluka = Boolean(parsed.taluka && parsed.taluka !== "Nanded");
    const hasCustom =
      parsed.customFields &&
      Object.values(parsed.customFields).some((v) => String(v || "").trim().length > 0);
    if (!hasText && !hasGps && !hasPhoto && !hasTaluka && !hasCustom) {
      return null;
    }
    return {
      description: typeof parsed.description === "string" ? parsed.description : "",
      locale:
        parsed.locale === "hi" || parsed.locale === "mr" || parsed.locale === "en"
          ? parsed.locale
          : "en",
      taluka: typeof parsed.taluka === "string" && parsed.taluka.trim() ? parsed.taluka : "Nanded",
      latitude: typeof parsed.latitude === "number" ? parsed.latitude : null,
      longitude: typeof parsed.longitude === "number" ? parsed.longitude : null,
      source: parsed.source === "Voice Dictation" ? "Voice Dictation" : "Web Portal",
      customFields:
        parsed.customFields && typeof parsed.customFields === "object" ? parsed.customFields : {},
      photo: parsed.photo ?? null,
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveComplaintDraft(draft: ComplaintDraftV1): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    try {
      const compact: ComplaintDraftV1 = {
        ...draft,
        photo: draft.photo ? { ...draft.photo, dataUrl: "" } : null,
      };
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore storage unavailable errors
    }
  }
}

export function clearComplaintDraft(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage unavailable errors
  }
}

export function loadPendingQueue(): PendingComplaintItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(PENDING_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PendingComplaintItem =>
        Boolean(item && typeof item.clientRequestId === "string" && typeof item.description === "string")
    );
  } catch {
    return [];
  }
}

export function savePendingQueue(queue: PendingComplaintItem[]): PendingComplaintItem[] {
  if (typeof window !== "undefined") {
    try {
      if (queue.length === 0) {
        localStorage.removeItem(PENDING_QUEUE_STORAGE_KEY);
      } else {
        localStorage.setItem(PENDING_QUEUE_STORAGE_KEY, JSON.stringify(queue));
      }
    } catch {
      try {
        const trimmed = queue.map((item) => ({
          ...item,
          photo: item.photo ? { ...item.photo, dataUrl: "" } : null,
        }));
        localStorage.setItem(PENDING_QUEUE_STORAGE_KEY, JSON.stringify(trimmed));
      } catch {
        // Ignore storage unavailable errors
      }
    }
  }
  return queue;
}

export function upsertPendingQueueItem(item: PendingComplaintItem): PendingComplaintItem[] {
  const current = loadPendingQueue();
  const idx = current.findIndex((entry) => entry.clientRequestId === item.clientRequestId);
  const next =
    idx >= 0
      ? current.map((entry, i) => (i === idx ? item : entry))
      : [...current, item];
  return savePendingQueue(next);
}

export function removePendingQueueItem(clientRequestId: string): PendingComplaintItem[] {
  const current = loadPendingQueue();
  return savePendingQueue(current.filter((entry) => entry.clientRequestId !== clientRequestId));
}

export function isRetryableNetworkFailure(error: unknown): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return true;
  }
  const err = error as {
    code?: string;
    message?: string;
    response?: { status?: number };
  };
  if (!err?.response) {
    return true;
  }
  const status = err.response.status;
  if (status === 502 || status === 503 || status === 504 || status === 408) {
    return true;
  }
  if (err.code === "ECONNABORTED" || err.code === "ERR_NETWORK") {
    return true;
  }
  if (err.message && /timeout|network error|failed to fetch/i.test(err.message)) {
    return true;
  }
  return false;
}
