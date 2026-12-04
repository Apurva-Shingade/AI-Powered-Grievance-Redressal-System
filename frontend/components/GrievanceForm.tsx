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
  defaultDescription?: string;
  defaultLocId?: string;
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
  defaultLocId = DISTRICT_LOCATIONS[0].id,
  defaultSource = "Web Portal",
}: GrievanceFormProps) {
  const { locale } = useLanguage();
  const [step, setStep] = useState<number>(1);
  const [description, setDescription] = useState(defaultDescription);
  const [selectedLocId, setSelectedLocId] = useState<string>(defaultLocId);
  const [sourceMode, setSourceMode] = useState<"Web Portal" | "Voice Dictation">(defaultSource);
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
    }, 320);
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
                  <label
                    htmlFor="ward-select"
                    className="inline-flex items-center gap-2 text-sm font-bold text-[#18181B]"
                  >
                    <MapPin size={15} className="text-[#1D4ED8]" />
                    Location Pin & Municipal Ward
                  </label>
                  <span className="font-mono text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] px-2.5 py-1 rounded-md">
                    {selectedLocation.latitude.toFixed(4)}° N, {selectedLocation.longitude.toFixed(4)}° E
                  </span>
                </div>

                <select
                  id="ward-select"
                  value={selectedLocId}
                  onChange={(e) => setSelectedLocId(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-md border border-[#D4D4D8] bg-white text-[15px] font-medium text-[#18181B] focus:border-[#1D4ED8] focus:outline-none"
                >
                  {DISTRICT_LOCATIONS.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.ward} — {loc.landmark} (PIN {loc.pinCode})
                    </option>
                  ))}
                </select>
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
                        {draftTicketId} · {evaluation.confidence}% Match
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
                          {selectedLocation.latitude.toFixed(4)}° N, {selectedLocation.longitude.toFixed(4)}° E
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
                      {evaluation.workOrderId} · {draftTicketId}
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

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                    <div className="rounded-md bg-white border border-[#A7F3D0] p-3">
                      <span className="text-xs font-mono uppercase text-[#047857] block">
                        Category
                      </span>
                      <span className="font-bold text-[#18181B]">{evaluation.category}</span>
                    </div>
                    <div className="rounded-md bg-white border border-[#A7F3D0] p-3">
                      <span className="text-xs font-mono uppercase text-[#047857] block">
                        GPS Ward Pin
                      </span>
                      <span className="font-mono font-semibold text-[#18181B]">
                        {selectedLocation.ward.split("—")[0].trim()} ({selectedLocation.pinCode})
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
                      TYPE 3 · NO-ACTION / FILTERED NOTICE
                    </span>
                    <span className="font-mono text-xs font-bold text-[#B45309]">
                      Zero Queue Clutter
                    </span>
                  </div>

                  <h3 className="text-lg sm:text-xl font-extrabold text-[#18181B]">
                    Unconscious, Test, or Non-Actionable Input Detected
                  </h3>

                  <p className="text-[15px] text-[#52525B] leading-relaxed">
                    {evaluation.aiReasoning}
                  </p>

                  <div className="rounded-md bg-white border border-[#FDE68A] p-4 text-sm text-[#52525B]">
                    <strong className="text-[#18181B]">Did you submit by mistake?</strong> Click{" "}
                    <span className="font-bold text-[#1D4ED8]">Edit & Resubmit</span> below to
                    provide clear civic details, or archive cleanly.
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
                  {evaluation?.tier === "TYPE_3_INVALID" ? "Edit & Resubmit" : "Back to Edit"}
                </button>

                {evaluation?.tier === "TYPE_3_INVALID" ? (
                  <button
                    type="button"
                    onClick={() => commitGrievance(true)}
                    className="inline-flex items-center gap-2 h-11 px-5 rounded-md bg-[#B45309] hover:bg-[#92400E] text-white text-sm font-bold cursor-pointer"
                  >
                    Archive Filtered Notice
                  </button>
                ) : (
                  <ClickSpark sparkColor={["#18181B", "#1D4ED8", "#059669"]} sparkCount={12}>
                    <button
                      type="button"
                      onClick={() => commitGrievance(false)}
                      className="inline-flex items-center gap-2 h-11 px-6 rounded-md bg-[#18181B] hover:bg-[#27272A] text-white text-[15px] font-bold transition-colors cursor-pointer"
                    >
                      <CheckCircle2 size={17} />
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
