"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCheck2,
  GitBranch,
  History,
  Lock,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  X,
} from "lucide-react";

import CountUp from "@/components/CountUp";
import { Badge } from "@/components/ui/badge";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { extractApiError } from "@/lib/api";
import { playAlert } from "@/lib/sound";
import {
  decomposeGrievanceTasks,
  fetchGrievanceTasks,
  transferTaskApi,
  updateTaskStatusApi,
} from "@/lib/grievance-api";
import {
  formatCivicDate,
  type GrievanceTaskItem,
  type GrievanceTasksBundle,
  type TaskStatus,
} from "@/lib/grievance-store";

interface LinkedTasksPanelProps {
  grievanceId: number;
  mode: "admin" | "citizen";
  onTasksChanged?: (bundle: GrievanceTasksBundle) => void;
}

function taskStatusStyle(status: TaskStatus): {
  label: string;
  classes: string;
} {
  switch (status) {
    case "READY":
      return {
        label: "Ready to Start",
        classes: "border-[#A7F3D0] bg-[#ECFDF5] text-[#138808]",
      };
    case "BLOCKED":
      return {
        label: "Waiting on Prerequisite",
        classes: "border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]",
      };
    case "IN_PROGRESS":
      return {
        label: "In Progress",
        classes: "border-[#BFDBFE] bg-[#EFF6FF] text-[#133B6B]",
      };
    case "COMPLETED":
      return {
        label: "Completed",
        classes: "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]",
      };
    case "ESCALATED":
      return {
        label: "Escalated to Senior Officer",
        classes: "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]",
      };
  }
}

function isSafeTraceUrl(url?: string): url is string {
  if (!url) return false;
  return (
    url.startsWith("https://") ||
    url.startsWith("http://localhost") ||
    url.startsWith("http://127.0.0.1")
  );
}

