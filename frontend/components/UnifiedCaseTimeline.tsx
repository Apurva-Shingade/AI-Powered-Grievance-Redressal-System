"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Camera,
  CheckCircle2,
  Clock,
  FileText,
  History,
  RefreshCw,
  ShieldAlert,
  UserCheck,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { extractApiError } from "@/lib/api";
import { fetchUnifiedGrievanceTimeline } from "@/lib/grievance-api";
import {
  formatCaseAgePlain,
  formatCivicDate,
  type EscalationOwnerRole,
  type UnifiedGrievanceTimeline,
  type UnifiedTimelineNode,
} from "@/lib/grievance-store";

function humanizeTimelineCopy(text: string): string {
  return text
    .replaceAll("NEEDS_SENIOR_INTERVENTION", "Needs Human Intervention")
    .replaceAll("HUMAN_INTERVENTION_REQUIRED", "Needs Human Intervention")
    .replaceAll("HUMAN_VERIFICATION_REQUIRED", "Needs Repair Verification")
    .replaceAll("REOPENED_ESCALATED", "Reopened & Escalated")
    .replaceAll("CLARIFICATION_NEEDED", "Waiting for More Details")
    .replaceAll("HUMAN_REVIEW", "Needs Officer Review");
}

interface UnifiedCaseTimelineProps {
  grievanceId: number | string;
  simulatedNowIso?: string | null;
  refreshSignal?: number;
}

export function getEscalationBadgeMeta(params: {
  escalationLevel?: number;
  ownerRole?: EscalationOwnerRole;
  humanInterventionRequired?: boolean;
  status?: string;
}): { label: string; className: string } {
  if (
    params.humanInterventionRequired ||
    params.status === "NEEDS_SENIOR_INTERVENTION" ||
    params.status === "HUMAN_INTERVENTION_REQUIRED"
  ) {
    return {
      label: "Needs Human Intervention",
      className: "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]",
    };
  }
  const level = params.escalationLevel ?? 1;
  if (level >= 3 || params.ownerRole === "SENIOR_OFFICER") {
    return {
      label: "Senior Officer (District)",
      className: "border-[#BFDBFE] bg-[#EBF2FA] text-[#133B6B]",
    };
  }
  if (level === 2 || params.ownerRole === "SUPERVISOR") {
    return {
      label: "Supervisor (Tahsil)",
      className: "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]",
    };
  }
  return {
    label: "Duty Officer (Local Body)",
    className: "border-[#E2DED5] bg-[#F7F5F0] text-[#0B2545]",
  };
}

function nodeIconAndColors(node: UnifiedTimelineNode) {
  if (node.nodeType === "HUMAN_INTERVENTION") {
    return {
      dotClass: "border-[#B91C1C] bg-[#FEF2F2] text-[#B91C1C]",
      cardClass: "border-[#FECACA] bg-[#FEF2F2]/75",
      Icon: ShieldAlert,
    };
  }
  if (node.nodeType === "ESCALATION") {
    return {
      dotClass:
        node.badgeTone === "danger"
          ? "border-[#B91C1C] bg-[#FEF2F2] text-[#B91C1C]"
          : "border-[#B45309] bg-[#FFFBEB] text-[#B45309]",
      cardClass:
        node.badgeTone === "danger"
          ? "border-[#FECACA] bg-white"
          : "border-[#FDE68A] bg-[#FFFBEB]/45",
      Icon: ArrowUpRight,
    };
  }
  if (node.nodeType === "EVIDENCE") {
    return {
      dotClass: "border-[#047857] bg-[#ECFDF5] text-[#047857]",
      cardClass: "border-[#A7F3D0] bg-[#ECFDF5]/40",
      Icon: CheckCircle2,
    };
  }
  if (node.nodeType === "SUBMISSION") {
    return {
      dotClass: "border-[#133B6B] bg-[#EBF2FA] text-[#133B6B]",
      cardClass: "border-[#BFDBFE] bg-[#EBF2FA]/55",
      Icon: FileText,
    };
  }
  return {
    dotClass: "border-[#D1CCC0] bg-[#F7F5F0] text-[#4B5563]",
    cardClass: "border-[#E2DED5] bg-[#F7F5F0]/70",
    Icon: History,
  };
}

