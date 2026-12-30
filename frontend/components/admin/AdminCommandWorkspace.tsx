"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  BarChart3,
  Bot,
  Building2,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  Crown,
  Edit3,
  FastForward,
  FileCode2,
  FileSpreadsheet,
  Flame,
  GitMerge,
  Layers,
  Map as MapIcon,
  MapPin,
  Mic,
  Monitor,
  Navigation,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Square,
  CheckSquare,
  Trash2,
  X,
} from "lucide-react";

import OfficerKpiGrid from "@/components/admin/OfficerKpiGrid";
import AdminProvisioningPanel from "@/components/admin/AdminProvisioningPanel";
import OfficerAuditPanel from "@/components/admin/OfficerAuditPanel";
import FieldVerificationPanel from "@/components/admin/FieldVerificationPanel";
import LivePolicyManagerPanel from "@/components/admin/LivePolicyManagerPanel";
import PolicyReadinessPanel from "@/components/admin/PolicyReadinessPanel";
import SupervisorAlertsPanel from "@/components/admin/SupervisorAlertsPanel";
import IncidentClusterDrawer from "@/components/admin/IncidentClusterDrawer";
import ProactiveSlaPanel from "@/components/admin/ProactiveSlaPanel";
import AutonomousActionsPanel from "@/components/admin/AutonomousActionsPanel";
import RecurringHotspotsPanel from "@/components/admin/RecurringHotspotsPanel";
import LinkedTasksPanel from "@/components/LinkedTasksPanel";
import UnifiedCaseTimeline, { getEscalationBadgeMeta } from "@/components/UnifiedCaseTimeline";
import JudgeCsvRunner from "@/components/JudgeCsvRunner";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import ElectricBorder from "@/components/ElectricBorder";
import SpotlightCard from "@/components/SpotlightCard";
import type { HotspotPoint, MapGrievance } from "@/components/AdminGrievanceMap";
import { useDebounce } from "@/hooks/use-debounce";
import { useAdminSession } from "@/lib/admin-auth";
import api, { extractApiError } from "@/lib/api";
import { playAlert, playNotification } from "@/lib/sound";
import {
  batchUpdateAuthorityRanks,
  checkSilentFollowupsApi,
  evaluateSlaEscalationsApi,
  fetchAdminGrievances,
  fetchAuthorities,
  fetchHotspotAnalysis,
  markAwaitingCitizenReplyApi,
  replaceCachedGrievance,
  sendAdminStatusUpdate,
  sendChecklistUpdate,
  sendGrievanceTransfer,
} from "@/lib/grievance-api";

const AdminGrievanceMap = dynamic(() => import("@/components/AdminGrievanceMap"), {
  ssr: false,
  loading: () => (
    <div className="h-[320px] flex items-center justify-center rounded-md border border-[#E2DED5] bg-[#F7F5F0] font-mono text-xs text-[#4B5563]">
      Loading GIS map…
    </div>
  ),
});

const AdminAnalyticsPanel = dynamic(() => import("@/components/AdminAnalyticsPanel"), {
  ssr: false,
  loading: () => (
    <div className="h-[320px] flex items-center justify-center rounded-lg border border-[#E2DED5] bg-white font-mono text-xs text-[#4B5563]">
      Loading forecast analytics…
    </div>
  ),
});
import {
  formatCivicDate,
  formatPlainStatusLabel,
  getChecklistForGrievance,
  getPolicyVersionBadgeClass,
  useAuthoritiesStore,
  useGrievancesStore,
  type AuthorityNode,
  type GrievanceStatus,
  type GrievanceTasksBundle,
  type GrievanceTier,
  type HotspotAnalysisBundle,
  type SimulatedGrievance,
} from "@/lib/grievance-store";

export type CommandTabKey =
  | "queue"
  | "hotspots"
  | "escalations"
  | "actions"
  | "judge-csv"
  | "live-policy"
  | "hierarchy"
  | "map"
  | "analytics";

interface AdminCommandWorkspaceProps {
  initialTab?: CommandTabKey;
}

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

const QUEUE_PAGE_SIZE = 20;

