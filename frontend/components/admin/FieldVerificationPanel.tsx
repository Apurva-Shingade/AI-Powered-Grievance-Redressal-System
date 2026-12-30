"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ExternalLink,
  HelpCircle,
  MapPin,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from "lucide-react";

import { extractApiError } from "@/lib/api";
import { playAlert, playSuccess } from "@/lib/sound";
import {
  fetchGrievanceVerifications,
  fetchVerificationPhotoObjectUrl,
  reviewRepairVerificationApi,
  verifyRepairProof,
} from "@/lib/grievance-api";
import {
  formatCivicDate,
  formatPlainStatusLabel,
  type RepairVerificationItem,
  type SimulatedGrievance,
} from "@/lib/grievance-store";

interface FieldVerificationPanelProps {
  grievance: SimulatedGrievance;
  canApprove?: boolean;
  onVerificationChanged?: () => void;
}

const ADVISORY_BANNER_TEXT =
  "Advisory Only — Human Review Required";

function formatPlainVerdictLabel(verdict?: string): string {
  switch (verdict) {
    case "PLAUSIBLE_FOR_REVIEW":
      return "Ready for District Approval";
    case "VERIFIED_MATCH":
      return "Verified Match";
    case "SUSPICIOUS_HOLD":
      return "Suspicious — Hold for Review";
    case "NEEDS_MORE_EVIDENCE":
      return "Uncertain — Ask More Evidence";
    default:
      return verdict || "Uncertain";
  }
}

function formatPlainHumanDecision(decision?: string): string {
  switch (decision) {
    case "APPROVED":
      return "Approved by Officer";
    case "REJECTED_REQUEST_REUPLOAD":
      return "More Evidence Requested";
    case "PENDING":
      return "Pending Human Review";
    default:
      return decision || "Pending Human Review";
  }
}

function isSafeExternalUrl(url?: string): url is string {
  if (!url) return false;
  return (
    url.startsWith("https://") ||
    url.startsWith("http://localhost") ||
    url.startsWith("http://127.0.0.1")
  );
}

