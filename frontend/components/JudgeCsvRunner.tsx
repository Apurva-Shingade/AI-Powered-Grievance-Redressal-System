"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  ExternalLink,
  FileSpreadsheet,
  GitBranch,
  Loader2,
  Play,
  ShieldAlert,
  Sparkles,
  UploadCloud,
} from "lucide-react";

import SpotlightCard from "@/components/SpotlightCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { extractApiError, isJwtExpired } from "@/lib/api";
import { uploadJudgeBatchCsv } from "@/lib/grievance-api";
import type {
  BatchCsvRowResult,
  BatchCsvUploadResponse,
  ObservabilityPolicyTier,
} from "@/lib/grievance-store";

export interface JudgeCsvRunnerProps {
  onBatchCompleted?: (result: BatchCsvUploadResponse) => void;
  onSelectTrace?: (traceId: string, grievanceId: string) => void;
  compactHeader?: boolean;
}

const SAMPLE_JUDGE_CSV = [
  "complaint_text,ward,latitude,longitude,category,language",
  '"Broken main drinking water pipeline burst flooding lane 3 near Shivaji Nagar since morning",Ward 4 · Shivaji Nagar,19.1628,77.3112,Water Supply,en',
  '"Broken main drinking water pipeline burst flooding lane 3 near Shivaji Nagar reported nearby",Ward 4 · Shivaji Nagar,19.1635,77.3118,Water Supply,en',
  '"Anonymous allegation of bribe demand and harassment at Ward office — urgent collector intervention needed",Ward 2 · WaziraBad,19.1604,77.3145,,en',
  '"Deep pothole and broken road surface outside Government Hospital gate blocking ambulance entry",Ward 7 · Station Road,19.1551,77.3089,Roads & Infrastructure,en',
  '"Please check urgent issue soon",Ward 1,, , ,en',
].join("\n");

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function downloadBlob(content: string, filename: string): void {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function tierBadgeClasses(tier?: ObservabilityPolicyTier): { label: string; classes: string } {
  if (tier === "TIER_1_SENSITIVE") {
    return {
      label: "Tier 1 · Sensitive Hold",
      classes: "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]",
    };
  }
  if (tier === "TIER_3_CLARIFICATION") {
    return {
      label: "Tier 3 · Clarification",
      classes: "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]",
    };
  }
  return {
    label: "Tier 2 · Routine Auto",
    classes: "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]",
  };
}

function decisionPillClasses(row: BatchCsvRowResult): string {
  const upper = (row.decision || "").toUpperCase();
  if (row.status !== "PROCESSED") {
    return "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]";
  }
  if (upper === "HUMAN_REVIEW") {
    return "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]";
  }
  if (upper === "CLARIFICATION_NEEDED") {
    return "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]";
  }
  if (upper === "DUPLICATE_LINKED") {
    return "border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9]";
  }
  return "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]";
}

function subscribeAuthStorage(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", callback);
  window.addEventListener("lokvani:unauthorized", callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener("lokvani:unauthorized", callback);
  };
}

function readHasValidTokenSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  const token = localStorage.getItem("token");
  return Boolean(token) && !isJwtExpired(token);
}

