"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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
  ClipboardCheck,
  Crown,
  Edit3,
  Layers,
  Map as MapIcon,
  MapPin,
  Mic,
  Monitor,
  Navigation,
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
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Pie,
  PieChart,
  XAxis,
} from "recharts";

import OfficerKpiGrid from "@/components/admin/OfficerKpiGrid";
import ElectricBorder from "@/components/ElectricBorder";
import SpotlightCard from "@/components/SpotlightCard";
import AdminGrievanceMap, { type HotspotPoint, type MapGrievance } from "@/components/AdminGrievanceMap";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { useAdminSession } from "@/lib/admin-auth";
import api from "@/lib/api";
import {
  fetchAdminGrievances,
  fetchAuthorities,
  replaceCachedGrievance,
  sendAdminStatusUpdate,
  sendChecklistUpdate,
  sendGrievanceTransfer,
} from "@/lib/grievance-api";
import {
  formatCivicDate,
  getChecklistForGrievance,
  useAuthoritiesStore,
  useGrievancesStore,
  type AuthorityNode,
  type GrievanceStatus,
  type GrievanceTier,
  type SimulatedGrievance,
} from "@/lib/grievance-store";

export type CommandTabKey = "queue" | "hierarchy" | "map" | "analytics";

interface AdminCommandWorkspaceProps {
  initialTab?: CommandTabKey;
}

const ALL_STATUSES: GrievanceStatus[] = [
  "Pending",
  "Escalated to Rank #1",
  "Transferred",
  "AI Auto-Dispatched",
  "In Progress",
  "Resolved",
];

const forecastConfig = {
  predicted: { label: "Predicted Inflow", color: "#18181B" },
  upper: { label: "Peak Capacity", color: "#1D4ED8" },
} satisfies ChartConfig;

const categoryConfig = {
  count: { label: "Grievances", color: "#18181B" },
} satisfies ChartConfig;

const statusPieConfig = {
  value: { label: "Tickets" },
  Escalated: { label: "Rank #1 Escalated", color: "#DC2626" },
  Automated: { label: "In Progress / Routed", color: "#059669" },
  Resolved: { label: "Resolved", color: "#18181B" },
  Review: { label: "Manual Review", color: "#D97706" },
} satisfies ChartConfig;

