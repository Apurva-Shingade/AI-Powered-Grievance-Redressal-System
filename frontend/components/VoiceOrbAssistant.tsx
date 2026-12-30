"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Orb, type OrbState } from "orb-ui";
import { Microphone, MicrophoneSlash, SpeakerHigh, Stop } from "@phosphor-icons/react";
import type { Locale } from "@/components/LanguageContext";
import {
  detectLanguageFromText,
  LOCALE_META,
  pickSpeechVoice,
  toBcp47Locale,
} from "@/lib/language-detect";

interface SpeechRecognitionAlt {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  isFinal?: boolean;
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

export interface VoiceOrbAssistantProps {
  locale: Locale;
  currentText: string;
  onLocaleDetected: (locale: Locale) => void;
  onLiveTranscript: (fullText: string, meta: { isFinal: boolean; source: "Voice Dictation" }) => void;
  onSampleSelect?: (lang: Locale) => void;
  externalFeedback?: { key: number; locale: Locale; text: string; speak?: boolean } | null;
}

export default function VoiceOrbAssistant({
  locale,
  currentText,
  onLocaleDetected,
  onLiveTranscript,
  externalFeedback,
}: VoiceOrbAssistantProps) {
  const [orbState, setOrbState] = useState<OrbState>("idle");
  const [inputVolume, setInputVolume] = useState(0);
  const [outputVolume, setOutputVolume] = useState(0);
  const [interimSnippet, setInterimSnippet] = useState("");
  const [assistantNote, setAssistantNote] = useState<string>(
    "Tap Speak or select English / हिंदी / मराठी to dictate directly into your grievance."
  );

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const meterTimerRef = useRef<number | null>(null);
  const speakTimerRef = useRef<number | null>(null);
  const speakTimeoutRef = useRef<number | null>(null);
  const baseTextRef = useRef<string>("");
  const latestSpokenRef = useRef<string>("");
  const localeRef = useRef<Locale>(locale);
  const currentTextRef = useRef<string>(currentText);
  const lastFeedbackKeyRef = useRef<number>(0);

  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);

  useEffect(() => {
    currentTextRef.current = currentText;
  }, [currentText]);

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
    if (speakTimeoutRef.current !== null) {
      window.clearTimeout(speakTimeoutRef.current);
      speakTimeoutRef.current = null;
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
    (spokenText: string, targetLocale: Locale) => {
      cleanupSpeakMeter();
      setOrbState("speaking");
      setAssistantNote(spokenText);

      let tick = 0;
      speakTimerRef.current = window.setInterval(() => {
        tick += 1;
        setOutputVolume(0.32 + 0.45 * Math.abs(Math.sin(tick * 0.45)));
      }, 90);

      const finishSpeaking = () => {
        if (speakTimerRef.current !== null) {
          window.clearInterval(speakTimerRef.current);
          speakTimerRef.current = null;
        }
        if (speakTimeoutRef.current !== null) {
          window.clearTimeout(speakTimeoutRef.current);
          speakTimeoutRef.current = null;
        }
        setOutputVolume(0);
        setOrbState((prev) => (prev === "speaking" ? "idle" : prev));
      };

      const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
      if (synth && spokenText.trim()) {
        const bcp47 = toBcp47Locale(targetLocale);
        const startUtterance = () => {
          const utterance = new SpeechSynthesisUtterance(spokenText);
          utterance.lang = bcp47;
          const matchedVoice = pickSpeechVoice(synth.getVoices(), bcp47);
          if (matchedVoice) {
            utterance.voice = matchedVoice;
          }
          utterance.rate = 0.96;
          utterance.onend = finishSpeaking;
          utterance.onerror = finishSpeaking;
          synth.speak(utterance);
          speakTimeoutRef.current = window.setTimeout(finishSpeaking, 7000);
        };
        if (synth.getVoices().length === 0) {
          let fired = false;
          const onVoices = () => {
            if (fired) return;
            fired = true;
            synth.removeEventListener("voiceschanged", onVoices);
            startUtterance();
          };
          synth.addEventListener("voiceschanged", onVoices);
          window.setTimeout(onVoices, 250);
        } else {
          startUtterance();
        }
      } else {
        speakTimeoutRef.current = window.setTimeout(finishSpeaking, 2200);
      }
    },
    [cleanupSpeakMeter]
  );