export default function UnifiedCaseTimeline({
  grievanceId,
  simulatedNowIso,
  refreshSignal = 0,
}: UnifiedCaseTimelineProps) {
  const [timeline, setTimeline] = useState<UnifiedGrievanceTimeline | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadTimeline = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await fetchUnifiedGrievanceTimeline(
        grievanceId,
        simulatedNowIso || undefined
      );
      setTimeline(data);
    } catch (cause) {
      setError(extractApiError(cause, "Could not load the case history right now."));
    } finally {
      setLoading(false);
    }
  }, [grievanceId, simulatedNowIso]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) {
        void loadTimeline();
      }
    });
    return () => {
      active = false;
    };
  }, [loadTimeline, refreshSignal]);

  if (loading && !timeline) {
    return (
      <div className="rounded-lg border border-[#E2DED5] bg-[#F7F5F0] p-4 text-xs text-[#4B5563]">
        Loading complete case history…
      </div>
    );
  }

  if (error && !timeline) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-xs font-medium text-[#B91C1C]"
      >
        {error}
      </div>
    );
  }

  if (!timeline) return null;

  const badgeMeta = getEscalationBadgeMeta({
    escalationLevel: timeline.escalationLevel,
    ownerRole: timeline.ownerRole,
    humanInterventionRequired: timeline.humanInterventionRequired,
    status: timeline.status,
  });


  return (
    <div className="rounded-lg border border-[#E2DED5] bg-white p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2DED5] pb-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-extrabold text-[#0B2545]">
              Case History · {timeline.grievanceId}
            </span>
            <Badge
              variant="outline"
              className={`text-[11px] font-bold ${badgeMeta.className}`}
            >
              {badgeMeta.label}
            </Badge>
            {timeline.priority && (
              <Badge
                variant="outline"
                className={`text-[11px] font-bold ${
                  timeline.priority === "Critical"
                    ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                    : timeline.priority === "High"
                    ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                    : timeline.priority === "Medium"
                    ? "border-[#BFDBFE] bg-[#EBF2FA] text-[#133B6B]"
                    : "border-[#E2DED5] bg-[#F7F5F0] text-[#4B5563]"
                }`}
              >
                Severity: {timeline.priority}
              </Badge>
            )}
            {timeline.reopenCount > 0 && (
              <Badge
                variant="outline"
                className="text-[11px] font-bold border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
              >
                Reopened {timeline.reopenCount} {timeline.reopenCount === 1 ? "time" : "times"}
              </Badge>
            )}
          </div>
          <p className="text-xs text-[#4B5563]">
            One reference number from initial filing through all reviews, deadlines, and updates.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadTimeline()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] hover:bg-white text-xs font-semibold text-[#0B2545] cursor-pointer disabled:opacity-50"
        >
          <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
          <span>Refresh</span>
        </button>
      </div>

      {timeline.reopenCount > 0 && (
        <div
          role="status"
          className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2 text-xs font-semibold text-[#92400E]"
        >
          Reopened under the same reference number — earlier evidence and history are preserved.
        </div>
      )}

      {/* Preserved Filing Date, Case Age, Assigned Officer, and Current Deadline */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
        <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-2.5 space-y-0.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B] block">
            Original Filing Date &amp; Case Age
          </span>
          <span className="font-bold text-[#0B2545] block">
            Case Age: {formatCaseAgePlain(timeline.originalAgeHours)}
          </span>
          <span className="text-[11px] text-[#4B5563] block">
            Filed {formatCivicDate(timeline.originalCreatedAt)}
          </span>
        </div>

        <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-2.5 space-y-0.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B] block">
            Currently Assigned To
          </span>
          <span className="font-semibold text-[#0B2545] inline-flex items-center gap-1">
            <UserCheck size={12} className="text-[#133B6B] shrink-0" />
            <span className="truncate">
              {badgeMeta.label}
              {timeline.currentOwnerName ? ` · ${timeline.currentOwnerName}` : ""}
            </span>
          </span>
          <span className="text-[11px] text-[#4B5563] block">
            All earlier evidence &amp; notes kept
          </span>
        </div>

        <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-2.5 space-y-0.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B] block">
            Current Deadline
          </span>
          <span
            className={`font-bold inline-flex items-center gap-1 ${
              timeline.humanInterventionRequired ? "text-[#B91C1C]" : "text-[#B45309]"
            }`}
          >
            <Clock size={12} />
            <span>
              {timeline.currentSlaDeadline
                ? formatCivicDate(timeline.currentSlaDeadline)
                : "Pending deadline"}
            </span>
          </span>
          <span className="text-[11px] text-[#4B5563] block">
            {timeline.notifications.length} notification
            {timeline.notifications.length === 1 ? "" : "s"} sent
          </span>
        </div>
      </div>

      {timeline.humanInterventionRequired && (
        <div
          role="alert"
          className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-[#B91C1C]"
        >
          <AlertTriangle size={15} className="shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">
              Flagged for Human Intervention
            </div>
            <p className="mt-0.5 text-[#991B1B]">
              The Senior Officer deadline passed without closure. This case is flagged in red for immediate District Collector / Senior Admin review.
            </p>
          </div>
        </div>
      )}

      {/* Chronological Vertical Timeline */}
      <ol className="relative space-y-3 pl-6 before:absolute before:left-[11px] before:top-2 before:bottom-2 before:w-px before:bg-[#E2DED5]">
        {timeline.timelineItems.map((node, idx) => {
          const { dotClass, cardClass, Icon } = nodeIconAndColors(node);
          const isMissedStep =
            node.nodeType === "ESCALATION" || node.nodeType === "HUMAN_INTERVENTION";
          const escalationIndex =
            node.nodeType === "ESCALATION"
              ? timeline.timelineItems
                  .slice(0, idx + 1)
                  .filter((item) => item.nodeType === "ESCALATION").length
              : 0;
          const escalationLabel =
            node.nodeType === "ESCALATION"
              ? `Escalation #${escalationIndex}: `
              : "";
          const isActiveDeadline =
            Boolean(node.newDeadline && timeline.currentSlaDeadline) &&
            node.newDeadline === timeline.currentSlaDeadline;

          return (
            <li key={node.nodeId} className="relative">
              <span
                className={`absolute -left-6 top-2.5 flex h-6 w-6 items-center justify-center rounded-full border ${dotClass}`}
              >
                <Icon size={12} />
              </span>

              <div className={`rounded-md border p-3 space-y-1.5 ${cardClass}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[#0B2545]">
                    {escalationLabel}
                    {humanizeTimelineCopy(node.title)}
                  </span>
                  <time className="text-[11px] text-[#64748B]">
                    {formatCivicDate(node.timestamp)}
                  </time>
                </div>

                {node.subtitle && (
                  <div className="text-xs font-semibold text-[#133B6B]">
                    {humanizeTimelineCopy(node.subtitle)}
                  </div>
                )}

                <p className="text-xs text-[#4B5563] leading-relaxed">
                  {humanizeTimelineCopy(node.description)}
                </p>

                <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
                  {node.nodeType === "EVIDENCE" && timeline.beforePhotoUrl && (
                    <span className="inline-flex items-center gap-1 rounded border border-[#A7F3D0] bg-white px-2 py-0.5 font-semibold text-[#047857]">
                      <Camera size={11} />
                      <span>Original photo preserved</span>
                    </span>
                  )}
                  {node.previousDeadline && (
                    <span className="rounded border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-[#B91C1C]">
                      <span className="line-through">
                        Previous deadline: {formatCivicDate(node.previousDeadline)}
                      </span>{" "}
                      <span className="font-bold">
                        ({isMissedStep ? "Missed" : "Superseded"})
                      </span>
                    </span>
                  )}
                  {node.newDeadline && (
                    <span
                      className={`rounded border px-2 py-0.5 font-semibold ${
                        isActiveDeadline
                          ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                          : "border-[#E2DED5] bg-white text-[#4B5563]"
                      }`}
                    >
                      {isActiveDeadline ? "Active deadline: " : "Deadline set: "}
                      {formatCivicDate(node.newDeadline)}
                    </span>
                  )}
                  {node.notificationStatus && (
                    <span className="inline-flex items-center gap-1 rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 font-semibold text-[#047857]">
                      <Bell size={10} />
                      <span>Officer notified</span>
                    </span>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
