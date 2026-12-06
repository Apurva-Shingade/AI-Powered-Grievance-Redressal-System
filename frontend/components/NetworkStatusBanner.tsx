"use client";

import { WifiOff, AlertTriangle, X } from "lucide-react";

import { useNetworkStatus } from "@/hooks/use-network-status";

export default function NetworkStatusBanner() {
  const { online, issue, detail, dismissIssue } = useNetworkStatus();

  if (online && !issue) return null;

  const isOffline = !online || issue === "offline";
  const label = isOffline
    ? "Offline mode"
    : issue === "rate_limited"
      ? "Traffic spike limit"
      : issue === "slow"
        ? "Slow connection"
        : "Unstable connection";

  return (
    <div
      role={isOffline ? "alert" : "status"}
      aria-live="polite"
      className={`fixed bottom-4 left-4 right-4 sm:left-auto sm:right-4 sm:max-w-md z-[60] rounded-xl border px-4 py-3 shadow-lg flex items-start gap-3 text-xs transition-opacity duration-200 ${
        isOffline
          ? "border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B]"
          : "border-[#FCD34D] bg-[#FFFBEB] text-[#92400E]"
      }`}
    >
      {isOffline ? (
        <WifiOff size={16} className="shrink-0 mt-0.5 text-[#DC2626]" />
      ) : (
        <AlertTriangle size={16} className="shrink-0 mt-0.5 text-[#D97706]" />
      )}
      <div className="flex-1 min-w-0">
        <div className="font-bold uppercase tracking-wide text-[11px]">{label}</div>
        <p className="mt-0.5 leading-snug break-words">
          {detail || "Network connectivity interrupted. Check your connection and try again."}
        </p>
      </div>
      {!isOffline && (
        <button
          type="button"
          onClick={dismissIssue}
          aria-label="Dismiss network status notice"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md hover:bg-black/5 cursor-pointer"
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}
