"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bot,
  CheckCircle2,
  Layers,
  MapPin,
  Mic,
  MicOff,
  RotateCcw,
  ShieldAlert,
  Volume2,
} from "lucide-react";

import Stepper, { Step } from "@/components/Stepper";
import SpotlightCard from "@/components/SpotlightCard";
import StarBorder from "@/components/StarBorder";
import DecryptedText from "@/components/DecryptedText";
import ClickSpark from "@/components/ClickSpark";
import { useLanguage } from "@/components/LanguageContext";
import api, { extractApiError } from "@/lib/api";
import { fetchActivePolicy, mapEvaluationFromApi, submitGrievance } from "@/lib/grievance-api";
import {
  DEMO_PRESETS,
  type ActivePolicyResponse,
  type CategoryPolicyRuleItem,
  type PolicyFieldSchema,
  type SimulatedGrievance,
  type TriageEvaluationResult,
} from "@/lib/grievance-store";

interface GrievanceFormProps {
  onSubmitted?: (grievance: SimulatedGrievance) => void;
  defaultDescription?: string;
  defaultSource?: "Web Portal" | "Voice Dictation";
}

interface SpeechRecognitionAlternative {
  transcript: string;
}

interface SpeechRecognitionResult {
  0: SpeechRecognitionAlternative;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResult>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SpeechWindow {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
}

const QUICK_CHIPS = [
  "Streetlights on Shivaji Nagar ramp have been dark for 3 nights.",
  "Garbage van skipped Taroda Naka Lane 4 this week.",
  "Water contamination smell in Ward 14 municipal drinking tap.",
  "Hospital ICU backup oxygen alarm ringing with no duty doctor.",
];

export default function GrievanceForm({
  onSubmitted,
  defaultDescription = "",
  defaultSource = "Web Portal",
}: GrievanceFormProps) {
  const { locale } = useLanguage();
  const [step, setStep] = useState<number>(1);
  const [description, setDescription] = useState(defaultDescription);
  const [deviceCoordinates, setDeviceCoordinates] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [locationError, setLocationError] = useState("");
  const [locating, setLocating] = useState(false);
  const [sourceMode, setSourceMode] = useState<"Web Portal" | "Voice Dictation">(defaultSource);
  const [evaluation, setEvaluation] = useState<TriageEvaluationResult | null>(null);
  const [submittedGrievance, setSubmittedGrievance] = useState<SimulatedGrievance | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [evaluating, setEvaluating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [activePolicy, setActivePolicy] = useState<ActivePolicyResponse | null>(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>("");
  const [selectedTaluka, setSelectedTaluka] = useState<string>("Nanded");
  const [customFields, setCustomFields] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    fetchActivePolicy()
      .then((data) => {
        if (active) setActivePolicy(data);
      })
      .catch(() => {
        // Live policy fetch falls back silently when backend is waking up.
      });
    return () => {
      active = false;
    };
  }, []);

  const matchedEvalRule = useMemo<CategoryPolicyRuleItem | null>(() => {
    const rules = activePolicy?.rules ?? [];
    if (selectedCategoryId) {
      const explicit = rules.find((r) => r.categoryId === selectedCategoryId);
      if (explicit) return explicit;
    }
    const evalCat = (evaluation?.category || "").trim().toLowerCase();
    if (!evalCat) return null;
    const sorted = [...rules].sort((a, b) => b.policyVersion - a.policyVersion);
    return (
      sorted.find((r) => r.categoryName.toLowerCase() === evalCat) ||
      sorted.find(
        (r) =>
          evalCat.includes(r.categoryName.toLowerCase()) ||
          r.categoryName.toLowerCase().includes(evalCat) ||
          (evalCat.includes("road") && r.categoryName.toLowerCase().includes("road")) ||
          (evalCat.includes("sanitation") && r.categoryName.toLowerCase().includes("sanitation")) ||
          (evalCat.includes("street") && r.categoryName.toLowerCase().includes("street"))
      ) ||
      null
    );
  }, [activePolicy, selectedCategoryId, evaluation]);

  const dynamicSchemaFields = useMemo(() => {
    const rules = activePolicy?.rules ?? [];
    if (selectedCategoryId) {
      const rule = rules.find((r) => r.categoryId === selectedCategoryId);
      return (rule?.requiredFields ?? []).map((field) => ({
        ...field,
        ruleCategory: rule?.categoryName || rule?.categoryId || "",
        ruleVersion: rule?.policyVersion ?? activePolicy?.activeVersion ?? 1,
      }));
    }
    const seen = new Map<
      string,
      PolicyFieldSchema & { ruleCategory: string; ruleVersion: number }
    >();
    const sorted = [...rules].sort((a, b) => b.policyVersion - a.policyVersion);
    for (const rule of sorted) {
      for (const field of rule.requiredFields || []) {
        if (!seen.has(field.name)) {
          seen.set(field.name, {
            ...field,
            ruleCategory: rule.categoryName,
            ruleVersion: rule.policyVersion,
          });
        }
      }
    }
    return Array.from(seen.values());
  }, [activePolicy, selectedCategoryId]);

  const [listening, setListening] = useState(false);
  const voiceSupported = useSyncExternalStore(
    () => () => {},
    () => {
      const win = window as unknown as SpeechWindow;
      return Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
    },
    () => false
  );
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const lastClassifiedRef = useRef<{ text: string; result: TriageEvaluationResult } | null>(null);

  const handleUseCurrentLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocationError("This browser does not support device location. Try a current version of Chrome or Edge.");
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

  const handleVoiceToggle = () => {
    if (typeof window === "undefined") return;
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const win = window as unknown as SpeechWindow;
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      setSourceMode("Voice Dictation");
      setDescription((prev) =>
        prev
          ? prev
          : "Drinking water pipeline near Vazirabad Main Chowk is leaking sewage smell since morning."
      );
      return;
    }

    const rec = new SpeechRec();
    rec.lang = locale === "hi" ? "hi-IN" : locale === "mr" ? "mr-IN" : "en-IN";
    rec.interimResults = false;
    rec.onresult = (event: SpeechRecognitionEventLike) => {
      const transcript = event.results?.[0]?.[0]?.transcript || "";
      if (transcript) {
        setSourceMode("Voice Dictation");
        setDescription((prev) => (prev ? `${prev.trim()} ${transcript}` : transcript));
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const applyDemoPreset = (presetId: string) => {
    const preset = DEMO_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setDescription(preset.description);
    setDeviceCoordinates(null);
    setLocationError("");
    setSourceMode("Web Portal");
    setErrorMsg("");
    setEvaluation(null);
    setSubmittedGrievance(null);
    setStep(1);
  };

  const handleRunTriage = async () => {
    if (evaluating) return;
    const trimmed = description.trim();
    if (!trimmed) {
      setErrorMsg("Please describe your grievance or select one of the quick demo presets above.");
      return;
    }
    if (!deviceCoordinates) {
      setErrorMsg("Use My Current Location to capture your GPS location before running AI triage.");
      return;
    }
    if (lastClassifiedRef.current?.text === trimmed) {
      setErrorMsg("");
      setEvaluation(lastClassifiedRef.current.result);
      setStep(2);
      return;
    }
    setErrorMsg("");
    setEvaluating(true);

    try {
      const { data } = await api.post("/ai/classify", { text: trimmed });
      const mapped = mapEvaluationFromApi(data);
      lastClassifiedRef.current = { text: trimmed, result: mapped };
      setEvaluation(mapped);
      setStep(2);
    } catch (requestError) {
      setErrorMsg(extractApiError(requestError, "AI triage could not reach the server. Please try again."));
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
    const ruleFields = matchedEvalRule?.requiredFields ?? [];
    for (const field of ruleFields) {
      if (field.required && !(customFields[field.name] || "").trim()) {
        setErrorMsg(`Please provide required Policy V${matchedEvalRule?.policyVersion ?? activePolicy?.activeVersion ?? 1} field: ${field.label}.`);
        return;
      }
    }
    const nonEmptyCustomFields: Record<string, unknown> = {};
    const fieldTypeMap = new Map<string, string>();
    for (const f of dynamicSchemaFields) {
      fieldTypeMap.set(f.name, f.type);
    }
    for (const f of ruleFields) {
      fieldTypeMap.set(f.name, f.type);
    }
    for (const [k, rawVal] of Object.entries(customFields)) {
      const trimmed = rawVal.trim();
      if (!trimmed) continue;
      const ftype = fieldTypeMap.get(k);
      if (ftype === "integer") {
        const parsed = Number(trimmed);
        if (!Number.isInteger(parsed)) {
          setErrorMsg(`Field '${k}' requires a whole integer.`);
          return;
        }
        nonEmptyCustomFields[k] = parsed;
      } else if (ftype === "boolean") {
        nonEmptyCustomFields[k] = trimmed === "true";
      } else {
        nonEmptyCustomFields[k] = trimmed;
      }
    }
    setSubmitting(true);
    setErrorMsg("");
    try {
      const record = await submitGrievance({
        description: description.trim(),
        ward: selectedTaluka || "Nanded",
        taluka: selectedTaluka || "Nanded",
        landmark:
          typeof nonEmptyCustomFields.nearest_landmark === "string"
            ? nonEmptyCustomFields.nearest_landmark
            : typeof nonEmptyCustomFields.landmark === "string"
            ? nonEmptyCustomFields.landmark
            : `GPS coordinates ${deviceCoordinates.latitude.toFixed(6)}, ${deviceCoordinates.longitude.toFixed(6)}`,
        pin_code: "",
        latitude: deviceCoordinates.latitude,
        longitude: deviceCoordinates.longitude,
        source: sourceMode,
        language: locale,
        category_id: selectedCategoryId || matchedEvalRule?.categoryId || undefined,
        custom_fields: Object.keys(nonEmptyCustomFields).length > 0 ? nonEmptyCustomFields : undefined,
      });
      setSubmittedGrievance(record);
      onSubmitted?.(record);
      setStep(3);
    } catch (requestError) {
      setErrorMsg(extractApiError(requestError, "Could not submit the grievance. Please sign in and retry."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = () => {
    setDescription("");
    setEvaluation(null);
    setSubmittedGrievance(null);
    setErrorMsg("");
    setDeviceCoordinates(null);
    setLocationError("");
    setSourceMode("Web Portal");
    setSelectedCategoryId("");
    setCustomFields({});
    setStep(1);
  };

  return (
    <div className="space-y-4">
      {/* Rectangular Demo Preset Switcher */}
      <div className="rounded-lg bg-[#EFECE6] border border-[#E2DED5] p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
          <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#0B2545]">
            1-Click Demo Presets · Test All 3 Triage Outcomes
          </span>
          <span className="font-mono text-xs text-[#4B5563]">
            Syncs live with Officer Command
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {DEMO_PRESETS.map((preset) => {
            const borderTone =
              preset.tierHint === "TYPE_1_SENSITIVE"
                ? "border-[#FECACA] bg-[#FEF2F2] hover:border-[#DC2626] text-[#B91C1C]"
                : preset.tierHint === "TYPE_2_AUTOMATED"
                ? "border-[#A7F3D0] bg-[#ECFDF5] hover:border-[#059669] text-[#047857]"
                : "border-[#FDE68A] bg-[#FFFBEB] hover:border-[#D97706] text-[#B45309]";

            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyDemoPreset(preset.id)}
                className={`text-left px-4 py-3 rounded-md border transition-colors cursor-pointer ${borderTone}`}
              >
                <div className="font-mono text-xs font-bold uppercase tracking-wider opacity-85">
                  {preset.badge}
                </div>
                <div className="text-[15px] font-bold mt-0.5">{preset.label}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Stepper Panel inside SpotlightCard */}
      <SpotlightCard
        theme="light"
        spotlightColor="#1D4ED8"
        intensity={0.05}
        borderGlow={0.2}
        className="!rounded-lg !p-6 sm:!p-8 border border-[#E2DED5] !bg-white !shadow-xs"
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
          <Step title="Describe & Locate">
            <div className="space-y-5 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="grievance-input"
                  className="text-xs font-mono font-bold uppercase tracking-wider text-[#0B2545]"
                >
                  Complaint Description ({locale.toUpperCase()})
                </label>

                <button
                  type="button"
                  onClick={handleVoiceToggle}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-sm font-semibold border transition-colors cursor-pointer ${
                    listening
                      ? "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                      : "bg-[#F7F5F0] border-[#D1CCC0] text-[#0B2545] hover:border-[#1D4ED8]"
                  }`}
                >
                  {listening ? <MicOff size={15} /> : voiceSupported ? <Mic size={15} /> : <Volume2 size={15} />}
                  <span>
                    {listening
                      ? "Stop Voice"
                      : voiceSupported
                      ? "Voice Dictation"
                      : "Simulate Voice Input"}
                  </span>
                </button>
              </div>

              <textarea
                id="grievance-input"
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe your neighborhood issue, hospital emergency, contamination, streetlight fault, or sanitation delay..."
                className="w-full rounded-md border border-[#D1CCC0] bg-[#F7F5F0] p-4 text-base text-[#0B2545] placeholder:text-[#71717A] focus:border-[#1D4ED8] focus:bg-white focus:outline-none leading-relaxed"
              />

              <div className="flex flex-wrap gap-2">
                {QUICK_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => {
                      setDescription(chip);
                      setErrorMsg("");
                    }}
                    className="text-[13px] px-3 py-1.5 rounded-md bg-[#EFECE6] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] text-[#0B2545] border border-[#E2DED5] transition-colors cursor-pointer"
                  >
                    + {chip.slice(0, 46)}...
                  </button>
                ))}
              </div>

              {activePolicy && activePolicy.rules.length > 0 && (
                <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="policy-category-select"
                      className="inline-flex items-center gap-1.5 text-xs font-mono font-bold uppercase tracking-wider text-[#0B2545]"
                    >
                      <Layers size={13} className="text-[#1D4ED8]" />
                      Category &amp; Live Policy Schema ({activePolicy.versionTag})
                    </label>
                    <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8]">
                      Zero-Restart Live Rules
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <select
                      id="policy-category-select"
                      value={selectedCategoryId}
                      onChange={(e) => {
                        setSelectedCategoryId(e.target.value);
                        setErrorMsg("");
                      }}
                      className="h-10 w-full rounded-md border border-[#D1CCC0] bg-white px-3 text-xs sm:text-sm font-medium text-[#0B2545] focus:border-[#1D4ED8] focus:outline-none"
                    >
                      <option value="">Auto-Detect Category via AI Triage (Recommended)</option>
                      {activePolicy.rules.map((rule) => (
                        <option key={rule.categoryId} value={rule.categoryId}>
                          {rule.categoryId} · {rule.categoryName} ({rule.departmentName || rule.departmentId} · {rule.slaDays}d SLA
                          {rule.requiredFields.length > 0 ? ` · +${rule.requiredFields.length} dynamic field(s)` : ""})
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label="Taluka jurisdiction"
                      value={selectedTaluka}
                      onChange={(e) => setSelectedTaluka(e.target.value)}
                      className="h-10 w-full rounded-md border border-[#D1CCC0] bg-white px-3 text-xs sm:text-sm font-medium text-[#0B2545] focus:border-[#1D4ED8] focus:outline-none"
                    >
                      {["Nanded", "Ardhapur", "Mudkhed", "Bhokar", "Biloli", "Degloor", "Kandhar", "Loha", "Naigaon", "Hadgaon", "Kinwat", "Mahur", "Dharmabad", "Umri", "Himayatnagar", "Mukhed"].map((t) => (
                        <option key={t} value={t}>
                          Taluka: {t}
                        </option>
                      ))}
                    </select>
                  </div>

                  {dynamicSchemaFields.length > 0 && (
                    <div className="space-y-2.5 pt-1 border-t border-[#E2DED5]">
                      <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#B45309] block">
                        Dynamic Policy Fields Required Under {activePolicy.versionTag}
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {dynamicSchemaFields.map((field) => {
                          const enumChoices =
                            field.type === "enum" && field.constraint
                              ? field.constraint.split("|").map((c) => c.trim()).filter(Boolean)
                              : [];
                          return (
                            <div key={field.name} className="space-y-1">
                              <label
                                htmlFor={`dyn-field-${field.name}`}
                                className="block text-xs font-semibold text-[#0B2545]"
                              >
                                {field.label}
                                {field.required && <span className="text-[#B91C1C] ml-0.5">*</span>}
                                <span className="ml-1.5 font-mono text-[10px] font-normal text-[#4B5563]">
                                  ({field.ruleCategory} · V{field.ruleVersion})
                                </span>
                              </label>
                              {field.type === "boolean" ? (
                                <select
                                  id={`dyn-field-${field.name}`}
                                  value={customFields[field.name] ?? ""}
                                  onChange={(e) =>
                                    setCustomFields((prev) => ({
                                      ...prev,
                                      [field.name]: e.target.value,
                                    }))
                                  }
                                  className="h-10 w-full rounded-md border border-[#D1CCC0] bg-white px-3 text-sm text-[#0B2545] focus:border-[#1D4ED8] focus:outline-none"
                                >
                                  <option value="">Select Yes / No...</option>
                                  <option value="true">true (Yes)</option>
                                  <option value="false">false (No)</option>
                                </select>
                              ) : field.type === "enum" && enumChoices.length > 0 ? (
                                <select
                                  id={`dyn-field-${field.name}`}
                                  value={customFields[field.name] ?? ""}
                                  onChange={(e) =>
                                    setCustomFields((prev) => ({
                                      ...prev,
                                      [field.name]: e.target.value,
                                    }))
                                  }
                                  className="h-10 w-full rounded-md border border-[#D1CCC0] bg-white px-3 text-sm text-[#0B2545] focus:border-[#1D4ED8] focus:outline-none"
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
                                  id={`dyn-field-${field.name}`}
                                  type={field.type === "number" || field.type === "integer" ? "number" : field.type === "date" ? "date" : "text"}
                                  value={customFields[field.name] ?? ""}
                                  onChange={(e) =>
                                    setCustomFields((prev) => ({
                                      ...prev,
                                      [field.name]: e.target.value,
                                    }))
                                  }
                                  placeholder={field.placeholder || `Enter ${field.label.toLowerCase()}...`}
                                  className="h-10 w-full rounded-md border border-[#D1CCC0] bg-white px-3 text-sm text-[#0B2545] placeholder:text-[#71717A] focus:border-[#1D4ED8] focus:outline-none"
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-bold text-[#0B2545]">
                    <MapPin size={15} className="text-[#1D4ED8]" />
                    Current Device Location
                  </span>
                  <span className="font-mono text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] px-2.5 py-1 rounded-md">
                    {deviceCoordinates
                      ? `${deviceCoordinates.latitude.toFixed(6)}° N, ${deviceCoordinates.longitude.toFixed(6)}° E`
                      : "GPS location required"}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleUseCurrentLocation}
                  disabled={locating}
                  className="h-11 w-full px-4 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-sm font-semibold text-[#0B2545] disabled:opacity-60"
                >
                  <span className="inline-flex items-center justify-center gap-2">
                    <MapPin size={15} className="text-[#1D4ED8]" />
                    {locating
                      ? "Finding your location…"
                      : deviceCoordinates
                      ? "Refresh Current Location"
                      : "Use My Current Location"}
                  </span>
                </button>
                <p className="text-xs text-[#4B5563]">
                  {deviceCoordinates
                    ? "Your device GPS coordinates will be attached to this grievance."
                    : "Allow location access when your browser asks. You must capture your current location before continuing."}
                </p>
                {locationError && (
                  <div role="alert" className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-sm text-[#B91C1C]">
                    {locationError}
                  </div>
                )}
              </div>

              {errorMsg && (
                <div className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm font-semibold text-[#B91C1C]">
                  {errorMsg}
                </div>
              )}

              {matchedEvalRule && matchedEvalRule.requiredFields.length > 0 && (
                <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#B45309]">
                      Live Policy V{matchedEvalRule.policyVersion} Schema ({matchedEvalRule.categoryName})
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-[#4B5563]">
                      {matchedEvalRule.departmentName || matchedEvalRule.departmentId} · {matchedEvalRule.slaDays}d SLA
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {matchedEvalRule.requiredFields.map((field) => {
                      const enumChoices =
                        field.type === "enum" && field.constraint
                          ? field.constraint.split("|").map((c) => c.trim()).filter(Boolean)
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
                              className="h-10 w-full rounded-md border border-[#D1CCC0] bg-white px-3 text-sm text-[#0B2545] focus:border-[#1D4ED8] focus:outline-none"
                            >
                              <option value="">Select Yes / No...</option>
                              <option value="true">true (Yes)</option>
                              <option value="false">false (No)</option>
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
                              className="h-10 w-full rounded-md border border-[#D1CCC0] bg-white px-3 text-sm text-[#0B2545] focus:border-[#1D4ED8] focus:outline-none"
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
                              type={field.type === "number" || field.type === "integer" ? "number" : field.type === "date" ? "date" : "text"}
                              value={customFields[field.name] ?? ""}
                              onChange={(e) =>
                                setCustomFields((prev) => ({
                                  ...prev,
                                  [field.name]: e.target.value,
                                }))
                              }
                              placeholder={field.placeholder || `Enter ${field.label.toLowerCase()}...`}
                              className="h-10 w-full rounded-md border border-[#D1CCC0] bg-white px-3 text-sm text-[#0B2545] placeholder:text-[#71717A] focus:border-[#1D4ED8] focus:outline-none"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E2DED5]">
                <span className="font-mono text-xs text-[#4B5563]">
                  Source: <strong className="text-[#0B2545]">{sourceMode}</strong>
                </span>
                <ClickSpark sparkColor={["#0B2545", "#1D4ED8", "#059669"]} sparkCount={10}>
                  <button
                    type="button"
                    onClick={handleRunTriage}
                    disabled={evaluating}
                    className="inline-flex items-center gap-2 h-11 px-6 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-[15px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <Bot size={17} />
                    <span>{evaluating ? "Evaluating..." : "Run AI Triage & Classify"}</span>
                    <ArrowRight size={16} />
                  </button>
                </ClickSpark>
              </div>
            </div>
          </Step>

          <Step title="AI Triage Check">
            <div className="space-y-5 pt-3">
              {errorMsg && (
                <div role="alert" className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm font-semibold text-[#B91C1C]">
                  {errorMsg}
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

                    <p className="text-[15px] text-[#4B5563] leading-relaxed">
                      {evaluation.aiReasoning}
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
                        <span className="font-bold text-[#0B2545]">Rank #1 · District Collector</span>
                      </div>
                      <div className="rounded-md bg-white border border-[#FECACA] p-3">
                        <span className="text-xs font-mono uppercase text-[#B91C1C] block">
                          GPS Coordinates
                        </span>
                        <span className="font-mono font-semibold text-[#1D4ED8]">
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
                <div className="rounded-lg border-2 border-[#059669] bg-[#ECFDF5] p-6 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#047857] text-white text-xs font-bold">
                      <Bot size={14} />
                      TYPE 2 · AI SELF-AUTOMATED RESOLUTION
                    </span>
                    <span className="font-mono text-sm font-bold text-[#047857]">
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

                  <p className="text-[15px] text-[#4B5563] leading-relaxed">
                    {evaluation.aiReasoning}
                  </p>
                  {evaluation?.groundTruthCaseId && (
                    <p className="inline-block font-mono text-xs font-semibold px-2.5 py-1 rounded-md bg-white border border-[#A7F3D0] text-[#047857]">
                      Master CSV Ground Truth Match: {evaluation.groundTruthCaseId}
                    </p>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                    <div className="rounded-md bg-white border border-[#A7F3D0] p-3">
                      <span className="text-xs font-mono uppercase text-[#047857] block">
                        Category
                      </span>
                      <span className="font-bold text-[#0B2545]">{evaluation.category}</span>
                    </div>
                    <div className="rounded-md bg-white border border-[#A7F3D0] p-3">
                      <span className="text-xs font-mono uppercase text-[#047857] block">
                          GPS Coordinates
                      </span>
                      <span className="font-mono font-semibold text-[#0B2545]">
                        {deviceCoordinates
                          ? `${deviceCoordinates.latitude.toFixed(6)}, ${deviceCoordinates.longitude.toFixed(6)}`
                          : "GPS location not captured"}
                      </span>
                    </div>
                    <div className="rounded-md bg-white border border-[#A7F3D0] p-3">
                      <span className="text-xs font-mono uppercase text-[#047857] block">
                        Automated ETA
                      </span>
                      <span className="font-bold text-[#047857]">{evaluation.slaEta}</span>
                    </div>
                  </div>
                </div>
              )}

              {evaluation?.tier === "TYPE_3_INVALID" && (
                <div className="rounded-lg border-2 border-[#D97706] bg-[#FFFBEB] p-6 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#B45309] text-white text-xs font-bold">
                      <AlertTriangle size={14} />
                      TYPE 3 · DISTRICT MANUAL REVIEW
                    </span>
                    <span className="font-mono text-xs font-bold text-[#B45309]">
                      No Auto-Rejection
                    </span>
                  </div>

                  <h3 className="text-lg sm:text-xl font-extrabold text-[#0B2545]">
                    The system needs a District officer to review this report
                  </h3>

                  <p className="text-[15px] text-[#4B5563] leading-relaxed">
                    {evaluation.aiReasoning}
                  </p>
                  {evaluation?.groundTruthCaseId && (
                    <p className="inline-block font-mono text-xs font-semibold px-2.5 py-1 rounded-md bg-white border border-[#A7F3D0] text-[#047857]">
                      Master CSV Ground Truth Match: {evaluation.groundTruthCaseId}
                    </p>
                  )}

                  <div className="rounded-md bg-white border border-[#FDE68A] p-4 text-sm text-[#4B5563]">
                    This report stays open in the District queue. An officer can request clarification,
                    assign it to an authority, or take another documented action.
                  </div>
                </div>
              )}

              {matchedEvalRule && matchedEvalRule.requiredFields.length > 0 && (
                <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#B45309]">
                      Live Policy V{matchedEvalRule.policyVersion} Schema ({matchedEvalRule.categoryName})
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-[#4B5563]">
                      {matchedEvalRule.departmentName || matchedEvalRule.departmentId} · {matchedEvalRule.slaDays}d SLA
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {matchedEvalRule.requiredFields.map((field) => {
                      const enumChoices =
                        field.type === "enum" && field.constraint
                          ? field.constraint.split("|").map((c) => c.trim()).filter(Boolean)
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
                              className="h-10 w-full rounded-md border border-[#D1CCC0] bg-white px-3 text-sm text-[#0B2545] focus:border-[#1D4ED8] focus:outline-none"
                            >
                              <option value="">Select Yes / No...</option>
                              <option value="true">true (Yes)</option>
                              <option value="false">false (No)</option>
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
                              className="h-10 w-full rounded-md border border-[#D1CCC0] bg-white px-3 text-sm text-[#0B2545] focus:border-[#1D4ED8] focus:outline-none"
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
                              type={field.type === "number" || field.type === "integer" ? "number" : field.type === "date" ? "date" : "text"}
                              value={customFields[field.name] ?? ""}
                              onChange={(e) =>
                                setCustomFields((prev) => ({
                                  ...prev,
                                  [field.name]: e.target.value,
                                }))
                              }
                              placeholder={field.placeholder || `Enter ${field.label.toLowerCase()}...`}
                              className="h-10 w-full rounded-md border border-[#D1CCC0] bg-white px-3 text-sm text-[#0B2545] placeholder:text-[#71717A] focus:border-[#1D4ED8] focus:outline-none"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E2DED5]">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-2 h-11 px-4 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-sm font-bold text-[#0B2545] cursor-pointer"
                >
                  <ArrowLeft size={15} />
                  Back to Edit
                </button>

                {evaluation?.tier === "TYPE_3_INVALID" ? (
                  <button
                    type="button"
                    onClick={commitGrievance}
                    disabled={submitting}
                    className="inline-flex items-center gap-2 h-11 px-5 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? "Submitting…" : "Submit for District Review"}
                  </button>
                ) : (
                  <ClickSpark sparkColor={["#0B2545", "#1D4ED8", "#059669"]} sparkCount={12}>
                    <button
                      type="button"
                      onClick={commitGrievance}
                      disabled={submitting}
                      className="inline-flex items-center gap-2 h-11 px-6 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-[15px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 size={17} />
                      <span>
                        {submitting
                          ? "Submitting grievance…"
                          : evaluation?.tier === "TYPE_1_SENSITIVE"
                          ? "Escalate to District Authority (Rank #1)"
                          : "Confirm AI Auto-Dispatch"}
                      </span>
                    </button>
                  </ClickSpark>
                )}
              </div>
            </div>
          </Step>

          <Step title="Live Receipt">
            {submittedGrievance && (
              <div className="space-y-5 pt-3">
                <div className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] p-6 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-base font-bold text-[#047857]">
                      <CheckCircle2 size={18} />
                      Grievance Logged in Live System Store
                    </span>
                    <span className="font-mono text-sm font-bold px-3 py-1 rounded-md bg-white border border-[#A7F3D0] text-[#047857]">
                      {submittedGrievance.id}
                    </span>
                  </div>

                  <p className="text-[15px] text-[#0B2545] leading-relaxed">
                    Assigned to{" "}
                    <strong>
                      {submittedGrievance.assignedAuthorityName}
                    </strong>{" "}
                    {submittedGrievance.assignedRank > 0
                      ? `(Rank #${submittedGrievance.assignedRank})`
                      : ""}{" "}
                    at{" "}
                    <span className="font-mono font-semibold text-[#1D4ED8]">
                      {submittedGrievance.latitude.toFixed(4)}° N,{" "}
                      {submittedGrievance.longitude.toFixed(4)}° E
                    </span>
                    . Open <strong>Officer Command</strong> to inspect coordinates or transfer Rank #1 escalations.
                  </p>
                  {(submittedGrievance.isGrouped ||
                    (submittedGrievance.incidentRootGrievanceId &&
                      submittedGrievance.incidentRootGrievanceId !== submittedGrievance.numericId)) && (
                      <div className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 text-xs font-semibold text-[#1D4ED8] space-y-1">
                        <p>
                          Linked to Active Incident{" "}
                          <span className="font-mono font-bold">
                            {submittedGrievance.rootIncidentId ||
                              `GRV-${String(submittedGrievance.incidentRootGrievanceId).padStart(6, "0")}`}
                          </span>{" "}
                          ({submittedGrievance.linkedReportsCount ?? submittedGrievance.incidentMemberCount ?? 2}{" "}
                          reports in your area — you will receive all updates individually).
                        </p>
                        {submittedGrievance.matchMetadata && (
                          <p className="font-mono text-[11px] text-[#1E40AF]">
                            Similarity: {Math.round(submittedGrievance.matchMetadata.semanticScore * 100)}%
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
                    Submit Another Grievance
                  </button>
                  <span className="font-mono text-xs text-[#4B5563]">
                    Tracker updated below automatically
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
