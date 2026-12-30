"use client";

import { useEffect, useState } from "react";
import { Square, Volume2 } from "lucide-react";
import type { Locale } from "@/components/LanguageContext";
import { LOCALE_META, pickSpeechVoice, toBcp47Locale } from "@/lib/language-detect";

interface VoiceRelayButtonProps {
  text: string;
  language?: string | null;
  secondaryText?: string | null;
  compact?: boolean;
  labelOverride?: string;
}

function normalizeLocale(raw?: string | null): Locale {
  if (raw === "hi" || raw === "mr" || raw === "en") return raw;
  return "en";
}

export default function VoiceRelayButton({
  text,
  language,
  secondaryText,
  compact = false,
  labelOverride,
}: VoiceRelayButtonProps) {
  const [speaking, setSpeaking] = useState(false);
  const lang = normalizeLocale(language);
  const meta = LOCALE_META[lang];

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const handleToggleSpeak = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      return;
    }
    const synth = window.speechSynthesis;
    if (speaking) {
      synth.cancel();
      setSpeaking(false);
      return;
    }
    const spokenParts = [text.trim(), (secondaryText || "").trim()].filter(Boolean);
    if (spokenParts.length === 0) return;

    synth.cancel();
    const bcp47 = toBcp47Locale(lang);
    const speakNow = () => {
      const utterance = new SpeechSynthesisUtterance(spokenParts.join(". "));
      utterance.lang = bcp47;
      const matched = pickSpeechVoice(synth.getVoices(), bcp47);
      if (matched) utterance.voice = matched;
      utterance.rate = 0.96;
      utterance.onend = () => setSpeaking(false);
      utterance.onerror = () => setSpeaking(false);
      setSpeaking(true);
      synth.speak(utterance);
    };

    if (synth.getVoices().length === 0) {
      let fired = false;
      const onVoices = () => {
        if (fired) return;
        fired = true;
        synth.removeEventListener("voiceschanged", onVoices);
        speakNow();
      };
      synth.addEventListener("voiceschanged", onVoices);
      window.setTimeout(onVoices, 250);
    } else {
      speakNow();
    }
  };

  const label =
    labelOverride ||
    (speaking
      ? lang === "hi"
        ? "रोकें"
        : lang === "mr"
        ? "थांबवा"
        : "Stop"
      : lang === "hi"
      ? `सुनें (${meta.nativeLabel})`
      : lang === "mr"
      ? `ऐका (${meta.nativeLabel})`
      : `Listen (${meta.nativeLabel})`);

  return (
    <button
      type="button"
      onClick={handleToggleSpeak}
      aria-pressed={speaking}
      title={
        speaking
          ? "Stop voice playback"
          : `Play citizen voiceover in ${meta.nativeLabel} (${meta.bcp47})`
      }
      className={`inline-flex items-center gap-1.5 rounded-md border font-bold transition-colors cursor-pointer ${
        compact ? "h-8 px-2.5 text-[11px]" : "h-9 px-3 text-xs"
      } ${
        speaking
          ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] hover:bg-[#FEE2E2]"
          : "border-[#BFDBFE] bg-[#EFF6FF] text-[#133B6B] hover:bg-[#DBEAFE]"
      }`}
    >
      {speaking ? (
        <Square className={compact ? "size-3 fill-current" : "size-3.5 fill-current"} />
      ) : (
        <Volume2 className={compact ? "size-3.5" : "size-4"} />
      )}
      <span>{label}</span>
    </button>
  );
}
