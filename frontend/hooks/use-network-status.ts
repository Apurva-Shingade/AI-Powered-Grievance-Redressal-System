"use client";

import { useEffect, useState } from "react";

export type NetworkIssueReason = "offline" | "timeout" | "server" | "rate_limited" | "slow";

export interface NetworkStatusState {
  online: boolean;
  effectiveType: string | null;
  issue: NetworkIssueReason | null;
  detail: string;
  updatedAt: number;
  dismissIssue: () => void;
}

interface NetworkConnectionLike {
  effectiveType?: string;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

export interface NetworkEventPayload {
  status: "degraded" | "recovered";
  reason?: NetworkIssueReason;
  detail?: string;
}

export const NETWORK_EVENT_NAME = "samadhan:network";

export function emitNetworkEvent(payload: NetworkEventPayload): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<NetworkEventPayload>(NETWORK_EVENT_NAME, { detail: payload }));
}

export function useNetworkStatus(): NetworkStatusState {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [effectiveType, setEffectiveType] = useState<string | null>(null);
  const [issue, setIssue] = useState<NetworkIssueReason | null>(null);
  const [detail, setDetail] = useState("");
  const [updatedAt, setUpdatedAt] = useState(0);

  useEffect(() => {
    const syncOnline = () => {
      const nextOnline = navigator.onLine;
      setOnline(nextOnline);
      setUpdatedAt(Date.now());
      if (!nextOnline) {
        setIssue("offline");
        setDetail("Your device appears offline. Submissions are paused until connectivity returns.");
      } else {
        setIssue((current) => (current === "offline" ? null : current));
      }
    };

    const nav = navigator as Navigator & { connection?: NetworkConnectionLike };
    const syncConnection = () => {
      const type = nav.connection?.effectiveType ?? null;
      setEffectiveType(type);
      if (type === "slow-2g" || type === "2g") {
        setIssue((current) => current ?? "slow");
        setDetail("Slow network detected. Requests may take extra seconds to complete.");
      }
    };

    const onNetworkEvent = (event: Event) => {
      const custom = event as CustomEvent<NetworkEventPayload>;
      const payload = custom.detail;
      if (!payload) return;
      setUpdatedAt(Date.now());
      if (payload.status === "recovered") {
        setIssue((current) => (current === "offline" && !navigator.onLine ? "offline" : null));
        setDetail("");
        return;
      }
      setIssue(payload.reason ?? "server");
      setDetail(
        payload.detail || "Connection to SamadhanAI API was delayed. Retrying automatically for reads.",
      );
    };

    syncOnline();
    syncConnection();
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    window.addEventListener(NETWORK_EVENT_NAME, onNetworkEvent);
    nav.connection?.addEventListener?.("change", syncConnection);

    return () => {
      window.removeEventListener("online", syncOnline);
      window.removeEventListener("offline", syncOnline);
      window.removeEventListener(NETWORK_EVENT_NAME, onNetworkEvent);
      nav.connection?.removeEventListener?.("change", syncConnection);
    };
  }, []);

  return {
    online,
    effectiveType,
    issue,
    detail,
    updatedAt,
    dismissIssue: () => {
      setIssue(null);
      setDetail("");
    },
  };
}
