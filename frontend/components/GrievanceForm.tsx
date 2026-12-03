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
  Sparkles,
  Volume2,
} from "lucide-react";

import Stepper, { Step } from "@/components/Stepper";
import SpotlightCard from "@/components/SpotlightCard";
import StarBorder from "@/components/StarBorder";
import DecryptedText from "@/components/DecryptedText";
import ClickSpark from "@/components/ClickSpark";
import { useLanguage } from "@/components/LanguageContext";
import {
  classifyCitizenGrievance,
  DEMO_PRESETS,
  DISTRICT_LOCATIONS,
  loadAuthorities,
  loadGrievances,
  saveGrievances,
  type AuthorityNode,
  type SimulatedGrievance,
  type TriageEvaluationResult,
} from "@/lib/grievance-store";

interface GrievanceFormProps {
  onSubmitted?: (grievance: SimulatedGrievance) => void;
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

export default function GrievanceForm({ onSubmitted }: GrievanceFormProps) {
  const { locale } = useLanguage();
  const [step, setStep] = useState<number>(1);
  const [description, setDescription] = useState("");
  const [selectedLocId, setSelectedLocId] = useState<string>(DISTRICT_LOCATIONS[0].id);
  const [sourceMode, setSourceMode] = useState<"Web Portal" | "Voice Dictation">("Web Portal");
  const [evaluation, setEvaluation] = useState<TriageEvaluationResult | null>(null);
  const [draftTicketId, setDraftTicketId] = useState<string>("GRV-2408");
  const [submittedGrievance, setSubmittedGrievance] = useState<SimulatedGrievance | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [evaluating, setEvaluating] = useState(false);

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

  const selectedLocation =
    DISTRICT_LOCATIONS.find((loc) => loc.id === selectedLocId) ?? DISTRICT_LOCATIONS[0];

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
    setSelectedLocId(preset.locationId);
    setSourceMode("Web Portal");
    setErrorMsg("");
    setEvaluation(null);
    setSubmittedGrievance(null);
    setStep(1);
  };

  const handleRunTriage = () => {
    if (!description.trim()) {
      setErrorMsg("Please describe your grievance or select one of the quick demo presets above.");
      return;
    }
    setErrorMsg("");
    setEvaluating(true);

    const authorities = loadAuthorities();
    const existing = loadGrievances();
    const nextNumeric =
      existing.reduce((max, g) => Math.max(max, g.numericId), 2407) + 1;
    setDraftTicketId(`GRV-${nextNumeric}`);

    setTimeout(() => {
      const result = classifyCitizenGrievance(description, authorities);
      setEvaluation(result);
      setEvaluating(false);
      setStep(2);
    }, 360);
  };

  const commitGrievance = (overrideArchive = false) => {
    if (!evaluation) return;
    const authorities: AuthorityNode[] = loadAuthorities();
    const existing = loadGrievances();
    const nextNumeric =
      existing.reduce((max, g) => Math.max(max, g.numericId), 2407) + 1;

    const assignedAuthority =
      evaluation.tier === "TYPE_3_INVALID"
        ? null
        : authorities.find((a) => a.id === evaluation.suggestedAuthorityId) ?? authorities[0];

    const record: SimulatedGrievance = {
      id: `GRV-${nextNumeric}`,
      numericId: nextNumeric,
      title: evaluation.title,
      description: description.trim(),
      tier: evaluation.tier,
      tierLabel: evaluation.tierLabel,
      category: evaluation.category,
      priority: evaluation.priority,
      status: overrideArchive ? "Filtered / Archived" : evaluation.status,
      assignedAuthorityId: assignedAuthority ? assignedAuthority.id : "none",
      assignedAuthorityName: assignedAuthority
        ? assignedAuthority.name
        : "AI Noise Filter (Archived)",
      assignedRank: assignedAuthority ? assignedAuthority.rank : 0,
      transferHistory: [],
      ward: selectedLocation.ward,
      landmark: selectedLocation.landmark,
      pinCode: selectedLocation.pinCode,
      latitude: selectedLocation.latitude,
      longitude: selectedLocation.longitude,
      source: sourceMode,
      language: locale,
      aiReasoning: evaluation.aiReasoning,
      confidence: evaluation.confidence,
      actionPlan: evaluation.actionPlan,
      workOrderId: evaluation.workOrderId,
      slaEta: evaluation.slaEta,
      createdAt: new Date().toISOString(),
    };

    const updated = [record, ...existing];
    saveGrievances(updated);
    setSubmittedGrievance(record);
    onSubmitted?.(record);
    setStep(3);
  };