export default function FieldVerificationPanel({
  grievance,
  canApprove = false,
  onVerificationChanged,
}: FieldVerificationPanelProps) {
  const [verifications, setVerifications] = useState<RepairVerificationItem[]>([]);
  const [selectedVerId, setSelectedVerId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [statusMsg, setStatusMsg] = useState("");

  const [afterPreviewLocal, setAfterPreviewLocal] = useState<string | null>(null);
  const [reviewerNote, setReviewerNote] = useState("");

  const [remoteBeforeUrl, setRemoteBeforeUrl] = useState<string | null>(null);
  const [remoteAfterUrl, setRemoteAfterUrl] = useState<string | null>(null);
  const afterInputRef = useRef<HTMLInputElement | null>(null);

  const loadVerifications = useCallback(async () => {
    setLoading(true);
    try {
      const items = await fetchGrievanceVerifications(grievance.numericId);
      setVerifications(items);
      if (items.length > 0) {
        setSelectedVerId((prev) =>
          prev && items.some((v) => v.verificationId === prev)
            ? prev
            : items[0].verificationId
        );
      } else {
        setSelectedVerId(null);
      }
      setErrorMsg("");
    } catch (cause) {
      setErrorMsg(
        extractApiError(cause, "Could not load repair verifications.")
      );
    } finally {
      setLoading(false);
    }
  }, [grievance.numericId]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) {
        void loadVerifications();
      }
    });
    return () => {
      active = false;
    };
  }, [loadVerifications]);

  const activeVerification =
    verifications.find((v) => v.verificationId === selectedVerId) ??
    verifications[0] ??
    null;

  useEffect(() => {
    let active = true;
    const createdUrls: string[] = [];

    const loadPhotos = async () => {
      const beforeUrlPath =
        activeVerification?.beforePhotoUrl || grievance.beforePhotoUrl || null;
      const afterUrlPath = activeVerification?.afterPhotoUrl || null;
      if (!beforeUrlPath && !afterUrlPath) {
        if (active) {
          setRemoteBeforeUrl(null);
          setRemoteAfterUrl(null);
        }
        return;
      }
      try {
        const [beforeObj, afterObj] = await Promise.all([
          beforeUrlPath
            ? fetchVerificationPhotoObjectUrl(beforeUrlPath)
            : Promise.resolve(null),
          afterUrlPath
            ? fetchVerificationPhotoObjectUrl(afterUrlPath)
            : Promise.resolve(null),
        ]);
        if (!active) {
          if (beforeObj) URL.revokeObjectURL(beforeObj);
          if (afterObj) URL.revokeObjectURL(afterObj);
          return;
        }
        if (beforeObj) createdUrls.push(beforeObj);
        if (afterObj) createdUrls.push(afterObj);
        setRemoteBeforeUrl(beforeObj);
        setRemoteAfterUrl(afterObj);
      } catch {
        if (active) {
          setRemoteBeforeUrl(null);
          setRemoteAfterUrl(null);
        }
      }
    };

    void loadPhotos();
    return () => {
      active = false;
      createdUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [activeVerification, grievance.beforePhotoUrl]);

  useEffect(() => {
    return () => {
      if (afterPreviewLocal) URL.revokeObjectURL(afterPreviewLocal);
    };
  }, [afterPreviewLocal]);

  const handleUploadAfterPhoto = async (file: File | null) => {
    if (!file || submitting) return;
    if (!file.type.startsWith("image/")) {
      setErrorMsg("Please upload a valid JPEG, PNG, or WEBP repair photo.");
      return;
    }

    setAfterPreviewLocal((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    setSubmitting(true);
    setErrorMsg("");
    setStatusMsg(
      "Running automatic SHA-256, perceptual hash, EXIF GPS/timestamp & Gemini 2.5 Flash Vision checks…"
    );

    try {
      const created = await verifyRepairProof({
        grievanceId: grievance.numericId,
        afterPhoto: file,
      });
      setVerifications((prev) => [created, ...prev]);
      setSelectedVerId(created.verificationId);
      setStatusMsg(
        `AI verification complete (${created.verificationId}: ${formatPlainVerdictLabel(created.verdict)}). Submitted to District Authority for final resolution & closure.`
      );
      if (created.verdict === "SUSPICIOUS_HOLD") {
        playAlert();
      }
      onVerificationChanged?.();
    } catch (cause) {
      setErrorMsg(
        extractApiError(cause, "Could not run automated repair verification.")
      );
      setStatusMsg("");
    } finally {
      setSubmitting(false);
      if (afterInputRef.current) {
        afterInputRef.current.value = "";
      }
    }
  };

  const handleHumanReview = async (
    decision: "APPROVED" | "REJECTED_REQUEST_REUPLOAD"
  ) => {
    if (!activeVerification || reviewing) return;
    setReviewing(true);
    setErrorMsg("");
    setStatusMsg("");
    try {
      const updated = await reviewRepairVerificationApi({
        verificationId: activeVerification.verificationId,
        humanDecision: decision,
        reviewerNote,
      });
      setVerifications((prev) =>
        prev.map((item) =>
          item.verificationId === updated.verificationId ? updated : item
        )
      );
      setStatusMsg(
        decision === "APPROVED"
          ? `Human reviewer approved ${updated.verificationId}. Case marked CLOSED.`
          : `Requested more evidence for ${updated.verificationId}. Case returned to In Progress.`
      );
      if (decision === "APPROVED") {
        playSuccess();
      }
      setReviewerNote("");
      onVerificationChanged?.();
    } catch (cause) {
      setErrorMsg(
        extractApiError(cause, "Could not save human reviewer decision.")
      );
    } finally {
      setReviewing(false);
    }
  };

  const displayedBefore = remoteBeforeUrl;
  const displayedAfter = remoteAfterUrl || afterPreviewLocal;

  const verdictStyle =
    activeVerification?.verdict === "PLAUSIBLE_FOR_REVIEW"
      ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]"
      : activeVerification?.verdict === "SUSPICIOUS_HOLD"
      ? "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
      : "bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]";

  return (
    <section
      id="repair-verification"
      className="rounded-lg border border-[#E2DED5] bg-white p-5 space-y-4 scroll-mt-24"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2DED5] pb-3">
        <div>
          <span className="inline-flex items-center gap-1.5 text-sm font-extrabold text-[#0B2545]">
            <Camera size={16} className="text-[#1D4ED8]" />
            AI-Automated Field Verification &amp; Anti-Spoofing
          </span>
          <p className="text-xs text-[#4B5563] mt-0.5">
            Upload only the after-repair proof photo. Citizen before-photo, coordinates, EXIF, SHA-256/pHash reuse, and Gemini 2.5 Flash Vision run automatically.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#FFFBEB] border border-[#FDE68A] font-mono text-[11px] font-bold text-[#B45309]">
            {ADVISORY_BANNER_TEXT}
          </span>
          <button
            type="button"
            onClick={() => void loadVerifications()}
            disabled={loading}
            aria-label="Refresh field verifications"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#D1CCC0] bg-white text-[#4B5563] hover:text-[#0B2545] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {/* Automatic Officer After-Photo Upload Dropzone (No manual before-upload!) */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          const dropped = e.dataTransfer.files?.[0] ?? null;
          void handleUploadAfterPhoto(dropped);
        }}
        className={`rounded-md border-2 border-dashed p-4 transition-colors space-y-3 ${
          dragActive
            ? "border-[#1D4ED8] bg-[#EFF6FF]"
            : "border-[#D1CCC0] bg-[#F7F5F0]"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#0B2545] block">
              Upload Repair Proof (After Photo Only · {grievance.id})
            </span>
            <p className="text-xs text-[#4B5563] mt-0.5">
              {grievance.beforePhotoUrl
                ? "Citizen's before-photo and complaint GPS are pulled automatically from PostgreSQL — verification runs the moment you select an after photo."
                : "Original complaint coordinates & text are pulled automatically from PostgreSQL — verification runs the moment you select an after photo."}
            </p>
          </div>
          <span className="font-mono text-[11px] font-semibold text-[#1D4ED8] bg-white border border-[#BFDBFE] px-2.5 py-1 rounded">
            Origin: {grievance.latitude.toFixed(4)}°N,{" "}
            {grievance.longitude.toFixed(4)}°E
          </span>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <input
            ref={afterInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={submitting}
            aria-label="Upload officer after repair photo"
            onChange={(e) =>
              void handleUploadAfterPhoto(e.target.files?.[0] ?? null)
            }
            className="block w-full text-xs text-[#4B5563] file:mr-3 file:py-2 file:px-3.5 file:rounded-md file:border file:border-[#0B2545] file:bg-[#0B2545] file:text-xs file:font-bold file:text-white hover:file:bg-[#133B6B] file:cursor-pointer disabled:opacity-60"
          />

          <button
            type="button"
            disabled={submitting}
            onClick={() => afterInputRef.current?.click()}
            className="shrink-0 inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-xs font-bold text-[#0B2545] cursor-pointer disabled:opacity-60"
          >
            <Upload size={13} />
            <span>
              {submitting ? "Running AI Checks…" : "Select After Photo"}
            </span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B91C1C]"
        >
          {errorMsg}
        </div>
      )}

      {statusMsg && (
        <div className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 text-xs font-semibold text-[#1D4ED8]">
          {statusMsg}
        </div>
      )}

      {/* Side-by-Side Photo Viewer (Citizen Before auto-loaded from PostgreSQL vs Officer After) */}
      {(displayedBefore || displayedAfter || grievance.beforePhotoUrl) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="font-mono text-[11px] font-bold uppercase text-[#0B2545]">
                Before (Citizen Intake · Auto-Pulled)
              </span>
              {grievance.beforePhotoSha256 && (
                <span className="font-mono text-[10px] text-[#4B5563]">
                  SHA-256: {grievance.beforePhotoSha256.slice(0, 10)}…
                </span>
              )}
            </div>
            {displayedBefore ? (
              <div className="relative h-44 w-full overflow-hidden rounded border border-[#E2DED5] bg-white">
                <Image
                  src={displayedBefore}
                  alt="Citizen before complaint condition"
                  fill
                  loading="lazy"
                  sizes="(max-width: 640px) 100vw, 50vw"
                  unoptimized
                  className="object-contain"
                />
              </div>
            ) : (
              <div className="h-44 flex items-center justify-center rounded border border-dashed border-[#D1CCC0] text-xs text-[#71717A] text-center px-3">
                No before photo was attached during citizen submission
              </div>
            )}
          </div>

          <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-2.5 space-y-2">
            <span className="font-mono text-[11px] font-bold uppercase text-[#0B2545] block">
              After (Officer Repair Proof)
            </span>
            {displayedAfter ? (
              <div className="relative h-44 w-full overflow-hidden rounded border border-[#E2DED5] bg-white">
                <Image
                  src={displayedAfter}
                  alt="After repair officer proof"
                  fill
                  loading="lazy"
                  sizes="(max-width: 640px) 100vw, 50vw"
                  unoptimized
                  className="object-contain"
                />
              </div>
            ) : (
              <div className="h-44 flex items-center justify-center rounded border border-dashed border-[#D1CCC0] text-xs text-[#71717A] text-center px-3">
                Upload the after-repair photo above to trigger automated verification
              </div>
            )}
          </div>
        </div>
      )}

      {/* Active Verification Report & 3-Card Signals */}
      {activeVerification && (
        <div className="space-y-4 pt-1">
          {verifications.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[11px] text-[#4B5563] mr-1">
                History:
              </span>
              {verifications.map((item) => (
                <button
                  key={item.verificationId}
                  type="button"
                  onClick={() => setSelectedVerId(item.verificationId)}
                  className={`px-2 py-1 rounded border font-mono text-[11px] font-semibold cursor-pointer ${
                    item.verificationId === activeVerification.verificationId
                      ? "bg-[#0B2545] border-[#0B2545] text-white"
                      : "bg-[#F7F5F0] border-[#E2DED5] text-[#0B2545] hover:bg-[#EFECE6]"
                  }`}
                >
                  {item.verificationId} ({item.humanDecision})
                </button>
              ))}
            </div>
          )}

          {/* AI Visual Change Summary & Telemetry Strip */}
          <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-extrabold text-[#0B2545]">
                  {activeVerification.verificationId}
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded border font-mono text-[11px] font-bold ${verdictStyle}`}
                >
                  {formatPlainVerdictLabel(activeVerification.verdict)}
                </span>
                <span className="px-2 py-0.5 rounded border border-[#E2DED5] bg-white font-mono text-[11px] font-semibold text-[#4B5563]">
                  Status: {formatPlainStatusLabel(activeVerification.grievanceStatus)}
                </span>
                <span className="px-2 py-0.5 rounded border border-[#E2DED5] bg-white font-mono text-[11px] font-semibold text-[#4B5563]">
                  Review: {formatPlainHumanDecision(activeVerification.humanDecision)}
                </span>
              </div>

              {isSafeExternalUrl(activeVerification.langfuseTraceUrl) && (
                <a
                  href={activeVerification.langfuseTraceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-xs font-bold text-[#1D4ED8] hover:underline"
                >
                  Langfuse Trace <ExternalLink size={12} />
                </a>
              )}
            </div>

            <div className="rounded-md border border-[#BFDBFE] bg-white p-3 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-mono text-[11px] font-bold uppercase text-[#1D4ED8]">
                  Gemini 2.5 Flash Vision Comparison
                </span>
                <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-[#FFFBEB] border border-[#FDE68A] text-[#B45309]">
                  {ADVISORY_BANNER_TEXT}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-[#0B2545] leading-relaxed">
                {activeVerification.visualChangeSummary}
              </p>
            </div>

            <div className="flex flex-wrap gap-3 font-mono text-[11px] text-[#4B5563]">
              <span>
                After SHA-256: {activeVerification.afterSha256.slice(0, 12)}…
              </span>
              <span>
                After pHash: {activeVerification.afterPhash.slice(0, 16)}
              </span>
              {activeVerification.distanceFromComplaintMeters !== null &&
                activeVerification.distanceFromComplaintMeters !== undefined && (
                  <span className="inline-flex items-center gap-1 text-[#1D4ED8] font-semibold">
                    <MapPin size={11} />
                    {activeVerification.distanceFromComplaintMeters.toFixed(0)}m
                    from complaint
                  </span>
                )}
              <span>
                Logged: {formatCivicDate(activeVerification.createdAt)}
              </span>
            </div>
          </div>

          {/* 3 Clear Forensic Signal Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* What Matched (Green) */}
            <div className="rounded-md border border-[#A7F3D0] bg-[#ECFDF5] p-3.5 space-y-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase text-[#047857]">
                <ShieldCheck size={14} />
                What Matched ({activeVerification.matchedSignals.length})
              </span>
              {activeVerification.matchedSignals.length === 0 ? (
                <p className="text-xs text-[#047857]/80">
                  No verified signals recorded.
                </p>
              ) : (
                <ul className="space-y-1.5 text-xs text-[#065F46]">
                  {activeVerification.matchedSignals.map((sig, i) => (
                    <li key={i} className="leading-snug">
                      • {sig}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* What Looks Suspicious (Red / Amber) */}
            <div className="rounded-md border border-[#FECACA] bg-[#FEF2F2] p-3.5 space-y-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase text-[#B91C1C]">
                <ShieldAlert size={14} />
                What Looks Suspicious (
                {activeVerification.suspiciousSignals.length})
              </span>
              {activeVerification.suspiciousSignals.length === 0 ? (
                <p className="text-xs text-[#B91C1C]/80">
                  No spoofing anomalies flagged.
                </p>
              ) : (
                <ul className="space-y-1.5 text-xs text-[#991B1B]">
                  {activeVerification.suspiciousSignals.map((sig, i) => (
                    <li key={i} className="leading-snug">
                      • {sig}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* What Remains Uncertain (Slate / Blue) */}
            <div className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF] p-3.5 space-y-2 flex flex-col justify-between">
              <div className="space-y-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase text-[#1D4ED8]">
                  <HelpCircle size={14} />
                  What Remains Uncertain (
                  {activeVerification.uncertainSignals.length})
                </span>
                {activeVerification.uncertainSignals.length === 0 ? (
                  <p className="text-xs text-[#1E40AF]/80">
                    No missing-metadata warnings.
                  </p>
                ) : (
                  <ul className="space-y-1.5 text-xs text-[#1E3A8A]">
                    {activeVerification.uncertainSignals.map((sig, i) => (
                      <li key={i} className="leading-snug">
                        • {sig}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <p className="pt-2 border-t border-[#BFDBFE] text-[11px] font-medium text-[#1E40AF]">
                Request more evidence — missing metadata or unclear photos never prove cheating.
              </p>
            </div>
          </div>

          {/* Human Reviewer Gate */}
          <div className="rounded-md border border-[#E2DED5] bg-white p-4 space-y-3">
            <div className="rounded border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs font-bold text-[#B45309]">
              {ADVISORY_BANNER_TEXT}
            </div>

            {activeVerification.humanDecision === "PENDING" ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#0B2545]">
                    Human Reviewer Decision Gate (Sole Authority to Close Case)
                  </span>
                  <span className="font-mono text-[11px] text-[#B45309] font-semibold">
                    Needs Human Verification
                  </span>
                </div>
                <input
                  type="text"
                  aria-label="Human reviewer verification note"
                  value={reviewerNote}
                  onChange={(e) => setReviewerNote(e.target.value)}
                  placeholder="Optional reviewer note (recorded in audit ledger)…"
                  className="h-9 w-full rounded-md border border-[#D1CCC0] bg-[#F7F5F0] px-3 text-xs text-[#0B2545] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                />
                <div className="flex flex-wrap items-center gap-2">
                  {canApprove ? (
                    <>
                      <button
                        type="button"
                        disabled={reviewing}
                        onClick={() => void handleHumanReview("APPROVED")}
                        className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-[#047857] hover:bg-[#065F46] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                      >
                        <CheckCircle2 size={14} />
                        <span>Approve &amp; Resolve Case</span>
                      </button>
                      <button
                        type="button"
                        disabled={reviewing}
                        onClick={() =>
                          void handleHumanReview("REJECTED_REQUEST_REUPLOAD")
                        }
                        className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md border border-[#FDE68A] bg-[#FFFBEB] hover:bg-[#FEF3C7] text-[#B45309] text-xs font-bold cursor-pointer disabled:opacity-60"
                      >
                        <AlertTriangle size={14} />
                        <span>Request More Evidence</span>
                      </button>
                    </>
                  ) : (
                    <span
                      title="Only the District Authority (Rank #1) can approve repair verification and close a case."
                      className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-[#E2DED5] bg-[#F7F5F0] text-[#4B5563] text-xs font-semibold cursor-not-allowed"
                    >
                      <ShieldAlert size={14} className="text-[#B45309]" />
                      <span>
                        AI Check Complete — Awaiting District Authority Approval to Resolve
                      </span>
                    </span>
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#0B2545]">
                  Decision:{" "}
                  <strong
                    className={
                      activeVerification.humanDecision === "APPROVED"
                        ? "text-[#047857]"
                        : "text-[#B45309]"
                    }
                  >
                    {activeVerification.humanDecision}
                  </strong>
                  {activeVerification.reviewedBy
                    ? ` by ${activeVerification.reviewedBy}`
                    : ""}
                </span>
                {activeVerification.reviewerNote && (
                  <span className="text-[#4B5563]">
                    Note: {activeVerification.reviewerNote}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
