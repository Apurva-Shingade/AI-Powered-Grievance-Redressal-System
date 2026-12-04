"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Orb, type OrbState, type OrbThemeName } from "orb-ui";
import { Microphone, MicrophoneSlash, SpeakerHigh, Sparkle } from "@phosphor-icons/react";
import { useLanguage, type Locale } from "@/components/LanguageContext";
import {
  classifyCitizenGrievance,
  DISTRICT_LOCATIONS,
  loadAuthorities,
} from "@/lib/grievance-store";

interface VoiceOrbAssistantProps {
  onTranscriptCaptured: (transcript: string, suggestedLocId?: string) => void;
}

interface SpeechRecognitionAlt {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlt;
}
interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}
interface SpeechWindow {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
}

const VOICE_SAMPLES: Record<Locale, { label: string; text: string; locId: string }> = {
  en: {
    label: "English Sample",
    text: "Drinking water pipeline near Vazirabad Main Chowk is leaking sewage contamination since morning.",
    locId: "loc-1",
  },
  hi: {
    label: "हिंदी नमूना",
    text: "सिविल अस्पताल रोड पर पिछले दो दिनों से कचरा और पानी की पाइपलाइन लीकेज की गंभीर समस्या है।",
    locId: "loc-2",
  },
  mr: {
    label: "मराठी नमुना",
    text: "वजिराबाद चौकाजवळ पिण्याच्या पाण्याच्या पाइपलाइनमधून दुर्गंधीयुक्त पाणी गळती होत आहे.",
    locId: "loc-1",
  },
};

const REPLY_BY_LOCALE: Record<
  Locale,
  {
    listening: string;
    thinking: string;
    buildReply: (category: string, ward: string) => string;
  }
> = {
  en: {
    listening: "Listening in English. Describe your civic issue and area clearly.",
    thinking: "Analyzing your grievance and matching municipal ward...",
    buildReply: (category, ward) =>
      `Got it. I detected ${category} for ${ward}. Review the draft below and run triage to submit.`,
  },
  hi: {
    listening: "हिंदी में सुन रहे हैं। कृपया अपनी समस्या और स्थान स्पष्ट बताएं।",
    thinking: "आपकी शिकायत का विश्लेषण और वार्ड मिलान हो रहा है...",
    buildReply: (category, ward) =>
      `धन्यवाद। आपकी शिकायत ${category} (${ward}) में दर्ज करने के लिए नीचे तैयार है।`,
  },
  mr: {
    listening: "मराठीत ऐकत आहोत. कृपया तुमची तक्रार आणि परिसर स्पष्ट सांगा.",
    thinking: "तुमच्या तक्रारीचे विश्लेषण आणि प्रभाग निश्चित करत आहोत...",
    buildReply: (category, ward) =>
      `धन्यवाद. तुमची तक्रार ${category} (${ward}) साठी खालील फॉर्ममध्ये भरली आहे.`,
  },
};

const ORB_STYLE_OPTIONS: { id: Extract<OrbThemeName, "radial" | "cloud" | "circle" | "bars">; label: string }[] = [
  { id: "radial", label: "Radial" },
  { id: "cloud", label: "Cloud" },
  { id: "circle", label: "Circle" },
  { id: "bars", label: "Bars" },
];