export default function AdminCommandWorkspace({
  initialTab = "queue",
}: AdminCommandWorkspaceProps) {
  const session = useAdminSession();
  const grievances = useGrievancesStore();
  const authorities = useAuthoritiesStore();

  const [activeTab, setActiveTab] = useState<CommandTabKey>(initialTab);
  const [tierFilter, setTierFilter] = useState<"ALL" | GrievanceTier>("ALL");
  const [tahsilScope, setTahsilScope] = useState<"OWN_QUEUE" | "LOCAL_BODIES">("OWN_QUEUE");
  const [searchQuery, setSearchQuery] = useState("");
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [forecastDept, setForecastDept] = useState("All Municipal Categories");
  const [resolutionNoteDraft, setResolutionNoteDraft] = useState("");
  const [workflowError, setWorkflowError] = useState("");
  const [refreshing, setRefreshing] = useState(false);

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

  const refreshBackend = useCallback(async () => {
    setRefreshing(true);
    setWorkflowError("");
    try {
      await Promise.all([fetchAdminGrievances(), fetchAuthorities()]);
    } catch (requestError) {
      const detail = (requestError as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setWorkflowError(detail || "Could not load the command desk data from the server.");
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (session?.token) void refreshBackend();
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

  // Scoped grievances according to Hierarchy Level
  const scopedGrievances = useMemo(() => {
    if (tierLevel === "DISTRICT") {
      return grievances;
    }
    if (tierLevel === "TAHSIL") {
      if (tahsilScope === "LOCAL_BODIES") {
        const localIds = new Set(authorities.filter((a) => a.tierLevel === "LOCAL_BODY").map((a) => a.id));
        return grievances.filter((g) => localIds.has(g.assignedAuthorityId));
      }
      return grievances.filter((g) => g.assignedAuthorityId === session?.authorityId);
    }
    // LOCAL_BODY sees strictly grievances assigned/transferred to their own body
    return grievances.filter((g) => g.assignedAuthorityId === session?.authorityId);
  }, [authorities, grievances, session?.authorityId, tahsilScope, tierLevel]);

  const metrics = useMemo(() => {
    const type1 = scopedGrievances.filter((g) => g.tier === "TYPE_1_SENSITIVE");
    const type2 = scopedGrievances.filter((g) => g.tier === "TYPE_2_AUTOMATED");
    const type3 = scopedGrievances.filter((g) => g.tier === "TYPE_3_INVALID");
    const activeEscalated = scopedGrievances.filter(
      (g) => g.tier === "TYPE_1_SENSITIVE" && g.status !== "Resolved"
    ).length;
    const actionable = type1.length + type2.length;
    const resolvedOrHandled = scopedGrievances.filter(
      (g) =>
        g.status === "Resolved" ||
        g.status === "Transferred" ||
        g.status === "AI Auto-Dispatched" ||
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

  const filteredGrievances = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedGrievances.filter((g) => {
      if (tierFilter !== "ALL" && g.tier !== tierFilter) return false;
      if (!q) return true;
      return (
        g.id.toLowerCase().includes(q) ||
        g.title.toLowerCase().includes(q) ||
        g.ward.toLowerCase().includes(q) ||
        g.pinCode.toLowerCase().includes(q) ||
        g.category.toLowerCase().includes(q) ||
        g.assignedAuthorityName.toLowerCase().includes(q)
      );
    });
  }, [scopedGrievances, tierFilter, searchQuery]);

  const handleTransferTicket = async (grievanceId: string, targetAuthId: string) => {
    if (!targetAuthId) return;
    const grievance = grievances.find((item) => item.id === grievanceId);
    if (!grievance) return;
    setWorkflowError("");
    try {
      const updated = await sendGrievanceTransfer(
        grievance,
        targetAuthId,
        `Transferred by ${session?.bodyName || "authority officer"} for specialist handling.`
      );
      replaceCachedGrievance(updated);
    } catch (requestError) {
      const detail = (requestError as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setWorkflowError(detail || "Could not transfer this grievance.");
    }
  };

  const handleStatusChange = async (
    grievanceId: string,
    nextStatus: GrievanceStatus,
    resolutionNote?: string,
  ) => {
    const grievance = grievances.find((item) => item.id === grievanceId);
    if (!grievance) return;
    if (nextStatus === "Resolved" && grievance.tier === "TYPE_1_SENSITIVE" && !resolutionNote?.trim()) {
      setWorkflowError("Sensitive grievances require a human resolution note before they can be closed.");
      setInspectedId(grievance.id);
      setResolutionNoteDraft(grievance.resolutionNote ?? "");
      return;
    }
    setWorkflowError("");
    try {
      const updated = await sendAdminStatusUpdate(grievance, nextStatus, resolutionNote);
      replaceCachedGrievance(updated);
    } catch (requestError) {
      const detail = (requestError as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setWorkflowError(detail || "Could not update grievance status.");
    }
  };

  const handleChecklistToggle = async (grievanceId: string, itemId: string, completed: boolean) => {
    const grievance = grievances.find((item) => item.id === grievanceId);
    if (!grievance) return;
    setWorkflowError("");
    try {
      const updated = await sendChecklistUpdate(grievance, itemId, completed);
      replaceCachedGrievance(updated);
    } catch (requestError) {
      const detail = (requestError as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setWorkflowError(detail || "Could not update the field checklist.");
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
      const detail = (requestError as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setWorkflowError(detail || (requestError instanceof Error ? requestError.message : "Could not add this authority."));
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
      await Promise.all(subs.map((item, idx) => api.put(`/authorities/${item.id}`, { rank: idx + 2 })));
      await fetchAuthorities();
      setWorkflowError("");
    } catch (requestError) {
      const detail = (requestError as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setWorkflowError(detail || "Could not reorder authorities.");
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
      const detail = (requestError as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setWorkflowError(detail || "Could not save authority changes.");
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
      const detail = (requestError as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setWorkflowError(detail || "Could not change authority availability.");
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
      const detail = (requestError as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setWorkflowError(detail || "Could not remove this authority.");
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
  }, [scopedGrievances]);

  const forecastSeries = useMemo(() => {
    const base =
      forecastDept === "All Municipal Categories"
        ? Math.max(4, scopedGrievances.length)
        : Math.max(2, Math.round(scopedGrievances.length * 0.45));
    const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const multipliers = [0.9, 1.15, 1.05, 1.3, 1.22, 0.95, 1.1];
    return days.map((day, idx) => {
      const predicted = Math.round(base * multipliers[idx]);
      return {
        date: day,
        predicted,
        upper: predicted + 3,
      };
    });
  }, [forecastDept, scopedGrievances.length]);

  const categoryBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    scopedGrievances
      .filter((g) => g.tier !== "TYPE_3_INVALID")
      .forEach((g) => counts.set(g.category, (counts.get(g.category) ?? 0) + 1));
    return Array.from(counts.entries())
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  }, [scopedGrievances]);

  const pieData = useMemo(() => {
    const escalated = scopedGrievances.filter((g) => g.status === "Escalated to Rank #1").length;
    const automated = scopedGrievances.filter(
      (g) =>
        g.status === "AI Auto-Dispatched" ||
        g.status === "Transferred" ||
        g.status === "In Progress"
    ).length;
    const resolved = scopedGrievances.filter((g) => g.status === "Resolved").length;
    const review = scopedGrievances.filter((g) => g.tier === "TYPE_3_INVALID").length;
    return [
      { status: "Escalated", value: escalated, fill: "var(--color-Escalated)" },
      { status: "Automated", value: automated, fill: "var(--color-Automated)" },
      { status: "Resolved", value: resolved, fill: "var(--color-Resolved)" },
      { status: "Review", value: review, fill: "var(--color-Review)" },
    ].filter((d) => d.value > 0);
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
          { key: "map", label: "Exact Problem Map", icon: MapIcon },
        ] as const)
      : ([
          {
            key: "queue",
            label: tierLevel === "DISTRICT" ? "Live Escalations & Transfer" : "Tahsil Dispatch Queue",
            icon: Layers,
          },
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
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[#E4E4E7] pb-5">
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
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-[#18181B]">
            {session?.bodyName ?? "District Collectorate Apex"}
          </h1>
          <p className="text-sm sm:text-base text-[#52525B]">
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
          className="self-start lg:self-end inline-flex items-center gap-2 h-10 px-4 rounded-md border border-[#D4D4D8] bg-white hover:bg-[#F4F4F5] text-sm font-semibold text-[#18181B] cursor-pointer shrink-0"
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

      {tierLevel !== "LOCAL_BODY" && metrics.activeEscalated > 0 && (
        <ElectricBorder
          theme="light"
          color="#DC2626"
          glowColor="#18181B"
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
                <p className="text-sm sm:text-[15px] text-[#52525B] mt-1">
                  {tierLevel === "DISTRICT"
                    ? "High-sensitivity problems require District Collectorate inspection and transfer to Tahsil or a specialized Local Body."
                    : "Escalated ward problems at Tahsil tier await dispatch to Civil Hospital, Fire Brigade, Water Board, Sanitation, PWD, or MSEDCL."}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setActiveTab("queue");
                setTierFilter("TYPE_1_SENSITIVE");
              }}
              className="shrink-0 inline-flex items-center gap-2 h-10 px-4 rounded-md bg-[#18181B] hover:bg-[#27272A] text-white text-sm font-bold cursor-pointer"
            >
              <ShieldAlert size={15} />
              Inspect Critical Queue
            </button>
          </div>
        </ElectricBorder>
      )}

      {/* Workspace Tab Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#F4F4F5] border border-[#E4E4E7] p-1.5 w-fit">
          {tabOptions.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-bold transition-colors cursor-pointer ${
                  active
                    ? "bg-[#18181B] text-white"
                    : "text-[#52525B] hover:text-[#18181B] hover:bg-white"
                }`}
              >
                <Icon size={15} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {tierLevel === "TAHSIL" && (
          <div className="flex items-center gap-1 rounded-lg border border-[#E4E4E7] bg-white p-1">
            <button
              type="button"
              onClick={() => setTahsilScope("OWN_QUEUE")}
              className={`px-3 py-1.5 rounded-md text-xs font-bold cursor-pointer ${
                tahsilScope === "OWN_QUEUE"
                  ? "bg-[#1D4ED8] text-white"
                  : "text-[#52525B] hover:bg-[#F4F4F5]"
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
                  : "text-[#52525B] hover:bg-[#F4F4F5]"
              }`}
            >
              Monitor Town Local Bodies
            </button>
          </div>
        )}
      </div>

      {activeTab === "queue" && (
        <div className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-lg bg-white border border-[#E4E4E7] p-4 shadow-xs">
            <div className="flex flex-wrap border border-[#D4D4D8] rounded-md bg-[#FAFAFA] divide-x divide-[#E4E4E7] overflow-hidden">
              {(
                [
                  { key: "ALL", label: `All (${scopedGrievances.length})` },
                  { key: "TYPE_1_SENSITIVE", label: `Type 1 · Sensitive (${metrics.type1Count})` },
                  { key: "TYPE_2_AUTOMATED", label: `Type 2 · Automated (${metrics.type2Count})` },
                  ...(tierLevel === "DISTRICT"
                    ? [{ key: "TYPE_3_INVALID" as const, label: `Type 3 · Manual Review (${metrics.type3Count})` }]
                    : []),
                ] as const
              ).map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  onClick={() => setTierFilter(chip.key)}
                  className={`px-3.5 py-2 text-xs sm:text-[13px] font-semibold transition-colors cursor-pointer ${
                    tierFilter === chip.key
                      ? "bg-[#18181B] text-white"
                      : "text-[#52525B] hover:bg-white hover:text-[#18181B]"
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            <div className="relative w-full lg:w-76">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#52525B]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search ID, ward, PIN, category..."
                className="w-full h-10 pl-10 pr-3.5 rounded-md border border-[#D4D4D8] bg-[#FAFAFA] text-sm text-[#18181B] placeholder:text-[#71717A] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-3">
            {filteredGrievances.map((g) => {
              const checklist = getChecklistForGrievance(g);
              const doneCount = checklist.filter((c) => c.completed).length;

              return (
                <div
                  key={g.id}
                  className="rounded-lg bg-white border border-[#E4E4E7] p-5 hover:border-[#D4D4D8] transition-colors shadow-xs space-y-3"
                >
                  <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4">
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-extrabold text-[#18181B]">
                          {g.id}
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
                          <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold px-2.5 py-0.5 rounded-md bg-[#F4F4F5] text-[#18181B] border border-[#E4E4E7]">
                            {g.assignedRank === 1 && <Crown size={12} className="text-[#B91C1C]" />}
                            Rank #{g.assignedRank} · {g.assignedAuthorityName}
                          </span>
                        )}
                        {g.tier !== "TYPE_3_INVALID" && checklist.length > 0 && (
                          <span
                            className={`inline-flex items-center gap-1 font-mono text-xs font-bold px-2.5 py-0.5 rounded-md border ${
                              g.status === "Resolved"
                                ? "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]"
                                : "bg-[#FAFAFA] text-[#52525B] border-[#E4E4E7]"
                            }`}
                          >
                            <ClipboardCheck size={12} />
                            {doneCount}/{checklist.length} Checked
                          </span>
                        )}
                      </div>

                      <h3 className="text-base sm:text-lg font-bold text-[#18181B]">{g.title}</h3>

                      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-[#52525B]">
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

                      {/* Level 3 Local Body gets direct Solved / Not Solved execution controls */}
                      {tierLevel === "LOCAL_BODY" ? (
                        <button
                          type="button"
                          onClick={() =>
                            handleStatusChange(
                              g.id,
                              g.status === "Resolved" ? "In Progress" : "Resolved",
                              g.resolutionNote
                            )
                          }
                          className={`inline-flex items-center gap-1.5 h-10 px-4 rounded-md border text-xs sm:text-sm font-bold transition-colors cursor-pointer ${
                            g.status === "Resolved"
                              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857] hover:bg-[#D1FAE5]"
                              : "border-[#D4D4D8] bg-white text-[#18181B] hover:border-[#047857] hover:text-[#047857]"
                          }`}
                        >
                          <CheckCircle2 size={15} />
                          <span>
                            {g.status === "Resolved" ? "Solved (Verified)" : "Mark Solved"}
                          </span>
                        </button>
                      ) : (
                        <select
                          aria-label={`Update status for ${g.id}`}
                          value={g.status}
                          onChange={(e) =>
                            handleStatusChange(g.id, e.target.value as GrievanceStatus)
                          }
                          className="h-10 px-3 rounded-md border border-[#D4D4D8] bg-white text-xs sm:text-sm font-semibold text-[#18181B] focus:border-[#1D4ED8] focus:outline-none cursor-pointer"
                        >
                          {ALL_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setInspectedId(g.id);
                          setResolutionNoteDraft(g.resolutionNote ?? "");
                        }}
                        className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md bg-[#18181B] hover:bg-[#27272A] text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer"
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

                  {/* Full Dates & Status Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-3 border-t border-[#F4F4F5] text-xs">
                    <div className="rounded-md bg-[#FAFAFA] border border-[#E4E4E7] px-3 py-1.5">
                      <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                        Filed Date
                      </span>
                      <span className="font-semibold text-[#18181B]">
                        {formatCivicDate(g.createdAt)}
                      </span>
                    </div>
                    <div className="rounded-md bg-[#FAFAFA] border border-[#E4E4E7] px-3 py-1.5">
                      <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                        Transferred Date
                      </span>
                      <span className="font-semibold text-[#18181B]">
                        {g.transferredAt ? formatCivicDate(g.transferredAt) : "Direct Assignment"}
                      </span>
                    </div>
                    <div className="rounded-md bg-[#FAFAFA] border border-[#E4E4E7] px-3 py-1.5">
                      <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                        SLA Due Date
                      </span>
                      <span className="font-semibold text-[#B45309]">
                        {g.slaDueAt ? formatCivicDate(g.slaDueAt) : g.slaEta}
                      </span>
                    </div>
                    <div className="rounded-md bg-[#FAFAFA] border border-[#E4E4E7] px-3 py-1.5">
                      <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                        Resolved Date
                      </span>
                      <span
                        className={`font-semibold ${
                          g.resolvedAt ? "text-[#047857]" : "text-[#52525B]"
                        }`}
                      >
                        {g.resolvedAt ? formatCivicDate(g.resolvedAt) : "Not Solved Yet"}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}

            {filteredGrievances.length === 0 && (
              <div className="rounded-lg border border-[#E4E4E7] bg-white p-10 text-center text-base text-[#52525B]">
                No grievances assigned to this view right now.
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === "hierarchy" && tierLevel !== "LOCAL_BODY" && (
        <div className="space-y-6">
          <SpotlightCard
            theme="light"
            spotlightColor="#1D4ED8"
            intensity={0.05}
            className="!rounded-lg !p-6 border border-[#E4E4E7] !bg-white !shadow-xs"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-extrabold text-[#18181B]">
                  3-Tier Administrative Hierarchy & Body Readiness
                </h2>
                <p className="text-sm sm:text-base text-[#52525B] mt-1">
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
                  className="shrink-0 inline-flex items-center gap-2 h-10 px-4 rounded-md bg-[#18181B] hover:bg-[#27272A] text-white text-sm font-bold cursor-pointer"
                >
                  <Plus size={16} />
                  <span>{showAddAuthority ? "Close Form" : "Add Local Body"}</span>
                </button>
              )}
            </div>

            {showAddAuthority && tierLevel === "DISTRICT" && (
              <form
                onSubmit={handleAddAuthority}
                className="mt-6 pt-6 border-t border-[#E4E4E7] grid grid-cols-1 md:grid-cols-3 gap-4"
              >
                <div>
                  <label className="block text-xs font-mono font-bold uppercase tracking-wider text-[#52525B] mb-1.5">
                    Body Name *
                  </label>
                  <input
                    required
                    type="text"
                    placeholder="e.g. Municipal Parks & Arboriculture"
                    value={newAuth.name}
                    onChange={(e) => setNewAuth({ ...newAuth, name: e.target.value })}
                    className="w-full h-10 px-3 rounded-md border border-[#D4D4D8] bg-[#FAFAFA] text-sm text-[#18181B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono font-bold uppercase tracking-wider text-[#52525B] mb-1.5">
                    Department Scope *
                  </label>
                  <input
                    required
                    type="text"
                    placeholder="e.g. Urban Canopy & Public Gardens"
                    value={newAuth.department}
                    onChange={(e) => setNewAuth({ ...newAuth, department: e.target.value })}
                    className="w-full h-10 px-3 rounded-md border border-[#D4D4D8] bg-[#FAFAFA] text-sm text-[#18181B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono font-bold uppercase tracking-wider text-[#52525B] mb-1.5">
                    Jurisdiction
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. All 24 Municipal Wards"
                    value={newAuth.jurisdiction}
                    onChange={(e) => setNewAuth({ ...newAuth, jurisdiction: e.target.value })}
                    className="w-full h-10 px-3 rounded-md border border-[#D4D4D8] bg-[#FAFAFA] text-sm text-[#18181B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono font-bold uppercase tracking-wider text-[#52525B] mb-1.5">
                    Head Officer Title
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Garden Superintendent"
                    value={newAuth.headTitle}
                    onChange={(e) => setNewAuth({ ...newAuth, headTitle: e.target.value })}
                    className="w-full h-10 px-3 rounded-md border border-[#D4D4D8] bg-[#FAFAFA] text-sm text-[#18181B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono font-bold uppercase tracking-wider text-[#52525B] mb-1.5">
                    Official Email
                  </label>
                  <input
                    type="email"
                    placeholder="parks.body@nanded.gov.in"
                    value={newAuth.contactEmail}
                    onChange={(e) => setNewAuth({ ...newAuth, contactEmail: e.target.value })}
                    className="w-full h-10 px-3 rounded-md border border-[#D4D4D8] bg-[#FAFAFA] text-sm text-[#18181B]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-mono font-bold uppercase tracking-wider text-[#52525B] mb-1.5">
                      Rank (≥ 3)
                    </label>
                    <input
                      type="number"
                      min={3}
                      max={authorities.length + 1}
                      value={newAuth.rank}
                      onChange={(e) => setNewAuth({ ...newAuth, rank: Number(e.target.value) })}
                      className="w-full h-10 px-3 rounded-md border border-[#D4D4D8] bg-[#FAFAFA] font-mono text-sm text-[#18181B]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-mono font-bold uppercase tracking-wider text-[#52525B] mb-1.5">
                      SLA Hours
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={newAuth.slaHours}
                      onChange={(e) => setNewAuth({ ...newAuth, slaHours: Number(e.target.value) })}
                      className="w-full h-10 px-3 rounded-md border border-[#D4D4D8] bg-[#FAFAFA] font-mono text-sm text-[#18181B]"
                    />
                  </div>
                </div>
                <div className="md:col-span-3 flex justify-end pt-1">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-2 h-10 px-5 rounded-md bg-[#18181B] hover:bg-[#27272A] text-white text-sm font-bold cursor-pointer"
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
                      ? "bg-white border-[#E4E4E7]"
                      : "bg-[#F4F4F5] border-[#E4E4E7] opacity-75"
                  }`}
                >
                  {isEditing ? (
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                      <div>
                        <label className="block text-xs font-mono uppercase text-[#52525B] mb-1">
                          Authority Name
                        </label>
                        <input
                          type="text"
                          value={editDraft.name}
                          onChange={(e) => setEditDraft({ ...editDraft, name: e.target.value })}
                          className="w-full h-10 px-3 rounded-md border border-[#D4D4D8] bg-white text-sm font-semibold"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-mono uppercase text-[#52525B] mb-1">
                          Department
                        </label>
                        <input
                          type="text"
                          value={editDraft.department}
                          onChange={(e) => setEditDraft({ ...editDraft, department: e.target.value })}
                          className="w-full h-10 px-3 rounded-md border border-[#D4D4D8] bg-white text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-mono uppercase text-[#52525B] mb-1">
                          Equipment / Queue Status
                        </label>
                        <input
                          type="text"
                          value={editDraft.equipmentStatus ?? ""}
                          onChange={(e) =>
                            setEditDraft({ ...editDraft, equipmentStatus: e.target.value })
                          }
                          className="w-full h-10 px-3 rounded-md border border-[#D4D4D8] bg-white text-sm"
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
                          className="w-20 h-10 px-2.5 rounded-md border border-[#D4D4D8] bg-white font-mono text-sm"
                        />
                        <button
                          type="button"
                          onClick={handleSaveEdit}
                          className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md bg-[#18181B] text-white text-sm font-bold cursor-pointer"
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
                          className="h-10 px-3.5 rounded-md border border-[#D4D4D8] bg-white text-sm font-semibold cursor-pointer"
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
                              ? "bg-[#18181B] text-white"
                              : auth.tierLevel === "TAHSIL"
                              ? "bg-[#1D4ED8] text-white"
                              : "bg-[#F4F4F5] text-[#18181B] border border-[#E4E4E7]"
                          }`}
                        >
                          <span className="text-[10px] uppercase opacity-80">Rank</span>
                          <span className="text-base leading-none">#{auth.rank}</span>
                        </div>

                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base sm:text-lg font-bold text-[#18181B]">
                              {auth.name}
                            </h3>
                            <span
                              className={`font-mono text-xs font-bold px-2.5 py-0.5 rounded-md border ${
                                auth.tierLevel === "DISTRICT"
                                  ? "bg-[#18181B] text-white border-[#18181B]"
                                  : auth.tierLevel === "TAHSIL"
                                  ? "bg-[#1D4ED8] text-white border-[#1D4ED8]"
                                  : auth.active
                                  ? "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]"
                                  : "bg-[#F4F4F5] text-[#52525B] border-[#D4D4D8]"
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
                            <span className="font-mono text-xs font-semibold text-[#52525B]">
                              {assignedCount} pending • {solvedCount} solved • {auth.slaHours}h SLA
                            </span>
                          </div>

                          <p className="text-sm text-[#52525B]">
                            <strong className="text-[#18181B]">{auth.department}</strong> —{" "}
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
                                className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#D4D4D8] bg-white hover:bg-[#F4F4F5] text-[#18181B] disabled:opacity-35 cursor-pointer"
                              >
                                <ArrowUp size={15} />
                              </button>
                              <button
                                type="button"
                                disabled={idx >= authorities.length - 1}
                                onClick={() => handleMoveRank(auth.id, "down")}
                                title="Lower Rank"
                                className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#D4D4D8] bg-white hover:bg-[#F4F4F5] text-[#18181B] disabled:opacity-35 cursor-pointer"
                              >
                                <ArrowDown size={15} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleActive(auth.id)}
                                className="h-9 px-3 rounded-md border border-[#D4D4D8] bg-white hover:bg-[#F4F4F5] text-sm font-semibold text-[#18181B] cursor-pointer"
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
                            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-[#D4D4D8] bg-white hover:border-[#1D4ED8] text-sm font-semibold text-[#18181B] cursor-pointer"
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
        <div className="rounded-lg bg-white border border-[#E4E4E7] p-6 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xl font-extrabold text-[#18181B]">
                Leaflet Exact Origin Map ({session?.bodyName ?? "District"})
              </h2>
              <p className="text-sm text-[#52525B]">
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
            heightClass="h-[520px]"
          />
        </div>
      )}

      {activeTab === "analytics" && tierLevel !== "LOCAL_BODY" && (
        <div className="space-y-6">
          <div className="rounded-lg bg-white border border-[#E4E4E7] p-6 space-y-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-extrabold text-[#18181B]">
                  7-Day Civic Demand Forecasting
                </h2>
                <p className="text-sm text-[#52525B]">
                  Projected grievance inflow & category distribution across District & Tahsil tiers
                </p>
              </div>
              <select
                value={forecastDept}
                onChange={(e) => setForecastDept(e.target.value)}
                className="h-10 px-3.5 rounded-md border border-[#D4D4D8] bg-white text-sm font-semibold text-[#18181B]"
              >
                <option value="All Municipal Categories">All Municipal Categories</option>
                <option value="Hospital & Health Safety">Hospital & Health Safety</option>
                <option value="Water Supply & Sanitation">Water Supply & Sanitation</option>
                <option value="PWD Roads & MSEDCL Power">PWD Roads & MSEDCL Power</option>
              </select>
            </div>

            <ChartContainer config={forecastConfig} className="h-[260px] w-full">
              <AreaChart data={forecastSeries} margin={{ left: 8, right: 8, top: 10 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="#E4E4E7" />
                <XAxis dataKey="date" tickLine={false} axisLine={false} fontSize={13} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Area
                  dataKey="upper"
                  type="monotone"
                  fill="#1D4ED8"
                  fillOpacity={0.1}
                  stroke="#1D4ED8"
                  strokeDasharray="4 4"
                />
                <Area
                  dataKey="predicted"
                  type="monotone"
                  fill="#18181B"
                  fillOpacity={0.14}
                  stroke="#18181B"
                  strokeWidth={2.5}
                />
              </AreaChart>
            </ChartContainer>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-lg bg-white border border-[#E4E4E7] p-6 space-y-3 shadow-xs">
              <h3 className="text-lg font-extrabold text-[#18181B]">Top Active Categories</h3>
              <ChartContainer config={categoryConfig} className="h-[240px] w-full">
                <BarChart data={categoryBreakdown} margin={{ left: 4, right: 4, top: 18 }}>
                  <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="#E4E4E7" />
                  <XAxis
                    dataKey="category"
                    tickLine={false}
                    axisLine={false}
                    fontSize={12}
                    tickFormatter={(v: string) => (v.length > 14 ? `${v.slice(0, 14)}…` : v)}
                  />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Bar dataKey="count" fill="#18181B" radius={[4, 4, 0, 0]}>
                    <LabelList position="top" fontSize={12} fill="#18181B" />
                  </Bar>
                </BarChart>
              </ChartContainer>
            </div>

            <div className="rounded-lg bg-white border border-[#E4E4E7] p-6 space-y-3 shadow-xs">
              <h3 className="text-lg font-extrabold text-[#18181B]">Triage Outcome Split</h3>
              <ChartContainer config={statusPieConfig} className="h-[240px] w-full">
                <PieChart>
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Pie
                    data={pieData}
                    dataKey="value"
                    nameKey="status"
                    innerRadius={52}
                    outerRadius={88}
                    paddingAngle={2}
                  />
                </PieChart>
              </ChartContainer>
            </div>
          </div>
        </div>
      )}

      {/* Detailed Grievance Inspector Drawer: Leaflet Map + Dates + Checklist + Tier Transfer */}
      {inspected && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="inspector-title"
          className="fixed inset-0 z-50 bg-[#18181B]/55 flex items-center justify-end p-0 sm:p-4"
        >
          <div className="w-full max-w-2xl h-full sm:h-auto sm:max-h-[92vh] rounded-none sm:rounded-lg bg-white border border-[#E4E4E7] flex flex-col overflow-hidden shadow-lg">
            <div className="flex items-center justify-between gap-4 border-b border-[#E4E4E7] px-6 py-4 bg-[#FAFAFA]">
              <div>
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-sm font-extrabold text-[#18181B]">
                    {inspected.id}
                  </span>
                  <span
                    className={`font-mono text-xs font-bold px-2.5 py-0.5 rounded-md border ${tierBadge(
                      inspected.tier
                    )}`}
                  >
                    {inspected.tierLabel}
                  </span>
                  <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-md bg-white border border-[#E4E4E7] text-[#18181B]">
                    {inspected.status}
                  </span>
                </div>
                <h2 id="inspector-title" className="text-lg font-extrabold text-[#18181B] mt-1">
                  Exact Location, Timeline & Execution Checklist
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setInspectedId(null)}
                aria-label="Close inspector"
                className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#D4D4D8] bg-white text-[#52525B] hover:text-[#18181B] cursor-pointer"
              >
                <X size={17} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5 text-sm">
              <div className="space-y-1.5">
                <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#1D4ED8]">
                  Citizen Submission ({inspected.source} · {inspected.language.toUpperCase()})
                </span>
                <p className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-4 text-[15px] text-[#18181B] leading-relaxed">
                  {inspected.description}
                </p>
              </div>

              {/* Timeline & Dates Card */}
              <div className="rounded-lg border border-[#E4E4E7] bg-white p-4 space-y-2.5">
                <div className="flex items-center gap-1.5 text-sm font-bold text-[#18181B]">
                  <CalendarClock size={15} className="text-[#1D4ED8]" />
                  <span>Grievance Timeline & SLA Dates</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="rounded-md bg-[#FAFAFA] border border-[#E4E4E7] p-2.5">
                    <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                      Filed
                    </span>
                    <span className="font-semibold text-[#18181B]">
                      {formatCivicDate(inspected.createdAt)}
                    </span>
                  </div>
                  <div className="rounded-md bg-[#FAFAFA] border border-[#E4E4E7] p-2.5">
                    <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                      Transferred
                    </span>
                    <span className="font-semibold text-[#18181B]">
                      {inspected.transferredAt
                        ? formatCivicDate(inspected.transferredAt)
                        : "Direct Route"}
                    </span>
                  </div>
                  <div className="rounded-md bg-[#FAFAFA] border border-[#E4E4E7] p-2.5">
                    <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                      SLA Due
                    </span>
                    <span className="font-semibold text-[#B45309]">
                      {inspected.slaDueAt ? formatCivicDate(inspected.slaDueAt) : inspected.slaEta}
                    </span>
                  </div>
                  <div className="rounded-md bg-[#FAFAFA] border border-[#E4E4E7] p-2.5">
                    <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                      Resolved
                    </span>
                    <span
                      className={`font-semibold ${
                        inspected.resolvedAt ? "text-[#047857]" : "text-[#52525B]"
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
                  <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[#18181B]">
                    <MapPin size={15} className="text-[#1D4ED8]" />
                    Exact Origin & Leaflet GPS Coordinates
                  </span>
                  <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-md bg-white border border-[#BFDBFE] text-[#1D4ED8]">
                    {inspected.latitude.toFixed(4)}° N, {inspected.longitude.toFixed(4)}° E
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-sm">
                  <div className="rounded-md bg-white border border-[#E4E4E7] p-3">
                    <span className="text-xs font-mono uppercase text-[#52525B] block">
                      Municipal Ward
                    </span>
                    <span className="font-bold text-[#18181B]">{inspected.ward}</span>
                  </div>
                  <div className="rounded-md bg-white border border-[#E4E4E7] p-3">
                    <span className="text-xs font-mono uppercase text-[#52525B] block">
                      Landmark
                    </span>
                    <span className="font-semibold text-[#18181B]">{inspected.landmark}</span>
                  </div>
                  <div className="rounded-md bg-white border border-[#E4E4E7] p-3">
                    <span className="text-xs font-mono uppercase text-[#52525B] block">
                      PIN Code
                    </span>
                    <span className="font-mono font-bold text-[#18181B]">
                      {inspected.pinCode}
                    </span>
                  </div>
                </div>

                <div className="overflow-hidden rounded-md border border-[#E4E4E7]">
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
                <div className="rounded-lg border border-[#E4E4E7] bg-white p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[#18181B]">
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
                            ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#18181B]"
                            : "bg-[#FAFAFA] border-[#E4E4E7] text-[#52525B] hover:bg-white"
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
                      className="flex-1 h-10 px-3 rounded-md border border-[#D4D4D8] bg-[#FAFAFA] text-sm text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleStatusChange(
                        inspected.id,
                        inspected.status === "Resolved" ? "In Progress" : "Resolved",
                        resolutionNoteDraft.trim() || undefined
                      )}
                      className={`shrink-0 inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-md text-xs sm:text-sm font-bold cursor-pointer ${
                        inspected.status === "Resolved"
                          ? "border border-[#D4D4D8] bg-white text-[#18181B] hover:bg-[#F4F4F5]"
                          : "bg-[#047857] hover:bg-[#065F46] text-white"
                      }`}
                    >
                      <CheckCircle2 size={15} />
                      <span>
                        {inspected.status === "Resolved"
                          ? "Reopen as Not Solved"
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

              <div className="rounded-lg border border-[#E4E4E7] bg-white p-5 space-y-2.5">
                <div className="flex items-center justify-between text-sm">
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#18181B]">
                    <Bot size={15} className="text-[#1D4ED8]" />
                    AI Triage Reasoning
                  </span>
                  <span className="font-mono font-bold text-[#047857]">
                    {inspected.confidence}% Confidence
                  </span>
                </div>
                <p className="text-[14px] text-[#52525B] leading-relaxed">
                  {inspected.aiReasoning}
                </p>
                <div className="pt-3 border-t border-[#E4E4E7] text-[14px] text-[#18181B] whitespace-pre-line leading-relaxed">
                  <strong className="text-[#1D4ED8] block mb-1">Generated Action Plan:</strong>
                  {inspected.actionPlan}
                </div>
              </div>

              <div className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#18181B]">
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
                    <label className="text-sm font-bold text-[#18181B] shrink-0">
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
                  <div className="space-y-2 pt-3 border-t border-[#E4E4E7]">
                    <span className="font-mono text-xs font-bold uppercase text-[#1D4ED8]">
                      Transfer Audit History
                    </span>
                    {inspected.transferHistory.map((tr, i) => (
                      <div
                        key={i}
                        className="rounded-md bg-[#ECFDF5] border border-[#A7F3D0] p-3 text-sm text-[#18181B]"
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
                        <p className="text-xs text-[#52525B] mt-1">{tr.note}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
