"use client";

import { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  BarChart3,
  Bot,
  Building2,
  CheckCircle2,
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
import {
  resetSimulationStore,
  saveAuthorities,
  saveGrievances,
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
  "Escalated to Rank #1",
  "Transferred",
  "AI Auto-Dispatched",
  "In Progress",
  "Resolved",
  "Filtered / Archived",
];

const forecastConfig = {
  predicted: { label: "Predicted Inflow", color: "#4F46E5" },
  upper: { label: "Peak Capacity", color: "#0891B2" },
} satisfies ChartConfig;

const categoryConfig = {
  count: { label: "Grievances", color: "#4F46E5" },
} satisfies ChartConfig;

const statusPieConfig = {
  value: { label: "Tickets" },
  Escalated: { label: "Rank #1 Escalated", color: "#E11D48" },
  Automated: { label: "AI Auto / Active", color: "#4F46E5" },
  Resolved: { label: "Resolved", color: "#10B981" },
  Filtered: { label: "Filtered Logs", color: "#F59E0B" },
} satisfies ChartConfig;

export default function AdminCommandWorkspace({
  initialTab = "queue",
}: AdminCommandWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<CommandTabKey>(initialTab);
  const grievances = useGrievancesStore();
  const authorities = useAuthoritiesStore();
  const [tierFilter, setTierFilter] = useState<"ALL" | GrievanceTier>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [inspected, setInspected] = useState<SimulatedGrievance | null>(null);
  const [forecastDept, setForecastDept] = useState("All Municipal Categories");

  const [showAddAuthority, setShowAddAuthority] = useState(false);
  const [newAuth, setNewAuth] = useState({
    name: "",
    department: "",
    jurisdiction: "",
    headTitle: "",
    contactEmail: "",
    slaHours: 24,
    rank: 6,
  });
  const [editingAuthId, setEditingAuthId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<AuthorityNode | null>(null);

  const subordinateAuthorities = useMemo(
    () => authorities.filter((a) => !a.isApex).sort((a, b) => a.rank - b.rank),
    [authorities]
  );

  const metrics = useMemo(() => {
    const type1 = grievances.filter((g) => g.tier === "TYPE_1_SENSITIVE");
    const type2 = grievances.filter((g) => g.tier === "TYPE_2_AUTOMATED");
    const type3 = grievances.filter((g) => g.tier === "TYPE_3_INVALID");
    const activeRank1 = type1.filter((g) => g.assignedRank === 1 && g.status !== "Resolved").length;
    const actionable = type1.length + type2.length;
    const resolvedOrHandled = grievances.filter(
      (g) =>
        g.status === "Resolved" ||
        g.status === "Transferred" ||
        g.status === "AI Auto-Dispatched" ||
        g.status === "In Progress"
    ).length;
    const slaPct = actionable > 0 ? Math.min(99, Math.round((resolvedOrHandled / actionable) * 100)) : 96;

    return {
      type1Count: type1.length,
      type2Count: type2.length,
      type3Count: type3.length,
      activeRank1,
      slaPct,
    };
  }, [grievances]);

  const filteredGrievances = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return grievances.filter((g) => {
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
  }, [grievances, tierFilter, searchQuery]);

  const handleTransferTicket = (grievanceId: string, targetAuthId: string) => {
    if (!targetAuthId) return;
    const target = authorities.find((a) => a.id === targetAuthId);
    if (!target) return;

    const updated = grievances.map((g) => {
      if (g.id !== grievanceId) return g;
      const fromLabel = `${g.assignedAuthorityName} (Rank #${g.assignedRank})`;
      const toLabel = `${target.name} (Rank #${target.rank})`;
      const nextTicket: SimulatedGrievance = {
        ...g,
        assignedAuthorityId: target.id,
        assignedAuthorityName: target.name,
        assignedRank: target.rank,
        status: "Transferred",
        slaEta: `${target.slaHours}h Subordinate SLA`,
        transferHistory: [
          {
            from: fromLabel,
            to: toLabel,
            note: `District Collector (Rank #1) transferred case to Rank #${target.rank} ${target.name} for specialized action.`,
            at: new Date().toISOString(),
          },
          ...g.transferHistory,
        ],
      };
      if (inspected?.id === g.id) setInspected(nextTicket);
      return nextTicket;
    });

    saveGrievances(updated);
  };

  const handleStatusChange = (grievanceId: string, nextStatus: GrievanceStatus) => {
    const updated = grievances.map((g) => {
      if (g.id !== grievanceId) return g;
      const next = { ...g, status: nextStatus };
      if (inspected?.id === g.id) setInspected(next);
      return next;
    });
    saveGrievances(updated);
  };

  const handleAddAuthority = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAuth.name.trim() || !newAuth.department.trim()) return;

    const id = `auth-custom-${Date.now()}`;
    const insertRank = Math.max(2, newAuth.rank);
    const created: AuthorityNode = {
      id,
      rank: insertRank - 0.5,
      name: newAuth.name.trim(),
      department: newAuth.department.trim(),
      jurisdiction: newAuth.jurisdiction.trim() || "District Sub-Division",
      headTitle: newAuth.headTitle.trim() || "Department Nodal Officer",
      contactEmail: newAuth.contactEmail.trim() || "nodal.officer@district.gov.in",
      slaHours: Number(newAuth.slaHours) || 24,
      isApex: false,
      active: true,
    };

    const nextList = saveAuthorities([...authorities, created]);
    setShowAddAuthority(false);
    setNewAuth({
      name: "",
      department: "",
      jurisdiction: "",
      headTitle: "",
      contactEmail: "",
      slaHours: 24,
      rank: nextList.length + 1,
    });
  };

  const handleMoveRank = (id: string, direction: "up" | "down") => {
    const subs = [...subordinateAuthorities];
    const index = subs.findIndex((a) => a.id === id);
    if (index < 0) return;
    const swapIndex = direction === "up" ? index - 1 : index + 1;
    if (swapIndex < 0 || swapIndex >= subs.length) return;

    const temp = subs[index];
    subs[index] = subs[swapIndex];
    subs[swapIndex] = temp;

    const apex = authorities.find((a) => a.isApex) ?? authorities[0];
    saveAuthorities([
      apex,
      ...subs.map((item, idx) => ({ ...item, rank: idx + 2 })),
    ]);
  };

  const handleSaveEdit = () => {
    if (!editDraft) return;
    saveAuthorities(authorities.map((a) => (a.id === editDraft.id ? editDraft : a)));

    const updatedGrievances = grievances.map((g) =>
      g.assignedAuthorityId === editDraft.id
        ? { ...g, assignedAuthorityName: editDraft.name }
        : g
    );
    saveGrievances(updatedGrievances);
    setEditingAuthId(null);
    setEditDraft(null);
  };

  const handleToggleActive = (id: string) => {
    saveAuthorities(
      authorities.map((a) =>
        a.id === id && !a.isApex ? { ...a, active: !a.active } : a
      )
    );
  };

  const handleDeleteAuthority = (id: string) => {
    const target = authorities.find((a) => a.id === id);
    if (!target || target.isApex) return;

    const apex = authorities.find((a) => a.isApex) ?? authorities[0];
    saveAuthorities(authorities.filter((a) => a.id !== id));

    const reassigned = grievances.map((g) => {
      if (g.assignedAuthorityId !== id) return g;
      return {
        ...g,
        assignedAuthorityId: apex.id,
        assignedAuthorityName: apex.name,
        assignedRank: 1,
        status: "Escalated to Rank #1" as GrievanceStatus,
        transferHistory: [
          {
            from: `${target.name} (Removed)`,
            to: `${apex.name} (Rank #1)`,
            note: "Automatically returned to Apex District Authority after subordinate department removal.",
            at: new Date().toISOString(),
          },
          ...g.transferHistory,
        ],
      };
    });
    saveGrievances(reassigned);
  };

  const handleResetDemo = () => {
    resetSimulationStore();
    setInspected(null);
  };

  const mapGrievances: MapGrievance[] = useMemo(
    () =>
      grievances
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
    [grievances]
  );

  const mapHotspots: HotspotPoint[] = useMemo(() => {
    const byWard = new Map<string, SimulatedGrievance[]>();
    grievances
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
  }, [grievances]);

  const forecastSeries = useMemo(() => {
    const base =
      forecastDept === "All Municipal Categories"
        ? Math.max(4, grievances.length)
        : Math.max(2, Math.round(grievances.length * 0.45));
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
  }, [forecastDept, grievances.length]);

  const categoryBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    grievances
      .filter((g) => g.tier !== "TYPE_3_INVALID")
      .forEach((g) => counts.set(g.category, (counts.get(g.category) ?? 0) + 1));
    return Array.from(counts.entries())
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  }, [grievances]);

  const pieData = useMemo(() => {
    const escalated = grievances.filter((g) => g.status === "Escalated to Rank #1").length;
    const automated = grievances.filter(
      (g) =>
        g.status === "AI Auto-Dispatched" ||
        g.status === "Transferred" ||
        g.status === "In Progress"
    ).length;
    const resolved = grievances.filter((g) => g.status === "Resolved").length;
    const filtered = grievances.filter((g) => g.tier === "TYPE_3_INVALID").length;
    return [
      { status: "Escalated", value: escalated, fill: "var(--color-Escalated)" },
      { status: "Automated", value: automated, fill: "var(--color-Automated)" },
      { status: "Resolved", value: resolved, fill: "var(--color-Resolved)" },
      { status: "Filtered", value: filtered, fill: "var(--color-Filtered)" },
    ].filter((d) => d.value > 0);
  }, [grievances]);

  const tierBadge = (tier: GrievanceTier) => {
    if (tier === "TYPE_1_SENSITIVE")
      return "bg-rose-50 text-rose-700 border-rose-200";
    if (tier === "TYPE_2_AUTOMATED")
      return "bg-indigo-50 text-indigo-700 border-indigo-200";
    return "bg-amber-50 text-amber-800 border-amber-200";
  };

  return (
    <div className="flex flex-1 flex-col space-y-6 pb-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-indigo-700">
            Rank #1 Apex Collectorate & Municipal Control
          </span>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight bg-gradient-to-r from-indigo-600 via-violet-600 to-cyan-600 bg-clip-text text-transparent mt-0.5">
            District Authority Command Center
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-1">
            Evaluate Type 1 escalations, inspect exact GPS coordinates, transfer cases to subordinate bodies, and manage the Authority Rank DB.
          </p>
        </div>

        <button
          type="button"
          onClick={handleResetDemo}
          className="self-start md:self-end inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl border border-slate-200 bg-white/90 hover:bg-slate-50 text-xs font-semibold text-slate-700 shadow-2xs cursor-pointer"
        >
          <RotateCcw size={13} />
          Reset Demo Data
        </button>
      </div>

      <OfficerKpiGrid
        type1Count={metrics.type1Count}
        type2Count={metrics.type2Count}
        type3Count={metrics.type3Count}
        slaCompliancePct={metrics.slaPct}
      />

      {metrics.activeRank1 > 0 && (
        <ElectricBorder
          theme="light"
          color="#E11D48"
          glowColor="#FB7185"
          borderRadius={16}
          thickness={1.5}
          intensity={0.75}
          speed={0.9}
        >
          <div className="rounded-2xl bg-white/90 backdrop-blur-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 border border-rose-200 text-rose-600">
                <Crown size={18} />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold uppercase tracking-wider text-rose-700">
                    Mandatory Rank #1 Evaluation Pending
                  </span>
                  <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-full bg-rose-600 text-white">
                    {metrics.activeRank1} Active
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                  Sensitive grievances flagged by the AI Triage Agent are held at the Apex District Collector desk for evaluation or 1-click transfer to lower-ranked authorities.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setActiveTab("queue");
                setTierFilter("TYPE_1_SENSITIVE");
              }}
              className="shrink-0 inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
            >
              <ShieldAlert size={14} />
              Review Type 1 Queue
            </button>
          </div>
        </ElectricBorder>
      )}

      <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-white/85 backdrop-blur-xl border border-slate-200/80 p-1.5 shadow-2xs w-fit">
        {(
          [
            { key: "queue", label: "Live Intake Feed", icon: Layers },
            { key: "hierarchy", label: "Authority Hierarchy & DB Control", icon: Crown },
            { key: "map", label: "Spatial Hotspot Map", icon: MapIcon },
            { key: "analytics", label: "Demand Forecasting", icon: BarChart3 },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                active
                  ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
              }`}
            >
              <Icon size={14} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === "queue" && (
        <div className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-2xl bg-white/85 backdrop-blur-xl border border-slate-200/80 p-4">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { key: "ALL", label: `All (${grievances.length})` },
                  { key: "TYPE_1_SENSITIVE", label: `Type 1 · Sensitive (${metrics.type1Count})` },
                  { key: "TYPE_2_AUTOMATED", label: `Type 2 · AI Handled (${metrics.type2Count})` },
                  { key: "TYPE_3_INVALID", label: `Type 3 · Filtered (${metrics.type3Count})` },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  onClick={() => setTierFilter(chip.key)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
                    tierFilter === chip.key
                      ? "bg-slate-900 text-white border-slate-900"
                      : "bg-slate-50 text-slate-600 border-slate-200 hover:border-indigo-300"
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            <div className="relative w-full lg:w-72">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search ID, ward, PIN, category..."
                className="w-full h-9 pl-8 pr-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-3">
            {filteredGrievances.map((g) => (
              <div
                key={g.id}
                className="rounded-2xl bg-white/85 backdrop-blur-xl border border-slate-200/85 p-4 sm:p-5 shadow-2xs hover:border-indigo-200 transition-all"
              >
                <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-extrabold text-slate-900">
                        {g.id}
                      </span>
                      <span
                        className={`font-mono text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${tierBadge(
                          g.tier
                        )}`}
                      >
                        {g.tierLabel}
                      </span>
                      <span className="text-xs font-semibold text-indigo-700">
                        {g.category}
                      </span>
                      {g.assignedRank > 0 && (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                          {g.assignedRank === 1 && <Crown size={11} className="text-amber-600" />}
                          Rank #{g.assignedRank} · {g.assignedAuthorityName}
                        </span>
                      )}
                    </div>

                    <h3 className="text-sm sm:text-base font-bold text-slate-900">
                      {g.title}
                    </h3>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <MapPin size={12} className="text-indigo-600" />
                        {g.ward} · PIN {g.pinCode}
                      </span>
                      <span className="font-mono text-[11px] text-slate-600">
                        {g.latitude.toFixed(4)}° N, {g.longitude.toFixed(4)}° E
                      </span>
                      <span className="inline-flex items-center gap-1">
                        {g.source === "Voice Dictation" ? <Mic size={12} /> : <Monitor size={12} />}
                        {g.source}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {g.tier === "TYPE_1_SENSITIVE" && (
                      <div className="flex items-center gap-1.5">
                        <ArrowRightLeft size={13} className="text-indigo-600 shrink-0" />
                        <select
                          aria-label={`Transfer ${g.id} to lower authority`}
                          value=""
                          onChange={(e) => handleTransferTicket(g.id, e.target.value)}
                          className="h-9 px-2.5 rounded-xl border border-indigo-200 bg-indigo-50/70 text-xs font-semibold text-indigo-800 focus:border-indigo-500 focus:outline-none cursor-pointer"
                        >
                          <option value="" disabled>
                            Transfer to Lower Authority...
                          </option>
                          {subordinateAuthorities
                            .filter((a) => a.active)
                            .map((sub) => (
                              <option key={sub.id} value={sub.id}>
                                Rank #{sub.rank} · {sub.name}
                              </option>
                            ))}
                        </select>
                      </div>
                    )}

                    <select
                      aria-label={`Update status for ${g.id}`}
                      value={g.status}
                      onChange={(e) =>
                        handleStatusChange(g.id, e.target.value as GrievanceStatus)
                      }
                      className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:border-indigo-500 focus:outline-none cursor-pointer"
                    >
                      {ALL_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() => setInspected(g)}
                      className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Navigation size={13} />
                      <span>Location & Origin</span>
                    </button>
                  </div>
                </div>
              </div>
            ))}

            {filteredGrievances.length === 0 && (
              <div className="rounded-2xl border border-slate-200 bg-white/85 p-10 text-center text-sm text-slate-500">
                No grievances match your current search or tier filter.
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === "hierarchy" && (
        <div className="space-y-6">
          <SpotlightCard
            theme="light"
            spotlightColor="#4F46E5"
            intensity={0.08}
            className="!rounded-2xl !p-5 sm:!p-6 border border-slate-200/85 !bg-white/85 backdrop-blur-xl"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Authority Hierarchy & Ranking Database
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                  Rank #1 holds supreme override rights and receives all Type 1 Sensitive Grievances first. Manage subordinate directorates below—changes sync immediately with Citizen Triage and Transfer dropdowns.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setNewAuth((prev) => ({ ...prev, rank: authorities.length + 1 }));
                  setShowAddAuthority((v) => !v);
                }}
                className="shrink-0 inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white text-xs font-semibold shadow-sm cursor-pointer"
              >
                <Plus size={15} />
                <span>{showAddAuthority ? "Close Form" : "Add Subordinate Authority"}</span>
              </button>
            </div>

            {showAddAuthority && (
              <form
                onSubmit={handleAddAuthority}
                className="mt-5 pt-5 border-t border-slate-200/80 grid grid-cols-1 md:grid-cols-3 gap-3.5"
              >
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Authority Name *
                  </label>
                  <input
                    required
                    type="text"
                    placeholder="e.g. Urban Traffic & Transport Directorate"
                    value={newAuth.name}
                    onChange={(e) => setNewAuth({ ...newAuth, name: e.target.value })}
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Department Scope *
                  </label>
                  <input
                    required
                    type="text"
                    placeholder="e.g. Signals, Signage & Corridor Safety"
                    value={newAuth.department}
                    onChange={(e) => setNewAuth({ ...newAuth, department: e.target.value })}
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Jurisdiction
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. All Arterial Roads"
                    value={newAuth.jurisdiction}
                    onChange={(e) => setNewAuth({ ...newAuth, jurisdiction: e.target.value })}
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Head Officer Title
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Deputy Commissioner (Traffic)"
                    value={newAuth.headTitle}
                    onChange={(e) => setNewAuth({ ...newAuth, headTitle: e.target.value })}
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Official Email
                  </label>
                  <input
                    type="email"
                    placeholder="traffic@district.gov.in"
                    value={newAuth.contactEmail}
                    onChange={(e) => setNewAuth({ ...newAuth, contactEmail: e.target.value })}
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                      Target Rank (≥ 2)
                    </label>
                    <input
                      type="number"
                      min={2}
                      max={authorities.length + 1}
                      value={newAuth.rank}
                      onChange={(e) => setNewAuth({ ...newAuth, rank: Number(e.target.value) })}
                      className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white font-mono text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                      SLA Hours
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={newAuth.slaHours}
                      onChange={(e) => setNewAuth({ ...newAuth, slaHours: Number(e.target.value) })}
                      className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white font-mono text-xs text-slate-900"
                    />
                  </div>
                </div>
                <div className="md:col-span-3 flex justify-end pt-1">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 h-9 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Save size={13} />
                    Save to Authorities DB
                  </button>
                </div>
              </form>
            )}
          </SpotlightCard>

          <div className="space-y-3">
            {authorities.map((auth, idx) => {
              const assignedCount = grievances.filter(
                (g) => g.assignedAuthorityId === auth.id && g.tier !== "TYPE_3_INVALID"
              ).length;
              const isEditing = editingAuthId === auth.id && editDraft;

              return (
                <div
                  key={auth.id}
                  className={`rounded-2xl border p-4 sm:p-5 backdrop-blur-xl transition-all ${
                    auth.isApex
                      ? "bg-gradient-to-r from-indigo-50/90 via-white to-violet-50/80 border-indigo-300 shadow-sm"
                      : auth.active
                      ? "bg-white/85 border-slate-200/85"
                      : "bg-slate-100/80 border-slate-200 opacity-75"
                  }`}
                >
                  {isEditing ? (
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                      <div>
                        <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
                          Authority Name
                        </label>
                        <input
                          type="text"
                          value={editDraft.name}
                          onChange={(e) => setEditDraft({ ...editDraft, name: e.target.value })}
                          className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
                          Department
                        </label>
                        <input
                          type="text"
                          value={editDraft.department}
                          onChange={(e) => setEditDraft({ ...editDraft, department: e.target.value })}
                          className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
                          Jurisdiction & Head
                        </label>
                        <input
                          type="text"
                          value={editDraft.jurisdiction}
                          onChange={(e) => setEditDraft({ ...editDraft, jurisdiction: e.target.value })}
                          className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs"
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
                          className="w-20 h-9 px-2.5 rounded-lg border border-slate-300 bg-white font-mono text-xs"
                        />
                        <button
                          type="button"
                          onClick={handleSaveEdit}
                          className="inline-flex items-center gap-1 h-9 px-3.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
                        >
                          <Save size={13} />
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAuthId(null);
                            setEditDraft(null);
                          }}
                          className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-semibold cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="flex items-start gap-3.5">
                        <div
                          className={`flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl font-mono font-extrabold ${
                            auth.isApex
                              ? "bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-sm"
                              : "bg-slate-100 text-slate-800 border border-slate-200"
                          }`}
                        >
                          <span className="text-[9px] uppercase opacity-75">Rank</span>
                          <span className="text-sm leading-none">#{auth.rank}</span>
                        </div>

                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm sm:text-base font-bold text-slate-900">
                              {auth.name}
                            </h3>
                            {auth.isApex ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-indigo-600 text-white font-mono text-[10px] font-bold">
                                <Crown size={10} />
                                SUPREME APEX OVERRIDE
                              </span>
                            ) : (
                              <span
                                className={`font-mono text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                  auth.active
                                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                    : "bg-slate-200 text-slate-600 border-slate-300"
                                }`}
                              >
                                {auth.active ? "ACTIVE" : "PAUSED"}
                              </span>
                            )}
                            <span className="font-mono text-[11px] text-slate-500">
                              {assignedCount} active tickets · {auth.slaHours}h SLA
                            </span>
                          </div>

                          <p className="text-xs text-slate-600">
                            <strong className="text-slate-800">{auth.department}</strong> — {auth.jurisdiction}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500">
                            {auth.headTitle} • {auth.contactEmail}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {!auth.isApex && (
                          <>
                            <button
                              type="button"
                              disabled={idx <= 1}
                              onClick={() => handleMoveRank(auth.id, "up")}
                              title="Promote Rank"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-35 cursor-pointer"
                            >
                              <ArrowUp size={14} />
                            </button>
                            <button
                              type="button"
                              disabled={idx >= authorities.length - 1}
                              onClick={() => handleMoveRank(auth.id, "down")}
                              title="Lower Rank"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-35 cursor-pointer"
                            >
                              <ArrowDown size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleActive(auth.id)}
                              className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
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
                          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:border-indigo-300 text-xs font-semibold text-slate-700 cursor-pointer"
                        >
                          <Edit3 size={12} />
                          Edit
                        </button>
                        {!auth.isApex && (
                          <button
                            type="button"
                            onClick={() => handleDeleteAuthority(auth.id)}
                            title="Remove Subordinate Authority"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {activeTab === "map" && (
        <div className="rounded-2xl bg-white/85 backdrop-blur-xl border border-slate-200/85 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Municipal Spatial Hotspot Map
              </h2>
              <p className="text-xs text-slate-500">
                Live GPS pins & ward density clusters synced directly with Citizen Portal submissions
              </p>
            </div>
            <span className="font-mono text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-3 py-1 rounded-full">
              {mapGrievances.length} Geo-Tagged Grievances
            </span>
          </div>

          <AdminGrievanceMap
            grievances={mapGrievances}
            hotspots={mapHotspots}
            heightClass="h-[520px]"
          />
        </div>
      )}

      {activeTab === "analytics" && (
        <div className="space-y-6">
          <div className="rounded-2xl bg-white/85 backdrop-blur-xl border border-slate-200/85 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  7-Day Civic Demand Forecasting
                </h2>
                <p className="text-xs text-slate-500">
                  Projected grievance inflow & category distribution across District Authorities
                </p>
              </div>
              <select
                value={forecastDept}
                onChange={(e) => setForecastDept(e.target.value)}
                className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800"
              >
                <option value="All Municipal Categories">All Municipal Categories</option>
                <option value="Health & Hospital Safety">Health & Hospital Safety</option>
                <option value="Water & Sanitation">Water & Sanitation</option>
                <option value="PWD Roads & Streetlights">PWD Roads & Streetlights</option>
              </select>
            </div>

            <ChartContainer config={forecastConfig} className="h-[260px] w-full">
              <AreaChart data={forecastSeries} margin={{ left: 8, right: 8, top: 10 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="date" tickLine={false} axisLine={false} fontSize={12} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Area
                  dataKey="upper"
                  type="monotone"
                  fill="#0891B2"
                  fillOpacity={0.12}
                  stroke="#0891B2"
                  strokeDasharray="4 4"
                />
                <Area
                  dataKey="predicted"
                  type="monotone"
                  fill="#4F46E5"
                  fillOpacity={0.22}
                  stroke="#4F46E5"
                  strokeWidth={2.5}
                />
              </AreaChart>
            </ChartContainer>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl bg-white/85 backdrop-blur-xl border border-slate-200/85 p-5 space-y-3">
              <h3 className="text-base font-bold text-slate-900">Top Active Categories</h3>
              <ChartContainer config={categoryConfig} className="h-[240px] w-full">
                <BarChart data={categoryBreakdown} margin={{ left: 4, right: 4, top: 18 }}>
                  <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis
                    dataKey="category"
                    tickLine={false}
                    axisLine={false}
                    fontSize={11}
                    tickFormatter={(v: string) => (v.length > 14 ? `${v.slice(0, 14)}…` : v)}
                  />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Bar dataKey="count" fill="#4F46E5" radius={[8, 8, 0, 0]}>
                    <LabelList position="top" fontSize={11} fill="#334155" />
                  </Bar>
                </BarChart>
              </ChartContainer>
            </div>

            <div className="rounded-2xl bg-white/85 backdrop-blur-xl border border-slate-200/85 p-5 space-y-3">
              <h3 className="text-base font-bold text-slate-900">Triage Outcome Split</h3>
              <ChartContainer config={statusPieConfig} className="h-[240px] w-full">
                <PieChart>
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Pie
                    data={pieData}
                    dataKey="value"
                    nameKey="status"
                    innerRadius={52}
                    outerRadius={88}
                    paddingAngle={3}
                  />
                </PieChart>
              </ChartContainer>
            </div>
          </div>
        </div>
      )}

      {inspected && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="inspector-title"
          className="fixed inset-0 z-50 bg-slate-950/35 backdrop-blur-xs flex items-center justify-end p-0 sm:p-4"
        >
          <div className="w-full max-w-2xl h-full sm:h-auto sm:max-h-[92vh] rounded-none sm:rounded-2xl bg-white border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4 bg-slate-50/80">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-extrabold text-slate-900">
                    {inspected.id}
                  </span>
                  <span
                    className={`font-mono text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${tierBadge(
                      inspected.tier
                    )}`}
                  >
                    {inspected.tierLabel}
                  </span>
                </div>
                <h2 id="inspector-title" className="text-base font-bold text-slate-900 mt-0.5">
                  Location, Origin & Authority Transfer Inspector
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setInspected(null)}
                aria-label="Close inspector"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-sm">
              <div className="space-y-1.5">
                <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Citizen Submission ({inspected.source} · {inspected.language.toUpperCase()})
                </span>
                <p className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 text-sm text-slate-800 leading-relaxed">
                  {inspected.description}
                </p>
              </div>

              <div className="rounded-2xl border border-indigo-200/80 bg-indigo-50/40 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-800">
                    <MapPin size={14} />
                    Exact Origin & GPS Coordinates
                  </span>
                  <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-md bg-white border border-indigo-200 text-indigo-700">
                    {inspected.latitude.toFixed(4)}° N, {inspected.longitude.toFixed(4)}° E
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  <div className="rounded-xl bg-white border border-indigo-100 p-2.5">
                    <span className="text-[10px] font-mono uppercase text-slate-400 block">
                      Municipal Ward
                    </span>
                    <span className="font-bold text-slate-900">{inspected.ward}</span>
                  </div>
                  <div className="rounded-xl bg-white border border-indigo-100 p-2.5">
                    <span className="text-[10px] font-mono uppercase text-slate-400 block">
                      Landmark
                    </span>
                    <span className="font-semibold text-slate-800">{inspected.landmark}</span>
                  </div>
                  <div className="rounded-xl bg-white border border-indigo-100 p-2.5">
                    <span className="text-[10px] font-mono uppercase text-slate-400 block">
                      PIN Code
                    </span>
                    <span className="font-mono font-bold text-slate-900">{inspected.pinCode}</span>
                  </div>
                </div>

                <div className="overflow-hidden rounded-xl border border-indigo-200/80">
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
                    heightClass="h-[200px]"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-slate-800">
                    <Bot size={14} className="text-indigo-600" />
                    AI Triage Reasoning
                  </span>
                  <span className="font-mono font-bold text-emerald-700">
                    {inspected.confidence}% Confidence
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {inspected.aiReasoning}
                </p>
                <div className="pt-2 border-t border-slate-100 text-xs text-slate-700 whitespace-pre-line">
                  <strong className="text-slate-900 block mb-1">Generated Action Plan:</strong>
                  {inspected.actionPlan}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-slate-900">
                    <Building2 size={14} className="text-indigo-600" />
                    Current Authority:{" "}
                    {inspected.assignedRank > 0
                      ? `Rank #${inspected.assignedRank} · ${inspected.assignedAuthorityName}`
                      : inspected.assignedAuthorityName}
                  </span>
                  <span className="font-mono font-semibold text-indigo-700">
                    {inspected.slaEta}
                  </span>
                </div>

                {inspected.tier === "TYPE_1_SENSITIVE" && (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <label className="text-xs font-semibold text-slate-700 shrink-0">
                      Rank #1 Transfer Override:
                    </label>
                    <select
                      value=""
                      onChange={(e) => handleTransferTicket(inspected.id, e.target.value)}
                      className="flex-1 h-9 px-3 rounded-xl border border-indigo-200 bg-white text-xs font-semibold text-indigo-800"
                    >
                      <option value="" disabled>
                        Select Subordinate Authority (Rank #2+)...
                      </option>
                      {subordinateAuthorities
                        .filter((a) => a.active)
                        .map((sub) => (
                          <option key={sub.id} value={sub.id}>
                            Rank #{sub.rank} · {sub.name}
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                {inspected.transferHistory.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-slate-200/80">
                    <span className="font-mono text-[10px] font-bold uppercase text-slate-500">
                      Transfer Audit History
                    </span>
                    {inspected.transferHistory.map((tr, i) => (
                      <div
                        key={i}
                        className="rounded-lg bg-white border border-emerald-200/80 p-2.5 text-xs text-slate-700"
                      >
                        <div className="flex items-center gap-1.5 font-semibold text-emerald-800">
                          <CheckCircle2 size={12} />
                          <span>
                            {tr.from} → {tr.to}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">{tr.note}</p>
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
