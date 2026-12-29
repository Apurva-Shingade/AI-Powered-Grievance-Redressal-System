"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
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
  formatCivicDate,
  type EscalationOwnerRole,
  type UnifiedGrievanceTimeline,
  type UnifiedTimelineNode,
} from "@/lib/grievance-store";

interface UnifiedCaseTimelineProps {
  grievanceId: number | string;
  simulatedNowIso?: string | null;
  refreshSignal?: number;
}

export function getEscalationBadgeMeta(params: {
  escalationLevel?: number;
  ownerRole?: EscalationOwnerRole;
  humanInterventionRequired?: boolean;
}): { label: string; className: string } {
  if (params.humanInterventionRequired) {
    return {
      label: "Human Intervention Required",
      className: "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]",
    };
  }
  const level = params.escalationLevel ?? 1;
  if (level >= 3 || params.ownerRole === "SENIOR_OFFICER") {
    return {
      label: "L3: Senior Officer",
      className: "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]",
    };
  }
  if (level === 2 || params.ownerRole === "SUPERVISOR") {
    return {
      label: "L2: Supervisor",
      className: "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]",
    };
  }
  return {
    label: "L1: Duty Officer",
    className: "border-[#E4E4E7] bg-[#F4F4F5] text-[#18181B]",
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
      dotClass: "border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]",
      cardClass: "border-[#BFDBFE] bg-[#EFF6FF]/45",
      Icon: FileText,
    };
  }
  return {
    dotClass: "border-[#D4D4D8] bg-[#F4F4F5] text-[#52525B]",
    cardClass: "border-[#E4E4E7] bg-[#FAFAFA]",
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
      setError(extractApiError(cause, "Could not load unified escalation timeline."));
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
      <div className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-4 font-mono text-xs text-[#52525B]">
        Loading unified escalation timeline…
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
  });

  return (
    <div className="rounded-lg border border-[#E4E4E7] bg-white p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E4E7] pb-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-extrabold text-[#18181B]">
              Unified Timeline · {timeline.grievanceId}
            </span>
            <Badge
              variant="outline"
              className={`font-mono text-[11px] font-bold ${badgeMeta.className}`}
            >
              {badgeMeta.label}
            </Badge>
            {timeline.reopenCount > 0 && (
              <Badge
                variant="outline"
                className="font-mono text-[11px] font-bold border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
              >
                Reopened ×{timeline.reopenCount}
              </Badge>
            )}
          </div>
          <p className="text-xs text-[#52525B]">
            Single ticket identity preserved across reopens, escalations, evidence, and deadline shifts.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadTimeline()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-[#D4D4D8] bg-[#FAFAFA] hover:bg-white text-xs font-semibold text-[#18181B] cursor-pointer disabled:opacity-50"
        >
          <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
          <span>Sync</span>
        </button>
      </div>

      {/* Preserved Age, Active Owner, and Current Deadline Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
        <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-2.5 space-y-0.5">
          <span className="font-mono text-[10px] uppercase text-[#71717A] block">
            Original Age (Preserved)
          </span>
          <span className="font-mono font-bold text-[#18181B] block">
            {timeline.originalAgeHours.toFixed(1)} hrs open
          </span>
          <span className="text-[11px] text-[#52525B] block">
            Since {formatCivicDate(timeline.originalCreatedAt)}
          </span>
        </div>

        <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-2.5 space-y-0.5">
          <span className="font-mono text-[10px] uppercase text-[#71717A] block">
            Current Ladder Owner
          </span>
          <span className="font-semibold text-[#18181B] inline-flex items-center gap-1">
            <UserCheck size={12} className="text-[#1D4ED8] shrink-0" />
            <span className="truncate">
              {timeline.currentOwnerName || badgeMeta.label}
            </span>
          </span>
          {timeline.currentOwnerEmail && (
            <span className="font-mono text-[11px] text-[#52525B] block truncate">
              {timeline.currentOwnerEmail}
            </span>
          )}
        </div>

        <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-2.5 space-y-0.5">
          <span className="font-mono text-[10px] uppercase text-[#71717A] block">
            Current SLA Deadline
          </span>
          <span
            className={`font-mono font-bold inline-flex items-center gap-1 ${
              timeline.humanInterventionRequired ? "text-[#B91C1C]" : "text-[#B45309]"
            }`}
          >
            <Clock size={12} />
            <span>
              {timeline.currentSlaDeadline
                ? formatCivicDate(timeline.currentSlaDeadline)
                : "Pending SLA"}
            </span>
          </span>
          <span className="text-[11px] text-[#52525B] block">
            {timeline.notifications.length} notification
            {timeline.notifications.length === 1 ? "" : "s"} logged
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
              Flagged for District Collector / Admin Human Intervention
            </div>
            <p className="mt-0.5 text-[#991B1B]">
              Level 3 Senior Officer SLA expired without resolution. Escalation does not advance past Level 3; manual command intervention is required.
            </p>
          </div>
        </div>
      )}

      {/* Chronological Vertical Timeline */}
      <ol className="relative space-y-3 pl-6 before:absolute before:left-[11px] before:top-2 before:bottom-2 before:w-px before:bg-[#E4E4E7]">
        {timeline.timelineItems.map((node) => {
          const { dotClass, cardClass, Icon } = nodeIconAndColors(node);
          return (
            <li key={node.nodeId} className="relative">
              <span
                className={`absolute -left-6 top-2.5 flex h-6 w-6 items-center justify-center rounded-full border ${dotClass}`}
              >
                <Icon size={12} />
              </span>

              <div className={`rounded-md border p-3 space-y-1.5 ${cardClass}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[#18181B]">
                    {node.title}
                  </span>
                  <time className="font-mono text-[11px] text-[#71717A]">
                    {formatCivicDate(node.timestamp)}
                  </time>
                </div>

                {node.subtitle && (
                  <div className="text-xs font-semibold text-[#1D4ED8]">
                    {node.subtitle}
                  </div>
                )}

                <p className="text-xs text-[#52525B] leading-relaxed">
                  {node.description}
                </p>

                <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] font-mono">
                  {node.triggerKey && (
                    <span className="rounded border border-[#E4E4E7] bg-white px-2 py-0.5 text-[#18181B]">
                      key: {node.triggerKey}
                    </span>
                  )}
                  {node.previousDeadline && (
                    <span className="rounded border border-[#E4E4E7] bg-white px-2 py-0.5 text-[#71717A]">
                      Prev SLA: {formatCivicDate(node.previousDeadline)}
                    </span>
                  )}
                  {node.newDeadline && (
                    <span className="rounded border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-[#B45309]">
                      Deadline: {formatCivicDate(node.newDeadline)}
                    </span>
                  )}
                  {node.notificationStatus && (
                    <span className="inline-flex items-center gap-1 rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[#047857]">
                      <Bell size={10} />
                      <span>Notification: {node.notificationStatus}</span>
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