export default function VoiceOrbAssistant({
  onTranscriptCaptured,
}: VoiceOrbAssistantProps) {
  const { locale, setLocale } = useLanguage();
  const [orbState, setOrbState] = useState<OrbState>("idle");
  const [orbTheme, setOrbTheme] = useState<"radial" | "cloud" | "circle" | "bars">("radial");
  const [inputVolume, setInputVolume] = useState(0);
  const [outputVolume, setOutputVolume] = useState(0);
  const [transcript, setTranscript] = useState("");
  const [assistantNote, setAssistantNote] = useState(
    "Tap the interactive Voice Orb to speak in English, Hindi, or Marathi."
  );

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const meterTimerRef = useRef<number | null>(null);
  const speakTimerRef = useRef<number | null>(null);
  const transcriptRef = useRef<string>("");

  const cleanupAudioMeter = useCallback(() => {
    if (meterTimerRef.current !== null) {
      window.clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setInputVolume(0);
  }, []);

  const cleanupSpeakMeter = useCallback(() => {
    if (speakTimerRef.current !== null) {
      window.clearInterval(speakTimerRef.current);
      speakTimerRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setOutputVolume(0);
  }, []);

  useEffect(() => {
    return () => {
      cleanupAudioMeter();
      cleanupSpeakMeter();
      recognitionRef.current?.stop();
    };
  }, [cleanupAudioMeter, cleanupSpeakMeter]);

  const speakResponse = useCallback(
    (spokenText: string) => {
      cleanupSpeakMeter();
      setOrbState("speaking");
      setAssistantNote(spokenText);

      let tick = 0;
      speakTimerRef.current = window.setInterval(() => {
        tick += 1;
        setOutputVolume(0.35 + 0.45 * Math.abs(Math.sin(tick * 0.45)));
      }, 90);

      const finishSpeaking = () => {
        if (speakTimerRef.current !== null) {
          window.clearInterval(speakTimerRef.current);
          speakTimerRef.current = null;
        }
        setOutputVolume(0);
        setOrbState("idle");
      };

      const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
      if (synth) {
        const utterance = new SpeechSynthesisUtterance(spokenText);
        utterance.lang = locale === "hi" ? "hi-IN" : locale === "mr" ? "mr-IN" : "en-IN";
        utterance.rate = 1.0;
        utterance.onend = finishSpeaking;
        utterance.onerror = finishSpeaking;
        synth.speak(utterance);
        globalThis.setTimeout(finishSpeaking, 5500);
      } else {
        globalThis.setTimeout(finishSpeaking, 2600);
      }
    },
    [cleanupSpeakMeter, locale]
  );

  const finalizeCapturedText = useCallback(
    (rawText: string, explicitLocId?: string) => {
      const clean = rawText.trim();
      if (!clean) {
        setOrbState("idle");
        return;
      }

      setOrbState("thinking");
      setAssistantNote(REPLY_BY_LOCALE[locale].thinking);

      window.setTimeout(() => {
        const authorities = loadAuthorities();
        const evalResult = classifyCitizenGrievance(clean, authorities);
        const lower = clean.toLowerCase();
        const detectedLoc =
          (explicitLocId ? DISTRICT_LOCATIONS.find((l) => l.id === explicitLocId) : null) ??
          DISTRICT_LOCATIONS.find(
            (l) =>
              lower.includes("vazirabad") || lower.includes("वजिराबाद")
                ? l.id === "loc-1"
                : lower.includes("hospital") || lower.includes("अस्पताल")
                ? l.id === "loc-2"
                : lower.includes("midc")
                ? l.id === "loc-3"
                : false
          ) ??
          DISTRICT_LOCATIONS[0];

        onTranscriptCaptured(clean, detectedLoc.id);
        speakResponse(
          REPLY_BY_LOCALE[locale].buildReply(evalResult.category, detectedLoc.ward)
        );
      }, 450);
    },
    [locale, onTranscriptCaptured, speakResponse]
  );

  const handleStopVoice = useCallback(() => {
    recognitionRef.current?.stop();
    cleanupAudioMeter();
    if (transcriptRef.current.trim()) {
      finalizeCapturedText(transcriptRef.current);
    } else {
      setOrbState("idle");
      setAssistantNote("Voice session paused. Tap the Orb anytime to speak.");
    }
  }, [cleanupAudioMeter, finalizeCapturedText]);

  const handleStartVoice = useCallback(async () => {
    cleanupSpeakMeter();
    transcriptRef.current = "";
    setTranscript("");
    setOrbState("listening");
    setAssistantNote(REPLY_BY_LOCALE[locale].listening);

    // Start live mic volume meter if permission allows; otherwise gentle simulated listening wave
    if (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        streamRef.current = stream;
        const ctx = new AudioContext();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const bins = new Uint8Array(analyser.frequencyBinCount);
        meterTimerRef.current = window.setInterval(() => {
          analyser.getByteFrequencyData(bins);
          const avg = bins.reduce((a, b) => a + b, 0) / bins.length;
          setInputVolume(Math.min(1, avg / 90));
        }, 70);
      } catch {
        let step = 0;
        meterTimerRef.current = window.setInterval(() => {
          step += 1;
          setInputVolume(0.28 + 0.32 * Math.abs(Math.sin(step * 0.35)));
        }, 90);
      }
    }

    const win = window as unknown as SpeechWindow;
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      // Fallback: let simulated listening run briefly then use selected language sample
      window.setTimeout(() => {
        cleanupAudioMeter();
        const sample = VOICE_SAMPLES[locale];
        transcriptRef.current = sample.text;
        setTranscript(sample.text);
        finalizeCapturedText(sample.text, sample.locId);
      }, 1400);
      return;
    }

    const rec = new SpeechRec();
    rec.lang = locale === "hi" ? "hi-IN" : locale === "mr" ? "mr-IN" : "en-IN";
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (event: SpeechRecognitionEventLike) => {
      const chunks: string[] = [];
      for (let i = 0; i < event.results.length; i += 1) {
        const chunk = event.results[i]?.[0]?.transcript;
        if (chunk) chunks.push(chunk);
      }
      const combined = chunks.join(" ").trim();
      transcriptRef.current = combined;
      setTranscript(combined);
    };
    rec.onerror = () => {
      cleanupAudioMeter();
      setOrbState("idle");
      setAssistantNote("Microphone unavailable. Use one of the quick voice language presets below.");
    };
    rec.onend = () => {
      cleanupAudioMeter();
      if (transcriptRef.current.trim()) {
        finalizeCapturedText(transcriptRef.current);
      } else {
        setOrbState("idle");
      }
    };
    recognitionRef.current = rec;
    rec.start();
  }, [cleanupAudioMeter, cleanupSpeakMeter, finalizeCapturedText, locale]);

  const handleSimulateSample = (lang: Locale) => {
    setLocale(lang);
    const sample = VOICE_SAMPLES[lang];
    transcriptRef.current = sample.text;
    setTranscript(sample.text);
    setOrbState("listening");
    setInputVolume(0.58);
    window.setTimeout(() => {
      setInputVolume(0);
      finalizeCapturedText(sample.text, sample.locId);
    }, 650);
  };

  const statusLabel =
    orbState === "listening"
      ? `LISTENING (${locale.toUpperCase()})`
      : orbState === "thinking"
      ? "PROCESSING TRIAGE"
      : orbState === "speaking"
      ? "ASSISTANT SPEAKING"
      : "READY TO LISTEN";

  return (
    <div className="rounded-2xl bg-white border border-[#E4E4E7] p-6 sm:p-8 shadow-xs">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        {/* Interactive orb-ui Voice Orb */}
        <div className="lg:col-span-5 flex flex-col items-center justify-center gap-4">
          <div className="flex flex-wrap items-center justify-center gap-1 rounded-lg border border-[#E4E4E7] bg-[#F4F4F5] p-1">
            {ORB_STYLE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setOrbTheme(opt.id)}
                className={`px-2.5 py-1 rounded-md caption-4 font-mono cursor-pointer transition-colors ${
                  orbTheme === opt.id
                    ? "bg-[#18181B] text-white"
                    : "text-[#52525B] hover:text-[#18181B]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-center p-2">
            <Orb
              theme={
                orbTheme === "radial"
                  ? {
                      name: "radial",
                      preset: "expressive",
                      appearance: {
                        deepColor: "#18181B",
                        cobaltColor: "#1D4ED8",
                        aquaColor: "#059669",
                        paleColor: "#EFF6FF",
                        activeControlColor: "#1D4ED8",
                        idleControlColor: "#18181B",
                      },
                    }
                  : orbTheme
              }
              signal={{
                state: orbState,
                inputVolume,
                outputVolume,
              }}
              size={196}
              style={{ "--orb-ui-radial-control-surround": "#FFFFFF" }}
              interactive
              onStart={handleStartVoice}
              onStop={handleStopVoice}
              aria-label="Toggle multilingual voice grievance assistant"
            />
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`px-3 py-1 rounded-md border caption-3 font-mono ${
                orbState === "listening"
                  ? "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]"
                  : orbState === "speaking"
                  ? "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]"
                  : orbState === "thinking"
                  ? "bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]"
                  : "bg-[#F4F4F5] text-[#52525B] border-[#E4E4E7]"
              }`}
            >
              {statusLabel}
            </span>
          </div>
        </div>

        {/* Conversational Status, Language Controls & Live Transcript */}
        <div className="lg:col-span-7 space-y-5">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 caption-3 font-mono text-[#1D4ED8]">
              <SpeakerHigh size={15} weight="regular" />
              <span>MULTILINGUAL VOICE ASSISTANT · EN / हिंदी / मराठी</span>
            </div>
            <h2 className="heading-4 text-[#18181B]">
              Speak your civic issue directly to SamadhanAI
            </h2>
            <p className="body-3 text-[#52525B]">{assistantNote}</p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {orbState === "listening" ? (
              <button
                type="button"
                onClick={handleStopVoice}
                className="inline-flex items-center gap-2 min-h-11 px-4 py-2 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] text-white button-md cursor-pointer"
              >
                <MicrophoneSlash size={17} weight="regular" />
                <span>Stop Listening</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleStartVoice()}
                className="inline-flex items-center gap-2 min-h-11 px-4 py-2 rounded-lg bg-[#18181B] hover:bg-[#27272A] text-white button-md cursor-pointer"
              >
                <Microphone size={17} weight="regular" />
                <span>Start Voice Intake ({locale.toUpperCase()})</span>
              </button>
            )}

            <div className="flex flex-wrap gap-2">
              {(["en", "hi", "mr"] as const).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => handleSimulateSample(lang)}
                  className="inline-flex items-center gap-1.5 min-h-11 px-3 py-2 rounded-lg border border-[#D4D4D8] bg-[#FAFAFA] hover:bg-[#EFF6FF] hover:border-[#BFDBFE] caption-3 text-[#18181B] cursor-pointer transition-colors"
                >
                  <Sparkle size={14} weight="regular" className="text-[#1D4ED8]" />
                  <span>{VOICE_SAMPLES[lang].label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-4 space-y-1.5">
            <span className="caption-3 font-mono uppercase text-[#52525B] block">
              Live Voice Transcript
            </span>
            <p className="body-3 text-[#18181B] min-h-12">
              {transcript ||
                "Your spoken complaint transcript will appear here and auto-fill the filing form below."}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
