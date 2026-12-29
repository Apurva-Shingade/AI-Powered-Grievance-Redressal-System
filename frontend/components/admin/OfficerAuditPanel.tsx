"use client";

import { useEffect, useState } from "react";
import { ExternalLink, History } from "lucide-react";

import api, { extractApiError } from "@/lib/api";
import { formatCivicDate } from "@/lib/grievance-store";

interface AuditAction {
  id: number;
  action: string;
  actor: string;
  details: Record<string, unknown>;
  created_at: string;
}

function isSafeTraceUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  return (
    url.startsWith("https://") ||
    url.startsWith("http://localhost") ||
    url.startsWith("http://127.0.0.1")
  );
}

function formatDetailSummary(action: AuditAction): string[] {
  const details = action.details || {};
  const parts: string[] = [];
  if (typeof details.decision === "string") parts.push(`Decision: ${details.decision}`);
  if (typeof details.ground_truth_case_id === "string") parts.push(`CSV: ${details.ground_truth_case_id}`);
  if (typeof details.precedent_count === "number" && details.precedent_count > 0) {
    parts.push(`${details.precedent_count} precedents`);
  }
  if (typeof details.root_ticket_id === "string") {
    const pct = typeof details.score === "number" ? ` (${Math.round(details.score * 100)}%)` : "";
    parts.push(`Root ${details.root_ticket_id}${pct}`);
  }
  if (typeof details.work_order_id === "string") parts.push(`WO: ${details.work_order_id}`);
  if (typeof details.from === "string" && typeof details.to === "string") {
    parts.push(`${details.from} → ${details.to}`);
  }
  if (typeof details.resolution_note === "string" && details.resolution_note) {
    parts.push(`Note: ${details.resolution_note}`);
  }
  return parts;
}

export default function OfficerAuditPanel({ grievanceId }: { grievanceId: number }) {
  const [actions, setActions] = useState<AuditAction[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api.get<AuditAction[]>(`/grievance/${grievanceId}/actions`)
      .then((response) => { if (active) setActions(response.data); })
      .catch((cause) => { if (active) setError(extractApiError(cause, "Could not load the officer audit trail.")); });
    return () => { active = false; };
  }, [grievanceId]);

  const policyDetails = actions.find((action) => action.action === "POLICY_GATE_COMPLETED")?.details;
  const traceUrl = policyDetails?.langfuse_trace_url;
  const traceId = policyDetails?.langfuse_trace_id;
  return (
    <section className="rounded-lg border border-[#E2DED5] bg-white p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="inline-flex items-center gap-2 text-sm font-extrabold text-[#0B2545]"><History size={16} className="text-[#1D4ED8]" />Officer audit trail</h3>
        <div className="flex items-center gap-2">
          {typeof traceId === "string" && traceId && (
            <span className="font-mono text-[11px] rounded border border-[#E2DED5] bg-[#F7F5F0] px-2 py-0.5 text-[#4B5563]">
              Trace: {traceId.slice(0, 12)}…
            </span>
          )}
          {isSafeTraceUrl(traceUrl) && (
            <a href={traceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1D4ED8] hover:underline">
              Langfuse trace <ExternalLink size={13} />
            </a>
          )}
        </div>
      </div>
      {error ? <p role="alert" className="text-sm text-[#B91C1C]">{error}</p> : (
        <ol className="space-y-2">
          {actions.map((action) => {
            const summary = formatDetailSummary(action);
            return (
              <li key={action.id} className="flex items-start justify-between gap-3 border-l-2 border-[#BFDBFE] pl-3 text-xs">
                <div>
                  <strong className="text-[#0B2545]">{action.action.replaceAll("_", " ")}</strong>
                  <div className="text-[#71717A]">{action.actor}</div>
                  {summary.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {summary.map((item) => (
                        <span key={item} className="rounded bg-[#EFECE6] px-1.5 py-0.5 font-mono text-[11px] text-[#0B2545]">
                          {item}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <time className="shrink-0 font-mono text-[#71717A]">{formatCivicDate(action.created_at)}</time>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
