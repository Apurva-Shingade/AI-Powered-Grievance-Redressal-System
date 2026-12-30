"use client";

import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  Send,
  Volume2,
  X,
} from "lucide-react";

import { useLanguage, type Locale } from "@/components/LanguageContext";
import {
  LOCALE_META,
  detectLanguageFromText,
  pickSpeechVoice,
  toBcp47Locale,
} from "@/lib/language-detect";
import {
  appendWithOverlapDedupe,
  cleanVoiceTranscript,
  mergeSpeechSegments,
} from "@/lib/voice-cleanup";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

interface CitizenReplyDialogProps {
  open: boolean;
  ticketId: string;
  officerName?: string;
  officerQuestion: string;
  initialMode?: "TEXT" | "VOICE";
  submitting: boolean;
  errorMsg?: string;
  onClose: () => void;
  onSubmit: (payload: {
    message: string;
    inputMode: "TEXT" | "VOICE";
    language: Locale;
  }) => Promise<void>;
}

const LANGUAGES: Locale[] = ["en", "hi", "mr"];

export default function CitizenReplyDialog({
  open,
  ticketId,
  officerName,
  officerQuestion,
  initialMode = "TEXT",
  submitting,
  errorMsg,
  onClose,
  onSubmit,
}: CitizenReplyDialogProps) {
  const { locale, setLocale } = useLanguage();
  const [replyText, setReplyText] = useState("");
  const [interimText, setInterimText] = useState("");
  const [inputMode, setInputMode] = useState<"TEXT" | "VOICE">(initialMode);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const [localError, setLocalError] = useState("");
  const [audioPreviewUrl, setAudioPreviewUrl] = useState<string>("");
  const [audioSeconds, setAudioSeconds] = useState<number>(0);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioTimerRef = useRef<number | null>(null);
  const baseTextRef = useRef("");
  const autoStartedRef = useRef(false);

  const stopAudioRecorder = () => {
    if (audioTimerRef.current !== null) {
      window.clearInterval(audioTimerRef.current);
      audioTimerRef.current = null;
    }
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
    } catch {
      // Ignore already-stopped recorder
    }
    mediaRecorderRef.current = null;
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
  };

  const stopListening = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore stop errors when already inactive
    }
    recognitionRef.current = null;
    stopAudioRecorder();
    setListening(false);
    setInterimText("");
  };

  const startListening = (targetLang: Locale) => {
    if (typeof window === "undefined") return;
    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) {
      setVoiceError(
        "Voice dictation is not supported in this browser. You can type your reply below."
      );
      return;
    }

    stopListening();
    setVoiceError("");
    setLocalError("");
    setInputMode("VOICE");

    try {
      const recognition = new Ctor();
      recognition.lang = toBcp47Locale(targetLang);
      recognition.continuous = true;
      recognition.interimResults = true;
      baseTextRef.current = replyText.trim();

      recognition.onresult = (event) => {
        const segments: Array<{ text: string; isFinal: boolean }> = [];
        for (let i = 0; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result?.[0]?.transcript?.trim() || "";
          if (!text) continue;
          segments.push({ text, isFinal: Boolean(result.isFinal) });
        }
        const merged = mergeSpeechSegments(segments);
        const combinedRaw = appendWithOverlapDedupe(baseTextRef.current, merged.finalText);
        const cleaned = cleanVoiceTranscript(combinedRaw, targetLang, {
          finalizePunctuation: false,
        });
        const display = cleaned.cleanedText || combinedRaw;
        if (merged.finalText.trim()) {
          setReplyText(display);
          setInputMode("VOICE");
          const detected = detectLanguageFromText(display, targetLang);
          if (detected !== targetLang) setLocale(detected);
        }
        setInterimText(merged.interimText.trim());
      };

      recognition.onerror = (event) => {
        if (event?.error === "not-allowed" || event?.error === "service-not-allowed") {
          setVoiceError(
            "Microphone permission denied. Please allow mic access or type your reply below."
          );
        } else if (event?.error && event.error !== "aborted" && event.error !== "no-speech") {
          setVoiceError(`Voice recognition error (${event.error}). Try again or type below.`);
        }
        setListening(false);
        setInterimText("");
      };

      recognition.onend = () => {
        setListening(false);
        setInterimText("");
      };

      recognitionRef.current = recognition;
      recognition.start();
      setListening(true);

      // Record playable audio preview alongside dictation when MediaRecorder is available.
      if (
        typeof navigator !== "undefined" &&
        navigator.mediaDevices?.getUserMedia &&
        typeof MediaRecorder !== "undefined"
      ) {
        audioChunksRef.current = [];
        setAudioSeconds(0);
        void navigator.mediaDevices
          .getUserMedia({ audio: true })
          .then((stream) => {
            mediaStreamRef.current = stream;
            const recorder = new MediaRecorder(stream);
            mediaRecorderRef.current = recorder;
            recorder.ondataavailable = (ev) => {
              if (ev.data && ev.data.size > 0) {
                audioChunksRef.current.push(ev.data);
              }
            };
            recorder.onstop = () => {
              if (audioChunksRef.current.length > 0) {
                const blob = new Blob(audioChunksRef.current, {
                  type: recorder.mimeType || "audio/webm",
                });
                setAudioPreviewUrl((prev) => {
                  if (prev) URL.revokeObjectURL(prev);
                  return URL.createObjectURL(blob);
                });
              }
              stream.getTracks().forEach((t) => t.stop());
            };
            recorder.start();
            audioTimerRef.current = window.setInterval(() => {
              setAudioSeconds((s) => s + 1);
            }, 1000);
          })
          .catch(() => {
            // Dictation continues smoothly even if recorder stream isn't granted separately.
          });
      }
    } catch {
      setVoiceError("Could not start microphone right now. Please type your reply below.");
      setListening(false);
    }
  };

  useEffect(() => {
    if (!open) return undefined;
    if (initialMode === "VOICE" && !autoStartedRef.current) {
      autoStartedRef.current = true;
      const timer = window.setTimeout(() => {
        startListening(locale);
      }, 150);
      return () => {
        window.clearTimeout(timer);
        try {
          recognitionRef.current?.stop();
        } catch {
          // Ignore stop errors
        }
        recognitionRef.current = null;
      };
    }
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore stop errors
      }
      recognitionRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialMode]);

  if (!open) return null;

  const activeMeta = LOCALE_META[locale];

  const handleReadAloud = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(officerQuestion);
    const bcp47 = toBcp47Locale(locale);
    utterance.lang = bcp47;
    const matched = pickSpeechVoice(window.speechSynthesis.getVoices(), bcp47);
    if (matched) utterance.voice = matched;
    window.speechSynthesis.speak(utterance);
  };

  const handleClose = () => {
    stopListening();
    onClose();
  };

  const handleSend = async () => {
    stopListening();
    const combined = [replyText.trim(), interimText.trim()].filter(Boolean).join(" ").trim();
    if (combined.length < 2) {
      setLocalError("Please speak or write a short reply before sending.");
      return;
    }
    setLocalError("");
    const cleaned = cleanVoiceTranscript(combined, detectLanguageFromText(combined, locale), {
      finalizePunctuation: true,
    });
    const finalMessage = cleaned.cleanedText || combined;
    const effectiveLang = detectLanguageFromText(finalMessage, locale);
    await onSubmit({
      message: finalMessage,
      inputMode,
      language: effectiveLang,
    });
    setReplyText("");
    setInterimText("");
    if (audioPreviewUrl) {
      URL.revokeObjectURL(audioPreviewUrl);
      setAudioPreviewUrl("");
    }
    setAudioSeconds(0);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="citizen-reply-dialog-title"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-[#0B2545]/55 p-4 backdrop-blur-[1px]"
    >
      <div className="w-full max-w-lg rounded-xl border border-[#E2DED5] bg-[#FCFBFA] shadow-2xl overflow-hidden">
        {/* Top Civic Navy Header */}
        <div className="flex items-start justify-between gap-3 bg-[#0B2545] px-5 py-4 text-white">
          <div className="space-y-0.5">
            <span className="font-mono text-[11px] uppercase tracking-wider text-[#FCD34D] block">
              {ticketId} · Higher Authority Request
            </span>
            <h2
              id="citizen-reply-dialog-title"
              className="text-base sm:text-lg font-extrabold leading-snug"
            >
              Reply to Officer by Voice or Text
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close reply dialog"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-white/25 bg-white/10 text-white hover:bg-white/20 cursor-pointer shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Exact Officer Question */}
          <div className="rounded-lg border border-[#FCD34D] bg-[#FFFBEB] p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#92400E]">
                {officerName ? `Message from ${officerName}` : "Officer Request"}
              </span>
              <button
                type="button"
                onClick={handleReadAloud}
                className="inline-flex items-center gap-1 rounded border border-[#FCD34D] bg-white px-2.5 py-1 text-[11px] font-bold text-[#92400E] hover:bg-[#FEF3C7] cursor-pointer"
              >
                <Volume2 size={13} />
                <span>Listen</span>
              </button>
            </div>
            <p className="text-sm font-medium text-[#0B2545] leading-relaxed">
              {officerQuestion}
            </p>
          </div>

          {/* Language Selector */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#0B2545]">Reply Language:</span>
            <div className="inline-flex rounded-md border border-[#D1CCC0] bg-[#F7F5F0] p-0.5">
              {LANGUAGES.map((code) => {
                const active = locale === code;
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => {
                      setLocale(code);
                      if (listening) {
                        startListening(code);
                      }
                    }}
                    className={`px-3 py-1 rounded text-xs font-bold transition-colors cursor-pointer ${
                      active
                        ? "bg-[#0B2545] text-white"
                        : "text-[#4B5563] hover:text-[#0B2545]"
                    }`}
                  >
                    {LOCALE_META[code].nativeLabel}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Voice Recorder Control */}
          <div
            className={`rounded-lg border p-3.5 flex flex-wrap items-center justify-between gap-3 transition-colors ${
              listening
                ? "border-[#B91C1C] bg-[#FEF2F2]"
                : "border-[#BFDBFE] bg-[#EFF6FF]"
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`flex h-10 w-10 items-center justify-center rounded-full shrink-0 ${
                  listening
                    ? "bg-[#B91C1C] text-white animate-pulse"
                    : "bg-[#133B6B] text-white"
                }`}
              >
                {listening ? <MicOff size={18} /> : <Mic size={18} />}
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-bold text-[#0B2545]">
                  {listening
                    ? `${activeMeta.listeningLabel}${audioSeconds > 0 ? ` (${audioSeconds}s)` : ""}`
                    : `Record Audio / Dictate (${activeMeta.nativeLabel} · ${activeMeta.bcp47})`}
                </div>
                <p className="text-[11px] text-[#4B5563]">
                  {listening
                    ? "Speak clearly into your microphone. Click Stop when done."
                    : "Tap the mic to speak your reopen reason & preview audio below."}
                </p>
                {audioPreviewUrl && !listening && (
                  <audio
                    controls
                    src={audioPreviewUrl}
                    className="mt-2 h-8 w-full max-w-[260px]"
                    aria-label="Recorded voice reason playback"
                  />
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => (listening ? stopListening() : startListening(locale))}
              className={`shrink-0 h-9 px-3.5 rounded-md text-xs font-bold text-white cursor-pointer ${
                listening
                  ? "bg-[#B91C1C] hover:bg-[#991B1B]"
                  : "bg-[#133B6B] hover:bg-[#0B2545]"
              }`}
            >
              {listening ? "Stop Mic" : "Start Voice Reply"}
            </button>
          </div>

          {/* Editable Reply Box */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="citizen-reply-textarea"
                className="text-xs font-bold text-[#0B2545]"
              >
                Your Reply Message
              </label>
              <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-[#F7F5F0] border border-[#E2DED5] text-[#4B5563]">
                Mode: {inputMode === "VOICE" ? "Voice + Editable" : "Text"}
              </span>
            </div>
            <textarea
              id="citizen-reply-textarea"
              rows={4}
              value={replyText}
              onChange={(e) => {
                setReplyText(e.target.value);
                if (!listening && inputMode !== "VOICE") {
                  setInputMode("TEXT");
                }
              }}
              placeholder="Speak above or type your update here (e.g., Water pressure is still low near the main chowk)..."
              className="w-full rounded-lg border border-[#D1CCC0] bg-white px-3.5 py-2.5 text-sm text-[#0B2545] placeholder:text-[#6B7280] focus:border-[#133B6B] focus:outline-none focus:ring-1 focus:ring-[#133B6B]"
            />
            {interimText && (
              <p className="text-xs italic text-[#133B6B] bg-[#EFF6FF] rounded px-2.5 py-1 border border-[#BFDBFE]">
                Hearing: {interimText}…
              </p>
            )}
          </div>

          {(voiceError || localError || errorMsg) && (
            <div
              role="alert"
              className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-semibold text-[#B91C1C]"
            >
              {errorMsg || localError || voiceError}
            </div>
          )}

          <div className="rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 flex items-center gap-2 text-[11px] font-medium text-[#065F46]">
            <CheckCircle2 size={14} className="shrink-0 text-[#138808]" />
            <span>
              Your complaint stays open until you confirm resolution. No reply never closes a case automatically.
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-[#E2DED5]">
            <button
              type="button"
              onClick={handleClose}
              className="h-10 px-4 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#F7F5F0] text-xs font-bold text-[#0B2545] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSend()}
              className="inline-flex items-center gap-2 h-10 px-5 rounded-md bg-[#0B2545] hover:bg-[#133B6B] disabled:opacity-60 text-xs font-bold text-white cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>Sending…</span>
                </>
              ) : (
                <>
                  <Send size={14} />
                  <span>Send Reply to Officer</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
