"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Database,
  Flame,
  HelpCircle,
  Layers,
  MapPin,
  RefreshCw,
  Repeat,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";

import CountUp from "@/components/CountUp";
import SpotlightCard from "@/components/SpotlightCard";
import type { HotspotPoint, MapGrievance } from "@/components/AdminGrievanceMap";
import { Badge } from "@/components/ui/badge";
import { extractApiError } from "@/lib/api";
import {
  fetchHotspotAnalysis,
  scheduleHotspotInspectionApi,
  seedHotspotDemoApi,
} from "@/lib/grievance-api";
import {
  formatCivicDate,
  type HotspotAnalysisBundle,
  type HotspotAnalysisItem,
} from "@/lib/grievance-store";

const AdminGrievanceMap = dynamic(() => import("@/components/AdminGrievanceMap"), {
  ssr: false,
  loading: () => (
    <div className="h-[320px] flex items-center justify-center rounded-md border border-[#E4E4E7] bg-[#FAFAFA] font-mono text-xs text-[#52525B]">
      Loading Leaflet hotspot layer…
    </div>
  ),
});

interface RecurringHotspotsPanelProps {
  onInspectTicket?: (ticketId: string) => void;
  onAnalysisUpdated?: (bundle: HotspotAnalysisBundle) => void;
  mapGrievances?: MapGrievance[];
}

type ViewFilter = "SIDE_BY_SIDE" | "RECURRING_ONLY" | "CLUSTERS_ONLY";

