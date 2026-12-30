"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCode2,
  FolderUp,
  History,
  Layers,
  MapPin,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Upload,
} from "lucide-react";

import SectionDropdown from "@/components/ui/SectionDropdown";
import { useDebounce } from "@/hooks/use-debounce";
import { extractApiError } from "@/lib/api";
import { useAdminSession } from "@/lib/admin-auth";
import { playAlert, playNotification } from "@/lib/sound";
import {
  activatePolicyLabSnapshot,
  applyLivePolicyUpdate,
  fetchActivePolicy,
  fetchC001LabComparison,
  fetchPolicyBatchCompare,
  fetchPolicyHistory,
  fetchPolicyLabCases,
  fetchPolicySurgeForecast,
  runPolicyLabHarness,
  supplementMissingGrievanceFields,
  testInvalidV3Snapshot,
  transitionPolicyLabCaseStage,
  triggerPolicyEscalationSweep,
  uploadPolicyLabSnapshot,
} from "@/lib/grievance-api";
import {
  formatCivicDate,
  type ActivePolicyResponse,
  type C001ComparisonResponse,
  type LivePolicyApplyResponse,
  type PolicyBatchCompareResponse,
  type PolicyLabCasesResponse,
  type PolicyLabHarnessResponse,
  type PolicyLabStage,
  type PolicySurgeForecastResponse,
  type PolicyVersionHistoryItem,
  type SnapshotActivationResponse,
} from "@/lib/grievance-store";

interface LivePolicyManagerPanelProps {
  onPolicyApplied?: () => void;
}

const PRESET_V2 = {
  version: "V2",
  category_id: "C003",
  category_name: "Water Supply",
  department_id: "D002",
  sla_days: 3,
  required_fields: [
    {
      name: "nearest_landmark",
      label: "Nearest Landmark",
      type: "text",
      required: true,
      placeholder: "e.g., Near Gandhi Chowk water tank",
    },
  ],
};

const PRESET_V3 = {
  version: "V3",
  category_id: "C003",
  category_name: "Water Supply",
  department_id: "D003",
  sla_days: 5,
  required_fields: [
    {
      name: "nearest_landmark",
      label: "Nearest Landmark",
      type: "text",
      required: true,
      placeholder: "e.g., Near Gandhi Chowk water tank",
    },
  ],
};

const PRESET_V4 = {
  version: "V4",
  category_id: "C001",
  category_name: "Roads and Infrastructure",
  department_id: "D001",
  sla_days: 2,
  required_fields: [
    {
      name: "road_segment",
      label: "Affected Road / Crossing",
      type: "text",
      required: true,
      placeholder: "e.g., Shivaji Nagar main flyover",
    },
  ],
};

const PRESET_INVALID_SKIP = {
  version: "V4",
  category_id: "C003",
  department_id: "D999_UNKNOWN",
  sla_days: -1,
  required_fields: [{ name: "broken_field" }],
};

function isSafeExternalUrl(url?: string): url is string {
  if (!url) return false;
  return (
    url.startsWith("https://") ||
    url.startsWith("http://localhost") ||
    url.startsWith("http://127.0.0.1")
  );
}

