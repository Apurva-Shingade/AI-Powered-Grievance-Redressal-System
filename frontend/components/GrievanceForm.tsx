"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bot,
  Camera,
  CheckCircle2,
  Clock,
  ImagePlus,
  MapPin,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  Trash2,
  Upload,
  Volume2,
  WifiOff,
  X,
} from "lucide-react";

import Stepper, { Step } from "@/components/Stepper";
import SpotlightCard from "@/components/SpotlightCard";
import StarBorder from "@/components/StarBorder";
import DecryptedText from "@/components/DecryptedText";
import ClickSpark from "@/components/ClickSpark";
import TurnstileWidget, { isTurnstileEnabledClient } from "@/components/TurnstileWidget";
import VoiceOrbAssistant from "@/components/VoiceOrbAssistant";
import { useLanguage, type Locale } from "@/components/LanguageContext";
import api, { extractApiError } from "@/lib/api";
import { playAlert, playClick, playSnap, playSuccess } from "@/lib/sound";
import {
  createIntakeDraftApi,
  mapEvaluationFromApi,
  submitGrievance,
  type IntakeDraftApiResult,
} from "@/lib/grievance-api";
import {
  detectLanguageFromText,
  LOCALE_META,
  pickSpeechVoice,
  toBcp47Locale,
} from "@/lib/language-detect";
import {
  getPolicyVersionBadgeClass,
  type SimulatedGrievance,
  type TriageEvaluationResult,
} from "@/lib/grievance-store";
import {
  clearComplaintDraft,
  dataUrlToFile,
  deleteDraftPhotoBlob,
  generateClientRequestId,
  isRetryableNetworkFailure,
  loadComplaintDraft,
  loadDraftPhotoBlob,
  loadPendingQueue,
  removePendingQueueItem,
  saveComplaintDraft,
  saveDraftPhotoBlob,
  upsertPendingQueueItem,
  type ComplaintDraftV1,
  type PendingComplaintItem,
} from "@/lib/offline-queue";

interface GrievanceFormProps {
  onSubmitted?: (grievance: SimulatedGrievance) => void;
  defaultDescription?: string;
  defaultSource?: "Web Portal" | "Voice Dictation";
}

const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_IMAGE_MIME = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

const TALUKA_OPTIONS = [
  "Nanded",
  "Ardhapur",
  "Mudkhed",
  "Bhokar",
  "Biloli",
  "Degloor",
  "Kandhar",
  "Loha",
  "Naigaon",
  "Hadgaon",
  "Kinwat",
  "Mahur",
  "Dharmabad",
  "Umri",
  "Himayatnagar",
  "Mukhed",
];

function formatTimeHHMM(isoOrDate: string | Date): string {
  const date = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(date.getTime())) return "--:--";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function compressPreviewDataUrl(file: File): Promise<string> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => {
      try {
        const maxSide = 800;
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          const scale = maxSide / Math.max(width, height);
          width = Math.max(1, Math.round(width * scale));
          height = Math.max(1, Math.round(height * scale));
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL("image/jpeg", 0.74));
        } else {
          resolve("");
        }
      } catch {
        resolve("");
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve("");
    };
    img.src = objectUrl;
  });
}

