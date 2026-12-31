"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRightLeft,
  Bot,
  Building2,
  CalendarClock,
  CheckCircle2,
  CheckSquare,
  ClipboardCheck,
  Crown,
  MapPin,
  Mic,
  Monitor,
  RotateCcw,
  ShieldAlert,
  Square,
} from "lucide-react";

import OfficerAuditPanel from "@/components/admin/OfficerAuditPanel";
import FieldVerificationPanel from "@/components/admin/FieldVerificationPanel";
import IncidentClusterDrawer from "@/components/admin/IncidentClusterDrawer";
import LinkedTasksPanel from "@/components/LinkedTasksPanel";
import VoiceRelayButton from "@/components/VoiceRelayButton";
import UnifiedCaseTimeline, { getEscalationBadgeMeta } from "@/components/UnifiedCaseTimeline";
import SectionDropdown from "@/components/ui/SectionDropdown";
import { useAdminSession } from "@/lib/admin-auth";
import { extractApiError } from "@/lib/api";
import {
  disputeGrievanceApi,
  evaluateSlaEscalationsApi,
  fetchAdminGrievanceById,
  fetchAdminGrievances,
  fetchAuthorities,
  markAwaitingCitizenReplyApi,
  replaceCachedGrievance,
  sendAdminStatusUpdate,
  sendChecklistUpdate,
  sendGrievanceTransfer,
} from "@/lib/grievance-api";
import {
  formatCivicDate,
  formatPlainStatusLabel,
  getChecklistForGrievance,
  getPolicyVersionBadgeClass,
  useAuthoritiesStore,
  useGrievancesStore,
  type GrievanceStatus,
  type GrievanceTasksBundle,
  type GrievanceTier,
  type SimulatedGrievance,
} from "@/lib/grievance-store";

const AdminGrievanceMap = dynamic(() => import("@/components/AdminGrievanceMap"), {
  ssr: false,
  loading: () => (
    <div className="h-[340px] flex items-center justify-center rounded-md border border-[#E2DED5] bg-[#F7F5F0] font-mono text-xs text-[#4B5563]">
      Loading GIS map…
    </div>
  ),
});

const ALL_STATUSES: GrievanceStatus[] = [
  "Pending",
  "OPEN",
  "HUMAN_REVIEW",
  "HUMAN_VERIFICATION_REQUIRED",
  "Escalated to Rank #1",
  "ASSIGNED",
  "Transferred",
  "AI Auto-Dispatched",
  "IN_PROGRESS",
  "In Progress",
  "CLARIFICATION_NEEDED",
  "REOPENED_ESCALATED",
  "HUMAN_INTERVENTION_REQUIRED",
  "NEEDS_SENIOR_INTERVENTION",
  "RESOLVED",
  "Resolved",
  "CLOSED",
];

const isResolvedCaseStatus = (status: string) =>
  status === "Resolved" || status === "RESOLVED" || status === "CLOSED";

const isWaitingForCitizenCase = (g: SimulatedGrievance) =>
  !isResolvedCaseStatus(g.status) &&
  (g.citizenReplyStatus === "AWAITING_REPLY" ||
    g.citizenReplyStatus === "REMINDER_SENT" ||
    g.citizenReplyStatus === "NEEDS_HUMAN_ATTENTION");

