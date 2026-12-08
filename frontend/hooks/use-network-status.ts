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
  const [online, setOnline] = useState<boolean>(true);
  const [effectiveType, setEffectiveType] = useState<string | null>(null);
  const [issue, setIssue] = useState<NetworkIssueReason | null>(null);
  const [detail, setDetail] = useState("");
  const [updatedAt, setUpdatedAt] = useState(0);

  useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      setUpdatedAt(Date.now());
      setIssue((current) => (current === "offline" ? null : current));
      setDetail((current) =>
        current.includes("offline") ? "" : current,
      );
    };

    const handleOffline = () => {
      setOnline(false);
      setUpdatedAt(Date.now());
      setIssue("offline");
      setDetail("Your device appears offline. Submissions are paused until connectivity returns.");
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
        // Any successful API response proves network connectivity is live.
        setOnline(true);
        setIssue(null);
        setDetail("");
        return;
      }
      if (payload.reason === "offline") {
        setOnline(false);
      }
      setIssue(payload.reason ?? "server");
      setDetail(
        payload.detail || "Connection to SamadhanAI API was delayed. Retrying automatically for reads.",
      );
    };

    syncConnection();
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener(NETWORK_EVENT_NAME, onNetworkEvent);
    nav.connection?.addEventListener?.("change", syncConnection);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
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
      setOnline(true);
      setIssue(null);
      setDetail("");
    },
  };
}