export default function GrievanceForm({
  onSubmitted,
  defaultDescription = "",
  defaultSource = "Web Portal",
}: GrievanceFormProps) {
  const { locale, setLocale } = useLanguage();
  const [step, setStep] = useState<number>(1);
  const [description, setDescription] = useState(defaultDescription);
  const [deviceCoordinates, setDeviceCoordinates] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [locationError, setLocationError] = useState("");
  const [locating, setLocating] = useState(false);
  const [sourceMode, setSourceMode] = useState<"Web Portal" | "Voice Dictation">(defaultSource);
  const [selectedTaluka, setSelectedTaluka] = useState<string>("Nanded");
  const [landmarkInput, setLandmarkInput] = useState<string>("");
  const [referenceIdInput, setReferenceIdInput] = useState<string>("");
  const [customFields, setCustomFields] = useState<Record<string, string>>({});

  // Photo evidence upload & camera capture state
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string>("");
  const [photoDataUrl, setPhotoDataUrl] = useState<string>("");
  const [photoMeta, setPhotoMeta] = useState<{ name: string; type: string; size: number } | null>(
    null
  );
  const [photoError, setPhotoError] = useState<string>("");
  const [dragActive, setDragActive] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);

  // Triage & Submission state
  const [evaluation, setEvaluation] = useState<TriageEvaluationResult | null>(null);
  const [structuredDraft, setStructuredDraft] = useState<IntakeDraftApiResult | null>(null);
  const [draftConfirmed, setDraftConfirmed] = useState(false);
  const [submittedGrievance, setSubmittedGrievance] = useState<SimulatedGrievance | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [evaluating, setEvaluating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = useState(0);

  // Draft auto-save & offline queue state
  const [draftHydrated, setDraftHydrated] = useState(false);
  const [pendingDraftPrompt, setPendingDraftPrompt] = useState<ComplaintDraftV1 | null>(null);
  const [draftResumedNotice, setDraftResumedNotice] = useState(false);
  const [manualDraftNotice, setManualDraftNotice] = useState(false);
  const [draftSavedTime, setDraftSavedTime] = useState<string>("");
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [pendingQueue, setPendingQueue] = useState<PendingComplaintItem[]>([]);
  const [retryingQueue, setRetryingQueue] = useState(false);
  const [queueStatusNote, setQueueStatusNote] = useState<string>("");

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mobileCameraInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const activeClientRequestIdRef = useRef<string | null>(null);
  const flushingQueueRef = useRef<boolean>(false);
  const lastClassifiedRef = useRef<{
    text: string;
    taluka: string;
    locale: Locale;
    result: TriageEvaluationResult;
  } | null>(null);

  const activeMeta = LOCALE_META[locale];

  const stopCameraStream = useCallback(() => {
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((track) => track.stop());
      cameraStreamRef.current = null;
    }
    setCameraOpen(false);
    setCameraStarting(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCameraStream();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [stopCameraStream]);

  useEffect(() => {
    return () => {
      if (photoPreviewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(photoPreviewUrl);
      }
    };
  }, [photoPreviewUrl]);

  // Hydrate unfinished draft & pending offline queue on mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    const timer = window.setTimeout(() => {
      setIsOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
      const savedQueue = loadPendingQueue();
      if (savedQueue.length > 0) {
        setPendingQueue(savedQueue);
      }
      const existingDraft = loadComplaintDraft();
      if (existingDraft && savedQueue.length === 0) {
        setPendingDraftPrompt(existingDraft);
        setDraftSavedTime(formatTimeHHMM(existingDraft.savedAt));
      }
      setDraftHydrated(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  // Auto-save unfinished complaint draft with 300ms debounce before submission
  useEffect(() => {
    if (
      !draftHydrated ||
      pendingDraftPrompt !== null ||
      submittedGrievance ||
      typeof window === "undefined"
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      const hasContent =
        description.trim().length > 0 ||
        deviceCoordinates !== null ||
        Boolean(photoDataUrl || photoMeta) ||
        selectedTaluka !== "Nanded" ||
        Object.values(customFields).some((v) => String(v || "").trim().length > 0);

      if (!hasContent) {
        clearComplaintDraft();
        setDraftSavedTime("");
        return;
      }

      const nowIso = new Date().toISOString();
      const draft: ComplaintDraftV1 = {
        description,
        locale,
        taluka: selectedTaluka,
        landmark: landmarkInput,
        referenceId: referenceIdInput,
        latitude: deviceCoordinates?.latitude ?? null,
        longitude: deviceCoordinates?.longitude ?? null,
        source: sourceMode,
        customFields,
        photo: photoMeta
          ? {
              name: photoMeta.name,
              type: photoMeta.type,
              size: photoMeta.size,
              dataUrl: photoDataUrl,
            }
          : null,
        savedAt: nowIso,
      };

      saveComplaintDraft(draft);
      setDraftSavedTime(formatTimeHHMM(nowIso));
    }, 300);

    return () => window.clearTimeout(timer);
  }, [
    customFields,
    description,
    deviceCoordinates,
    draftHydrated,
    landmarkInput,
    locale,
    pendingDraftPrompt,
    photoDataUrl,
    photoMeta,
    referenceIdInput,
    selectedTaluka,
    sourceMode,
    submittedGrievance,
  ]);

  // Flush draft immediately when leaving/refreshing so attached photo & text are never lost inside the debounce window
  useEffect(() => {
    if (
      !draftHydrated ||
      pendingDraftPrompt !== null ||
      submittedGrievance ||
      typeof window === "undefined"
    ) {
      return;
    }
    const flushNow = () => {
      const hasContent =
        description.trim().length > 0 ||
        deviceCoordinates !== null ||
        Boolean(photoDataUrl || photoMeta) ||
        selectedTaluka !== "Nanded" ||
        Object.values(customFields).some((v) => String(v || "").trim().length > 0);
      if (!hasContent) return;
      saveComplaintDraft({
        description,
        locale,
        taluka: selectedTaluka,
        landmark: landmarkInput,
        referenceId: referenceIdInput,
        latitude: deviceCoordinates?.latitude ?? null,
        longitude: deviceCoordinates?.longitude ?? null,
        source: sourceMode,
        customFields,
        photo: photoMeta
          ? {
              name: photoMeta.name,
              type: photoMeta.type,
              size: photoMeta.size,
              dataUrl: photoDataUrl,
            }
          : null,
        savedAt: new Date().toISOString(),
      });
    };
    window.addEventListener("pagehide", flushNow);
    window.addEventListener("beforeunload", flushNow);
    return () => {
      window.removeEventListener("pagehide", flushNow);
      window.removeEventListener("beforeunload", flushNow);
    };
  }, [
    customFields,
    description,
    deviceCoordinates,
    draftHydrated,
    landmarkInput,
    locale,
    pendingDraftPrompt,
    photoDataUrl,
    photoMeta,
    referenceIdInput,
    selectedTaluka,
    sourceMode,
    submittedGrievance,
  ]);

  const flushPendingQueue = useCallback(
    async (manualTrigger = false) => {
      if (flushingQueueRef.current || typeof window === "undefined") return;
      const queued = loadPendingQueue();
      if (queued.length === 0) return;

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setIsOnline(false);
        if (manualTrigger) {
          setQueueStatusNote(
            "Still offline — your report stays safely saved on this device and will send automatically once internet returns."
          );
        }
        return;
      }

      flushingQueueRef.current = true;
      setRetryingQueue(true);
      setQueueStatusNote("");
      setErrorMsg("");

      try {
        const item = queued[0];
        const photoFromQueue =
          item.photo?.dataUrl && item.photo?.name
            ? dataUrlToFile(item.photo.dataUrl, item.photo.name, item.photo.type)
            : null;

        const record = await submitGrievance({
          description: item.description,
          ward: item.ward,
          taluka: item.taluka,
          landmark: item.landmark,
          pin_code: item.pinCode,
          latitude: item.latitude,
          longitude: item.longitude,
          source: item.source,
          language: item.language,
          category_id: item.categoryId,
          custom_fields: item.customFields,
          client_request_id: item.clientRequestId,
          evidencePhoto: photoFromQueue,
        });

        const remaining = removePendingQueueItem(item.clientRequestId);
        setPendingQueue(remaining);
        clearComplaintDraft();
        activeClientRequestIdRef.current = null;
        setPendingDraftPrompt(null);
        setDraftResumedNotice(false);
        setDraftSavedTime("");
        setQueueStatusNote("");
        setSubmittedGrievance(record);
        if (record.events?.some((ev) => ev.eventType === "SECURITY_ACTION_BLOCKED")) {
          playAlert();
        } else {
          playSuccess();
        }
        onSubmitted?.(record);
        setStep(3);
      } catch (err) {
        if (isRetryableNetworkFailure(err)) {
          const latest = loadPendingQueue();
          if (latest[0]) {
            const updated = upsertPendingQueueItem({
              ...latest[0],
              attempts: latest[0].attempts + 1,
              lastError: "Waiting for stable connection",
            });
            setPendingQueue(updated);
          }
          setQueueStatusNote(
            "Connection dropped while sending — your report is still safely queued and ready to retry."
          );
        } else {
          setErrorMsg(
            extractApiError(
              err,
              "Could not send your saved report right now. Please sign in and click Retry Sending Now."
            )
          );
        }
      } finally {
        flushingQueueRef.current = false;
        setRetryingQueue(false);
      }
    },
    [onSubmitted]
  );

  // Listen to browser online/offline events & auto-retry pending queue on reconnect
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOnline = () => {
      setIsOnline(true);
      setQueueStatusNote("");
      if (loadPendingQueue().length > 0) {
        window.setTimeout(() => {
          void flushPendingQueue(false);
        }, 350);
      }
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [flushPendingQueue]);

  const handleAttachPhotoFile = useCallback(async (file: File | null) => {
    if (!file) return;
    setPhotoError("");

    const lowerName = file.name.toLowerCase();
    const mimeOk =
      ALLOWED_IMAGE_MIME.has(file.type.toLowerCase()) ||
      /\.(jpe?g|png|webp)$/.test(lowerName);
    if (!mimeOk) {
      setPhotoError("Please select a valid image file (JPG, PNG, or WebP).");
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setPhotoError(
        `Selected photo is ${formatFileSize(file.size)}. Maximum allowed file size is 5 MB.`
      );
      return;
    }

    const blobUrl = URL.createObjectURL(file);
    setPhotoFile(file);
    setPhotoPreviewUrl((prev) => {
      if (prev.startsWith("blob:")) URL.revokeObjectURL(prev);
      return blobUrl;
    });
    const nextMeta = { name: file.name, type: file.type || "image/jpeg", size: file.size };
    setPhotoMeta(nextMeta);

    // Persist original file durably to IndexedDB immediately so back/reload/resume never drops it
    void saveDraftPhotoBlob(file);

    const compressedDataUrl = await compressPreviewDataUrl(file);
    if (compressedDataUrl) {
      setPhotoDataUrl(compressedDataUrl);
      setPhotoPreviewUrl((prev) => {
        if (prev.startsWith("blob:")) URL.revokeObjectURL(prev);
        return compressedDataUrl;
      });
    }
  }, []);

  const handleRemovePhoto = () => {
    if (photoPreviewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(photoPreviewUrl);
    }
    void deleteDraftPhotoBlob();
    setPhotoFile(null);
    setPhotoPreviewUrl("");
    setPhotoDataUrl("");
    setPhotoMeta(null);
    setPhotoError("");
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (mobileCameraInputRef.current) mobileCameraInputRef.current.value = "";
  };

  const handleOpenCamera = async () => {
    setPhotoError("");
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      mobileCameraInputRef.current?.click();
      return;
    }
    setCameraStarting(true);
    setCameraOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      cameraStreamRef.current = stream;
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch {
      stopCameraStream();
      setPhotoError(
        "Live camera access was unavailable or denied. Use Browse Photo or device camera picker instead."
      );
      mobileCameraInputRef.current?.click();
    } finally {
      setCameraStarting(false);
    }
  };

  const handleCaptureSnapshot = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setPhotoError("Camera preview is still warming up. Please try capturing in a moment.");
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const capturedFile = new File([blob], `camera-evidence-${Date.now()}.jpg`, {
          type: "image/jpeg",
        });
        stopCameraStream();
        playSnap();
        void handleAttachPhotoFile(capturedFile);
      },
      "image/jpeg",
      0.88
    );
  };

  const handleUseCurrentLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocationError(
        "This browser does not support device location. Try a current version of Chrome or Edge."
      );
      return;
    }

    setLocating(true);
    setLocationError("");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setDeviceCoordinates({ latitude: coords.latitude, longitude: coords.longitude });
        setLocationError("");
        setLocating(false);
      },
      (error) => {
        setLocationError(
          error.code === 1
            ? "Location permission was denied. Allow location access for this site, then try again."
            : error.code === 2
            ? "Your device could not determine its location. Check that location services are enabled, then try again."
            : "The location request timed out. Check your location services and try again."
        );
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  const handleDescriptionChange = (nextText: string) => {
    setDescription(nextText);
    setDraftConfirmed(false);
    setErrorMsg("");
    const autoLang = detectLanguageFromText(nextText, locale);
    if (autoLang !== locale) {
      setLocale(autoLang);
    }
  };

  const handleSaveDraftNow = () => {
    const hasContent =
      description.trim().length > 0 ||
      Boolean(deviceCoordinates) ||
      Boolean(photoMeta || photoDataUrl) ||
      selectedTaluka !== "Nanded" ||
      Object.values(customFields).some((v) => String(v || "").trim().length > 0);
    if (!hasContent) {
      setErrorMsg("Type your complaint, attach a photo, or pin a location before saving a draft.");
      return;
    }
    const nowIso = new Date().toISOString();
    const draft: ComplaintDraftV1 = {
      description,
      locale,
      taluka: selectedTaluka,
      latitude: deviceCoordinates?.latitude ?? null,
      longitude: deviceCoordinates?.longitude ?? null,
      source: sourceMode,
      customFields,
      photo: photoMeta
        ? {
            name: photoMeta.name,
            type: photoMeta.type,
            size: photoMeta.size,
            dataUrl: photoDataUrl,
          }
        : null,
      savedAt: nowIso,
    };
    saveComplaintDraft(draft);
    setDraftSavedTime(formatTimeHHMM(nowIso));
    setPendingDraftPrompt(null);
    setErrorMsg("");
    setManualDraftNotice(true);
    playClick();
  };

  const handleClearDraft = () => {
    clearComplaintDraft();
    setPendingDraftPrompt(null);
    setDraftResumedNotice(false);
    setManualDraftNotice(false);
    activeClientRequestIdRef.current = null;
    setDescription("");
    setDeviceCoordinates(null);
    setLocationError("");
    setSelectedTaluka("Nanded");
    setLandmarkInput("");
    setReferenceIdInput("");
    setCustomFields({});
    handleRemovePhoto();
    setEvaluation(null);
    setSubmittedGrievance(null);
    setSourceMode("Web Portal");
    setErrorMsg("");
    setDraftSavedTime("");
    setStep(1);
  };

  const handleResumeDraft = async () => {
    if (!pendingDraftPrompt) return;
    const draft = pendingDraftPrompt;
    setDescription(draft.description);
    setLocale(draft.locale);
    setSelectedTaluka(draft.taluka || "Nanded");
    if (typeof draft.landmark === "string") setLandmarkInput(draft.landmark);
    if (typeof draft.referenceId === "string") setReferenceIdInput(draft.referenceId);
    if (typeof draft.latitude === "number" && typeof draft.longitude === "number") {
      setDeviceCoordinates({ latitude: draft.latitude, longitude: draft.longitude });
    }
    setSourceMode(draft.source);
    if (draft.customFields) {
      setCustomFields(draft.customFields);
    }

    const idbFile = await loadDraftPhotoBlob();
    if (idbFile) {
      setPhotoFile(idbFile);
      setPhotoMeta({
        name: idbFile.name,
        type: idbFile.type || draft.photo?.type || "image/jpeg",
        size: idbFile.size,
      });
      if (draft.photo?.dataUrl) {
        setPhotoDataUrl(draft.photo.dataUrl);
        setPhotoPreviewUrl(draft.photo.dataUrl);
      } else {
        const preview = await compressPreviewDataUrl(idbFile);
        if (preview) {
          setPhotoDataUrl(preview);
          setPhotoPreviewUrl(preview);
        } else {
          setPhotoPreviewUrl(URL.createObjectURL(idbFile));
        }
      }
    } else if (draft.photo?.dataUrl) {
      const restoredFile = dataUrlToFile(
        draft.photo.dataUrl,
        draft.photo.name,
        draft.photo.type
      );
      if (restoredFile) {
        setPhotoFile(restoredFile);
        void saveDraftPhotoBlob(restoredFile);
      }
      setPhotoDataUrl(draft.photo.dataUrl);
      setPhotoPreviewUrl(draft.photo.dataUrl);
      setPhotoMeta({
        name: draft.photo.name,
        type: draft.photo.type,
        size: draft.photo.size,
      });
    } else if (draft.photo) {
      setPhotoMeta({
        name: draft.photo.name,
        type: draft.photo.type,
        size: draft.photo.size,
      });
    }

    setDraftSavedTime(formatTimeHHMM(draft.savedAt));
    setPendingDraftPrompt(null);
    setDraftResumedNotice(true);
    setErrorMsg("");
  };

  const enqueueOfflineReport = (options?: {
    customFieldsData?: Record<string, unknown>;
    categoryId?: string;
    note?: string;
  }) => {
    const trimmed = description.trim();
    if (!trimmed) {
      setErrorMsg("Please describe your complaint before saving it to send.");
      return;
    }
    const reqId = activeClientRequestIdRef.current || generateClientRequestId();
    activeClientRequestIdRef.current = reqId;
    const effectiveLocale = detectLanguageFromText(trimmed, locale);
    const lat = deviceCoordinates?.latitude ?? 19.1692;
    const lng = deviceCoordinates?.longitude ?? 77.3212;
    const customFieldsObj = options?.customFieldsData ?? {};
    const landmarkVal =
      typeof customFieldsObj.nearest_landmark === "string"
        ? customFieldsObj.nearest_landmark
        : typeof customFieldsObj.landmark === "string"
        ? customFieldsObj.landmark
        : deviceCoordinates
        ? `Pinned location (${lat.toFixed(5)}, ${lng.toFixed(5)})`
        : `${selectedTaluka || "Nanded"} area`;

    const queuedItem: PendingComplaintItem = {
      clientRequestId: reqId,
      description: trimmed,
      ward: selectedTaluka || "Nanded",
      taluka: selectedTaluka || "Nanded",
      landmark: landmarkVal,
      pinCode: "",
      latitude: lat,
      longitude: lng,
      source: sourceMode,
      language: effectiveLocale,
      categoryId: options?.categoryId,
      customFields: Object.keys(customFieldsObj).length > 0 ? customFieldsObj : undefined,
      photo: photoMeta
        ? {
            name: photoMeta.name,
            type: photoMeta.type,
            size: photoMeta.size,
            dataUrl: photoDataUrl,
          }
        : null,
      queuedAt: new Date().toISOString(),
      attempts: 0,
      lastError: options?.note,
    };

    const nextQueue = upsertPendingQueueItem(queuedItem);
    setPendingQueue(nextQueue);
    setPendingDraftPrompt(null);
    setErrorMsg("");
    setQueueStatusNote("");
  };

  const speakTriageResult = (evalResult: TriageEvaluationResult) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const targetLoc = evalResult.detectedLanguage || locale;
    const text =
      targetLoc === "en"
        ? evalResult.aiReasoning
        : evalResult.localizedReasoning || evalResult.aiReasoning;
    const utterance = new SpeechSynthesisUtterance(text);
    const bcp47 = toBcp47Locale(targetLoc);
    utterance.lang = bcp47;
    const matched = pickSpeechVoice(window.speechSynthesis.getVoices(), bcp47);
    if (matched) utterance.voice = matched;
    window.speechSynthesis.speak(utterance);
  };

  const handleRunTriage = async () => {
    if (evaluating) return;
    const trimmed = description.trim();
    if (!trimmed) {
      setErrorMsg("Please describe your grievance by typing, speaking, or loading a sample.");
      return;
    }
    if (!deviceCoordinates) {
      setErrorMsg("Use My Current Location to capture your GPS coordinates before running AI triage.");
      return;
    }

    const effectiveLocale = detectLanguageFromText(trimmed, locale);
    if (effectiveLocale !== locale) {
      setLocale(effectiveLocale);
    }

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setIsOnline(false);
      enqueueOfflineReport({ note: "Queued while offline" });
      return;
    }

    if (
      lastClassifiedRef.current &&
      lastClassifiedRef.current.text === trimmed &&
      lastClassifiedRef.current.taluka === selectedTaluka &&
      lastClassifiedRef.current.locale === effectiveLocale
    ) {
      setErrorMsg("");
      setEvaluation(lastClassifiedRef.current.result);
      setStep(2);
      return;
    }

    setErrorMsg("");
    setDraftConfirmed(false);
    setEvaluating(true);
    try {
      const [classifyRes, draftRes] = await Promise.allSettled([
        api.post("/ai/classify", {
          text: trimmed,
          language: effectiveLocale,
          taluka: selectedTaluka || "Nanded",
        }),
        createIntakeDraftApi(trimmed, effectiveLocale),
      ]);
      if (classifyRes.status === "rejected") {
        throw classifyRes.reason;
      }
      const mapped = mapEvaluationFromApi(classifyRes.value.data);
      const draftData = draftRes.status === "fulfilled" ? draftRes.value : null;
      lastClassifiedRef.current = {
        text: trimmed,
        taluka: selectedTaluka,
        locale: effectiveLocale,
        result: mapped,
      };
      setEvaluation(mapped);
      setStructuredDraft(draftData);
      // Do NOT auto-populate landmarkInput — landmark must be entered manually by the citizen.
      setStep(2);
    } catch (requestError) {
      if (isRetryableNetworkFailure(requestError)) {
        enqueueOfflineReport({ note: "Connection dropped during review" });
      } else {
        setErrorMsg(
          extractApiError(requestError, "Could not review your complaint right now. Please try again.")
        );
      }
    } finally {
      setEvaluating(false);
    }
  };

  const commitGrievance = async () => {
    if (!evaluation || submitting) return;
    if (!deviceCoordinates) {
      setStep(1);
      setErrorMsg("Use My Current Location to capture your GPS location before submitting.");
      return;
    }
    if (isTurnstileEnabledClient() && !turnstileToken) {
      setErrorMsg("Please complete the Cloudflare security check before submitting.");
      return;
    }

    const requiredFields = evaluation.matchedPolicyRule?.requiredFields ?? [];
    for (const field of requiredFields) {
      if (field.required && !(customFields[field.name] || "").trim()) {
        setErrorMsg(`Please provide required detail: ${field.label}.`);
        return;
      }
    }

    const nonEmptyCustomFields: Record<string, unknown> = {};
    const fieldTypeMap = new Map<string, string>();
    for (const field of requiredFields) {
      fieldTypeMap.set(field.name, field.type);
    }
    for (const [k, rawVal] of Object.entries(customFields)) {
      const trimmed = rawVal.trim();
      if (!trimmed) continue;
      const ftype = fieldTypeMap.get(k);
      if (ftype === "integer") {
        const parsed = Number(trimmed);
        if (!Number.isInteger(parsed)) {
          setErrorMsg(`Field '${k}' requires a whole number.`);
          return;
        }
        nonEmptyCustomFields[k] = parsed;
      } else if (ftype === "boolean") {
        nonEmptyCustomFields[k] = trimmed === "true";
      } else {
        nonEmptyCustomFields[k] = trimmed;
      }
    }

    const requestId = activeClientRequestIdRef.current || generateClientRequestId();
    activeClientRequestIdRef.current = requestId;

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setIsOnline(false);
      enqueueOfflineReport({
        customFieldsData: nonEmptyCustomFields,
        categoryId: evaluation.matchedPolicyRule?.categoryId,
        note: "Saved offline when clicking Submit",
      });
      return;
    }

    const effectiveLocale = detectLanguageFromText(description.trim(), locale);
    let fileToUpload = photoFile;
    if (!fileToUpload && photoDataUrl && photoMeta) {
      fileToUpload = dataUrlToFile(photoDataUrl, photoMeta.name, photoMeta.type);
    }

    setSubmitting(true);
    setErrorMsg("");
    try {
      const record = await submitGrievance({
        description: description.trim(),
        ward: selectedTaluka || "Nanded",
        taluka: selectedTaluka || "Nanded",
        // Landmark must be strictly manual; never substitute GPS text or auto-extracted location.
        landmark: landmarkInput.trim(),
        pin_code: "",
        latitude: deviceCoordinates.latitude,
        longitude: deviceCoordinates.longitude,
        source: sourceMode,
        language: effectiveLocale,
        category_id:
          (/^C\d{3}$/i.test(referenceIdInput.trim())
            ? referenceIdInput.trim().toUpperCase()
            : evaluation.matchedPolicyRule?.categoryId) || undefined,
        reference_id: referenceIdInput.trim() || undefined,
        custom_fields:
          Object.keys(nonEmptyCustomFields).length > 0 ? nonEmptyCustomFields : undefined,
        client_request_id: requestId,
        turnstile_token: turnstileToken || undefined,
        evidencePhoto: fileToUpload,
      });

      clearComplaintDraft();
      const remainingQueue = removePendingQueueItem(requestId);
      setPendingQueue(remainingQueue);
      activeClientRequestIdRef.current = null;
      setPendingDraftPrompt(null);
      setDraftResumedNotice(false);
      setDraftSavedTime("");
      setSubmittedGrievance(record);
      if (record.events?.some((ev) => ev.eventType === "SECURITY_ACTION_BLOCKED")) {
        playAlert();
      } else {
        playSuccess();
      }
      onSubmitted?.(record);
      setStep(3);
    } catch (requestError) {
      if (isRetryableNetworkFailure(requestError)) {
        enqueueOfflineReport({
          customFieldsData: nonEmptyCustomFields,
          categoryId: evaluation.matchedPolicyRule?.categoryId,
          note: "Saved when connection dropped during submit",
        });
      } else {
        setErrorMsg(
          extractApiError(requestError, "Could not submit your complaint. Please sign in and try again.")
        );
        setTurnstileReset((prev) => prev + 1);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = () => {
    handleClearDraft();
  };

  const step2ReasonText =
    evaluation && (evaluation.detectedLanguage || locale) !== "en"
      ? evaluation.localizedReasoning || evaluation.aiReasoning
      : evaluation?.aiReasoning || "";

  const step2LocalizedCategory =
    evaluation && (evaluation.detectedLanguage || locale) !== "en"
      ? evaluation.localizedCategory || evaluation.category
      : evaluation?.category || "";

  return (
    <div className="space-y-4">
      {pendingDraftPrompt && !submittedGrievance && (
        <div
          role="status"
          data-testid="resume-draft-banner"
          className="rounded-lg border border-[#BFDBFE] bg-[#EBF2FA] px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 text-xs sm:text-sm text-[#0B2545]">
            <Clock size={17} className="text-[#133B6B] shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">
                You have an unfinished complaint saved on this device.
              </div>
              <p className="text-xs text-[#4B5563] mt-0.5 line-clamp-1">
                {pendingDraftPrompt.savedAt
                  ? `Saved at ${formatTimeHHMM(pendingDraftPrompt.savedAt)} · `
                  : ""}
                {pendingDraftPrompt.description.trim()
                  ? pendingDraftPrompt.description.trim()
                  : "Location or photo saved"}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleResumeDraft()}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-xs font-bold cursor-pointer transition-colors"
            >
              <RotateCcw size={13} />
              <span>Resume Report</span>
            </button>
            <button
              type="button"
              onClick={handleClearDraft}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#FEF2F2] hover:border-[#FECACA] hover:text-[#B91C1C] text-xs font-bold text-[#0B2545] cursor-pointer transition-colors"
            >
              <Trash2 size={13} />
              <span>Discard Draft</span>
            </button>
          </div>
        </div>
      )}

      {manualDraftNotice && !submittedGrievance && (
        <div
          role="status"
          data-testid="manual-draft-saved-banner"
          className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-[#138808]"
        >
          <span>Draft saved on this device. You can safely close this page and finish your complaint later.</span>
          <button
            type="button"
            onClick={() => setManualDraftNotice(false)}
            className="text-xs font-bold underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {draftResumedNotice && !pendingDraftPrompt && !submittedGrievance && (
        <div
          role="status"
          className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-[#138808]"
        >
          <span>Your unfinished complaint has been restored. You can keep editing or submit when ready.</span>
          <button
            type="button"
            onClick={() => setDraftResumedNotice(false)}
            className="text-xs font-bold underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {(pendingQueue.length > 0 || !isOnline) && !submittedGrievance && (
        <div
          role="alert"
          data-testid="offline-queue-banner"
          className="rounded-lg border border-[#FCD34D] bg-[#FFFBEB] px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[#92400E]"
        >
          <div className="flex items-start gap-2.5 text-xs sm:text-sm">
            <WifiOff size={18} className="text-[#B45309] shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-bold text-[#78350F]">
                {pendingQueue.length > 0
                  ? "No internet connection — your report is safely saved and waiting to send. It will retry automatically when you reconnect."
                  : "You appear to be offline — you can keep writing and save your report to send as soon as you reconnect."}
              </div>
              {pendingQueue.length > 0 && (
                <p className="text-xs text-[#92400E]">
                  {pendingQueue.length} saved report{pendingQueue.length === 1 ? "" : "s"} waiting on this device
                  {queueStatusNote ? ` · ${queueStatusNote}` : "."}
                </p>
              )}
            </div>
          </div>
          {pendingQueue.length > 0 && (
            <button
              type="button"
              disabled={retryingQueue}
              onClick={() => void flushPendingQueue(true)}
              className="shrink-0 inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-[#B45309] hover:bg-[#92400E] disabled:opacity-60 text-white text-xs font-bold cursor-pointer transition-colors"
            >
              <Send size={13} />
              <span>{retryingQueue ? "Sending Saved Report…" : "Retry Sending Now"}</span>
            </button>
          )}
        </div>
      )}

      {/* Main 3-Step Stepper Panel */}
      <SpotlightCard
        theme="light"
        spotlightColor="#133B6B"
        intensity={0.05}
        borderGlow={0.2}
        className="!rounded-lg !p-5 sm:!p-8 border border-[#E2DED5] !bg-white !shadow-xs"
      >
        <Stepper
          step={step}
          onStepChange={(next) => setStep(next)}
          theme="light"
          frame={false}
          width="100%"
          radius={8}
          accentColor="#0B2545"
          showFooter={false}
          linear={true}
        >
          {/* STEP 1: Unified Describe & Locate */}
          <Step title="Describe & Locate">
            <div className="space-y-5 pt-3">
              {/* Unified Describe Your Grievance Card */}
              <div className="rounded-lg border border-[#E2DED5] bg-[#FCFBFA] p-4 sm:p-5 space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base sm:text-lg font-extrabold text-[#0B2545]">
                      Describe Your Grievance
                    </h2>
                    <p className="text-xs text-[#4B5563]">
                      Type directly or speak into the Voice Orb in your preferred language.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {draftSavedTime && (
                      <span
                        data-testid="draft-saved-indicator"
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#138808]"
                      >
                        <Clock size={12} />
                        <span>Draft saved on this device · {draftSavedTime}</span>
                      </span>
                    )}

                    <div
                      role="group"
                      aria-label="Draft actions"
                      className="inline-flex items-center gap-1.5"
                    >
                      <button
                        type="button"
                        data-testid="save-draft-button"
                        onClick={handleSaveDraftNow}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] hover:border-[#0B2545]/40 px-2.5 py-1 text-[11px] font-bold text-[#0B2545] transition-colors cursor-pointer"
                      >
                        <Save size={12} />
                        <span>Save Draft</span>
                      </button>
                      {draftSavedTime && (
                        <button
                          type="button"
                          data-testid="discard-draft-button"
                          onClick={handleClearDraft}
                          title="Delete saved draft"
                          className="inline-flex items-center gap-1 rounded-md border border-[#FECACA] bg-white hover:bg-[#FEF2F2] px-2 py-1 text-[11px] font-bold text-[#B91C1C] transition-colors cursor-pointer"
                        >
                          <Trash2 size={12} />
                          <span>Discard</span>
                        </button>
                      )}
                    </div>

                    <div
                      role="group"
                      aria-label="Complaint input language selector"
                      className="inline-flex items-center overflow-hidden rounded-md border border-[#D1CCC0] bg-white p-0.5"
                    >
                      {(["en", "hi", "mr"] as Locale[]).map((langCode) => {
                        const isSelected = locale === langCode;
                        return (
                          <button
                            key={langCode}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => {
                              setLocale(langCode);
                              playClick();
                            }}
                            className={`px-3 py-1 rounded text-xs font-bold cursor-pointer transition-colors ${
                              isSelected
                                ? "bg-[#0B2545] text-white"
                                : "text-[#0B2545] hover:bg-[#EFECE6]"
                            }`}
                          >
                            {LOCALE_META[langCode].nativeLabel}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Single Compact Interactive Voice Orb Controller */}
                <VoiceOrbAssistant
                  locale={locale}
                  currentText={description}
                  onLocaleDetected={(detected) => {
                    if (detected !== locale) setLocale(detected);
                  }}
                  onLiveTranscript={(fullText, meta) => {
                    setDescription(fullText);
                    setDraftConfirmed(false);
                    setSourceMode(meta.source);
                    setErrorMsg("");
                  }}
                />

                {/* Quick Multilingual Samples (English / हिंदी / मराठी) */}
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#4B5563]">
                    Quick Samples:
                  </span>
                  {(["en", "hi", "mr"] as Locale[]).map((langCode) => (
                    <button
                      key={langCode}
                      type="button"
                      onClick={() => {
                        setLocale(langCode);
                        setDescription(LOCALE_META[langCode].sampleText);
                        setSourceMode("Web Portal");
                        setDraftConfirmed(false);
                        setErrorMsg("");
                        playSnap();
                      }}
                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                        locale === langCode
                          ? "border-[#0B2545] bg-[#EBF2FA] text-[#0B2545]"
                          : "border-[#D1CCC0] bg-white text-[#374151] hover:bg-[#EFECE6]"
                      }`}
                    >
                      <span>{LOCALE_META[langCode].sampleButtonLabel}</span>
                    </button>
                  ))}
                </div>

                {/* ONE Single Multilingual Complaint Textarea */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="grievance-input"
                      className="text-xs font-mono font-bold uppercase tracking-wider text-[#0B2545]"
                    >
                      Complaint Statement · {activeMeta.nativeLabel} ({activeMeta.bcp47})
                    </label>
                    <span className="font-mono text-[11px] text-[#4B5563]">
                      {description.trim().length} chars
                    </span>
                  </div>
                  <textarea
                    id="grievance-input"
                    lang={locale}
                    rows={4}
                    value={description}
                    onChange={(e) => handleDescriptionChange(e.target.value)}
                    placeholder={activeMeta.placeholder}
                    className="w-full rounded-md border border-[#D1CCC0] bg-white p-4 text-base text-[#0B2545] placeholder:text-[#6B7280] focus:border-[#133B6B] focus:outline-none leading-relaxed"
                  />
                </div>
              </div>

              {/* GPS Location & Taluka Card (No Policy/Category Box) */}
              <div className="rounded-lg border border-[#E2DED5] bg-[#F7F5F0] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-bold text-[#0B2545]">
                    <MapPin size={15} className="text-[#133B6B]" />
                    Current Device Location &amp; Taluka
                  </span>
                  <span className="font-mono text-xs font-semibold text-[#133B6B] bg-[#EBF2FA] border border-[#BFDBFE] px-2.5 py-1 rounded-md">
                    {deviceCoordinates
                      ? `${deviceCoordinates.latitude.toFixed(6)}° N, ${deviceCoordinates.longitude.toFixed(6)}° E`
                      : "GPS location required"}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                  <div className="sm:col-span-7">
                    <button
                      type="button"
                      onClick={handleUseCurrentLocation}
                      disabled={locating}
                      className="h-11 w-full px-4 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-sm font-semibold text-[#0B2545] disabled:opacity-60 cursor-pointer transition-colors"
                    >
                      <span className="inline-flex items-center justify-center gap-2">
                        <MapPin size={15} className="text-[#133B6B]" />
                        {locating
                          ? "Finding your location…"
                          : deviceCoordinates
                          ? "Refresh Current Location"
                          : "Use My Current Location"}
                      </span>
                    </button>
                  </div>

                  <div className="sm:col-span-5">
                    <label htmlFor="taluka-select" className="sr-only">
                      Taluka Jurisdiction
                    </label>
                    <select
                      id="taluka-select"
                      aria-label="Taluka jurisdiction"
                      value={selectedTaluka}
                      onChange={(e) => setSelectedTaluka(e.target.value)}
                      className="h-11 w-full rounded-md border border-[#D1CCC0] bg-white px-3 text-sm font-semibold text-[#0B2545] focus:border-[#133B6B] focus:outline-none cursor-pointer"
                    >
                      {TALUKA_OPTIONS.map((taluka) => (
                        <option key={taluka} value={taluka}>
                          Taluka: {taluka}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <p className="text-xs text-[#4B5563]">
                  {deviceCoordinates
                    ? "Your device GPS coordinates and Taluka jurisdiction will be attached for duplicate clustering & SLA routing."
                    : "Allow location access when your browser asks. You must capture your current location before running AI triage."}
                </p>

                {/* Optional Landmark & Reference ID (Agent auto-routes to V1 / V2 / V3 / V4) */}
                <div className="pt-2 border-t border-[#E2DED5] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#0B2545]">
                      Additional Details (Optional)
                    </span>
                    <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded border border-[#BFDBFE] bg-[#EFF6FF] text-[#133B6B]">
                      {landmarkInput.trim().length >= 2
                        ? "Manual landmark entered → V2"
                        : "Blank landmark → V1 (baseline)"}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="space-y-1">
                      <label
                        htmlFor="landmark-input"
                        className="block text-xs font-bold text-[#0B2545]"
                      >
                        Landmark{" "}
                        <span className="font-normal text-[#4B5563]">
                          (Manual only · blank stays V1, filled routes to V2)
                        </span>
                      </label>
                      <input
                        id="landmark-input"
                        type="text"
                        value={landmarkInput}
                        onChange={(e) => setLandmarkInput(e.target.value)}
                        placeholder="e.g., Near Gandhi Chowk water tank"
                        className="h-10 w-full rounded-md border border-[#D1CCC0] bg-white px-3 text-sm text-[#0B2545] placeholder:text-[#6B7280] focus:border-[#133B6B] focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor="reference-id-input"
                        className="block text-xs font-bold text-[#0B2545]"
                      >
                        Category / Reference ID{" "}
                        <span className="font-normal text-[#4B5563]">
                          (Optional · e.g., C001)
                        </span>
                      </label>
                      <input
                        id="reference-id-input"
                        type="text"
                        value={referenceIdInput}
                        onChange={(e) => setReferenceIdInput(e.target.value)}
                        placeholder="Leave blank to auto-detect"
                        className="h-10 w-full rounded-md border border-[#D1CCC0] bg-white px-3 text-sm font-mono text-[#0B2545] placeholder:text-[#6B7280] focus:border-[#133B6B] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {locationError && (
                  <div
                    role="alert"
                    className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-sm text-[#B91C1C]"
                  >
                    {locationError}
                  </div>
                )}
              </div>

              {/* Evidence Photo Upload (Optional) Directly Below GPS Card */}
              <div className="rounded-lg border border-[#E2DED5] bg-[#F7F5F0] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="inline-flex items-center gap-2 text-sm font-bold text-[#0B2545]">
                      <Camera size={15} className="text-[#133B6B]" />
                      Evidence Photo Upload (Optional)
                    </span>
                    <p className="text-xs text-[#4B5563] mt-0.5">
                      Attaches as the verified Before Photo for Field Verification &amp; Anti-Spoofing (JPG, PNG, WebP · max 5 MB).
                    </p>
                  </div>
                  {photoMeta && (
                    <span className="font-mono text-[11px] font-semibold px-2.5 py-0.5 rounded bg-[#ECFDF5] border border-[#A7F3D0] text-[#138808]">
                      Photo Ready · {formatFileSize(photoMeta.size)}
                    </span>
                  )}
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  aria-label="Browse evidence photo from device"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    void handleAttachPhotoFile(file);
                  }}
                />
                <input
                  ref={mobileCameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  aria-label="Capture evidence photo with device camera"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    if (file) playSnap();
                    void handleAttachPhotoFile(file);
                  }}
                />

                {cameraOpen ? (
                  <div className="rounded-md border border-[#133B6B] bg-white p-3 space-y-3">
                    <div className="relative overflow-hidden rounded-md bg-[#0B2545] aspect-video max-h-64 flex items-center justify-center">
                      <video
                        ref={videoRef}
                        autoPlay
                        playsInline
                        muted
                        className="h-full w-full object-cover"
                      />
                      {cameraStarting && (
                        <span className="absolute text-xs font-semibold text-white">
                          Starting camera…
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={stopCameraStream}
                        className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-xs font-bold text-[#0B2545] cursor-pointer"
                      >
                        <X size={14} />
                        <span>Cancel Camera</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleCaptureSnapshot}
                        className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md bg-[#138808] hover:bg-[#0F6E06] text-white text-xs font-bold cursor-pointer"
                      >
                        <Camera size={14} />
                        <span>Capture Photo</span>
                      </button>
                    </div>
                  </div>
                ) : photoPreviewUrl ? (
                  <div className="rounded-md border border-[#E2DED5] bg-white p-3 flex flex-col sm:flex-row items-center gap-4">
                    <div className="flex h-36 sm:h-40 w-full sm:w-48 shrink-0 items-center justify-center overflow-hidden rounded border border-[#E2DED5] bg-[#F7F5F0] p-1">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={photoPreviewUrl}
                        alt="Attached grievance evidence preview"
                        className="max-h-full max-w-full rounded-sm object-contain"
                      />
                    </div>
                    <div className="flex-1 min-w-0 space-y-2 text-center sm:text-left">
                      <div>
                        <p className="text-sm font-bold text-[#0B2545] truncate">
                          {photoMeta?.name || "evidence_before.jpg"}
                        </p>
                        <p className="font-mono text-xs text-[#4B5563]">
                          {photoMeta ? formatFileSize(photoMeta.size) : ""} · Ready as before-repair baseline
                        </p>
                      </div>
                      <div className="flex flex-wrap justify-center sm:justify-start gap-2">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] hover:bg-[#EFECE6] text-xs font-bold text-[#0B2545] cursor-pointer"
                        >
                          <RefreshCw size={13} />
                          <span>Replace</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleOpenCamera()}
                          className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] hover:bg-[#EFECE6] text-xs font-bold text-[#0B2545] cursor-pointer"
                        >
                          <Camera size={13} />
                          <span>Retake Photo</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleRemovePhoto}
                          className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-xs font-bold text-[#B91C1C] cursor-pointer"
                        >
                          <Trash2 size={13} />
                          <span>Remove</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragActive(true);
                    }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragActive(false);
                      const file = e.dataTransfer.files?.[0] ?? null;
                      void handleAttachPhotoFile(file);
                    }}
                    className={`rounded-md border-2 border-dashed p-4 transition-colors flex flex-col sm:flex-row items-center justify-between gap-4 ${
                      dragActive
                        ? "border-[#133B6B] bg-[#EBF2FA]"
                        : "border-[#D1CCC0] bg-white"
                    }`}
                  >
                    <div
                      onClick={() => fileInputRef.current?.click()}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          fileInputRef.current?.click();
                        }
                      }}
                      className="flex items-center gap-3 cursor-pointer flex-1 min-w-0"
                    >
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[#EBF2FA] text-[#133B6B]">
                        <ImagePlus size={20} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-bold text-[#0B2545]">
                          Drag &amp; drop a photo here, or click to browse
                        </p>
                        <p className="text-[11px] text-[#4B5563]">
                          Supports JPG, PNG, WebP up to 5 MB
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] hover:bg-[#EFECE6] text-xs font-bold text-[#0B2545] cursor-pointer"
                      >
                        <Upload size={14} />
                        <span>Browse File</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleOpenCamera()}
                        className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-md bg-[#133B6B] hover:bg-[#0B2545] text-white text-xs font-bold cursor-pointer"
                      >
                        <Camera size={14} />
                        <span>Capture Photo</span>
                      </button>
                    </div>
                  </div>
                )}

                {photoError && (
                  <div
                    role="alert"
                    className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-semibold text-[#B91C1C]"
                  >
                    {photoError}
                  </div>
                )}
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm font-semibold text-[#B91C1C]"
                >
                  {errorMsg}
                </div>
              )}

              <TurnstileWidget
                onTokenChange={setTurnstileToken}
                resetTrigger={turnstileReset}
              />

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E2DED5]">
                <span className="font-mono text-xs text-[#4B5563]">
                  Mode: <strong className="text-[#0B2545]">{sourceMode}</strong> · Language:{" "}
                  <strong className="text-[#0B2545]">{activeMeta.nativeLabel}</strong>
                </span>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleSaveDraftNow}
                    className="inline-flex items-center gap-2 h-11 px-4 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-[#0B2545] text-sm font-bold transition-colors cursor-pointer"
                  >
                    <Save size={15} />
                    <span>Save Draft</span>
                  </button>
                  {!isOnline && (
                    <button
                      type="button"
                      onClick={() => enqueueOfflineReport({ note: "Saved offline by citizen" })}
                      className="inline-flex items-center gap-2 h-11 px-5 rounded-md bg-[#B45309] hover:bg-[#92400E] text-white text-sm font-bold cursor-pointer"
                    >
                      <WifiOff size={15} />
                      <span>Save &amp; Send When Online</span>
                    </button>
                  )}
                  <ClickSpark sparkColor={["#0B2545", "#133B6B", "#138808"]} sparkCount={10}>
                    <button
                      type="button"
                      onClick={() => void handleRunTriage()}
                      disabled={evaluating}
                      className="inline-flex items-center gap-2 h-11 px-6 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-[15px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <Bot size={17} />
                      <span>{evaluating ? "Reviewing..." : "Review & Continue"}</span>
                      <ArrowRight size={16} />
                    </button>
                  </ClickSpark>
                </div>
              </div>
            </div>
          </Step>

          {/* STEP 2: AI Triage Check */}
          <Step title="AI Triage Check">
            <div className="space-y-5 pt-3">
              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm font-semibold text-[#B91C1C]"
                >
                  {errorMsg}
                </div>
              )}

              {evaluation && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#E2DED5] bg-[#F7F5F0] px-4 py-2.5">
                    <span className="font-mono text-xs text-[#4B5563]">
                      Auto-detected Category:{" "}
                      <strong className="text-[#0B2545]">{step2LocalizedCategory}</strong>
                      {evaluation.detectedLanguage && evaluation.detectedLanguage !== "en"
                        ? ` (${evaluation.category})`
                        : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() => speakTriageResult(evaluation)}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-xs font-bold text-[#0B2545] cursor-pointer"
                    >
                      <Volume2 size={14} className="text-[#133B6B]" />
                      <span>
                        Listen ({LOCALE_META[evaluation.detectedLanguage || locale].nativeLabel})
                      </span>
                    </button>
                  </div>

                  {evaluation.translationApplied && evaluation.englishText && (
                    <div className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF] p-3.5 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-bold uppercase tracking-wider text-[#1D4ED8]">
                          English Translation · Sent to Authority ({evaluation.detectedLanguage?.toUpperCase()} → EN)
                        </span>
                        <span className="rounded border border-[#BFDBFE] bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-[#1D4ED8]">
                          {evaluation.translationMethod === "gemini"
                            ? "AI Translated"
                            : "Civic Dictionary Translated"}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-[#0B2545] leading-relaxed">
                        {evaluation.englishText}
                      </p>
                      {evaluation.originalText && evaluation.originalText !== evaluation.englishText && (
                        <p className="border-t border-[#BFDBFE] pt-2 text-[#4B5563] leading-relaxed">
                          <strong className="text-[#0B2545]">Original ({evaluation.detectedLanguage === "mr" ? "मराठी" : evaluation.detectedLanguage === "hi" ? "हिंदी" : "Source"} preserved):</strong>{" "}
                          {evaluation.originalText}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Structured Draft Confirmation Card (Category, Description, Location, Urgency, Missing Details) */}
                  <div className="rounded-lg border border-[#D1CCC0] bg-white p-4 space-y-3 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2DED5] pb-2">
                      <div>
                        <h3 className="text-sm font-extrabold text-[#0B2545]">
                          Structured Complaint Draft · Please Confirm Before Submitting
                        </h3>
                        <p className="text-[11px] text-[#4B5563]">
                          Extracted from your {sourceMode === "Voice Dictation" ? "voice dictation" : "complaint"} in{" "}
                          {LOCALE_META[structuredDraft?.language || evaluation.detectedLanguage || locale].nativeLabel}.
                        </p>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded border font-mono text-[11px] font-bold ${
                          (structuredDraft?.urgency || evaluation.priority) === "Critical"
                            ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                            : (structuredDraft?.urgency || evaluation.priority) === "High"
                            ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                            : "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]"
                        }`}
                      >
                        Urgency: {structuredDraft?.urgency || evaluation.priority || "Medium"}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="rounded border border-[#E2DED5] bg-[#F7F5F0] p-2.5 space-y-0.5">
                        <span className="font-mono text-[10px] font-bold uppercase text-[#4B5563] block">
                          Category
                        </span>
                        <span className="text-sm font-bold text-[#0B2545]">
                          {structuredDraft?.category || evaluation.category}
                        </span>
                      </div>

                      <div className="rounded border border-[#E2DED5] bg-[#F7F5F0] p-2.5 space-y-0.5">
                        <span className="font-mono text-[10px] font-bold uppercase text-[#4B5563] block">
                          Location
                        </span>
                        <span className="text-sm font-bold text-[#0B2545]">
                          {landmarkInput.trim() || structuredDraft?.location || selectedTaluka || "Not specified"}
                        </span>
                        <span className="block font-mono text-[10px] text-[#4B5563]">
                          Manual landmark:{" "}
                          {landmarkInput.trim()
                            ? `${landmarkInput.trim()} (V2)`
                            : "None (stays V1 unless missing/duplicate/invalid)"}
                        </span>
                        <span className="block font-mono text-[10px] text-[#4B5563]">
                          Taluka: {selectedTaluka}
                          {deviceCoordinates
                            ? ` · GPS ${deviceCoordinates.latitude.toFixed(4)}, ${deviceCoordinates.longitude.toFixed(4)}`
                            : ""}
                        </span>
                      </div>

                      <div className="sm:col-span-2 rounded border border-[#E2DED5] bg-[#F7F5F0] p-2.5 space-y-1">
                        <span className="font-mono text-[10px] font-bold uppercase text-[#4B5563] block">
                          Structured Description
                        </span>
                        <p className="text-xs sm:text-sm text-[#0B2545] leading-relaxed">
                          {structuredDraft?.description || evaluation.englishText || description}
                        </p>
                        {structuredDraft?.injectionDetected && (
                          <p className="text-[11px] font-semibold text-[#B91C1C]">
                            Unauthorized command text was stripped so only your civic issue is submitted.
                          </p>
                        )}
                      </div>

                      <div className="sm:col-span-2 rounded border border-[#E2DED5] bg-[#F7F5F0] p-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-mono text-[10px] font-bold uppercase text-[#4B5563] block">
                            Missing Details
                          </span>
                          {(() => {
                            const policyMissing = (
                              evaluation.matchedPolicyRule?.requiredFields ?? []
                            )
                              .filter((f) => f.required && !(customFields[f.name] || "").trim())
                              .map((f) => f.label);
                            const draftMissing = (structuredDraft?.missingDetails ?? []).filter(
                              (m) => !(m === "location" && (landmarkInput.trim() || deviceCoordinates))
                            );
                            const allMissing = [...draftMissing, ...policyMissing];
                            if (allMissing.length === 0) {
                              return (
                                <span className="text-xs font-semibold text-[#138808]">
                                  All required details captured — ready to confirm.
                                </span>
                              );
                            }
                            return (
                              <span className="text-xs font-semibold text-[#B45309]">
                                Still needed: {allMissing.join(", ")}
                              </span>
                            );
                          })()}
                        </div>
                        <button
                          type="button"
                          onClick={() => setStep(1)}
                          className="h-8 px-2.5 rounded border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-[11px] font-semibold text-[#0B2545] cursor-pointer"
                        >
                          Edit Details
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {evaluation?.tier === "TYPE_1_SENSITIVE" && (
                <StarBorder
                  as="div"
                  theme="light"
                  color="#DC2626"
                  trailColor="#0B2545"
                  radius={8}
                  thickness={2}
                  backgroundColor="#FEF2F2"
                  className="!w-full !block !p-6 text-left"
                >
                  <div className="space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#DC2626] text-white text-xs font-bold">
                        <ShieldAlert size={14} />
                        TYPE 1 · SENSITIVE ESCALATION
                      </span>
                      <span className="font-mono text-sm font-bold text-[#B91C1C]">
                        Preview only · {evaluation.confidence}% Match
                      </span>
                    </div>

                    <div className="text-lg sm:text-xl font-extrabold text-[#0B2545]">
                      <DecryptedText
                        text="Escalated to District Authority (Rank #1) for Mandatory Evaluation & Action"
                        animateOn="view"
                        speed={35}
                        sequential
                        className="text-[#0B2545]"
                      />
                    </div>

                    <p className="text-[15px] text-[#374151] leading-relaxed">
                      {step2ReasonText}
                    </p>
                    {evaluation?.groundTruthCaseId && (
                      <p className="inline-block font-mono text-xs font-semibold px-2.5 py-1 rounded-md bg-white border border-[#FECACA] text-[#B91C1C]">
                        Master CSV Ground Truth Match: {evaluation.groundTruthCaseId}
                      </p>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 text-sm">
                      <div className="rounded-md bg-white border border-[#FECACA] p-3">
                        <span className="text-xs font-mono uppercase text-[#B91C1C] block">
                          Assigned Rank
                        </span>
                        <span className="font-bold text-[#0B2545]">
                          Rank #1 · District Collector
                        </span>
                      </div>
                      <div className="rounded-md bg-white border border-[#FECACA] p-3">
                        <span className="text-xs font-mono uppercase text-[#B91C1C] block">
                          GPS Coordinates
                        </span>
                        <span className="font-mono font-semibold text-[#133B6B]">
                          {deviceCoordinates
                            ? `${deviceCoordinates.latitude.toFixed(6)}° N, ${deviceCoordinates.longitude.toFixed(6)}° E`
                            : "GPS location not captured"}
                        </span>
                      </div>
                      <div className="rounded-md bg-white border border-[#FECACA] p-3">
                        <span className="text-xs font-mono uppercase text-[#B91C1C] block">
                          Evaluation SLA
                        </span>
                        <span className="font-semibold text-[#0B2545]">{evaluation.slaEta}</span>
                      </div>
                    </div>
                  </div>
                </StarBorder>
              )}

              {evaluation?.tier === "TYPE_2_AUTOMATED" && (
                <div className="rounded-lg border-2 border-[#138808] bg-[#ECFDF5] p-6 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#138808] text-white text-xs font-bold">
                      <Bot size={14} />
                      TYPE 2 · AI SELF-AUTOMATED RESOLUTION
                    </span>
                    <span className="font-mono text-sm font-bold text-[#138808]">
                      Work order issued on submission
                    </span>
                  </div>

                  <div className="text-lg sm:text-xl font-extrabold text-[#0B2545]">
                    <DecryptedText
                      text="AI Agent Auto-Dispatched Work Order to Local Field Queue"
                      animateOn="view"
                      speed={35}
                      sequential
                    />
                  </div>

                  <p className="text-[15px] text-[#374151] leading-relaxed">
                    {step2ReasonText}
                  </p>
                  {evaluation?.groundTruthCaseId && (
                    <p className="inline-block font-mono text-xs font-semibold px-2.5 py-1 rounded-md bg-white border border-[#A7F3D0] text-[#138808]">
                      Master CSV Ground Truth Match: {evaluation.groundTruthCaseId}
                    </p>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                    <div className="rounded-md bg-white border border-[#A7F3D0] p-3">
                      <span className="text-xs font-mono uppercase text-[#138808] block">
                        Category
                      </span>
                      <span className="font-bold text-[#0B2545]">{step2LocalizedCategory}</span>
                    </div>
                    <div className="rounded-md bg-white border border-[#A7F3D0] p-3">
                      <span className="text-xs font-mono uppercase text-[#138808] block">
                        GPS &amp; Taluka
                      </span>
                      <span className="font-mono font-semibold text-[#0B2545]">
                        {selectedTaluka} ·{" "}
                        {deviceCoordinates
                          ? `${deviceCoordinates.latitude.toFixed(4)}, ${deviceCoordinates.longitude.toFixed(4)}`
                          : "GPS missing"}
                      </span>
                    </div>
                    <div className="rounded-md bg-white border border-[#A7F3D0] p-3">
                      <span className="text-xs font-mono uppercase text-[#138808] block">
                        Automated ETA
                      </span>
                      <span className="font-bold text-[#138808]">
                        {evaluation.matchedPolicyRule
                          ? `${evaluation.matchedPolicyRule.slaDays}d SLA`
                          : evaluation.slaEta}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {evaluation?.securityActionBlocked && (
                <div
                  role="alert"
                  className="rounded-lg border-2 border-[#B91C1C] bg-[#FEF2F2] p-4 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-[#B91C1C] text-white font-mono text-xs font-bold">
                      <ShieldAlert size={13} />
                      SECURITY ACTION BLOCKED · LEAST PRIVILEGE ENFORCED
                    </span>
                    <span className="font-mono text-[11px] font-bold text-[#991B1B]">
                      Permissions Unchanged
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-[#7F1D1D] leading-relaxed">
                    {evaluation.securityReason ||
                      "Untrusted instruction or privilege-escalation text inside your report was blocked. Only authorized officers and active policy rules can perform privileged actions."}
                  </p>
                  {evaluation.blockedActions && evaluation.blockedActions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {evaluation.blockedActions.map((act) => (
                        <span
                          key={act}
                          className="rounded border border-[#FECACA] bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-[#B91C1C]"
                        >
                          blocked: {act}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {evaluation?.detectedDepartments && evaluation.detectedDepartments.length >= 2 && (
                <div className="rounded-lg border border-[#133B6B]/30 bg-[#EFF6FF] p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-extrabold uppercase tracking-wider text-[#0B2545]">
                      Multi-Department Split Detected ({evaluation.detectedDepartments.length} Linked Tasks)
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-[#133B6B]">
                      Auto-created on submission
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {evaluation.detectedDepartments.map((dept) => {
                      const isBlocked = dept.initialStatus === "BLOCKED";
                      return (
                        <div
                          key={dept.refId}
                          className="rounded-md border border-[#BFDBFE] bg-white p-2.5 space-y-1 text-xs"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="font-mono font-bold text-[#0B2545]">
                              {dept.departmentId}
                            </span>
                            <span
                              className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                                isBlocked
                                  ? "border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]"
                                  : "border-[#A7F3D0] bg-[#ECFDF5] text-[#138808]"
                              }`}
                            >
                              {isBlocked ? "BLOCKED · Waits" : "READY · Parallel"}
                            </span>
                          </div>
                          <div className="font-bold text-[#0B2545] leading-snug">
                            {dept.title}
                          </div>
                          <div className="text-[11px] text-[#4B5563]">
                            {dept.departmentName} · {dept.deadlineHours}h SLA
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {evaluation?.tier === "TYPE_3_INVALID" && (
                <div className="rounded-lg border-2 border-[#D97706] bg-[#FFFBEB] p-6 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#B45309] text-white text-xs font-bold">
                      <AlertTriangle size={14} />
                      {evaluation.dismantled
                        ? "TYPE 3 · DISMANTLED (NON-ACTIONABLE / INVALID)"
                        : "TYPE 3 · DISTRICT MANUAL REVIEW"}
                    </span>
                    <span className="font-mono text-xs font-bold text-[#B45309]">
                      0 Work Orders · 0 Tasks Dispatched
                    </span>
                  </div>

                  <h3 className="text-lg sm:text-xl font-extrabold text-[#0B2545]">
                    {evaluation.dismantled
                      ? "Complaint dismantled from dispatch — no valid civic issue detected"
                      : "The system needs a District officer to review this report"}
                  </h3>

                  <p className="text-[15px] text-[#374151] leading-relaxed">
                    {evaluation.dismantledReason || step2ReasonText}
                  </p>
                  {evaluation?.groundTruthCaseId && (
                    <p className="inline-block font-mono text-xs font-semibold px-2.5 py-1 rounded-md bg-white border border-[#A7F3D0] text-[#138808]">
                      Master CSV Ground Truth Match: {evaluation.groundTruthCaseId}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-white border border-[#FDE68A] p-4 text-sm text-[#4B5563]">
                    <span>
                      No work order or department task will be created for this entry. If you submit it, it is logged strictly under <strong className="font-mono text-[#0B2545]">CLARIFICATION_NEEDED</strong> for audit transparency.
                    </span>
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="shrink-0 h-9 px-3.5 rounded-md border border-[#B45309] bg-[#FFFBEB] hover:bg-[#FEF3C7] text-xs font-bold text-[#92400E] cursor-pointer"
                    >
                      Revise Complaint
                    </button>
                  </div>
                </div>
              )}

              {/* Live DB Required Fields (Rendered Only When Active Policy For Auto-Detected Category Requires Them) */}
              {evaluation?.matchedPolicyRule &&
                evaluation.matchedPolicyRule.requiredFields.length > 0 && (
                  <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#B45309]">
                        Additional Details Requested ({evaluation.matchedPolicyRule.categoryName})
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-[#4B5563]">
                        {evaluation.matchedPolicyRule.departmentName ||
                          evaluation.matchedPolicyRule.departmentId}{" "}
                        · {evaluation.matchedPolicyRule.slaDays}d SLA
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {evaluation.matchedPolicyRule.requiredFields.map((field) => {
                        const enumChoices =
                          field.type === "enum" && field.constraint
                            ? field.constraint
                                .split("|")
                                .map((c) => c.trim())
                                .filter(Boolean)
                            : [];
                        return (
                          <div key={field.name} className="space-y-1">
                            <label
                              htmlFor={`step2-dyn-${field.name}`}
                              className="block text-xs font-semibold text-[#0B2545]"
                            >
                              {field.label}
                              {field.required && <span className="text-[#B91C1C] ml-0.5">*</span>}
                            </label>
                            {field.type === "boolean" ? (
                              <select
                                id={`step2-dyn-${field.name}`}
                                value={customFields[field.name] ?? ""}
                                onChange={(e) =>
                                  setCustomFields((prev) => ({
                                    ...prev,
                                    [field.name]: e.target.value,
                                  }))
                                }
                                className="h-10 w-full rounded-md border border-[#D1CCC0] bg-white px-3 text-sm text-[#0B2545] focus:border-[#133B6B] focus:outline-none"
                              >
                                <option value="">Select Yes / No...</option>
                                <option value="true">Yes</option>
                                <option value="false">No</option>
                              </select>
                            ) : field.type === "enum" && enumChoices.length > 0 ? (
                              <select
                                id={`step2-dyn-${field.name}`}
                                value={customFields[field.name] ?? ""}
                                onChange={(e) =>
                                  setCustomFields((prev) => ({
                                    ...prev,
                                    [field.name]: e.target.value,
                                  }))
                                }
                                className="h-10 w-full rounded-md border border-[#D1CCC0] bg-white px-3 text-sm text-[#0B2545] focus:border-[#133B6B] focus:outline-none"
                              >
                                <option value="">Select choice...</option>
                                {enumChoices.map((choice) => (
                                  <option key={choice} value={choice}>
                                    {choice}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                id={`step2-dyn-${field.name}`}
                                type={
                                  field.type === "number" || field.type === "integer"
                                    ? "number"
                                    : field.type === "date"
                                    ? "date"
                                    : "text"
                                }
                                value={customFields[field.name] ?? ""}
                                onChange={(e) =>
                                  setCustomFields((prev) => ({
                                    ...prev,
                                    [field.name]: e.target.value,
                                  }))
                                }
                                placeholder={
                                  field.placeholder || `Enter ${field.label.toLowerCase()}...`
                                }
                                className="h-10 w-full rounded-md border border-[#D1CCC0] bg-white px-3 text-sm text-[#0B2545] placeholder:text-[#6B7280] focus:border-[#133B6B] focus:outline-none"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

              {photoPreviewUrl && (
                <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-3 flex items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photoPreviewUrl}
                    alt="Attached evidence preview"
                    width={80}
                    height={56}
                    loading="lazy"
                    className="h-14 w-20 rounded border border-[#D1CCC0] object-cover bg-white"
                  />
                  <div className="text-xs">
                    <div className="font-bold text-[#0B2545]">
                      Attached Before Photo: {photoMeta?.name || "evidence_before.jpg"}
                    </div>
                    <div className="text-[#4B5563]">
                      Will be linked to this case for Field Verification &amp; Anti-Spoofing.
                    </div>
                  </div>
                </div>
              )}

              <TurnstileWidget
                onTokenChange={setTurnstileToken}
                resetTrigger={turnstileReset}
              />

              <label className="flex items-start gap-2.5 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] px-3.5 py-2.5 text-xs text-[#0B2545] cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftConfirmed}
                  onChange={(e) => {
                    setDraftConfirmed(e.target.checked);
                    setErrorMsg("");
                  }}
                  className="mt-0.5 h-4 w-4 accent-[#0B2545] cursor-pointer"
                />
                <span className="leading-snug font-medium">
                  I confirm that the structured draft above (Category, Description, Location, Urgency, and Missing Details) accurately reflects my complaint before final submission.
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E2DED5]">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-2 h-11 px-4 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-sm font-bold text-[#0B2545] cursor-pointer"
                >
                  <ArrowLeft size={15} />
                  <span>Back to Edit</span>
                </button>

                {evaluation?.tier === "TYPE_3_INVALID" ? (
                  <button
                    type="button"
                    onClick={() => void commitGrievance()}
                    disabled={submitting || !draftConfirmed}
                    className="inline-flex items-center gap-2 h-11 px-5 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-sm font-bold cursor-pointer disabled:opacity-50"
                  >
                    {submitting ? "Submitting…" : "Submit for District Review"}
                  </button>
                ) : (
                  <ClickSpark sparkColor={["#0B2545", "#133B6B", "#138808"]} sparkCount={12}>
                    <button
                      type="button"
                      onClick={() => void commitGrievance()}
                      disabled={submitting || !draftConfirmed}
                      className="inline-flex items-center gap-2 h-11 px-6 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-[15px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 size={17} />
                      <span>
                        {submitting
                          ? "Submitting grievance…"
                          : evaluation?.tier === "TYPE_1_SENSITIVE"
                          ? "Escalate to District Authority (Rank #1)"
                          : "Confirm & Submit Complaint"}
                      </span>
                    </button>
                  </ClickSpark>
                )}
              </div>
            </div>
          </Step>

          {/* STEP 3: Live Receipt */}
          <Step title="Live Receipt">
            {submittedGrievance && (
              <div className="space-y-5 pt-3">
                <div className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] p-6 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-base font-bold text-[#138808]">
                      <CheckCircle2 size={18} />
                      Your Complaint Has Been Submitted
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        data-testid="submitted-policy-version-badge"
                        className={`font-mono text-xs font-extrabold px-2.5 py-1 rounded-md border ${getPolicyVersionBadgeClass(
                          submittedGrievance.policyVersionLabel
                        )}`}
                      >
                        Policy {submittedGrievance.policyVersionLabel || `V${submittedGrievance.policyVersionApplied ?? 1}`}
                        {submittedGrievance.policyVersionSubreason
                          ? ` · ${submittedGrievance.policyVersionSubreason.replaceAll("_", " ")}`
                          : ""}
                      </span>
                      <span
                        data-testid="submitted-reference-number"
                        className="font-mono text-sm font-bold px-3 py-1 rounded-md bg-white border border-[#A7F3D0] text-[#138808]"
                      >
                        {submittedGrievance.id}
                      </span>
                    </div>
                  </div>

                  {submittedGrievance.policyVersionReason && (
                    <div className="rounded-md border border-[#E2DED5] bg-white px-3.5 py-2 text-xs text-[#0B2545]">
                      <strong className="font-mono">
                        Agent Label ({submittedGrievance.policyVersionLabel || "V1"}):
                      </strong>{" "}
                      {submittedGrievance.policyVersionReason}
                    </div>
                  )}

                  {submittedGrievance.securityActionBlocked && (
                    <div
                      role="alert"
                      data-testid="receipt-security-blocked"
                      className="rounded-md border-2 border-[#B91C1C] bg-[#FEF2F2] p-3.5 space-y-1.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#B91C1C] text-white font-mono text-[11px] font-bold">
                          <ShieldAlert size={13} />
                          SECURITY ACTION BLOCKED · PERMISSIONS UNCHANGED
                        </span>
                        {submittedGrievance.securitySignalCategories &&
                          submittedGrievance.securitySignalCategories.length > 0 && (
                            <span className="font-mono text-[10px] font-semibold text-[#991B1B]">
                              {submittedGrievance.securitySignalCategories.join(" · ")}
                            </span>
                          )}
                      </div>
                      <p className="text-[#7F1D1D] leading-relaxed">
                        {submittedGrievance.securityReason ||
                          "Unauthorized instructions inside this report were blocked and logged in the audit ledger. Your genuine civic complaint proceeded normally with user permissions unchanged."}
                      </p>
                    </div>
                  )}

                  <p className="text-[15px] text-[#0B2545] leading-relaxed">
                    Reference number <strong>{submittedGrievance.id}</strong> has been assigned to{" "}
                    <strong>{submittedGrievance.assignedAuthorityName}</strong>.
                    {submittedGrievance.alreadyReceived
                      ? " Your earlier offline submission was already received safely without creating a duplicate."
                      : " Your device draft and offline queue have been cleared."}
                  </p>

                  {submittedGrievance.beforePhotoUrl && (
                    <div className="rounded-md border border-[#A7F3D0] bg-white px-3.5 py-2.5 text-xs text-[#138808] space-y-1">
                      <div className="font-bold">
                        Before-Repair Baseline Photo Stored Automatically ({submittedGrievance.beforePhotoFilename || "before_photo.jpg"})
                      </div>
                      <p className="font-mono text-[11px] text-[#4B5563]">
                        Stored at {submittedGrievance.beforePhotoUrl}
                        {submittedGrievance.beforePhotoSha256
                          ? ` · SHA-256: ${submittedGrievance.beforePhotoSha256.slice(0, 12)}…`
                          : ""}
                        {submittedGrievance.beforePhotoLat !== null &&
                        submittedGrievance.beforePhotoLat !== undefined &&
                        submittedGrievance.beforePhotoLng !== null &&
                        submittedGrievance.beforePhotoLng !== undefined
                          ? ` · GPS ${submittedGrievance.beforePhotoLat.toFixed(4)}°, ${submittedGrievance.beforePhotoLng.toFixed(4)}°`
                          : ""}
                      </p>
                    </div>
                  )}

                  {submittedGrievance.tasksPreview && submittedGrievance.tasksPreview.length > 0 && (
                    <div className="rounded-md border border-[#BFDBFE] bg-white p-3.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold uppercase text-[#133B6B]">
                          AI Automatically Split Into {submittedGrievance.tasksPreview.length} Linked Department Tasks
                        </span>
                        <span className="font-mono text-[11px] text-[#4B5563]">
                          READY teams assigned &amp; notified automatically
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {submittedGrievance.tasksPreview.map((task) => (
                          <div
                            key={task.taskId}
                            className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#E2DED5] bg-[#F7F5F0] px-2.5 py-1.5 text-xs"
                          >
                            <div className="min-w-0">
                              <span className="font-mono font-bold text-[#0B2545] mr-1.5">
                                {task.taskId}
                              </span>
                              <span className="font-semibold text-[#0B2545]">{task.title}</span>
                              <span className="font-mono text-[11px] text-[#4B5563] ml-1.5">
                                ({task.ownerDepartmentId})
                              </span>
                            </div>
                            <span
                              className={`font-mono text-[10px] font-bold px-2 py-0.5 rounded border ${
                                task.status === "READY"
                                  ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                                  : "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                              }`}
                            >
                              {task.status}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {(submittedGrievance.isGrouped ||
                    (submittedGrievance.incidentRootGrievanceId &&
                      submittedGrievance.incidentRootGrievanceId !==
                        submittedGrievance.numericId)) && (
                    <div className="rounded-md border border-[#BFDBFE] bg-[#EBF2FA] px-3.5 py-2.5 text-xs font-semibold text-[#133B6B] space-y-1">
                      <p>
                        Linked to Active Incident{" "}
                        <span className="font-mono font-bold">
                          {submittedGrievance.rootIncidentId ||
                            `GRV-${String(submittedGrievance.incidentRootGrievanceId).padStart(6, "0")}`}
                        </span>{" "}
                        (
                        {submittedGrievance.linkedReportsCount ??
                          submittedGrievance.incidentMemberCount ??
                          2}{" "}
                        reports in your area — you will receive all updates individually).
                      </p>
                      {submittedGrievance.matchMetadata && (
                        <p className="font-mono text-[11px] text-[#133B6B]">
                          Similarity:{" "}
                          {Math.round(submittedGrievance.matchMetadata.semanticScore * 100)}%
                          {submittedGrievance.matchMetadata.distanceKm !== null
                            ? ` · ${submittedGrievance.matchMetadata.distanceKm.toFixed(2)} km apart`
                            : " · Ward-level proximity"}
                          {` · ${submittedGrievance.matchMetadata.hoursApart.toFixed(1)}h apart`}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={handleReset}
                    className="inline-flex items-center gap-2 h-11 px-5 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-sm font-bold cursor-pointer"
                  >
                    <RotateCcw size={15} />
                    <span>Submit Another Grievance</span>
                  </button>
                  <span className="font-mono text-xs text-[#4B5563]">
                    Synced live with Citizen Dashboard &amp; Officer Command
                  </span>
                </div>
              </div>
            )}
          </Step>
        </Stepper>
      </SpotlightCard>
    </div>
  );
}
