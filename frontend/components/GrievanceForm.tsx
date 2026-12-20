"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bot,
  CheckCircle2,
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
import { mapEvaluationFromApi, submitGrievance } from "@/lib/grievance-api";
import {
  DEMO_PRESETS,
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
    setSubmitting(true);
    setErrorMsg("");
    try {
      const record = await submitGrievance({
        description: description.trim(),
        ward: "Current GPS location",
        landmark: `GPS coordinates ${deviceCoordinates.latitude.toFixed(6)}, ${deviceCoordinates.longitude.toFixed(6)}`,
        pin_code: "",
        latitude: deviceCoordinates.latitude,
        longitude: deviceCoordinates.longitude,
        source: sourceMode,
        language: locale,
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
    setStep(1);
  };

  return (
    <div className="space-y-4">
      {/* Rectangular Demo Preset Switcher */}
      <div className="rounded-lg bg-[#F4F4F5] border border-[#E4E4E7] p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
          <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#18181B]">
            1-Click Demo Presets · Test All 3 Triage Outcomes
          </span>
          <span className="font-mono text-xs text-[#52525B]">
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
        className="!rounded-lg !p-6 sm:!p-8 border border-[#E4E4E7] !bg-white !shadow-xs"
      >
        <Stepper
          step={step}
          onStepChange={(next) => setStep(next)}
          theme="light"
          frame={false}
          width="100%"
          radius={8}
          accentColor="#18181B"
          showFooter={false}
          linear={true}
        >
          <Step title="Describe & Locate">
            <div className="space-y-5 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="grievance-input"
                  className="text-xs font-mono font-bold uppercase tracking-wider text-[#18181B]"
                >
                  Complaint Description ({locale.toUpperCase()})
                </label>

                <button
                  type="button"
                  onClick={handleVoiceToggle}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-sm font-semibold border transition-colors cursor-pointer ${
                    listening
                      ? "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                      : "bg-[#FAFAFA] border-[#D4D4D8] text-[#18181B] hover:border-[#1D4ED8]"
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
                className="w-full rounded-md border border-[#D4D4D8] bg-[#FAFAFA] p-4 text-base text-[#18181B] placeholder:text-[#71717A] focus:border-[#1D4ED8] focus:bg-white focus:outline-none leading-relaxed"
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
                    className="text-[13px] px-3 py-1.5 rounded-md bg-[#F4F4F5] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] text-[#18181B] border border-[#E4E4E7] transition-colors cursor-pointer"
                  >
                    + {chip.slice(0, 46)}...
                  </button>
                ))}
              </div>

              <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-bold text-[#18181B]">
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
                  className="h-11 w-full px-4 rounded-md border border-[#D4D4D8] bg-white hover:bg-[#F4F4F5] text-sm font-semibold text-[#18181B] disabled:opacity-60"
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
                <p className="text-xs text-[#52525B]">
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

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E4E4E7]">
                <span className="font-mono text-xs text-[#52525B]">
                  Source: <strong className="text-[#18181B]">{sourceMode}</strong>
                </span>
                <ClickSpark sparkColor={["#18181B", "#1D4ED8", "#059669"]} sparkCount={10}>
                  <button
                    type="button"
                    onClick={handleRunTriage}
                    disabled={evaluating}
                    className="inline-flex items-center gap-2 h-11 px-6 rounded-md bg-[#18181B] hover:bg-[#27272A] text-white text-[15px] font-bold transition-colors cursor-pointer disabled:opacity-60"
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
                  trailColor="#18181B"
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

                    <div className="text-lg sm:text-xl font-extrabold text-[#18181B]">
                      <DecryptedText
                        text="Escalated to District Authority (Rank #1) for Mandatory Evaluation & Action"
                        animateOn="view"
                        speed={35}
                        sequential
                        className="text-[#18181B]"
                      />
                    </div>

                    <p className="text-[15px] text-[#52525B] leading-relaxed">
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
                        <span className="font-bold text-[#18181B]">Rank #1 · District Collector</span>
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
                        <span className="font-semibold text-[#18181B]">{evaluation.slaEta}</span>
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

                  <div className="text-lg sm:text-xl font-extrabold text-[#18181B]">
                    <DecryptedText
                      text="AI Agent Auto-Dispatched Work Order to Local Field Queue"
                      animateOn="view"
                      speed={35}
                      sequential
                    />
                  </div>

                  <p className="text-[15px] text-[#52525B] leading-relaxed">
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
                      <span className="font-bold text-[#18181B]">{evaluation.category}</span>
                    </div>
                    <div className="rounded-md bg-white border border-[#A7F3D0] p-3">
                      <span className="text-xs font-mono uppercase text-[#047857] block">
                          GPS Coordinates
                      </span>
                      <span className="font-mono font-semibold text-[#18181B]">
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

                  <h3 className="text-lg sm:text-xl font-extrabold text-[#18181B]">
                    The system needs a District officer to review this report
                  </h3>

                  <p className="text-[15px] text-[#52525B] leading-relaxed">
                    {evaluation.aiReasoning}
                  </p>
                  {evaluation?.groundTruthCaseId && (
                    <p className="inline-block font-mono text-xs font-semibold px-2.5 py-1 rounded-md bg-white border border-[#A7F3D0] text-[#047857]">
                      Master CSV Ground Truth Match: {evaluation.groundTruthCaseId}
                    </p>
                  )}

                  <div className="rounded-md bg-white border border-[#FDE68A] p-4 text-sm text-[#52525B]">
                    This report stays open in the District queue. An officer can request clarification,
                    assign it to an authority, or take another documented action.
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E4E4E7]">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-2 h-11 px-4 rounded-md border border-[#D4D4D8] bg-white hover:bg-[#F4F4F5] text-sm font-bold text-[#18181B] cursor-pointer"
                >
                  <ArrowLeft size={15} />
                  Back to Edit
                </button>

                {evaluation?.tier === "TYPE_3_INVALID" ? (
                  <button
                    type="button"
                    onClick={commitGrievance}
                    disabled={submitting}
                    className="inline-flex items-center gap-2 h-11 px-5 rounded-md bg-[#18181B] hover:bg-[#27272A] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? "Submitting…" : "Submit for District Review"}
                  </button>
                ) : (
                  <ClickSpark sparkColor={["#18181B", "#1D4ED8", "#059669"]} sparkCount={12}>
                    <button
                      type="button"
                      onClick={commitGrievance}
                      disabled={submitting}
                      className="inline-flex items-center gap-2 h-11 px-6 rounded-md bg-[#18181B] hover:bg-[#27272A] text-white text-[15px] font-bold transition-colors cursor-pointer disabled:opacity-60"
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

                  <p className="text-[15px] text-[#18181B] leading-relaxed">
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
                    className="inline-flex items-center gap-2 h-11 px-5 rounded-md bg-[#18181B] hover:bg-[#27272A] text-white text-sm font-bold cursor-pointer"
                  >
                    <RotateCcw size={15} />
                    Submit Another Grievance
                  </button>
                  <span className="font-mono text-xs text-[#52525B]">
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
