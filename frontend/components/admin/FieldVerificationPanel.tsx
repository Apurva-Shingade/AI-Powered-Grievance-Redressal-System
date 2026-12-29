"use client";

import { useCallback, useEffect, useState } from "react";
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
import {
  fetchGrievanceVerifications,
  fetchVerificationPhotoObjectUrl,
  reviewRepairVerificationApi,
  verifyRepairProof,
} from "@/lib/grievance-api";
import {
  formatCivicDate,
  type RepairVerificationItem,
  type SimulatedGrievance,
} from "@/lib/grievance-store";

interface FieldVerificationPanelProps {
  grievance: SimulatedGrievance;
  onVerificationChanged?: () => void;
}

function isSafeExternalUrl(url?: string): url is string {
  if (!url) return false;
  return (
    url.startsWith("https://") ||
    url.startsWith("http://localhost") ||
    url.startsWith("http://127.0.0.1")
  );
}

async function createSamplePhotoFile(kind: "clean-before" | "clean-after" | "dark-blur"): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = 480;
  canvas.height = 320;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    if (kind === "clean-before") {
      ctx.fillStyle = "#4B5563";
      ctx.fillRect(0, 0, 480, 320);
      ctx.fillStyle = "#78350F";
      ctx.beginPath();
      ctx.ellipse(240, 185, 110, 56, 0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#F59E0B";
      ctx.lineWidth = 4;
      ctx.strokeRect(24, 24, 432, 272);
      ctx.fillStyle = "#F9FAFB";
      ctx.font = "bold 20px sans-serif";
      ctx.fillText("BEFORE: Damaged Road Surface", 36, 62);
    } else if (kind === "clean-after") {
      ctx.fillStyle = "#1E293B";
      ctx.fillRect(0, 0, 480, 320);
      ctx.fillStyle = "#F8FAFC";
      for (let x = 28; x < 440; x += 68) {
        ctx.fillRect(x, 152, 42, 12);
      }
      ctx.fillStyle = "#10B981";
      ctx.fillRect(34, 260, 190, 28);
      ctx.fillStyle = "#FFFFFF";
      ctx.font = "bold 18px sans-serif";
      ctx.fillText("AFTER: Asphalt Repaved", 36, 60);
    } else {
      ctx.fillStyle = "#09090B";
      ctx.fillRect(0, 0, 480, 320);
      ctx.fillStyle = "#141418";
      ctx.fillRect(90, 80, 300, 160);
    }
  }
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Could not build sample image."))),
      "image/jpeg",
      0.9
    );
  });
  return new File([blob], `${kind}.jpg`, { type: "image/jpeg" });
}