export default function AdminCommandWorkspace({
  initialTab = "queue",
}: AdminCommandWorkspaceProps) {
  const pathname = usePathname();
  const router = useRouter();
  const session = useAdminSession();
  const grievances = useGrievancesStore();
  const authorities = useAuthoritiesStore();

  const [tabOverride, setTabOverride] = useState<{ path: string; tab: CommandTabKey } | null>(
    null
  );
  const activeTab =
    tabOverride && tabOverride.path === pathname ? tabOverride.tab : initialTab;

  useEffect(() => {
    const onAdminNavTab = (event: Event) => {
      const custom = event as CustomEvent<{ tab?: CommandTabKey }>;
      if (custom.detail?.tab) {
        setTabOverride({ path: pathname, tab: custom.detail.tab });
      }
    };
    window.addEventListener("lokvani:admin-nav-tab", onAdminNavTab);
    return () => window.removeEventListener("lokvani:admin-nav-tab", onAdminNavTab);
  }, [pathname]);

  const handleSelectWorkspaceTab = useCallback(
    (tab: CommandTabKey) => {
      const routeMap: Partial<Record<CommandTabKey, string>> = {
        queue: "/admin",
        hotspots: "/admin/hotspots",
        "live-policy": "/admin/policy-lab",
        map: "/admin/map",
        analytics: "/admin/analytics",
      };
      const targetRoute = routeMap[tab];
      if (targetRoute && pathname !== targetRoute) {
        setTabOverride(null);
        router.push(targetRoute);
      } else {
        setTabOverride({ path: pathname, tab });
      }
    },
    [pathname, router]
  );
  const [tierFilter, setTierFilter] = useState<"ALL" | "WAITING_FOR_CITIZEN" | GrievanceTier>("ALL");
  const [tahsilScope, setTahsilScope] = useState<"OWN_QUEUE" | "LOCAL_BODIES">("OWN_QUEUE");
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedSearch = useDebounce(searchQuery, 300);
  const [queuePage, setQueuePage] = useState(0);
  const refreshAbortRef = useRef<AbortController | null>(null);
  const [groupByIncident, setGroupByIncident] = useState(true);
  const [expandedClusters, setExpandedClusters] = useState<Record<string, boolean>>({});
  const [inspectedIncidentId, setInspectedIncidentId] = useState<string | null>(null);
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [inspectedTasksBundle, setInspectedTasksBundle] = useState<GrievanceTasksBundle | null>(null);
  const [resolutionNoteDraft, setResolutionNoteDraft] = useState("");
  const [workflowError, setWorkflowError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [busyTicketKey, setBusyTicketKey] = useState<string | null>(null);

  const [showAddAuthority, setShowAddAuthority] = useState(false);
  const [newAuth, setNewAuth] = useState({
    name: "",
    department: "",
    jurisdiction: "",
    headTitle: "",
    contactEmail: "",
    slaHours: 24,
    rank: 9,
  });
  const [editingAuthId, setEditingAuthId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<AuthorityNode | null>(null);
  const [hotspotAnalysis, setHotspotAnalysis] = useState<HotspotAnalysisBundle | null>(null);
  const [simulatedOffsetHours, setSimulatedOffsetHours] = useState<number>(0);
  const [simulatedNowIso, setSimulatedNowIso] = useState<string | null>(null);
  const [slaClockBusy, setSlaClockBusy] = useState(false);
  const [slaClockNotice, setSlaClockNotice] = useState("");
  const [followupBusy, setFollowupBusy] = useState(false);
  const [followupNotice, setFollowupNotice] = useState("");
  const [awaitingNoteDraft, setAwaitingNoteDraft] = useState("");
  const [markingAwaitingBusy, setMarkingAwaitingBusy] = useState(false);
  const [timelineRefreshSignal, setTimelineRefreshSignal] = useState(0);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      if (simulatedOffsetHours <= 0) {
        setSimulatedNowIso(null);
        return;
      }
      setSimulatedNowIso(
        new Date(Date.now() + simulatedOffsetHours * 3600_000).toISOString()
      );
    });
    return () => {
      active = false;
    };
  }, [simulatedOffsetHours]);

  const handleAdvanceSimulatedClock = (deltaHours: number) => {
    setSimulatedOffsetHours((prev) => prev + deltaHours);
    setSlaClockNotice("");
  };

  const handleResetSimulatedClock = () => {
    setSimulatedOffsetHours(0);
    setSlaClockNotice("Demo clock reset to today.");
  };

  const handleRunSlaEscalationCheck = async () => {
    if (slaClockBusy) return;
    setSlaClockBusy(true);
    setWorkflowError("");
    setSlaClockNotice("");
    try {
      const result = await evaluateSlaEscalationsApi({
        simulatedNow: simulatedNowIso || undefined,
      });
      const dayOffset = Math.round(simulatedOffsetHours / 24);
      const clockLabel =
        simulatedOffsetHours > 0
          ? `Today + ${dayOffset} ${dayOffset === 1 ? "Day" : "Days"}`
          : "Today";
      setSlaClockNotice(
        `Checked ${result.scannedCount} open ${
          result.scannedCount === 1 ? "case" : "cases"
        } (${clockLabel}): ${result.escalatedCount} moved up to next officer, ${
          result.skippedDuplicateCount
        } already checked earlier, ${
          result.humanInterventionCount
        } flagged as Needs District Collector Intervention.`
      );
      if (result.escalatedCount > 0 || result.humanInterventionCount > 0) {
        playAlert();
      }
      await fetchAdminGrievances();
      setTimelineRefreshSignal((n) => n + 1);
    } catch (requestError) {
      setWorkflowError(extractApiError(requestError, "Could not check overdue deadlines right now."));
    } finally {
      setSlaClockBusy(false);
    }
  };

  const handleCheckPendingReplies = async () => {
    if (followupBusy) return;
    setFollowupBusy(true);
    setWorkflowError("");
    setFollowupNotice("");
    try {
      const res = await checkSilentFollowupsApi(true);
      setFollowupNotice(
        `Checked ${res.scannedCount} waiting ${
          res.scannedCount === 1 ? "case" : "cases"
        }: ${res.remindersSentCount} polite ${
          res.remindersSentCount === 1 ? "reminder" : "reminders"
        } sent, ${res.needsAttentionCount} flagged as Urgent — Needs Officer Attention, ${
          res.autoClosedCount
        } closed. ${res.note}`
      );
      if (res.needsAttentionCount > 0) {
        playAlert();
      } else if (res.remindersSentCount > 0) {
        playNotification();
      }
      await fetchAdminGrievances();
      setTimelineRefreshSignal((n) => n + 1);
    } catch (requestError) {
      setWorkflowError(extractApiError(requestError, "Could not check pending citizen replies right now."));
    } finally {
      setFollowupBusy(false);
    }
  };

  const handleMarkAwaitingReply = async (grievance: SimulatedGrievance) => {
    if (markingAwaitingBusy) return;
    setMarkingAwaitingBusy(true);
    setWorkflowError("");
    try {
      const res = await markAwaitingCitizenReplyApi(
        grievance.numericId,
        awaitingNoteDraft.trim() || undefined
      );
      replaceCachedGrievance({
        ...grievance,
        citizenReplyStatus: res.citizenReplyStatus,
        awaitingReplySince: res.awaitingReplySince,
        reminderCount: res.reminderCount,
      });
      setAwaitingNoteDraft("");
      setFollowupNotice(res.message);
      await fetchAdminGrievances();
      setTimelineRefreshSignal((n) => n + 1);
    } catch (requestError) {
      setWorkflowError(extractApiError(requestError, "Could not mark case as waiting for citizen reply."));
    } finally {
      setMarkingAwaitingBusy(false);
    }
  };

  const refreshBackend = useCallback(async () => {
    refreshAbortRef.current?.abort();
    const controller = new AbortController();
    refreshAbortRef.current = controller;
    setRefreshing(true);
    setWorkflowError("");
    try {
      const [, , hsBundle] = await Promise.all([
        fetchAdminGrievances(50, 0, { signal: controller.signal }),
        fetchAuthorities(),
        fetchHotspotAnalysis({ includeHistory: true, minGapDays: 14, pattern: "ALL" }).catch(
          () => null
        ),
      ]);
      if (hsBundle && !controller.signal.aborted) {
        setHotspotAnalysis(hsBundle);
      }
    } catch (requestError) {
      if (
        (requestError as { name?: string })?.name === "AbortError" ||
        (requestError as { code?: string })?.code === "ERR_CANCELED"
      ) {
        return;
      }
      setWorkflowError(extractApiError(requestError, "Could not load the command desk data from the server."));
    } finally {
      if (!controller.signal.aborted) {
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!session?.token) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) {
        void refreshBackend();
      }
    });
    return () => {
      active = false;
    };
  }, [session?.token, refreshBackend]);

  const tierLevel = session?.level ?? "DISTRICT";
  const currentAuthority = useMemo(
    () => authorities.find((a) => a.id === session?.authorityId) ?? authorities[0],
    [authorities, session?.authorityId]
  );

  const inspected = useMemo(
    () => (inspectedId ? grievances.find((g) => g.id === inspectedId) ?? null : null),
    [grievances, inspectedId]
  );

  const grievancesRef = useRef(grievances);
  useEffect(() => {
    grievancesRef.current = grievances;
  }, [grievances]);

  const handleInspectedTasksChanged = useCallback((bundle: GrievanceTasksBundle) => {
    setInspectedTasksBundle(bundle);
    const target = grievancesRef.current.find((item) => item.numericId === bundle.grievanceDbId);
    if (
      target &&
      (target.tasksTotal !== bundle.summary.totalTasks ||
        target.tasksCompleted !== bundle.summary.completedTasks ||
        target.requiredTasksTotal !== bundle.summary.requiredTasks ||
        target.requiredTasksCompleted !== bundle.summary.requiredCompletedTasks ||
        Boolean(target.hasEscalatedTask) !== (bundle.summary.escalatedTasks > 0))
    ) {
      replaceCachedGrievance({
        ...target,
        tasksTotal: bundle.summary.totalTasks,
        tasksCompleted: bundle.summary.completedTasks,
        requiredTasksTotal: bundle.summary.requiredTasks,
        requiredTasksCompleted: bundle.summary.requiredCompletedTasks,
        hasEscalatedTask: bundle.summary.escalatedTasks > 0,
      });
    }
  }, []);

  const inspectedRequiredTotal =
    inspectedTasksBundle && inspected && inspectedTasksBundle.grievanceDbId === inspected.numericId
      ? inspectedTasksBundle.summary.requiredTasks
      : (inspected?.requiredTasksTotal ?? 0);
  const inspectedRequiredCompleted =
    inspectedTasksBundle && inspected && inspectedTasksBundle.grievanceDbId === inspected.numericId
      ? inspectedTasksBundle.summary.requiredCompletedTasks
      : (inspected?.requiredTasksCompleted ?? 0);
  const inspectedBlockedByTasks =
    inspectedRequiredTotal > 0 && inspectedRequiredCompleted < inspectedRequiredTotal;
  const inspectedCloseBlockReason =
    (inspectedTasksBundle &&
      inspected &&
      inspectedTasksBundle.grievanceDbId === inspected.numericId &&
      inspectedTasksBundle.blockingCloseReason) ||
    (inspectedBlockedByTasks
      ? `${inspectedRequiredCompleted} / ${inspectedRequiredTotal} required child tasks completed. Complete all required department tasks before closing.`
      : "");

  const tahsilAuthorities = useMemo(
    () => authorities.filter((a) => a.tierLevel === "TAHSIL" && a.active),
    [authorities]
  );

  const localBodyAuthorities = useMemo(
    () => authorities.filter((a) => a.tierLevel === "LOCAL_BODY" && a.active),
    [authorities]
  );

  const subordinateAuthorities = useMemo(
    () => authorities.filter((a) => !a.isApex).sort((a, b) => a.rank - b.rank),
    [authorities]
  );

  // Scoped grievances according to Hierarchy Level (including linked multi-department task queues)
  const scopedGrievances = useMemo(() => {
    if (tierLevel === "DISTRICT") {
      return grievances;
    }
    if (tierLevel === "TAHSIL") {
      if (tahsilScope === "LOCAL_BODIES") {
        const localIds = new Set(authorities.filter((a) => a.tierLevel === "LOCAL_BODY").map((a) => a.id));
        return grievances.filter(
          (g) =>
            localIds.has(g.assignedAuthorityId) ||
            Boolean(g.tasksPreview?.some((t) => t.ownerAuthorityId && localIds.has(t.ownerAuthorityId)))
        );
      }
      return grievances.filter((g) => g.assignedAuthorityId === session?.authorityId);
    }
    // LOCAL_BODY sees grievances assigned directly OR owning a linked child task
    return grievances.filter(
      (g) =>
        g.assignedAuthorityId === session?.authorityId ||
        Boolean(g.tasksPreview?.some((t) => t.ownerAuthorityId === session?.authorityId))
    );
  }, [authorities, grievances, session?.authorityId, tahsilScope, tierLevel]);

  const metrics = useMemo(() => {
    const type1 = scopedGrievances.filter((g) => g.tier === "TYPE_1_SENSITIVE");
    const type2 = scopedGrievances.filter((g) => g.tier === "TYPE_2_AUTOMATED");
    const type3 = scopedGrievances.filter((g) => g.tier === "TYPE_3_INVALID");
    const activeEscalated = scopedGrievances.filter(
      (g) =>
        g.tier === "TYPE_1_SENSITIVE" &&
        g.status !== "Resolved" &&
        g.status !== "RESOLVED" &&
        g.status !== "CLOSED"
    ).length;
    const actionable = type1.length + type2.length;
    const resolvedOrHandled = scopedGrievances.filter(
      (g) =>
        g.status === "Resolved" ||
        g.status === "RESOLVED" ||
        g.status === "CLOSED" ||
        g.status === "Transferred" ||
        g.status === "ASSIGNED" ||
        g.status === "AI Auto-Dispatched" ||
        g.status === "IN_PROGRESS" ||
        g.status === "In Progress"
    ).length;
    const slaPct =
      actionable > 0 ? Math.min(99, Math.round((resolvedOrHandled / actionable) * 100)) : 98;

    return {
      type1Count: type1.length,
      type2Count: type2.length,
      type3Count: type3.length,
      activeEscalated,
      slaPct,
    };
  }, [scopedGrievances]);

  const waitingForCitizenCount = useMemo(
    () => scopedGrievances.filter(isWaitingForCitizenCase).length,
    [scopedGrievances]
  );

  const urgentAttentionCount = useMemo(
    () =>
      scopedGrievances.filter(
        (g) =>
          !isResolvedCaseStatus(g.status) &&
          g.citizenReplyStatus === "NEEDS_HUMAN_ATTENTION"
      ).length,
    [scopedGrievances]
  );

  const filteredGrievances = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return scopedGrievances.filter((g) => {
      if (tierFilter === "WAITING_FOR_CITIZEN") {
        if (!isWaitingForCitizenCase(g)) return false;
      } else if (tierFilter !== "ALL" && g.tier !== tierFilter) {
        return false;
      }
      if (!q) return true;
      return (
        g.id.toLowerCase().includes(q) ||
        (g.rootIncidentId || "").toLowerCase().includes(q) ||
        g.title.toLowerCase().includes(q) ||
        g.ward.toLowerCase().includes(q) ||
        g.pinCode.toLowerCase().includes(q) ||
        g.category.toLowerCase().includes(q) ||
        g.assignedAuthorityName.toLowerCase().includes(q)
      );
    });
  }, [scopedGrievances, tierFilter, debouncedSearch]);

  const queueEntries = useMemo(() => {
    const priorityScore = (g: SimulatedGrievance) => {
      if (
        !isResolvedCaseStatus(g.status) &&
        (g.humanInterventionRequired ||
          g.status === "NEEDS_SENIOR_INTERVENTION" ||
          g.status === "HUMAN_INTERVENTION_REQUIRED")
      ) {
        return 3;
      }
      if (!isResolvedCaseStatus(g.status) && g.citizenReplyStatus === "NEEDS_HUMAN_ATTENTION") {
        return 2;
      }
      if (isWaitingForCitizenCase(g)) {
        return 1;
      }
      return 0;
    };

    if (!groupByIncident) {
      return [...filteredGrievances]
        .sort((a, b) => priorityScore(b) - priorityScore(a))
        .map((g) => ({
          key: g.id,
          representative: g,
          members: [g],
          rootIncidentId: g.rootIncidentId,
          totalLinkedCount: Math.max(g.linkedReportsCount ?? g.incidentMemberCount ?? 1, 1),
          workOrderId: g.incidentWorkOrderId || g.workOrderId,
        }));
    }

    const scopedByKey = new Map<string, SimulatedGrievance[]>();
    scopedGrievances.forEach((item) => {
      const key = item.rootIncidentId || item.id;
      const list = scopedByKey.get(key) ?? [];
      list.push(item);
      scopedByKey.set(key, list);
    });

    const seenKeys = new Set<string>();
    const entries: {
      key: string;
      representative: SimulatedGrievance;
      members: SimulatedGrievance[];
      rootIncidentId?: string;
      totalLinkedCount: number;
      workOrderId?: string;
    }[] = [];

    filteredGrievances.forEach((item) => {
      const key = item.rootIncidentId || item.id;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      const members = scopedByKey.get(key) ?? [item];
      const representative =
        members.find((m) => m.numericId === m.incidentRootGrievanceId) ?? members[0];
      const totalLinkedCount = Math.max(
        representative.linkedReportsCount ?? representative.incidentMemberCount ?? 1,
        members.length
      );
      entries.push({
        key,
        representative,
        members,
        rootIncidentId: representative.rootIncidentId,
        totalLinkedCount,
        workOrderId: representative.incidentWorkOrderId || representative.workOrderId,
      });
    });
    return entries.sort(
      (a, b) => priorityScore(b.representative) - priorityScore(a.representative)
    );
  }, [filteredGrievances, groupByIncident, scopedGrievances]);

  const queuePageCount = Math.max(1, Math.ceil(queueEntries.length / QUEUE_PAGE_SIZE));
  const safeQueuePage = Math.min(queuePage, queuePageCount - 1);
  const pagedEntries = useMemo(
    () =>
      queueEntries.slice(
        safeQueuePage * QUEUE_PAGE_SIZE,
        (safeQueuePage + 1) * QUEUE_PAGE_SIZE
      ),
    [queueEntries, safeQueuePage]
  );

  const handleTransferTicket = async (grievanceId: string, targetAuthId: string) => {
    if (!targetAuthId || busyTicketKey) return;
    const grievance = grievances.find((item) => item.id === grievanceId);
    if (!grievance) return;
    setWorkflowError("");
    setBusyTicketKey(`transfer:${grievanceId}`);
    try {
      const updated = await sendGrievanceTransfer(
        grievance,
        targetAuthId,
        `Transferred by ${session?.bodyName || "authority officer"} for specialist handling.`
      );
      replaceCachedGrievance(updated);
      if ((updated.linkedReportsCount ?? 1) > 1) {
        await fetchAdminGrievances();
      }
    } catch (requestError) {
      setWorkflowError(extractApiError(requestError, "Could not transfer this grievance."));
    } finally {
      setBusyTicketKey(null);
    }
  };

  const handleStatusChange = async (
    grievanceId: string,
    nextStatus: GrievanceStatus,
    resolutionNote?: string,
  ) => {
    if (busyTicketKey) return;
    const grievance = grievances.find((item) => item.id === grievanceId);
    if (!grievance) return;
    if ((nextStatus === "Resolved" || nextStatus === "RESOLVED") && grievance.tier === "TYPE_1_SENSITIVE" && !resolutionNote?.trim()) {
      setWorkflowError("Sensitive grievances require a human resolution note before they can be closed.");
      setInspectedId(grievance.id);
      setResolutionNoteDraft(grievance.resolutionNote ?? "");
      return;
    }
    setWorkflowError("");
    setBusyTicketKey(`status:${grievanceId}`);
    try {
      const updated = await sendAdminStatusUpdate(grievance, nextStatus, resolutionNote);
      replaceCachedGrievance(updated);
      if ((updated.linkedReportsCount ?? 1) > 1) {
        await fetchAdminGrievances();
      }
    } catch (requestError) {
      setWorkflowError(extractApiError(requestError, "Could not update grievance status."));
    } finally {
      setBusyTicketKey(null);
    }
  };

  const handleChecklistToggle = async (grievanceId: string, itemId: string, completed: boolean) => {
    if (busyTicketKey) return;
    const grievance = grievances.find((item) => item.id === grievanceId);
    if (!grievance) return;
    setWorkflowError("");
    setBusyTicketKey(`chk:${grievanceId}:${itemId}`);
    try {
      const updated = await sendChecklistUpdate(grievance, itemId, completed);
      replaceCachedGrievance(updated);
    } catch (requestError) {
      setWorkflowError(extractApiError(requestError, "Could not update the field checklist."));
    } finally {
      setBusyTicketKey(null);
    }
  };

  const handleAddAuthority = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAuth.name.trim() || !newAuth.department.trim()) return;
    setWorkflowError("");
    try {
      const parent = authorities.find((authority) => authority.tierLevel === "TAHSIL" && authority.active);
      if (!parent) throw new Error("Create an active Tahsil authority before adding a Local Body.");
      await api.post("/authorities", {
        rank: Math.max(3, newAuth.rank),
        tier_level: "LOCAL_BODY",
        parent_authority_id: parent.id,
        name: newAuth.name.trim(),
        department: newAuth.department.trim(),
        jurisdiction: newAuth.jurisdiction.trim() || "Municipal Sub-Division",
        head_title: newAuth.headTitle.trim() || "Department Nodal Officer",
        contact_email: newAuth.contactEmail.trim() || "nodal.officer@nanded.gov.in",
        sla_hours: Number(newAuth.slaHours) || 24,
        equipment_status: "Field unit provisioned",
        is_apex: false,
        active: true,
      });
      await fetchAuthorities();
      setShowAddAuthority(false);
      setNewAuth({ name: "", department: "", jurisdiction: "", headTitle: "", contactEmail: "", slaHours: 24, rank: authorities.length + 1 });
    } catch (requestError) {
      setWorkflowError(extractApiError(requestError, "Could not add this authority."));
    }
  };

  const handleMoveRank = async (id: string, direction: "up" | "down") => {
    const subs = [...subordinateAuthorities];
    const index = subs.findIndex((a) => a.id === id);
    if (index < 0) return;
    const swapIndex = direction === "up" ? index - 1 : index + 1;
    if (swapIndex < 0 || swapIndex >= subs.length) return;

    const temp = subs[index];
    subs[index] = subs[swapIndex];
    subs[swapIndex] = temp;

    try {
      await batchUpdateAuthorityRanks(
        subs.map((item, idx) => ({ id: item.id, rank: idx + 2 }))
      );
      setWorkflowError("");
    } catch (requestError) {
      setWorkflowError(extractApiError(requestError, "Could not reorder authorities."));
      await fetchAuthorities();
    }
  };

  const handleSaveEdit = async () => {
    if (!editDraft) return;
    setWorkflowError("");
    try {
      await api.put(`/authorities/${editDraft.id}`, {
        rank: editDraft.rank,
        tier_level: editDraft.tierLevel,
        parent_authority_id: editDraft.parentAuthorityId,
        name: editDraft.name,
        department: editDraft.department,
        jurisdiction: editDraft.jurisdiction,
        head_title: editDraft.headTitle,
        contact_email: editDraft.contactEmail,
        sla_hours: editDraft.slaHours,
        equipment_status: editDraft.equipmentStatus,
        active: editDraft.active,
      });
      await fetchAuthorities();
      setEditingAuthId(null);
      setEditDraft(null);
    } catch (requestError) {
      setWorkflowError(extractApiError(requestError, "Could not save authority changes."));
    }
  };

  const handleToggleActive = async (id: string) => {
    const authority = authorities.find((item) => item.id === id);
    if (!authority || authority.isApex) return;
    setWorkflowError("");
    try {
      await api.put(`/authorities/${id}`, { active: !authority.active });
      await Promise.all([fetchAuthorities(), fetchAdminGrievances()]);
    } catch (requestError) {
      setWorkflowError(extractApiError(requestError, "Could not change authority availability."));
    }
  };

  const handleDeleteAuthority = async (id: string) => {
    const target = authorities.find((a) => a.id === id);
    if (!target || target.isApex) return;
    setWorkflowError("");
    try {
      await api.delete(`/authorities/${id}`);
      await Promise.all([fetchAuthorities(), fetchAdminGrievances()]);
    } catch (requestError) {
      setWorkflowError(extractApiError(requestError, "Could not remove this authority."));
    }
  };

  const handleResetDemo = () => {
    setInspectedId(null);
    void refreshBackend();
  };

  const mapGrievances: MapGrievance[] = useMemo(
    () =>
      scopedGrievances
        .filter((g) => g.tier !== "TYPE_3_INVALID")
        .map((g) => ({
          id: g.numericId,
          description: `${g.id}: ${g.title}`,
          category: g.category,
          priority: g.priority,
          region: g.ward,
          latitude: g.latitude,
          longitude: g.longitude,
          status: g.status,
        })),
    [scopedGrievances]
  );

  const mapHotspots: HotspotPoint[] = useMemo(() => {
    if (hotspotAnalysis) {
      const recurring: HotspotPoint[] = hotspotAnalysis.recurringHotspots.map((h) => ({
        location: h.locality,
        lat: h.latitude,
        lng: h.longitude,
        complaint_count: h.totalReportsCount,
        categories: h.categoriesInvolved,
        severity: h.postRepairRecurrences >= 2 ? "High" : "Medium",
        patternType: "RECURRING_HOTSPOT",
        distinctIncidentsCount: h.distinctIncidentsCount,
        totalReportsCount: h.totalReportsCount,
        comparisonSummary: h.comparisonSummary,
        possibleRootCause: h.possibleRootCause,
        reviewStatus: h.reviewStatus,
      }));
      const singleClusters: HotspotPoint[] = hotspotAnalysis.singleIncidentClusters.map((h) => ({
        location: h.locality,
        lat: h.latitude,
        lng: h.longitude,
        complaint_count: h.totalReportsCount,
        categories: h.categoriesInvolved,
        severity: "Medium",
        patternType: "SINGLE_INCIDENT_CLUSTER",
        distinctIncidentsCount: h.distinctIncidentsCount,
        totalReportsCount: h.totalReportsCount,
        comparisonSummary: h.comparisonSummary,
        possibleRootCause: h.possibleRootCause,
        reviewStatus: h.reviewStatus,
      }));
      if (recurring.length > 0 || singleClusters.length > 0) {
        return [...recurring, ...singleClusters];
      }
    }

    const byWard = new Map<string, SimulatedGrievance[]>();
    scopedGrievances
      .filter((g) => g.tier !== "TYPE_3_INVALID")
      .forEach((g) => {
        const list = byWard.get(g.ward) ?? [];
        list.push(g);
        byWard.set(g.ward, list);
      });

    return Array.from(byWard.entries()).map(([ward, items]) => ({
      location: ward,
      lat: items[0].latitude,
      lng: items[0].longitude,
      complaint_count: items.length,
      categories: Array.from(new Set(items.map((i) => i.category))),
      severity: items.some((i) => i.priority === "Critical") ? "High" : "Medium",
    }));
  }, [hotspotAnalysis, scopedGrievances]);

  const analyticsStatusCounts = useMemo(() => {
    const pending = scopedGrievances.filter(
      (g) =>
        g.status === "Pending" ||
        g.status === "OPEN" ||
        g.status === "HUMAN_REVIEW" ||
        g.status === "HUMAN_VERIFICATION_REQUIRED" ||
        g.status === "CLARIFICATION_NEEDED" ||
        g.status === "Escalated to Rank #1"
    ).length;
    const inProgress = scopedGrievances.filter(
      (g) =>
        g.status === "ASSIGNED" ||
        g.status === "AI Auto-Dispatched" ||
        g.status === "Transferred" ||
        g.status === "IN_PROGRESS" ||
        g.status === "In Progress"
    ).length;
    const resolved = scopedGrievances.filter(
      (g) => g.status === "Resolved" || g.status === "RESOLVED" || g.status === "CLOSED"
    ).length;
    return { pending, inProgress, resolved, total: scopedGrievances.length };
  }, [scopedGrievances]);

  const tierBadge = (tier: GrievanceTier) => {
    if (tier === "TYPE_1_SENSITIVE")
      return "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]";
    if (tier === "TYPE_2_AUTOMATED")
      return "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]";
    return "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]";
  };

  const tabOptions =
    tierLevel === "LOCAL_BODY"
      ? ([
          { key: "queue", label: "Assigned Cases & Checklist", icon: ClipboardCheck },
          { key: "live-policy", label: "Policy Lab (V1–V4)", icon: FileCode2 },
          { key: "hotspots", label: "Recurring Hotspots & Root Causes", icon: Flame },
          { key: "escalations", label: "Proactive Escalations & Bottlenecks", icon: ShieldAlert },
          { key: "actions", label: "Autonomous Actions & Dispatch Log", icon: Bot },
          { key: "judge-csv", label: "Judge CSV Runner", icon: FileSpreadsheet },
          { key: "map", label: "Exact Problem Map", icon: MapIcon },
        ] as const)
      : ([
          {
            key: "queue",
            label: tierLevel === "DISTRICT" ? "Live Escalations & Transfer" : "Tahsil Dispatch Queue",
            icon: Layers,
          },
          { key: "live-policy", label: "Policy Lab (V1–V4)", icon: FileCode2 },
          { key: "hotspots", label: "Recurring Hotspots & Root Causes", icon: Flame },
          { key: "escalations", label: "Proactive Escalations & Bottlenecks", icon: ShieldAlert },
          { key: "actions", label: "Autonomous Actions & Dispatch Log", icon: Bot },
          { key: "judge-csv", label: "Judge CSV Runner", icon: FileSpreadsheet },
          { key: "hierarchy", label: "Authority Tiers & Status", icon: Crown },
          { key: "map", label: "Exact Problem Map", icon: MapIcon },
          { key: "analytics", label: "Demand Forecasting", icon: BarChart3 },
        ] as const);

  return (
    <div className="flex flex-1 flex-col space-y-6 pb-10">
      {workflowError && (
        <div role="alert" className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm font-semibold text-[#B91C1C]">
          {workflowError}
        </div>
      )}
      {/* Role-Scoped Admin Command Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[#E2DED5] pb-5">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#1D4ED8]">
              {session?.levelLabel ?? "Level 1 · District Apex"} · {session?.roleTitle ?? "District Magistrate"}
            </span>
            {currentAuthority?.equipmentStatus && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[#ECFDF5] border border-[#A7F3D0] font-mono text-xs font-semibold text-[#047857]">
                <Activity size={12} />
                {currentAuthority.equipmentStatus}
              </span>
            )}
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-[#0B2545]">
            {session?.bodyName ?? "District Collectorate Apex"}
          </h1>
          <p className="text-sm sm:text-base text-[#4B5563]">
            {tierLevel === "DISTRICT"
              ? "Review all human-intervention grievances across town, verify exact Leaflet GPS origin & dates, and route tickets to Tahsil or directly to Local Bodies."
              : tierLevel === "TAHSIL"
              ? "Evaluate town escalations routed to Tahsil, track ward coordinates & due dates, and assign execution directly to the 6 Local Government Bodies."
              : "Execute grievances transferred to your municipal body, inspect exact problem coordinates on Leaflet, complete your verification checklist, and mark issues solved."}
          </p>
        </div>

        <button
          type="button"
          onClick={handleResetDemo}
          disabled={refreshing}
          className="self-start lg:self-end inline-flex items-center gap-2 h-10 px-4 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-sm font-semibold text-[#0B2545] cursor-pointer shrink-0"
        >
          <RotateCcw size={14} />
          {refreshing ? "Refreshing…" : "Refresh Live Data"}
        </button>
      </div>

      <OfficerKpiGrid
        type1Count={metrics.type1Count}
        type2Count={metrics.type2Count}
        type3Count={metrics.type3Count}
        slaCompliancePct={metrics.slaPct}
      />

      <SupervisorAlertsPanel />

      {tierLevel !== "LOCAL_BODY" && metrics.activeEscalated > 0 && (
        <div className="relative overflow-hidden rounded-lg p-[2px]">
          <ElectricBorder
            theme="light"
            color="#DC2626"
            glowColor="#0B2545"
            borderRadius={8}
            thickness={1.5}
            intensity={0.4}
            speed={0.8}
          >
            <div className="rounded-lg bg-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border border-[#FECACA]">
              <div className="flex items-start gap-3.5">
                <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C]">
                  <Crown size={19} />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#B91C1C]">
                      Human Intervention Escalations Pending
                    </span>
                    <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-md bg-[#DC2626] text-white">
                      {metrics.activeEscalated} Active
                    </span>
                  </div>
                  <p className="text-sm sm:text-[15px] text-[#4B5563] mt-1">
                    {tierLevel === "DISTRICT"
                      ? "High-sensitivity problems require District Collectorate inspection and transfer to Tahsil or a specialized Local Body."
                      : "Escalated ward problems at Tahsil tier await dispatch to Civil Hospital, Fire Brigade, Water Board, Sanitation, PWD, or MSEDCL."}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  handleSelectWorkspaceTab("queue");
                  setTierFilter("TYPE_1_SENSITIVE");
                }}
                className="shrink-0 inline-flex items-center gap-2 h-10 px-4 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-sm font-bold cursor-pointer"
              >
                <ShieldAlert size={15} />
                Inspect Critical Queue
              </button>
            </div>
          </ElectricBorder>
        </div>
      )}

      {/* Workspace Tab Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#EFECE6] border border-[#E2DED5] p-1.5 w-fit">
          {tabOptions.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => handleSelectWorkspaceTab(tab.key)}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-bold transition-colors cursor-pointer ${
                  active
                    ? "bg-[#0B2545] text-white"
                    : "text-[#4B5563] hover:text-[#0B2545] hover:bg-white"
                }`}
              >
                <Icon size={15} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {tierLevel === "TAHSIL" && (
          <div className="flex items-center gap-1 rounded-lg border border-[#E2DED5] bg-white p-1">
            <button
              type="button"
              onClick={() => setTahsilScope("OWN_QUEUE")}
              className={`px-3 py-1.5 rounded-md text-xs font-bold cursor-pointer ${
                tahsilScope === "OWN_QUEUE"
                  ? "bg-[#1D4ED8] text-white"
                  : "text-[#4B5563] hover:bg-[#EFECE6]"
              }`}
            >
              Assigned to Tahsil ({grievances.filter((g) => g.assignedAuthorityId === session?.authorityId).length})
            </button>
            <button
              type="button"
              onClick={() => setTahsilScope("LOCAL_BODIES")}
              className={`px-3 py-1.5 rounded-md text-xs font-bold cursor-pointer ${
                tahsilScope === "LOCAL_BODIES"
                  ? "bg-[#1D4ED8] text-white"
                  : "text-[#4B5563] hover:bg-[#EFECE6]"
              }`}
            >
              Monitor Town Local Bodies
            </button>
          </div>
        )}
      </div>

      {activeTab === "queue" && (
        <div className="space-y-4">
          {/* Demo Time Controls Bar */}
          <div className="rounded-lg border border-[#E2DED5] bg-white p-4 shadow-xs space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#133B6B]">
                    <Clock size={14} />
                    Demo Time Controls
                  </span>
                  <span
                    className={`text-xs font-bold px-2.5 py-0.5 rounded-md border ${
                      simulatedOffsetHours > 0
                        ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                        : "border-[#A7F3D0] bg-[#ECFDF5] text-[#138808]"
                    }`}
                  >
                    {simulatedOffsetHours > 0 && simulatedNowIso
                      ? `Today + ${Math.round(simulatedOffsetHours / 24)} ${
                          Math.round(simulatedOffsetHours / 24) === 1 ? "Day" : "Days"
                        } (${new Date(simulatedNowIso).toLocaleDateString()})`
                      : "Today (Live Clock)"}
                  </span>
                </div>
                <p className="text-xs text-[#4B5563]">
                  Move the demo calendar forward to test Duty Officer, Supervisor, and Senior Officer deadlines without waiting in real time. Each missed deadline moves up once.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleAdvanceSimulatedClock(24)}
                  className="inline-flex items-center gap-1 h-9 px-3 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] hover:bg-white text-xs font-bold text-[#0B2545] cursor-pointer"
                >
                  <FastForward size={13} className="text-[#133B6B]" />
                  <span>Advance +1 Day</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleAdvanceSimulatedClock(48)}
                  className="inline-flex items-center gap-1 h-9 px-3 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] hover:bg-white text-xs font-bold text-[#0B2545] cursor-pointer"
                >
                  <FastForward size={13} className="text-[#133B6B]" />
                  <span>Advance +2 Days</span>
                </button>
                <button
                  type="button"
                  disabled={simulatedOffsetHours === 0}
                  onClick={handleResetSimulatedClock}
                  className="inline-flex items-center gap-1 h-9 px-3 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#F7F5F0] disabled:opacity-45 text-xs font-semibold text-[#4B5563] cursor-pointer"
                >
                  <RotateCcw size={13} />
                  <span>Reset to Today</span>
                </button>
                <button
                  type="button"
                  disabled={slaClockBusy}
                  onClick={() => void handleRunSlaEscalationCheck()}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-[#0B2545] hover:bg-[#133B6B] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                >
                  <Play size={13} />
                  <span>
                    {slaClockBusy ? "Checking Deadlines…" : "Check Overdue Deadlines"}
                  </span>
                </button>
              </div>
            </div>

            {slaClockNotice && (
              <div
                role="status"
                className="rounded-md border border-[#BFDBFE] bg-[#EBF2FA] px-3.5 py-2 text-xs font-semibold text-[#133B6B]"
              >
                {slaClockNotice}
              </div>
            )}
          </div>

          {/* Waiting for Citizen Panel & Check Pending Replies */}
          <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-4 shadow-xs space-y-2.5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-[#92400E]">
                    Waiting for Citizen
                  </span>
                  <span className="rounded-md border border-[#FCD34D] bg-white px-2 py-0.5 text-xs font-bold text-[#92400E]">
                    {waitingForCitizenCount} Open {waitingForCitizenCount === 1 ? "Case" : "Cases"}
                  </span>
                  {urgentAttentionCount > 0 && (
                    <span className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-xs font-bold text-[#B91C1C]">
                      Urgent — Needs Officer Attention ({urgentAttentionCount})
                    </span>
                  )}
                  <span className="rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-xs font-bold text-[#047857]">
                    Stay Open (No Reply)
                  </span>
                </div>
                <p className="text-xs text-[#78350F]">
                  Cases waiting for citizen details or repair confirmation never close automatically. Send reminders or bring urgent silent cases to the top of the queue.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setTierFilter((prev) =>
                      prev === "WAITING_FOR_CITIZEN" ? "ALL" : "WAITING_FOR_CITIZEN"
                    );
                    setQueuePage(0);
                  }}
                  className={`h-9 px-3.5 rounded-md border text-xs font-bold cursor-pointer transition-colors ${
                    tierFilter === "WAITING_FOR_CITIZEN"
                      ? "border-[#92400E] bg-[#92400E] text-white"
                      : "border-[#FCD34D] bg-white text-[#92400E] hover:bg-[#FEF3C7]"
                  }`}
                >
                  {tierFilter === "WAITING_FOR_CITIZEN"
                    ? "Show All Cases"
                    : `Waiting for Citizen (${waitingForCitizenCount})`}
                </button>
                <button
                  type="button"
                  disabled={followupBusy}
                  onClick={() => void handleCheckPendingReplies()}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-[#B45309] hover:bg-[#92400E] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                >
                  <Clock size={13} />
                  <span>{followupBusy ? "Checking Replies…" : "Check Pending Replies"}</span>
                </button>
              </div>
            </div>

            {followupNotice && (
              <div
                role="status"
                className="rounded-md border border-[#FCD34D] bg-white px-3.5 py-2 text-xs font-semibold text-[#78350F]"
              >
                {followupNotice}
              </div>
            )}
          </div>

          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-lg bg-white border border-[#E2DED5] p-4 shadow-xs">
            <div className="flex flex-wrap gap-1.5 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] p-1">
              {(
                [
                  { key: "ALL", label: `All (${scopedGrievances.length})` },
                  { key: "WAITING_FOR_CITIZEN", label: `Waiting for Citizen (${waitingForCitizenCount})` },
                  { key: "TYPE_1_SENSITIVE", label: `Priority Review (${metrics.type1Count})` },
                  { key: "TYPE_2_AUTOMATED", label: `Standard Dispatch (${metrics.type2Count})` },
                  ...(tierLevel === "DISTRICT"
                    ? [{ key: "TYPE_3_INVALID" as const, label: `Needs Clarification (${metrics.type3Count})` }]
                    : []),
                ] as const
              ).map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  onClick={() => {
                    setTierFilter(chip.key);
                    setQueuePage(0);
                  }}
                  className={`px-3 py-2 rounded-sm text-xs sm:text-[13px] font-semibold transition-colors cursor-pointer ${
                    tierFilter === chip.key
                      ? "bg-[#0B2545] text-white"
                      : "text-[#4B5563] hover:bg-white hover:text-[#0B2545]"
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto justify-between lg:justify-end">
              <div className="inline-flex items-center gap-1 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setGroupByIncident(true);
                    setQueuePage(0);
                  }}
                  className={`px-2.5 py-1.5 rounded-sm text-xs font-semibold cursor-pointer ${
                    groupByIncident
                      ? "bg-[#1D4ED8] text-white"
                      : "text-[#4B5563] hover:bg-white hover:text-[#0B2545]"
                  }`}
                >
                  Grouped Incidents
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGroupByIncident(false);
                    setQueuePage(0);
                  }}
                  className={`px-2.5 py-1.5 rounded-sm text-xs font-semibold cursor-pointer ${
                    !groupByIncident
                      ? "bg-[#1D4ED8] text-white"
                      : "text-[#4B5563] hover:bg-white hover:text-[#0B2545]"
                  }`}
                >
                  All Tickets ({filteredGrievances.length})
                </button>
              </div>

              <div className="relative w-full sm:w-72">
                <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#4B5563]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setQueuePage(0);
                  }}
                  placeholder="Search INC/GRV ID, ward, PIN..."
                  className="w-full h-10 pl-10 pr-3.5 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] text-sm text-[#0B2545] placeholder:text-[#71717A] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="space-y-3">
            {pagedEntries.map((entry) => {
              const g = entry.representative;
              const checklist = getChecklistForGrievance(g);
              const doneCount = checklist.filter((c) => c.completed).length;
              const isClusterExpanded = Boolean(expandedClusters[entry.key]);

              return (
                <div
                  key={entry.key}
                  className="rounded-lg bg-white border border-[#E2DED5] p-5 hover:border-[#D1CCC0] transition-colors shadow-xs space-y-3"
                >
                  <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4">
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {entry.rootIncidentId && (
                          <span className="inline-flex items-center gap-1 font-mono text-xs font-extrabold px-2.5 py-0.5 rounded-md border border-[#E2DED5] bg-[#EFECE6] text-[#0B2545]">
                            <GitMerge size={12} className="text-[#1D4ED8]" />
                            {entry.rootIncidentId}
                          </span>
                        )}
                        <span className="font-mono text-sm font-extrabold text-[#0B2545]">
                          {g.id}
                        </span>
                        <span
                          title={g.policyVersionReason}
                          className={`font-mono text-[11px] font-extrabold px-2 py-0.5 rounded-md border ${getPolicyVersionBadgeClass(
                            g.policyVersionLabel
                          )}`}
                        >
                          {g.policyVersionLabel || `V${g.policyVersionApplied ?? 1}`}
                        </span>
                        <span
                          className={`font-mono text-xs font-bold px-2.5 py-0.5 rounded-md border ${tierBadge(
                            g.tier
                          )}`}
                        >
                          {g.tierLabel}
                        </span>
                        <span className="text-sm font-semibold text-[#1D4ED8]">{g.category}</span>
                        {g.assignedRank > 0 && (
                          <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold px-2.5 py-0.5 rounded-md bg-[#EFECE6] text-[#0B2545] border border-[#E2DED5]">
                            {g.assignedRank === 1 && <Crown size={12} className="text-[#B91C1C]" />}
                            Rank #{g.assignedRank} · {g.assignedAuthorityName}
                          </span>
                        )}
                        {g.tier !== "TYPE_3_INVALID" && checklist.length > 0 && (
                          <span
                            className={`inline-flex items-center gap-1 font-mono text-xs font-bold px-2.5 py-0.5 rounded-md border ${
                              g.status === "Resolved"
                                ? "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]"
                                : "bg-[#F7F5F0] text-[#4B5563] border-[#E2DED5]"
                            }`}
                          >
                            <ClipboardCheck size={12} />
                            {doneCount}/{checklist.length} Checked
                          </span>
                        )}
                        {entry.totalLinkedCount > 1 ? (
                          <button
                            type="button"
                            onClick={() =>
                              entry.rootIncidentId && setInspectedIncidentId(entry.rootIncidentId)
                            }
                            className="inline-flex items-center gap-1 font-mono text-xs font-bold px-2.5 py-0.5 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] cursor-pointer transition-colors"
                          >
                            <Layers size={12} />
                            {entry.totalLinkedCount} Reports Linked
                          </button>
                        ) : g.incidentRootGrievanceId && g.incidentRootGrievanceId !== g.numericId ? (
                          <span className="inline-flex items-center gap-1 font-mono text-xs font-bold px-2.5 py-0.5 rounded-md border border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]">
                            Linked to {entry.rootIncidentId || `GRV-${String(g.incidentRootGrievanceId).padStart(6, "0")}`}
                          </span>
                        ) : null}
                        {entry.workOrderId && (
                          <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]">
                            {entry.workOrderId}
                          </span>
                        )}
                        {g.assignedOfficerName && (
                          <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]">
                            Lead: {g.assignedOfficerName}
                          </span>
                        )}
                        {(g.requiredTasksTotal ?? 0) > 0 && (
                          <span
                            className={`font-mono text-xs font-bold px-2 py-0.5 rounded-md border ${
                              (g.requiredTasksCompleted ?? 0) >= (g.requiredTasksTotal ?? 0)
                                ? "border-[#99F6E4] bg-[#F0FDFA] text-[#0F766E]"
                                : "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]"
                            }`}
                          >
                            {g.requiredTasksCompleted ?? 0}/{g.requiredTasksTotal} tasks
                          </span>
                        )}
                        {g.hasEscalatedTask && (
                          <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]">
                            Loop Escalated
                          </span>
                        )}
                        {g.beforePhotoUrl && (
                          <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]">
                            Before Photo Stored
                          </span>
                        )}
                        {(g.tasksPreview || [])
                          .filter((t) =>
                            tierLevel === "LOCAL_BODY"
                              ? t.ownerAuthorityId === session?.authorityId
                              : true
                          )
                          .map((t) => (
                            <span
                              key={t.taskId}
                              className={`font-mono text-[11px] font-bold px-2 py-0.5 rounded-md border ${
                                t.status === "READY"
                                  ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                                  : t.status === "BLOCKED"
                                  ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                                  : t.status === "ESCALATED"
                                  ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                                  : "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]"
                              }`}
                            >
                              {t.taskId} · {t.ownerDepartmentId} [{t.status}]
                            </span>
                          ))}
                        {(() => {
                          const roleMeta = getEscalationBadgeMeta({
                            escalationLevel: g.escalationLevel,
                            ownerRole: g.ownerRole,
                            humanInterventionRequired: g.humanInterventionRequired,
                            status: g.status,
                          });
                          return (
                            <span
                              className={`text-xs font-bold px-2.5 py-0.5 rounded-md border ${roleMeta.className}`}
                            >
                              {roleMeta.label}
                            </span>
                          );
                        })()}
                        {isWaitingForCitizenCase(g) && (
                          <>
                            {g.citizenReplyStatus === "REMINDER_SENT" && (
                              <span className="text-xs font-bold px-2.5 py-0.5 rounded-md border border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]">
                                Reminder Sent
                              </span>
                            )}
                            {g.citizenReplyStatus === "NEEDS_HUMAN_ATTENTION" && (
                              <span className="text-xs font-bold px-2.5 py-0.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]">
                                Urgent — Needs Officer Attention
                              </span>
                            )}
                            {g.citizenReplyStatus === "AWAITING_REPLY" && (
                              <span className="text-xs font-bold px-2.5 py-0.5 rounded-md border border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]">
                                Waiting for Citizen
                              </span>
                            )}
                            <span className="text-xs font-bold px-2.5 py-0.5 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]">
                              Stay Open (No Reply)
                            </span>
                          </>
                        )}
                        {(g.reopenCount ?? 0) > 0 && (
                          <span className="text-xs font-bold px-2 py-0.5 rounded-md border border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]">
                            Reopened {g.reopenCount} {g.reopenCount === 1 ? "time" : "times"}
                          </span>
                        )}
                      </div>

                      <h3 className="text-base sm:text-lg font-bold text-[#0B2545]">{g.title}</h3>

                      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-[#4B5563]">
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin size={14} className="text-[#1D4ED8]" />
                          {g.ward} · PIN {g.pinCode}
                        </span>
                        <span className="font-mono text-xs font-medium text-[#1D4ED8]">
                          {g.latitude.toFixed(4)}° N, {g.longitude.toFixed(4)}° E
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          {g.source === "Voice Dictation" ? <Mic size={14} /> : <Monitor size={14} />}
                          {g.source}
                        </span>
                      </div>
                    </div>

                    {/* Tier-Scoped Action Controls */}
                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      {/* Level 1 District can transfer to Tahsil OR directly to Local Bodies */}
                      {tierLevel === "DISTRICT" &&
                        g.assignedAuthorityId === session?.authorityId &&
                        g.status !== "Resolved" && (
                        <div className="flex items-center gap-1.5">
                          <ArrowRightLeft size={14} className="text-[#1D4ED8] shrink-0" />
                          <select
                            aria-label={`Transfer ${g.id} to Tahsil or Local Body`}
                            value=""
                            onChange={(e) => handleTransferTicket(g.id, e.target.value)}
                            className="h-10 px-3 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] text-xs sm:text-sm font-bold text-[#1D4ED8] focus:outline-none cursor-pointer"
                          >
                            <option value="" disabled>
                              Transfer to Tahsil / Local Body...
                            </option>
                            <optgroup label="Level 2 · Tahsil Authority">
                              {tahsilAuthorities.map((t) => (
                                <option key={t.id} value={t.id}>
                                  Rank #{t.rank} · {t.name}
                                </option>
                              ))}
                            </optgroup>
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

                      {/* Level 2 Tahsil can transfer downwards ONLY to Local Bodies */}
                      {tierLevel === "TAHSIL" &&
                        g.assignedAuthorityId === session?.authorityId && (
                          <div className="flex items-center gap-1.5">
                            <ArrowRightLeft size={14} className="text-[#1D4ED8] shrink-0" />
                            <select
                              aria-label={`Assign ${g.id} to Local Government Body`}
                              value=""
                              onChange={(e) => handleTransferTicket(g.id, e.target.value)}
                              className="h-10 px-3 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] text-xs sm:text-sm font-bold text-[#1D4ED8] focus:outline-none cursor-pointer"
                            >
                              <option value="" disabled>
                                Dispatch to Local Body...
                              </option>
                              {localBodyAuthorities.map((sub) => (
                                <option key={sub.id} value={sub.id}>
                                  Rank #{sub.rank} · {sub.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                      {/* Level 3 Local Body gets direct Solved / Not Solved execution controls when primary owner */}
                      {tierLevel === "LOCAL_BODY" ? (
                        g.assignedAuthorityId === session?.authorityId ? (
                          (() => {
                            const queueBlockedByTasks =
                              g.status !== "Resolved" &&
                              (g.requiredTasksTotal ?? 0) > 0 &&
                              (g.requiredTasksCompleted ?? 0) < (g.requiredTasksTotal ?? 0);
                            return (
                              <button
                                type="button"
                                disabled={queueBlockedByTasks}
                                title={
                                  queueBlockedByTasks
                                    ? `${g.requiredTasksCompleted ?? 0} / ${g.requiredTasksTotal} required tasks completed`
                                    : undefined
                                }
                                onClick={() =>
                                  handleStatusChange(
                                    g.id,
                                    g.status === "Resolved" ? "In Progress" : "Resolved",
                                    g.resolutionNote
                                  )
                                }
                                className={`inline-flex items-center gap-1.5 h-10 px-4 rounded-md border text-xs sm:text-sm font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                                  g.status === "Resolved"
                                    ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#138808] hover:bg-[#D1FAE5]"
                                    : "border-[#D1CCC0] bg-white text-[#0B2545] hover:border-[#138808] hover:text-[#138808]"
                                }`}
                              >
                                <CheckCircle2 size={15} />
                                <span>
                                  {g.status === "Resolved" ? "Solved (Verified)" : "Mark Solved"}
                                </span>
                              </button>
                            );
                          })()
                        ) : (
                          <span className="inline-flex items-center gap-1.5 h-10 px-3 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] text-xs font-bold text-[#1D4ED8]">
                            Linked Task Assigned
                          </span>
                        )
                      ) : (
                        <select
                          aria-label={`Update status for ${g.id}`}
                          value={g.status}
                          onChange={(e) =>
                            handleStatusChange(g.id, e.target.value as GrievanceStatus)
                          }
                          className="h-10 px-3 rounded-md border border-[#D1CCC0] bg-white text-xs sm:text-sm font-semibold text-[#0B2545] focus:border-[#1D4ED8] focus:outline-none cursor-pointer"
                        >
                          {ALL_STATUSES.map((st) => {
                            const isResolveOption =
                              st === "Resolved" || st === "RESOLVED" || st === "CLOSED";
                            const blockedResolve =
                              isResolveOption &&
                              (g.requiredTasksTotal ?? 0) > 0 &&
                              (g.requiredTasksCompleted ?? 0) < (g.requiredTasksTotal ?? 0);
                            return (
                              <option key={st} value={st} disabled={blockedResolve}>
                                {blockedResolve
                                  ? `${formatPlainStatusLabel(st)} (Finish tasks first)`
                                  : formatPlainStatusLabel(st)}
                              </option>
                            );
                          })}
                        </select>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setInspectedTasksBundle(null);
                          setInspectedId(g.id);
                          setResolutionNoteDraft(g.resolutionNote ?? "");
                        }}
                        className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer"
                      >
                        <Navigation size={14} />
                        <span>
                          {tierLevel === "LOCAL_BODY"
                            ? "Checklist & Map"
                            : "Location & Timeline"}
                        </span>
                      </button>
                    </div>
                  </div>

                  {entry.totalLinkedCount > 1 && entry.rootIncidentId && (
                    <Collapsible
                      open={isClusterExpanded}
                      onOpenChange={(open) =>
                        setExpandedClusters((prev) => ({ ...prev, [entry.key]: open }))
                      }
                      className="rounded-md border border-[#BFDBFE] bg-[#F8FAFC] p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <CollapsibleTrigger className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1D4ED8] hover:underline cursor-pointer">
                          {isClusterExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                          <span>
                            {isClusterExpanded ? "Hide" : "Expand"} linked citizen tickets ({entry.members.length} visible · {entry.totalLinkedCount} total)
                          </span>
                        </CollapsibleTrigger>
                        <button
                          type="button"
                          onClick={() => setInspectedIncidentId(entry.rootIncidentId || null)}
                          className="h-7 px-2.5 rounded border border-[#BFDBFE] bg-white hover:bg-[#EFF6FF] text-xs font-bold text-[#1D4ED8] cursor-pointer"
                        >
                          Open Cluster Drawer & Fan-Out
                        </button>
                      </div>
                      <CollapsibleContent className="mt-2.5 space-y-1.5">
                        {entry.members.map((member) => (
                          <div
                            key={member.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#E2DED5] bg-white px-3 py-2 text-xs"
                          >
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span className="font-mono font-bold text-[#0B2545]">
                                {member.id}
                              </span>
                              <span className="font-mono text-[11px] text-[#4B5563]">
                                {member.numericId === member.incidentRootGrievanceId
                                  ? "Root Report"
                                  : typeof member.matchMetadata?.semanticScore === "number"
                                  ? `${Math.round(member.matchMetadata.semanticScore * 100)}% match`
                                  : typeof member.duplicateScore === "number"
                                  ? `${Math.round(member.duplicateScore * 100)}% match`
                                  : "Linked"}
                              </span>
                              {member.matchMetadata?.distanceKm !== undefined && (
                                <span className="font-mono text-[11px] text-[#1D4ED8]">
                                  {member.matchMetadata.distanceKm !== null
                                    ? `${member.matchMetadata.distanceKm.toFixed(2)} km`
                                    : "Ward match"}
                                </span>
                              )}
                              <span className="text-[#4B5563] truncate max-w-sm">
                                {member.description}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setInspectedId(member.id);
                                setResolutionNoteDraft(member.resolutionNote ?? "");
                              }}
                              className="font-semibold text-[#1D4ED8] hover:underline cursor-pointer shrink-0"
                            >
                              Inspect ({member.status})
                            </button>
                          </div>
                        ))}
                      </CollapsibleContent>
                    </Collapsible>
                  )}

                  {/* Full Dates & Status Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-3 border-t border-[#EFECE6] text-xs">
                    <div className="rounded-md bg-[#F7F5F0] border border-[#E2DED5] px-3 py-1.5">
                      <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                        Filed Date
                      </span>
                      <span className="font-semibold text-[#0B2545]">
                        {formatCivicDate(g.createdAt)}
                      </span>
                    </div>
                    <div className="rounded-md bg-[#F7F5F0] border border-[#E2DED5] px-3 py-1.5">
                      <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                        Transferred Date
                      </span>
                      <span className="font-semibold text-[#0B2545]">
                        {g.transferredAt ? formatCivicDate(g.transferredAt) : "Direct Assignment"}
                      </span>
                    </div>
                    <div className="rounded-md bg-[#F7F5F0] border border-[#E2DED5] px-3 py-1.5">
                      <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                        SLA Due Date
                      </span>
                      <span className="font-semibold text-[#B45309]">
                        {g.slaDueAt ? formatCivicDate(g.slaDueAt) : g.slaEta}
                      </span>
                    </div>
                    <div className="rounded-md bg-[#F7F5F0] border border-[#E2DED5] px-3 py-1.5">
                      <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                        Resolved Date
                      </span>
                      <span
                        className={`font-semibold ${
                          g.resolvedAt ? "text-[#047857]" : "text-[#4B5563]"
                        }`}
                      >
                        {g.resolvedAt ? formatCivicDate(g.resolvedAt) : "Not Solved Yet"}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}

            {refreshing && pagedEntries.length === 0 && (
              <div className="space-y-3" aria-label="Loading queue items">
                {[0, 1, 2].map((idx) => (
                  <div key={idx} className="h-36 animate-pulse rounded-lg border border-[#E2DED5] bg-white" />
                ))}
              </div>
            )}

            {!refreshing && queueEntries.length === 0 && (
              <div className="rounded-lg border border-[#E2DED5] bg-white p-10 text-center space-y-3">
                <p className="text-base font-medium text-[#4B5563]">
                  No grievances match this queue filter right now.
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  {(searchQuery.trim() || tierFilter !== "ALL") && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery("");
                        setTierFilter("ALL");
                        setQueuePage(0);
                      }}
                      className="inline-flex h-9 items-center rounded-md border border-[#D1CCC0] bg-[#F7F5F0] px-4 text-xs font-bold text-[#0B2545] hover:bg-[#EFECE6] cursor-pointer"
                    >
                      Clear Filters
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void refreshBackend()}
                    className="inline-flex h-9 items-center rounded-md bg-[#0B2545] px-4 text-xs font-bold text-white hover:bg-[#133B6B] cursor-pointer"
                  >
                    Refresh Queue
                  </button>
                </div>
              </div>
            )}
            {queueEntries.length > QUEUE_PAGE_SIZE && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E2DED5] bg-white px-4 py-3 text-xs font-mono text-[#4B5563]">
                <span>
                  Showing {safeQueuePage * QUEUE_PAGE_SIZE + 1}–
                  {Math.min((safeQueuePage + 1) * QUEUE_PAGE_SIZE, queueEntries.length)} of{" "}
                  {queueEntries.length} {groupByIncident ? "incidents" : "grievances"} (Page{" "}
                  {safeQueuePage + 1}/{queuePageCount})
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safeQueuePage === 0}
                    onClick={() => setQueuePage((p) => Math.max(0, p - 1))}
                    className="h-8 px-3 rounded-md border border-[#D1CCC0] bg-white text-[#0B2545] font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={safeQueuePage >= queuePageCount - 1}
                    onClick={() => setQueuePage((p) => Math.min(queuePageCount - 1, p + 1))}
                    className="h-8 px-3 rounded-md border border-[#D1CCC0] bg-white text-[#0B2545] font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === "hotspots" && (
        <RecurringHotspotsPanel
          mapGrievances={mapGrievances}
          onAnalysisUpdated={setHotspotAnalysis}
          onInspectTicket={(ticketId) => {
            const match = grievances.find((item) => item.id === ticketId);
            setInspectedId(ticketId);
            setResolutionNoteDraft(match?.resolutionNote ?? "");
          }}
        />
      )}

      {activeTab === "escalations" && (
        <ProactiveSlaPanel
          onInspectTicket={(ticketId) => {
            const match = grievances.find((item) => item.id === ticketId);
            setInspectedId(ticketId);
            setResolutionNoteDraft(match?.resolutionNote ?? "");
          }}
          onEscalateTicket={async (numericId) => {
            setWorkflowError("");
            await api.put(`/grievance/${numericId}/status`, {
              status: "Escalated to Rank #1",
            });
            await fetchAdminGrievances();
          }}
        />
      )}

      {activeTab === "actions" && (
        <AutonomousActionsPanel
          canOverrideWebhook={tierLevel === "DISTRICT"}
          onInspectTicket={(ticketId) => {
            const match = grievances.find((item) => item.id === ticketId);
            setInspectedId(ticketId);
            setResolutionNoteDraft(match?.resolutionNote ?? "");
          }}
        />
      )}

      {activeTab === "judge-csv" && (
        <JudgeCsvRunner
          onBatchCompleted={() => {
            void refreshBackend();
          }}
        />
      )}

      {activeTab === "live-policy" && (
        <LivePolicyManagerPanel
          onPolicyApplied={() => {
            void refreshBackend();
          }}
        />
      )}

      {activeTab === "hierarchy" && tierLevel !== "LOCAL_BODY" && (
        <div className="space-y-6">
          <PolicyReadinessPanel authorities={authorities} />
          <AdminProvisioningPanel />
          <SpotlightCard
            theme="light"
            spotlightColor="#1D4ED8"
            intensity={0.05}
            className="!rounded-lg !p-6 border border-[#E2DED5] !bg-white !shadow-xs"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-extrabold text-[#0B2545]">
                  3-Tier Administrative Hierarchy & Body Readiness
                </h2>
                <p className="text-sm sm:text-base text-[#4B5563] mt-1">
                  Level 1 (District Apex) routes to Level 2 (Tahsil) or directly to the 6 Level 3 Local Government Bodies (Hospital Management, Fire Brigade, Water Supply, Sanitation, PWD Roads, and MSEDCL Electrical).
                </p>
              </div>
              {tierLevel === "DISTRICT" && (
                <button
                  type="button"
                  onClick={() => {
                    setNewAuth((prev) => ({ ...prev, rank: authorities.length + 1 }));
                    setShowAddAuthority((v) => !v);
                  }}
                  className="shrink-0 inline-flex items-center gap-2 h-10 px-4 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-sm font-bold cursor-pointer"
                >
                  <Plus size={16} />
                  <span>{showAddAuthority ? "Close Form" : "Add Local Body"}</span>
                </button>
              )}
            </div>

            {showAddAuthority && tierLevel === "DISTRICT" && (
              <form
                onSubmit={handleAddAuthority}
                className="mt-6 pt-6 border-t border-[#E2DED5] grid grid-cols-1 md:grid-cols-3 gap-4"
              >
                <div>
                  <label className="block text-xs font-mono font-bold uppercase tracking-wider text-[#4B5563] mb-1.5">
                    Body Name *
                  </label>
                  <input
                    required
                    type="text"
                    placeholder="e.g. Municipal Parks & Arboriculture"
                    value={newAuth.name}
                    onChange={(e) => setNewAuth({ ...newAuth, name: e.target.value })}
                    className="w-full h-10 px-3 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] text-sm text-[#0B2545]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono font-bold uppercase tracking-wider text-[#4B5563] mb-1.5">
                    Department Scope *
                  </label>
                  <input
                    required
                    type="text"
                    placeholder="e.g. Urban Canopy & Public Gardens"
                    value={newAuth.department}
                    onChange={(e) => setNewAuth({ ...newAuth, department: e.target.value })}
                    className="w-full h-10 px-3 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] text-sm text-[#0B2545]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono font-bold uppercase tracking-wider text-[#4B5563] mb-1.5">
                    Jurisdiction
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. All 24 Municipal Wards"
                    value={newAuth.jurisdiction}
                    onChange={(e) => setNewAuth({ ...newAuth, jurisdiction: e.target.value })}
                    className="w-full h-10 px-3 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] text-sm text-[#0B2545]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono font-bold uppercase tracking-wider text-[#4B5563] mb-1.5">
                    Head Officer Title
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Garden Superintendent"
                    value={newAuth.headTitle}
                    onChange={(e) => setNewAuth({ ...newAuth, headTitle: e.target.value })}
                    className="w-full h-10 px-3 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] text-sm text-[#0B2545]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono font-bold uppercase tracking-wider text-[#4B5563] mb-1.5">
                    Official Email
                  </label>
                  <input
                    type="email"
                    placeholder="parks.body@nanded.gov.in"
                    value={newAuth.contactEmail}
                    onChange={(e) => setNewAuth({ ...newAuth, contactEmail: e.target.value })}
                    className="w-full h-10 px-3 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] text-sm text-[#0B2545]"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-mono font-bold uppercase tracking-wider text-[#4B5563] mb-1.5">
                      Rank (≥ 3)
                    </label>
                    <input
                      type="number"
                      min={3}
                      max={authorities.length + 1}
                      value={newAuth.rank}
                      onChange={(e) => setNewAuth({ ...newAuth, rank: Number(e.target.value) })}
                      className="w-full h-10 px-3 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] font-mono text-sm text-[#0B2545]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-mono font-bold uppercase tracking-wider text-[#4B5563] mb-1.5">
                      SLA Hours
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={newAuth.slaHours}
                      onChange={(e) => setNewAuth({ ...newAuth, slaHours: Number(e.target.value) })}
                      className="w-full h-10 px-3 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] font-mono text-sm text-[#0B2545]"
                    />
                  </div>
                </div>
                <div className="md:col-span-3 flex justify-end pt-1">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-2 h-10 px-5 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-sm font-bold cursor-pointer"
                  >
                    <Save size={14} />
                    Save to Authorities DB
                  </button>
                </div>
              </form>
            )}
          </SpotlightCard>

          <div className="space-y-3">
            {authorities.map((auth, idx) => {
              const assignedCount = grievances.filter(
                (g) => g.assignedAuthorityId === auth.id && g.tier !== "TYPE_3_INVALID" && g.status !== "Resolved"
              ).length;
              const solvedCount = grievances.filter(
                (g) => g.assignedAuthorityId === auth.id && g.status === "Resolved"
              ).length;
              const isEditing = editingAuthId === auth.id && editDraft;

              return (
                <div
                  key={auth.id}
                  className={`rounded-lg border p-5 transition-colors ${
                    auth.tierLevel === "DISTRICT"
                      ? "bg-[#FEF2F2] border-[#FECACA] border-l-4 border-l-[#B91C1C]"
                      : auth.tierLevel === "TAHSIL"
                      ? "bg-[#EFF6FF] border-[#BFDBFE] border-l-4 border-l-[#1D4ED8]"
                      : auth.active
                      ? "bg-white border-[#E2DED5]"
                      : "bg-[#EFECE6] border-[#E2DED5] opacity-75"
                  }`}
                >
                  {isEditing ? (
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                      <div>
                        <label className="block text-xs font-mono uppercase text-[#4B5563] mb-1">
                          Authority Name
                        </label>
                        <input
                          type="text"
                          value={editDraft.name}
                          onChange={(e) => setEditDraft({ ...editDraft, name: e.target.value })}
                          className="w-full h-10 px-3 rounded-md border border-[#D1CCC0] bg-white text-sm font-semibold"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-mono uppercase text-[#4B5563] mb-1">
                          Department
                        </label>
                        <input
                          type="text"
                          value={editDraft.department}
                          onChange={(e) => setEditDraft({ ...editDraft, department: e.target.value })}
                          className="w-full h-10 px-3 rounded-md border border-[#D1CCC0] bg-white text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-mono uppercase text-[#4B5563] mb-1">
                          Equipment / Queue Status
                        </label>
                        <input
                          type="text"
                          value={editDraft.equipmentStatus ?? ""}
                          onChange={(e) =>
                            setEditDraft({ ...editDraft, equipmentStatus: e.target.value })
                          }
                          className="w-full h-10 px-3 rounded-md border border-[#D1CCC0] bg-white text-sm"
                        />
                      </div>
                      <div className="flex items-center gap-2 justify-end">
                        <input
                          type="number"
                          min={1}
                          value={editDraft.slaHours}
                          onChange={(e) =>
                            setEditDraft({ ...editDraft, slaHours: Number(e.target.value) || 24 })
                          }
                          className="w-20 h-10 px-2.5 rounded-md border border-[#D1CCC0] bg-white font-mono text-sm"
                        />
                        <button
                          type="button"
                          onClick={handleSaveEdit}
                          className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md bg-[#0B2545] text-white text-sm font-bold cursor-pointer"
                        >
                          <Save size={14} />
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAuthId(null);
                            setEditDraft(null);
                          }}
                          className="h-10 px-3.5 rounded-md border border-[#D1CCC0] bg-white text-sm font-semibold cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="flex items-start gap-4">
                        <div
                          className={`flex h-12 w-14 shrink-0 flex-col items-center justify-center rounded-md font-mono font-extrabold ${
                            auth.tierLevel === "DISTRICT"
                              ? "bg-[#0B2545] text-white"
                              : auth.tierLevel === "TAHSIL"
                              ? "bg-[#1D4ED8] text-white"
                              : "bg-[#EFECE6] text-[#0B2545] border border-[#E2DED5]"
                          }`}
                        >
                          <span className="text-[10px] uppercase opacity-80">Rank</span>
                          <span className="text-base leading-none">#{auth.rank}</span>
                        </div>

                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base sm:text-lg font-bold text-[#0B2545]">
                              {auth.name}
                            </h3>
                            <span
                              className={`font-mono text-xs font-bold px-2.5 py-0.5 rounded-md border ${
                                auth.tierLevel === "DISTRICT"
                                  ? "bg-[#0B2545] text-white border-[#0B2545]"
                                  : auth.tierLevel === "TAHSIL"
                                  ? "bg-[#1D4ED8] text-white border-[#1D4ED8]"
                                  : auth.active
                                  ? "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]"
                                  : "bg-[#EFECE6] text-[#4B5563] border-[#D1CCC0]"
                              }`}
                            >
                              {auth.tierLevel === "DISTRICT"
                                ? "LEVEL 1 · DISTRICT"
                                : auth.tierLevel === "TAHSIL"
                                ? "LEVEL 2 · TAHSIL"
                                : auth.active
                                ? "LEVEL 3 · ACTIVE"
                                : "PAUSED"}
                            </span>
                            <span className="font-mono text-xs font-semibold text-[#4B5563]">
                              {assignedCount} pending • {solvedCount} solved • {auth.slaHours}h SLA
                            </span>
                          </div>

                          <p className="text-sm text-[#4B5563]">
                            <strong className="text-[#0B2545]">{auth.department}</strong> —{" "}
                            {auth.jurisdiction}
                          </p>
                          <p className="font-mono text-xs text-[#1D4ED8]">
                            {auth.headTitle} • {auth.contactEmail}
                          </p>
                          {auth.equipmentStatus && (
                            <p className="inline-flex items-center gap-1.5 font-mono text-xs text-[#047857] mt-0.5">
                              <Activity size={12} />
                              <span>Equipment & Queue: {auth.equipmentStatus}</span>
                            </p>
                          )}
                        </div>
                      </div>

                      {tierLevel === "DISTRICT" && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {!auth.isApex && (
                            <>
                              <button
                                type="button"
                                disabled={idx <= 1}
                                onClick={() => handleMoveRank(auth.id, "up")}
                                title="Promote Rank"
                                className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-[#0B2545] disabled:opacity-35 cursor-pointer"
                              >
                                <ArrowUp size={15} />
                              </button>
                              <button
                                type="button"
                                disabled={idx >= authorities.length - 1}
                                onClick={() => handleMoveRank(auth.id, "down")}
                                title="Lower Rank"
                                className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-[#0B2545] disabled:opacity-35 cursor-pointer"
                              >
                                <ArrowDown size={15} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleActive(auth.id)}
                                className="h-9 px-3 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-sm font-semibold text-[#0B2545] cursor-pointer"
                              >
                                {auth.active ? "Pause" : "Activate"}
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingAuthId(auth.id);
                              setEditDraft({ ...auth });
                            }}
                            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-[#D1CCC0] bg-white hover:border-[#1D4ED8] text-sm font-semibold text-[#0B2545] cursor-pointer"
                          >
                            <Edit3 size={13} />
                            Edit
                          </button>
                          {auth.tierLevel === "LOCAL_BODY" && (
                            <button
                              type="button"
                              onClick={() => handleDeleteAuthority(auth.id)}
                              title="Remove Local Body"
                              className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] cursor-pointer"
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {activeTab === "map" && (
        <div className="rounded-lg bg-white border border-[#E2DED5] p-6 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xl font-extrabold text-[#0B2545]">
                Leaflet Exact Origin Map ({session?.bodyName ?? "District"})
              </h2>
              <p className="text-sm text-[#4B5563]">
                Live GPS pins & ward clusters scoped to grievances accessible by your tier
              </p>
            </div>
            <span className="font-mono text-xs font-bold text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] px-3 py-1 rounded-md">
              {mapGrievances.length} Geo-Tagged Locations
            </span>
          </div>

          <AdminGrievanceMap
            grievances={mapGrievances}
            hotspots={mapHotspots}
            heightClass="h-[340px] sm:h-[440px] lg:h-[520px]"
          />
        </div>
      )}

      {activeTab === "analytics" && tierLevel !== "LOCAL_BODY" && (
        <AdminAnalyticsPanel
          pendingCount={analyticsStatusCounts.pending}
          inProgressCount={analyticsStatusCounts.inProgress}
          resolvedCount={analyticsStatusCounts.resolved}
          totalCount={analyticsStatusCounts.total}
        />
      )}

      {/* Detailed Grievance Inspector Drawer: Leaflet Map + Dates + Checklist + Tier Transfer */}
      {inspected && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="inspector-title"
          className="fixed inset-0 z-50 bg-[#0B2545]/55 flex items-center justify-end p-0 sm:p-4"
        >
          <div className="w-full max-w-3xl h-full sm:h-auto sm:max-h-[92vh] rounded-none sm:rounded-lg bg-white border border-[#E2DED5] flex flex-col overflow-hidden shadow-lg">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2DED5] px-4 sm:px-6 py-4 bg-[#F7F5F0]">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-extrabold text-[#0B2545]">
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
                  {(() => {
                    const roleMeta = getEscalationBadgeMeta({
                      escalationLevel: inspected.escalationLevel,
                      ownerRole: inspected.ownerRole,
                      humanInterventionRequired: inspected.humanInterventionRequired,
                      status: inspected.status,
                    });
                    return (
                      <span
                        className={`text-xs font-bold px-2.5 py-0.5 rounded-md border ${roleMeta.className}`}
                      >
                        {roleMeta.label}
                      </span>
                    );
                  })()}
                </div>
                <h2 id="inspector-title" className="text-lg font-extrabold text-[#0B2545] mt-1">
                  Exact Location, Timeline & Execution Checklist
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setInspectedId(null);
                  setInspectedTasksBundle(null);
                }}
                aria-label="Close inspector"
                className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#D1CCC0] bg-white text-[#4B5563] hover:text-[#0B2545] cursor-pointer"
              >
                <X size={17} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5 text-sm">
              <div className="space-y-1.5">
                <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#1D4ED8]">
                  Citizen Submission ({inspected.source} · {inspected.language.toUpperCase()})
                </span>
                <p className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-4 text-[15px] text-[#0B2545] leading-relaxed">
                  {inspected.description}
                </p>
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
                        onClick={() => {
                          setInspectedId(null);
                          setInspectedIncidentId(inspected.rootIncidentId || null);
                        }}
                        className="font-bold underline cursor-pointer"
                      >
                        Inspect All Linked Reports
                      </button>
                    </div>
                  )}
                {inspected.groundTruthCaseId && (
                  <p className="text-xs font-semibold text-[#047857]">Master CSV ground truth: {inspected.groundTruthCaseId}</p>
                )}
                {(inspected.precedentCount ?? 0) > 0 && (
                  <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-3 space-y-1.5">
                    <div className="text-xs font-bold text-[#1D4ED8]">
                      ChromaDB Case Memory: {inspected.precedentCount} resolved precedent{inspected.precedentCount === 1 ? "" : "s"} applied
                    </div>
                    {(inspected.precedentMatches || []).map((match, idx) => (
                      <div key={`${match.ticket_id || "gt"}-${idx}`} className="text-xs text-[#4B5563]">
                        <strong className="font-mono text-[#0B2545]">{match.ticket_id || "Master CSV"}</strong>
                        {typeof match.similarity === "number" ? ` (${Math.round(match.similarity * 100)}%)` : ""}:{" "}
                        {match.resolution_note || "Resolved"}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <OfficerAuditPanel grievanceId={inspected.numericId} />

              <FieldVerificationPanel
                grievance={inspected}
                canApprove={tierLevel === "DISTRICT"}
                onVerificationChanged={() => {
                  void refreshBackend();
                }}
              />

              <UnifiedCaseTimeline
                key={`admin-timeline-${inspected.numericId}`}
                grievanceId={inspected.numericId}
                simulatedNowIso={simulatedNowIso}
                refreshSignal={timelineRefreshSignal}
              />

              {/* Citizen Reply & Silent Case Control */}
              {!isResolvedCaseStatus(inspected.status) && (
                <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-[#92400E]">
                      Citizen Follow-Up &amp; Reply Status
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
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
                  </div>
                  <p className="text-xs text-[#78350F]">
                    Need the citizen to confirm a repair or share extra details? Mark this case as waiting — no reply never closes a case automatically.
                  </p>
                  {(() => {
                    const replyEvents = (inspected.events || []).filter(
                      (ev) => ev.eventType === "CITIZEN_REPLY_RECEIVED"
                    );
                    const latestReply = replyEvents[replyEvents.length - 1];
                    if (!latestReply) return null;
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
                          <span className="font-bold text-[#065F46]">
                            Latest Citizen Reply
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span className="rounded border border-[#A7F3D0] bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-[#138808]">
                              {modeLabel}
                            </span>
                            <span className="font-mono text-[10px] text-[#065F46]">
                              {formatCivicDate(latestReply.createdAt)}
                            </span>
                          </div>
                        </div>
                        <p className="text-[#0B2545] font-medium leading-relaxed">
                          {replyBody}
                        </p>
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
                      onClick={() => void handleMarkAwaitingReply(inspected)}
                      className="shrink-0 h-9 px-3.5 rounded-md bg-[#B45309] hover:bg-[#92400E] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                    >
                      {markingAwaitingBusy
                        ? "Updating…"
                        : isWaitingForCitizenCase(inspected)
                        ? "Reset Waiting Timer"
                        : "Request Citizen Reply"}
                    </button>
                  </div>
                </div>
              )}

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

              <LinkedTasksPanel
                key={inspected.numericId}
                grievanceId={inspected.numericId}
                mode="admin"
                onTasksChanged={handleInspectedTasksChanged}
              />

              {/* Parent Closure Guard Status Bar */}
              {inspectedRequiredTotal > 0 && inspected.status !== "Resolved" && (
                <div
                  className={`rounded-lg border p-4 flex flex-wrap items-center justify-between gap-3 ${
                    inspectedBlockedByTasks
                      ? "border-[#FDE68A] bg-[#FFFBEB]"
                      : "border-[#99F6E4] bg-[#F0FDFA]"
                  }`}
                >
                  <div className="space-y-0.5 text-xs">
                    <div className="font-extrabold text-[#0B2545]">
                      Parent Closure Gate: {inspectedRequiredCompleted} / {inspectedRequiredTotal} required tasks completed
                    </div>
                    <p className={inspectedBlockedByTasks ? "text-[#B45309] font-medium" : "text-[#0F766E] font-medium"}>
                      {inspectedBlockedByTasks
                        ? inspectedCloseBlockReason
                        : "All required department tasks are COMPLETED. Parent grievance may now be closed."}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={inspectedBlockedByTasks || Boolean(busyTicketKey)}
                    title={inspectedBlockedByTasks ? inspectedCloseBlockReason : undefined}
                    onClick={() =>
                      handleStatusChange(
                        inspected.id,
                        "Resolved",
                        resolutionNoteDraft.trim() || undefined
                      )
                    }
                    className="shrink-0 inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-[#138808] hover:bg-[#0F6E06] disabled:bg-[#E2DED5] disabled:text-[#6B7280] disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer"
                  >
                    <CheckCircle2 size={14} />
                    <span>Close Grievance</span>
                  </button>
                </div>
              )}

              {/* Timeline & Dates Card */}
              <div className="rounded-lg border border-[#E2DED5] bg-white p-4 space-y-2.5">
                <div className="flex items-center gap-1.5 text-sm font-bold text-[#0B2545]">
                  <CalendarClock size={15} className="text-[#1D4ED8]" />
                  <span>Grievance Timeline & SLA Dates</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="rounded-md bg-[#F7F5F0] border border-[#E2DED5] p-2.5">
                    <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                      Filed
                    </span>
                    <span className="font-semibold text-[#0B2545]">
                      {formatCivicDate(inspected.createdAt)}
                    </span>
                  </div>
                  <div className="rounded-md bg-[#F7F5F0] border border-[#E2DED5] p-2.5">
                    <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                      Transferred
                    </span>
                    <span className="font-semibold text-[#0B2545]">
                      {inspected.transferredAt
                        ? formatCivicDate(inspected.transferredAt)
                        : "Direct Route"}
                    </span>
                  </div>
                  <div className="rounded-md bg-[#F7F5F0] border border-[#E2DED5] p-2.5">
                    <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                      SLA Due
                    </span>
                    <span className="font-semibold text-[#B45309]">
                      {inspected.slaDueAt ? formatCivicDate(inspected.slaDueAt) : inspected.slaEta}
                    </span>
                  </div>
                  <div className="rounded-md bg-[#F7F5F0] border border-[#E2DED5] p-2.5">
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
              </div>

              {/* Exact Location & Leaflet Origin Map */}
              <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-5 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[#0B2545]">
                    <MapPin size={15} className="text-[#1D4ED8]" />
                    Exact Origin & Leaflet GPS Coordinates
                  </span>
                  <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-md bg-white border border-[#BFDBFE] text-[#1D4ED8]">
                    {inspected.latitude.toFixed(4)}° N, {inspected.longitude.toFixed(4)}° E
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-sm">
                  <div className="rounded-md bg-white border border-[#E2DED5] p-3">
                    <span className="text-xs font-mono uppercase text-[#4B5563] block">
                      Municipal Ward
                    </span>
                    <span className="font-bold text-[#0B2545]">{inspected.ward}</span>
                  </div>
                  <div className="rounded-md bg-white border border-[#E2DED5] p-3">
                    <span className="text-xs font-mono uppercase text-[#4B5563] block">
                      Landmark
                    </span>
                    <span className="font-semibold text-[#0B2545]">{inspected.landmark}</span>
                  </div>
                  <div className="rounded-md bg-white border border-[#E2DED5] p-3">
                    <span className="text-xs font-mono uppercase text-[#4B5563] block">
                      PIN Code
                    </span>
                    <span className="font-mono font-bold text-[#0B2545]">
                      {inspected.pinCode}
                    </span>
                  </div>
                </div>

                <div className="overflow-hidden rounded-md border border-[#E2DED5]">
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
                    heightClass="h-[220px]"
                  />
                </div>
              </div>

              {/* Interactive Problem Resolution Checklist */}
              {inspected.tier !== "TYPE_3_INVALID" && (
                <div className="rounded-lg border border-[#E2DED5] bg-white p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[#0B2545]">
                      <ClipboardCheck size={16} className="text-[#047857]" />
                      Field Resolution Checklist
                    </span>
                    <span
                      className={`font-mono text-xs font-bold px-2.5 py-0.5 rounded-md border ${
                        inspected.status === "Resolved"
                          ? "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]"
                          : "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]"
                      }`}
                    >
                      {inspected.status === "Resolved"
                        ? "PROBLEM SOLVED"
                        : "NOT SOLVED YET"}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {getChecklistForGrievance(inspected).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleChecklistToggle(inspected.id, item.id, !item.completed)}
                        className={`w-full flex items-center justify-between gap-3 rounded-md border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                          item.completed
                            ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#0B2545]"
                            : "bg-[#F7F5F0] border-[#E2DED5] text-[#4B5563] hover:bg-white"
                        }`}
                      >
                        <span className="flex items-center gap-2.5 text-sm font-medium">
                          {item.completed ? (
                            <CheckSquare size={17} className="text-[#047857] shrink-0" />
                          ) : (
                            <Square size={17} className="text-[#71717A] shrink-0" />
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

                  <div className="pt-2 flex flex-col sm:flex-row gap-2.5">
                    <input
                      type="text"
                      value={resolutionNoteDraft}
                      onChange={(e) => setResolutionNoteDraft(e.target.value)}
                      placeholder="Add field verification or equipment resolution note..."
                      className="flex-1 h-10 px-3 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] text-sm text-[#0B2545] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={
                        (inspected.status !== "Resolved" && inspectedBlockedByTasks) ||
                        Boolean(busyTicketKey)
                      }
                      title={
                        inspected.status !== "Resolved" && inspectedBlockedByTasks
                          ? inspectedCloseBlockReason
                          : undefined
                      }
                      onClick={() => handleStatusChange(
                        inspected.id,
                        inspected.status === "Resolved" ? "In Progress" : "Resolved",
                        resolutionNoteDraft.trim() || undefined
                      )}
                      className={`shrink-0 inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-md text-xs sm:text-sm font-bold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                        inspected.status === "Resolved"
                          ? "border border-[#D1CCC0] bg-white text-[#0B2545] hover:bg-[#EFECE6]"
                          : "bg-[#047857] hover:bg-[#065F46] text-white"
                      }`}
                    >
                      <CheckCircle2 size={15} />
                      <span>
                        {inspected.status === "Resolved"
                          ? "Reopen as Not Solved"
                          : inspectedBlockedByTasks
                          ? `Close Grievance (${inspectedRequiredCompleted}/${inspectedRequiredTotal} tasks)`
                          : "Confirm Problem Solved"}
                      </span>
                    </button>
                  </div>

                  {inspected.resolutionNote && (
                    <p className="rounded-md bg-[#ECFDF5] border border-[#A7F3D0] px-3.5 py-2 text-xs text-[#047857]">
                      <strong>Verified Note:</strong> {inspected.resolutionNote}
                    </p>
                  )}
                </div>
              )}

              <div className="rounded-lg border border-[#E2DED5] bg-white p-5 space-y-2.5">
                <div className="flex items-center justify-between text-sm">
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#0B2545]">
                    <Bot size={15} className="text-[#1D4ED8]" />
                    AI Triage Reasoning
                  </span>
                  <span className="font-mono font-bold text-[#047857]">
                    {inspected.confidence}% Confidence
                  </span>
                </div>
                <p className="text-[14px] text-[#4B5563] leading-relaxed">
                  {inspected.aiReasoning}
                </p>
                <div className="pt-3 border-t border-[#E2DED5] text-[14px] text-[#0B2545] whitespace-pre-line leading-relaxed">
                  <strong className="text-[#1D4ED8] block mb-1">Generated Action Plan:</strong>
                  {inspected.actionPlan}
                </div>
              </div>

              <div className="rounded-lg border border-[#E2DED5] bg-[#F7F5F0] p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#0B2545]">
                    <Building2 size={15} className="text-[#1D4ED8]" />
                    Assigned Authority:{" "}
                    {inspected.assignedRank > 0
                      ? `Rank #${inspected.assignedRank} · ${inspected.assignedAuthorityName}`
                      : inspected.assignedAuthorityName}
                  </span>
                  <span className="font-mono font-bold text-[#047857]">{inspected.slaEta}</span>
                </div>

                {tierLevel !== "LOCAL_BODY" && inspected.assignedAuthorityId === session?.authorityId && inspected.status !== "Resolved" && (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                    <label className="text-sm font-bold text-[#0B2545] shrink-0">
                      {tierLevel === "DISTRICT"
                        ? "District Transfer Control:"
                        : "Tahsil Dispatch Control:"}
                    </label>
                    <select
                      value=""
                      onChange={(e) => handleTransferTicket(inspected.id, e.target.value)}
                      className="flex-1 h-10 px-3 rounded-md border border-[#BFDBFE] bg-white text-sm font-bold text-[#1D4ED8] cursor-pointer"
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
              </div>
            </div>
          </div>
        </div>
      )}

      <IncidentClusterDrawer
        rootIncidentId={inspectedIncidentId}
        onClose={() => setInspectedIncidentId(null)}
        onInspectTicket={(ticketId) => {
          const match = grievances.find((item) => item.id === ticketId);
          setInspectedId(ticketId);
          setResolutionNoteDraft(match?.resolutionNote ?? "");
        }}
        onClusterUpdated={fetchAdminGrievances}
      />
    </div>
  );
}
