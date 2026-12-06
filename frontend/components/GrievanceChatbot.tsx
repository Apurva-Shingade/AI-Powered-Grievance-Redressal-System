"use client";

import { useState, useRef, useEffect } from "react";
import { Send, Mic, MicOff, CheckCircle2, XCircle } from "lucide-react";
import api from "@/lib/api";
import { useLanguage } from "@/components/LanguageContext";
import type { Grievance } from "@/components/GrievanceList";

interface ChatMessage {
  sender: "bot" | "user";
  text: string;
}

interface DraftAnalysis {
  category?: string;
  priority?: string;
  region?: string;
  original: string;
  normalizedDescription: string;
  groundTruthCaseId?: string | null;
  precedentCount?: number;
}

interface IntakeTurn {
  role: "user" | "assistant";
  content: string;
}

interface IntakeDraftResponse {
  language: "en" | "hi" | "mr";
  original_description: string;
  normalized_description: string;
  missing_details: string[];
  ready_to_submit: boolean;
  assistant_message: string;
  ground_truth_case_id?: string | null;
  precedent_count?: number;
  turn_count?: number;
  triage?: {
    category?: string;
    priority?: string;
    region?: string;
  } | null;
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
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const STARTER_CHIPS = [
  { label: "Water Supply", text: "No water supply in my locality since morning near " },
  { label: "Road / Pothole", text: "Deep potholes causing traffic hazard on the main road near " },
  { label: "Streetlight", text: "Streetlights are not working at night near " },
  { label: "Sanitation", text: "Overflowing garbage and blocked drain near " },
];

export default function GrievanceChatbot({
  onSubmitted,
}: {
  onSubmitted: (g: Grievance) => void;
}) {
  const { locale, t } = useLanguage();
  const scrollRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const intakeSessionIdRef = useRef<string>("");

  const [chat, setChat] = useState<ChatMessage[]>([
    {
      sender: "bot",
      text: "Describe your civic issue and include a street, ward, or landmark (e.g., **'Broken water pipe near Shivaji Nagar, Nanded'**).",
    },
  ]);

  const [description, setDescription] = useState("");
  const [conversation, setConversation] = useState<IntakeTurn[]>([]);
  const [step, setStep] = useState<"ask" | "confirm">("ask");
  const [analysis, setAnalysis] = useState<DraftAnalysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const SpeechRec =
        (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
          .SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
      setVoiceSupported(Boolean(SpeechRec));
    }
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: "smooth",
      });
    }
  }, [chat, loading, step]);

  const toggleVoice = () => {
    if (typeof window === "undefined") return;
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const SpeechRecCtor =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike })
        .webkitSpeechRecognition;

    if (!SpeechRecCtor) return;

    const recognition = new SpeechRecCtor();
    recognition.lang = locale === "hi" ? "hi-IN" : locale === "mr" ? "mr-IN" : "en-IN";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || "";
      if (transcript) {
        setDescription((prev) => (prev ? `${prev.trim()} ${transcript}` : transcript));
      }
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);

    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  };

  const submitConfirmedDraft = async () => {
    if (!analysis || loading) return;
    setChat((prev) => [...prev, { sender: "bot", text: "Filing ticket to municipal queue..." }]);
    setLoading(true);

    try {
      const res = await api.post<Grievance>("/grievance/submit", {
        description: analysis.original,
        normalized_description: analysis.normalizedDescription,
        language: locale,
        session_id: intakeSessionIdRef.current || undefined,
      });

      onSubmitted(res.data);
      const rootTicketId = res.data.incident_root_grievance_id;
      const linkedDuplicate = Boolean(rootTicketId && rootTicketId !== res.data.id);

      setChat((prev) => [
        ...prev,
        {
          sender: "bot",
          text: linkedDuplicate
            ? `Filed successfully as ticket **#${res.data?.id ?? "New"}** and linked to the existing root incident **#${rootTicketId}**. Your report remains in your ledger.`
            : `Filed successfully. Ticket **#${res.data?.id ?? "New"}** has been added to your ledger.`,
        },
      ]);
      setAnalysis(null);
      setStep("ask");
      setConversation([]);
      intakeSessionIdRef.current = "";
    } catch (err) {
      console.error(err);
      setChat((prev) => [
        ...prev,
        {
          sender: "bot",
          text: "Could not submit your ticket. Please verify you are signed in and try again.",
        },
      ]);
      setDescription(analysis.original);
      setAnalysis(null);
      setStep("ask");
      setConversation([]);
      intakeSessionIdRef.current = "";
    } finally {
      setLoading(false);
    }
  };

  const cancelDraft = () => {
    setChat((prev) => [
      ...prev,
      { sender: "bot", text: "Submission cancelled. Edit your description below to try again." },
    ]);
    if (analysis?.original) {
      setDescription(analysis.original);
    }
    setAnalysis(null);
    setStep("ask");
    setConversation([]);
    intakeSessionIdRef.current = "";
  };

  const sendMessage = async () => {
    const userText = description.trim();
    if (!userText || loading) return;

    setChat((prev) => [...prev, { sender: "user", text: userText }]);
    setDescription("");

    if (step === "confirm") {
      const normalized = userText.toLowerCase();
      if (
        normalized.startsWith("y") ||
        normalized === "ok" ||
        normalized === "confirm" ||
        normalized === "हाँ"
      ) {
        await submitConfirmedDraft();
      } else {
        cancelDraft();
      }
      return;
    }

    setLoading(true);
    try {
      if (!intakeSessionIdRef.current) {
        intakeSessionIdRef.current = typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      }
      const res = await api.post<IntakeDraftResponse>("/intake/draft", {
        message: userText,
        language: locale,
        session_id: intakeSessionIdRef.current,
        conversation,
      });
      const parsed = res.data;
      const nextConversation = [
        ...conversation,
        { role: "user" as const, content: userText },
        { role: "assistant" as const, content: parsed.assistant_message },
      ];
      setConversation(nextConversation);
      setAnalysis({
        ...(parsed.triage || {}),
        original: parsed.original_description,
        normalizedDescription: parsed.normalized_description,
        groundTruthCaseId: parsed.ground_truth_case_id,
        precedentCount: parsed.precedent_count,
      });
      setChat((prev) => [...prev, { sender: "bot", text: parsed.assistant_message }]);
      setStep(parsed.ready_to_submit ? "confirm" : "ask");
    } catch (e) {
      console.error("Chatbot Error:", e);
      setDescription(userText);
      setChat((prev) => [
        ...prev,
        {
          sender: "bot",
          text: "I could not classify that clearly. Please include the issue and your area/landmark.",
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full bg-white rounded-[4px] border border-[#DCD9D0] h-[460px] sm:h-[540px] lg:h-[590px] flex flex-col overflow-hidden">
      {/* Header */}
      <div className="bg-[#14171A] px-5 py-3.5 flex items-center justify-between text-white">
        <div>
          <h3 className="text-sm font-semibold">Intake Assistant</h3>
          <p className="font-mono text-[11px] text-[#A1A9B2]">
            Multilingual follow-up via /intake/draft
          </p>
        </div>
        <span className="font-mono text-[11px] text-[#A7F3D0] border border-[#2A3036] px-2 py-0.5 rounded-[4px]">
          READY
        </span>
      </div>

      {/* Starter Buttons */}
      <div className="px-4 py-2.5 bg-[#FAF9F6] border-b border-[#DCD9D0] flex items-center gap-1.5 overflow-x-auto">
        <span className="font-mono text-[11px] uppercase text-[#525860] shrink-0 mr-1">
          Templates:
        </span>
        {STARTER_CHIPS.map((chip) => (
          <button
            key={chip.label}
            type="button"
            disabled={loading || step === "confirm"}
            onClick={() => setDescription(chip.text)}
            className="shrink-0 rounded-[4px] border border-[#CBC7BC] bg-white px-2.5 py-1 text-xs font-medium text-[#14171A] hover:border-[#154D3E] hover:bg-[#ECEAE3] transition-colors cursor-pointer disabled:opacity-50"
          >
            {chip.label}
          </button>
        ))}
      </div>

      {/* Chat Log */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#FAF9F6]">
        {chat.map((msg, index) => (
          <div
            key={index}
            className={`flex ${msg.sender === "user" ? "justify-end" : "justify-start"}`}
          >
            <div
              className={`max-w-[85%] px-3.5 py-2.5 rounded-[4px] text-sm leading-relaxed border ${
                msg.sender === "bot"
                  ? "bg-white text-[#14171A] border-[#DCD9D0]"
                  : "bg-[#154D3E] text-white border-[#154D3E]"
              }`}
            >
              <p className="whitespace-pre-line">
                {msg.text.split(/(\*\*.*?\*\*)/g).map((part, partIndex) =>
                  part.startsWith("**") && part.endsWith("**") ? (
                    <strong key={partIndex}>{part.slice(2, -2)}</strong>
                  ) : (
                    <span key={partIndex}>{part}</span>
                  ),
                )}
              </p>
            </div>
          </div>
        ))}

        {step === "confirm" && analysis && !loading && (
          <div className="border border-[#154D3E]/40 bg-white rounded-[4px] p-4 space-y-3">
            <div className="font-mono text-[11px] uppercase tracking-wider text-[#154D3E] font-semibold">
              Confirmation Summary
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 border border-[#DCD9D0] rounded-[4px] divide-y sm:divide-y-0 sm:divide-x divide-[#DCD9D0] bg-[#FAF9F6] text-xs">
              <div className="p-2.5">
                <span className="block font-mono text-[10px] uppercase text-[#525860]">Dept</span>
                <span className="font-semibold text-[#14171A]">{analysis.category || "General"}</span>
              </div>
              <div className="p-2.5">
                <span className="block font-mono text-[10px] uppercase text-[#525860]">Priority</span>
                <span className="font-semibold text-[#14171A]">{analysis.priority || "Medium"}</span>
              </div>
              <div className="p-2.5">
                <span className="block font-mono text-[10px] uppercase text-[#525860]">Locality</span>
                <span className="font-semibold text-[#14171A]">{analysis.region || "Auto"}</span>
              </div>
            </div>
            <p className="text-xs text-[#525860] border-l-2 border-[#154D3E] pl-2.5">
              “{analysis.original}”
            </p>
            {analysis.normalizedDescription !== analysis.original && (
              <p className="text-xs text-[#525860]">
                English routing summary: {analysis.normalizedDescription}
              </p>
            )}
            {(analysis.groundTruthCaseId || (analysis.precedentCount ?? 0) > 0) && (
              <div className="flex flex-wrap gap-2 text-[11px] font-mono">
                {analysis.groundTruthCaseId && (
                  <span className="rounded-[4px] border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[#047857]">
                    Policy ground truth: {analysis.groundTruthCaseId}
                  </span>
                )}
                {(analysis.precedentCount ?? 0) > 0 && (
                  <span className="rounded-[4px] border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-[#1D4ED8]">
                    {analysis.precedentCount} similar resolved precedent{analysis.precedentCount === 1 ? "" : "s"}
                  </span>
                )}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={submitConfirmedDraft}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-[4px] bg-[#154D3E] hover:bg-[#0F3A2F] text-white text-xs font-semibold cursor-pointer"
              >
                <CheckCircle2 size={14} /> Confirm & Submit
              </button>
              <button
                type="button"
                onClick={cancelDraft}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-[4px] border border-[#CBC7BC] bg-white hover:bg-[#ECEAE3] text-[#14171A] text-xs font-medium cursor-pointer"
              >
                <XCircle size={14} /> Edit / Cancel
              </button>
            </div>
          </div>
        )}

        {loading && (
          <div className="inline-block border border-[#DCD9D0] bg-white rounded-[4px] px-3.5 py-2 text-xs font-mono text-[#525860]">
            Processing...
          </div>
        )}
      </div>

      {/* Input */}
      <div className="p-3 bg-white border-t border-[#DCD9D0]">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="flex gap-2 items-center"
        >
          {voiceSupported && (
            <button
              type="button"
              onClick={toggleVoice}
              title={listening ? "Stop voice input" : "Speak Instead of Typing"}
              aria-label={listening ? "Stop voice input" : "Speak Instead of Typing"}
              className={`h-10 w-10 inline-flex items-center justify-center rounded-[4px] border shrink-0 cursor-pointer ${
                listening
                  ? "border-[#9F1239] bg-[#FFE4E6] text-[#9F1239]"
                  : "border-[#CBC7BC] bg-[#FAF9F6] text-[#14171A] hover:bg-[#ECEAE3]"
              }`}
            >
              {listening ? <MicOff size={16} /> : <Mic size={16} />}
            </button>
          )}

          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="flex-1 h-10 bg-[#FAF9F6] text-[#14171A] px-3 rounded-[4px] border border-[#CBC7BC] focus:border-[#154D3E] focus:bg-white outline-none text-sm placeholder-[#525860]/70"
            placeholder={
              listening
                ? "Listening..."
                : step === "confirm"
                ? "Type 'Yes' to submit or 'No' to edit..."
                : t.speakOrType
            }
            disabled={loading}
          />

          <button
            type="submit"
            disabled={loading || !description.trim()}
            aria-label="Send message"
            className="h-10 px-4 bg-[#154D3E] hover:bg-[#0F3A2F] disabled:opacity-40 text-white rounded-[4px] inline-flex items-center justify-center cursor-pointer shrink-0"
          >
            <Send size={15} />
          </button>
        </form>
      </div>
    </div>
  );
}
