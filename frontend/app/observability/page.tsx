"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  Database,
  ExternalLink,
  Filter,
  GitBranch,
  HelpCircle,
  Layers,
  MapPin,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  UserCheck,
  Wrench,
} from "lucide-react";

import CountUp from "@/components/CountUp";
import SpotlightCard from "@/components/SpotlightCard";
import { Link000 } from "@/components/ui/skiper-ui/skiper40";
import { extractApiError } from "@/lib/api";
import {
  fetchPublicObservabilityStats,
  fetchPublicObservabilityTraces,
} from "@/lib/grievance-api";
import type {
  ObservabilityNodeSpan,
  ObservabilityPolicyTier,
  ObservabilityStatsResponse,
  ObservabilityStatusBadge,
  PublicTraceItem,
} from "@/lib/grievance-store";

const TIER_FILTERS: { value: string; label: string }[] = [
  { value: "ALL", label: "All Policy Tiers" },
  { value: "TIER_1_SENSITIVE", label: "Tier 1 · Sensitive Hold" },
  { value: "TIER_2_ROUTINE", label: "Tier 2 · Routine Auto-Assigned" },
  { value: "TIER_3_CLARIFICATION", label: "Tier 3 · Clarification" },
];

const DECISION_FILTERS: { value: string; label: string }[] = [
  { value: "ALL", label: "All Decisions" },
  { value: "WO-XXXX", label: "Work Order (WO-XXXX)" },
  { value: "HUMAN_REVIEW", label: "HUMAN_REVIEW" },
  { value: "DUPLICATE_LINKED", label: "DUPLICATE_LINKED" },
  { value: "CLARIFICATION_NEEDED", label: "CLARIFICATION_NEEDED" },
];