export default function RecurringHotspotsPanel({
  onInspectTicket,
  onAnalysisUpdated,
  mapGrievances = [],
}: RecurringHotspotsPanelProps) {
  const onAnalysisUpdatedRef = useRef(onAnalysisUpdated);
  useEffect(() => {
    onAnalysisUpdatedRef.current = onAnalysisUpdated;
  }, [onAnalysisUpdated]);

  const [analysis, setAnalysis] = useState<HotspotAnalysisBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [includeHistory, setIncludeHistory] = useState(true);
  const [viewFilter, setViewFilter] = useState<ViewFilter>("SIDE_BY_SIDE");
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const loadAnalysis = useCallback(async (withHistory: boolean) => {
    setError("");
    const data = await fetchHotspotAnalysis({
      includeHistory: withHistory,
      minGapDays: 14,
      pattern: "ALL",
    });
    setAnalysis(data);
    onAnalysisUpdatedRef.current?.(data);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      loadAnalysis(includeHistory)
        .catch((cause) => {
          if (active) {
            setError(extractApiError(cause, "Could not load recurring hotspot analysis."));
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    });
    return () => {
      active = false;
    };
  }, [includeHistory, loadAnalysis]);

  const handleRefresh = async () => {
    setLoading(true);
    setNotice("");
    try {
      await loadAnalysis(includeHistory);
    } catch (cause) {
      setError(extractApiError(cause, "Could not refresh recurring hotspot analysis."));
    } finally {
      setLoading(false);
    }
  };

  const handleSeedDemo = async () => {
    setSeeding(true);
    setError("");
    setNotice("");
    try {
      const res = await seedHotspotDemoApi();
      setNotice(res.message);
      if (includeHistory) {
        setAnalysis(res.analysis);
        onAnalysisUpdatedRef.current?.(res.analysis);
      } else {
        await loadAnalysis(false);
      }
    } catch (cause) {
      setError(extractApiError(cause, "Could not seed Pattern A / Pattern B demo data."));
    } finally {
      setSeeding(false);
    }
  };

  const handleApproveInspection = async (item: HotspotAnalysisItem) => {
    setApprovingId(item.hotspotId);
    setError("");
    setNotice("");
    try {
      const note = (notesById[item.hotspotId] || "").trim() || undefined;
      const res = await scheduleHotspotInspectionApi(item.hotspotId, {
        notes: note,
        inspectionPlan: item.recommendedPreventiveInspection,
      });
      setNotice(res.message);
      await loadAnalysis(includeHistory);
    } catch (cause) {
      setError(extractApiError(cause, "Could not record inspection approval."));
    } finally {
      setApprovingId(null);
    }
  };

  const recurringHotspots = useMemo(
    () => analysis?.recurringHotspots ?? [],
    [analysis]
  );
  const singleIncidentClusters = useMemo(
    () => analysis?.singleIncidentClusters ?? [],
    [analysis]
  );

  const leafletHotspotMarkers: HotspotPoint[] = useMemo(() => {
    const rec: HotspotPoint[] = recurringHotspots.map((h) => ({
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
    const single: HotspotPoint[] = singleIncidentClusters.map((h) => ({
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
    if (viewFilter === "RECURRING_ONLY") return rec;
    if (viewFilter === "CLUSTERS_ONLY") return single;
    return [...rec, ...single];
  }, [recurringHotspots, singleIncidentClusters, viewFilter]);

  const showRecurring = viewFilter === "SIDE_BY_SIDE" || viewFilter === "RECURRING_ONLY";
  const showClusters = viewFilter === "SIDE_BY_SIDE" || viewFilter === "CLUSTERS_ONLY";

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="rounded-lg bg-white border border-[#E4E4E7] p-5 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-[#1D4ED8]">
                <Repeat size={13} />
                Extension 06 · Longitudinal Hotspot Engine
              </span>
              <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-[#FAFAFA] border border-[#E4E4E7] text-[#52525B]">
                Dedup First · ≥{analysis?.summary.minGapDays ?? 14}d Post-Repair Gap
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-[#18181B]">
              Recurring Hotspots & Root-Cause Hypotheses
            </h2>
            <p className="text-sm text-[#52525B]">
              Separates active duplicate bursts around one open repair from chronic post-resolution
              failures returning weeks or months apart in the same locality.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSeedDemo}
              disabled={seeding || loading}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-xs font-bold text-[#1D4ED8] disabled:opacity-50 cursor-pointer"
            >
              <Sparkles size={13} />
              <span>{seeding ? "Seeding Demo Pair…" : "Seed Demo Comparison Pair"}</span>
            </button>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-[#D4D4D8] bg-white hover:bg-[#F4F4F5] text-xs font-bold text-[#18181B] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              <span>Refresh Live Analysis</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#E4E4E7]">
          <div className="inline-flex flex-wrap gap-1 rounded-md border border-[#E4E4E7] bg-[#F4F4F5] p-1">
            {(
              [
                { key: "SIDE_BY_SIDE", label: "Side-by-Side Comparison" },
                { key: "RECURRING_ONLY", label: `Recurring Hotspots (${recurringHotspots.length})` },
                { key: "CLUSTERS_ONLY", label: `Single Incident Clusters (${singleIncidentClusters.length})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setViewFilter(opt.key)}
                className={`px-3 py-1.5 rounded text-xs font-bold transition-colors cursor-pointer ${
                  viewFilter === opt.key
                    ? "bg-[#18181B] text-white"
                    : "text-[#52525B] hover:bg-white hover:text-[#18181B]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#52525B] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeHistory}
              onChange={(e) => setIncludeHistory(e.target.checked)}
              className="size-4 rounded border-[#D4D4D8] accent-[#1D4ED8]"
            />
            <Database size={13} className="text-[#1D4ED8]" />
            <span>Include 800-row mock history CSV baseline</span>
          </label>
        </div>

        {notice && (
          <div className="rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-xs font-semibold text-[#047857] flex items-center gap-2">
            <CheckCircle2 size={14} className="shrink-0" />
            <span>{notice}</span>
          </div>
        )}
        {error && (
          <div role="alert" className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B91C1C]">
            {error}
          </div>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2]/60 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-bold text-[#B91C1C]">
            <span>Recurring Hotspots</span>
            <Flame size={15} />
          </div>
          <div className="text-2xl font-extrabold text-[#18181B] font-mono">
            <CountUp to={analysis?.summary.recurringHotspotsCount ?? 0} />
          </div>
          <p className="text-[11px] text-[#7F1D1D]">Chronic post-repair localities</p>
        </div>

        <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]/60 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-bold text-[#1D4ED8]">
            <span>Single Incident Clusters</span>
            <Layers size={15} />
          </div>
          <div className="text-2xl font-extrabold text-[#18181B] font-mono">
            <CountUp to={analysis?.summary.singleIncidentClustersCount ?? 0} />
          </div>
          <p className="text-[11px] text-[#1E3A8A]">1 active issue · NOT recurring</p>
        </div>

        <div className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5]/60 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-bold text-[#047857]">
            <span>Inspections Approved</span>
            <ShieldCheck size={15} />
          </div>
          <div className="text-2xl font-extrabold text-[#18181B] font-mono">
            <CountUp to={analysis?.summary.inspectionsApprovedCount ?? 0} />
          </div>
          <p className="text-[11px] text-[#065F46]">Officer-verified audit events</p>
        </div>

        <div className="rounded-lg border border-[#E4E4E7] bg-white p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-bold text-[#52525B]">
            <span>Cited Reports Analyzed</span>
            <ClipboardCheck size={15} />
          </div>
          <div className="text-2xl font-extrabold text-[#18181B] font-mono">
            <CountUp to={analysis?.summary.totalCitedCases ?? 0} />
          </div>
          <p className="text-[11px] text-[#71717A]">Deduplicated prior to counting</p>
        </div>
      </div>

      {/* GIS Hotspot Separation Map */}
      <div className="rounded-lg bg-white border border-[#E4E4E7] p-5 space-y-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-[#18181B] flex items-center gap-2">
              <MapPin size={16} className="text-[#1D4ED8]" />
              <span>GIS Hotspot Differentiation Map</span>
            </h3>
            <p className="text-xs text-[#52525B]">
              Pulsing crimson rings mark chronic post-repair hotspots; dashed blue rings mark single active incident bursts.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1 text-[#B91C1C]">
              <span className="size-2 rounded-full bg-[#DC2626] animate-pulse" />
              Recurring Hotspot ({recurringHotspots.length})
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-[#1D4ED8]">
              <span className="size-2 rounded-full bg-[#3B82F6]" />
              Single Incident Burst ({singleIncidentClusters.length})
            </span>
          </div>
        </div>

        <AdminGrievanceMap
          grievances={mapGrievances}
          hotspots={leafletHotspotMarkers}
          heightClass="h-[300px] sm:h-[360px]"
        />
      </div>

      {/* Comparison Columns */}
      {loading ? (
        <div className="rounded-lg border border-[#E4E4E7] bg-white p-10 text-center font-mono text-xs text-[#52525B]">
          Deduplicating open bursts and scanning longitudinal repair cycles…
        </div>
      ) : (
        <div
          className={`grid gap-5 ${
            viewFilter === "SIDE_BY_SIDE" ? "grid-cols-1 xl:grid-cols-2" : "grid-cols-1"
          }`}
        >
          {/* Single Incident Clusters Column */}
          {showClusters && (
            <section className="space-y-3">
              <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Badge className="bg-[#1D4ED8] text-white border-none">
                      SINGLE INCIDENT CLUSTERS
                    </Badge>
                    <span className="font-mono text-xs font-bold text-[#1E3A8A]">
                      {singleIncidentClusters.length} found
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-[#1D4ED8]">
                    Multiple reports of 1 active leak — NOT a recurring hotspot
                  </p>
                </div>
              </div>

              {singleIncidentClusters.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-white p-6 text-center text-xs text-[#52525B]">
                  No multi-report duplicate bursts detected yet. Use{" "}
                  <strong>Seed Demo Comparison Pair</strong> above to inspect Pattern A vs Pattern B side by side.
                </div>
              ) : (
                <div className="space-y-3">
                  {singleIncidentClusters.map((item) => (
                    <HotspotDetailCard
                      key={item.hotspotId}
                      item={item}
                      noteValue={notesById[item.hotspotId] || ""}
                      onNoteChange={(val) =>
                        setNotesById((prev) => ({ ...prev, [item.hotspotId]: val }))
                      }
                      onApprove={() => handleApproveInspection(item)}
                      approving={approvingId === item.hotspotId}
                      onInspectTicket={onInspectTicket}
                    />
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Recurring Hotspots Column */}
          {showRecurring && (
            <section className="space-y-3">
              <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Badge className="bg-[#B91C1C] text-white border-none">
                      RECURRING HOTSPOTS
                    </Badge>
                    <span className="font-mono text-xs font-bold text-[#7F1D1D]">
                      {recurringHotspots.length} flagged
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-[#B91C1C]">
                    Separate incidents returning after prior repairs
                  </p>
                </div>
              </div>

              {recurringHotspots.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#FECACA] bg-white p-6 text-center text-xs text-[#52525B]">
                  No recurring post-repair hotspots detected for the current filter.
                </div>
              ) : (
                <div className="space-y-3">
                  {recurringHotspots.map((item) => (
                    <HotspotDetailCard
                      key={item.hotspotId}
                      item={item}
                      noteValue={notesById[item.hotspotId] || ""}
                      onNoteChange={(val) =>
                        setNotesById((prev) => ({ ...prev, [item.hotspotId]: val }))
                      }
                      onApprove={() => handleApproveInspection(item)}
                      approving={approvingId === item.hotspotId}
                      onInspectTicket={onInspectTicket}
                    />
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function HotspotDetailCard({
  item,
  noteValue,
  onNoteChange,
  onApprove,
  approving,
  onInspectTicket,
}: {
  item: HotspotAnalysisItem;
  noteValue: string;
  onNoteChange: (value: string) => void;
  onApprove: () => void;
  approving: boolean;
  onInspectTicket?: (ticketId: string) => void;
}) {
  const isRecurring = item.patternType === "RECURRING_HOTSPOT";
  const isApproved = item.reviewStatus === "INSPECTION_APPROVED";

  return (
    <SpotlightCard
      theme="light"
      spotlightColor={isRecurring ? "#DC2626" : "#1D4ED8"}
      intensity={0.08}
      className={`rounded-lg border bg-white p-5 space-y-4 ${
        isRecurring ? "border-[#FECACA]" : "border-[#BFDBFE]"
      }`}
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E4E4E7] pb-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                isRecurring
                  ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                  : "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]"
              }`}
            >
              {isRecurring ? <Flame size={12} /> : <Layers size={12} />}
              {isRecurring ? "RECURRING HOTSPOT" : "SINGLE INCIDENT CLUSTER"}
            </span>
            <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-[#F4F4F5] border border-[#E4E4E7] text-[#18181B]">
              {item.comparisonSummary}
            </span>
            {item.recurrenceSpanDays > 0 && (
              <span className="font-mono text-[11px] text-[#52525B]">
                Span: {item.recurrenceSpanDays}d
              </span>
            )}
          </div>
          <h4 className="text-base sm:text-lg font-extrabold text-[#18181B]">
            {item.locality}
            {item.taluka ? ` · ${item.taluka}` : ""}
          </h4>
          <p className="text-xs text-[#52525B]">
            Categories: <strong>{item.categoriesInvolved.join(" + ")}</strong> ·{" "}
            <span className="font-mono text-[11px]">{item.hotspotId}</span>
          </p>
        </div>

        <span
          className={`font-mono text-[11px] font-bold px-2.5 py-1 rounded-md border shrink-0 ${
            isApproved
              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
              : "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
          }`}
        >
          {item.reviewStatus}
        </span>
      </div>

      {/* Exact Cited Case Timeline */}
      <div className="space-y-2">
        <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#52525B]">
          Cited Case Timeline ({item.citedCases.length} records)
        </div>
        <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
          {item.citedCases.map((c) => {
            const ticketClickable = Boolean(c.grievanceDbId && onInspectTicket);
            const numericCode =
              c.grievanceDbId != null
                ? `GRV-${String(c.grievanceDbId).padStart(6, "0")}`
                : c.grievanceId;
            return (
              <div
                key={`${item.hotspotId}-${c.grievanceId}`}
                className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex flex-wrap items-center gap-1.5 text-[#18181B]">
                  {ticketClickable ? (
                    <button
                      type="button"
                      onClick={() => onInspectTicket?.(numericCode)}
                      className="font-mono font-extrabold text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      {c.grievanceId}
                    </button>
                  ) : (
                    <span className="font-mono font-extrabold text-[#18181B]">
                      {c.grievanceId}
                    </span>
                  )}
                  <span className="text-[#A1A1AA]">•</span>
                  <span className="font-mono">{formatCivicDate(c.submittedAt)}</span>
                  <span className="text-[#A1A1AA]">•</span>
                  <span className="font-semibold">{c.locality}</span>
                  <span className="text-[#A1A1AA]">•</span>
                  <span>{c.category}</span>
                  <span className="text-[#A1A1AA]">•</span>
                  <span
                    className={`font-mono font-semibold ${
                      c.resolvedAt ? "text-[#047857]" : "text-[#B45309]"
                    }`}
                  >
                    {c.resolvedAt
                      ? `Resolved ${formatCivicDate(c.resolvedAt)}`
                      : `Open (${c.status})`}
                  </span>
                </div>
                {c.rootIncidentId && (
                  <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-white border border-[#E4E4E7] text-[#52525B]">
                    {c.rootIncidentId}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Possible Root Cause Callout */}
      <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] p-3.5 space-y-1">
        <div className="flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase text-[#B45309]">
          <AlertTriangle size={13} />
          <span>Possible Root Cause (Hypothesis)</span>
        </div>
        <p className="text-xs sm:text-[13px] text-[#78350F] leading-relaxed">
          {item.possibleRootCause}
        </p>
      </div>

      {/* Neutral Uncertainty Caveat */}
      <div className="rounded-md border border-[#CBD5E1] bg-[#F8FAFC] p-3.5 space-y-1">
        <div className="flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase text-[#475569]">
          <HelpCircle size={13} />
          <span>Uncertainty Note (Probable Pattern, Not Proof)</span>
        </div>
        <p className="text-xs text-[#334155] leading-relaxed">
          {item.uncertaintyNote}
        </p>
      </div>

      {/* Proposed Preventive Inspection + Officer Review Action */}
      <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3.5 space-y-3">
        <div className="flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase text-[#047857]">
          <Wrench size={13} />
          <span>Proposed Preventive Inspection</span>
        </div>
        <p className="text-xs sm:text-[13px] font-medium text-[#18181B] leading-relaxed">
          {item.recommendedPreventiveInspection}
        </p>

        {isApproved && item.inspectionApproval ? (
          <div className="rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2.5 text-xs text-[#047857] space-y-1">
            <div className="font-bold flex items-center gap-1.5">
              <CheckCircle2 size={14} />
              <span>
                INSPECTION_APPROVED · Actor: {item.inspectionApproval.actor} (
                {item.inspectionApproval.approvedByEmail})
              </span>
            </div>
            <div className="font-mono text-[11px] text-[#065F46]">
              Approved {formatCivicDate(item.inspectionApproval.approvedAt)}
              {item.inspectionApproval.notes ? ` · Note: ${item.inspectionApproval.notes}` : ""}
            </div>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <input
              type="text"
              value={noteValue}
              onChange={(e) => onNoteChange(e.target.value)}
              placeholder="Optional joint inspection note or schedule window..."
              className="flex-1 h-9 px-3 rounded-md border border-[#D4D4D8] bg-white text-xs text-[#18181B] focus:border-[#1D4ED8] focus:outline-none"
            />
            <button
              type="button"
              disabled={approving}
              onClick={onApprove}
              className="shrink-0 inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-md bg-[#18181B] hover:bg-[#27272A] disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
            >
              <ShieldCheck size={14} />
              <span>{approving ? "Approving…" : "Approve Inspection"}</span>
            </button>
          </div>
        )}
      </div>
    </SpotlightCard>
  );
}