  const handleReset = () => {
    setDescription("");
    setEvaluation(null);
    setSubmittedGrievance(null);
    setErrorMsg("");
    setSourceMode("Web Portal");
    setStep(1);
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-white/85 backdrop-blur-xl border border-slate-200/80 p-3.5 sm:p-4 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
            <Sparkles size={14} className="text-indigo-600" />
            <span>Demo Preset Switcher (1-Click 3-Tier Test)</span>
          </div>
          <span className="font-mono text-[11px] text-slate-500">
            Syncs live with Officer Command
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {DEMO_PRESETS.map((preset) => {
            const colorClass =
              preset.tierHint === "TYPE_1_SENSITIVE"
                ? "border-rose-200 bg-rose-50/70 hover:bg-rose-50 text-rose-800"
                : preset.tierHint === "TYPE_2_AUTOMATED"
                ? "border-indigo-200 bg-indigo-50/70 hover:bg-indigo-50 text-indigo-800"
                : "border-slate-200 bg-slate-50/90 hover:bg-slate-100 text-slate-700";

            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyDemoPreset(preset.id)}
                className={`text-left px-3.5 py-2.5 rounded-xl border transition-all cursor-pointer ${colorClass}`}
              >
                <div className="font-mono text-[10px] font-bold uppercase tracking-wider opacity-80">
                  {preset.badge}
                </div>
                <div className="text-xs font-bold mt-0.5">{preset.label}</div>
              </button>
            );
          })}
        </div>
      </div>

      <SpotlightCard
        theme="light"
        spotlightColor="#4F46E5"
        intensity={0.1}
        borderGlow={0.35}
        className="!rounded-2xl !p-5 sm:!p-7 border border-slate-200/85 !bg-white/85 backdrop-blur-xl"
      >
        <Stepper
          step={step}
          onStepChange={(next) => setStep(next)}
          theme="light"
          frame={false}
          width="100%"
          accentColor="#4F46E5"
          showFooter={false}
          linear={true}
        >
          <Step title="Describe & Locate">
            <div className="space-y-4 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="grievance-input"
                  className="text-xs font-bold uppercase tracking-wider text-slate-600"
                >
                  Complaint Description ({locale.toUpperCase()})
                </label>

                <button
                  type="button"
                  onClick={handleVoiceToggle}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
                    listening
                      ? "bg-rose-50 border-rose-300 text-rose-700 animate-pulse"
                      : "bg-slate-50 border-slate-200 text-slate-700 hover:border-indigo-300 hover:text-indigo-700"
                  }`}
                >
                  {listening ? <MicOff size={13} /> : voiceSupported ? <Mic size={13} /> : <Volume2 size={13} />}
                  <span>
                    {listening
                      ? "Stop Voice"
                      : voiceSupported
                      ? "Voice Input"
                      : "Simulate Voice Dictation"}
                  </span>
                </button>
              </div>

              <textarea
                id="grievance-input"
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe your neighborhood issue, hospital emergency, contamination, streetlight fault, or sanitation delay..."
                className="w-full rounded-xl border border-slate-200 bg-white/95 p-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
              />

              <div className="flex flex-wrap gap-1.5">
                {QUICK_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => {
                      setDescription(chip);
                      setErrorMsg("");
                    }}
                    className="text-[11px] px-2.5 py-1 rounded-full bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-600 border border-slate-200/80 transition-colors cursor-pointer"
                  >
                    + {chip.slice(0, 44)}...
                  </button>
                ))}
              </div>

              <div className="rounded-xl border border-slate-200/85 bg-slate-50/80 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="ward-select"
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700"
                  >
                    <MapPin size={14} className="text-indigo-600" />
                    Location Pin & Municipal Ward
                  </label>
                  <span className="font-mono text-[11px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200/80 px-2 py-0.5 rounded-md">
                    {selectedLocation.latitude.toFixed(4)}° N, {selectedLocation.longitude.toFixed(4)}° E
                  </span>
                </div>

                <select
                  id="ward-select"
                  value={selectedLocId}
                  onChange={(e) => setSelectedLocId(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 bg-white text-xs sm:text-sm font-medium text-slate-800 focus:border-indigo-500 focus:outline-none"
                >
                  {DISTRICT_LOCATIONS.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.ward} — {loc.landmark} (PIN {loc.pinCode})
                    </option>
                  ))}
                </select>
              </div>

              {errorMsg && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
                  {errorMsg}
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <span className="font-mono text-[11px] text-slate-500">
                  Source: <strong className="text-slate-700">{sourceMode}</strong>
                </span>
                <ClickSpark sparkColor={["#4F46E5", "#7C3AED", "#06B6D4"]} sparkCount={10}>
                  <button
                    type="button"
                    onClick={handleRunTriage}
                    disabled={evaluating}
                    className="inline-flex items-center gap-2 h-11 px-5 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-cyan-600 hover:brightness-105 text-white text-sm font-semibold shadow-md shadow-indigo-500/20 transition-all cursor-pointer disabled:opacity-60"
                  >
                    <Bot size={16} />
                    <span>{evaluating ? "Evaluating..." : "Run AI Triage & Classify"}</span>
                    <ArrowRight size={15} />
                  </button>
                </ClickSpark>
              </div>
            </div>
          </Step>

          <Step title="AI Triage Check">
            <div className="space-y-4 pt-2">
              {evaluation?.tier === "TYPE_1_SENSITIVE" && (
                <StarBorder
                  as="div"
                  theme="light"
                  color="#E11D48"
                  trailColor="#7C3AED"
                  radius={16}
                  thickness={2}
                  backgroundColor="#FFF1F2"
                  className="!w-full !block !p-5 sm:!p-6 text-left"
                >
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-600 text-white text-xs font-bold">
                        <ShieldAlert size={13} />
                        TYPE 1 · SENSITIVE ESCALATION
                      </span>
                      <span className="font-mono text-xs font-bold text-rose-700">
                        {draftTicketId} · {evaluation.confidence}% Match
                      </span>
                    </div>

                    <div className="text-base sm:text-lg font-extrabold text-slate-900">
                      <DecryptedText
                        text="Escalated to District Authority (Rank #1) for Mandatory Evaluation & Action"
                        animateOn="view"
                        speed={35}
                        sequential
                        className="text-slate-900"
                      />
                    </div>

                    <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                      {evaluation.aiReasoning}
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 text-xs">
                      <div className="rounded-lg bg-white/90 border border-rose-200 p-2.5">
                        <span className="text-[10px] font-mono uppercase text-slate-500 block">
                          Assigned Rank
                        </span>
                        <span className="font-bold text-rose-700">Rank #1 · District Collector</span>
                      </div>
                      <div className="rounded-lg bg-white/90 border border-rose-200 p-2.5">
                        <span className="text-[10px] font-mono uppercase text-slate-500 block">
                          GPS Coordinates
                        </span>
                        <span className="font-mono font-semibold text-slate-800">
                          {selectedLocation.latitude.toFixed(4)}° N, {selectedLocation.longitude.toFixed(4)}° E
                        </span>
                      </div>
                      <div className="rounded-lg bg-white/90 border border-rose-200 p-2.5">
                        <span className="text-[10px] font-mono uppercase text-slate-500 block">
                          Evaluation SLA
                        </span>
                        <span className="font-semibold text-slate-800">{evaluation.slaEta}</span>
                      </div>
                    </div>
                  </div>
                </StarBorder>
              )}

              {evaluation?.tier === "TYPE_2_AUTOMATED" && (
                <div className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50/90 via-white to-indigo-50/80 p-5 sm:p-6 space-y-3 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-600 text-white text-xs font-bold">
                      <Bot size={13} />
                      TYPE 2 · AI SELF-AUTOMATED RESOLUTION
                    </span>
                    <span className="font-mono text-xs font-bold text-indigo-700">
                      {evaluation.workOrderId} · {draftTicketId}
                    </span>
                  </div>

                  <div className="text-base sm:text-lg font-extrabold text-slate-900">
                    <DecryptedText
                      text="AI Agent Auto-Dispatched Work Order to Local Field Queue"
                      animateOn="view"
                      speed={35}
                      sequential
                    />
                  </div>

                  <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                    {evaluation.aiReasoning}
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    <div className="rounded-lg bg-white/90 border border-emerald-200 p-2.5">
                      <span className="text-[10px] font-mono uppercase text-slate-500 block">
                        Category
                      </span>
                      <span className="font-bold text-slate-900">{evaluation.category}</span>
                    </div>
                    <div className="rounded-lg bg-white/90 border border-emerald-200 p-2.5">
                      <span className="text-[10px] font-mono uppercase text-slate-500 block">
                        GPS Ward Pin
                      </span>
                      <span className="font-mono font-semibold text-slate-800">
                        {selectedLocation.ward.split("—")[0].trim()} ({selectedLocation.pinCode})
                      </span>
                    </div>
                    <div className="rounded-lg bg-white/90 border border-emerald-200 p-2.5">
                      <span className="text-[10px] font-mono uppercase text-slate-500 block">
                        Automated ETA
                      </span>
                      <span className="font-bold text-emerald-700">{evaluation.slaEta}</span>
                    </div>
                  </div>
                </div>
              )}

              {evaluation?.tier === "TYPE_3_INVALID" && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/85 p-5 sm:p-6 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500 text-white text-xs font-bold">
                      <AlertTriangle size={13} />
                      TYPE 3 · NO-ACTION / FILTERED NOTICE
                    </span>
                    <span className="font-mono text-xs font-semibold text-slate-600">
                      Zero Queue Clutter
                    </span>
                  </div>

                  <h3 className="text-base sm:text-lg font-extrabold text-slate-900">
                    Unconscious, Test, or Non-Actionable Input Detected
                  </h3>

                  <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                    {evaluation.aiReasoning}
                  </p>

                  <div className="rounded-lg bg-white/90 border border-amber-200 p-3 text-xs text-slate-600">
                    <strong className="text-slate-900">Did you submit by mistake?</strong> Click{" "}
                    <span className="font-semibold text-indigo-700">Edit & Resubmit</span> below to
                    provide clear civic details, or archive this entry cleanly without notifying the
                    District Authority.
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  {evaluation?.tier === "TYPE_3_INVALID" ? "Edit & Resubmit" : "Back to Edit"}
                </button>

                <div className="flex items-center gap-2.5">
                  {evaluation?.tier === "TYPE_3_INVALID" ? (
                    <button
                      type="button"
                      onClick={() => commitGrievance(true)}
                      className="inline-flex items-center gap-2 h-10 px-5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold cursor-pointer"
                    >
                      Archive Filtered Notice
                    </button>
                  ) : (
                    <ClickSpark sparkColor={["#4F46E5", "#10B981", "#06B6D4"]} sparkCount={12}>
                      <button
                        type="button"
                        onClick={() => commitGrievance(false)}
                        className={`inline-flex items-center gap-2 h-11 px-6 rounded-xl text-white text-sm font-semibold shadow-md transition-all cursor-pointer ${
                          evaluation?.tier === "TYPE_1_SENSITIVE"
                            ? "bg-gradient-to-r from-rose-600 to-indigo-600 shadow-rose-500/20"
                            : "bg-gradient-to-r from-indigo-600 via-violet-600 to-emerald-600 shadow-indigo-500/20"
                        }`}
                      >
                        <CheckCircle2 size={16} />
                        <span>
                          {evaluation?.tier === "TYPE_1_SENSITIVE"
                            ? "Escalate to District Authority (Rank #1)"
                            : "Confirm AI Auto-Dispatch"}
                        </span>
                      </button>
                    </ClickSpark>
                  )}
                </div>
              </div>
            </div>
          </Step>

          <Step title="Live Receipt">
            {submittedGrievance && (
              <div className="space-y-4 pt-2">
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-800">
                      <CheckCircle2 size={17} className="text-emerald-600" />
                      Grievance Logged in Live System Store
                    </span>
                    <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-full bg-white border border-emerald-200 text-emerald-700">
                      {submittedGrievance.id}
                    </span>
                  </div>

                  <p className="text-xs sm:text-sm text-slate-700">
                    Assigned to{" "}
                    <strong className="text-slate-900">
                      {submittedGrievance.assignedAuthorityName}
                    </strong>{" "}
                    {submittedGrievance.assignedRank > 0
                      ? `(Rank #${submittedGrievance.assignedRank})`
                      : ""}{" "}
                    at{" "}
                    <span className="font-mono">
                      {submittedGrievance.latitude.toFixed(4)}° N,{" "}
                      {submittedGrievance.longitude.toFixed(4)}° E
                    </span>
                    . Open the <strong>Officer Command</strong> tab to inspect coordinates or
                    transfer Rank #1 escalations.
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={handleReset}
                    className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                  >
                    <RotateCcw size={14} />
                    Submit Another Grievance
                  </button>
                  <span className="font-mono text-[11px] text-slate-500">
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