export default function LinkedTasksPanel({
  grievanceId,
  mode,
  onTasksChanged,
}: LinkedTasksPanelProps) {
  const [bundle, setBundle] = useState<GrievanceTasksBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [bannerNotice, setBannerNotice] = useState("");
  const [loopBanner, setLoopBanner] = useState("");

  const [progressTaskId, setProgressTaskId] = useState<string | null>(null);
  const [progressNoteInput, setProgressNoteInput] = useState("");
  const [evidenceNoteInput, setEvidenceNoteInput] = useState("");

  const [transferModalTask, setTransferModalTask] =
    useState<GrievanceTaskItem | null>(null);
  const [targetDeptId, setTargetDeptId] = useState("");
  const [transferReason, setTransferReason] = useState("");

  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customTitle, setCustomTitle] = useState("");
  const [customDescription, setCustomDescription] = useState("");
  const [customDeptId, setCustomDeptId] = useState("D002");
  const [customDepIds, setCustomDepIds] = useState<string[]>([]);
  const [customDeadlineHours, setCustomDeadlineHours] = useState(24);
  const [customRequired, setCustomRequired] = useState(true);

  const onTasksChangedRef = useRef(onTasksChanged);
  useEffect(() => {
    onTasksChangedRef.current = onTasksChanged;
  }, [onTasksChanged]);

  const loadTasks = useCallback(async () => {
    setError("");
    try {
      const next = await fetchGrievanceTasks(grievanceId);
      setBundle(next);
      onTasksChangedRef.current?.(next);
    } catch (cause) {
      setError(extractApiError(cause, "Could not load linked department tasks."));
    } finally {
      setLoading(false);
    }
  }, [grievanceId]);

  useEffect(() => {
    let active = true;

    fetchGrievanceTasks(grievanceId)
      .then((next) => {
        if (!active) return;
        setBundle(next);
        onTasksChangedRef.current?.(next);
      })
      .catch((cause) => {
        if (!active) return;
        setError(
          extractApiError(cause, "Could not load linked department tasks.")
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [grievanceId]);

  const handlePresetDecompose = async (preset: "auto" | "burst_pipe_demo") => {
    if (busyKey) return;
    setBusyKey(`decompose:${preset}`);
    setError("");
    setBannerNotice("");
    try {
      const next = await decomposeGrievanceTasks(grievanceId, { preset });
      setBundle(next);
      onTasksChanged?.(next);
      setBannerNotice(
        preset === "burst_pipe_demo"
          ? "Created 3 linked demo tasks: Water Supply (READY), Electricity (READY in parallel), and Road Repairs (BLOCKED until pipe is fixed)."
          : `Auto-split into ${next.tasks.length} linked department task(s) with dependency enforcement.`
      );
    } catch (cause) {
      setError(extractApiError(cause, "Could not decompose grievance into linked tasks."));
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddCustomTask = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busyKey || !customTitle.trim()) return;
    setBusyKey("decompose:custom");
    setError("");
    setBannerNotice("");
    try {
      const next = await decomposeGrievanceTasks(grievanceId, {
        preset: "auto",
        tasks: [
          {
            title: customTitle.trim(),
            description: customDescription.trim(),
            owner_department_id: customDeptId,
            depends_on: customDepIds,
            deadline_hours: Number(customDeadlineHours) || 24,
            is_required: customRequired,
          },
        ],
      });
      setBundle(next);
      onTasksChanged?.(next);
      setCustomTitle("");
      setCustomDescription("");
      setCustomDepIds([]);
      setShowCustomForm(false);
      setBannerNotice("Added custom linked department task.");
    } catch (cause) {
      setError(extractApiError(cause, "Could not create custom task."));
    } finally {
      setBusyKey(null);
    }
  };

  const handleTaskStatus = async (
    task: GrievanceTaskItem,
    nextStatus: TaskStatus,
    notes?: { progressNote?: string; evidenceNote?: string }
  ) => {
    if (busyKey) return;
    setBusyKey(`status:${task.taskId}`);
    setError("");
    setBannerNotice("");
    try {
      const res = await updateTaskStatusApi(task.taskId, {
        status: nextStatus,
        progressNote: notes?.progressNote,
        evidenceNote: notes?.evidenceNote,
      });
      setBundle(res.bundle);
      onTasksChanged?.(res.bundle);
      if (res.unblockedTaskIds.length > 0) {
        setBannerNotice(
          `${task.taskId} completed — automatically unblocked ${res.unblockedTaskIds.join(", ")} to READY.`
        );
      } else {
        setBannerNotice(
          `${task.taskId} updated to ${res.task.status} (progress v${res.task.progressVersion}).`
        );
      }
      if (progressTaskId === task.taskId) {
        setProgressTaskId(null);
        setProgressNoteInput("");
        setEvidenceNoteInput("");
      }
    } catch (cause) {
      setError(extractApiError(cause, `Could not update ${task.taskId}.`));
    } finally {
      setBusyKey(null);
    }
  };

  const handleSubmitProgress = async (
    task: GrievanceTaskItem,
    event: FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    if (!progressNoteInput.trim() && !evidenceNoteInput.trim()) return;
    await handleTaskStatus(task, task.status === "READY" ? "IN_PROGRESS" : task.status, {
      progressNote: progressNoteInput.trim() || undefined,
      evidenceNote: evidenceNoteInput.trim() || undefined,
    });
  };

  const openTransferModal = (task: GrievanceTaskItem) => {
    const firstAlternate =
      bundle?.departments.find(
        (d) => d.departmentId !== task.ownerDepartmentId
      )?.departmentId || "";
    setTransferModalTask(task);
    setTargetDeptId(firstAlternate);
    setTransferReason("");
    setError("");
  };

  const handleConfirmTransfer = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!transferModalTask || !targetDeptId || !transferReason.trim() || busyKey) {
      return;
    }
    setBusyKey(`transfer:${transferModalTask.taskId}`);
    setError("");
    setBannerNotice("");
    try {
      const res = await transferTaskApi(transferModalTask.taskId, {
        toDepartmentId: targetDeptId,
        fromDepartmentId: transferModalTask.ownerDepartmentId,
        reason: transferReason.trim(),
      });
      setBundle(res.bundle);
      onTasksChanged?.(res.bundle);
      setTransferModalTask(null);
      if (res.loopDetected) {
        playAlert();
        setLoopBanner(
          "Repeated hand-off loop stopped (A → B → A with no progress). Escalated to District Collector / Senior Nodal Officer."
        );
      } else {
        setBannerNotice(res.message);
      }
    } catch (cause) {
      setError(extractApiError(cause, "Could not transfer task."));
    } finally {
      setBusyKey(null);
    }
  };

  const tasks = bundle?.tasks ?? [];
  const transfers = bundle?.transferHistory ?? [];
  const summary = bundle?.summary;
  const requiredCompleted = summary?.requiredCompletedTasks ?? 0;
  const requiredTotal = summary?.requiredTasks ?? 0;
  const effectiveLoopAlert =
    loopBanner ||
    (bundle?.loopEscalationAlert?.detected
      ? "Repeated hand-off loop stopped (A → B → A with no progress). Escalated to District Collector / Senior Nodal Officer."
      : "");
  const loopTraceUrl = bundle?.loopEscalationAlert?.langfuseTraceUrl;

  if (mode === "citizen" && !loading && tasks.length === 0 && !error) {
    return null;
  }

  return (
    <TooltipProvider delay={100}>
      <section className="rounded-lg border border-[#E2DED5] bg-[#FCFBFA] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2DED5] pb-3.5">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <GitBranch size={16} className="text-[#133B6B]" />
              <h3 className="text-sm sm:text-base font-extrabold text-[#0B2545]">
                Linked Department Tasks &amp; Dependencies
              </h3>
              {requiredTotal > 0 && (
                <Badge
                  variant="outline"
                  className={`font-mono text-[11px] font-bold ${
                    requiredCompleted === requiredTotal
                      ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#138808]"
                      : "border-[#BFDBFE] bg-[#EFF6FF] text-[#133B6B]"
                  }`}
                >
                  <CountUp to={requiredCompleted} duration={0.4} trigger="load" /> /{" "}
                  {requiredTotal} required tasks completed
                </Badge>
              )}
            </div>
            <p className="text-xs text-[#4B5563]">
              {mode === "admin"
                ? "Coordinate multi-department execution, enforce prerequisite dependencies, and halt A → B → A hand-off loops."
                : "Track linked department work streams, prerequisites, and escalations for your complaint."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loading || Boolean(busyKey)}
              onClick={() => void loadTasks()}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#D1CCC0] bg-white px-2.5 text-xs font-semibold text-[#0B2545] hover:bg-[#F7F5F0] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                size={12}
                className={loading ? "animate-spin" : ""}
              />
              <span>Refresh</span>
            </button>

            {mode === "admin" && (
              <button
                type="button"
                disabled={Boolean(busyKey)}
                onClick={() => setShowCustomForm((prev) => !prev)}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] px-2.5 text-xs font-bold text-[#0B2545] hover:bg-white cursor-pointer"
              >
                <Plus size={13} />
                <span>{showCustomForm ? "Close Form" : "Add Task"}</span>
              </button>
            )}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B91C1C]"
          >
            {error}
          </div>
        )}

        {bannerNotice && (
          <div
            role="status"
            className="rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-xs font-semibold text-[#047857] flex items-center gap-2"
          >
            <CheckCircle2 size={14} className="shrink-0" />
            <span>{bannerNotice}</span>
          </div>
        )}

        {effectiveLoopAlert && (
          <div
            role="alert"
            className="rounded-lg border-2 border-[#FECACA] bg-[#FEF2F2] p-4 text-xs sm:text-sm text-[#991B1B] space-y-1.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-extrabold text-[#B91C1C]">
                <ShieldAlert size={17} className="shrink-0" />
                <span>Hand-Off Loop Breaker Triggered</span>
              </div>
              {isSafeTraceUrl(loopTraceUrl) && (
                <a
                  href={loopTraceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-[#133B6B] hover:underline"
                >
                  Langfuse Trace <ExternalLink size={12} />
                </a>
              )}
            </div>
            <p className="font-semibold text-[#0B2545]">{effectiveLoopAlert}</p>
            {bundle?.loopEscalationAlert && (
              <p className="font-mono text-[11px] text-[#B91C1C]">
                Task {bundle.loopEscalationAlert.taskId} · Senior Owner:{" "}
                {bundle.loopEscalationAlert.escalatedTo}
              </p>
            )}
          </div>
        )}

        {requiredTotal > 0 && (
          <div
            className={`rounded-md border px-3.5 py-2.5 text-xs font-semibold flex flex-wrap items-center justify-between gap-2 ${
              requiredCompleted >= requiredTotal
                ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
                : "border-[#FCD34D] bg-[#FFFBEB] text-[#92400E]"
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              {requiredCompleted >= requiredTotal ? (
                <CheckCircle2 size={14} className="text-[#138808] shrink-0" />
              ) : (
                <Lock size={14} className="text-[#B45309] shrink-0" />
              )}
              <span>
                {requiredCompleted >= requiredTotal
                  ? `All required department tasks completed (${requiredCompleted} / ${requiredTotal} done). Parent grievance is ready for District closure.`
                  : `Grievance stays open until all required tasks are completed (${requiredCompleted} / ${requiredTotal} done).`}
              </span>
            </span>
          </div>
        )}

        {mode === "admin" && showCustomForm && (
          <form
            onSubmit={handleAddCustomTask}
            className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-4 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-mono text-[11px] font-bold uppercase text-[#52525B] mb-1">
                  Task Title *
                </label>
                <input
                  required
                  minLength={2}
                  maxLength={220}
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder="e.g. Replace damaged valve chamber cover"
                  className="w-full h-9 rounded-md border border-[#D4D4D8] bg-white px-3 text-xs text-[#18181B]"
                />
              </div>
              <div>
                <label className="block font-mono text-[11px] font-bold uppercase text-[#52525B] mb-1">
                  Owner Department
                </label>
                <select
                  value={customDeptId}
                  onChange={(e) => setCustomDeptId(e.target.value)}
                  className="w-full h-9 rounded-md border border-[#D4D4D8] bg-white px-2.5 text-xs text-[#18181B]"
                >
                  {(bundle?.departments ?? []).map((dept) => (
                    <option key={dept.departmentId} value={dept.departmentId}>
                      {dept.departmentId} · {dept.departmentName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <input
              maxLength={2000}
              value={customDescription}
              onChange={(e) => setCustomDescription(e.target.value)}
              placeholder="Work scope or inspection checklist notes (optional)"
              className="w-full h-9 rounded-md border border-[#D4D4D8] bg-white px-3 text-xs text-[#18181B]"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-xs text-[#18181B]">
                  <input
                    type="checkbox"
                    checked={customRequired}
                    onChange={(e) => setCustomRequired(e.target.checked)}
                    className="rounded border-[#D4D4D8]"
                  />
                  <span>Required to close parent</span>
                </label>

                <label className="inline-flex items-center gap-1.5 text-xs text-[#52525B]">
                  <span>SLA (hrs):</span>
                  <input
                    type="number"
                    min={1}
                    max={720}
                    value={customDeadlineHours}
                    onChange={(e) =>
                      setCustomDeadlineHours(Number(e.target.value) || 24)
                    }
                    className="w-16 h-8 rounded-md border border-[#D4D4D8] bg-white px-2 font-mono text-xs text-[#18181B]"
                  />
                </label>
              </div>

              <button
                type="submit"
                disabled={busyKey === "decompose:custom"}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#18181B] px-3.5 text-xs font-bold text-white hover:bg-[#27272A] disabled:opacity-50 cursor-pointer"
              >
                <Plus size={13} />
                <span>Create Task</span>
              </button>
            </div>

            {tasks.length > 0 && (
              <div className="pt-1">
                <span className="block font-mono text-[10px] uppercase text-[#71717A] mb-1.5">
                  Depends On Prerequisite Task(s):
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {tasks.map((existing) => {
                    const checked = customDepIds.includes(existing.taskId);
                    return (
                      <button
                        key={existing.taskId}
                        type="button"
                        onClick={() =>
                          setCustomDepIds((prev) =>
                            checked
                              ? prev.filter((id) => id !== existing.taskId)
                              : [...prev, existing.taskId]
                          )
                        }
                        className={`rounded border px-2 py-1 font-mono text-[11px] font-semibold cursor-pointer ${
                          checked
                            ? "border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]"
                            : "border-[#E4E4E7] bg-white text-[#52525B]"
                        }`}
                      >
                        {existing.taskId} · {existing.title}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </form>
        )}

        {loading && !bundle ? (
          <div className="flex items-center justify-center py-6 font-mono text-xs text-[#52525B] gap-2">
            <RefreshCw size={14} className="animate-spin text-[#1D4ED8]" />
            <span>Loading linked tasks…</span>
          </div>
        ) : tasks.length === 0 ? (
          <div className="rounded-md border border-dashed border-[#D1CCC0] bg-[#F7F5F0] p-4 text-center space-y-3">
            <div className="space-y-1">
              <p className="text-xs sm:text-sm font-semibold text-[#0B2545]">
                No linked child tasks yet for this complaint.
              </p>
              <p className="text-xs text-[#4B5563]">
                Complaints spanning multiple departments auto-split on intake. Officers can also split manually or run the Water + Electricity + Road burst-pipe dependency demo below.
              </p>
            </div>
            {mode === "admin" && (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() => void handlePresetDecompose("auto")}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#0B2545] px-3.5 text-xs font-bold text-white hover:bg-[#133B6B] disabled:opacity-50 cursor-pointer"
                >
                  <GitBranch size={13} />
                  <span>
                    {busyKey === "decompose:auto"
                      ? "Splitting…"
                      : "Auto-Split Multi-Dept Tasks"}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() => void handlePresetDecompose("burst_pipe_demo")}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#133B6B] bg-white px-3.5 text-xs font-bold text-[#133B6B] hover:bg-[#EFF6FF] disabled:opacity-50 cursor-pointer"
                >
                  <Play size={13} />
                  <span>
                    {busyKey === "decompose:burst_pipe_demo"
                      ? "Creating Demo…"
                      : "Burst Pipe Demo (Water + Electric + Road)"}
                  </span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {tasks.map((task) => {
              const badge = taskStatusStyle(task.status);
              const isBlocked = task.status === "BLOCKED";
              const isCompleted = task.status === "COMPLETED";
              const isEscalated = task.status === "ESCALATED";
              const waitingLines = task.blockingTasks.map((b) =>
                b.ownerDepartmentName
                  ? `${b.ownerDepartmentName} — ${b.title}`
                  : `${b.title} (${b.taskId})`
              );
              const waitingSummary = waitingLines.join(", ");
              const blockTooltip = waitingSummary
                ? `Cannot start or complete yet — waiting for ${waitingSummary} to be completed.`
                : "Blocked until all prerequisite tasks are completed.";

              return (
                <div
                  key={task.taskId}
                  className={`rounded-lg border p-4 space-y-2.5 transition-colors ${
                    isEscalated
                      ? "border-[#FECACA] bg-[#FEF2F2]/60"
                      : isBlocked
                      ? "border-[#FDE68A] bg-[#FFFBEB]/60"
                      : isCompleted
                      ? "border-[#A7F3D0] bg-[#ECFDF5]/45"
                      : "border-[#E2DED5] bg-white"
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-extrabold text-[#0B2545]">
                          {task.taskId}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded border ${badge.classes}`}
                        >
                          {isBlocked && <Lock size={11} />}
                          {isEscalated && <ShieldAlert size={11} />}
                          {badge.label}
                        </span>
                        <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded border border-[#E2DED5] bg-[#F7F5F0] text-[#4B5563]">
                          {task.ownerDepartmentId} · {task.ownerDepartmentName}
                        </span>
                        <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#EFECE6] text-[#4B5563]">
                          Progress v{task.progressVersion}
                        </span>
                        {!task.isRequired && (
                          <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#EFECE6] text-[#6B7280]">
                            Optional
                          </span>
                        )}
                      </div>

                      <h4 className="text-sm font-bold text-[#0B2545]">
                        {task.title}
                      </h4>
                      {task.description && (
                        <p className="text-xs text-[#4B5563] leading-relaxed">
                          {task.description}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5 text-[11px] text-[#4B5563]">
                        <span className="inline-flex items-center gap-1 font-mono">
                          <Clock size={12} className="text-[#B45309]" />
                          Deadline: {formatCivicDate(task.deadline)}
                        </span>
                        {isBlocked && waitingSummary && (
                          <span className="inline-flex items-center gap-1 font-semibold text-[#B45309]">
                            <Lock size={11} />
                            Must wait until: {waitingSummary} is completed
                          </span>
                        )}
                        {!isBlocked && task.dependsOnTaskIds.length > 0 && (
                          <span className="font-mono text-[#133B6B]">
                            Depends on: {task.dependsOnTaskIds.join(", ")}
                          </span>
                        )}
                        {task.assignedSeniorOfficer && (
                          <span className="inline-flex items-center gap-1 font-bold text-[#B91C1C]">
                            <UserCheck size={12} />
                            Senior Owner: {task.assignedSeniorOfficer}
                          </span>
                        )}
                      </div>

                      {(task.latestProgressNote || task.evidenceNote) && (
                        <div className="rounded border border-[#E2DED5] bg-[#F7F5F0] px-2.5 py-1.5 text-[11px] text-[#0B2545] space-y-0.5">
                          {task.latestProgressNote && (
                            <div>
                              <strong>Progress Note:</strong> {task.latestProgressNote}
                            </div>
                          )}
                          {task.evidenceNote && (
                            <div>
                              <strong>Evidence:</strong> {task.evidenceNote}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {mode === "admin" && (
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {isBlocked ? (
                          <>
                            <Tooltip>
                              <TooltipTrigger
                                render={<span tabIndex={0} className="inline-flex cursor-not-allowed" />}
                              >
                                <button
                                  type="button"
                                  disabled
                                  aria-disabled="true"
                                  className="inline-flex h-8 items-center gap-1 rounded-md border border-[#E4E4E7] bg-[#F4F4F5] px-2.5 text-xs font-bold text-[#71717A] opacity-65 pointer-events-none"
                                >
                                  <Lock size={12} />
                                  <span>Start</span>
                                </button>
                              </TooltipTrigger>
                              <TooltipContent>{blockTooltip}</TooltipContent>
                            </Tooltip>

                            <Tooltip>
                              <TooltipTrigger
                                render={<span tabIndex={0} className="inline-flex cursor-not-allowed" />}
                              >
                                <button
                                  type="button"
                                  disabled
                                  aria-disabled="true"
                                  className="inline-flex h-8 items-center gap-1 rounded-md border border-[#E4E4E7] bg-[#F4F4F5] px-2.5 text-xs font-bold text-[#71717A] opacity-65 pointer-events-none"
                                >
                                  <Lock size={12} />
                                  <span>Mark Complete</span>
                                </button>
                              </TooltipTrigger>
                              <TooltipContent>{blockTooltip}</TooltipContent>
                            </Tooltip>
                          </>
                        ) : (
                          <>
                            {(task.status === "READY" || task.status === "ESCALATED") && (
                              <button
                                type="button"
                                disabled={Boolean(busyKey)}
                                onClick={() => void handleTaskStatus(task, "IN_PROGRESS")}
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 text-xs font-bold text-[#1D4ED8] hover:bg-[#DBEAFE] disabled:opacity-50 cursor-pointer"
                              >
                                <Play size={12} />
                                <span>Start</span>
                              </button>
                            )}
                            {!isCompleted && (
                              <button
                                type="button"
                                disabled={Boolean(busyKey)}
                                onClick={() => void handleTaskStatus(task, "COMPLETED")}
                                className="inline-flex h-8 items-center gap-1 rounded-md bg-[#047857] px-2.5 text-xs font-bold text-white hover:bg-[#065F46] disabled:opacity-50 cursor-pointer"
                              >
                                <CheckCircle2 size={12} />
                                <span>Mark Complete</span>
                              </button>
                            )}
                          </>
                        )}

                        {!isCompleted && (
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() => {
                              setProgressTaskId((prev) =>
                                prev === task.taskId ? null : task.taskId
                              );
                              setProgressNoteInput(task.latestProgressNote || "");
                              setEvidenceNoteInput(task.evidenceNote || "");
                            }}
                            className="inline-flex h-8 items-center gap-1 rounded-md border border-[#D4D4D8] bg-white px-2.5 text-xs font-semibold text-[#18181B] hover:bg-[#F4F4F5] disabled:opacity-50 cursor-pointer"
                          >
                            <FileCheck2 size={12} />
                            <span>Progress</span>
                          </button>
                        )}

                        {!isCompleted && !isEscalated && (
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() => openTransferModal(task)}
                            className="inline-flex h-8 items-center gap-1 rounded-md border border-[#D4D4D8] bg-white px-2.5 text-xs font-bold text-[#18181B] hover:border-[#1D4ED8] hover:text-[#1D4ED8] disabled:opacity-50 cursor-pointer"
                          >
                            <ArrowRightLeft size={12} />
                            <span>Transfer</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {mode === "admin" && progressTaskId === task.taskId && (
                    <form
                      onSubmit={(e) => void handleSubmitProgress(task, e)}
                      className="mt-2 rounded-md border border-[#BFDBFE] bg-white p-3 space-y-2"
                    >
                      <div className="text-[11px] font-bold text-[#1D4ED8]">
                        Record meaningful progress / field evidence (increments progress_version from v{task.progressVersion} → v{task.progressVersion + 1})
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={progressNoteInput}
                          onChange={(e) => setProgressNoteInput(e.target.value)}
                          placeholder="Field progress note (e.g. Isolated valve & drained pit)"
                          className="h-8 rounded border border-[#D4D4D8] px-2.5 text-xs text-[#18181B]"
                        />
                        <input
                          type="text"
                          value={evidenceNoteInput}
                          onChange={(e) => setEvidenceNoteInput(e.target.value)}
                          placeholder="Inspection / photo / log ref (optional)"
                          className="h-8 rounded border border-[#D4D4D8] px-2.5 text-xs text-[#18181B]"
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setProgressTaskId(null)}
                          className="h-7 px-2.5 rounded border border-[#D4D4D8] text-xs font-semibold text-[#52525B] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={
                            Boolean(busyKey) ||
                            (!progressNoteInput.trim() && !evidenceNoteInput.trim())
                          }
                          className="h-7 px-3 rounded bg-[#1D4ED8] text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                        >
                          Save Progress
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Chronological Transfer History Timeline */}
        {transfers.length > 0 && (
          <div className="pt-3 border-t border-[#E2DED5] space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#0B2545]">
                <History size={14} className="text-[#133B6B]" />
                <span>Department Transfer History ({transfers.length})</span>
              </h4>
              <span className="font-mono text-[11px] text-[#4B5563]">
                Immutable hand-off &amp; loop ledger
              </span>
            </div>

            <ol className="space-y-2">
              {transfers.map((tr) => (
                <li
                  key={tr.id}
                  className={`rounded-md border p-3 text-xs space-y-1 ${
                    tr.loopDetected
                      ? "border-[#FECACA] bg-[#FEF2F2]"
                      : "border-[#E2DED5] bg-[#F7F5F0]"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-extrabold text-[#0B2545]">
                        {tr.taskId}
                      </span>
                      <span className="font-semibold text-[#0B2545]">
                        {tr.fromDepartmentName} ({tr.fromDepartmentId}) →{" "}
                        {tr.toDepartmentName} ({tr.toDepartmentId})
                      </span>
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-[#E2DED5] bg-white text-[#4B5563]">
                        Progress v{tr.progressVersionSnapshot}
                      </span>
                      {tr.loopDetected && (
                        <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-[#B91C1C] text-white">
                          <AlertTriangle size={10} />
                          LOOP STOPPED · Escalated to {tr.escalatedTo}
                        </span>
                      )}
                    </div>
                    <time className="font-mono text-[11px] text-[#6B7280]">
                      {formatCivicDate(tr.transferredAt)}
                    </time>
                  </div>
                  <p className="text-[#4B5563]">
                    <strong>Reason:</strong> {tr.reason}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        )}

        {/* Transfer Modal */}
        {mode === "admin" && transferModalTask && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="task-transfer-modal-title"
            className="fixed inset-0 z-[60] bg-[#0B2545]/55 flex items-center justify-center p-4"
          >
            <div className="w-full max-w-md rounded-lg border border-[#E2DED5] bg-white p-5 shadow-lg space-y-4">
              <div className="flex items-start justify-between gap-2 border-b border-[#E2DED5] pb-3">
                <div>
                  <span className="font-mono text-xs font-bold text-[#133B6B]">
                    {transferModalTask.taskId} · Progress v{transferModalTask.progressVersion}
                  </span>
                  <h4
                    id="task-transfer-modal-title"
                    className="text-base font-extrabold text-[#0B2545]"
                  >
                    Transfer Department Ownership
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setTransferModalTask(null)}
                  aria-label="Close transfer modal"
                  className="inline-flex h-8 w-8 items-center justify-center rounded border border-[#D1CCC0] text-[#4B5563] hover:text-[#0B2545] cursor-pointer"
                >
                  <X size={15} />
                </button>
              </div>

              <form onSubmit={handleConfirmTransfer} className="space-y-3 text-xs">
                <div className="rounded border border-[#E2DED5] bg-[#F7F5F0] p-2.5">
                  <span className="font-mono text-[10px] uppercase text-[#6B7280] block">
                    Current Owner Department
                  </span>
                  <strong className="text-[#0B2545]">
                    {transferModalTask.ownerDepartmentId} ·{" "}
                    {transferModalTask.ownerDepartmentName}
                  </strong>
                </div>

                <div>
                  <label className="block font-mono text-[11px] font-bold uppercase text-[#4B5563] mb-1">
                    Transfer To Department *
                  </label>
                  <select
                    required
                    value={targetDeptId}
                    onChange={(e) => setTargetDeptId(e.target.value)}
                    className="w-full h-9 rounded-md border border-[#D1CCC0] bg-white px-2.5 text-xs text-[#0B2545]"
                  >
                    {(bundle?.departments ?? [])
                      .filter(
                        (d) => d.departmentId !== transferModalTask.ownerDepartmentId
                      )
                      .map((dept) => (
                        <option key={dept.departmentId} value={dept.departmentId}>
                          {dept.departmentId} · {dept.departmentName}
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="block font-mono text-[11px] font-bold uppercase text-[#4B5563] mb-1">
                    Hand-Off Reason *
                  </label>
                  <textarea
                    required
                    minLength={3}
                    maxLength={1000}
                    rows={3}
                    value={transferReason}
                    onChange={(e) => setTransferReason(e.target.value)}
                    placeholder="Explain why this task is being routed to the target department..."
                    className="w-full rounded-md border border-[#D1CCC0] bg-[#F7F5F0] p-2.5 text-xs text-[#0B2545] focus:border-[#133B6B] focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setTransferModalTask(null)}
                    className="h-9 px-3.5 rounded-md border border-[#D1CCC0] bg-white text-xs font-semibold text-[#0B2545] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={
                      Boolean(busyKey) || !targetDeptId || transferReason.trim().length < 3
                    }
                    className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#0B2545] px-4 text-xs font-bold text-white hover:bg-[#133B6B] disabled:opacity-50 cursor-pointer"
                  >
                    <ArrowRightLeft size={13} />
                    <span>Confirm Transfer</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </section>
    </TooltipProvider>
  );
}