  useEffect(() => {
    if (!externalFeedback || externalFeedback.key === lastFeedbackKeyRef.current) return;
    lastFeedbackKeyRef.current = externalFeedback.key;
    const timer = window.setTimeout(() => {
      setAssistantNote(externalFeedback.text);
      if (externalFeedback.speak) {
        speakResponse(externalFeedback.text, externalFeedback.locale);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [externalFeedback, speakResponse]);

  const handleStopVoice = useCallback(() => {
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    cleanupAudioMeter();
    setInterimSnippet("");

    const captured = latestSpokenRef.current.trim();
    const activeLoc = detectLanguageFromText(captured || currentTextRef.current, localeRef.current);
    if (captured) {
      if (activeLoc !== localeRef.current) {
        onLocaleDetected(activeLoc);
      }
      const ack =
        activeLoc === "hi"
          ? "आवाज़ से विवरण जुड़ गया है। अब नीचे अपना GPS स्थान चुनें और AI जांच चलाएं।"
          : activeLoc === "mr"
          ? "तुमचा आवाज मजकूर जोडला गेला आहे. आता खाली तुमचे GPS ठिकाण निवडा आणि AI तपासणी करा."
          : "Voice transcript captured directly into your grievance. Review details and capture GPS below.";
      speakResponse(ack, activeLoc);
    } else {
      setOrbState("idle");
      setAssistantNote(
        activeLoc === "hi"
          ? "वॉइस इनपुट रोका गया। दोबारा बोलने के लिए माइक बटन दबाएं।"
          : activeLoc === "mr"
          ? "आवाज नोंदणी थांबवली आहे. पुन्हा बोलण्यासाठी माइक बटण दाबा."
          : "Voice capture paused. Tap Speak anytime to dictate directly."
      );
    }
  }, [cleanupAudioMeter, onLocaleDetected, speakResponse]);

  const handleStartVoice = useCallback(async () => {
    cleanupSpeakMeter();
    recognitionRef.current?.stop();
    const startLoc = localeRef.current;
    baseTextRef.current = currentTextRef.current.trim();
    latestSpokenRef.current = "";
    setInterimSnippet("");
    setOrbState("listening");
    setAssistantNote(LOCALE_META[startLoc].listeningLabel);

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
          setInputVolume(Math.min(1, avg / 85));
        }, 70);
      } catch {
        let step = 0;
        meterTimerRef.current = window.setInterval(() => {
          step += 1;
          setInputVolume(0.24 + 0.32 * Math.abs(Math.sin(step * 0.35)));
        }, 90);
      }
    }

    const win = window as unknown as SpeechWindow;
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      window.setTimeout(() => {
        cleanupAudioMeter();
        const sample = LOCALE_META[startLoc];
        const merged = [baseTextRef.current, sample.sampleText].filter(Boolean).join(" ").trim();
        latestSpokenRef.current = sample.sampleText;
        onLiveTranscript(merged, { isFinal: true, source: "Voice Dictation" });
        speakResponse(sample.sampleAppliedFeedback, startLoc);
      }, 1100);
      return;
    }

    const rec = new SpeechRec();
    rec.lang = toBcp47Locale(startLoc);
    rec.interimResults = true;
    rec.continuous = true;

    rec.onresult = (event: SpeechRecognitionEventLike) => {
      const finals: string[] = [];
      const interims: string[] = [];
      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i];
        const chunk = res?.[0]?.transcript?.trim();
        if (!chunk) continue;
        if (res.isFinal) {
          finals.push(chunk);
        } else {
          interims.push(chunk);
        }
      }
      const sessionSpoken = [...finals, ...interims].join(" ").trim();
      latestSpokenRef.current = sessionSpoken;
      setInterimSnippet(interims.join(" ").trim());
      const combined = [baseTextRef.current, sessionSpoken].filter(Boolean).join(" ").trim();
      const detected = detectLanguageFromText(combined, localeRef.current);
      if (detected !== localeRef.current) {
        onLocaleDetected(detected);
      }
      onLiveTranscript(combined, {
        isFinal: interims.length === 0,
        source: "Voice Dictation",
      });
    };

    rec.onerror = () => {
      cleanupAudioMeter();
      recognitionRef.current = null;
      setInterimSnippet("");
      setOrbState("idle");
      setAssistantNote(
        startLoc === "hi"
          ? "माइक्रोफ़ोन उपलब्ध नहीं है। नीचे दिए गए सैंपल चिप्स या टाइपिंग का उपयोग करें।"
          : startLoc === "mr"
          ? "मायक्रोफोन उपलब्ध नाही. खालील नमुना बटणे किंवा टायपिंग वापरा."
          : "Microphone unavailable or blocked. Type below or click one of the language sample chips."
      );
    };

    rec.onend = () => {
      cleanupAudioMeter();
      recognitionRef.current = null;
      setInterimSnippet("");
      setOrbState((prev) => (prev === "listening" ? "idle" : prev));
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      cleanupAudioMeter();
      setOrbState("idle");
    }
  }, [cleanupAudioMeter, cleanupSpeakMeter, onLiveTranscript, onLocaleDetected, speakResponse]);

  const activeMeta = LOCALE_META[locale];
  const stateBadge =
    orbState === "listening"
      ? `LISTENING · ${activeMeta.bcp47}`
      : orbState === "speaking"
      ? `SPEAKING · ${activeMeta.bcp47}`
      : `READY · ${activeMeta.bcp47}`;

  return (
    <div className="rounded-lg border border-[#E2DED5] bg-[#F7F5F0] p-4 flex flex-col sm:flex-row items-center gap-4">
      <div className="shrink-0 flex flex-col items-center gap-1.5">
        <Orb
          theme={{
            name: "radial",
            preset: "expressive",
            appearance: {
              deepColor: "#0B2545",
              cobaltColor: "#133B6B",
              aquaColor: "#138808",
              paleColor: "#FCFBFA",
              activeControlColor: "#133B6B",
              idleControlColor: "#0B2545",
            },
          }}
          signal={{
            state: orbState,
            inputVolume,
            outputVolume,
          }}
          size={92}
          style={{ "--orb-ui-radial-control-surround": "#FFFFFF" }}
          interactive
          onStart={() => void handleStartVoice()}
          onStop={handleStopVoice}
          aria-label={activeMeta.speakButtonLabel}
        />
      </div>

      <div className="flex-1 min-w-0 space-y-2.5 text-center sm:text-left">
        <div className="flex flex-wrap items-center justify-center sm:justify-between gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded border font-mono text-[11px] font-bold ${
              orbState === "listening"
                ? "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]"
                : orbState === "speaking"
                ? "bg-[#ECFDF5] text-[#138808] border-[#A7F3D0]"
                : "bg-white text-[#133B6B] border-[#D1CCC0]"
            }`}
          >
            <SpeakerHigh size={13} weight="bold" />
            <span>{stateBadge}</span>
          </span>

          <div className="flex flex-wrap items-center gap-2">
            {orbState === "listening" ? (
              <button
                type="button"
                onClick={handleStopVoice}
                className="inline-flex items-center gap-1.5 min-h-9 px-3.5 py-1.5 rounded-md bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold cursor-pointer transition-colors"
              >
                <MicrophoneSlash size={15} weight="bold" />
                <span>
                  {locale === "hi"
                    ? "सुनना रोकें"
                    : locale === "mr"
                    ? "ऐकणे थांबवा"
                    : "Stop Listening"}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleStartVoice()}
                className="inline-flex items-center gap-1.5 min-h-9 px-3.5 py-1.5 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-xs font-bold cursor-pointer transition-colors"
              >
                <Microphone size={15} weight="bold" />
                <span>{activeMeta.speakButtonLabel}</span>
              </button>
            )}

            {orbState === "speaking" && (
              <button
                type="button"
                onClick={() => {
                  cleanupSpeakMeter();
                  setOrbState("idle");
                }}
                className="inline-flex items-center gap-1 min-h-9 px-2.5 py-1.5 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-[#0B2545] text-xs font-semibold cursor-pointer"
              >
                <Stop size={13} weight="fill" />
                <span>{locale === "hi" ? "रोकें" : locale === "mr" ? "थांबवा" : "Mute"}</span>
              </button>
            )}
          </div>
        </div>

        <p className="text-xs sm:text-sm text-[#374151] leading-relaxed">{assistantNote}</p>

        {interimSnippet && (
          <div
            aria-live="polite"
            className="rounded border border-[#BFDBFE] bg-white px-3 py-1.5 text-xs text-[#133B6B] font-medium leading-relaxed"
          >
            <span className="font-mono text-[10px] uppercase mr-1.5 text-[#1D4ED8]">Live:</span>
            {interimSnippet}
          </div>
        )}
      </div>
    </div>
  );
}
