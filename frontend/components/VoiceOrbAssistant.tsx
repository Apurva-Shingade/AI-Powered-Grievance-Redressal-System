"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Orb, type OrbState } from "orb-ui";
import {
  ArrowCounterClockwise,
  Microphone,
  MicrophoneSlash,
  Sparkle,
  SpeakerHigh,
  Stop,
} from "@phosphor-icons/react";
import type { Locale } from "@/components/LanguageContext";
import { cleanVoiceTranscriptApi } from "@/lib/grievance-api";
import {
  detectLanguageFromText,
  LOCALE_META,
  pickSpeechVoice,
  toBcp47Locale,
} from "@/lib/language-detect";
import {
  appendWithOverlapDedupe,
  cleanVoiceTranscript,
  mergeSpeechSegments,
} from "@/lib/voice-cleanup";

interface SpeechRecognitionAlt {
  transcript: string;
  confidence?: number;
}
interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlt;
}
interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives?: number;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onnomatch?: (() => void) | null;
  onerror: ((e?: { error?: string }) => void) | null;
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

interface CleanupSummary {
  rawText: string;
  cleanedText: string;
  removedCount: number;
  correctedWords: string[];
  method: "gemini_refiner" | "deterministic_cleanup" | "client_instant";
  injectionDetected?: boolean;
}

