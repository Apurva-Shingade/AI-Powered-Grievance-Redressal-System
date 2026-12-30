"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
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
  FileSpreadsheet,
  Filter,
  GitBranch,
  HelpCircle,
  Layers,
  MapPin,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  UserCheck,
  Wrench,
} from "lucide-react";

import CountUp from "@/components/CountUp";
import GovHeader from "@/components/GovHeader";
import GovFooter from "@/components/GovFooter";
import SpotlightCard from "@/components/SpotlightCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Link000 } from "@/components/ui/skiper-ui/skiper40";
import { useDebounce } from "@/hooks/use-debounce";
import { extractApiError } from "@/lib/api";
import { fetchPublicObservabilityTraces } from "@/lib/grievance-api";

const JudgeCsvRunner = dynamic(() => import("@/components/JudgeCsvRunner"), {
  ssr: false,
  loading: () => (
    <div className="rounded-lg border border-border bg-card p-6 text-center font-mono text-xs text-muted-foreground">
      Loading Judge CSV Runner…
    </div>
  ),
});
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
      classes: "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]",
    };
  }
  if (tier === "TIER_2_ROUTINE") {
    return {
      label: "TIER_2_ROUTINE",
      classes: "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]",
    };
  }
  return {
    label: "TIER_3_CLARIFICATION",
    classes: "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]",
  };
}

function statusBadgeStyle(badge: ObservabilityStatusBadge): {
  label: string;
  classes: string;
} {
  if (badge === "SUCCESS") {
    return {
      label: "SUCCESS",
      classes: "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]",
    };
  }
  if (badge === "HUMAN_REVIEW") {
    return {
      label: "HUMAN_REVIEW",
      classes: "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]",
    };
  }
  return {
    label: "CLARIFICATION",
    classes: "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]",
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
      accent: "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]",
      barClass: "bg-[#1D4ED8]",
      Icon: Sparkles,
    };
  }
  if (lower.includes("chroma_rag")) {
    return {
      title: "chroma_rag_lookup",
      accent: "border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9]",
      barClass: "bg-[#6D28D9]",
      Icon: Database,
    };
  }
  if (lower.includes("geo_temporal")) {
    return {
      title: "geo_temporal_clustering",
      accent: "border-[#A5F3FC] bg-[#ECFEFF] text-[#0E7490]",
      barClass: "bg-[#0891B2]",
      Icon: MapPin,
    };
  }
  if (lower.includes("policy_gate")) {
    return {
      title: "3_tier_policy_gate",
      accent: "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]",
      barClass: "bg-[#D97706]",
      Icon: ShieldAlert,
    };
  }
  return {
    title: nodeName === "tool_dispatch" ? "tool_use · dispatch" : nodeName,
    accent: "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]",
    barClass: "bg-[#059669]",
    Icon: Wrench,
  };
}

function spanStatusBadge(status: string): string {
  const upper = status.toUpperCase();
  if (upper === "FAILED" || upper === "HUMAN_REVIEW") {
    return "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]";
  }
  if (upper === "CLARIFICATION") {
    return "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]";
  }
  return "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]";
}

