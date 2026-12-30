"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Ban,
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
  createGroupedRootCauseReportApi,
  fetchGroupableComplaintsApi,
  fetchHotspotAnalysis,
  reviewHotspotApi,
  seedHotspotDemoApi,
} from "@/lib/grievance-api";
import {
  formatCivicDate,
  type GroupableComplaintItem,
  type GroupedRootCauseReport,
  type HotspotAnalysisBundle,
  type HotspotAnalysisItem,
  type HotspotReviewDecision,
} from "@/lib/grievance-store";

const AdminGrievanceMap = dynamic(() => import("@/components/AdminGrievanceMap"), {
  ssr: false,
  loading: () => (
    <div className="h-[320px] flex items-center justify-center rounded-md border border-[#E2DED5] bg-[#F7F5F0] font-mono text-xs text-[#4B5563]">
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
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [includeHistory, setIncludeHistory] = useState(true);
  const [includeDismissed, setIncludeDismissed] = useState(false);
  const [viewFilter, setViewFilter] = useState<ViewFilter>("SIDE_BY_SIDE");
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  // Manual Complaint Grouping & Root-Cause Report Builder
  const [groupableCases, setGroupableCases] = useState<GroupableComplaintItem[]>([]);
  const [groupSearch, setGroupSearch] = useState("");
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [groupTitle, setGroupTitle] = useState("");
  const [groupLocality, setGroupLocality] = useState("");
  const [groupNote, setGroupNote] = useState("");
  const [generatingReport, setGeneratingReport] = useState(false);
  const [groupReport, setGroupReport] = useState<GroupedRootCauseReport | null>(null);
  const [groupError, setGroupError] = useState("");
  const [copiedReport, setCopiedReport] = useState(false);

  const loadGroupableCases = useCallback(async (search = "") => {
    try {
      const items = await fetchGroupableComplaintsApi(search, 80);
      setGroupableCases(items);
    } catch {
      // Keep existing list cleanly if transient error occurs.
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchGroupableComplaintsApi("", 80)
      .then((items) => {
        if (active) setGroupableCases(items);
      })
      .catch(() => {
        // Keep existing list cleanly if transient error occurs.
      });
    return () => {
      active = false;
    };
  }, []);

  const toggleGroupId = (ticketId: string) => {
    setSelectedGroupIds((prev) =>
      prev.includes(ticketId) ? prev.filter((id) => id !== ticketId) : [...prev, ticketId]
    );
  };

  const handleGenerateGroupReport = async () => {
    if (generatingReport) return;
    if (selectedGroupIds.length < 2) {
      setGroupError("Select at least 2 complaints to generate a grouped root-cause report.");
      return;
    }
    setGeneratingReport(true);
    setGroupError("");
    try {
      const report = await createGroupedRootCauseReportApi({
        grievanceIds: selectedGroupIds,
        title: groupTitle.trim() || undefined,
        locality: groupLocality.trim() || undefined,
        officerNote: groupNote.trim() || undefined,
        useAi: true,
      });
      setGroupReport(report);
      setNotice(
        `Generated Root-Cause Report ${report.reportId} grouping ${report.totalCasesCount} complaint(s).`
      );
    } catch (cause) {
      setGroupError(extractApiError(cause, "Could not generate grouped root-cause report."));
    } finally {
      setGeneratingReport(false);
    }
  };

  const handleCopyGroupReport = async () => {
    if (!groupReport || typeof navigator === "undefined" || !navigator.clipboard) return;
    const summary = [
      `Root-Cause Report: ${groupReport.reportId} — ${groupReport.title}`,
      `Locality: ${groupReport.locality} | Pattern: ${groupReport.patternType} (${groupReport.dateSpanDays}d span, ${groupReport.distinctIncidentsCount} incident window(s))`,
      `Departments: ${groupReport.departmentsToInvolve.join(", ")}`,
      `Cited Cases: ${groupReport.citedCases.map((c) => `${c.grievanceId} (${c.category}, ${c.submittedAt.slice(0, 10)})`).join("; ")}`,
      `Possible Root Cause: ${groupReport.possibleRootCause}`,
      `Uncertainty: ${groupReport.uncertaintyNote}`,
      `Recommended Inspection: ${groupReport.recommendedInspection}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(summary);
      setCopiedReport(true);
      window.setTimeout(() => setCopiedReport(false), 1800);
    } catch {
      // Ignore clipboard denial
    }
  };

  const loadAnalysis = useCallback(
    async (withHistory: boolean, withDismissed: boolean) => {
      setError("");
      const data = await fetchHotspotAnalysis({
        includeHistory: withHistory,
        minGapDays: 14,
        minIncidents: 2,
        radiusKm: 1.0,
        includeDismissed: withDismissed,
        pattern: "ALL",
      });
      setAnalysis(data);
      onAnalysisUpdatedRef.current?.(data);
    },
    []
  );

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      loadAnalysis(includeHistory, includeDismissed)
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
  }, [includeHistory, includeDismissed, loadAnalysis]);

  const handleRefresh = async () => {
    setLoading(true);
    setNotice("");
    try {
      await loadAnalysis(includeHistory, includeDismissed);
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
      if (includeHistory && !includeDismissed) {
        setAnalysis(res.analysis);
        onAnalysisUpdatedRef.current?.(res.analysis);
      } else {
        await loadAnalysis(includeHistory, includeDismissed);
      }
    } catch (cause) {
      setError(extractApiError(cause, "Could not seed Pattern A / Pattern B demo data."));
    } finally {
      setSeeding(false);
    }
  };

  const handleReviewDecision = async (
    item: HotspotAnalysisItem,
    decision: HotspotReviewDecision
  ) => {
    setReviewingId(item.hotspotId);
    setError("");
    setNotice("");
    try {
      const note = (notesById[item.hotspotId] || "").trim() || undefined;
      const res = await reviewHotspotApi(item.hotspotId, {
        decision,
        officerNote: note,
        inspectionPlan: item.recommendedPreventiveInspection,
      });
      setNotice(res.message);
      await loadAnalysis(includeHistory, includeDismissed);
    } catch (cause) {
      setError(extractApiError(cause, "Could not persist officer hotspot review."));
    } finally {
      setReviewingId(null);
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

  const pendingReviewCount = useMemo(() => {
    if (typeof analysis?.summary.pendingOfficerReviewCount === "number") {
      return analysis.summary.pendingOfficerReviewCount;
    }
    return recurringHotspots.filter((h) => h.reviewStatus === "PENDING_OFFICER_REVIEW").length;
  }, [analysis, recurringHotspots]);

  const leafletHotspotMarkers: HotspotPoint[] = useMemo(() => {
    const rec: HotspotPoint[] = recurringHotspots.map((h) => ({
      location: h.locality,
      lat: h.centroidLat ?? h.latitude,
      lng: h.centroidLng ?? h.longitude,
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
      lat: h.centroidLat ?? h.latitude,
      lng: h.centroidLng ?? h.longitude,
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
      <div className="rounded-lg bg-[#FCFBFA] border border-[#E2DED5] p-5 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-[#0B2545]">
                <Repeat size={13} className="text-[#133B6B]" />
                Longitudinal Hotspot Engine · Human-Reviewed
              </span>
              <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-[#EFECE6] border border-[#E2DED5] text-[#0B2545]">
                Dedup First · ≥{analysis?.summary.minGapDays ?? 14}d Post-Repair Gap
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-[#0B2545]">
              Recurring Hotspots &amp; Possible Root-Cause Analysis
            </h2>
            <p className="text-sm text-[#4B5563]">
              {analysis?.methodologyNote ||
                "Separates duplicate reports around one active incident from chronic post-repair failures returning weeks or months apart in the same locality."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleSeedDemo()}
              disabled={seeding || loading}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-[#BFDBFE] bg-[#EBF2FA] hover:bg-[#DBEAFE] text-xs font-bold text-[#0B2545] disabled:opacity-50 cursor-pointer"
            >
              <Sparkles size={13} className="text-[#133B6B]" />
              <span>{seeding ? "Seeding Demo Pair…" : "Seed Demo Comparison Pair"}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-xs font-bold text-[#0B2545] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              <span>Refresh Live Analysis</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#E2DED5]">
          <div className="inline-flex flex-wrap gap-1 rounded-md border border-[#D1CCC0] bg-[#EFECE6] p-1">
            {(
              [
                { key: "SIDE_BY_SIDE", label: "Side-by-Side Comparison" },
                { key: "RECURRING_ONLY", label: `Recurring Hotspots (${recurringHotspots.length})` },
                {
                  key: "CLUSTERS_ONLY",
                  label: `Single Incident Clusters (${singleIncidentClusters.length})`,
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setViewFilter(opt.key)}
                className={`px-3 py-1.5 rounded text-xs font-bold transition-colors cursor-pointer ${
                  viewFilter === opt.key
                    ? "bg-[#0B2545] text-white"
                    : "text-[#4B5563] hover:bg-white hover:text-[#0B2545]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#4B5563] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeDismissed}
                onChange={(e) => setIncludeDismissed(e.target.checked)}
                className="size-4 rounded border-[#D1CCC0] accent-[#0B2545]"
              />
              <span>
                Show dismissed ({analysis?.summary.dismissedCount ?? 0})
              </span>
            </label>

            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#4B5563] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeHistory}
                onChange={(e) => setIncludeHistory(e.target.checked)}
                className="size-4 rounded border-[#D1CCC0] accent-[#0B2545]"
              />
              <Database size={13} className="text-[#133B6B]" />
              <span>Include mock history CSV baseline</span>
            </label>
          </div>
        </div>

        {notice && (
          <div className="rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-xs font-semibold text-[#138808] flex items-center gap-2">
            <CheckCircle2 size={14} className="shrink-0" />
            <span>{notice}</span>
          </div>
        )}
        {error && (
          <div
            role="alert"
            className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B91C1C]"
          >
            {error}
          </div>
        )}
      </div>

      {/* Admin Complaint Grouping & Cross-Category Root-Cause Report Builder */}
      <div className="rounded-lg border border-[#D1CCC0] bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2DED5] pb-3">
          <div className="space-y-0.5">
            <div className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-[#133B6B]">
              <Layers size={13} />
              <span>Group Complaints · Cross-Category Root-Cause Report</span>
            </div>
            <h3 className="text-base sm:text-lg font-extrabold text-[#0B2545]">
              Bundle Related Complaints &amp; Generate Preventive Inspection Report
            </h3>
            <p className="text-xs text-[#4B5563]">
              Select 2 or more complaints (for example: water leaks on society roads + blocked drainage, or sanitation + culvert blockage, or power + road works) to generate a cited root-cause report with uncertainty notes.
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] font-mono text-xs font-bold text-[#1D4ED8]">
            {selectedGroupIds.length} selected
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left: Searchable Complaint Picker */}
          <div className="lg:col-span-7 space-y-2.5">
            <div className="flex flex-wrap gap-2">
              <input
                type="search"
                aria-label="Filter complaints to group"
                value={groupSearch}
                onChange={(e) => {
                  const val = e.target.value;
                  setGroupSearch(val);
                  void loadGroupableCases(val);
                }}
                placeholder="Search water, drainage, road, electricity, Nanded, GRV-..."
                className="h-9 flex-1 min-w-[200px] rounded-md border border-[#D1CCC0] bg-[#F7F5F0] px-3 text-xs text-[#0B2545] focus:border-[#133B6B] focus:bg-white focus:outline-none"
              />
              {selectedGroupIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedGroupIds([])}
                  className="h-9 px-3 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-xs font-semibold text-[#4B5563] cursor-pointer"
                >
                  Clear ({selectedGroupIds.length})
                </button>
              )}
            </div>

            <div className="max-h-60 overflow-y-auto rounded-md border border-[#E2DED5] divide-y divide-[#E2DED5] bg-[#FCFBFA]">
              {groupableCases.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#4B5563]">
                  No complaints match this search.
                </p>
              ) : (
                groupableCases.map((item) => {
                  const checked = selectedGroupIds.includes(item.grievanceId);
                  return (
                    <label
                      key={item.grievanceId}
                      className={`flex items-start gap-2.5 px-3 py-2 text-xs cursor-pointer transition-colors ${
                        checked ? "bg-[#EFF6FF]" : "hover:bg-[#F7F5F0]"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleGroupId(item.grievanceId)}
                        className="mt-0.5 h-4 w-4 accent-[#0B2545] cursor-pointer shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-mono font-bold text-[#0B2545]">
                            {item.grievanceId} · {item.category}
                          </span>
                          <span className="font-mono text-[10px] text-[#6B7280]">
                            {item.locality} · {formatCivicDate(item.createdAt)}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#4B5563] line-clamp-1">
                          {item.descriptionPreview}
                        </p>
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Report Metadata & Generate Action */}
          <div className="lg:col-span-5 space-y-2.5 rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-3.5 text-xs">
            <input
              type="text"
              value={groupTitle}
              onChange={(e) => setGroupTitle(e.target.value)}
              placeholder="Optional report title (e.g., Society Road Pipeline Survey)"
              className="h-9 w-full rounded border border-[#D1CCC0] bg-white px-3 text-xs text-[#0B2545] focus:border-[#133B6B] focus:outline-none"
            />
            <input
              type="text"
              value={groupLocality}
              onChange={(e) => setGroupLocality(e.target.value)}
              placeholder="Optional locality override (auto-detected if blank)"
              className="h-9 w-full rounded border border-[#D1CCC0] bg-white px-3 text-xs text-[#0B2545] focus:border-[#133B6B] focus:outline-none"
            />
            <textarea
              rows={2}
              value={groupNote}
              onChange={(e) => setGroupNote(e.target.value)}
              placeholder="Officer field observation (optional)..."
              className="w-full rounded border border-[#D1CCC0] bg-white px-3 py-2 text-xs text-[#0B2545] focus:border-[#133B6B] focus:outline-none"
            />
            {groupError && (
              <p role="alert" className="text-xs font-semibold text-[#B91C1C]">
                {groupError}
              </p>
            )}
            <button
              type="button"
              disabled={generatingReport || selectedGroupIds.length < 2}
              onClick={() => void handleGenerateGroupReport()}
              className="w-full inline-flex items-center justify-center gap-2 h-10 px-4 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              <ClipboardCheck size={15} />
              <span>
                {generatingReport
                  ? "Analyzing Grouped Cases…"
                  : `Generate Root-Cause Report (${selectedGroupIds.length})`}
              </span>
            </button>
            <p className="text-[11px] text-[#4B5563]">
              Saves an audit record (`HOTSPOT_ROOT_CAUSE_REPORT_CREATED`) on every cited ticket with zero auto-closure.
            </p>
          </div>
        </div>

        {/* Generated Root-Cause Report Output Card */}
        {groupReport && (
          <div className="rounded-lg border-2 border-[#0B2545]/30 bg-[#FCFBFA] p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E2DED5] pb-2.5">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-bold text-[#0B2545]">{groupReport.reportId}</span>
                  <Badge
                    variant="outline"
                    className={`font-mono text-[10px] font-bold ${
                      groupReport.patternType === "RECURRING_HOTSPOT"
                        ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                        : "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                    }`}
                  >
                    {groupReport.patternType === "RECURRING_HOTSPOT"
                      ? "RECURRING HOTSPOT ACROSS TIME"
                      : "SINGLE INCIDENT CLUSTER"}
                  </Badge>
                  <span className="font-mono text-[10px] text-[#4B5563]">
                    {groupReport.engine === "gemini_synthesis" ? "AI Synthesis" : "Rule-Grounded Analysis"}
                  </span>
                </div>
                <h4 className="text-sm font-extrabold text-[#0B2545]">{groupReport.title}</h4>
                <p className="text-[11px] text-[#4B5563]">{groupReport.patternExplanation}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyGroupReport()}
                  className="h-8 px-3 rounded border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-[11px] font-bold text-[#0B2545] cursor-pointer"
                >
                  {copiedReport ? "Copied!" : "Copy Report"}
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="h-8 px-3 rounded border border-[#0B2545] bg-[#0B2545] text-white hover:bg-[#133B6B] text-[11px] font-bold cursor-pointer"
                >
                  Print / PDF
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="rounded border border-[#FECACA] bg-[#FEF2F2] p-3 space-y-1">
                <span className="font-mono text-[10px] font-bold uppercase text-[#B91C1C]">
                  Possible Root Cause (Tentative)
                </span>
                <p className="text-[#1F2937] leading-relaxed">{groupReport.possibleRootCause}</p>
              </div>
              <div className="rounded border border-[#FDE68A] bg-[#FFFBEB] p-3 space-y-1">
                <span className="font-mono text-[10px] font-bold uppercase text-[#92400E]">
                  Uncertainty &amp; Limits
                </span>
                <p className="text-[#1F2937] leading-relaxed">{groupReport.uncertaintyNote}</p>
              </div>
              <div className="rounded border border-[#A7F3D0] bg-[#ECFDF5] p-3 space-y-1">
                <span className="font-mono text-[10px] font-bold uppercase text-[#047857]">
                  Proposed Preventive Inspection
                </span>
                <p className="text-[#1F2937] leading-relaxed">{groupReport.recommendedInspection}</p>
                <div className="pt-1 flex flex-wrap gap-1">
                  {groupReport.departmentsToInvolve.map((dept) => (
                    <span
                      key={dept}
                      className="px-2 py-0.5 rounded bg-white border border-[#A7F3D0] font-mono text-[10px] font-bold text-[#047857]"
                    >
                      {dept}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto border border-[#E2DED5] rounded bg-white">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead>
                  <tr className="bg-[#F7F5F0] border-b border-[#E2DED5] font-mono text-[10px] uppercase text-[#4B5563]">
                    <th className="py-1.5 px-2.5">Case ID</th>
                    <th className="py-1.5 px-2.5">Date</th>
                    <th className="py-1.5 px-2.5">Locality</th>
                    <th className="py-1.5 px-2.5">Category</th>
                    <th className="py-1.5 px-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2DED5]">
                  {groupReport.citedCases.map((c) => (
                    <tr key={c.id}>
                      <td className="py-1.5 px-2.5 font-mono font-bold text-[#0B2545]">
                        {onInspectTicket ? (
                          <button
                            type="button"
                            onClick={() => onInspectTicket(c.grievanceId)}
                            className="underline hover:text-[#1D4ED8] cursor-pointer"
                          >
                            {c.grievanceId}
                          </button>
                        ) : (
                          c.grievanceId
                        )}
                      </td>
                      <td className="py-1.5 px-2.5 font-mono text-[#4B5563]">
                        {formatCivicDate(c.submittedAt)}
                      </td>
                      <td className="py-1.5 px-2.5 text-[#0B2545]">{c.locality}</td>
                      <td className="py-1.5 px-2.5 font-semibold text-[#133B6B]">{c.category}</td>
                      <td className="py-1.5 px-2.5 font-mono text-[#4B5563]">{c.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Top Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-bold text-[#B91C1C]">
            <span>Recurring Hotspots Found</span>
            <Flame size={15} />
          </div>
          <div className="text-2xl font-extrabold text-[#0B2545] font-mono">
            <CountUp
              key={`rh-${analysis?.summary.recurringHotspotsCount ?? 0}`}
              trigger="load"
              to={analysis?.summary.recurringHotspotsCount ?? 0}
            />
          </div>
          <p className="text-[11px] text-[#7F1D1D]">Chronic post-repair localities</p>
        </div>

        <div className="rounded-lg border border-[#BFDBFE] bg-[#EBF2FA] p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-bold text-[#0B2545]">
            <span>Single-Incident Clusters (Filtered Out)</span>
            <Layers size={15} className="text-[#133B6B]" />
          </div>
          <div className="text-2xl font-extrabold text-[#0B2545] font-mono">
            <CountUp
              key={`sc-${analysis?.summary.singleIncidentClustersCount ?? 0}`}
              trigger="load"
              to={analysis?.summary.singleIncidentClustersCount ?? 0}
            />
          </div>
          <p className="text-[11px] text-[#133B6B]">1 active issue · NOT recurring</p>
        </div>

        <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-bold text-[#B45309]">
            <span>Pending Officer Review</span>
            <ClipboardCheck size={15} />
          </div>
          <div className="text-2xl font-extrabold text-[#0B2545] font-mono">
            <CountUp key={`pr-${pendingReviewCount}`} trigger="load" to={pendingReviewCount} />
          </div>
          <p className="text-[11px] text-[#92400E]">Awaiting inspection decision</p>
        </div>

        <div className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-bold text-[#138808]">
            <span>Inspections Approved</span>
            <ShieldCheck size={15} />
          </div>
          <div className="text-2xl font-extrabold text-[#0B2545] font-mono">
            <CountUp
              key={`ia-${analysis?.summary.inspectionsApprovedCount ?? 0}`}
              trigger="load"
              to={analysis?.summary.inspectionsApprovedCount ?? 0}
            />
          </div>
          <p className="text-[11px] text-[#065F46]">
            {analysis?.summary.totalCitedCases ?? 0} cited records verified
          </p>
        </div>
      </div>

      {/* GIS Hotspot Separation Map */}
      <div className="rounded-lg bg-[#FCFBFA] border border-[#E2DED5] p-5 space-y-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-[#0B2545] flex items-center gap-2">
              <MapPin size={16} className="text-[#133B6B]" />
              <span>Leaflet GIS Hotspot Differentiation Map</span>
            </h3>
            <p className="text-xs text-[#4B5563]">
              Amber-crimson ringed centroids mark recurring post-repair hotspots; dashed navy markers show filtered single-incident duplicate bursts.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1 text-[#B91C1C]">
              <span className="size-2 rounded-full bg-[#DC2626] animate-pulse" />
              Recurring Hotspot ({recurringHotspots.length})
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#BFDBFE] bg-[#EBF2FA] px-2.5 py-1 text-[#0B2545]">
              <span className="size-2 rounded-full bg-[#133B6B]" />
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

      {/* Side-by-Side Comparison Columns */}
      {loading ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5" aria-label="Loading hotspot analysis">
          {[0, 1].map((idx) => (
            <div key={idx} className="space-y-3 rounded-lg border border-[#E2DED5] bg-white p-4">
              <div className="h-12 animate-pulse rounded-md bg-[#EFECE6]" />
              <div className="h-44 animate-pulse rounded-md bg-[#F7F5F0]" />
              <div className="h-36 animate-pulse rounded-md bg-[#F7F5F0]" />
            </div>
          ))}
        </div>
      ) : (
        <div
          className={`grid gap-5 ${
            viewFilter === "SIDE_BY_SIDE" ? "grid-cols-1 xl:grid-cols-2" : "grid-cols-1"
          }`}
        >
          {/* Left: Same Incident (Multiple Reports) */}
          {showClusters && (
            <section className="space-y-3">
              <div className="rounded-lg border border-[#BFDBFE] bg-[#EBF2FA] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Badge className="bg-[#0B2545] text-white border-none">
                      SAME INCIDENT (MULTIPLE REPORTS)
                    </Badge>
                    <span className="font-mono text-xs font-bold text-[#0B2545]">
                      {singleIncidentClusters.length} found
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-[#133B6B]">
                    Multiple reports → 1 incident (within 72 hrs). NOT a recurring hotspot.
                  </p>
                </div>
              </div>

              {singleIncidentClusters.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#D1CCC0] bg-white p-6 text-center text-xs text-[#4B5563]">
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
                      onReview={(decision) => void handleReviewDecision(item, decision)}
                      reviewing={reviewingId === item.hotspotId}
                      onInspectTicket={onInspectTicket}
                    />
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Right: Recurring Hotspot (Returned After Repair) */}
          {showRecurring && (
            <section className="space-y-3">
              <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Badge className="bg-[#B91C1C] text-white border-none">
                      RECURRING HOTSPOT (RETURNED AFTER REPAIR)
                    </Badge>
                    <span className="font-mono text-xs font-bold text-[#7F1D1D]">
                      {recurringHotspots.length} flagged
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-[#B91C1C]">
                    Separate incidents across weeks/months — returned after earlier repairs closed.
                  </p>
                </div>
              </div>

              {recurringHotspots.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#FECACA] bg-white p-6 text-center text-xs text-[#4B5563]">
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
                      onReview={(decision) => void handleReviewDecision(item, decision)}
                      reviewing={reviewingId === item.hotspotId}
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
  onReview,
  reviewing,
  onInspectTicket,
}: {
  item: HotspotAnalysisItem;
  noteValue: string;
  onNoteChange: (value: string) => void;
  onReview: (decision: HotspotReviewDecision) => void;
  reviewing: boolean;
  onInspectTicket?: (ticketId: string) => void;
}) {
  const isRecurring = item.patternType === "RECURRING_HOTSPOT";
  const isApproved = item.reviewStatus === "INSPECTION_APPROVED";
  const isDismissed = item.reviewStatus === "DISMISSED_FALSE_POSITIVE";

  const statusBadgeText = isApproved
    ? "Inspection Approved (Logged)"
    : isDismissed
    ? "Dismissed (Logged)"
    : "Pending Officer Review";

  const statusBadgeStyle = isApproved
    ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#138808]"
    : isDismissed
    ? "border-[#D1CCC0] bg-[#EFECE6] text-[#4B5563]"
    : "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]";

  return (
    <SpotlightCard
      theme="light"
      spotlightColor={isRecurring ? "#DC2626" : "#0B2545"}
      intensity={0.07}
      className={`rounded-lg border bg-white p-5 space-y-4 ${
        isRecurring ? "border-[#FECACA]" : "border-[#BFDBFE]"
      }`}
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E2DED5] pb-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                isRecurring
                  ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                  : "border-[#BFDBFE] bg-[#EBF2FA] text-[#0B2545]"
              }`}
            >
              {isRecurring ? <Flame size={12} /> : <Layers size={12} />}
              {isRecurring ? "RECURRING HOTSPOT" : "SINGLE INCIDENT CLUSTER"}
            </span>
            <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-[#F7F5F0] border border-[#E2DED5] text-[#0B2545]">
              {item.comparisonSummary}
            </span>
            {item.confidenceLevel && (
              <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-[#EFECE6] border border-[#D1CCC0] text-[#0B2545]">
                Confidence: {item.confidenceLevel}
              </span>
            )}
            {item.recurrenceSpanDays > 0 && (
              <span className="font-mono text-[11px] text-[#4B5563]">
                Span: {item.recurrenceSpanDays}d
                {item.avgDaysBetweenIncidents != null
                  ? ` · Avg gap ${item.avgDaysBetweenIncidents}d`
                  : ""}
              </span>
            )}
          </div>
          <h4 className="text-base sm:text-lg font-extrabold text-[#0B2545]">
            {item.locality}
            {item.taluka ? ` · ${item.taluka}` : ""}
          </h4>
          <p className="text-xs text-[#4B5563]">
            Categories: <strong>{item.categoriesInvolved.join(" + ")}</strong> ·{" "}
            <span className="font-mono text-[11px]">{item.hotspotId}</span>
          </p>
        </div>

        <span
          className={`font-mono text-[11px] font-bold px-2.5 py-1 rounded-md border shrink-0 ${statusBadgeStyle}`}
        >
          {statusBadgeText}
        </span>
      </div>

      {/* Cited Evidence Table */}
      <div className="space-y-2">
        <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#4B5563]">
          Cited Evidence Table ({item.citedCases.length} records)
        </div>
        <div className="overflow-x-auto rounded-md border border-[#E2DED5]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[#EFECE6] text-[#0B2545] font-mono text-[11px]">
              <tr>
                <th className="px-3 py-2 font-bold">Case ID</th>
                <th className="px-3 py-2 font-bold">Category</th>
                <th className="px-3 py-2 font-bold">Location</th>
                <th className="px-3 py-2 font-bold">Filed Date</th>
                <th className="px-3 py-2 font-bold">Resolved Date</th>
                <th className="px-3 py-2 font-bold">Gap Since Last Fix</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2DED5] bg-white">
              {item.citedCases.map((c) => {
                const ticketClickable = Boolean(c.grievanceDbId && onInspectTicket);
                const numericCode =
                  c.grievanceDbId != null
                    ? `GRV-${String(c.grievanceDbId).padStart(6, "0")}`
                    : c.grievanceId;
                return (
                  <tr key={`${item.hotspotId}-${c.grievanceId}`} className="hover:bg-[#F7F5F0]">
                    <td className="px-3 py-2 font-mono whitespace-nowrap">
                      {ticketClickable ? (
                        <button
                          type="button"
                          onClick={() => onInspectTicket?.(numericCode)}
                          className="font-extrabold text-[#133B6B] hover:underline cursor-pointer"
                        >
                          {c.grievanceId}
                        </button>
                      ) : (
                        <span className="font-extrabold text-[#0B2545]">{c.grievanceId}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-[#1F2937]">{c.category}</td>
                    <td className="px-3 py-2 text-[#4B5563]">{c.locality}</td>
                    <td className="px-3 py-2 font-mono text-[#4B5563] whitespace-nowrap">
                      {formatCivicDate(c.submittedAt)}
                    </td>
                    <td className="px-3 py-2 font-mono whitespace-nowrap">
                      {c.resolvedAt ? (
                        <span className="text-[#138808] font-semibold">
                          {formatCivicDate(c.resolvedAt)}
                        </span>
                      ) : (
                        <span className="text-[#B45309] font-semibold">
                          Open ({c.status})
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono whitespace-nowrap">
                      {c.gapSinceLastFixDays !== null && c.gapSinceLastFixDays !== undefined ? (
                        <span className="font-bold text-[#B91C1C]">
                          +{c.gapSinceLastFixDays}d
                        </span>
                      ) : (
                        <span className="text-[#9CA3AF]">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Possible Root Cause Callout */}
      <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] p-3.5 space-y-1">
        <div className="flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase text-[#B45309]">
          <AlertTriangle size={13} />
          <span>Possible Root Cause</span>
        </div>
        <p className="text-xs sm:text-[13px] text-[#78350F] leading-relaxed">
          {item.possibleRootCause}
        </p>
      </div>

      {/* Uncertainty & Limitations Callout */}
      <div className="rounded-md border border-[#BFDBFE] bg-[#EBF2FA] p-3.5 space-y-1">
        <div className="flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase text-[#133B6B]">
          <HelpCircle size={13} />
          <span>Uncertainty &amp; Limitations (Correlation ≠ Proof)</span>
        </div>
        <p className="text-xs text-[#1E3A8A] leading-relaxed">
          {item.uncertaintyNote}
        </p>
      </div>

      {/* Recommended Preventive Inspection + Officer Review Actions */}
      <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-3.5 space-y-3">
        <div className="flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase text-[#138808]">
          <Wrench size={13} />
          <span>Recommended Preventive Inspection</span>
        </div>
        <p className="text-xs sm:text-[13px] font-medium text-[#0B2545] leading-relaxed">
          {item.recommendedPreventiveInspection}
        </p>

        {(isApproved || isDismissed) && item.inspectionApproval ? (
          <div
            className={`rounded-md border px-3 py-2.5 text-xs space-y-1 ${
              isApproved
                ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#138808]"
                : "border-[#D1CCC0] bg-white text-[#4B5563]"
            }`}
          >
            <div className="font-bold flex items-center gap-1.5">
              {isApproved ? <CheckCircle2 size={14} /> : <Ban size={14} />}
              <span>
                {isApproved ? "Inspection Approved (Logged)" : "Dismissed as Unrelated (Logged)"} · Actor:{" "}
                {item.inspectionApproval.actor} (
                {item.inspectionApproval.reviewedBy || item.inspectionApproval.approvedByEmail})
              </span>
            </div>
            <div className="font-mono text-[11px]">
              Logged{" "}
              {formatCivicDate(
                item.inspectionApproval.reviewedAt || item.inspectionApproval.approvedAt
              )}
              {item.inspectionApproval.officerNote || item.inspectionApproval.notes
                ? ` · Note: ${item.inspectionApproval.officerNote || item.inspectionApproval.notes}`
                : ""}
            </div>
          </div>
        ) : (
          <div className="space-y-2 pt-1">
            <input
              type="text"
              aria-label="Officer inspection or dismissal note"
              value={noteValue}
              onChange={(e) => onNoteChange(e.target.value)}
              placeholder="Optional joint inspection note or reason for dismissal..."
              className="w-full h-9 px-3 rounded-md border border-[#D1CCC0] bg-white text-xs text-[#0B2545] focus:border-[#133B6B] focus:outline-none"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={reviewing}
                onClick={() => onReview("INSPECTION_APPROVED")}
                className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-md bg-[#0B2545] hover:bg-[#133B6B] disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                <ShieldCheck size={14} />
                <span>{reviewing ? "Saving…" : "Approve Preventive Inspection"}</span>
              </button>
              <button
                type="button"
                disabled={reviewing}
                onClick={() => onReview("DISMISSED_FALSE_POSITIVE")}
                className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] disabled:opacity-50 text-[#4B5563] text-xs font-bold cursor-pointer"
              >
                <Ban size={13} />
                <span>Dismiss as Unrelated</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </SpotlightCard>
  );
}