export default function FieldVerificationPanel({
  grievance,
  onVerificationChanged,
}: FieldVerificationPanelProps) {
  const [verifications, setVerifications] = useState<RepairVerificationItem[]>([]);
  const [selectedVerId, setSelectedVerId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [statusMsg, setStatusMsg] = useState("");

  const [beforeFile, setBeforeFile] = useState<File | null>(null);
  const [afterFile, setAfterFile] = useState<File | null>(null);
  const [beforePreviewLocal, setBeforePreviewLocal] = useState<string | null>(null);
  const [afterPreviewLocal, setAfterPreviewLocal] = useState<string | null>(null);

  const [fallbackLat, setFallbackLat] = useState("");
  const [fallbackLng, setFallbackLng] = useState("");
  const [fallbackCapturedAt, setFallbackCapturedAt] = useState("");
  const [reviewerNote, setReviewerNote] = useState("");

  const [remoteBeforeUrl, setRemoteBeforeUrl] = useState<string | null>(null);
  const [remoteAfterUrl, setRemoteAfterUrl] = useState<string | null>(null);

  const loadVerifications = useCallback(async () => {
    setLoading(true);
    try {
      const items = await fetchGrievanceVerifications(grievance.numericId);
      setVerifications(items);
      if (items.length > 0) {
        setSelectedVerId((prev) =>
          prev && items.some((v) => v.verificationId === prev) ? prev : items[0].verificationId
        );
      } else {
        setSelectedVerId(null);
      }
      setErrorMsg("");
    } catch (cause) {
      setErrorMsg(extractApiError(cause, "Could not load repair verifications."));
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
    verifications.find((v) => v.verificationId === selectedVerId) ?? verifications[0] ?? null;

  useEffect(() => {
    let active = true;
    const createdUrls: string[] = [];

    const loadPhotos = async () => {
      if (!activeVerification) {
        if (active) {
          setRemoteBeforeUrl(null);
          setRemoteAfterUrl(null);
        }
        return;
      }
      try {
        const [beforeObj, afterObj] = await Promise.all([
          activeVerification.beforePhotoUrl
            ? fetchVerificationPhotoObjectUrl(activeVerification.beforePhotoUrl)
            : Promise.resolve(null),
          activeVerification.afterPhotoUrl
            ? fetchVerificationPhotoObjectUrl(activeVerification.afterPhotoUrl)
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
  }, [activeVerification]);

  useEffect(() => {
    return () => {
      if (beforePreviewLocal) URL.revokeObjectURL(beforePreviewLocal);
    };
  }, [beforePreviewLocal]);

  useEffect(() => {
    return () => {
      if (afterPreviewLocal) URL.revokeObjectURL(afterPreviewLocal);
    };
  }, [afterPreviewLocal]);

  const handleSelectBeforeFile = (file: File | null) => {
    setBeforeFile(file);
    setBeforePreviewLocal((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return file ? URL.createObjectURL(file) : null;
    });
  };

  const handleSelectAfterFile = (file: File | null) => {
    setAfterFile(file);
    setAfterPreviewLocal((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return file ? URL.createObjectURL(file) : null;
    });
  };

  const handleLoadDemoSample = async (mode: "clean" | "duplicate" | "dark") => {
    setErrorMsg("");
    setStatusMsg("");
    const beforeSample = await createSamplePhotoFile("clean-before");
    handleSelectBeforeFile(beforeSample);

    if (mode === "clean") {
      const afterSample = await createSamplePhotoFile("clean-after");
      handleSelectAfterFile(afterSample);
      setFallbackLat(grievance.latitude.toFixed(6));
      setFallbackLng(grievance.longitude.toFixed(6));
      setFallbackCapturedAt(new Date(Date.now() + 60_000).toISOString());
      setStatusMsg("Loaded clean Before/After sample photos with matching site coordinates.");
    } else if (mode === "duplicate") {
      const reused = new File([beforeSample], "reused_before_copy.jpg", { type: "image/jpeg" });
      handleSelectAfterFile(reused);
      setFallbackLat(grievance.latitude.toFixed(6));
      setFallbackLng(grievance.longitude.toFixed(6));
      setFallbackCapturedAt(new Date(Date.now() + 60_000).toISOString());
      setStatusMsg("Loaded spoof test: After photo reuses the exact Before photo.");
    } else {
      const darkSample = await createSamplePhotoFile("dark-blur");
      handleSelectAfterFile(darkSample);
      setFallbackLat("");
      setFallbackLng("");
      setFallbackCapturedAt("");
      setStatusMsg("Loaded low-clarity sample with missing metadata (triggers Needs More Evidence, not blame).");
    }
  };

  const handleRunVerification = async () => {
    if (!afterFile || submitting) return;
    setSubmitting(true);
    setErrorMsg("");
    setStatusMsg("");
    try {
      const latNum = fallbackLat.trim() ? Number(fallbackLat) : null;
      const lngNum = fallbackLng.trim() ? Number(fallbackLng) : null;
      const created = await verifyRepairProof({
        grievanceId: grievance.numericId,
        afterPhoto: afterFile,
        beforePhoto: beforeFile,
        lat: latNum !== null && Number.isFinite(latNum) ? latNum : null,
        lng: lngNum !== null && Number.isFinite(lngNum) ? lngNum : null,
        capturedAt: fallbackCapturedAt.trim() || null,
      });
      setVerifications((prev) => [created, ...prev]);
      setSelectedVerId(created.verificationId);
      setStatusMsg(
        `Verification ${created.verificationId} completed (${created.verdict}). Ticket held in HUMAN_VERIFICATION_REQUIRED.`
      );
      onVerificationChanged?.();
    } catch (cause) {
      setErrorMsg(extractApiError(cause, "Could not run field verification."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleHumanReview = async (decision: "APPROVED" | "REJECTED_REQUEST_REUPLOAD") => {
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
        prev.map((item) => (item.verificationId === updated.verificationId ? updated : item))
      );
      setStatusMsg(
        decision === "APPROVED"
          ? `Human reviewer approved ${updated.verificationId}. Case marked CLOSED.`
          : `Requested clearer evidence for ${updated.verificationId}. Case returned to In Progress.`
      );
      setReviewerNote("");
      onVerificationChanged?.();
    } catch (cause) {
      setErrorMsg(extractApiError(cause, "Could not save human reviewer decision."));
    } finally {
      setReviewing(false);
    }
  };

  const displayedBefore = beforePreviewLocal || remoteBeforeUrl;
  const displayedAfter = afterPreviewLocal || remoteAfterUrl;

  const verdictStyle =
    activeVerification?.verdict === "PLAUSIBLE_FOR_REVIEW"
      ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]"
      : activeVerification?.verdict === "SUSPICIOUS_HOLD"
      ? "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
      : "bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]";

  return (
    <section className="rounded-lg border border-[#E2DED5] bg-white p-5 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2DED5] pb-3">
        <div>
          <span className="inline-flex items-center gap-1.5 text-sm font-extrabold text-[#0B2545]">
            <Camera size={16} className="text-[#1D4ED8]" />
            Field Verification &amp; Anti-Spoofing
          </span>
          <p className="text-xs text-[#4B5563] mt-0.5">
            EXIF, SHA-256 &amp; perceptual hash reuse detection paired with advisory Gemini Vision comparison.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#EFF6FF] border border-[#BFDBFE] font-mono text-[11px] font-bold text-[#1D4ED8]">
            Advisory Only — Human Review Required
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

      {/* Upload & Demo Sample Form */}
      <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#0B2545]">
            Submit Repair Proof for {grievance.id}
          </span>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => void handleLoadDemoSample("clean")}
              className="px-2 py-1 rounded border border-[#A7F3D0] bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[#047857] font-mono text-[10px] font-semibold cursor-pointer"
            >
              Sample: Clean Repair
            </button>
            <button
              type="button"
              onClick={() => void handleLoadDemoSample("duplicate")}
              className="px-2 py-1 rounded border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] font-mono text-[10px] font-semibold cursor-pointer"
            >
              Sample: Reuse Spoof
            </button>
            <button
              type="button"
              onClick={() => void handleLoadDemoSample("dark")}
              className="px-2 py-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] font-mono text-[10px] font-semibold cursor-pointer"
            >
              Sample: Blurry / Missing EXIF
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block space-y-1 cursor-pointer">
            <span className="block text-xs font-semibold text-[#0B2545]">
              Before (Citizen Complaint · Optional)
            </span>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => handleSelectBeforeFile(e.target.files?.[0] ?? null)}
              className="block w-full text-xs text-[#4B5563] file:mr-2 file:py-1.5 file:px-2.5 file:rounded file:border file:border-[#D1CCC0] file:bg-white file:text-xs file:font-semibold file:text-[#0B2545] hover:file:bg-[#EFECE6]"
            />
          </label>
          <label className="block space-y-1 cursor-pointer">
            <span className="block text-xs font-semibold text-[#0B2545]">
              After (Officer Repair Proof · Required)
            </span>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => handleSelectAfterFile(e.target.files?.[0] ?? null)}
              className="block w-full text-xs text-[#4B5563] file:mr-2 file:py-1.5 file:px-2.5 file:rounded file:border file:border-[#D1CCC0] file:bg-white file:text-xs file:font-semibold file:text-[#0B2545] hover:file:bg-[#EFECE6]"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <input
            type="text"
            aria-label="Optional fallback latitude"
            value={fallbackLat}
            onChange={(e) => setFallbackLat(e.target.value)}
            placeholder={`Fallback Lat (${grievance.latitude.toFixed(4)})`}
            className="h-9 rounded-md border border-[#D1CCC0] bg-white px-2.5 font-mono text-xs text-[#0B2545]"
          />
          <input
            type="text"
            aria-label="Optional fallback longitude"
            value={fallbackLng}
            onChange={(e) => setFallbackLng(e.target.value)}
            placeholder={`Fallback Lng (${grievance.longitude.toFixed(4)})`}
            className="h-9 rounded-md border border-[#D1CCC0] bg-white px-2.5 font-mono text-xs text-[#0B2545]"
          />
          <input
            type="text"
            aria-label="Optional fallback capture ISO timestamp"
            value={fallbackCapturedAt}
            onChange={(e) => setFallbackCapturedAt(e.target.value)}
            placeholder="Captured ISO time (optional)"
            className="h-9 rounded-md border border-[#D1CCC0] bg-white px-2.5 font-mono text-xs text-[#0B2545]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="font-mono text-[11px] text-[#4B5563]">
            Complaint origin: {grievance.latitude.toFixed(4)}°N, {grievance.longitude.toFixed(4)}°E
          </span>
          <button
            type="button"
            disabled={!afterFile || submitting}
            onClick={() => void handleRunVerification()}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            <Upload size={13} />
            <span>{submitting ? "Verifying Proof..." : "Run Anti-Spoofing Verification"}</span>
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

      {/* Side-by-Side Photo Viewer */}
      {(displayedBefore || displayedAfter) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-2.5 space-y-2">
            <span className="font-mono text-[11px] font-bold uppercase text-[#4B5563] block">
              Before (Citizen Complaint)
            </span>
            {displayedBefore ? (
              <div className="relative h-44 w-full overflow-hidden rounded border border-[#E2DED5] bg-white">
                <Image
                  src={displayedBefore}
                  alt="Before complaint condition"
                  fill
                  unoptimized
                  className="object-contain"
                />
              </div>
            ) : (
              <div className="h-44 flex items-center justify-center rounded border border-dashed border-[#D1CCC0] text-xs text-[#71717A]">
                No before photo attached
              </div>
            )}
          </div>

          <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-2.5 space-y-2">
            <span className="font-mono text-[11px] font-bold uppercase text-[#4B5563] block">
              After (Officer Proof)
            </span>
            {displayedAfter ? (
              <div className="relative h-44 w-full overflow-hidden rounded border border-[#E2DED5] bg-white">
                <Image
                  src={displayedAfter}
                  alt="After repair officer proof"
                  fill
                  unoptimized
                  className="object-contain"
                />
              </div>
            ) : (
              <div className="h-44 flex items-center justify-center rounded border border-dashed border-[#D1CCC0] text-xs text-[#71717A]">
                Upload or select an after photo
              </div>
            )}
          </div>
        </div>
      )}

      {/* Active Verification Report & Signals */}
      {activeVerification && (
        <div className="space-y-4 pt-1">
          {verifications.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[11px] text-[#4B5563] mr-1">History:</span>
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
                <span className={`px-2.5 py-0.5 rounded border font-mono text-[11px] font-bold ${verdictStyle}`}>
                  {activeVerification.verdict}
                </span>
                <span className="px-2 py-0.5 rounded border border-[#E2DED5] bg-white font-mono text-[11px] font-semibold text-[#4B5563]">
                  Human: {activeVerification.humanDecision}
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

            <div className="rounded-md border border-[#BFDBFE] bg-white p-3 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-mono text-[11px] font-bold uppercase text-[#1D4ED8]">
                  AI Visual Change Summary
                </span>
                <span className="font-mono text-[10px] font-bold text-[#B45309]">
                  Advisory Only — Human Review Required
                </span>
              </div>
              <p className="text-xs sm:text-sm text-[#0B2545] leading-relaxed">
                {activeVerification.visualChangeSummary}
              </p>
            </div>

            <div className="flex flex-wrap gap-3 font-mono text-[11px] text-[#4B5563]">
              <span>SHA-256: {activeVerification.afterSha256.slice(0, 12)}…</span>
              <span>pHash: {activeVerification.afterPhash.slice(0, 16)}</span>
              {activeVerification.distanceFromComplaintMeters !== null &&
                activeVerification.distanceFromComplaintMeters !== undefined && (
                  <span className="inline-flex items-center gap-1 text-[#1D4ED8] font-semibold">
                    <MapPin size={11} />
                    {activeVerification.distanceFromComplaintMeters.toFixed(0)}m from complaint
                  </span>
                )}
              <span>Logged: {formatCivicDate(activeVerification.createdAt)}</span>
            </div>
          </div>

          {/* 3-Column Signal Breakdown */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* Matched Signals (Green) */}
            <div className="rounded-md border border-[#A7F3D0] bg-[#ECFDF5] p-3.5 space-y-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase text-[#047857]">
                <ShieldCheck size={14} />
                Matched ({activeVerification.matchedSignals.length})
              </span>
              {activeVerification.matchedSignals.length === 0 ? (
                <p className="text-xs text-[#047857]/80">No verified signals recorded.</p>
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

            {/* Suspicious Signals (Red) */}
            <div className="rounded-md border border-[#FECACA] bg-[#FEF2F2] p-3.5 space-y-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase text-[#B91C1C]">
                <ShieldAlert size={14} />
                Suspicious ({activeVerification.suspiciousSignals.length})
              </span>
              {activeVerification.suspiciousSignals.length === 0 ? (
                <p className="text-xs text-[#B91C1C]/80">No spoofing anomalies flagged.</p>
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

            {/* Uncertain Signals (Slate/Blue) */}
            <div className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF] p-3.5 space-y-2 flex flex-col justify-between">
              <div className="space-y-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase text-[#1D4ED8]">
                  <HelpCircle size={14} />
                  Uncertain ({activeVerification.uncertainSignals.length})
                </span>
                {activeVerification.uncertainSignals.length === 0 ? (
                  <p className="text-xs text-[#1E40AF]/80">No missing-metadata warnings.</p>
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
                Does not prove cheating — request more evidence.
              </p>
            </div>
          </div>

          {/* Human Reviewer Gate */}
          <div className="rounded-md border border-[#E2DED5] bg-white p-4 space-y-3">
            {activeVerification.humanDecision === "PENDING" ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#0B2545]">
                    Human Reviewer Gate (Sole Authority to Close Case)
                  </span>
                  <span className="font-mono text-[11px] text-[#B45309] font-semibold">
                    Awaiting Decision
                  </span>
                </div>
                <input
                  type="text"
                  aria-label="Human reviewer verification note"
                  value={reviewerNote}
                  onChange={(e) => setReviewerNote(e.target.value)}
                  placeholder="Optional reviewer note (recorded in audit ledger)..."
                  className="h-9 w-full rounded-md border border-[#D1CCC0] bg-[#F7F5F0] px-3 text-xs text-[#0B2545] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={reviewing}
                    onClick={() => void handleHumanReview("APPROVED")}
                    className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-[#047857] hover:bg-[#065F46] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                  >
                    <CheckCircle2 size={14} />
                    <span>Approve Repair (Mark CLOSED)</span>
                  </button>
                  <button
                    type="button"
                    disabled={reviewing}
                    onClick={() => void handleHumanReview("REJECTED_REQUEST_REUPLOAD")}
                    className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md border border-[#FDE68A] bg-[#FFFBEB] hover:bg-[#FEF3C7] text-[#B45309] text-xs font-bold cursor-pointer disabled:opacity-60"
                  >
                    <AlertTriangle size={14} />
                    <span>Request Clearer Evidence</span>
                  </button>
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
                  {activeVerification.reviewedBy ? ` by ${activeVerification.reviewedBy}` : ""}
                </span>
                {activeVerification.reviewerNote && (
                  <span className="text-[#4B5563]">Note: {activeVerification.reviewerNote}</span>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