export default function PublicObservabilityPage() {
  const [traces, setTraces] = useState<PublicTraceItem[]>([]);
  const [totalMatchingTraces, setTotalMatchingTraces] = useState<number>(0);
  const [stats, setStats] = useState<ObservabilityStatsResponse | null>(null);
  const [tierFilter, setTierFilter] = useState<string>("ALL");
  const [decisionFilter, setDecisionFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const debouncedSearch = useDebounce(searchQuery, 300);
  const [tracePage, setTracePage] = useState<number>(0);
  const tracePageSize = 25;
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [lastUpdated, setLastUpdated] = useState<string>("");
  const [copiedId, setCopiedId] = useState<boolean>(false);
  const [showCsvRunner, setShowCsvRunner] = useState<boolean>(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const targetSelectionRef = useRef<{ grievanceId: string | null; traceId: string | null }>({
    grievanceId: null,
    traceId: null,
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    targetSelectionRef.current = {
      grievanceId: params.get("grievance_id")?.trim() || null,
      traceId: params.get("trace_id")?.trim() || null,
    };
  }, []);

  const hasLoadedStatsRef = useRef(false);

  const applyBundle = useCallback(
    (tracesRes: { traces: PublicTraceItem[]; total: number; stats?: ObservabilityStatsResponse }) => {
      setTraces(tracesRes.traces);
      setTotalMatchingTraces(tracesRes.total);
      if (tracesRes.stats) {
        setStats(tracesRes.stats);
        hasLoadedStatsRef.current = true;
      }
      setLastUpdated(new Date().toLocaleTimeString());

      const reqTrace = targetSelectionRef.current.traceId;
      const reqGrievance = targetSelectionRef.current.grievanceId;
      let explicitMatch: string | null = null;
      if (reqTrace && tracesRes.traces.some((item) => item.traceId === reqTrace)) {
        explicitMatch = reqTrace;
      } else if (reqGrievance) {
        const upper = reqGrievance.toUpperCase();
        const byGrievance = tracesRes.traces.find(
          (item) => item.grievanceId.toUpperCase() === upper
        );
        if (byGrievance) explicitMatch = byGrievance.traceId;
      }
      if (explicitMatch) {
        targetSelectionRef.current = { grievanceId: null, traceId: null };
      }

      setSelectedTraceId((prev) => {
        if (explicitMatch) return explicitMatch;
        if (prev && tracesRes.traces.some((item) => item.traceId === prev)) {
          return prev;
        }
        return tracesRes.traces[0]?.traceId ?? null;
      });
    },
    []
  );

  const loadData = useCallback(
    async (silent = false, refreshStats = false) => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError("");
      try {
        // Single HTTP round-trip fetches both traces and global stats when needed
        const tracesRes = await fetchPublicObservabilityTraces({
          policyTier: tierFilter,
          decision: decisionFilter,
          q: debouncedSearch,
          limit: tracePageSize,
          offset: tracePage * tracePageSize,
          includeStats: refreshStats || !hasLoadedStatsRef.current,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          applyBundle(tracesRes);
        }
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
        setError(extractApiError(err, "Unable to reach public observability trace service."));
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [tierFilter, decisionFilter, debouncedSearch, tracePage, applyBundle]
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchPublicObservabilityTraces({
      policyTier: tierFilter,
      decision: decisionFilter,
      q: debouncedSearch,
      limit: tracePageSize,
      offset: tracePage * tracePageSize,
      includeStats: !hasLoadedStatsRef.current,
      signal: controller.signal,
    })
      .then((tracesRes) => {
        if (controller.signal.aborted) return;
        setError("");
        applyBundle(tracesRes);
      })
      .catch((err) => {
        if (controller.signal.aborted || (err as { name?: string })?.name === "AbortError") return;
        setError(extractApiError(err, "Unable to reach public observability trace service."));
      })
      .finally(() => {
        if (controller.signal.aborted) return;
        setLoading(false);
        setRefreshing(false);
      });
    return () => {
      controller.abort();
    };
  }, [tierFilter, decisionFilter, debouncedSearch, tracePage, applyBundle]);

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
    <div className="min-h-screen bg-background text-foreground antialiased flex flex-col">
      <GovHeader />

      {/* Public Agentic Trace Status Sub-Bar */}
      <div className="sticky top-0 z-30 border-b border-border bg-[#FCFBFA]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/"
              aria-label="Back to LokVani Overview"
              title="Back to LokVani Overview"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-input bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>

            <div className="flex items-center gap-2.5">
              <div>
                <h1 className="text-base font-extrabold tracking-tight text-primary sm:text-lg">
                  Live Agentic Execution Traces &amp; Judge Audit
                </h1>
                <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-accent-foreground flex items-center gap-1.5">
                  <Activity className="h-3 w-3 shrink-0" />
                  <span>LangGraph 3-Tier Policy Pipeline · Strict PII-Redacted Public Feed</span>
                </p>
              </div>
            </div>

            <Badge
              variant="outline"
              className="h-6 gap-1.5 rounded-full border-[#138808]/35 bg-[#ECFDF5] px-2.5 font-mono text-[11px] font-semibold text-[#138808]"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#138808] animate-pulse" />
              Public View (Read-Only)
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Badge
              variant="outline"
              className={`hidden sm:inline-flex h-7 gap-1.5 rounded-md px-2.5 font-mono text-[11px] font-medium ${
                stats?.langfuseConfigured
                  ? "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]"
                  : "border-border bg-secondary text-muted-foreground"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {stats?.langfuseConfigured
                ? stats.publicTracesEnabled
                  ? "Langfuse Public Trace Links On"
                  : "Langfuse Connected"
                : "PostgreSQL Trace Store"}
            </Badge>

            {lastUpdated && (
              <span className="hidden md:inline font-mono text-[11px] text-muted-foreground">
                Synced {lastUpdated}
              </span>
            )}

            <Button
              type="button"
              variant={showCsvRunner ? "default" : "outline"}
              size="lg"
              onClick={() => setShowCsvRunner((prev) => !prev)}
              className="font-semibold cursor-pointer"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>{showCsvRunner ? "Hide Judge CSV Runner" : "Judge CSV Runner"}</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={() => void loadData(true, true)}
              disabled={refreshing}
              className="border-input bg-card hover:bg-muted text-foreground font-semibold cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              <span>{refreshing ? "Refreshing…" : "Refresh"}</span>
            </Button>

            <Link000
              href="/user/complaint"
              className="hidden sm:inline-flex text-sm font-semibold text-muted-foreground hover:text-accent-foreground px-2 py-1"
            >
              Submit Test Ticket
            </Link000>
          </div>
        </div>
      </div>

      <main id="main-content" className="mx-auto w-full max-w-[1440px] flex-1 space-y-5 px-4 py-6 sm:px-6">
        {showCsvRunner && (
          <JudgeCsvRunner
            compactHeader
            onBatchCompleted={() => {
              void loadData(true, true);
            }}
            onSelectTrace={(traceId, grievanceId) => {
              targetSelectionRef.current = { traceId, grievanceId };
              setSelectedTraceId(traceId);
              void loadData(true, true);
            }}
          />
        )}
        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm font-medium text-[#B91C1C]"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadData(false)}
              className="border-[#FECACA] bg-white text-[#B91C1C] hover:bg-[#FEE2E2] cursor-pointer"
            >
              Retry
            </Button>
          </div>
        )}

        {/* KPI Strip using LokVani SpotlightCard (light) & CountUp */}
        <section aria-label="Observability KPIs" className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
          <SpotlightCard
            theme="light"
            spotlightColor="#1D4ED8"
            intensity={0.05}
            borderGlow={0.2}
            className="!rounded-xl !p-5 border border-border !bg-card !shadow-xs"
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#1D4ED8]">
                Total Traces
              </span>
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]">
                <Terminal className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2">
              <span className="font-mono text-3xl font-extrabold tracking-tight text-foreground tabular-nums">
                <CountUp to={stats?.totalTraces ?? 0} duration={0.35} trigger="load" />
              </span>
              <span className="text-xs text-muted-foreground">anonymized runs</span>
            </div>
          </SpotlightCard>

          <SpotlightCard
            theme="light"
            spotlightColor="#6D28D9"
            intensity={0.05}
            borderGlow={0.2}
            className="!rounded-xl !p-5 border border-border !bg-card !shadow-xs"
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#6D28D9]">
                Avg Latency
              </span>
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9]">
                <Clock className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2">
              <span className="font-mono text-3xl font-extrabold tracking-tight text-foreground tabular-nums">
                {stats ? formatLatencyLabel(stats.avgLatencyMs) : "0 ms"}
              </span>
              <span className="font-mono text-xs text-muted-foreground">
                {stats && stats.avgLatencyMs >= 1000
                  ? `${stats.avgLatencyMs.toFixed(0)} ms`
                  : stats
                  ? `${(stats.avgLatencyMs / 1000).toFixed(3)}s`
                  : "end-to-end"}
              </span>
            </div>
          </SpotlightCard>

          <SpotlightCard
            theme="light"
            spotlightColor="#059669"
            intensity={0.05}
            borderGlow={0.2}
            className="!rounded-xl !p-5 border border-border !bg-card !shadow-xs"
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#047857]">
                Success Rate
              </span>
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]">
                <CheckCircle2 className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline justify-between gap-2">
              <span className="font-mono text-3xl font-extrabold tracking-tight text-foreground tabular-nums">
                <CountUp
                  to={stats?.successRatePct ?? 0}
                  decimals={1}
                  suffix="%"
                  duration={0.35}
                  trigger="load"
                />
              </span>
              <span className="text-xs text-muted-foreground">zero node failures</span>
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full rounded-full bg-[#059669] transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(0, stats?.successRatePct ?? 0))}%` }}
              />
            </div>
          </SpotlightCard>

          <SpotlightCard
            theme="light"
            spotlightColor="#D97706"
            intensity={0.05}
            borderGlow={0.2}
            className="!rounded-xl !p-5 border border-border !bg-card !shadow-xs"
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
                Tier Breakdown
              </span>
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-secondary text-muted-foreground">
                <Layers className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-1.5 text-center font-mono">
              <button
                type="button"
                onClick={() =>
                  setTierFilter((prev) =>
                    prev === "TIER_1_SENSITIVE" ? "ALL" : "TIER_1_SENSITIVE"
                  )
                }
                className={`rounded-lg border px-1.5 py-2 transition-colors cursor-pointer ${
                  tierFilter === "TIER_1_SENSITIVE"
                    ? "border-[#B91C1C] bg-[#FEE2E2] ring-1 ring-[#B91C1C]/30"
                    : "border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2]"
                }`}
              >
                <div className="text-base font-extrabold text-[#B91C1C] tabular-nums">{tier1Count}</div>
                <div className="text-[10px] font-semibold text-[#B91C1C]">Tier 1 Hold</div>
              </button>
              <button
                type="button"
                onClick={() =>
                  setTierFilter((prev) =>
                    prev === "TIER_2_ROUTINE" ? "ALL" : "TIER_2_ROUTINE"
                  )
                }
                className={`rounded-lg border px-1.5 py-2 transition-colors cursor-pointer ${
                  tierFilter === "TIER_2_ROUTINE"
                    ? "border-[#047857] bg-[#D1FAE5] ring-1 ring-[#047857]/30"
                    : "border-[#A7F3D0] bg-[#ECFDF5] hover:bg-[#D1FAE5]"
                }`}
              >
                <div className="text-base font-extrabold text-[#047857] tabular-nums">{tier2Count}</div>
                <div className="text-[10px] font-semibold text-[#047857]">Tier 2 Auto</div>
              </button>
              <button
                type="button"
                onClick={() =>
                  setTierFilter((prev) =>
                    prev === "TIER_3_CLARIFICATION" ? "ALL" : "TIER_3_CLARIFICATION"
                  )
                }
                className={`rounded-lg border px-1.5 py-2 transition-colors cursor-pointer ${
                  tierFilter === "TIER_3_CLARIFICATION"
                    ? "border-[#B45309] bg-[#FEF3C7] ring-1 ring-[#B45309]/30"
                    : "border-[#FDE68A] bg-[#FFFBEB] hover:bg-[#FEF3C7]"
                }`}
              >
                <div className="text-base font-extrabold text-[#B45309] tabular-nums">{tier3Count}</div>
                <div className="text-[10px] font-semibold text-[#B45309]">Tier 3 Clarify</div>
              </button>
            </div>
          </SpotlightCard>
        </section>

        {/* Two-Column Split Explorer */}
        <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Pane: Filterable Trace List */}
          <Card className="lg:col-span-5 gap-0 py-0 border border-border bg-card shadow-xs">
            <CardHeader className="border-b border-border bg-secondary/70 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-wider text-foreground">
                  <Filter className="h-3.5 w-3.5 text-accent-foreground" />
                  <span>Agentic Trace Stream</span>
                </CardTitle>
                <span className="font-mono text-[11px] font-medium text-muted-foreground tabular-nums">
                  {totalMatchingTraces > traces.length
                    ? `${traces.length} of ${totalMatchingTraces} shown`
                    : `${traces.length} shown`}
                </span>
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="search"
                  aria-label="Search traces by grievance ID, category, or ward"
                  placeholder="Search GRV-ID, category, or ward…"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setTracePage(0);
                  }}
                  className="h-9 w-full rounded-md border border-input bg-card pl-8 pr-2.5 text-xs font-medium text-foreground placeholder:text-muted-foreground focus:border-accent-foreground focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <select
                  aria-label="Filter by policy tier"
                  value={tierFilter}
                  onChange={(e) => {
                    setTierFilter(e.target.value);
                    setTracePage(0);
                  }}
                  className="h-9 rounded-md border border-input bg-card px-2.5 text-xs font-medium text-foreground focus:border-accent-foreground focus:outline-none"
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
                  onChange={(e) => {
                    setDecisionFilter(e.target.value);
                    setTracePage(0);
                  }}
                  className="h-9 rounded-md border border-input bg-card px-2.5 text-xs font-medium text-foreground focus:border-accent-foreground focus:outline-none"
                >
                  {DECISION_FILTERS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </CardHeader>

            <CardContent className="p-0 max-h-[640px] divide-y divide-border overflow-y-auto">
              {loading ? (
                <div className="space-y-3 p-4">
                  {[0, 1, 2, 3].map((idx) => (
                    <div
                      key={idx}
                      className="h-20 animate-pulse rounded-lg border border-border bg-secondary"
                    />
                  ))}
                </div>
              ) : traces.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                  <HelpCircle className="h-8 w-8 text-muted-foreground/60" />
                  <p className="mt-3 text-sm font-semibold text-foreground">
                    No traces found for the current view
                  </p>
                  <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                    {tierFilter !== "ALL" || decisionFilter !== "ALL" || searchQuery.trim()
                      ? "Try clearing the search box, policy tier, or decision filter to inspect all traces."
                      : "Submit a civic grievance via the citizen portal to generate live LangGraph traces."}
                  </p>
                  {(tierFilter !== "ALL" || decisionFilter !== "ALL" || searchQuery.trim()) ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setTierFilter("ALL");
                        setDecisionFilter("ALL");
                        setSearchQuery("");
                        setTracePage(0);
                      }}
                      className="mt-3 border-input bg-card text-foreground hover:bg-muted cursor-pointer"
                    >
                      Clear Filters
                    </Button>
                  ) : (
                    <Link
                      href="/user/complaint"
                      className="mt-3 inline-flex h-8 items-center rounded-md bg-[#0B2545] px-3 text-xs font-semibold text-white hover:bg-[#133B6B]"
                    >
                      File New Complaint
                    </Link>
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
                          ? "bg-[#EFF6FF] border-l-[3px] border-l-[#1D4ED8]"
                          : "bg-card hover:bg-secondary/70"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-xs font-bold text-foreground">
                            {trace.grievanceId}
                          </span>
                          <Badge
                            variant="outline"
                            className={`rounded border px-1.5 py-0 font-mono text-[10px] font-semibold ${statusMeta.classes}`}
                          >
                            {statusMeta.label}
                          </Badge>
                        </div>
                        <span
                          title={formatUtcTimestamp(trace.timestamp)}
                          className="font-mono text-[11px] text-muted-foreground shrink-0"
                        >
                          {formatRelativeTime(trace.timestamp)}
                        </span>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                        <Badge
                          variant="outline"
                          className={`rounded border px-1.5 py-0 text-[10px] font-semibold ${tierMeta.classes}`}
                        >
                          {tierMeta.label}
                        </Badge>
                        {trace.policyVersionLabel && (
                          <Badge
                            variant="outline"
                            title={trace.policyVersionReason || undefined}
                            className={`rounded border px-1.5 py-0 text-[10px] font-bold ${
                              trace.policyVersionLabel === "INVALID_V3"
                                ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                                : trace.policyVersionLabel === "V4"
                                ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                                : trace.policyVersionLabel === "V3"
                                ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                                : trace.policyVersionLabel === "V2"
                                ? "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]"
                                : "border-[#D1CCC0] bg-[#F7F5F0] text-[#0B2545]"
                            }`}
                          >
                            {trace.policyVersionLabel === "INVALID_V3"
                              ? "Invalid V3"
                              : `Type ${trace.policyVersionLabel}`}
                          </Badge>
                        )}
                        <Badge
                          variant="outline"
                          className="rounded border-border bg-secondary px-1.5 py-0 text-[10px] font-medium text-foreground"
                        >
                          {trace.decision}
                        </Badge>
                        <span className="ml-auto font-semibold text-muted-foreground tabular-nums">
                          {formatLatencyLabel(trace.totalLatencyMs)}
                        </span>
                      </div>

                      <p className="mt-1.5 line-clamp-1 text-xs text-muted-foreground">
                        {trace.redactedSummary}
                      </p>
                    </button>
                  );
                })
              )}
              {totalMatchingTraces > tracePageSize && (
                <div className="p-3 flex flex-wrap items-center justify-between gap-2 bg-secondary/40 text-xs font-mono text-muted-foreground">
                  <span>
                    Page {tracePage + 1} of {Math.max(1, Math.ceil(totalMatchingTraces / tracePageSize))} ({totalMatchingTraces} total)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={refreshing || tracePage === 0}
                      onClick={() => setTracePage((p) => Math.max(0, p - 1))}
                      className="h-7 px-2.5 border-input bg-card text-foreground hover:bg-muted font-mono text-xs cursor-pointer"
                    >
                      Prev
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={refreshing || (tracePage + 1) * tracePageSize >= totalMatchingTraces}
                      onClick={() => setTracePage((p) => p + 1)}
                      className="h-7 px-2.5 border-input bg-card text-foreground hover:bg-muted font-mono text-xs cursor-pointer"
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Right Pane: Selected Trace Waterfall */}
          <Card className="lg:col-span-7 gap-0 py-0 border border-border bg-card shadow-xs">
            {!selectedTrace ? (
              <div className="flex flex-1 flex-col items-center justify-center px-6 py-20 text-center">
                <GitBranch className="h-9 w-9 text-muted-foreground/50" />
                <p className="mt-3 text-sm font-semibold text-foreground">
                  Select a trace to inspect its LangGraph waterfall
                </p>
                <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                  Each node duration, routing tier, and autonomous tool decision appears here once selected.
                </p>
              </div>
            ) : (
              <>
                <CardHeader className="border-b border-border bg-secondary/50 p-4 sm:p-5 space-y-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-base font-extrabold text-foreground">
                          {selectedTrace.grievanceId}
                        </span>
                        <Badge
                          variant="outline"
                          className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                            statusBadgeStyle(selectedTrace.statusBadge).classes
                          }`}
                        >
                          {statusBadgeStyle(selectedTrace.statusBadge).label}
                        </Badge>
                        <Badge
                          variant="outline"
                          className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                            tierBadgeStyle(selectedTrace.policyTier).classes
                          }`}
                        >
                          {selectedTrace.policyTier}
                        </Badge>
                        {selectedTrace.policyVersionLabel && (
                          <Badge
                            variant="outline"
                            className={`rounded border px-2 py-0.5 font-mono text-[11px] font-bold ${
                              selectedTrace.policyVersionLabel === "INVALID_V3"
                                ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                                : selectedTrace.policyVersionLabel === "V4"
                                ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                                : selectedTrace.policyVersionLabel === "V3"
                                ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                                : selectedTrace.policyVersionLabel === "V2"
                                ? "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]"
                                : "border-[#D1CCC0] bg-[#F7F5F0] text-[#0B2545]"
                            }`}
                          >
                            {selectedTrace.policyVersionLabel === "INVALID_V3"
                              ? "Complaint Type: Invalid V3"
                              : `Complaint Type: ${selectedTrace.policyVersionLabel}`}
                          </Badge>
                        )}
                      </div>
                      {selectedTrace.policyVersionReason && (
                        <p className="text-[11px] text-muted-foreground">
                          {selectedTrace.policyVersionReason}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
                        <span>trace_id: {selectedTrace.traceId}</span>
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          onClick={() => void handleCopyTraceId(selectedTrace.traceId)}
                          title="Copy trace ID"
                          className="border-input bg-card text-foreground hover:bg-muted cursor-pointer"
                        >
                          {copiedId ? (
                            <>
                              <Check className="h-3 w-3 text-[#047857]" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </Button>
                      </div>
                    </div>

                    {selectedTrace.langfuseUrl ? (
                      <a
                        href={selectedTrace.langfuseUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>View Full Trace on Langfuse</span>
                      </a>
                    ) : (
                      <Badge
                        variant="outline"
                        className="h-7 rounded-md border-border bg-secondary px-3 font-mono text-[11px] text-muted-foreground"
                      >
                        Langfuse URL not attached (local DB trace)
                      </Badge>
                    )}
                  </div>

                  {/* Metadata Badges */}
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <div className="rounded-lg border border-border bg-background px-3 py-2">
                      <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Decision
                      </div>
                      <div className="mt-0.5 font-mono text-xs font-bold text-foreground truncate">
                        {selectedTrace.decision}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border bg-background px-3 py-2">
                      <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Model
                      </div>
                      <div className="mt-0.5 font-mono text-xs font-bold text-accent-foreground truncate">
                        {selectedTrace.modelName}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border bg-background px-3 py-2">
                      <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Actor
                      </div>
                      <div className="mt-0.5 flex items-center gap-1 font-mono text-xs font-bold text-foreground">
                        {selectedTrace.actor === "HUMAN_OFFICER" ? (
                          <UserCheck className="h-3.5 w-3.5 text-[#B45309]" />
                        ) : (
                          <Bot className="h-3.5 w-3.5 text-[#047857]" />
                        )}
                        <span>{selectedTrace.actor}</span>
                      </div>
                    </div>
                    <div className="rounded-lg border border-border bg-background px-3 py-2">
                      <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Total Latency
                      </div>
                      <div className="mt-0.5 font-mono text-xs font-bold text-[#047857] tabular-nums">
                        {formatLatencyLabel(selectedTrace.totalLatencyMs)}
                      </div>
                    </div>
                  </div>

                  {/* PII-Redacted Trace Summary */}
                  <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]/70 px-3.5 py-2.5 text-xs text-foreground">
                    <span className="mr-2 font-mono text-[10px] font-bold uppercase tracking-wider text-[#1D4ED8]">
                      [PII-Redacted Summary]
                    </span>
                    {selectedTrace.redactedSummary}
                    {(selectedTrace.category || selectedTrace.ward) && (
                      <span className="ml-2 font-mono text-[11px] text-muted-foreground">
                        · {[selectedTrace.category, selectedTrace.ward].filter(Boolean).join(" · ")}
                      </span>
                    )}
                  </div>
                </CardHeader>

                {/* Waterfall Span List */}
                <CardContent className="flex-1 p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between font-mono text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    <span className="flex items-center gap-1.5 text-foreground">
                      <GitBranch className="h-3.5 w-3.5 text-accent-foreground" />
                      <span>LangGraph Execution Waterfall ({waterfallData.length} nodes)</span>
                    </span>
                    <span className="text-[11px] font-medium text-muted-foreground tabular-nums">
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
                          className="rounded-xl border border-border bg-background p-3.5 transition-colors hover:border-input"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                              <span className="font-mono text-[11px] font-semibold text-muted-foreground">
                                0{index + 1}
                              </span>
                              <span
                                className={`inline-flex h-7 w-7 items-center justify-center rounded-md border ${meta.accent}`}
                              >
                                <Icon className="h-3.5 w-3.5" />
                              </span>
                              <span className="font-mono text-xs font-bold text-foreground">
                                {meta.title}
                              </span>
                              <Badge
                                variant="outline"
                                className={`rounded border px-1.5 py-0 font-mono text-[10px] font-semibold ${spanStatusBadge(
                                  span.status
                                )}`}
                              >
                                {span.status}
                              </Badge>
                            </div>

                            <span className="font-mono text-xs font-bold text-foreground tabular-nums">
                              {span.durationMs.toFixed(2)} ms
                            </span>
                          </div>

                          {/* Proportional Waterfall Bar */}
                          <div className="mt-2.5 h-2 w-full rounded-full bg-border/80 relative overflow-hidden">
                            <div
                              className={`absolute top-0 bottom-0 rounded-full ${meta.barClass}`}
                              style={{
                                left: `${span.offsetPct}%`,
                                width: `${span.widthPct}%`,
                              }}
                            />
                          </div>

                          <p className="mt-2 text-xs text-muted-foreground leading-relaxed">
                            {span.summary}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </>
            )}
          </Card>
        </section>
      </main>

      <GovFooter />
    </div>
  );
}