export default function LivePolicyManagerPanel({ onPolicyApplied }: LivePolicyManagerPanelProps) {
  const session = useAdminSession();
  const sessionToken = session?.token;
  const isDistrict = session?.level === "DISTRICT";
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [activePolicy, setActivePolicy] = useState<ActivePolicyResponse | null>(null);
  const [history, setHistory] = useState<PolicyVersionHistoryItem[]>([]);
  const [c001Preview, setC001Preview] = useState<C001ComparisonResponse | null>(null);
  const [previewTaluka, setPreviewTaluka] = useState("Nanded");

  const [jsonText, setJsonText] = useState<string>(() => JSON.stringify(PRESET_V2, null, 2));
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [ruleSearch, setRuleSearch] = useState("");
  const [ruleLimit, setRuleLimit] = useState(10);
  const debouncedRuleSearch = useDebounce(ruleSearch, 300);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);

  // 4-CSV Snapshot Upload states (for testing invalid_V3 copies cleanly)
  const [uploadVersionTag, setUploadVersionTag] = useState("V3");
  const [deptCsvFile, setDeptCsvFile] = useState<File | null>(null);
  const [masterCsvFile, setMasterCsvFile] = useState<File | null>(null);
  const [localCsvFile, setLocalCsvFile] = useState<File | null>(null);
  const [fieldsCsvFile, setFieldsCsvFile] = useState<File | null>(null);
  const [selectedInvalidFixture, setSelectedInvalidFixture] = useState<
    "unsafe_closure.csv" | "duplicate_id.csv" | "unknown_department.csv" | "unknown_field.csv"
  >("unsafe_closure.csv");
  const [escalationStatus, setEscalationStatus] = useState<string>("");
  const [harnessReport, setHarnessReport] = useState<PolicyLabHarnessResponse | null>(null);
  const [runningHarness, setRunningHarness] = useState(false);

  // Batch comparison (NEW vs OPEN, 2026-12-29), Surge forecast, and C001 follow-up form states
  const [batchDate, setBatchDate] = useState("2026-12-29");
  const [batchReport, setBatchReport] = useState<PolicyBatchCompareResponse | null>(null);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchError, setBatchError] = useState("");
  const [surgeData, setSurgeData] = useState<PolicySurgeForecastResponse | null>(null);
  const [surgeLoading, setSurgeLoading] = useState(false);
  const [surgeError, setSurgeError] = useState("");
  const [followUpDrafts, setFollowUpDrafts] = useState<Record<string, string>>({});
  const [followUpSubmitting, setFollowUpSubmitting] = useState(false);
  const [followUpStatus, setFollowUpStatus] = useState<{ kind: "ok" | "err"; message: string } | null>(null);

  // V1 / V2 / V3 / INVALID_V3 / V4 Complaint Stage Queue inside Admin Lab
  const [labStageFilter, setLabStageFilter] = useState<"ALL" | PolicyLabStage>("ALL");
  const [labCasesData, setLabCasesData] = useState<PolicyLabCasesResponse | null>(null);
  const [stageBusyId, setStageBusyId] = useState<string | null>(null);
  const [stageNotice, setStageNotice] = useState<{ kind: "ok" | "err"; message: string } | null>(null);

  const [applyOutcome, setApplyOutcome] = useState<{
    kind: "applied" | "idempotent" | "rejected";
    message: string;
    detail?: LivePolicyApplyResponse | SnapshotActivationResponse;
  } | null>(null);
  const [loadError, setLoadError] = useState("");

  const loadAll = useCallback(async (taluka = previewTaluka) => {
    setLoading(true);
    try {
      const [policyData, historyData, c001Data, casesData] = await Promise.all([
        fetchActivePolicy(),
        fetchPolicyHistory(),
        fetchC001LabComparison(taluka),
        fetchPolicyLabCases("ALL", 100),
      ]);
      setActivePolicy(policyData);
      setHistory(historyData);
      setC001Preview(c001Data);
      setLabCasesData(casesData);
      setLoadError("");
    } catch (cause) {
      setLoadError(extractApiError(cause, "Could not load live policy state."));
    } finally {
      setLoading(false);
    }
  }, [previewTaluka]);

  const handleStageTransition = async (
    grievanceId: string,
    targetStage: PolicyLabStage,
    reason: string,
    landmark?: string
  ) => {
    if (stageBusyId) return;
    setStageBusyId(grievanceId);
    setStageNotice(null);
    try {
      const res = await transitionPolicyLabCaseStage(grievanceId, {
        targetStage,
        reason,
        landmark,
      });
      setStageNotice({
        kind: "ok",
        message: `${res.grievanceId} moved ${res.previousStage} → ${res.newStage}. Trace & observability updated.`,
      });
      playNotification();
      const refreshed = await fetchPolicyLabCases("ALL", 100);
      setLabCasesData(refreshed);
      onPolicyApplied?.();
    } catch (cause) {
      setStageNotice({
        kind: "err",
        message: extractApiError(cause, `Could not transition ${grievanceId} to ${targetStage}.`),
      });
      playAlert();
    } finally {
      setStageBusyId(null);
    }
  };

  useEffect(() => {
    if (!sessionToken) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) {
        void loadAll(previewTaluka);
      }
    });
    return () => {
      active = false;
    };
  }, [sessionToken, loadAll, previewTaluka]);

  const sortedRules = useMemo(() => {
    const query = debouncedRuleSearch.trim().toLowerCase();
    const list = [...(activePolicy?.rules ?? [])];
    list.sort((a, b) => {
      if (b.policyVersion !== a.policyVersion) return b.policyVersion - a.policyVersion;
      if (b.requiredFields.length !== a.requiredFields.length) {
        return b.requiredFields.length - a.requiredFields.length;
      }
      return a.categoryId.localeCompare(b.categoryId);
    });
    if (!query) return list;
    return list.filter(
      (r) =>
        r.categoryId.toLowerCase().includes(query) ||
        r.categoryName.toLowerCase().includes(query) ||
        r.departmentId.toLowerCase().includes(query) ||
        (r.departmentName || "").toLowerCase().includes(query)
    );
  }, [activePolicy, debouncedRuleSearch]);

  const handleActivateSnapshot = async (versionTag: "V1" | "V2" | "V3" | "V4") => {
    if (!isDistrict || applying) return;
    setApplying(true);
    setApplyOutcome(null);
    try {
      const res = await activatePolicyLabSnapshot(versionTag);
      setApplyOutcome({
        kind: res.idempotentSkip || res.status === "ALREADY_APPLIED" ? "idempotent" : "applied",
        message: res.message,
        detail: res,
      });
      playNotification();
      await loadAll(previewTaluka);
      onPolicyApplied?.();
    } catch (cause) {
      setApplyOutcome({
        kind: "rejected",
        message: `${extractApiError(cause, `Snapshot ${versionTag} validation failed.`)} Previous version kept active.`,
      });
      playAlert();
      await loadAll(previewTaluka);
    } finally {
      setApplying(false);
    }
  };

  const handleTestInvalidV3 = async () => {
    if (!isDistrict || applying) return;
    setApplying(true);
    setApplyOutcome(null);
    try {
      const res = await testInvalidV3Snapshot(selectedInvalidFixture);
      setApplyOutcome({
        kind: res.idempotentSkip || res.status === "ALREADY_APPLIED" ? "idempotent" : "applied",
        message: res.message,
        detail: res,
      });
      playNotification();
      await loadAll(previewTaluka);
      onPolicyApplied?.();
    } catch (cause) {
      setApplyOutcome({
        kind: "rejected",
        message: `${extractApiError(cause, `invalid_V3/${selectedInvalidFixture} validation rejected.`)} Previous version kept active.`,
      });
      playAlert();
      await loadAll(previewTaluka);
    } finally {
      setApplying(false);
    }
  };

  const handleRunFullHarness = async (activateValidSequence: boolean) => {
    if (!isDistrict || applying || runningHarness) return;
    setRunningHarness(true);
    setApplyOutcome(null);
    setHarnessReport(null);
    try {
      const report = await runPolicyLabHarness(activateValidSequence);
      setHarnessReport(report);
      playNotification();
      await loadAll(previewTaluka);
      onPolicyApplied?.();
    } catch (cause) {
      setApplyOutcome({
        kind: "rejected",
        message: extractApiError(cause, "Could not run invalid_V3 copy-swap harness."),
      });
      playAlert();
    } finally {
      setRunningHarness(false);
    }
  };

  const handleUpload4CsvSnapshot = async () => {
    if (
      !isDistrict ||
      applying ||
      !deptCsvFile ||
      !masterCsvFile ||
      !localCsvFile ||
      !fieldsCsvFile
    ) {
      return;
    }
    setApplying(true);
    setApplyOutcome(null);
    try {
      const res = await uploadPolicyLabSnapshot({
        versionTag: uploadVersionTag,
        departmentDirectory: deptCsvFile,
        grievanceCategoryMaster: masterCsvFile,
        localRules: localCsvFile,
        fields: fieldsCsvFile,
      });
      setApplyOutcome({
        kind: res.idempotentSkip || res.status === "ALREADY_APPLIED" ? "idempotent" : "applied",
        message: res.message,
        detail: res,
      });
      playNotification();
      await loadAll(previewTaluka);
      onPolicyApplied?.();
    } catch (cause) {
      setApplyOutcome({
        kind: "rejected",
        message: `${extractApiError(cause, "CSV snapshot validation rejected.")} Previous version kept active.`,
      });
      playAlert();
      await loadAll(previewTaluka);
    } finally {
      setApplying(false);
    }
  };

  const handleEscalationSweep = async () => {
    if (applying) return;
    setEscalationStatus("");
    try {
      const res = await triggerPolicyEscalationSweep();
      setEscalationStatus(
        `Escalation scan checked ${res.checkedCount} open tickets: ${res.advancedCount} advanced 1 level, ${res.overdueFlaggedCount} senior-overdue flagged for human intervention.`
      );
      onPolicyApplied?.();
    } catch (cause) {
      setEscalationStatus(extractApiError(cause, "Could not run escalation timer sweep."));
    }
  };

  const handleRunBatchCompare = async () => {
    if (batchLoading) return;
    setBatchLoading(true);
    setBatchError("");
    try {
      const data = await fetchPolicyBatchCompare(batchDate);
      setBatchReport(data);
    } catch (cause) {
      setBatchError(extractApiError(cause, "Could not evaluate V2–V4 policy_cases.csv batch."));
    } finally {
      setBatchLoading(false);
    }
  };

  const handleLoadSurgeForecast = async () => {
    if (surgeLoading) return;
    setSurgeLoading(true);
    setSurgeError("");
    try {
      const data = await fetchPolicySurgeForecast(7);
      setSurgeData(data);
    } catch (cause) {
      setSurgeError(extractApiError(cause, "Could not load 7-day surge forecast."));
    } finally {
      setSurgeLoading(false);
    }
  };

  const handleSubmitC001FollowUp = async () => {
    const liveCase = c001Preview?.liveOpenCase;
    if (!liveCase || followUpSubmitting || liveCase.missingFields.length === 0) return;
    const payload: Record<string, unknown> = {};
    const fieldMap = new Map(
      (activePolicy?.fields ?? []).map((f) => [f.name, f])
    );

    for (const fname of liveCase.missingFields) {
      const rawVal = (followUpDrafts[fname] ?? "").trim();
      if (!rawVal) {
        setFollowUpStatus({ kind: "err", message: `Please provide a value for '${fname}'.` });
        return;
      }
      const def = fieldMap.get(fname);
      if (def?.type === "integer") {
        if (!/^-?\d+$/.test(rawVal)) {
          setFollowUpStatus({ kind: "err", message: `'${fname}' must be a whole integer.` });
          return;
        }
        payload[fname] = Number.parseInt(rawVal, 10);
      } else if (def?.type === "boolean") {
        if (rawVal !== "true" && rawVal !== "false") {
          setFollowUpStatus({ kind: "err", message: `'${fname}' must be true or false.` });
          return;
        }
        payload[fname] = rawVal === "true";
      } else {
        payload[fname] = rawVal;
      }
    }

    setFollowUpSubmitting(true);
    setFollowUpStatus(null);
    try {
      await supplementMissingGrievanceFields(liveCase.id, payload);
      setFollowUpDrafts({});
      setFollowUpStatus({
        kind: "ok",
        message: `Follow-up saved on ${liveCase.caseId} (original ticket ID & history preserved).`,
      });
      playNotification();
      await loadAll(previewTaluka);
      onPolicyApplied?.();
    } catch (cause) {
      setFollowUpStatus({
        kind: "err",
        message: extractApiError(cause, `Validation rejected follow-up fields for ${liveCase.caseId}.`),
      });
      playAlert();
    } finally {
      setFollowUpSubmitting(false);
    }
  };

  const handleLoadPreset = (preset: Record<string, unknown>) => {
    setSelectedFile(null);
    setJsonText(JSON.stringify(preset, null, 2));
    setApplyOutcome(null);
  };

  const handleReapplyLatestActive = () => {
    const activeRow =
      history.find((item) => item.status === "ACTIVE") ||
      history.find((item) => item.status === "SUPERSEDED");
    if (!activeRow) {
      setApplyOutcome({
        kind: "rejected",
        message: "No applied version found yet to re-test idempotency.",
      });
      return;
    }
    setSelectedFile(null);
    setJsonText(JSON.stringify(activeRow.payloadJson, null, 2));
    setApplyOutcome(null);
  };

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    setSelectedFile(file);
    setApplyOutcome(null);
    try {
      const content = await file.text();
      setJsonText(content);
    } catch {
      // File text preview failed silently; multipart upload still submits cleanly.
    }
  };

  const handleApplyJson = async () => {
    if (applying || !isDistrict) return;
    setApplying(true);
    setApplyOutcome(null);
    try {
      const response = selectedFile
        ? await applyLivePolicyUpdate(selectedFile)
        : await applyLivePolicyUpdate(jsonText);

      if (response.idempotentSkip || response.status === "ALREADY_APPLIED") {
        setApplyOutcome({
          kind: "idempotent",
          message: response.message,
          detail: response,
        });
      } else {
        setApplyOutcome({
          kind: "applied",
          message: response.message,
          detail: response,
        });
      }
      await loadAll(previewTaluka);
      onPolicyApplied?.();
    } catch (cause) {
      setApplyOutcome({
        kind: "rejected",
        message: `${extractApiError(cause, "Policy validation failed.")} Previous version kept active.`,
      });
      await loadAll(previewTaluka);
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* HackFusion 4.0 Live Policy Update Lab */}
      <div className="rounded-lg border border-[#E2DED5] bg-white p-6 shadow-xs space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#E2DED5] pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#0B2545] text-white font-mono text-xs font-bold">
                <Layers size={13} />
                Active Policy: {activePolicy?.versionTag ?? "V1"}
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#ECFDF5] border border-[#A7F3D0] font-mono text-xs font-semibold text-[#047857]">
                <ShieldCheck size={13} />
                {activePolicy?.rules.length ?? 0} Categories · {activePolicy?.departmentsCount ?? 20} Depts
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#EFF6FF] border border-[#BFDBFE] font-mono text-xs font-semibold text-[#1D4ED8]">
                {activePolicy?.localRulesCount ?? 0} Local Rules · {activePolicy?.fieldsCount ?? 0} Dynamic Fields
              </span>
              {activePolicy?.appliedAt && (
                <span className="font-mono text-xs text-[#4B5563]">
                  Updated: {formatCivicDate(activePolicy.appliedAt)}
                </span>
              )}
            </div>
            <h2 className="text-xl font-extrabold text-[#0B2545]">
              Live Policy Update Lab (V1 → V4 Complete CSV Snapshots)
            </h2>
            <p className="text-sm text-[#4B5563]">
              Activate full 4-CSV replacement snapshots atomically, validate corrupted copies cleanly without partial updates, and inspect C001 rule evolution live.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start">
            <Link
              href="/observability"
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] hover:bg-[#EFECE6] text-xs font-semibold text-[#0B2545]"
            >
              <Activity size={13} className="text-[#047857]" />
              <span>Masked Audit Timeline</span>
            </Link>
            <Link
              href="/admin/map"
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] hover:bg-[#EFECE6] text-xs font-semibold text-[#0B2545]"
            >
              <MapPin size={13} className="text-[#1D4ED8]" />
              <span>GIS Map</span>
            </Link>
            <Link
              href="/admin/analytics"
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] hover:bg-[#EFECE6] text-xs font-semibold text-[#0B2545]"
            >
              <BarChart3 size={13} className="text-[#B45309]" />
              <span>7-Day Surge</span>
            </Link>
            <button
              type="button"
              onClick={() => void loadAll(previewTaluka)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-xs font-semibold text-[#0B2545] cursor-pointer disabled:opacity-60"
            >
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              <span>{loading ? "Syncing..." : "Refresh Lab"}</span>
            </button>
          </div>
        </div>

        {loadError && (
          <div
            role="alert"
            className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs font-semibold text-[#B91C1C]"
          >
            {loadError}
          </div>
        )}

        {!isDistrict && (
          <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-xs font-medium text-[#B45309]">
            Viewing live category rules and version history in read-only mode. Only Level 1 District Apex Administrators can activate policy versions.
          </div>
        )}

        {/* 1-Click Official Snapshot Activators + Escalation Timer Sweep */}
        <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#0B2545]">
              One-Click Snapshot Activation (HackFusion_Policy_Updates/)
            </span>
            <button
              type="button"
              onClick={() => void handleEscalationSweep()}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-xs font-semibold text-[#0B2545] cursor-pointer"
            >
              <Clock size={13} className="text-[#B45309]" />
              <span>Run Escalation Sweep</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!isDistrict || applying}
              onClick={() => void handleActivateSnapshot("V1")}
              className={`inline-flex items-center gap-1.5 h-10 px-4 rounded-md border font-mono text-xs font-bold cursor-pointer disabled:opacity-50 ${
                (activePolicy?.versionTag ?? "V1") === "V1"
                  ? "bg-[#ECFDF5] border-[#047857] text-[#047857]"
                  : "bg-white border-[#D1CCC0] text-[#0B2545] hover:bg-[#EFECE6]"
              }`}
            >
              <RotateCcw size={12} />
              <span>
                {(activePolicy?.versionTag ?? "V1") === "V1"
                  ? "V1 (Baseline · Active)"
                  : "V1 (Baseline)"}
              </span>
            </button>

            {(["V2", "V3", "V4"] as const).map((tag) => {
              const isCurrent = activePolicy?.versionTag === tag;
              return (
                <button
                  key={tag}
                  type="button"
                  disabled={!isDistrict || applying}
                  onClick={() => void handleActivateSnapshot(tag)}
                  className={`inline-flex items-center gap-1.5 h-10 px-4 rounded-md border font-mono text-xs font-bold cursor-pointer disabled:opacity-50 ${
                    isCurrent
                      ? "bg-[#ECFDF5] border-[#047857] text-[#047857]"
                      : "bg-[#0B2545] border-[#0B2545] text-white hover:bg-[#133B6B]"
                  }`}
                >
                  <Play size={12} />
                  <span>{isCurrent ? `${tag} (Active · Re-test)` : `Activate ${tag}`}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E2DED5]">
            <select
              aria-label="Select invalid_V3 corruption fixture"
              value={selectedInvalidFixture}
              onChange={(e) =>
                setSelectedInvalidFixture(
                  e.target.value as
                    | "unsafe_closure.csv"
                    | "duplicate_id.csv"
                    | "unknown_department.csv"
                    | "unknown_field.csv"
                )
              }
              className="h-9 rounded-md border border-[#FECACA] bg-white px-2.5 font-mono text-xs font-semibold text-[#991B1B]"
            >
              <option value="unsafe_closure.csv">invalid_V3/unsafe_closure.csv (Protected Auto-Close)</option>
              <option value="duplicate_id.csv">invalid_V3/duplicate_id.csv (Duplicate ID)</option>
              <option value="unknown_department.csv">invalid_V3/unknown_department.csv (Unknown Dept D999)</option>
              <option value="unknown_field.csv">invalid_V3/unknown_field.csv (Unknown Field)</option>
            </select>
            <button
              type="button"
              disabled={!isDistrict || applying || runningHarness}
              onClick={() => void handleTestInvalidV3()}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md border border-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2] font-mono text-xs font-bold text-[#B91C1C] cursor-pointer disabled:opacity-50"
            >
              <AlertTriangle size={13} />
              <span>Test Single invalid_V3</span>
            </button>
            <button
              type="button"
              disabled={!isDistrict || applying || runningHarness}
              onClick={() => void handleRunFullHarness(false)}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-[#B45309] bg-[#FFFBEB] hover:bg-[#FEF3C7] font-mono text-xs font-bold text-[#92400E] cursor-pointer disabled:opacity-50"
            >
              <ShieldCheck size={13} />
              <span>{runningHarness ? "Testing..." : "Run All 4 invalid_V3"}</span>
            </button>
            <button
              type="button"
              disabled={!isDistrict || applying || runningHarness}
              onClick={() => void handleRunFullHarness(true)}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-[#0B2545] bg-[#0B2545] hover:bg-[#133B6B] font-mono text-xs font-bold text-white cursor-pointer disabled:opacity-50"
            >
              <Play size={13} />
              <span>Full Harness (4 Invalid → V3 → V4)</span>
            </button>
            <span className="text-[11px] text-[#4B5563]">
              Copies V3/ into isolated temp folders, swaps each invalid_V3 master file, prints row # + cause, and verifies active version stays intact.
            </span>
          </div>

          {harnessReport && (
            <div className="rounded-md border border-[#E2DED5] bg-white p-3.5 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono font-bold text-[#0B2545]">
                  Temp-Copy Harness Report ({harnessReport.activeVersionBefore} → {harnessReport.activeVersionAfterInvalidTests} after 4 invalid tests → {harnessReport.finalActiveVersion} final)
                </span>
                <span
                  className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${
                    harnessReport.allInvalidRejected && harnessReport.activeVersionPreserved
                      ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]"
                      : "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                  }`}
                >
                  {harnessReport.allInvalidRejected && harnessReport.activeVersionPreserved
                    ? "ALL 4 REJECTED · PRIOR VERSION KEPT"
                    : "CHECK RESULTS"}
                </span>
              </div>
              <div className="overflow-x-auto border border-[#E2DED5] rounded">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-[#F7F5F0] border-b border-[#E2DED5] font-mono text-[10px] uppercase text-[#4B5563]">
                      <th className="py-1.5 px-2.5">invalid_V3 File</th>
                      <th className="py-1.5 px-2.5">Row #</th>
                      <th className="py-1.5 px-2.5">Validation Cause</th>
                      <th className="py-1.5 px-2.5">Active After</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2DED5]">
                    {harnessReport.invalidTests.map((t) => (
                      <tr key={t.fixture}>
                        <td className="py-1.5 px-2.5 font-mono font-bold text-[#B91C1C]">{t.fixture}</td>
                        <td className="py-1.5 px-2.5 font-mono text-[#0B2545]">{t.rowNumber ?? "—"}</td>
                        <td className="py-1.5 px-2.5 text-[#374151]">{t.reason}</td>
                        <td className="py-1.5 px-2.5 font-mono font-bold text-[#047857]">{t.activeVersionAfter}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {harnessReport.sequenceSteps.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {harnessReport.sequenceSteps.map((step) => (
                    <span
                      key={step.versionTag}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border font-mono text-[10px] font-bold ${
                        step.status === "REJECTED"
                          ? "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                          : "bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]"
                      }`}
                    >
                      {step.versionTag}: {step.status} ({step.migratedCasesCount} migrated)
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {escalationStatus && (
            <p className="rounded border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs font-medium text-[#B45309]">
              {escalationStatus}
            </p>
          )}
        </div>

        {/* 4-CSV Snapshot Folder / Copy Uploader (collapsed dropdown by default to reduce scrolling) */}
        <SectionDropdown
          tone="subtle"
          defaultOpen={false}
          icon={<FolderUp size={15} className="text-[#1D4ED8]" />}
          title="Upload 4-CSV Snapshot Copy"
          subtitle="Test valid V2–V4 folders or invalid_V3 grievance_category_master.csv swaps manually."
          badge={
            <span className="px-2 py-0.5 rounded bg-white border border-[#D1CCC0] font-mono text-[10px] font-bold text-[#4B5563]">
              Manual CSV Bundle
            </span>
          }
          contentClassName="p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-end gap-2">
            <select
              aria-label="Uploaded snapshot version tag"
              value={uploadVersionTag}
              onChange={(e) => setUploadVersionTag(e.target.value)}
              className="h-8 rounded border border-[#D1CCC0] bg-white px-2.5 font-mono text-xs font-bold text-[#0B2545]"
            >
              <option value="V2">Target Version: V2</option>
              <option value="V3">Target Version: V3</option>
              <option value="V4">Target Version: V4</option>
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <label className="space-y-1">
              <span className="font-mono text-[11px] font-semibold text-[#0B2545] block">
                department_directory.csv
              </span>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => setDeptCsvFile(e.target.files?.[0] ?? null)}
                className="block w-full text-[11px] text-[#4B5563] file:mr-2 file:py-1 file:px-2 file:rounded file:border file:border-[#D1CCC0] file:bg-white file:text-[11px] file:font-semibold"
              />
            </label>
            <label className="space-y-1">
              <span className="font-mono text-[11px] font-semibold text-[#0B2545] block">
                grievance_category_master.csv
              </span>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => setMasterCsvFile(e.target.files?.[0] ?? null)}
                className="block w-full text-[11px] text-[#4B5563] file:mr-2 file:py-1 file:px-2 file:rounded file:border file:border-[#D1CCC0] file:bg-white file:text-[11px] file:font-semibold"
              />
            </label>
            <label className="space-y-1">
              <span className="font-mono text-[11px] font-semibold text-[#0B2545] block">
                local_rules.csv
              </span>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => setLocalCsvFile(e.target.files?.[0] ?? null)}
                className="block w-full text-[11px] text-[#4B5563] file:mr-2 file:py-1 file:px-2 file:rounded file:border file:border-[#D1CCC0] file:bg-white file:text-[11px] file:font-semibold"
              />
            </label>
            <label className="space-y-1">
              <span className="font-mono text-[11px] font-semibold text-[#0B2545] block">
                fields.csv
              </span>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => setFieldsCsvFile(e.target.files?.[0] ?? null)}
                className="block w-full text-[11px] text-[#4B5563] file:mr-2 file:py-1 file:px-2 file:rounded file:border file:border-[#D1CCC0] file:bg-white file:text-[11px] file:font-semibold"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-[#4B5563]">
              Replace <code className="font-mono">grievance_category_master.csv</code> with any file from <code className="font-mono">invalid_V3/</code> to verify atomic rollback.
            </span>
            <button
              type="button"
              disabled={
                !isDistrict ||
                applying ||
                !deptCsvFile ||
                !masterCsvFile ||
                !localCsvFile ||
                !fieldsCsvFile
              }
              onClick={() => void handleUpload4CsvSnapshot()}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              <Upload size={13} />
              <span>Validate &amp; Activate Uploaded CSVs</span>
            </button>
          </div>
        </SectionDropdown>

        {/* Inline Activation / Idempotent / Rejection Report */}
        {applyOutcome?.kind === "applied" && (
          <div className="rounded-md border border-[#A7F3D0] bg-[#ECFDF5] p-3.5 text-xs text-[#047857] space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 size={15} />
                <span>Policy {applyOutcome.detail?.versionTag} Activated Atomically</span>
              </span>
              {isSafeExternalUrl((applyOutcome.detail as SnapshotActivationResponse)?.langfuseTraceUrl) && (
                <a
                  href={(applyOutcome.detail as SnapshotActivationResponse).langfuseTraceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-xs underline"
                >
                  Langfuse Trace <ExternalLink size={12} />
                </a>
              )}
            </div>
            <p>{applyOutcome.message}</p>
            <p className="font-mono text-[11px]">
              Re-evaluated open cases: {applyOutcome.detail?.migratedCasesCount ?? 0} · 0 duplicate work orders created
            </p>
          </div>
        )}

        {applyOutcome?.kind === "idempotent" && (
          <div className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF] p-3.5 text-xs text-[#1D4ED8] space-y-1">
            <div className="flex items-center gap-1.5 font-bold">
              <RotateCcw size={15} />
              <span>Idempotent Re-Apply ({applyOutcome.detail?.versionTag})</span>
            </div>
            <p>{applyOutcome.message}</p>
            <p className="font-mono text-[11px]">0 duplicate work orders created · 0 duplicate cases or audit entries</p>
          </div>
        )}

        {applyOutcome?.kind === "rejected" && (
          <div
            role="alert"
            className="rounded-md border-2 border-[#DC2626] bg-[#FEF2F2] p-4 text-xs text-[#B91C1C] space-y-1"
          >
            <div className="flex items-center gap-1.5 font-bold">
              <AlertTriangle size={15} />
              <span>Snapshot Rejected · Previous Version Kept Active ({activePolicy?.versionTag ?? "V1"})</span>
            </div>
            <p className="font-mono leading-snug">{applyOutcome.message}</p>
          </div>
        )}

        {/* C001 Nanded Pothole Comparison Card (V1 -> V4) */}
        {c001Preview && c001Preview.snapshots.length > 0 && (
          <SectionDropdown
            tone="info"
            defaultOpen={true}
            icon={<Layers size={15} className="text-[#1D4ED8]" />}
            title={`Live Case Comparison · C001 Pothole (${c001Preview.taluka}) Across V1 → V4`}
            subtitle="Owner, SLA deadline (sample filed 2026-12-20), required fields, evidence_mode, and escalation_hours."
            badge={
              <span className="px-2 py-0.5 rounded bg-white border border-[#BFDBFE] font-mono text-[10px] font-bold text-[#1D4ED8]">
                Active: {c001Preview.activeVersionTag}
                {c001Preview.liveOpenCase ? ` · ${c001Preview.liveOpenCase.caseId}` : ""}
              </span>
            }
            contentClassName="p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-end gap-2">
              <select
                aria-label="Preview C001 taluka"
                value={previewTaluka}
                onChange={(e) => {
                  const next = e.target.value;
                  setPreviewTaluka(next);
                  void loadAll(next);
                }}
                className="h-8 rounded border border-[#BFDBFE] bg-white px-2.5 font-mono text-xs font-bold text-[#1D4ED8]"
              >
                {["Nanded", "Ardhapur", "Bhokar", "Hadgaon", "Kinwat", "Mudkhed", "Degloor"].map((t) => (
                  <option key={t} value={t}>
                    Taluka: {t}
                  </option>
                ))}
              </select>
            </div>

            {c001Preview.liveOpenCase && (
              <div className="rounded-md border border-[#047857] bg-[#ECFDF5] p-3 text-xs text-[#064E3B] grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div>
                  <span className="font-mono text-[10px] uppercase text-[#047857] block">Live Open Case</span>
                  <span className="font-mono font-bold">{c001Preview.liveOpenCase.caseId}</span>
                  {c001Preview.liveOpenCase.workOrderId && (
                    <span className="font-mono text-[10px] ml-1.5 text-[#047857]">({c001Preview.liveOpenCase.workOrderId})</span>
                  )}
                </div>
                <div>
                  <span className="font-mono text-[10px] uppercase text-[#047857] block">Submitted</span>
                  <span className="font-mono font-semibold">
                    {c001Preview.liveOpenCase.submissionDate
                      ? formatCivicDate(c001Preview.liveOpenCase.submissionDate)
                      : "—"}
                  </span>
                </div>
                <div>
                  <span className="font-mono text-[10px] uppercase text-[#047857] block">Current Owner</span>
                  <span className="font-semibold">
                    {c001Preview.liveOpenCase.departmentId || "—"} · {c001Preview.liveOpenCase.owner}
                  </span>
                </div>
                <div>
                  <span className="font-mono text-[10px] uppercase text-[#047857] block">Active Deadline</span>
                  <span className="font-mono font-bold">
                    {c001Preview.liveOpenCase.deadline
                      ? formatCivicDate(c001Preview.liveOpenCase.deadline)
                      : "—"}
                  </span>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
              {c001Preview.snapshots.map((snap) => {
                const isActive = snap.versionTag === c001Preview.activeVersionTag;
                return (
                  <div
                    key={snap.versionTag}
                    className={`rounded-md border p-3.5 bg-white space-y-2 text-xs ${
                      isActive ? "border-2 border-[#047857] shadow-xs" : "border-[#E2DED5]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-extrabold text-[#0B2545]">
                        {snap.versionTag}
                      </span>
                      {isActive ? (
                        <span className="px-2 py-0.5 rounded bg-[#ECFDF5] border border-[#A7F3D0] font-mono text-[10px] font-bold text-[#047857]">
                          ACTIVE
                        </span>
                      ) : (
                        <span className="font-mono text-[10px] text-[#71717A]">{snap.departmentId}</span>
                      )}
                    </div>

                    <div>
                      <span className="text-[10px] font-mono uppercase text-[#4B5563] block">
                        Owner Department
                      </span>
                      <span className="font-bold text-[#0B2545]">
                        {snap.departmentId} · {snap.departmentName}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
                      <div>
                        <span className="text-[#71717A] block text-[10px]">SLA / Due</span>
                        <span className="font-bold text-[#047857]">
                          {snap.slaDays}d ({snap.sampleDueDate})
                        </span>
                      </div>
                      <div>
                        <span className="text-[#71717A] block text-[10px]">Esc Hours</span>
                        <span className="font-bold text-[#0B2545]">{snap.escalationHours}</span>
                      </div>
                    </div>

                    <div className="text-[11px]">
                      <span className="font-mono text-[#71717A] block text-[10px]">
                        evidence_mode &amp; review
                      </span>
                      <span className="font-mono font-semibold text-[#1D4ED8]">
                        {snap.evidenceMode}
                      </span>
                      <span className="text-[#4B5563] ml-1.5">
                        · {snap.humanReviewRequired ? "Review Req" : "Standard"}
                      </span>
                    </div>

                    <div>
                      <span className="font-mono text-[10px] uppercase text-[#71717A] block">
                        Required Fields
                      </span>
                      <span className="font-mono text-[11px] text-[#0B2545]">
                        {snap.requiredFields.length > 0 ? snap.requiredFields.join(" | ") : "None (Base only)"}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {c001Preview.liveOpenCase && c001Preview.liveOpenCase.missingFields.length > 0 && (
              <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] p-3.5 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-bold text-[#92400E]">
                    Live Follow-Up Form · {c001Preview.liveOpenCase.caseId} (Missing Schema Fields)
                  </span>
                  <span className="font-mono text-[10px] text-[#B45309]">
                    Updates same ticket ID via PATCH /api/grievances/{c001Preview.liveOpenCase.caseId}/supplement
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {c001Preview.liveOpenCase.missingFields.map((fname) => {
                    const def = (activePolicy?.fields ?? []).find((f) => f.name === fname);
                    const val = followUpDrafts[fname] ?? "";
                    const choices =
                      def?.type === "enum" && def.constraint
                        ? def.constraint.split("|").map((c) => c.trim()).filter(Boolean)
                        : [];
                    return (
                      <label key={fname} className="space-y-1">
                        <span className="block font-mono text-[11px] font-semibold text-[#0B2545]">
                          {fname}{" "}
                          <span className="text-[#71717A] font-normal">
                            ({def?.type ?? "text"}
                            {def?.constraint ? ` · ${def.constraint}` : ""})
                          </span>
                        </span>
                        {def?.type === "boolean" ? (
                          <select
                            value={val}
                            onChange={(e) =>
                              setFollowUpDrafts((prev) => ({ ...prev, [fname]: e.target.value }))
                            }
                            className="h-9 w-full rounded border border-[#D1CCC0] bg-white px-2.5 text-xs text-[#0B2545]"
                          >
                            <option value="">Select boolean...</option>
                            <option value="true">true</option>
                            <option value="false">false</option>
                          </select>
                        ) : def?.type === "enum" && choices.length > 0 ? (
                          <select
                            value={val}
                            onChange={(e) =>
                              setFollowUpDrafts((prev) => ({ ...prev, [fname]: e.target.value }))
                            }
                            className="h-9 w-full rounded border border-[#D1CCC0] bg-white px-2.5 text-xs text-[#0B2545]"
                          >
                            <option value="">Select choice...</option>
                            {choices.map((ch) => (
                              <option key={ch} value={ch}>
                                {ch}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type={def?.type === "integer" ? "number" : "text"}
                            step={def?.type === "integer" ? 1 : undefined}
                            value={val}
                            placeholder={def?.placeholder || def?.label || fname}
                            onChange={(e) =>
                              setFollowUpDrafts((prev) => ({ ...prev, [fname]: e.target.value }))
                            }
                            className="h-9 w-full rounded border border-[#D1CCC0] bg-white px-2.5 text-xs text-[#0B2545]"
                          />
                        )}
                      </label>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {followUpStatus ? (
                    <span
                      className={`text-xs font-semibold ${
                        followUpStatus.kind === "ok" ? "text-[#047857]" : "text-[#B91C1C]"
                      }`}
                    >
                      {followUpStatus.message}
                    </span>
                  ) : (
                    <span className="text-[11px] text-[#4B5563]">
                      Strict type checking enforced (`text`, `integer`, `boolean`, `enum`).
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={followUpSubmitting}
                    onClick={() => void handleSubmitC001FollowUp()}
                    className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    <Send size={12} />
                    <span>{followUpSubmitting ? "Saving..." : "Submit Follow-Up"}</span>
                  </button>
                </div>
              </div>
            )}
          </SectionDropdown>
        )}

        {/* Complaint Stage Queue inside Admin Lab (V1, V2, V3, Invalid V3, V4) */}
        <SectionDropdown
          tone="default"
          defaultOpen={true}
          icon={<Layers size={15} className="text-[#0B2545]" />}
          title="Complaint Stage Queue (V1 · V2 · V3 · Invalid V3 · V4)"
          subtitle="All V1, V2, V3, Invalid V3, and V4 complaints in one place with explicit escalation and return transitions."
          badge={
            <span className="px-2 py-0.5 rounded bg-[#EFF6FF] border border-[#BFDBFE] font-mono text-[10px] font-bold text-[#1D4ED8]">
              {labCasesData?.total ?? 0} total
            </span>
          }
          contentClassName="p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: "ALL", label: "All" },
                { key: "V1", label: "V1" },
                { key: "V2", label: "V2" },
                { key: "V3", label: "V3" },
                { key: "INVALID_V3", label: "Invalid V3" },
                { key: "V4", label: "V4" },
              ] as const
            ).map((tab) => {
              const count =
                tab.key === "ALL"
                  ? labCasesData?.total ?? 0
                  : labCasesData?.countsByStage[tab.key] ?? 0;
              const active = labStageFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setLabStageFilter(tab.key)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border font-mono text-xs font-bold cursor-pointer transition-colors ${
                    active
                      ? "border-[#0B2545] bg-[#0B2545] text-white"
                      : "border-[#D1CCC0] bg-white text-[#0B2545] hover:bg-[#EFECE6]"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className={`px-1.5 py-0 rounded text-[10px] ${active ? "bg-white/20 text-white" : "bg-[#F7F5F0] text-[#4B5563]"}`}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {stageNotice && (
            <div
              role="status"
              className={`rounded-md border px-3 py-2 text-xs font-semibold ${
                stageNotice.kind === "ok"
                  ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                  : "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
              }`}
            >
              {stageNotice.message}
            </div>
          )}

          {(() => {
            const visibleCases = (labCasesData?.cases ?? []).filter(
              (c) => labStageFilter === "ALL" || c.policyVersionLabel === labStageFilter
            );
            if (visibleCases.length === 0) {
              return (
                <p className="rounded border border-[#E2DED5] bg-[#F7F5F0] py-6 text-center text-xs text-[#4B5563]">
                  No complaints currently in {labStageFilter === "INVALID_V3" ? "Invalid V3" : labStageFilter}.
                </p>
              );
            }
            return (
              <div className="overflow-x-auto border border-[#E2DED5] rounded-md bg-white">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F7F5F0] border-b border-[#E2DED5] font-mono text-[10px] uppercase text-[#4B5563]">
                      <th className="py-2 px-3">Ticket</th>
                      <th className="py-2 px-3">Type</th>
                      <th className="py-2 px-3">Category / Taluka</th>
                      <th className="py-2 px-3">Manual Landmark</th>
                      <th className="py-2 px-3">Reason / Summary</th>
                      <th className="py-2 px-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2DED5]">
                    {visibleCases.slice(0, 40).map((item) => {
                      const stageBadgeCls =
                        item.policyVersionLabel === "INVALID_V3"
                          ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                          : item.policyVersionLabel === "V4"
                          ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                          : item.policyVersionLabel === "V3"
                          ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                          : item.policyVersionLabel === "V2"
                          ? "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]"
                          : "border-[#D1CCC0] bg-[#F7F5F0] text-[#0B2545]";
                      const busy = stageBusyId === item.grievanceId;
                      return (
                        <tr key={item.id} className="hover:bg-[#F7F5F0]/60 align-top">
                          <td className="py-2.5 px-3 font-mono font-bold text-[#0B2545] whitespace-nowrap">
                            <Link
                              href={`/admin/grievances/${item.id}`}
                              className="underline hover:text-[#1D4ED8]"
                            >
                              {item.grievanceId}
                            </Link>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded border font-mono text-[10px] font-bold ${stageBadgeCls}`}>
                              {item.policyVersionLabel === "INVALID_V3"
                                ? "Invalid V3"
                                : item.policyVersionLabel}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-[#0B2545]">{item.category}</div>
                            <div className="text-[11px] text-[#4B5563]">{item.taluka}</div>
                          </td>
                          <td className="py-2.5 px-3 text-[11px]">
                            {item.landmark ? (
                              <span className="font-semibold text-[#0B2545]">{item.landmark}</span>
                            ) : (
                              <span className="text-[#71717A] italic">None (manual required)</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 max-w-[260px]">
                            <p className="line-clamp-2 text-[11px] text-[#374151]">
                              {item.policyVersionReason || item.descriptionPreview}
                            </p>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="flex flex-wrap gap-1.5">
                              {item.allowedTransitions.includes("V2") && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void handleStageTransition(
                                      item.grievanceId,
                                      "V2",
                                      item.policyVersionLabel === "V1"
                                        ? "Admin requested additional information/landmark; escalated V1 to V2."
                                        : "Transferred back from V3 queue to V2 for correction."
                                    )
                                  }
                                  className="px-2 py-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[10px] font-bold text-[#1D4ED8] cursor-pointer disabled:opacity-50"
                                >
                                  {item.policyVersionLabel === "V1" ? "Ask Info → V2" : "Back → V2"}
                                </button>
                              )}
                              {item.allowedTransitions.includes("V3") && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void handleStageTransition(
                                      item.grievanceId,
                                      "V3",
                                      "Escalated from V2 to V3 for review/validation."
                                    )
                                  }
                                  className="px-2 py-1 rounded border border-[#FDE68A] bg-[#FFFBEB] hover:bg-[#FEF3C7] text-[10px] font-bold text-[#B45309] cursor-pointer disabled:opacity-50"
                                >
                                  Escalate → V3
                                </button>
                              )}
                              {item.allowedTransitions.includes("INVALID_V3") && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void handleStageTransition(
                                      item.grievanceId,
                                      "INVALID_V3",
                                      "Marked as Invalid V3 (incomplete or non-actionable); can be sent back to V2."
                                    )
                                  }
                                  className="px-2 py-1 rounded border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[10px] font-bold text-[#B91C1C] cursor-pointer disabled:opacity-50"
                                >
                                  Mark Invalid V3
                                </button>
                              )}
                              {item.allowedTransitions.includes("V4") && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void handleStageTransition(
                                      item.grievanceId,
                                      "V4",
                                      "Meets V4 resolution/escalation criteria; promoted to V4."
                                    )
                                  }
                                  className="px-2 py-1 rounded border border-[#A7F3D0] bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[10px] font-bold text-[#047857] cursor-pointer disabled:opacity-50"
                                >
                                  Promote → V4
                                </button>
                              )}
                              {item.allowedTransitions.length === 0 && (
                                <span className="font-mono text-[10px] text-[#047857] font-semibold">
                                  Final stage (V4)
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </SectionDropdown>

        {/* NEW / OPEN Batch Evaluation Runner (8,000 rows per version, zero LLM calls) */}
        <SectionDropdown
          tone="subtle"
          defaultOpen={false}
          icon={<Layers size={15} className="text-[#0B2545]" />}
          title="NEW / OPEN Batch Comparison (policy_cases.csv · 8,000 rows/version)"
          subtitle="Read-only deterministic evaluation across V2, V3, and V4 with zero deduplication, zero LLM calls, and zero DB writes."
          badge={
            batchReport ? (
              <span className="px-2 py-0.5 rounded bg-[#ECFDF5] border border-[#A7F3D0] font-mono text-[10px] font-bold text-[#047857]">
                {batchReport.demoDate} · {batchReport.invalidV3RejectedCount}/4 invalid rejected
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded bg-white border border-[#D1CCC0] font-mono text-[10px] font-bold text-[#4B5563]">
                On-Demand
              </span>
            )
          }
          contentClassName="p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <label htmlFor="batch-demo-date" className="font-mono font-semibold text-[#0B2545]">
                Anchor Date:
              </label>
              <input
                id="batch-demo-date"
                type="date"
                value={batchDate}
                onChange={(e) => setBatchDate(e.target.value)}
                className="h-8 rounded border border-[#D1CCC0] bg-white px-2.5 font-mono text-xs text-[#0B2545]"
              />
            </div>
            <button
              type="button"
              disabled={batchLoading}
              onClick={() => void handleRunBatchCompare()}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              <Play size={12} />
              <span>{batchLoading ? "Evaluating 24,000 rows..." : "Run V2–V4 Batch Check"}</span>
            </button>
          </div>
          {batchError && (
            <p className="rounded border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-semibold text-[#B91C1C]">
              {batchError}
            </p>
          )}
          {batchReport && (
            <div className="space-y-2 text-xs">
              <div className="flex flex-wrap gap-2 font-mono text-[11px] text-[#4B5563]">
                <span>LLM calls: <strong className="text-[#0B2545]">{batchReport.llmCallsMade}</strong></span>
                <span>· DB writes: <strong className="text-[#0B2545]">{batchReport.dbWritesMade}</strong></span>
                <span>· invalid_V3 rejected: <strong className="text-[#047857]">{batchReport.invalidV3RejectedCount}/4</strong></span>
              </div>
              <div className="overflow-x-auto border border-[#E2DED5] rounded-md bg-white">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-[#F7F5F0] border-b border-[#E2DED5] font-mono text-[10px] uppercase text-[#4B5563]">
                      <th className="py-2 px-2.5">Version</th>
                      <th className="py-2 px-2.5">State</th>
                      <th className="py-2 px-2.5">Rows</th>
                      <th className="py-2 px-2.5">Local Override</th>
                      <th className="py-2 px-2.5">Human Review</th>
                      <th className="py-2 px-2.5">ID Masked</th>
                      <th className="py-2 px-2.5">Overdue</th>
                      <th className="py-2 px-2.5">Missing / Invalid</th>
                      <th className="py-2 px-2.5">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2DED5]">
                    {batchReport.versions.flatMap((ver) =>
                      (["NEW", "OPEN"] as const).map((stateKey) => {
                        const row = ver.byState[stateKey];
                        if (!row) return null;
                        return (
                          <tr key={`${ver.versionTag}-${stateKey}`} className="hover:bg-[#F7F5F0]">
                            <td className="py-1.5 px-2.5 font-mono font-bold text-[#0B2545]">{ver.versionTag}</td>
                            <td className="py-1.5 px-2.5 font-mono font-semibold text-[#1D4ED8]">{stateKey}</td>
                            <td className="py-1.5 px-2.5 font-mono">{row.total.toLocaleString()}</td>
                            <td className="py-1.5 px-2.5 font-mono">{row.localRuleOverridesHit.toLocaleString()}</td>
                            <td className="py-1.5 px-2.5 font-mono">{row.humanReviewRequiredCount.toLocaleString()}</td>
                            <td className="py-1.5 px-2.5 font-mono">{row.identityProtectedCount.toLocaleString()}</td>
                            <td className="py-1.5 px-2.5 font-mono font-semibold text-[#B91C1C]">{row.overdueCount.toLocaleString()}</td>
                            <td className="py-1.5 px-2.5 font-mono text-[#B45309]">{row.missingOrInvalidCount.toLocaleString()}</td>
                            <td className="py-1.5 px-2.5 font-mono text-[#71717A]">{ver.elapsedMs.toFixed(0)} ms</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </SectionDropdown>

        {/* 7-Day Surge & SLA Risk Forecast + Leaflet GIS Link */}
        <SectionDropdown
          tone="subtle"
          defaultOpen={false}
          icon={<BarChart3 size={15} className="text-[#047857]" />}
          title="7-Day Surge & Taluka/Department SLA Risk (Prophet + GIS)"
          subtitle="Non-PII 7-day surge forecast with taluka/department SLA exposure and direct link to the Nanded Leaflet GIS map."
          badge={
            surgeData ? (
              <span className="px-2 py-0.5 rounded bg-white border border-[#D1CCC0] font-mono text-[10px] font-bold text-[#0B2545]">
                Engine: {surgeData.engine}
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded bg-white border border-[#D1CCC0] font-mono text-[10px] font-bold text-[#4B5563]">
                7-Day Window
              </span>
            )
          }
          contentClassName="p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/admin/map"
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-xs font-semibold text-[#1D4ED8]"
              >
                <MapPin size={12} />
                <span>Open Nanded Leaflet GIS Map</span>
              </Link>
              <Link
                href="/admin/analytics"
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-xs font-semibold text-[#0B2545]"
              >
                <BarChart3 size={12} />
                <span>Open Full Analytics</span>
              </Link>
            </div>
            <button
              type="button"
              disabled={surgeLoading}
              onClick={() => void handleLoadSurgeForecast()}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={12} className={surgeLoading ? "animate-spin" : ""} />
              <span>{surgeLoading ? "Forecasting..." : "Load 7-Day Forecast"}</span>
            </button>
          </div>
          {surgeError && (
            <p className="rounded border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-semibold text-[#B91C1C]">
              {surgeError}
            </p>
          )}
          {surgeData && (
            <div className="space-y-3 text-xs">
              <p className="rounded border border-[#E2DED5] bg-white px-3 py-2 text-[11px] text-[#4B5563]">
                <strong className="text-[#0B2545]">Engine ({surgeData.engine}):</strong> {surgeData.engineNote} Observed days: <span className="font-mono font-semibold text-[#0B2545]">{surgeData.historicalDaysObserved}</span>.
              </p>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                <div className="rounded border border-[#E2DED5] bg-white p-3">
                  <div className="font-mono text-[10px] font-bold uppercase text-[#4B5563] mb-2">
                    7-Day Projected Intake
                  </div>
                  <div className="space-y-1 font-mono text-[11px]">
                    {surgeData.dailyForecast.map((pt) => (
                      <div key={pt.date} className="flex items-center justify-between gap-2">
                        <span className="text-[#4B5563]">{pt.date}</span>
                        <span className="font-bold text-[#0B2545]">{pt.predictedGrievances}</span>
                        <span className="text-[10px] text-[#71717A]">({pt.lowerBound}–{pt.upperBound})</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded border border-[#E2DED5] bg-white p-3">
                  <div className="font-mono text-[10px] font-bold uppercase text-[#4B5563] mb-2">
                    Taluka SLA Risk
                  </div>
                  <div className="space-y-1 text-[11px]">
                    {surgeData.talukaSlaRisks.length === 0 ? (
                      <p className="text-[#71717A]">No open taluka cases yet.</p>
                    ) : (
                      surgeData.talukaSlaRisks.map((t) => (
                        <div key={t.taluka} className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#0B2545] truncate">{t.taluka}</span>
                          <span className="font-mono text-[#4B5563]">{t.openCases} open · {t.overdueCases} late</span>
                          <span className={`font-mono text-[10px] font-bold ${t.riskLevel === "HIGH" ? "text-[#B91C1C]" : t.riskLevel === "MEDIUM" ? "text-[#B45309]" : "text-[#047857]"}`}>{t.riskLevel}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
                <div className="rounded border border-[#E2DED5] bg-white p-3">
                  <div className="font-mono text-[10px] font-bold uppercase text-[#4B5563] mb-2">
                    Department SLA Risk
                  </div>
                  <div className="space-y-1 text-[11px]">
                    {surgeData.departmentSlaRisks.length === 0 ? (
                      <p className="text-[#71717A]">No open department cases yet.</p>
                    ) : (
                      surgeData.departmentSlaRisks.map((d) => (
                        <div key={d.departmentId} className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#0B2545] truncate">{d.departmentId} · {d.departmentName}</span>
                          <span className="font-mono text-[#4B5563] shrink-0">{d.overdueCases}/{d.openCases}</span>
                          <span className={`font-mono text-[10px] font-bold shrink-0 ${d.riskLevel === "HIGH" ? "text-[#B91C1C]" : d.riskLevel === "MEDIUM" ? "text-[#B45309]" : "text-[#047857]"}`}>{d.riskLevel}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </SectionDropdown>

        {/* JSON Update Editor + Version Audit History as compact dropdowns */}
        <div className="space-y-4 pt-2 border-t border-[#E2DED5]">
          <SectionDropdown
            tone="subtle"
            defaultOpen={false}
            icon={<FileCode2 size={15} className="text-[#0B2545]" />}
            title="Incremental JSON Rule Update / Single-File Test"
            subtitle="Load V2/V3/V4 presets, test invalid JSON rejection, or upload a .json policy update."
            badge={
              <span className="px-2 py-0.5 rounded bg-white border border-[#D1CCC0] font-mono text-[10px] font-bold text-[#4B5563]">
                Editor &amp; Presets
              </span>
            }
            contentClassName="p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-end gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => void handleFileChange(e.target.files?.[0] ?? null)}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] hover:bg-[#EFECE6] text-xs font-semibold text-[#0B2545] cursor-pointer"
                >
                  <Upload size={13} />
                  <span>{selectedFile ? selectedFile.name : "Upload .json"}</span>
                </button>
                {selectedFile && (
                  <button
                    type="button"
                    onClick={() => setSelectedFile(null)}
                    className="text-xs font-semibold text-[#4B5563] hover:text-[#0B2545] cursor-pointer"
                  >
                    Use Editor Text
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => handleLoadPreset(PRESET_V2)}
                className="px-2.5 py-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] font-mono text-[11px] font-semibold cursor-pointer"
              >
                JSON Preset V2
              </button>
              <button
                type="button"
                onClick={() => handleLoadPreset(PRESET_V3)}
                className="px-2.5 py-1 rounded border border-[#A7F3D0] bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[#047857] font-mono text-[11px] font-semibold cursor-pointer"
              >
                JSON Preset V3
              </button>
              <button
                type="button"
                onClick={() => handleLoadPreset(PRESET_V4)}
                className="px-2.5 py-1 rounded border border-[#E2DED5] bg-[#EFECE6] hover:bg-[#E2DED5] text-[#0B2545] font-mono text-[11px] font-semibold cursor-pointer"
              >
                JSON Preset V4
              </button>
              <button
                type="button"
                onClick={() => handleLoadPreset(PRESET_INVALID_SKIP)}
                className="px-2.5 py-1 rounded border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] font-mono text-[11px] font-semibold cursor-pointer"
              >
                Invalid JSON Test
              </button>
              <button
                type="button"
                onClick={handleReapplyLatestActive}
                className="px-2.5 py-1 rounded border border-[#FDE68A] bg-[#FFFBEB] hover:bg-[#FEF3C7] text-[#B45309] font-mono text-[11px] font-semibold cursor-pointer"
              >
                Load Active Payload
              </button>
            </div>

            <textarea
              aria-label="Live policy JSON payload editor"
              rows={9}
              value={jsonText}
              onChange={(e) => {
                setSelectedFile(null);
                setJsonText(e.target.value);
              }}
              spellCheck={false}
              className="w-full rounded-md border border-[#D1CCC0] bg-[#F7F5F0] p-3 font-mono text-xs text-[#0B2545] focus:border-[#1D4ED8] focus:bg-white focus:outline-none leading-relaxed"
            />

            <div className="flex flex-wrap items-center justify-end gap-3">
              <button
                type="button"
                disabled={!isDistrict || applying}
                onClick={() => void handleApplyJson()}
                className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <FileCode2 size={14} />
                <span>{applying ? "Applying Live..." : "Apply JSON Update"}</span>
              </button>
            </div>
          </SectionDropdown>

          {/* Version Audit History Dropdown */}
          <SectionDropdown
            tone="subtle"
            defaultOpen={false}
            icon={<History size={15} className="text-[#0B2545]" />}
            title="Version Audit Log (V1–V4)"
            subtitle="Inspect applied, rolled-back, superseded, and rejected snapshot attempts."
            badge={
              <span className="px-2 py-0.5 rounded bg-white border border-[#D1CCC0] font-mono text-[10px] font-bold text-[#4B5563]">
                {history.length} events
              </span>
            }
            contentClassName="p-4"
          >
            <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
              {history.length === 0 ? (
                <p className="text-xs text-[#4B5563] py-4 text-center">No version events logged yet.</p>
              ) : (
                history.map((item) => {
                  const badgeCls =
                    item.status === "ACTIVE"
                      ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]"
                      : item.status === "REJECTED"
                      ? "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                      : "bg-[#EFECE6] border-[#D1CCC0] text-[#4B5563]";
                  return (
                    <div
                      key={item.id}
                      className="rounded-md border border-[#E2DED5] bg-white p-3 space-y-1 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-[#0B2545]">
                            {item.versionTag}
                          </span>
                          <span className={`px-2 py-0.5 rounded border font-mono text-[10px] font-bold ${badgeCls}`}>
                            {item.status}
                          </span>
                        </div>
                        <span className="font-mono text-[10px] text-[#71717A]">
                          {formatCivicDate(item.appliedAt)}
                        </span>
                      </div>

                      {item.status === "REJECTED" ? (
                        <p className="text-[#B91C1C] leading-snug">
                          {item.errorMessage || "Validation rejected."} Previous version kept active.
                        </p>
                      ) : (
                        <p className="text-[#4B5563] font-mono text-[11px]">
                          Open cases re-evaluated: {item.migratedCasesCount} · SHA {item.checksum.slice(0, 10)}
                        </p>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </SectionDropdown>
        </div>
      </div>

      {/* Live Category Rules Table Dropdown */}
      <SectionDropdown
        tone="default"
        defaultOpen={false}
        icon={<Layers size={15} className="text-[#1D4ED8]" />}
        title="Live Category Policy Rules & Required Form Schema"
        subtitle="Queried directly from PostgreSQL on every citizen intake request, local taluka override, and escalation check."
        badge={
          <span className="px-2 py-0.5 rounded bg-[#EFF6FF] border border-[#BFDBFE] font-mono text-[10px] font-bold text-[#1D4ED8]">
            {sortedRules.length} categories
          </span>
        }
        contentClassName="p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-[#4B5563]">
            <label htmlFor="policy-rule-limit" className="font-mono text-[11px] font-semibold">
              Rows shown:
            </label>
            <select
              id="policy-rule-limit"
              value={ruleLimit}
              onChange={(e) => setRuleLimit(Number(e.target.value))}
              className="h-9 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] px-2.5 font-mono text-xs font-bold text-[#0B2545]"
            >
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={60}>60 (All)</option>
            </select>
          </div>
          <input
            type="search"
            aria-label="Filter policy rules"
            value={ruleSearch}
            onChange={(e) => setRuleSearch(e.target.value)}
            placeholder="Filter category or dept (e.g. C001, D021)..."
            className="h-9 w-full sm:w-64 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] px-3 text-xs text-[#0B2545] placeholder:text-[#71717A] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
          />
        </div>

        <div className="overflow-x-auto border border-[#E2DED5] rounded-md">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#F7F5F0] border-b border-[#E2DED5] font-mono text-[11px] uppercase text-[#4B5563]">
                <th className="py-2.5 px-3">Category</th>
                <th className="py-2.5 px-3">Master Owner</th>
                <th className="py-2.5 px-3">SLA</th>
                <th className="py-2.5 px-3">Evidence / Esc</th>
                <th className="py-2.5 px-3">Required Fields</th>
                <th className="py-2.5 px-3">Ver</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2DED5]">
              {sortedRules.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-xs text-[#4B5563]">
                    <div className="space-y-2">
                      <p>No policy rules match &ldquo;{ruleSearch}&rdquo;.</p>
                      <button
                        type="button"
                        onClick={() => setRuleSearch("")}
                        className="inline-flex h-8 items-center rounded border border-[#D1CCC0] bg-[#F7F5F0] px-3 text-xs font-semibold text-[#0B2545] hover:bg-[#EFECE6] cursor-pointer"
                      >
                        Reset Rule Search
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                sortedRules.slice(0, ruleLimit).map((rule) => (
                <tr key={rule.categoryId} className="hover:bg-[#F7F5F0]">
                  <td className="py-2.5 px-3">
                    <span className="font-mono font-bold text-[#1D4ED8] mr-1.5">{rule.categoryId}</span>
                    <span className="font-semibold text-[#0B2545]">{rule.categoryName}</span>
                    {(rule.sensitive || rule.identityHiding) && (
                      <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] font-mono text-[10px]">
                        PROTECTED
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-[#0B2545]">
                    <span className="font-mono text-[#4B5563] mr-1">{rule.departmentId}</span>
                    {rule.departmentName || rule.departmentId}
                  </td>
                  <td className="py-2.5 px-3 font-mono font-semibold text-[#047857]">
                    {rule.slaDays}d
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-[#4B5563]">
                    <div>{rule.evidenceMode || "default"}</div>
                    <div className="text-[10px] text-[#71717A]">{rule.escalationHours || "24|12"}h</div>
                  </td>
                  <td className="py-2.5 px-3">
                    {rule.requiredFields.length === 0 ? (
                      <span className="text-[#71717A]">Base description</span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {rule.requiredFields.map((field) => (
                          <span
                            key={field.name}
                            className="inline-flex items-center px-2 py-0.5 rounded bg-[#EFF6FF] border border-[#BFDBFE] font-mono text-[10px] font-semibold text-[#1D4ED8]"
                          >
                            {field.name}
                            {field.constraint ? ` (${field.constraint})` : ""}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${
                        rule.policyVersion > 1
                          ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]"
                          : "bg-[#EFECE6] border-[#E2DED5] text-[#4B5563]"
                      }`}
                    >
                      V{rule.policyVersion}
                    </span>
                  </td>
                </tr>
              ))
              )}
            </tbody>
          </table>
        </div>
      </SectionDropdown>
    </div>
  );
}