function parseGrievanceNumericId(ref: string): number | null {
  let decoded = ref;
  try {
    decoded = decodeURIComponent(ref);
  } catch {
    decoded = ref;
  }
  const match = decoded.trim().match(/^(?:GRV-)?0*(\d+)$/i);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function tierBadge(tier: GrievanceTier) {
  if (tier === "TYPE_1_SENSITIVE")
    return "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]";
  if (tier === "TYPE_2_AUTOMATED")
    return "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]";
  return "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]";
}

interface AdminGrievanceDetailWorkspaceProps {
  grievanceRef: string;
}

export default function AdminGrievanceDetailWorkspace({
  grievanceRef,
}: AdminGrievanceDetailWorkspaceProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const session = useAdminSession();
  const grievances = useGrievancesStore();
  const authorities = useAuthoritiesStore();

  const simulatedNowIso = searchParams.get("simulatedNow") || null;
  const requireNoteHint = searchParams.get("requireNote") === "1";

  const numericId = useMemo(() => parseGrievanceNumericId(grievanceRef), [grievanceRef]);

  const cachedMatch = useMemo(() => {
    let decoded = grievanceRef;
    try {
      decoded = decodeURIComponent(grievanceRef);
    } catch {
      decoded = grievanceRef;
    }
    return (
      grievances.find(
        (item) =>
          item.id.toLowerCase() === decoded.trim().toLowerCase() ||
          (numericId !== null && item.numericId === numericId)
      ) ?? null
    );
  }, [grievances, grievanceRef, numericId]);

  const [fetchedGrievance, setFetchedGrievance] = useState<SimulatedGrievance | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [workflowError, setWorkflowError] = useState(
    requireNoteHint
      ? "Sensitive grievances require a human resolution note before they can be closed."
      : ""
  );
  const [followupNotice, setFollowupNotice] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [markingAwaitingBusy, setMarkingAwaitingBusy] = useState(false);
  const [awaitingNoteDraft, setAwaitingNoteDraft] = useState("");
  const [tasksBundle, setTasksBundle] = useState<GrievanceTasksBundle | null>(null);
  const [inspectedIncidentId, setInspectedIncidentId] = useState<string | null>(null);
  const [timelineRefreshSignal, setTimelineRefreshSignal] = useState(0);
  const [simDateInput, setSimDateInput] = useState<string>(() =>
    simulatedNowIso ? simulatedNowIso.slice(0, 10) : ""
  );
  const [adminReopenReason, setAdminReopenReason] = useState("");
  const [simBusy, setSimBusy] = useState(false);
  const [simNotice, setSimNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const effectiveSimNowIso = simDateInput
    ? new Date(`${simDateInput}T12:00:00Z`).toISOString()
    : simulatedNowIso;

  const inspected =
    fetchedGrievance &&
    (numericId === null || fetchedGrievance.numericId === numericId)
      ? fetchedGrievance
      : cachedMatch;

  const [resolutionNoteDraft, setResolutionNoteDraft] = useState<string | null>(null);
  const activeResolutionNote =
    resolutionNoteDraft !== null ? resolutionNoteDraft : (inspected?.resolutionNote ?? "");

  const resolutionNoteInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (requireNoteHint && inspected && resolutionNoteInputRef.current) {
      resolutionNoteInputRef.current.focus();
    }
  }, [requireNoteHint, inspected]);

  const fetchAbortRef = useRef<AbortController | null>(null);

  const loadGrievanceData = useCallback(
    async (isManualRefresh = false) => {
      if (numericId === null) {
        setLoadError(`Invalid grievance reference "${grievanceRef}".`);
        setLoading(false);
        return;
      }

      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      if (isManualRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setLoadError("");

      try {
        const [detail] = await Promise.all([
          fetchAdminGrievanceById(numericId, { signal: controller.signal }),
          fetchAuthorities().catch(() => null),
        ]);
        if (!controller.signal.aborted) {
          setFetchedGrievance(detail);
          setTimelineRefreshSignal((n) => n + 1);
        }
      } catch (requestError) {
        if (
          (requestError as { name?: string })?.name === "AbortError" ||
          (requestError as { code?: string })?.code === "ERR_CANCELED"
        ) {
          return;
        }
        if (!controller.signal.aborted) {
          setLoadError(
            extractApiError(
              requestError,
              "Could not load this grievance from the server. It may be outside your authority scope or no longer exist."
            )
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [grievanceRef, numericId]
  );

  useEffect(() => {
    if (!session?.token) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) {
        void loadGrievanceData(false);
      }
    });
    return () => {
      active = false;
      fetchAbortRef.current?.abort();
    };
  }, [session?.token, loadGrievanceData]);

  const tierLevel = session?.level ?? "DISTRICT";

  const tahsilAuthorities = useMemo(
    () => authorities.filter((a) => a.tierLevel === "TAHSIL" && a.active),
    [authorities]
  );

  const localBodyAuthorities = useMemo(
    () => authorities.filter((a) => a.tierLevel === "LOCAL_BODY" && a.active),
    [authorities]
  );

  const handleTasksChanged = useCallback(
    (bundle: GrievanceTasksBundle) => {
      setTasksBundle(bundle);
      setFetchedGrievance((prev) => {
        if (!prev || prev.numericId !== bundle.grievanceDbId) return prev;
        if (
          prev.tasksTotal === bundle.summary.totalTasks &&
          prev.tasksCompleted === bundle.summary.completedTasks &&
          prev.requiredTasksTotal === bundle.summary.requiredTasks &&
          prev.requiredTasksCompleted === bundle.summary.requiredCompletedTasks &&
          Boolean(prev.hasEscalatedTask) === bundle.summary.escalatedTasks > 0
        ) {
          return prev;
        }
        const next: SimulatedGrievance = {
          ...prev,
          tasksTotal: bundle.summary.totalTasks,
          tasksCompleted: bundle.summary.completedTasks,
          requiredTasksTotal: bundle.summary.requiredTasks,
          requiredTasksCompleted: bundle.summary.requiredCompletedTasks,
          hasEscalatedTask: bundle.summary.escalatedTasks > 0,
        };
        replaceCachedGrievance(next);
        return next;
      });
    },
    []
  );

  const requiredTotal =
    tasksBundle && inspected && tasksBundle.grievanceDbId === inspected.numericId
      ? tasksBundle.summary.requiredTasks
      : (inspected?.requiredTasksTotal ?? 0);
  const requiredCompleted =
    tasksBundle && inspected && tasksBundle.grievanceDbId === inspected.numericId
      ? tasksBundle.summary.requiredCompletedTasks
      : (inspected?.requiredTasksCompleted ?? 0);
  const blockedByTasks = requiredTotal > 0 && requiredCompleted < requiredTotal;
  const closeBlockReason =
    (tasksBundle &&
      inspected &&
      tasksBundle.grievanceDbId === inspected.numericId &&
      tasksBundle.blockingCloseReason) ||
    (blockedByTasks
      ? `${requiredCompleted} / ${requiredTotal} required child tasks completed. Complete all required department tasks before closing.`
      : "");

  const handleChecklistToggle = async (itemId: string, completed: boolean) => {
    if (!inspected || busyKey) return;
    setWorkflowError("");
    setBusyKey(`chk:${itemId}`);
    try {
      const updated = await sendChecklistUpdate(inspected, itemId, completed);
      setFetchedGrievance(updated);
      replaceCachedGrievance(updated);
      setTimelineRefreshSignal((n) => n + 1);
    } catch (requestError) {
      setWorkflowError(extractApiError(requestError, "Could not update the field checklist."));
    } finally {
      setBusyKey(null);
    }
  };

  const handleStatusChange = async (nextStatus: GrievanceStatus, resolutionNote?: string) => {
    if (!inspected || busyKey) return;
    if (
      (nextStatus === "Resolved" || nextStatus === "RESOLVED") &&
      inspected.tier === "TYPE_1_SENSITIVE" &&
      !resolutionNote?.trim()
    ) {
      setWorkflowError(
        "Sensitive grievances require a human resolution note before they can be closed."
      );
      resolutionNoteInputRef.current?.focus();
      return;
    }
    setWorkflowError("");
    setBusyKey("status");
    try {
      const updated = await sendAdminStatusUpdate(inspected, nextStatus, resolutionNote);
      setFetchedGrievance(updated);
      replaceCachedGrievance(updated);
      setResolutionNoteDraft(updated.resolutionNote ?? "");
      if ((updated.linkedReportsCount ?? 1) > 1) {
        await fetchAdminGrievances().catch(() => null);
      }
      setTimelineRefreshSignal((n) => n + 1);
    } catch (requestError) {
      setWorkflowError(extractApiError(requestError, "Could not update grievance status."));
    } finally {
      setBusyKey(null);
    }
  };

  const handleTransferTicket = async (targetAuthId: string) => {
    if (!inspected || !targetAuthId || busyKey) return;
    setWorkflowError("");
    setBusyKey("transfer");
    try {
      const updated = await sendGrievanceTransfer(
        inspected,
        targetAuthId,
        `Transferred by ${session?.bodyName || "authority officer"} for specialist handling.`
      );
      setFetchedGrievance(updated);
      replaceCachedGrievance(updated);
      if ((updated.linkedReportsCount ?? 1) > 1) {
        await fetchAdminGrievances().catch(() => null);
      }
      setTimelineRefreshSignal((n) => n + 1);
    } catch (requestError) {
      setWorkflowError(extractApiError(requestError, "Could not transfer this grievance."));
    } finally {
      setBusyKey(null);
    }
  };

  const handleMarkAwaitingReply = async () => {
    if (!inspected || markingAwaitingBusy) return;
    setMarkingAwaitingBusy(true);
    setWorkflowError("");
    try {
      const res = await markAwaitingCitizenReplyApi(
        inspected.numericId,
        awaitingNoteDraft.trim() || undefined
      );
      const updatedLocal: SimulatedGrievance = {
        ...inspected,
        citizenReplyStatus: res.citizenReplyStatus,
        awaitingReplySince: res.awaitingReplySince,
        reminderCount: res.reminderCount,
      };
      setFetchedGrievance(updatedLocal);
      replaceCachedGrievance(updatedLocal);
      setAwaitingNoteDraft("");
      setFollowupNotice(res.message);
      await loadGrievanceData(true);
    } catch (requestError) {
      setWorkflowError(
        extractApiError(requestError, "Could not mark case as waiting for citizen reply.")
      );
    } finally {
      setMarkingAwaitingBusy(false);
    }
  };

  if (loading && !inspected) {
    return (
      <div className="flex flex-1 flex-col space-y-6 pb-10">
        <div className="flex items-center justify-between gap-4 border-b border-[#E2DED5] pb-5">
          <div className="space-y-2 w-full max-w-xl">
            <div className="h-5 w-48 animate-pulse rounded bg-[#E2DED5]" />
            <div className="h-9 w-80 animate-pulse rounded bg-[#E2DED5]" />
          </div>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-4">
            <div className="h-40 animate-pulse rounded-lg border border-[#E2DED5] bg-white" />
            <div className="h-64 animate-pulse rounded-lg border border-[#E2DED5] bg-white" />
          </div>
          <div className="lg:col-span-5 space-y-4">
            <div className="h-80 animate-pulse rounded-lg border border-[#E2DED5] bg-white" />
            <div className="h-48 animate-pulse rounded-lg border border-[#E2DED5] bg-white" />
          </div>
        </div>
      </div>
    );
  }

  if (!inspected) {
    return (
      <div className="flex flex-1 flex-col space-y-6 pb-10">
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-6 space-y-4">
          <div className="space-y-1">
            <h1 className="text-xl font-extrabold text-[#B91C1C]">
              Case Not Available
            </h1>
            <p className="text-sm text-[#7F1D1D]">
              {loadError || `Could not locate grievance ${grievanceRef}.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/admin"
              className="inline-flex items-center gap-2 h-10 px-4 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-sm font-bold"
            >
              <ArrowLeft size={15} />
              <span>Back to Command Queue</span>
            </Link>
            {numericId !== null && (
              <button
                type="button"
                onClick={() => void loadGrievanceData(true)}
                className="inline-flex items-center gap-2 h-10 px-4 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-sm font-semibold text-[#0B2545] cursor-pointer"
              >
                <RotateCcw size={14} />
                <span>Retry</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const checklist = getChecklistForGrievance(inspected);
  const doneCount = checklist.filter((c) => c.completed).length;
  const roleMeta = getEscalationBadgeMeta({
    escalationLevel: inspected.escalationLevel,
    ownerRole: inspected.ownerRole,
    humanInterventionRequired: inspected.humanInterventionRequired,
    status: inspected.status,
  });

  const replyEvents = (inspected.events || []).filter(
    (ev) => ev.eventType === "CITIZEN_REPLY_RECEIVED"
  );
  const latestReply = replyEvents[replyEvents.length - 1];

  return (
    <div className="flex flex-1 flex-col space-y-6 pb-12">
      {/* Top Page Action & Context Header */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-[#E2DED5] pb-5">
        <div className="space-y-2.5 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/admin"
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-xs font-bold text-[#0B2545] transition-colors"
            >
              <ArrowLeft size={13} />
              <span>
                {tierLevel === "LOCAL_BODY" ? "Back to Assigned Checklist" : "Back to Queue"}
              </span>
            </Link>
            <span className="font-mono text-sm font-extrabold text-[#0B2545] px-2.5 py-0.5 rounded-md bg-[#EFECE6] border border-[#E2DED5]">
              {inspected.id}
            </span>
            <span
              title={inspected.policyVersionReason}
              className={`font-mono text-xs font-extrabold px-2 py-0.5 rounded-md border ${getPolicyVersionBadgeClass(
                inspected.policyVersionLabel
              )}`}
            >
              Policy {inspected.policyVersionLabel || `V${inspected.policyVersionApplied ?? 1}`}
            </span>
            <span
              className={`font-mono text-xs font-bold px-2.5 py-0.5 rounded-md border ${tierBadge(
                inspected.tier
              )}`}
            >
              {inspected.tierLabel}
            </span>
            <span className="text-xs font-bold px-2.5 py-0.5 rounded-md bg-white border border-[#E2DED5] text-[#0B2545]">
              {formatPlainStatusLabel(inspected.status)}
            </span>
            <span className={`text-xs font-bold px-2.5 py-0.5 rounded-md border ${roleMeta.className}`}>
              {roleMeta.label}
            </span>
            {inspected.tier !== "TYPE_3_INVALID" && checklist.length > 0 && (
              <span
                className={`inline-flex items-center gap-1 font-mono text-xs font-bold px-2.5 py-0.5 rounded-md border ${
                  inspected.status === "Resolved"
                    ? "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]"
                    : "bg-[#F7F5F0] text-[#4B5563] border-[#E2DED5]"
                }`}
              >
                <ClipboardCheck size={12} />
                {doneCount}/{checklist.length} Checked
              </span>
            )}
          </div>

          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#0B2545]">
              {inspected.title}
            </h1>
            <p className="text-sm text-[#4B5563] mt-1">
              Exact Location, Timeline, Execution Checklist &amp; Authority Controls · {inspected.category}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {tierLevel !== "LOCAL_BODY" && (
            <select
              aria-label={`Update status for ${inspected.id}`}
              value={inspected.status}
              disabled={Boolean(busyKey)}
              onChange={(e) => void handleStatusChange(e.target.value as GrievanceStatus)}
              className="h-10 px-3 rounded-md border border-[#D1CCC0] bg-white text-xs sm:text-sm font-semibold text-[#0B2545] focus:border-[#1D4ED8] focus:outline-none cursor-pointer disabled:opacity-50"
            >
              {ALL_STATUSES.map((st) => {
                const isResolveOption =
                  st === "Resolved" || st === "RESOLVED" || st === "CLOSED";
                const blockedByRole = isResolveOption && tierLevel !== "DISTRICT";
                const blockedResolve = isResolveOption && blockedByTasks;
                return (
                  <option
                    key={st}
                    value={st}
                    disabled={blockedByRole || blockedResolve}
                  >
                    {blockedByRole
                      ? `${formatPlainStatusLabel(st)} (District only)`
                      : blockedResolve
                      ? `${formatPlainStatusLabel(st)} (Finish tasks first)`
                      : formatPlainStatusLabel(st)}
                  </option>
                );
              })}
            </select>
          )}
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadGrievanceData(true)}
            className="inline-flex items-center gap-2 h-10 px-4 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-sm font-semibold text-[#0B2545] cursor-pointer disabled:opacity-60"
          >
            <RotateCcw size={14} className={refreshing ? "animate-spin" : ""} />
            <span>{refreshing ? "Refreshing…" : "Refresh Case"}</span>
          </button>
        </div>
      </div>

      {/* Inline Feedback Banners */}
      {loadError && (
        <div
          role="alert"
          className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-xs sm:text-sm font-semibold text-[#92400E]"
        >
          Showing cached snapshot: {loadError}
        </div>
      )}
      {workflowError && (
        <div
          role="alert"
          className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs sm:text-sm font-semibold text-[#B91C1C]"
        >
          {workflowError}
        </div>
      )}
      {followupNotice && (
        <div
          role="status"
          className="rounded-lg border border-[#FCD34D] bg-[#FFFBEB] px-4 py-3 text-xs sm:text-sm font-semibold text-[#78350F]"
        >
          {followupNotice}
        </div>
      )}

      {/* Full-Page Responsive 2-Column Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Main Column: Submission, Checklist, Tasks, Verification, Timeline */}
        <div className="xl:col-span-7 space-y-5 min-w-0">
          {/* Citizen Submission */}
          <section className="rounded-lg border border-[#E2DED5] bg-white p-5 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#1D4ED8] inline-flex items-center gap-1.5">
                {inspected.source === "Voice Dictation" ? <Mic size={14} /> : <Monitor size={14} />}
                Citizen Submission ({inspected.source} ·{" "}
                {inspected.language === "mr"
                  ? "मराठी"
                  : inspected.language === "hi"
                  ? "हिंदी"
                  : "English"}
                )
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <VoiceRelayButton
                  text={inspected.description}
                  language={inspected.translationApplied ? "en" : inspected.language}
                  secondaryText={inspected.category}
                  compact
                />
                {inspected.assignedRank > 0 && (
                  <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold px-2.5 py-0.5 rounded-md bg-[#EFECE6] text-[#0B2545] border border-[#E2DED5]">
                    {inspected.assignedRank === 1 && <Crown size={12} className="text-[#B91C1C]" />}
                    Rank #{inspected.assignedRank} · {inspected.assignedAuthorityName}
                  </span>
                )}
              </div>
            </div>

            {inspected.translationApplied && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                <span className="rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 font-bold text-[#1D4ED8]">
                  Translated to English for Authority ({inspected.language?.toUpperCase()} → EN)
                </span>
                <span className="text-[#4B5563]">
                  Processed &amp; routed in English · original transcript preserved below
                </span>
              </div>
            )}

            <p className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-4 text-[15px] text-[#0B2545] leading-relaxed">
              {inspected.description}
            </p>

            {inspected.translationApplied &&
              inspected.originalDescription &&
              inspected.originalDescription !== inspected.description && (
                <SectionDropdown
                  tone="subtle"
                  defaultOpen={false}
                  icon={<Mic size={14} className="text-[#4B5563]" />}
                  title={`Original Citizen Input (${
                    inspected.language === "mr"
                      ? "मराठी"
                      : inspected.language === "hi"
                      ? "हिंदी"
                      : "Source"
                  })`}
                  badge={
                    <span className="rounded border border-[#D1CCC0] bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-[#4B5563]">
                      Preserved Verbatim
                    </span>
                  }
                  contentClassName="p-3.5"
                >
                  <p className="text-sm text-[#374151] leading-relaxed">
                    {inspected.originalDescription}
                  </p>
                </SectionDropdown>
              )}

            {(inspected.isGrouped ||
              (inspected.linkedReportsCount ?? inspected.incidentMemberCount ?? 1) > 1) &&
              inspected.rootIncidentId && (
                <div className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 text-xs font-semibold text-[#1D4ED8] flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Incident Cluster <span className="font-mono">{inspected.rootIncidentId}</span>{" "}
                    · {inspected.linkedReportsCount ?? inspected.incidentMemberCount ?? 2}{" "}
                    reports linked
                    {inspected.matchMetadata
                      ? ` (${Math.round(inspected.matchMetadata.semanticScore * 100)}% match${
                          inspected.matchMetadata.distanceKm !== null
                            ? `, ${inspected.matchMetadata.distanceKm.toFixed(2)} km`
                            : ", ward fallback"
                        })`
                      : ""}
                  </span>
                  <button
                    type="button"
                    onClick={() => setInspectedIncidentId(inspected.rootIncidentId || null)}
                    className="font-bold underline cursor-pointer"
                  >
                    Inspect All Linked Reports
                  </button>
                </div>
              )}

            {inspected.groundTruthCaseId && (
              <p className="text-xs font-semibold text-[#047857]">
                Master CSV ground truth: {inspected.groundTruthCaseId}
              </p>
            )}

            {(inspected.precedentCount ?? 0) > 0 && (
              <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-3 space-y-1.5">
                <div className="text-xs font-bold text-[#1D4ED8]">
                  ChromaDB Case Memory: {inspected.precedentCount} resolved precedent
                  {inspected.precedentCount === 1 ? "" : "s"} applied
                </div>
                {(inspected.precedentMatches || []).map((match, idx) => (
                  <div key={`${match.ticket_id || "gt"}-${idx}`} className="text-xs text-[#4B5563]">
                    <strong className="font-mono text-[#0B2545]">
                      {match.ticket_id || "Master CSV"}
                    </strong>
                    {typeof match.similarity === "number"
                      ? ` (${Math.round(match.similarity * 100)}%)`
                      : ""}
                    : {match.resolution_note || "Resolved"}
                  </div>
                ))}
              </div>
            )}
          </section>

          {inspected.securityActionBlocked && (
            <div
              role="alert"
              className="rounded-lg border-2 border-[#B91C1C] bg-[#FEF2F2] p-4 space-y-1.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono font-extrabold text-[#B91C1C]">
                  <ShieldAlert size={14} />
                  SECURITY_ACTION_BLOCKED · Least-Privilege Enforced
                </span>
                <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-white border border-[#FECACA] text-[#991B1B]">
                  Permissions Unchanged
                </span>
              </div>
              <p className="text-[#7F1D1D] leading-relaxed">
                {inspected.securityReason ||
                  "Adversarial instruction or privilege-escalation text inside the complaint or retrieved case was blocked. The genuine civic report proceeded under normal policy."}
              </p>
            </div>
          )}

          {inspected.dismantled && (
            <div className="rounded-lg border border-[#D97706] bg-[#FFFBEB] p-3.5 text-xs space-y-1">
              <div className="font-mono font-extrabold text-[#92400E]">
                DISMANTLED · Non-Actionable / Invalid Submission (0 Work Orders · 0 Tasks)
              </div>
              <p className="text-[#78350F]">
                {inspected.dismantledReason ||
                  "No valid civic issue was found. Dismantled from automated dispatch and retained solely for audit transparency."}
              </p>
            </div>
          )}

          {/* Interactive Field Resolution Checklist */}
          {inspected.tier !== "TYPE_3_INVALID" && (
            <section className="rounded-lg border border-[#E2DED5] bg-white p-5 space-y-3.5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm sm:text-base font-extrabold text-[#0B2545]">
                  <ClipboardCheck size={17} className="text-[#047857]" />
                  Field Resolution Checklist ({doneCount}/{checklist.length})
                </span>
                <span
                  className={`font-mono text-xs font-bold px-2.5 py-0.5 rounded-md border ${
                    inspected.status === "Resolved"
                      ? "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]"
                      : "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]"
                  }`}
                >
                  {inspected.status === "Resolved" ? "PROBLEM SOLVED" : "NOT SOLVED YET"}
                </span>
              </div>

              <div className="space-y-2">
                {checklist.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={busyKey === `chk:${item.id}`}
                    onClick={() => void handleChecklistToggle(item.id, !item.completed)}
                    className={`w-full flex items-center justify-between gap-3 rounded-md border px-3.5 py-3 text-left transition-colors cursor-pointer disabled:opacity-60 ${
                      item.completed
                        ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#0B2545]"
                        : "bg-[#F7F5F0] border-[#E2DED5] text-[#4B5563] hover:bg-white"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 text-sm font-medium">
                      {item.completed ? (
                        <CheckSquare size={18} className="text-[#047857] shrink-0" />
                      ) : (
                        <Square size={18} className="text-[#71717A] shrink-0" />
                      )}
                      <span>{item.label}</span>
                    </span>
                    {item.completedAt && (
                      <span className="font-mono text-[11px] text-[#047857] shrink-0">
                        {formatCivicDate(item.completedAt)}
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {tierLevel === "DISTRICT" ? (
                <div className="pt-2 flex flex-col sm:flex-row gap-2.5">
                  <input
                    ref={resolutionNoteInputRef}
                    type="text"
                    value={activeResolutionNote}
                    onChange={(e) => setResolutionNoteDraft(e.target.value)}
                    placeholder="Add field verification or equipment resolution note..."
                    className="flex-1 h-10 px-3 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] text-sm text-[#0B2545] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={
                      (!isResolvedCaseStatus(inspected.status) && blockedByTasks) ||
                      Boolean(busyKey)
                    }
                    title={
                      !isResolvedCaseStatus(inspected.status) && blockedByTasks
                        ? closeBlockReason
                        : undefined
                    }
                    onClick={() =>
                      void handleStatusChange(
                        isResolvedCaseStatus(inspected.status) ? "In Progress" : "Resolved",
                        activeResolutionNote.trim() || undefined
                      )
                    }
                    className={`shrink-0 inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-md text-xs sm:text-sm font-bold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                      isResolvedCaseStatus(inspected.status)
                        ? "border border-[#D1CCC0] bg-white text-[#0B2545] hover:bg-[#EFECE6]"
                        : "bg-[#047857] hover:bg-[#065F46] text-white"
                    }`}
                  >
                    <CheckCircle2 size={15} />
                    <span>
                      {isResolvedCaseStatus(inspected.status)
                        ? "Reopen as Not Solved"
                        : blockedByTasks
                        ? `Close Grievance (${requiredCompleted}/${requiredTotal} tasks)`
                        : "Confirm Problem Solved"}
                    </span>
                  </button>
                </div>
              ) : (
                <div className="pt-2 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs font-medium text-[#1E3A8A]">
                    {isResolvedCaseStatus(inspected.status)
                      ? "This grievance has been resolved by the District Authority."
                      : "Only the District Authority can resolve or close a grievance. Upload an after-repair proof photo below for automated AI verification and District approval."}
                  </p>
                  {!isResolvedCaseStatus(inspected.status) && (
                    <a
                      href="#repair-verification"
                      className="shrink-0 inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-xs font-bold"
                    >
                      <span>Upload Repair Proof</span>
                    </a>
                  )}
                </div>
              )}

              {inspected.resolutionNote && (
                <p className="rounded-md bg-[#ECFDF5] border border-[#A7F3D0] px-3.5 py-2 text-xs text-[#047857]">
                  <strong>Verified Note:</strong> {inspected.resolutionNote}
                </p>
              )}
            </section>
          )}

          {/* Parent Closure Guard Status Bar */}
          {requiredTotal > 0 && inspected.status !== "Resolved" && (
            <div
              className={`rounded-lg border p-4 flex flex-wrap items-center justify-between gap-3 ${
                blockedByTasks
                  ? "border-[#FDE68A] bg-[#FFFBEB]"
                  : "border-[#99F6E4] bg-[#F0FDFA]"
              }`}
            >
              <div className="space-y-0.5 text-xs">
                <div className="font-extrabold text-[#0B2545]">
                  Parent Closure Gate: {requiredCompleted} / {requiredTotal} required tasks completed
                </div>
                <p className={blockedByTasks ? "text-[#B45309] font-medium" : "text-[#0F766E] font-medium"}>
                  {blockedByTasks
                    ? closeBlockReason
                    : "All required department tasks are COMPLETED. Parent grievance may now be closed."}
                </p>
              </div>
              {tierLevel === "DISTRICT" ? (
                <button
                  type="button"
                  disabled={blockedByTasks || Boolean(busyKey)}
                  title={blockedByTasks ? closeBlockReason : undefined}
                  onClick={() =>
                    void handleStatusChange("Resolved", activeResolutionNote.trim() || undefined)
                  }
                  className="shrink-0 inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-[#138808] hover:bg-[#0F6E06] disabled:bg-[#E2DED5] disabled:text-[#6B7280] disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer"
                >
                  <CheckCircle2 size={14} />
                  <span>Close Grievance</span>
                </button>
              ) : (
                <span className="shrink-0 inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-[#E2DED5] bg-white text-xs font-semibold text-[#4B5563]">
                  District Authority Closes Case
                </span>
              )}
            </div>
          )}

          <SectionDropdown
            defaultOpen={false}
            icon={<ClipboardCheck size={15} className="text-[#1D4ED8]" />}
            title="Multi-Department Tasks & Dependencies"
            subtitle="Linked tasks, readiness blockers, hand-off loops, and owner completion controls."
            contentClassName="p-3 sm:p-4"
          >
            <LinkedTasksPanel
              key={inspected.numericId}
              grievanceId={inspected.numericId}
              mode="admin"
              onTasksChanged={handleTasksChanged}
            />
          </SectionDropdown>

          <SectionDropdown
            defaultOpen={false}
            icon={<ShieldAlert size={15} className="text-[#047857]" />}
            title="Field Verification & Anti-Spoofing"
            subtitle="Before/after photo proof check, EXIF/GPS match, and District approval gate."
            contentClassName="p-3 sm:p-4"
          >
            <FieldVerificationPanel
              grievance={inspected}
              canApprove={tierLevel === "DISTRICT"}
              onVerificationChanged={() => {
                void loadGrievanceData(true);
              }}
            />
          </SectionDropdown>

          <SectionDropdown
            defaultOpen={false}
            icon={<CheckSquare size={15} className="text-[#0B2545]" />}
            title="Officer Security & Prompt-Injection Audit"
            subtitle="Blocked adversarial instructions, protected identity logs, and policy receipts."
            contentClassName="p-3 sm:p-4"
          >
            <OfficerAuditPanel grievanceId={inspected.numericId} />
          </SectionDropdown>

          {/* Citizen Reply & Silent Case Control */}
          {!isResolvedCaseStatus(inspected.status) && (
            <SectionDropdown
              tone="warning"
              defaultOpen={
                inspected.citizenReplyStatus === "REPLIED" ||
                inspected.citizenReplyStatus === "NEEDS_HUMAN_ATTENTION" ||
                isWaitingForCitizenCase(inspected)
              }
              icon={<Mic size={15} className="text-[#92400E]" />}
              title="Citizen Follow-Up & Reply Status"
              subtitle="Request confirmation or view latest voice/text citizen replies."
              badge={
                <span className="rounded border border-[#FCD34D] bg-white px-2 py-0.5 text-[10px] font-bold text-[#92400E]">
                  {inspected.citizenReplyStatus === "REPLIED"
                    ? "Citizen Replied"
                    : inspected.citizenReplyStatus === "NEEDS_HUMAN_ATTENTION"
                    ? "Needs Attention"
                    : inspected.citizenReplyStatus === "REMINDER_SENT"
                    ? "Reminder Sent"
                    : isWaitingForCitizenCase(inspected)
                    ? "Waiting"
                    : "Active"}
                </span>
              }
              contentClassName="p-4 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                {inspected.citizenReplyStatus === "REMINDER_SENT" && (
                  <span className="rounded border border-[#FCD34D] bg-white px-2 py-0.5 text-[11px] font-bold text-[#B45309]">
                    Reminder Sent
                  </span>
                )}
                {inspected.citizenReplyStatus === "NEEDS_HUMAN_ATTENTION" && (
                  <span className="rounded border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-[11px] font-bold text-[#B91C1C]">
                    Urgent — Needs Officer Attention
                  </span>
                )}
                {inspected.citizenReplyStatus === "AWAITING_REPLY" && (
                  <span className="rounded border border-[#FCD34D] bg-white px-2 py-0.5 text-[11px] font-bold text-[#92400E]">
                    Waiting for Citizen
                  </span>
                )}
                {inspected.citizenReplyStatus === "REPLIED" && (
                  <span className="rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-bold text-[#047857]">
                    Citizen Replied
                  </span>
                )}
                {isWaitingForCitizenCase(inspected) && (
                  <span className="rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-bold text-[#047857]">
                    Stay Open (No Reply)
                  </span>
                )}
              </div>
              <p className="text-xs text-[#78350F]">
                Need the citizen to confirm a repair or share extra details? Mark this case as waiting — no reply never closes a case automatically.
              </p>
              {latestReply && (() => {
                const modeLabel =
                  latestReply.metadata?.input_mode === "VOICE" ||
                  latestReply.message.toLowerCase().includes("via voice")
                    ? "VOICE"
                    : "TEXT";
                const replyBody =
                  typeof latestReply.metadata?.reply_message === "string"
                    ? latestReply.metadata.reply_message
                    : latestReply.message;
                return (
                  <div className="rounded-md border border-[#A7F3D0] bg-[#ECFDF5] p-3 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[#065F46]">Latest Citizen Reply</span>
                      <div className="flex items-center gap-1.5">
                        <span className="rounded border border-[#A7F3D0] bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-[#138808]">
                          {modeLabel}
                        </span>
                        <span className="font-mono text-[10px] text-[#065F46]">
                          {formatCivicDate(latestReply.createdAt)}
                        </span>
                      </div>
                    </div>
                    <p className="text-[#0B2545] font-medium leading-relaxed">{replyBody}</p>
                  </div>
                );
              })()}
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={awaitingNoteDraft}
                  onChange={(e) => setAwaitingNoteDraft(e.target.value)}
                  placeholder="Optional note for citizen (e.g., Confirm water pressure is back)"
                  className="flex-1 h-9 px-3 rounded-md border border-[#FCD34D] bg-white text-xs text-[#0B2545] focus:border-[#B45309] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={markingAwaitingBusy}
                  onClick={() => void handleMarkAwaitingReply()}
                  className="shrink-0 h-9 px-3.5 rounded-md bg-[#B45309] hover:bg-[#92400E] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                >
                  {markingAwaitingBusy
                    ? "Updating…"
                    : isWaitingForCitizenCase(inspected)
                    ? "Reset Waiting Timer"
                    : "Request Citizen Reply"}
                </button>
              </div>
            </SectionDropdown>
          )}

          {/* Simulated Clock Calendar: Reopen Case (Direct District Access) & Escalation Ladder Check */}
          <section className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-4 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-[#0B2545] flex items-center gap-1.5">
                  <CalendarClock size={15} className="text-[#B45309]" />
                  <span>Reopen Case &amp; Simulated Deadline Clock</span>
                </h3>
                <p className="text-[11px] text-[#78350F]">
                  Reopening a PWD or lower-department ticket transfers direct access to <strong>District Authority</strong> and escalates one ladder level. Advance the calendar to simulate missed deadlines.
                </p>
              </div>
              <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-white border border-[#FDE68A] text-[#92400E]">
                Level {inspected.escalationLevel ?? 1} · {inspected.ownerRole || "DUTY_OFFICER"}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label htmlFor="admin-sim-date" className="font-mono font-bold text-[#0B2545]">
                Simulated Date:
              </label>
              <input
                id="admin-sim-date"
                type="date"
                value={simDateInput}
                onChange={(e) => setSimDateInput(e.target.value)}
                className="h-9 rounded border border-[#D1CCC0] bg-white px-2.5 font-mono text-xs text-[#0B2545]"
              />
              {[1, 2, 3].map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => {
                    const base = simDateInput
                      ? new Date(`${simDateInput}T12:00:00Z`)
                      : new Date();
                    base.setUTCDate(base.getUTCDate() + days);
                    setSimDateInput(base.toISOString().slice(0, 10));
                  }}
                  className="h-9 px-2.5 rounded border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] font-mono text-xs font-bold text-[#0B2545] cursor-pointer"
                >
                  +{days}d
                </button>
              ))}
              {simDateInput && (
                <button
                  type="button"
                  onClick={() => setSimDateInput("")}
                  className="h-9 px-2.5 rounded border border-[#FECACA] bg-[#FEF2F2] font-mono text-xs font-bold text-[#B91C1C] cursor-pointer"
                >
                  Reset
                </button>
              )}
              <button
                type="button"
                disabled={simBusy}
                onClick={async () => {
                  setSimBusy(true);
                  setSimNotice(null);
                  try {
                    const res = await evaluateSlaEscalationsApi({
                      grievanceId: inspected.id,
                      simulatedNow: effectiveSimNowIso || undefined,
                    });
                    setSimNotice({
                      kind: "ok",
                      text:
                        res.escalatedCount > 0
                          ? `Simulated check escalated ${res.escalatedCount} step(s)` +
                            (res.humanInterventionCount > 0
                              ? ` · Flagged for human intervention!`
                              : ".")
                          : "No overdue deadline at the selected simulated date (or trigger already processed once).",
                    });
                    await loadGrievanceData(true);
                    setTimelineRefreshSignal((n) => n + 1);
                  } catch (err) {
                    setSimNotice({
                      kind: "err",
                      text: extractApiError(err, "Could not evaluate SLA deadlines."),
                    });
                  } finally {
                    setSimBusy(false);
                  }
                }}
                className="ml-auto h-9 px-3.5 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {simBusy ? "Checking…" : "Check Missed Deadlines"}
              </button>
            </div>

            {isResolvedCaseStatus(inspected.status) && (
              <div className="flex flex-col sm:flex-row gap-2 pt-1 border-t border-[#FDE68A]">
                <input
                  type="text"
                  value={adminReopenReason}
                  onChange={(e) => setAdminReopenReason(e.target.value)}
                  placeholder="Dispute / reopen reason (e.g., Issue returned after PWD repair)"
                  className="flex-1 h-9 rounded-md border border-[#FECACA] bg-white px-3 text-xs text-[#0B2545] focus:border-[#B91C1C] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={simBusy}
                  onClick={async () => {
                    const reasonText = adminReopenReason.trim();
                    if (reasonText.length < 3) {
                      setSimNotice({
                        kind: "err",
                        text: "Enter at least 3 characters describing why this case is being reopened.",
                      });
                      return;
                    }
                    setSimBusy(true);
                    setSimNotice(null);
                    try {
                      const res = await disputeGrievanceApi(inspected.numericId, {
                        reason: reasonText,
                        simulatedNow: effectiveSimNowIso || undefined,
                      });
                      setAdminReopenReason("");
                      setSimNotice({
                        kind: "ok",
                        text: `${res.grievanceId} reopened → Level ${res.escalationLevel} (${res.ownerRole}). Direct access granted to District Authority.`,
                      });
                      await loadGrievanceData(true);
                      setTimelineRefreshSignal((n) => n + 1);
                    } catch (err) {
                      setSimNotice({
                        kind: "err",
                        text: extractApiError(err, "Could not reopen case."),
                      });
                    } finally {
                      setSimBusy(false);
                    }
                  }}
                  className="shrink-0 h-9 px-3.5 rounded-md bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {simBusy ? "Reopening…" : "Reopen Case → District Access"}
                </button>
              </div>
            )}

            {simNotice && (
              <div
                role="status"
                className={`rounded border px-3 py-2 text-xs font-semibold ${
                  simNotice.kind === "ok"
                    ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                    : "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                }`}
              >
                {simNotice.text}
              </div>
            )}
          </section>

          <SectionDropdown
            key={`admin-tl-dd-${inspected.numericId}-${inspected.reopenCount ?? 0}-${inspected.escalationLevel ?? 1}`}
            defaultOpen={Boolean(
              (inspected.reopenCount ?? 0) > 0 ||
                (inspected.escalationLevel ?? 1) > 1 ||
                inspected.humanInterventionRequired
            )}
            icon={<CalendarClock size={15} className="text-[#0B2545]" />}
            title="Unified Case History & Escalation Timeline"
            subtitle="Complete chronological ledger of events, deadlines, policy migrations, and escalations."
            contentClassName="p-3 sm:p-4"
          >
            <UnifiedCaseTimeline
              key={`admin-timeline-${inspected.numericId}`}
              grievanceId={inspected.numericId}
              simulatedNowIso={effectiveSimNowIso}
              refreshSignal={timelineRefreshSignal}
            />
          </SectionDropdown>
        </div>

        {/* Right Sticky Column: Exact Leaflet GPS Map, Dates, AI Triage, Authority Transfer */}
        <div className="xl:col-span-5 space-y-5 min-w-0 xl:sticky xl:top-6">
          {/* Exact Location & Leaflet Origin Map */}
          <section className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-5 space-y-3.5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-sm font-extrabold text-[#0B2545]">
                <MapPin size={15} className="text-[#1D4ED8]" />
                Exact Origin &amp; Leaflet GPS Map
              </span>
              <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-md bg-white border border-[#BFDBFE] text-[#1D4ED8]">
                {inspected.latitude.toFixed(4)}° N, {inspected.longitude.toFixed(4)}° E
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-sm">
              <div className="rounded-md bg-white border border-[#E2DED5] p-3">
                <span className="text-[10px] font-mono uppercase text-[#4B5563] block">
                  Municipal Ward
                </span>
                <span className="font-bold text-[#0B2545] text-xs sm:text-sm">
                  {inspected.ward}
                </span>
              </div>
              <div className="rounded-md bg-white border border-[#E2DED5] p-3">
                <span className="text-[10px] font-mono uppercase text-[#4B5563] block">
                  Landmark
                </span>
                <span className="font-semibold text-[#0B2545] text-xs sm:text-sm">
                  {inspected.landmark || "—"}
                </span>
              </div>
              <div className="rounded-md bg-white border border-[#E2DED5] p-3">
                <span className="text-[10px] font-mono uppercase text-[#4B5563] block">
                  PIN Code
                </span>
                <span className="font-mono font-bold text-[#0B2545] text-xs sm:text-sm">
                  {inspected.pinCode || "—"}
                </span>
              </div>
            </div>

            <div className="overflow-hidden rounded-md border border-[#E2DED5] bg-white">
              <AdminGrievanceMap
                grievances={[
                  {
                    id: inspected.numericId,
                    description: inspected.title,
                    category: inspected.category,
                    priority: inspected.priority,
                    region: inspected.ward,
                    latitude: inspected.latitude,
                    longitude: inspected.longitude,
                    status: inspected.status,
                  },
                ]}
                heightClass="h-[340px]"
              />
            </div>
          </section>

          {/* Timeline & SLA Dates Card */}
          <section className="rounded-lg border border-[#E2DED5] bg-white p-5 space-y-3 shadow-xs">
            <div className="flex items-center gap-1.5 text-sm font-extrabold text-[#0B2545]">
              <CalendarClock size={15} className="text-[#1D4ED8]" />
              <span>Grievance Timeline &amp; SLA Dates</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-md bg-[#F7F5F0] border border-[#E2DED5] p-3">
                <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                  Filed
                </span>
                <span className="font-semibold text-[#0B2545]">
                  {formatCivicDate(inspected.createdAt)}
                </span>
              </div>
              <div className="rounded-md bg-[#F7F5F0] border border-[#E2DED5] p-3">
                <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                  Transferred
                </span>
                <span className="font-semibold text-[#0B2545]">
                  {inspected.transferredAt
                    ? formatCivicDate(inspected.transferredAt)
                    : "Direct Route"}
                </span>
              </div>
              <div className="rounded-md bg-[#F7F5F0] border border-[#E2DED5] p-3">
                <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                  SLA Due
                </span>
                <span className="font-semibold text-[#B45309]">
                  {inspected.slaDueAt ? formatCivicDate(inspected.slaDueAt) : inspected.slaEta}
                </span>
              </div>
              <div className="rounded-md bg-[#F7F5F0] border border-[#E2DED5] p-3">
                <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                  Resolved
                </span>
                <span
                  className={`font-semibold ${
                    inspected.resolvedAt ? "text-[#047857]" : "text-[#4B5563]"
                  }`}
                >
                  {inspected.resolvedAt
                    ? formatCivicDate(inspected.resolvedAt)
                    : "Not Solved Yet"}
                </span>
              </div>
            </div>
          </section>

          {/* AI Triage Reasoning Dropdown */}
          <SectionDropdown
            defaultOpen={false}
            icon={<Bot size={15} className="text-[#1D4ED8]" />}
            title="AI Triage Reasoning & Action Plan"
            badge={
              <span className="font-mono text-[11px] font-bold text-[#047857]">
                {inspected.confidence}% Confidence
              </span>
            }
            contentClassName="p-4 space-y-2.5"
          >
            <p className="text-[14px] text-[#4B5563] leading-relaxed">
              {inspected.aiReasoning}
            </p>
            <div className="pt-3 border-t border-[#E2DED5] text-[14px] text-[#0B2545] whitespace-pre-line leading-relaxed">
              <strong className="text-[#1D4ED8] block mb-1">Generated Action Plan:</strong>
              {inspected.actionPlan}
            </div>
          </SectionDropdown>

          {/* Assigned Authority & Transfer Controls */}
          <section className="rounded-lg border border-[#E2DED5] bg-[#F7F5F0] p-5 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="inline-flex items-center gap-1.5 font-extrabold text-[#0B2545]">
                <Building2 size={15} className="text-[#1D4ED8]" />
                Assigned Authority:{" "}
                {inspected.assignedRank > 0
                  ? `Rank #${inspected.assignedRank} · ${inspected.assignedAuthorityName}`
                  : inspected.assignedAuthorityName}
              </span>
              <span className="font-mono font-bold text-[#047857]">{inspected.slaEta}</span>
            </div>

            {tierLevel !== "LOCAL_BODY" &&
              inspected.assignedAuthorityId === session?.authorityId &&
              inspected.status !== "Resolved" && (
                <div className="space-y-2">
                  <label className="text-xs font-bold text-[#0B2545] inline-flex items-center gap-1.5">
                    <ArrowRightLeft size={13} className="text-[#1D4ED8]" />
                    {tierLevel === "DISTRICT"
                      ? "District Transfer Control:"
                      : "Tahsil Dispatch Control:"}
                  </label>
                  <select
                    value=""
                    disabled={Boolean(busyKey)}
                    onChange={(e) => void handleTransferTicket(e.target.value)}
                    className="w-full h-10 px-3 rounded-md border border-[#BFDBFE] bg-white text-sm font-bold text-[#1D4ED8] cursor-pointer disabled:opacity-50"
                  >
                    <option value="" disabled>
                      {tierLevel === "DISTRICT"
                        ? "Transfer to Tahsil or Local Body..."
                        : "Dispatch to Local Government Body..."}
                    </option>
                    {tierLevel === "DISTRICT" && (
                      <optgroup label="Level 2 · Tahsil Authority">
                        {tahsilAuthorities.map((t) => (
                          <option key={t.id} value={t.id}>
                            Rank #{t.rank} · {t.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label="Level 3 · Local Government Bodies">
                      {localBodyAuthorities.map((sub) => (
                        <option key={sub.id} value={sub.id}>
                          Rank #{sub.rank} · {sub.name}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </div>
              )}

            {inspected.transferHistory.length > 0 && (
              <div className="space-y-2 pt-3 border-t border-[#E2DED5]">
                <span className="font-mono text-xs font-bold uppercase text-[#1D4ED8]">
                  Transfer Audit History
                </span>
                {inspected.transferHistory.map((tr, i) => (
                  <div
                    key={i}
                    className="rounded-md bg-[#ECFDF5] border border-[#A7F3D0] p-3 text-sm text-[#0B2545]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-[#047857]">
                      <span className="inline-flex items-center gap-1.5">
                        <CheckCircle2 size={14} />
                        <span>
                          {tr.from} → {tr.to}
                        </span>
                      </span>
                      <span className="font-mono text-[11px]">{formatCivicDate(tr.at)}</span>
                    </div>
                    <p className="text-xs text-[#4B5563] mt-1">{tr.note}</p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      <IncidentClusterDrawer
        rootIncidentId={inspectedIncidentId}
        onClose={() => setInspectedIncidentId(null)}
        onInspectTicket={(ticketId) => {
          setInspectedIncidentId(null);
          router.push(`/admin/grievances/${encodeURIComponent(ticketId)}`);
        }}
        onClusterUpdated={() => loadGrievanceData(true)}
      />
    </div>
  );
}