function formatRelativeTime(iso?: string): string {
  if (!iso) return "—";
  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/.test(iso) ? iso : `${iso}Z`;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return iso;
  const diffSec = Math.max(0, Math.round((Date.now() - parsed.getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

function formatUtcTimestamp(iso?: string): string {
  if (!iso) return "—";
  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/.test(iso) ? iso : `${iso}Z`;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleString();
}

function formatLatencyLabel(ms: number): string {
  if (!Number.isFinite(ms)) return "0 ms";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${ms.toFixed(1)} ms`;
}

function tierBadgeStyle(tier: ObservabilityPolicyTier): {
  label: string;
  classes: string;
} {
  if (tier === "TIER_1_SENSITIVE") {
    return {
      label: "TIER_1_SENSITIVE",
      classes: "border-rose-500/35 bg-rose-500/10 text-rose-300",
    };
  }
  if (tier === "TIER_2_ROUTINE") {
    return {
      label: "TIER_2_ROUTINE",
      classes: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
    };
  }
  return {
    label: "TIER_3_CLARIFICATION",
    classes: "border-amber-500/35 bg-amber-500/10 text-amber-300",
  };
}

function statusBadgeStyle(badge: ObservabilityStatusBadge): {
  label: string;
  classes: string;
} {
  if (badge === "SUCCESS") {
    return {
      label: "SUCCESS",
      classes: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    };
  }
  if (badge === "HUMAN_REVIEW") {
    return {
      label: "HUMAN_REVIEW",
      classes: "border-rose-500/40 bg-rose-500/15 text-rose-300",
    };
  }
  return {
    label: "CLARIFICATION",
    classes: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  };
}

function nodeIconAndAccent(nodeName: string): {
  title: string;
  accent: string;
  barClass: string;
  Icon: typeof Cpu;
} {
  const lower = nodeName.toLowerCase();
  if (lower.includes("extract_intent")) {
    return {
      title: "extract_intent",
      accent: "text-sky-400 border-sky-500/30 bg-sky-500/10",
      barClass: "bg-sky-500",
      Icon: Sparkles,
    };
  }
  if (lower.includes("chroma_rag")) {
    return {
      title: "chroma_rag_lookup",
      accent: "text-violet-400 border-violet-500/30 bg-violet-500/10",
      barClass: "bg-violet-500",
      Icon: Database,
    };
  }
  if (lower.includes("geo_temporal")) {
    return {
      title: "geo_temporal_clustering",
      accent: "text-cyan-400 border-cyan-500/30 bg-cyan-500/10",
      barClass: "bg-cyan-500",
      Icon: MapPin,
    };
  }
  if (lower.includes("policy_gate")) {
    return {
      title: "3_tier_policy_gate",
      accent: "text-amber-400 border-amber-500/30 bg-amber-500/10",
      barClass: "bg-amber-500",
      Icon: ShieldAlert,
    };
  }
  return {
    title: nodeName === "tool_dispatch" ? "tool_use · dispatch" : nodeName,
    accent: "text-emerald-400 border-emerald-500/30 bg-emerald-500/10",
    barClass: "bg-emerald-500",
    Icon: Wrench,
  };
}

function spanStatusBadge(status: string): string {
  const upper = status.toUpperCase();
  if (upper === "FAILED") {
    return "border-rose-500/40 bg-rose-500/15 text-rose-300";
  }
  if (upper === "HUMAN_REVIEW") {
    return "border-rose-500/35 bg-rose-500/10 text-rose-300";
  }
  if (upper === "CLARIFICATION") {
    return "border-amber-500/35 bg-amber-500/10 text-amber-300";
  }
  return "border-emerald-500/35 bg-emerald-500/10 text-emerald-300";
}

export default function PublicObservabilityPage() {
  const [traces, setTraces] = useState<PublicTraceItem[]>([]);
  const [stats, setStats] = useState<ObservabilityStatsResponse | null>(null);
  const [tierFilter, setTierFilter] = useState<string>("ALL");
  const [decisionFilter, setDecisionFilter] = useState<string>("ALL");
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [lastUpdated, setLastUpdated] = useState<string>("");
  const [copiedId, setCopiedId] = useState<boolean>(false);

  const applyBundle = useCallback(
    (tracesRes: { traces: PublicTraceItem[] }, statsRes: ObservabilityStatsResponse) => {
      setTraces(tracesRes.traces);
      setStats(statsRes);
      setLastUpdated(new Date().toLocaleTimeString());
      setSelectedTraceId((prev) => {
        if (prev && tracesRes.traces.some((item) => item.traceId === prev)) {
          return prev;
        }
        return tracesRes.traces[0]?.traceId ?? null;
      });
    },
    []
  );

  const loadData = useCallback(
    async (silent = false) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError("");
      try {
        const [tracesRes, statsRes] = await Promise.all([
          fetchPublicObservabilityTraces({
            policyTier: tierFilter,
            decision: decisionFilter,
            limit: 80,
          }),
          fetchPublicObservabilityStats(),
        ]);
        applyBundle(tracesRes, statsRes);
      } catch (err) {
        setError(extractApiError(err, "Unable to reach public observability trace service."));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [tierFilter, decisionFilter, applyBundle]
  );

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchPublicObservabilityTraces({
        policyTier: tierFilter,
        decision: decisionFilter,
        limit: 80,
      }),
      fetchPublicObservabilityStats(),
    ])
      .then(([tracesRes, statsRes]) => {
        if (cancelled) return;
        setError("");
        applyBundle(tracesRes, statsRes);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(extractApiError(err, "Unable to reach public observability trace service."));
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
        setRefreshing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tierFilter, decisionFilter, applyBundle]);

  const selectedTrace = useMemo(() => {
    if (!traces.length) return null;
    return traces.find((t) => t.traceId === selectedTraceId) ?? traces[0];
  }, [traces, selectedTraceId]);

  const waterfallData = useMemo(() => {
    if (!selectedTrace) return [];
    const spans = selectedTrace.nodeSpans;
    const total = Math.max(
      1,
      spans.reduce((acc, span) => acc + Math.max(0.1, span.durationMs), 0)
    );
    let cumulative = 0;
    return spans.map((span: ObservabilityNodeSpan) => {
      const dur = Math.max(0.1, span.durationMs);
      const offsetPct = (cumulative / total) * 100;
      const widthPct = Math.max(4, (dur / total) * 100);
      cumulative += dur;
      return {
        ...span,
        offsetPct: Math.min(96, offsetPct),
        widthPct: Math.min(100 - Math.min(96, offsetPct), widthPct),
      };
    });
  }, [selectedTrace]);

  const handleCopyTraceId = async (traceId: string) => {
    try {
      await navigator.clipboard.writeText(traceId);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  const tier1Count = stats?.byPolicyTier?.TIER_1_SENSITIVE ?? 0;
  const tier2Count = stats?.byPolicyTier?.TIER_2_ROUTINE ?? 0;
  const tier3Count = stats?.byPolicyTier?.TIER_3_CLARIFICATION ?? 0;

  return (
    <div
      className="min-h-screen bg-[#09090B] text-zinc-100 antialiased selection:bg-emerald-500/20 selection:text-emerald-200"
      style={{ colorScheme: "dark" }}
    >
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-zinc-800/90 bg-[#09090B]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
              title="Back to LokVani Overview"
              aria-label="Back to LokVani Overview"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>

            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
                <Activity className="h-4 w-4" />
              </span>
              <div>
                <h1 className="text-base font-semibold tracking-tight text-white sm:text-lg">
                  LokVani (IGRS 2.0) — Live Agentic Traces
                </h1>
                <p className="font-mono text-[11px] text-zinc-400">
                  LangGraph 3-Tier Policy Pipeline · Strict PII-Redacted Judge Audit
                </p>
              </div>
            </div>

            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Public View (Read-Only)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/90 px-2.5 py-1.5 font-mono text-[11px] text-zinc-300">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              {stats?.langfuseConfigured
                ? stats.publicTracesEnabled
                  ? "Langfuse Public Trace Links On"
                  : "Langfuse Connected"
                : "PostgreSQL Trace Store"}
            </span>

            {lastUpdated && (
              <span className="hidden md:inline font-mono text-[11px] text-zinc-500">
                Synced {lastUpdated}
              </span>
            )}

            <button
              type="button"
              onClick={() => void loadData(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-500 hover:bg-zinc-800 hover:text-white disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
            </button>

            <Link000
              href="/user/complaint"
              className="hidden sm:inline-flex text-xs font-medium text-zinc-400 hover:text-white px-2 py-1"
            >
              Submit Test Ticket
            </Link000>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] space-y-5 px-4 py-5 sm:px-6">
        {error && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/35 bg-rose-950/30 px-4 py-3 text-sm text-rose-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadData(false)}
              className="rounded-md border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* KPI Strip */}
        <section aria-label="Observability KPIs" className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
          <SpotlightCard
            theme="dark"
            spotlightColor="#38BDF8"
            intensity={0.14}
            borderGlow={0.45}
            className="!rounded-2xl !p-4 border border-zinc-800"
          >
            <div className="flex items-center justify-between text-xs font-medium text-zinc-400">
              <span>Total Traces</span>
              <Terminal className="h-4 w-4 text-sky-400" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold tracking-tight text-white">
                <CountUp to={stats?.totalTraces ?? 0} duration={0.8} trigger="load" />
              </span>
              <span className="font-mono text-[11px] text-zinc-500">
                anonymized runs
              </span>
            </div>
          </SpotlightCard>

          <SpotlightCard
            theme="dark"
            spotlightColor="#A78BFA"
            intensity={0.14}
            borderGlow={0.45}
            className="!rounded-2xl !p-4 border border-zinc-800"
          >
            <div className="flex items-center justify-between text-xs font-medium text-zinc-400">
              <span>Avg Latency</span>
              <Clock className="h-4 w-4 text-violet-400" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold tracking-tight text-white">
                {stats ? formatLatencyLabel(stats.avgLatencyMs) : "0 ms"}
              </span>
              <span className="font-mono text-[11px] text-zinc-500">
                {stats && stats.avgLatencyMs >= 1000
                  ? `${stats.avgLatencyMs.toFixed(0)} ms`
                  : stats
                  ? `${(stats.avgLatencyMs / 1000).toFixed(3)}s`
                  : "end-to-end"}
              </span>
            </div>
          </SpotlightCard>

          <SpotlightCard
            theme="dark"
            spotlightColor="#10B981"
            intensity={0.14}
            borderGlow={0.45}
            className="!rounded-2xl !p-4 border border-zinc-800"
          >
            <div className="flex items-center justify-between text-xs font-medium text-zinc-400">
              <span>Success Rate</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <span className="font-mono text-2xl font-bold tracking-tight text-emerald-300">
                <CountUp
                  to={stats?.successRatePct ?? 0}
                  decimals={1}
                  suffix="%"
                  duration={0.8}
                  trigger="load"
                />
              </span>
              <span className="font-mono text-[11px] text-zinc-500">
                zero node failures
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(0, stats?.successRatePct ?? 0))}%` }}
              />
            </div>
          </SpotlightCard>

          <SpotlightCard
            theme="dark"
            spotlightColor="#F59E0B"
            intensity={0.14}
            borderGlow={0.45}
            className="!rounded-2xl !p-4 border border-zinc-800"
          >
            <div className="flex items-center justify-between text-xs font-medium text-zinc-400">
              <span>Tier Breakdown</span>
              <Layers className="h-4 w-4 text-amber-400" />
            </div>
            <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-center font-mono">
              <button
                type="button"
                onClick={() =>
                  setTierFilter((prev) =>
                    prev === "TIER_1_SENSITIVE" ? "ALL" : "TIER_1_SENSITIVE"
                  )
                }
                className={`rounded-lg border px-1.5 py-1.5 transition-colors cursor-pointer ${
                  tierFilter === "TIER_1_SENSITIVE"
                    ? "border-rose-400 bg-rose-500/20"
                    : "border-rose-500/25 bg-rose-500/10 hover:border-rose-500/50"
                }`}
              >
                <div className="text-sm font-bold text-rose-300">{tier1Count}</div>
                <div className="text-[10px] text-rose-200/80">Tier 1 Hold</div>
              </button>
              <button
                type="button"
                onClick={() =>
                  setTierFilter((prev) =>
                    prev === "TIER_2_ROUTINE" ? "ALL" : "TIER_2_ROUTINE"
                  )
                }
                className={`rounded-lg border px-1.5 py-1.5 transition-colors cursor-pointer ${
                  tierFilter === "TIER_2_ROUTINE"
                    ? "border-emerald-400 bg-emerald-500/20"
                    : "border-emerald-500/25 bg-emerald-500/10 hover:border-emerald-500/50"
                }`}
              >
                <div className="text-sm font-bold text-emerald-300">{tier2Count}</div>
                <div className="text-[10px] text-emerald-200/80">Tier 2 Auto</div>
              </button>
              <button
                type="button"
                onClick={() =>
                  setTierFilter((prev) =>
                    prev === "TIER_3_CLARIFICATION" ? "ALL" : "TIER_3_CLARIFICATION"
                  )
                }
                className={`rounded-lg border px-1.5 py-1.5 transition-colors cursor-pointer ${
                  tierFilter === "TIER_3_CLARIFICATION"
                    ? "border-amber-400 bg-amber-500/20"
                    : "border-amber-500/25 bg-amber-500/10 hover:border-amber-500/50"
                }`}
              >
                <div className="text-sm font-bold text-amber-300">{tier3Count}</div>
                <div className="text-[10px] text-amber-200/80">Tier 3 Clarify</div>
              </button>
            </div>
          </SpotlightCard>
        </section>

        {/* Two-Column Split Explorer */}
        <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Pane: Filterable Trace List */}
          <div className="lg:col-span-5 flex flex-col rounded-2xl border border-zinc-800 bg-[#111114] overflow-hidden">
            <div className="border-b border-zinc-800 bg-zinc-900/60 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  <Filter className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Agentic Trace Stream</span>
                </div>
                <span className="font-mono text-[11px] text-zinc-400">
                  {traces.length} shown
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <select
                  aria-label="Filter by policy tier"
                  value={tierFilter}
                  onChange={(e) => setTierFilter(e.target.value)}
                  className="h-9 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 text-xs text-zinc-200 focus:border-emerald-500 focus:outline-none"
                >
                  {TIER_FILTERS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by decision"
                  value={decisionFilter}
                  onChange={(e) => setDecisionFilter(e.target.value)}
                  className="h-9 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 text-xs text-zinc-200 focus:border-emerald-500 focus:outline-none"
                >
                  {DECISION_FILTERS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="max-h-[640px] divide-y divide-zinc-800/80 overflow-y-auto">
              {loading ? (
                <div className="space-y-3 p-4">
                  {[0, 1, 2, 3].map((idx) => (
                    <div
                      key={idx}
                      className="h-20 animate-pulse rounded-xl border border-zinc-800 bg-zinc-900/50"
                    />
                  ))}
                </div>
              ) : traces.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                  <HelpCircle className="h-8 w-8 text-zinc-600" />
                  <p className="mt-3 text-sm font-medium text-zinc-300">
                    No traces found for the current view
                  </p>
                  <p className="mt-1 max-w-xs text-xs text-zinc-500">
                    {tierFilter !== "ALL" || decisionFilter !== "ALL"
                      ? "Try clearing the policy tier or decision filter to inspect all traces."
                      : "Submit a civic grievance via the citizen portal to generate live LangGraph traces."}
                  </p>
                  {(tierFilter !== "ALL" || decisionFilter !== "ALL") && (
                    <button
                      type="button"
                      onClick={() => {
                        setTierFilter("ALL");
                        setDecisionFilter("ALL");
                      }}
                      className="mt-3 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 cursor-pointer"
                    >
                      Clear Filters
                    </button>
                  )}
                </div>
              ) : (
                traces.map((trace) => {
                  const selected = selectedTrace?.traceId === trace.traceId;
                  const statusMeta = statusBadgeStyle(trace.statusBadge);
                  const tierMeta = tierBadgeStyle(trace.policyTier);
                  return (
                    <button
                      key={`${trace.traceId}-${trace.grievanceId}`}
                      type="button"
                      onClick={() => setSelectedTraceId(trace.traceId)}
                      className={`w-full text-left p-3.5 transition-colors cursor-pointer ${
                        selected
                          ? "bg-zinc-800/75 border-l-2 border-l-emerald-400"
                          : "hover:bg-zinc-900/70"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-xs font-bold text-white">
                            {trace.grievanceId}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${statusMeta.classes}`}
                          >
                            {statusMeta.label}
                          </span>
                        </div>
                        <span
                          title={formatUtcTimestamp(trace.timestamp)}
                          className="font-mono text-[11px] text-zinc-400 shrink-0"
                        >
                          {formatRelativeTime(trace.timestamp)}
                        </span>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                        <span className={`rounded border px-1.5 py-0.5 text-[10px] ${tierMeta.classes}`}>
                          {tierMeta.label}
                        </span>
                        <span className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-200">
                          {trace.decision}
                        </span>
                        <span className="ml-auto text-zinc-400">
                          {formatLatencyLabel(trace.totalLatencyMs)}
                        </span>
                      </div>

                      <p className="mt-1.5 line-clamp-1 text-xs text-zinc-400">
                        {trace.redactedSummary}
                      </p>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Pane: Selected Trace Waterfall */}
          <div className="lg:col-span-7 flex flex-col rounded-2xl border border-zinc-800 bg-[#111114] overflow-hidden">
            {!selectedTrace ? (
              <div className="flex flex-1 flex-col items-center justify-center px-6 py-20 text-center">
                <GitBranch className="h-9 w-9 text-zinc-700" />
                <p className="mt-3 text-sm font-medium text-zinc-300">
                  Select a trace to inspect its LangGraph waterfall
                </p>
                <p className="mt-1 max-w-sm text-xs text-zinc-500">
                  Each node duration, routing tier, and autonomous tool decision appears here once selected.
                </p>
              </div>
            ) : (
              <>
                {/* Waterfall Header */}
                <div className="border-b border-zinc-800 bg-zinc-900/50 p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-base font-bold text-white">
                          {selectedTrace.grievanceId}
                        </span>
                        <span
                          className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                            statusBadgeStyle(selectedTrace.statusBadge).classes
                          }`}
                        >
                          {statusBadgeStyle(selectedTrace.statusBadge).label}
                        </span>
                        <span
                          className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                            tierBadgeStyle(selectedTrace.policyTier).classes
                          }`}
                        >
                          {selectedTrace.policyTier}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-zinc-400">
                        <span>trace_id: {selectedTrace.traceId}</span>
                        <button
                          type="button"
                          onClick={() => void handleCopyTraceId(selectedTrace.traceId)}
                          className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:text-white cursor-pointer"
                          title="Copy trace ID"
                        >
                          {copiedId ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-400" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    {selectedTrace.langfuseUrl ? (
                      <a
                        href={selectedTrace.langfuseUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>View Full Trace on Langfuse</span>
                      </a>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 font-mono text-[11px] text-zinc-400">
                        Langfuse URL not attached (local DB trace)
                      </span>
                    )}
                  </div>

                  {/* Metadata Badges */}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                        Decision
                      </div>
                      <div className="mt-0.5 font-mono text-xs font-semibold text-white truncate">
                        {selectedTrace.decision}
                      </div>
                    </div>
                    <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                        Model
                      </div>
                      <div className="mt-0.5 font-mono text-xs font-semibold text-sky-300 truncate">
                        {selectedTrace.modelName}
                      </div>
                    </div>
                    <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                        Actor
                      </div>
                      <div className="mt-0.5 flex items-center gap-1 font-mono text-xs font-semibold text-zinc-200">
                        {selectedTrace.actor === "HUMAN_OFFICER" ? (
                          <UserCheck className="h-3.5 w-3.5 text-amber-400" />
                        ) : (
                          <Bot className="h-3.5 w-3.5 text-emerald-400" />
                        )}
                        <span>{selectedTrace.actor}</span>
                      </div>
                    </div>
                    <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                        Total Latency
                      </div>
                      <div className="mt-0.5 font-mono text-xs font-semibold text-emerald-300">
                        {formatLatencyLabel(selectedTrace.totalLatencyMs)}
                      </div>
                    </div>
                  </div>

                  {/* PII-Redacted Trace Summary */}
                  <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 px-3.5 py-2.5 text-xs text-zinc-300">
                    <span className="mr-2 font-mono text-[10px] uppercase tracking-wider text-emerald-400">
                      [PII-Redacted Summary]
                    </span>
                    {selectedTrace.redactedSummary}
                    {(selectedTrace.category || selectedTrace.ward) && (
                      <span className="ml-2 font-mono text-[11px] text-zinc-500">
                        · {[selectedTrace.category, selectedTrace.ward].filter(Boolean).join(" · ")}
                      </span>
                    )}
                  </div>
                </div>

                {/* Waterfall Span List */}
                <div className="flex-1 p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    <span className="flex items-center gap-1.5">
                      <GitBranch className="h-3.5 w-3.5 text-emerald-400" />
                      <span>LangGraph Execution Waterfall ({waterfallData.length} nodes)</span>
                    </span>
                    <span className="font-mono text-[11px] text-zinc-500">
                      0 ms → {formatLatencyLabel(selectedTrace.totalLatencyMs)}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {waterfallData.map((span, index) => {
                      const meta = nodeIconAndAccent(span.node);
                      const Icon = meta.Icon;
                      return (
                        <div
                          key={`${span.node}-${index}`}
                          className="rounded-xl border border-zinc-800/90 bg-zinc-950/70 p-3.5 transition-colors hover:border-zinc-700"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                              <span className="font-mono text-[11px] text-zinc-500">
                                0{index + 1}
                              </span>
                              <span
                                className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border ${meta.accent}`}
                              >
                                <Icon className="h-3.5 w-3.5" />
                              </span>
                              <span className="font-mono text-xs font-semibold text-white">
                                {meta.title}
                              </span>
                              <span
                                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${spanStatusBadge(
                                  span.status
                                )}`}
                              >
                                {span.status}
                              </span>
                            </div>

                            <span className="font-mono text-xs font-semibold text-zinc-200">
                              {span.durationMs.toFixed(2)} ms
                            </span>
                          </div>

                          {/* Proportional Waterfall Bar */}
                          <div className="mt-2.5 h-2 w-full rounded-full bg-zinc-900 relative overflow-hidden">
                            <div
                              className={`absolute top-0 bottom-0 rounded-full ${meta.barClass} opacity-85`}
                              style={{
                                left: `${span.offsetPct}%`,
                                width: `${span.widthPct}%`,
                              }}
                            />
                          </div>

                          <p className="mt-2 text-xs text-zinc-400 leading-relaxed">
                            {span.summary}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
