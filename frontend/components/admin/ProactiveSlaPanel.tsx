"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  Activity,
  AlertTriangle,
  BellRing,
  Check,
  CheckCircle2,
  Flame,
  RefreshCw,
  Repeat,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";

import CountUp from "@/components/CountUp";
import SpotlightCard from "@/components/SpotlightCard";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { extractApiError } from "@/lib/api";
import {
  acknowledgeEscalationAlertApi,
  fetchEscalationAlerts,
  fetchSlaAtRisk,
  fetchSlaBottlenecks,
  triggerSlaEvaluation,
} from "@/lib/grievance-api";
import type {
  EscalationAlertItem,
  SlaAtRiskItem,
  SlaBottlenecksResponse,
} from "@/lib/grievance-store";

interface ProactiveSlaPanelProps {
  onInspectTicket: (ticketId: string) => void;
  onEscalateTicket: (numericId: number, ticketId: string) => Promise<void>;
}

const bottleneckChartConfig = {
  breachRate: { label: "Historical Breach Rate (%)", color: "#B91C1C" },
  avgHours: { label: "Avg Resolution (hrs)", color: "#1D4ED8" },
} satisfies ChartConfig;

function parseUtcDate(value?: string | null): string {
  if (!value) return "—";
  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}

export default function ProactiveSlaPanel({
  onInspectTicket,
  onEscalateTicket,
}: ProactiveSlaPanelProps) {
  const [atRiskItems, setAtRiskItems] = useState<SlaAtRiskItem[]>([]);
  const [alerts, setAlerts] = useState<EscalationAlertItem[]>([]);
  const [bottlenecks, setBottlenecks] = useState<SlaBottlenecksResponse | null>(null);
  const [departmentFilter, setDepartmentFilter] = useState("ALL");
  const [severityFilter, setSeverityFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [scanMessage, setScanMessage] = useState("");
  const [error, setError] = useState("");

  const loadAll = useCallback(async () => {
    setError("");
    const [riskRes, alertRes, bottleRes] = await Promise.all([
      fetchSlaAtRisk(false),
      fetchEscalationAlerts({
        department: departmentFilter,
        severity: severityFilter,
        includeAcknowledged: false,
      }),
      fetchSlaBottlenecks(),
    ]);
    setAtRiskItems(riskRes);
    setAlerts(alertRes);
    setBottlenecks(bottleRes);
  }, [departmentFilter, severityFilter]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      loadAll()
        .catch((cause) => {
          if (active) setError(extractApiError(cause, "Could not load proactive SLA telemetry."));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    });
    return () => {
      active = false;
    };
  }, [loadAll]);

  const handleRunLiveScan = async () => {
    if (scanning) return;
    setScanning(true);
    setError("");
    setScanMessage("");
    try {
      const summary = await triggerSlaEvaluation();
      setScanMessage(
        `Scanned ${summary.scannedCount} open tickets · ${summary.alertsCreated} new proactive alert${
          summary.alertsCreated === 1 ? "" : "s"
        } raised (${summary.breachedCount} breached, ${summary.highRiskCount} high risk, ${summary.recurringCount} recurring).`
      );
      await loadAll();
    } catch (cause) {
      setError(extractApiError(cause, "Failed to run proactive SLA scan."));
    } finally {
      setScanning(false);
    }
  };

  const handleAcknowledgeAlert = async (alertId: number) => {
    if (busyKey) return;
    setBusyKey(`ack:${alertId}`);
    setError("");
    try {
      await acknowledgeEscalationAlertApi(alertId);
      await loadAll();
    } catch (cause) {
      setError(extractApiError(cause, "Could not acknowledge escalation alert."));
    } finally {
      setBusyKey(null);
    }
  };

  const handleEscalateRow = async (item: SlaAtRiskItem) => {
    if (busyKey) return;
    setBusyKey(`esc:${item.grievanceId}`);
    setError("");
    try {
      await onEscalateTicket(item.grievanceDbId, item.grievanceId);
      setScanMessage(`Escalated ${item.grievanceId} to Rank #1 priority handling.`);
      await loadAll();
    } catch (cause) {
      setError(extractApiError(cause, "Could not escalate this grievance."));
    } finally {
      setBusyKey(null);
    }
  };

  const handleRowAckOrEscalate = async (item: SlaAtRiskItem) => {
    if (busyKey) return;
    setBusyKey(`row:${item.grievanceId}`);
    setError("");
    try {
      if (item.activeAlertIds.length > 0) {
        await Promise.all(
          item.activeAlertIds.map((aid) => acknowledgeEscalationAlertApi(aid))
        );
        setScanMessage(`Acknowledged alert(s) for ${item.grievanceId} and logged audit entry.`);
        await loadAll();
      } else {
        await onEscalateTicket(item.grievanceDbId, item.grievanceId);
        await loadAll();
      }
    } catch (cause) {
      setError(extractApiError(cause, "Could not process alert acknowledgment or escalation."));
    } finally {
      setBusyKey(null);
    }
  };

  const departmentOptions = useMemo(() => {
    const names = new Set<string>();
    bottlenecks?.departmentCategoryMetrics.forEach((m) => names.add(m.department));
    alerts.forEach((a) => names.add(a.department));
    atRiskItems.forEach((r) => names.add(r.department));
    return ["ALL", ...Array.from(names).sort()];
  }, [bottlenecks, alerts, atRiskItems]);

  const chartData = useMemo(
    () =>
      (bottlenecks?.departmentCategoryMetrics || []).slice(0, 8).map((row) => ({
        pair: `${row.department.split(" ")[0]} · ${row.category.split(" ")[0]}`,
        fullLabel: `${row.department} — ${row.category}`,
        breachRate: row.historicalBreachRate,
        avgHours: row.avgResolutionHours,
        p85Hours: row.p85ResolutionHours,
        slaHours: row.slaHours,
      })),
    [bottlenecks]
  );

  const kpis = bottlenecks?.kpis;
  const highOrBreachedCount = atRiskItems.filter(
    (item) => item.riskLevel === "BREACHED" || item.riskLevel === "HIGH"
  ).length;

  const progressBarTone = (item: SlaAtRiskItem) => {
    if (item.riskLevel === "BREACHED" || item.elapsedPct >= 100) return "bg-[#991B1B]";
    if (item.riskLevel === "HIGH" || item.elapsedPct >= 75) return "bg-[#DC2626]";
    if (item.riskLevel === "MEDIUM" || item.elapsedPct >= 50) return "bg-[#D97706]";
    return "bg-[#059669]";
  };

  const riskBadgeTone = (riskLevel: SlaAtRiskItem["riskLevel"]) => {
    if (riskLevel === "BREACHED") return "bg-[#FEF2F2] text-[#991B1B] border-[#FCA5A5]";
    if (riskLevel === "HIGH") return "bg-[#FFF1F2] text-[#B91C1C] border-[#FECACA]";
    if (riskLevel === "MEDIUM") return "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]";
    return "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]";
  };

  const severityTone = (severity: EscalationAlertItem["severity"]) => {
    if (severity === "CRITICAL") return "bg-[#991B1B] text-white border-[#991B1B]";
    if (severity === "HIGH") return "bg-[#DC2626] text-white border-[#DC2626]";
    return "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]";
  };

  return (
    <div className="space-y-6">
      {/* Header & Live Scan Action */}
      <SpotlightCard
        theme="light"
        spotlightColor="#1D4ED8"
        intensity={0.05}
        className="!rounded-lg !p-5 sm:!p-6 border border-[#E4E4E7] !bg-white !shadow-xs"
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-wider text-[#1D4ED8]">
              <Activity size={14} />
              <span>Proactive Escalations & Bottlenecks · Empirical p85 + Meta Prophet</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-[#18181B]">
              Proactive SLA Breach Prediction & Recurrence Radar
            </h2>
            <p className="text-sm text-[#52525B]">
              Detects predicted SLA overruns before deadlines expire, tracks chronic 30-day neighborhood recurrences, and highlights historical department bottlenecks.
            </p>
          </div>

          <button
            type="button"
            onClick={handleRunLiveScan}
            disabled={scanning}
            className="self-start md:self-center inline-flex items-center gap-2 h-10 px-4 rounded-md bg-[#18181B] hover:bg-[#27272A] text-white text-sm font-bold cursor-pointer disabled:opacity-60 shrink-0"
          >
            <RefreshCw size={15} className={scanning ? "animate-spin" : ""} />
            <span>{scanning ? "Running Live Scan…" : "Run Live SLA Scan"}</span>
          </button>
        </div>

        {scanMessage && (
          <div role="status" className="mt-4 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2.5 text-xs font-semibold text-[#047857] flex items-center gap-2">
            <CheckCircle2 size={15} />
            <span>{scanMessage}</span>
          </div>
        )}
        {error && (
          <div role="alert" className="mt-4 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs font-semibold text-[#B91C1C]">
            {error}
          </div>
        )}
      </SpotlightCard>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-[#E4E4E7] bg-[#E4E4E7] gap-px rounded-xl overflow-hidden shadow-xs">
        <div className="bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-bold uppercase text-[#B91C1C]">
              At-Risk Tickets (&gt;75% / Overrun)
            </span>
            <AlertTriangle size={16} className="text-[#B91C1C]" />
          </div>
          <div className="font-mono text-3xl font-extrabold text-[#18181B] mt-1.5 tabular-nums">
            <CountUp to={highOrBreachedCount} duration={0.7} />
          </div>
          <p className="text-xs text-[#52525B] mt-1">
            {kpis?.atRiskCount ?? atRiskItems.length} total watch &amp; critical tickets
          </p>
        </div>

        <div className="bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-bold uppercase text-[#B45309]">
              Active Pre-Breach Alerts
            </span>
            <BellRing size={16} className="text-[#B45309]" />
          </div>
          <div className="font-mono text-3xl font-extrabold text-[#18181B] mt-1.5 tabular-nums">
            <CountUp to={kpis?.activeAlertsCount ?? alerts.length} duration={0.7} />
          </div>
          <p className="text-xs text-[#52525B] mt-1">
            Unacknowledged proactive escalations
          </p>
        </div>

        <div className="bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-bold uppercase text-[#1D4ED8]">
              Chronic Recurring Issues
            </span>
            <Repeat size={16} className="text-[#1D4ED8]" />
          </div>
          <div className="font-mono text-3xl font-extrabold text-[#18181B] mt-1.5 tabular-nums">
            <CountUp to={kpis?.chronicRecurringCount ?? 0} duration={0.7} />
          </div>
          <p className="text-xs text-[#52525B] mt-1">
            &ge;3 similar reports within 30 days
          </p>
        </div>

        <div className="bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-bold uppercase text-[#991B1B]">
              Top Bottleneck Dept
            </span>
            <Flame size={16} className="text-[#991B1B]" />
          </div>
          <div className="text-lg font-extrabold text-[#18181B] mt-1.5 line-clamp-1">
            {kpis?.topBottleneckDepartment || "Evaluating…"}
          </div>
          <p className="font-mono text-xs font-semibold text-[#B91C1C] mt-1">
            {(kpis?.topBottleneckBreachRate ?? 0).toFixed(1)}% historical SLA breach rate
          </p>
        </div>
      </div>

      {/* Active Pre-Emptive Escalation Alerts */}
      <section className="rounded-lg border border-[#E4E4E7] bg-white p-5 space-y-4 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base sm:text-lg font-extrabold text-[#18181B] flex items-center gap-2">
              <ShieldAlert size={18} className="text-[#B91C1C]" />
              Pre-Emptive Escalation Alerts ({alerts.length})
            </h3>
            <p className="text-xs text-[#52525B]">
              Generated automatically at &ge;75% SLA elapsed, predicted p85+Prophet overrun, or chronic recurrence.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter escalation alerts by department"
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
              className="h-9 rounded-md border border-[#D4D4D8] bg-[#FAFAFA] px-2.5 text-xs font-semibold text-[#18181B]"
            >
              {departmentOptions.map((dept) => (
                <option key={dept} value={dept}>
                  {dept === "ALL" ? "All Departments" : dept}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter escalation alerts by severity"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              className="h-9 rounded-md border border-[#D4D4D8] bg-[#FAFAFA] px-2.5 text-xs font-semibold text-[#18181B]"
            >
              <option value="ALL">All Severities</option>
              <option value="CRITICAL">CRITICAL</option>
              <option value="HIGH">HIGH</option>
              <option value="MEDIUM">MEDIUM</option>
            </select>
          </div>
        </div>

        {loading && !alerts.length ? (
          <p className="text-xs font-mono text-[#52525B] py-4">Loading escalation alerts…</p>
        ) : alerts.length === 0 ? (
          <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] px-4 py-6 text-center text-sm text-[#52525B]">
            No unacknowledged escalation alerts match these filters. Click <strong>Run Live SLA Scan</strong> to sweep open tickets.
          </div>
        ) : (
          <div className="space-y-2.5">
            {alerts.map((alert) => (
              <div
                key={alert.id}
                className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3.5"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`font-mono text-[10px] font-bold px-2 py-0.5 rounded border ${severityTone(alert.severity)}`}>
                      {alert.severity}
                    </span>
                    <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-white border border-[#E4E4E7] text-[#18181B]">
                      {alert.alertType.replaceAll("_", " ")}
                    </span>
                    <button
                      type="button"
                      onClick={() => onInspectTicket(alert.grievanceId)}
                      className="font-mono text-xs font-extrabold text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      {alert.grievanceId}
                    </button>
                    {alert.rootIncidentId && (
                      <span className="font-mono text-[11px] text-[#52525B]">
                        {alert.rootIncidentId}
                      </span>
                    )}
                    <span className="text-xs font-semibold text-[#52525B]">
                      {alert.department}
                    </span>
                  </div>
                  <p className="text-sm text-[#18181B]">{alert.message}</p>
                  <span className="block font-mono text-[11px] text-[#71717A]">
                    Raised {parseUtcDate(alert.createdAt)}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={busyKey === `ack:${alert.id}`}
                  onClick={() => handleAcknowledgeAlert(alert.id)}
                  className="self-start lg:self-center inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-[#D4D4D8] bg-white hover:bg-[#18181B] hover:text-white text-xs font-bold text-[#18181B] cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
                >
                  <Check size={14} />
                  <span>{busyKey === `ack:${alert.id}` ? "Saving…" : "Acknowledge"}</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* At-Risk Queue Table */}
      <section className="rounded-lg border border-[#E4E4E7] bg-white p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base sm:text-lg font-extrabold text-[#18181B]">
              Open At-Risk SLA Queue ({atRiskItems.length})
            </h3>
            <p className="text-xs text-[#52525B]">
              Ranked by risk tier (BREACHED, HIGH, MEDIUM) blending p85 historical resolution durations with 7-day surge load.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto rounded-md border border-[#E4E4E7]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[#FAFAFA] border-b border-[#E4E4E7] font-mono text-[11px] uppercase text-[#52525B]">
              <tr>
                <th className="py-2.5 px-3">Ticket / Incident</th>
                <th className="py-2.5 px-3">Department</th>
                <th className="py-2.5 px-3 min-w-[180px]">SLA Progress</th>
                <th className="py-2.5 px-3">Predicted Delay</th>
                <th className="py-2.5 px-3">Recurrence</th>
                <th className="py-2.5 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E4E7]">
              {atRiskItems.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-sm text-[#52525B]">
                    No open tickets currently exceed 50% SLA or predicted overrun thresholds.
                  </td>
                </tr>
              ) : (
                atRiskItems.map((item) => {
                  const pctWidth = Math.min(100, Math.max(4, item.elapsedPct));
                  const hasAlerts = item.activeAlertIds.length > 0;
                  return (
                    <tr key={item.grievanceId} className="hover:bg-[#FAFAFA]">
                      <td className="py-3 px-3 align-top">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onInspectTicket(item.grievanceId)}
                            className="font-mono font-extrabold text-[#1D4ED8] hover:underline cursor-pointer"
                          >
                            {item.grievanceId}
                          </button>
                          {item.rootIncidentId && (
                            <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[#F4F4F5] border border-[#E4E4E7] text-[#18181B]">
                              {item.rootIncidentId}
                            </span>
                          )}
                          <span className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded border ${riskBadgeTone(item.riskLevel)}`}>
                            {item.riskLevel}
                          </span>
                        </div>
                        <p className="text-[#52525B] mt-1 line-clamp-1 max-w-xs">
                          {item.title || item.category}
                        </p>
                      </td>

                      <td className="py-3 px-3 align-top">
                        <div className="font-semibold text-[#18181B]">{item.department}</div>
                        <div className="text-[#71717A] mt-0.5">
                          {item.ward || "Nanded"} · {item.slaHours}h SLA
                        </div>
                      </td>

                      <td className="py-3 px-3 align-top">
                        <div className="flex items-center justify-between font-mono text-[11px] mb-1">
                          <span className="font-bold text-[#18181B]">{item.elapsedPct.toFixed(0)}%</span>
                          <span className="text-[#52525B]">
                            {item.remainingHours > 0
                              ? `${item.remainingHours.toFixed(1)}h left`
                              : "Overdue"}
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-[#F4F4F5] overflow-hidden border border-[#E4E4E7]">
                          <div
                            className={`h-full rounded-full transition-all ${progressBarTone(item)}`}
                            style={{ width: `${pctWidth}%` }}
                          />
                        </div>
                      </td>

                      <td className="py-3 px-3 align-top">
                        {item.predictedOverrunHours > 0 ? (
                          <span className="font-mono font-bold text-[#B91C1C]">
                            +{item.predictedOverrunHours.toFixed(1)}h overrun
                          </span>
                        ) : (
                          <span className="font-mono font-semibold text-[#047857]">On Track</span>
                        )}
                        <div className="font-mono text-[10px] text-[#71717A] mt-0.5">
                          p85 {item.p85ResolutionHours.toFixed(1)}h × {item.prophetSurgeFactor.toFixed(2)}x
                          {item.usedDepartmentFallback ? " (Dept avg)" : ""}
                        </div>
                      </td>

                      <td className="py-3 px-3 align-top">
                        {item.isRecurring ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold px-2 py-0.5 rounded border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]">
                              <Repeat size={11} />
                              Recurring ({item.recurrenceCount}× / 30d)
                            </span>
                            {item.recurrenceReason && (
                              <p className="text-[11px] text-[#52525B] max-w-[200px] line-clamp-2">
                                {item.recurrenceReason}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="text-[#71717A]">Single ({item.recurrenceCount}×)</span>
                        )}
                      </td>

                      <td className="py-3 px-3 text-right align-top">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={busyKey === `row:${item.grievanceId}`}
                            onClick={() => handleRowAckOrEscalate(item)}
                            className={`h-7 px-2.5 rounded border text-xs font-bold cursor-pointer transition-colors whitespace-nowrap ${
                              hasAlerts
                                ? "border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8]"
                                : "border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C]"
                            }`}
                          >
                            {busyKey === `row:${item.grievanceId}`
                              ? "Working…"
                              : hasAlerts
                              ? "Acknowledge Alert"
                              : "Escalate Rank #1"}
                          </button>
                          {hasAlerts && item.status !== "Escalated to Rank #1" && (
                            <button
                              type="button"
                              disabled={busyKey === `esc:${item.grievanceId}`}
                              onClick={() => handleEscalateRow(item)}
                              className="h-7 px-2.5 rounded border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-xs font-bold text-[#B91C1C] cursor-pointer whitespace-nowrap"
                            >
                              {busyKey === `esc:${item.grievanceId}` ? "…" : "Escalate"}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onInspectTicket(item.grievanceId)}
                            className="h-7 px-2 rounded border border-[#D4D4D8] bg-white hover:bg-[#18181B] hover:text-white text-xs font-semibold text-[#18181B] cursor-pointer"
                          >
                            Inspect
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bottleneck Insights Chart & Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-lg border border-[#E4E4E7] bg-white p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E4E7] pb-3">
            <div>
              <h3 className="text-base font-extrabold text-[#18181B]">
                Historical SLA Breach Rate by Department &amp; Category
              </h3>
              <p className="text-xs text-[#52525B]">
                Empirical breach rate (%) and average resolution hours from Mock Grievance History &amp; closed cases
              </p>
            </div>
            <TrendingUp size={17} className="text-[#1D4ED8]" />
          </div>

          {chartData.length > 0 ? (
            <ChartContainer config={bottleneckChartConfig} className="h-[240px] w-full">
              <BarChart accessibilityLayer data={chartData} margin={{ left: 4, right: 12 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="#E4E4E7" />
                <XAxis dataKey="pair" tickLine={false} axisLine={false} fontSize={11} />
                <YAxis tickLine={false} axisLine={false} fontSize={11} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Bar dataKey="breachRate" fill="var(--color-breachRate)" radius={[4, 4, 0, 0]} />
                <Bar dataKey="avgHours" fill="var(--color-avgHours)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ChartContainer>
          ) : (
            <div className="h-[200px] flex items-center justify-center text-xs text-[#52525B]">
              No historical bottleneck metrics yet.
            </div>
          )}
        </div>

        <div className="lg:col-span-5 rounded-lg border border-[#E4E4E7] bg-white p-5 space-y-3 shadow-xs">
          <h3 className="text-base font-extrabold text-[#18181B]">
            Bottleneck Pairs &amp; Meta Prophet Surge Flags
          </h3>
          <div className="space-y-2.5 max-h-[260px] overflow-y-auto pr-1">
            {(bottlenecks?.departmentCategoryMetrics || []).slice(0, 6).map((row) => (
              <div
                key={`${row.department}-${row.category}`}
                className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3 text-xs space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-[#18181B]">{row.department}</span>
                  <span
                    className={`font-mono font-bold px-2 py-0.5 rounded border ${
                      row.historicalBreachRate >= 50
                        ? "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]"
                        : "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]"
                    }`}
                  >
                    {row.historicalBreachRate.toFixed(1)}% Breach
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[#52525B]">
                  <span>{row.category}</span>
                  <span className="font-mono">
                    avg {row.avgResolutionHours.toFixed(1)}h · p85 {row.p85ResolutionHours.toFixed(1)}h / {row.slaHours}h SLA
                  </span>
                </div>
                {row.prophetSurgeFlag && (
                  <div className="inline-flex items-center gap-1 font-mono text-[10px] font-bold text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] px-2 py-0.5 rounded">
                    Prophet 7d Surge ({row.prophetSurgeFactor.toFixed(2)}x · ~{row.prophet7dPredicted.toFixed(0)} predicted)
                  </div>
                )}
              </div>
            ))}
          </div>

          {bottlenecks && bottlenecks.topRecurringWards.length > 0 && (
            <div className="pt-2 border-t border-[#E4E4E7] space-y-1.5">
              <span className="font-mono text-[11px] font-bold uppercase text-[#1D4ED8] block">
                Top Wards (30d Window)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {bottlenecks.topRecurringWards.slice(0, 5).map((w) => (
                  <span
                    key={`${w.ward}-${w.category}`}
                    className={`font-mono text-[11px] px-2 py-1 rounded border ${
                      w.isChronic
                        ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] font-bold"
                        : "border-[#E4E4E7] bg-[#FAFAFA] text-[#52525B]"
                    }`}
                  >
                    {w.ward} ({w.category.split(" ")[0]}): {w.complaintCount30d}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