function pickBestAlternative(result: SpeechRecognitionResultLike): string {
  const count = Math.max(1, Number(result.length || 1));
  let bestText = result[0]?.transcript?.trim() ?? "";
  let bestScore = typeof result[0]?.confidence === "number" ? result[0].confidence : -1;
  for (let idx = 1; idx < count; idx += 1) {
    const alt = result[idx];
    const txt = alt?.transcript?.trim() ?? "";
    if (!txt) continue;
    const score = typeof alt?.confidence === "number" ? alt.confidence : -1;
    if (score > bestScore) {
      bestScore = score;
      bestText = txt;
    }
  }
  return bestText;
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
  const [cleaning, setCleaning] = useState(false);
  const [cleanupSummary, setCleanupSummary] = useState<CleanupSummary | null>(null);
  const [assistantNote, setAssistantNote] = useState<string>(
    "Tap Speak to dictate directly into your grievance. Messy fillers, repeats, and typos are filtered automatically."
  );

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const meterTimerRef = useRef<number | null>(null);
  const speakTimerRef = useRef<number | null>(null);
  const speakTimeoutRef = useRef<number | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const shouldListenRef = useRef<boolean>(false);
  const restartCountRef = useRef<number>(0);

  const baseTextRef = useRef<string>("");
  const committedFinalRef = useRef<string>("");
  const latestSpokenRef = useRef<string>("");
  const localeRef = useRef<Locale>(locale);
  const currentTextRef = useRef<string>(currentText);
  const lastFeedbackKeyRef = useRef<number>(0);
  const attachRecognitionRef = useRef<
    ((SpeechRec: new () => SpeechRecognitionLike, startLoc: Locale) => SpeechRecognitionLike) | null
  >(null);

  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);

  useEffect(() => {
    currentTextRef.current = currentText;
  }, [currentText]);

  const cleanupRestartTimer = useCallback(() => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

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
      shouldListenRef.current = false;
      cleanupRestartTimer();
      cleanupAudioMeter();
      cleanupSpeakMeter();
      recognitionRef.current?.stop();
    };
  }, [cleanupAudioMeter, cleanupRestartTimer, cleanupSpeakMeter]);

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

  const runTranscriptCleanup = useCallback(
    async (rawInput: string, targetLocale: Locale, opts?: { speakAck?: boolean }) => {
      const trimmed = rawInput.trim();
      if (!trimmed) return;

      // 1. Instant local cleanup so the citizen never waits to see clean text.
      const local = cleanVoiceTranscript(trimmed, targetLocale, {
        finalizePunctuation: true,
      });
      if (local.changed) {
        onLiveTranscript(local.cleanedText, {
          isFinal: true,
          source: "Voice Dictation",
        });
        setCleanupSummary({
          rawText: trimmed,
          cleanedText: local.cleanedText,
          removedCount: local.removedCount,
          correctedWords: local.correctedWords,
          method: "client_instant",
        });
      }

      // 2. Backend AI + deterministic refinement (filters jumbled phrasing, typos, and unsafe commands).
      setCleaning(true);
      try {
        const refined = await cleanVoiceTranscriptApi(trimmed, targetLocale, true);
        if (refined.cleanedText) {
          onLiveTranscript(refined.cleanedText, {
            isFinal: true,
            source: "Voice Dictation",
          });
          const detected = detectLanguageFromText(refined.cleanedText, targetLocale);
          if (detected !== localeRef.current) {
            onLocaleDetected(detected);
          }
          if (refined.changed || refined.injectionDetected || local.changed) {
            setCleanupSummary({
              rawText: trimmed,
              cleanedText: refined.cleanedText,
              removedCount: Math.max(local.removedCount, refined.removedCount),
              correctedWords: Array.from(
                new Set([...local.correctedWords, ...refined.correctedWords])
              ).slice(0, 12),
              method: refined.method,
              injectionDetected: refined.injectionDetected,
            });
          }
          if (opts?.speakAck) {
            const ack = refined.injectionDetected
              ? "Voice transcript cleaned. Non-grievance command words were removed so only your civic issue is submitted."
              : detected === "hi"
              ? "आवाज़ से विवरण साफ़ करके जोड़ दिया गया है। अब नीचे अपना GPS स्थान चुनें और AI जांच चलाएं।"
              : detected === "mr"
              ? "तुमचा आवाज मजकूर स्वच्छ करून जोडला गेला आहे. आता खाली तुमचे GPS ठिकाण निवडा आणि AI तपासणी करा."
              : "Voice transcript captured and cleaned. Review the statement and pin your GPS location below.";
            speakResponse(ack, detected);
          }
        }
      } catch {
        // Keep instant local cleanup intact if backend endpoint is temporarily unreachable.
        if (opts?.speakAck) {
          const ack =
            targetLocale === "hi"
              ? "आवाज़ से विवरण जुड़ गया है। अब नीचे अपना GPS स्थान चुनें और AI जांच चलाएं।"
              : targetLocale === "mr"
              ? "तुमचा आवाज मजकूर जोडला गेला आहे. आता खाली तुमचे GPS ठिकाण निवडा आणि AI तपासणी करा."
              : "Voice transcript captured directly into your grievance. Review details and capture GPS below.";
          speakResponse(ack, targetLocale);
        }
      } finally {
        setCleaning(false);
      }
    },
    [onLiveTranscript, onLocaleDetected, speakResponse]
  );

  const handleStopVoice = useCallback(() => {
    shouldListenRef.current = false;
    cleanupRestartTimer();
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore already-stopped recognition instance
    }
    recognitionRef.current = null;
    cleanupAudioMeter();
    setInterimSnippet("");

    const capturedRaw = appendWithOverlapDedupe(
      baseTextRef.current,
      latestSpokenRef.current || committedFinalRef.current
    ).trim();
    const fallbackText = currentTextRef.current.trim();
    const targetText = capturedRaw || fallbackText;
    const activeLoc = detectLanguageFromText(targetText, localeRef.current);

    if (capturedRaw) {
      if (activeLoc !== localeRef.current) {
        onLocaleDetected(activeLoc);
      }
      void runTranscriptCleanup(capturedRaw, activeLoc, { speakAck: true });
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
  }, [cleanupAudioMeter, cleanupRestartTimer, onLocaleDetected, runTranscriptCleanup]);

  const attachRecognition = useCallback(
    (SpeechRec: new () => SpeechRecognitionLike, startLoc: Locale) => {
      const rec = new SpeechRec();
      rec.lang = toBcp47Locale(startLoc);
      rec.interimResults = true;
      rec.continuous = true;
      if ("maxAlternatives" in rec) {
        rec.maxAlternatives = 3;
      }

      rec.onresult = (event: SpeechRecognitionEventLike) => {
        const segments: Array<{ text: string; isFinal: boolean }> = [];
        for (let i = 0; i < event.results.length; i += 1) {
          const res = event.results[i];
          if (!res) continue;
          const chunk = pickBestAlternative(res);
          if (!chunk) continue;
          segments.push({ text: chunk, isFinal: Boolean(res.isFinal) });
        }

        const merged = mergeSpeechSegments(segments);
        const sessionFinal = appendWithOverlapDedupe(committedFinalRef.current, merged.finalText);
        const liveSpoken = appendWithOverlapDedupe(sessionFinal, merged.interimText);
        latestSpokenRef.current = liveSpoken;
        setInterimSnippet(merged.interimText);

        // Clean fillers & repeats live while preserving unfinished interim words cleanly.
        const combinedRaw = appendWithOverlapDedupe(baseTextRef.current, liveSpoken);
        const instant = cleanVoiceTranscript(combinedRaw, localeRef.current, {
          finalizePunctuation: false,
        });
        const display = instant.cleanedText || combinedRaw;
        const detected = detectLanguageFromText(display, localeRef.current);
        if (detected !== localeRef.current) {
          onLocaleDetected(detected);
        }
        onLiveTranscript(display, {
          isFinal: !merged.interimText,
          source: "Voice Dictation",
        });
      };

      rec.onnomatch = () => {
        setAssistantNote("Didn't catch that clearly — please speak closer to the mic or tap Clean Text.");
      };

      rec.onerror = (evt) => {
        const code = evt?.error || "";
        if (code === "no-speech" && shouldListenRef.current && restartCountRef.current < 4) {
          // Mild pause — let onend resume seamlessly.
          return;
        }
        shouldListenRef.current = false;
        cleanupRestartTimer();
        cleanupAudioMeter();
        recognitionRef.current = null;
        setInterimSnippet("");
        setOrbState("idle");
        setAssistantNote(
          startLoc === "hi"
            ? "माइक्रोफ़ोन उपलब्ध नहीं है। नीचे दिए गए सैंपल चिप्स या टाइपिंग का उपयोग करें।"
            : startLoc === "mr"
            ? "मायक्रोफोन उपलब्ध नाही. खालील नमुना बटणे किंवा टायपिंग वापरा."
            : "Microphone unavailable or blocked. Type below or click Clean Text to tidy pasted input."
        );
      };

      rec.onend = () => {
        // Persist whatever was captured before Chrome silently ended the session.
        if (latestSpokenRef.current.trim()) {
          committedFinalRef.current = appendWithOverlapDedupe(
            committedFinalRef.current,
            latestSpokenRef.current
          );
        }
        recognitionRef.current = null;

        if (shouldListenRef.current && restartCountRef.current < 4) {
          restartCountRef.current += 1;
          cleanupRestartTimer();
          restartTimerRef.current = window.setTimeout(() => {
            if (!shouldListenRef.current || !attachRecognitionRef.current) return;
            try {
              const nextRec = attachRecognitionRef.current(SpeechRec, localeRef.current);
              recognitionRef.current = nextRec;
              nextRec.start();
            } catch {
              shouldListenRef.current = false;
              cleanupAudioMeter();
              setInterimSnippet("");
              setOrbState("idle");
            }
          }, 150);
          return;
        }

        shouldListenRef.current = false;
        cleanupAudioMeter();
        setInterimSnippet("");
        setOrbState((prev) => (prev === "listening" ? "idle" : prev));
      };

      return rec;
    },
    [cleanupAudioMeter, cleanupRestartTimer, onLiveTranscript, onLocaleDetected]
  );

  useEffect(() => {
    attachRecognitionRef.current = attachRecognition;
  }, [attachRecognition]);

  const handleStartVoice = useCallback(async () => {
    cleanupSpeakMeter();
    cleanupRestartTimer();
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore stale recognition
    }

    const startLoc = localeRef.current;
    baseTextRef.current = currentTextRef.current.trim();
    committedFinalRef.current = "";
    latestSpokenRef.current = "";
    restartCountRef.current = 0;
    shouldListenRef.current = true;
    setCleanupSummary(null);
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
      shouldListenRef.current = false;
      window.setTimeout(() => {
        cleanupAudioMeter();
        const sample = LOCALE_META[startLoc];
        const merged = appendWithOverlapDedupe(baseTextRef.current, sample.sampleText);
        latestSpokenRef.current = sample.sampleText;
        onLiveTranscript(merged, { isFinal: true, source: "Voice Dictation" });
        speakResponse(sample.sampleAppliedFeedback, startLoc);
      }, 1100);
      return;
    }

    const rec = attachRecognition(SpeechRec, startLoc);
    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      shouldListenRef.current = false;
      cleanupAudioMeter();
      setOrbState("idle");
    }
  }, [
    attachRecognition,
    cleanupAudioMeter,
    cleanupRestartTimer,
    cleanupSpeakMeter,
    onLiveTranscript,
    speakResponse,
  ]);

  const handleManualClean = () => {
    const raw = currentTextRef.current.trim();
    if (!raw || cleaning || orbState === "listening") return;
    void runTranscriptCleanup(raw, localeRef.current, { speakAck: false });
  };

  const handleRestoreRaw = () => {
    if (!cleanupSummary) return;
    onLiveTranscript(cleanupSummary.rawText, {
      isFinal: true,
      source: "Voice Dictation",
    });
    setCleanupSummary(null);
    setAssistantNote("Restored original raw transcript.");
  };

  const activeMeta = LOCALE_META[locale];
  const stateBadge =
    orbState === "listening"
      ? `LISTENING · ${activeMeta.bcp47}`
      : cleaning
      ? "CLEANING · FILTER"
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
                : cleaning
                ? "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]"
                : orbState === "speaking"
                ? "bg-[#ECFDF5] text-[#138808] border-[#A7F3D0]"
                : "bg-white text-[#133B6B] border-[#D1CCC0]"
            }`}
          >
            <SpeakerHigh size={13} weight="bold" />
            <span>{stateBadge}</span>
          </span>

          <div className="flex flex-wrap items-center gap-2">
            {orbState !== "listening" && currentText.trim().length > 0 && (
              <button
                type="button"
                disabled={cleaning}
                onClick={handleManualClean}
                className="inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-[#0B2545] text-xs font-semibold cursor-pointer disabled:opacity-50 transition-colors"
              >
                <Sparkle size={14} weight="bold" className="text-[#138808]" />
                <span>{cleaning ? "Cleaning..." : "Clean Messy Words"}</span>
              </button>
            )}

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
                <span>Speak</span>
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

        {cleanupSummary && (
          <div className="rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-xs text-[#065F46] flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5 min-w-0">
              <div className="font-semibold">
                {cleanupSummary.injectionDetected
                  ? "Filtered messy words & removed an unauthorized command — only your civic issue remains."
                  : `Transcript cleaned (${cleanupSummary.method === "gemini_refiner" ? "AI + Filter" : "Instant Filter"})` +
                    (cleanupSummary.removedCount > 0
                      ? ` · Removed ${cleanupSummary.removedCount} filler/repeated word(s)`
                      : "")}
              </div>
              {cleanupSummary.correctedWords.length > 0 && (
                <div className="font-mono text-[10px] text-[#047857] truncate">
                  Fixed: {cleanupSummary.correctedWords.slice(0, 4).join(", ")}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={handleRestoreRaw}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#A7F3D0] bg-white hover:bg-[#D1FAE5] text-[11px] font-semibold text-[#065F46] cursor-pointer shrink-0"
            >
              <ArrowCounterClockwise size={12} weight="bold" />
              <span>Undo</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