export default function JudgeCsvRunner({
  onBatchCompleted,
  onSelectTrace,
  compactHeader = false,
}: JudgeCsvRunnerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState<boolean>(false);
  const [running, setRunning] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [result, setResult] = useState<BatchCsvUploadResponse | null>(null);
  const hasValidToken = useSyncExternalStore(
    subscribeAuthStorage,
    readHasValidTokenSnapshot,
    () => false
  );

  const acceptFile = (file: File | undefined | null) => {
    if (!file) return;
    setError("");
    if (!file.name.toLowerCase().endsWith(".csv") && file.type !== "text/csv") {
      setError("Please select a .csv file containing complaint_text or description columns.");
      return;
    }
    if (file.size > 900 * 1024) {
      setError("CSV file exceeds 900 KB batch limit. Please split into <= 100 rows per run.");
      return;
    }
    setSelectedFile(file);
  };

  const executeBatchFile = async (fileToRun: File) => {
    if (typeof window !== "undefined") {
      const token = localStorage.getItem("token");
      if (!token || isJwtExpired(token)) {
        setError("Please sign in as an Officer or Citizen first to run batch ingestion.");
        return;
      }
    }

    setRunning(true);
    setError("");
    try {
      const response = await uploadJudgeBatchCsv(fileToRun);
      setResult(response);
      onBatchCompleted?.(response);
    } catch (err) {
      setError(extractApiError(err, "Batch CSV ingestion failed. Check CSV columns and try again."));
    } finally {
      setRunning(false);
    }
  };

  const handleRunSelected = async () => {
    if (!selectedFile) {
      setError("Choose or drop a .csv file before running the batch pipeline.");
      return;
    }
    await executeBatchFile(selectedFile);
  };

  const handleRunSampleDemo = async () => {
    const sampleFile = new File([SAMPLE_JUDGE_CSV], "hackfusion_judge_sample.csv", {
      type: "text/csv",
    });
    setSelectedFile(sampleFile);
    await executeBatchFile(sampleFile);
  };

  const handleExportResultsCsv = () => {
    if (!result) return;
    const headers = [
      "row_number",
      "status",
      "grievance_id",
      "root_incident_id",
      "is_grouped",
      "category",
      "ward",
      "policy_tier",
      "decision",
      "work_order_id",
      "precedent_count",
      "top_precedent_id",
      "top_precedent_similarity",
      "total_latency_ms",
      "trace_id",
      "langfuse_url",
      "error",
    ];
    const lines = [
      headers.join(","),
      ...result.results.map((r) =>
        [
          r.rowNumber,
          r.status,
          r.grievanceId ?? "",
          r.rootIncidentId ?? "",
          r.isGrouped,
          r.category ?? "",
          r.ward ?? "",
          r.policyTier ?? "",
          r.decision ?? "",
          r.workOrderId ?? "",
          r.precedentCount,
          r.topPrecedentId ?? "",
          r.topPrecedentSimilarity !== undefined ? `${(r.topPrecedentSimilarity * 100).toFixed(1)}%` : "",
          r.totalLatencyMs.toFixed(2),
          r.traceId ?? "",
          r.langfuseUrl ?? "",
          r.error ?? "",
        ]
          .map(escapeCsvCell)
          .join(",")
      ),
    ];
    downloadBlob(lines.join("\n"), `lokvani_batch_results_${Date.now()}.csv`);
  };

  const tier1 = result?.tierCounts?.TIER_1_SENSITIVE ?? 0;
  const tier2 = result?.tierCounts?.TIER_2_ROUTINE ?? 0;
  const tier3 = result?.tierCounts?.TIER_3_CLARIFICATION ?? 0;

  return (
    <div className="space-y-5">
      <SpotlightCard
        theme="light"
        spotlightColor="#1D4ED8"
        intensity={0.05}
        borderGlow={0.2}
        className="!rounded-xl !p-5 sm:!p-6 border border-border !bg-card !shadow-xs"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]">
                <FileSpreadsheet className="h-4 w-4" />
              </span>
              <h2 className={compactHeader ? "text-base font-extrabold text-foreground" : "text-xl font-extrabold text-foreground"}>
                Judge CSV Batch Runner & RAG Pipeline Verifier
              </h2>
              <Badge
                variant="outline"
                className="rounded-full border-[#BFDBFE] bg-[#EFF6FF] px-2.5 font-mono text-[11px] font-semibold text-[#1D4ED8]"
              >
                Max 100 rows / CSV
              </Badge>
            </div>
            <p className="text-sm text-muted-foreground leading-relaxed max-w-3xl">
              Upload any test CSV with <code className="font-mono text-xs text-foreground">complaint_text</code> or{" "}
              <code className="font-mono text-xs text-foreground">description</code> (optional{" "}
              <code className="font-mono text-xs text-foreground">ward</code>,{" "}
              <code className="font-mono text-xs text-foreground">latitude</code>,{" "}
              <code className="font-mono text-xs text-foreground">longitude</code>,{" "}
              <code className="font-mono text-xs text-foreground">category</code>). Each row runs through Triage → 72h/1km
              Duplicate Clustering → 3-Tier LangGraph Gate → Work Orders & SLA Alerts → Mock History ChromaDB RAG →
              Langfuse & <code className="font-mono text-xs text-foreground">/observability</code> traces.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => downloadBlob(SAMPLE_JUDGE_CSV, "hackfusion_judge_sample.csv")}
              className="border-input bg-card hover:bg-muted text-foreground font-semibold cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download Sample CSV</span>
            </Button>

            {hasValidToken && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={running}
                onClick={() => void handleRunSampleDemo()}
                className="border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE] font-semibold cursor-pointer"
              >
                {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                <span>Run 5-Row Live Demo CSV</span>
              </Button>
            )}
          </div>
        </div>

        {!hasValidToken ? (
          <div className="mt-4 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-sm text-[#92400E]">
              <ShieldAlert className="h-4 w-4 text-[#B45309] shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Sign in to ingest live CSV batches</p>
                <p className="text-xs text-[#B45309] mt-0.5">
                  Viewing traces on <code className="font-mono">/observability</code> is public, while writing new tickets to PostgreSQL & Langfuse requires an active Citizen or Officer session.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Link
                href="/auth/login/admin"
                className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-xs font-bold text-primary-foreground hover:bg-primary/90"
              >
                Officer Login
              </Link>
              <Link
                href="/auth/login/user"
                className="inline-flex h-8 items-center rounded-md border border-input bg-card px-3 text-xs font-semibold text-foreground hover:bg-muted"
              >
                Citizen Login
              </Link>
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                acceptFile(e.dataTransfer.files?.[0]);
              }}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={`rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors cursor-pointer ${
                dragging
                  ? "border-[#1D4ED8] bg-[#EFF6FF]/60"
                  : selectedFile
                  ? "border-[#A7F3D0] bg-[#ECFDF5]/40"
                  : "border-input bg-background hover:border-[#93C5FD] hover:bg-muted/40"
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => acceptFile(e.target.files?.[0])}
              />
              <div className="flex flex-col items-center gap-2">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]">
                  <UploadCloud className="h-5 w-5" />
                </span>
                {selectedFile ? (
                  <>
                    <p className="text-sm font-bold text-foreground">
                      Selected: <span className="font-mono text-[#1D4ED8]">{selectedFile.name}</span>{" "}
                      <span className="text-xs font-normal text-muted-foreground">
                        ({Math.max(1, Math.round(selectedFile.size / 1024))} KB)
                      </span>
                    </p>
                    <p className="text-xs text-muted-foreground">Click to swap CSV or click Run Full Pipeline below.</p>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-bold text-foreground">
                      Drop your Judge Test CSV here, or click to browse
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Supports UTF-8 CSVs with complaint_text/description + optional ward, latitude, longitude, category
                    </p>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="font-mono text-[11px] text-muted-foreground flex items-center gap-1.5">
                <Database className="h-3.5 w-3.5 text-[#047857]" />
                Queries seeded 800-record HackFusion mock_grievance_history RAG + runs post-batch SLA risk scan.
              </span>

              <Button
                type="button"
                variant="default"
                size="lg"
                disabled={!selectedFile || running}
                onClick={() => void handleRunSelected()}
                className="font-bold cursor-pointer"
              >
                {running ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Processing Batch Pipeline…</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" />
                    <span>Run Full Pipeline</span>
                  </>
                )}
              </Button>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-center gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </SpotlightCard>

      {result && (
        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="border-b border-border pb-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base font-extrabold text-foreground flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-[#047857]" />
                  <span>Batch Results — {result.filename}</span>
                </CardTitle>
                <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                  Completed in {(result.totalBatchLatencyMs / 1000).toFixed(2)}s · {result.slaAlertsCreated} new SLA pre-breach alert(s) scanned
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleExportResultsCsv}
                className="border-input bg-card hover:bg-muted text-foreground font-semibold cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download Results CSV</span>
              </Button>
            </div>

            <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <div className="rounded-lg border border-border bg-background px-3 py-2">
                <span className="font-mono text-[10px] font-bold uppercase text-muted-foreground">Processed</span>
                <p className="font-mono text-lg font-extrabold text-foreground">
                  {result.processedCount}/{result.totalRows}
                </p>
              </div>
              <div className="rounded-lg border border-[#DDD6FE] bg-[#F5F3FF]/60 px-3 py-2">
                <span className="font-mono text-[10px] font-bold uppercase text-[#6D28D9]">Clustered Dups</span>
                <p className="font-mono text-lg font-extrabold text-[#6D28D9]">{result.duplicateGroupedCount}</p>
              </div>
              <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2]/60 px-3 py-2">
                <span className="font-mono text-[10px] font-bold uppercase text-[#B91C1C]">Tier 1 Hold</span>
                <p className="font-mono text-lg font-extrabold text-[#B91C1C]">{tier1}</p>
              </div>
              <div className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5]/60 px-3 py-2">
                <span className="font-mono text-[10px] font-bold uppercase text-[#047857]">Tier 2 Auto</span>
                <p className="font-mono text-lg font-extrabold text-[#047857]">{tier2}</p>
              </div>
              <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB]/60 px-3 py-2">
                <span className="font-mono text-[10px] font-bold uppercase text-[#B45309]">Tier 3 Clarify</span>
                <p className="font-mono text-lg font-extrabold text-[#B45309]">{tier3}</p>
              </div>
              <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]/60 px-3 py-2">
                <span className="font-mono text-[10px] font-bold uppercase text-[#1D4ED8]">SLA Alerts</span>
                <p className="font-mono text-lg font-extrabold text-[#1D4ED8]">{result.slaAlertsCreated}</p>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border bg-muted/50 font-mono text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    <th className="px-4 py-3">#</th>
                    <th className="px-4 py-3">Ticket / Cluster</th>
                    <th className="px-4 py-3">Category & Ward</th>
                    <th className="px-4 py-3">Policy Tier & Decision</th>
                    <th className="px-4 py-3">HackFusion RAG Match</th>
                    <th className="px-4 py-3">Latency</th>
                    <th className="px-4 py-3 text-right">Observability Trace</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-xs">
                  {result.results.map((row) => {
                    const tierMeta = tierBadgeClasses(row.policyTier);
                    return (
                      <tr key={row.rowNumber} className="hover:bg-muted/30 transition-colors">
                        <td className="px-4 py-3 font-mono font-bold text-muted-foreground">
                          {row.rowNumber}
                        </td>
                        <td className="px-4 py-3">
                          {row.grievanceId ? (
                            <div className="space-y-1">
                              <span className="font-mono font-bold text-foreground block">
                                {row.grievanceId}
                              </span>
                              <div className="flex flex-wrap items-center gap-1">
                                {row.rootIncidentId && (
                                  <span className="font-mono text-[10px] text-muted-foreground">
                                    {row.rootIncidentId}
                                  </span>
                                )}
                                {row.isGrouped && (
                                  <Badge
                                    variant="outline"
                                    className="rounded border-[#DDD6FE] bg-[#F5F3FF] px-1.5 py-0 font-mono text-[10px] font-semibold text-[#6D28D9]"
                                  >
                                    Clustered
                                  </Badge>
                                )}
                              </div>
                            </div>
                          ) : (
                            <span className="font-mono text-[11px] text-[#B91C1C]">
                              {row.status}: {row.error || "Skipped"}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-foreground">{row.category || "—"}</div>
                          <div className="text-[11px] text-muted-foreground">{row.ward || "—"}</div>
                        </td>
                        <td className="px-4 py-3">
                          {row.status === "PROCESSED" ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge
                                variant="outline"
                                className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${tierMeta.classes}`}
                              >
                                {tierMeta.label}
                              </Badge>
                              <Badge
                                variant="outline"
                                className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold ${decisionPillClasses(row)}`}
                              >
                                {row.decision || row.status}
                              </Badge>
                            </div>
                          ) : (
                            <Badge
                              variant="outline"
                              className="rounded border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 font-mono text-[10px] font-bold text-[#B91C1C]"
                            >
                              {row.status}
                            </Badge>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px]">
                          {row.precedentCount > 0 ? (
                            <span className="text-foreground">
                              {row.topPrecedentId || `${row.precedentCount} match(es)`}{" "}
                              {row.topPrecedentSimilarity !== undefined && (
                                <span className="text-[#047857] font-bold">
                                  ({(row.topPrecedentSimilarity * 100).toFixed(0)}%)
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">0 matches</span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-muted-foreground tabular-nums">
                          {row.totalLatencyMs.toFixed(1)} ms
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {row.grievanceId && row.traceId && (
                              onSelectTrace ? (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="xs"
                                  onClick={() => onSelectTrace(row.traceId!, row.grievanceId!)}
                                  className="border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE] font-mono text-[11px] font-semibold cursor-pointer"
                                >
                                  <GitBranch className="h-3 w-3" />
                                  <span>Inspect</span>
                                </Button>
                              ) : (
                                <Link
                                  href={`/observability?grievance_id=${encodeURIComponent(row.grievanceId)}`}
                                  className="inline-flex h-6 items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 font-mono text-[11px] font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE]"
                                >
                                  <Activity className="h-3 w-3" />
                                  <span>Trace</span>
                                </Link>
                              )
                            )}
                            {row.langfuseUrl && (
                              <a
                                href={row.langfuseUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex h-6 items-center gap-1 rounded-md bg-primary px-2 font-mono text-[11px] font-semibold text-primary-foreground hover:bg-primary/90"
                              >
                                <span>Langfuse</span>
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
