"use client";

import { useSyncExternalStore } from "react";
import { Howl, Howler } from "howler";

export type SoundEffectName = "success" | "alert" | "notification" | "snap" | "click";

export const SOUND_MUTED_KEY = "lokvani_sound_muted";
export const SOUND_VOLUME_KEY = "lokvani_sound_volume";
export const DEFAULT_SOUND_VOLUME = 0.35;

const SOUND_CHANGE_EVENT = "lokvani-sound-changed";

const RELATIVE_GAIN: Record<SoundEffectName, number> = {
  success: 1.0,
  alert: 0.9,
  notification: 0.85,
  snap: 0.8,
  click: 0.25,
};

const howlCache = new Map<SoundEffectName, Howl>();
let fallbackAudioCtx: AudioContext | null = null;
let unlockListenersInstalled = false;
let audioUnlocked = false;

let cachedPrefsKey = "";
let cachedPrefsSnapshot: { muted: boolean; volume: number } = {
  muted: false,
  volume: DEFAULT_SOUND_VOLUME,
};
const SERVER_PREFS_SNAPSHOT = { muted: false, volume: DEFAULT_SOUND_VOLUME };

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SOUND_VOLUME;
  return Math.min(1, Math.max(0, Number(value.toFixed(2))));
}

function emitSoundChange(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(SOUND_CHANGE_EVENT));
}

export function isSoundMuted(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(SOUND_MUTED_KEY) === "true";
  } catch {
    return false;
  }
}

export function getSoundVolume(): number {
  if (typeof window === "undefined") return DEFAULT_SOUND_VOLUME;
  try {
    const raw = window.localStorage.getItem(SOUND_VOLUME_KEY);
    if (raw === null || raw.trim() === "") return DEFAULT_SOUND_VOLUME;
    return clampVolume(Number.parseFloat(raw));
  } catch {
    return DEFAULT_SOUND_VOLUME;
  }
}

export function setSoundMuted(muted: boolean): boolean {
  if (typeof window === "undefined") return muted;
  try {
    window.localStorage.setItem(SOUND_MUTED_KEY, muted ? "true" : "false");
    Howler.mute(muted);
  } catch {
    // Ignore storage/audio errors in restricted browsers.
  }
  emitSoundChange();
  return muted;
}

export function toggleSoundMuted(): boolean {
  return setSoundMuted(!isSoundMuted());
}

export function setSoundVolume(volume: number): number {
  const safe = clampVolume(volume);
  if (typeof window === "undefined") return safe;
  try {
    window.localStorage.setItem(SOUND_VOLUME_KEY, String(safe));
    Howler.volume(safe);
    if (safe > 0 && isSoundMuted()) {
      window.localStorage.setItem(SOUND_MUTED_KEY, "false");
      Howler.mute(false);
    }
  } catch {
    // Ignore storage/audio errors in restricted browsers.
  }
  emitSoundChange();
  return safe;
}

function subscribeSoundPrefs(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (!event.key || event.key === SOUND_MUTED_KEY || event.key === SOUND_VOLUME_KEY) {
      onStoreChange();
    }
  };
  window.addEventListener(SOUND_CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(SOUND_CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

function getSoundPrefsSnapshot(): { muted: boolean; volume: number } {
  const muted = isSoundMuted();
  const volume = getSoundVolume();
  const nextKey = `${muted}:${volume}`;
  if (nextKey !== cachedPrefsKey) {
    cachedPrefsKey = nextKey;
    cachedPrefsSnapshot = { muted, volume };
  }
  return cachedPrefsSnapshot;
}

export function useSoundPreferences(): { muted: boolean; volume: number } {
  return useSyncExternalStore(
    subscribeSoundPrefs,
    getSoundPrefsSnapshot,
    () => SERVER_PREFS_SNAPSHOT
  );
}

function encodeSamplesToWavDataUri(samples: Float32Array, sampleRate: number): string {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

function synthesizeWavDataUri(name: SoundEffectName): string {
  const sampleRate = 22050;
  const durationSec =
    name === "success"
      ? 0.36
      : name === "alert"
      ? 0.34
      : name === "notification"
      ? 0.28
      : name === "snap"
      ? 0.09
      : 0.045;
  const totalSamples = Math.floor(sampleRate * durationSec);
  const out = new Float32Array(totalSamples);

  const envelope = (t: number, start: number, dur: number, attack = 0.008) => {
    const local = t - start;
    if (local < 0 || local > dur) return 0;
    if (local < attack) return local / attack;
    return Math.exp(-((local - attack) / Math.max(0.01, dur * 0.38)));
  };

  for (let i = 0; i < totalSamples; i += 1) {
    const t = i / sampleRate;
    let sample = 0;

    if (name === "success") {
      // Warm civic ascending chime: C5 -> G5
      sample += Math.sin(2 * Math.PI * 523.25 * t) * envelope(t, 0, 0.22) * 0.42;
      sample += Math.sin(2 * Math.PI * 783.99 * t) * envelope(t, 0.1, 0.25) * 0.45;
      sample += Math.sin(2 * Math.PI * 1046.5 * t) * envelope(t, 0.1, 0.18) * 0.1;
    } else if (name === "alert") {
      // Muted caution double pulse: A4 -> F4
      const tri = (freq: number) => (2 / Math.PI) * Math.asin(Math.sin(2 * Math.PI * freq * t));
      sample += tri(440) * envelope(t, 0, 0.13, 0.006) * 0.42;
      sample += tri(349.23) * envelope(t, 0.15, 0.17, 0.006) * 0.46;
    } else if (name === "notification") {
      // Soft single bell ping: E5 with subtle overtone
      sample += Math.sin(2 * Math.PI * 659.25 * t) * envelope(t, 0, 0.27, 0.005) * 0.45;
      sample += Math.sin(2 * Math.PI * 1318.5 * t) * envelope(t, 0, 0.14, 0.004) * 0.12;
    } else if (name === "snap") {
      // Crisp deterministic shutter burst
      const pseudoNoise = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
      const white = (pseudoNoise - Math.floor(pseudoNoise)) * 2 - 1;
      const body = Math.sin(2 * Math.PI * 190 * t) * envelope(t, 0, 0.04, 0.002) * 0.35;
      const click = white * envelope(t, 0, 0.025, 0.001) * 0.45;
      const latch = white * envelope(t, 0.036, 0.03, 0.001) * 0.22;
      sample = body + click + latch;
    } else {
      // Subtle micro-click for UI taps
      sample += Math.sin(2 * Math.PI * 920 * t) * envelope(t, 0, 0.04, 0.002) * 0.45;
    }

    out[i] = sample;
  }

  return encodeSamplesToWavDataUri(out, sampleRate);
}

function resumeAudioContexts(): void {
  try {
    if (Howler.ctx && Howler.ctx.state === "suspended") {
      void Howler.ctx.resume().catch(() => {});
    }
    if (fallbackAudioCtx && fallbackAudioCtx.state === "suspended") {
      void fallbackAudioCtx.resume().catch(() => {});
    }
    audioUnlocked = true;
  } catch {
    // Autoplay policies may still block outside gestures; never throw.
  }
}

export function installSoundUnlock(): void {
  if (typeof window === "undefined" || unlockListenersInstalled) return;
  unlockListenersInstalled = true;

  const unlockHandler = () => {
    resumeAudioContexts();
    if (audioUnlocked) {
      window.removeEventListener("pointerdown", unlockHandler);
      window.removeEventListener("keydown", unlockHandler);
      window.removeEventListener("touchend", unlockHandler);
    }
  };

  window.addEventListener("pointerdown", unlockHandler, { passive: true });
  window.addEventListener("keydown", unlockHandler, { passive: true });
  window.addEventListener("touchend", unlockHandler, { passive: true });
}

function getOrCreateFallbackContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    if (!fallbackAudioCtx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      fallbackAudioCtx = new Ctx();
    }
    if (fallbackAudioCtx.state === "suspended") {
      void fallbackAudioCtx.resume().catch(() => {});
    }
    return fallbackAudioCtx;
  } catch {
    return null;
  }
}

function playWebAudioFallback(name: SoundEffectName, gainLevel: number): void {
  const ctx = getOrCreateFallbackContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const playTone = (
      freq: number,
      startOffset: number,
      duration: number,
      type: OscillatorType,
      peak: number
    ) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.linearRampToValueAtTime(peak * gainLevel, now + startOffset + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    if (name === "success") {
      playTone(523.25, 0, 0.2, "sine", 0.35);
      playTone(783.99, 0.1, 0.24, "sine", 0.38);
    } else if (name === "alert") {
      playTone(440, 0, 0.12, "triangle", 0.35);
      playTone(349.23, 0.15, 0.16, "triangle", 0.38);
    } else if (name === "notification") {
      playTone(659.25, 0, 0.24, "sine", 0.36);
    } else if (name === "snap") {
      playTone(220, 0, 0.04, "square", 0.2);
      playTone(1200, 0.02, 0.03, "triangle", 0.18);
    } else {
      playTone(920, 0, 0.04, "sine", 0.28);
    }
  } catch {
    // Playback fallback failed silently by design.
  }
}

function getOrCreateHowl(name: SoundEffectName): Howl | null {
  if (typeof window === "undefined") return null;
  const existing = howlCache.get(name);
  if (existing) return existing;

  try {
    const wavUri = synthesizeWavDataUri(name);
    const howl = new Howl({
      src: [wavUri],
      format: ["wav"],
      preload: true,
      volume: Math.min(1, getSoundVolume() * RELATIVE_GAIN[name]),
      onloaderror: () => {
        playWebAudioFallback(name, Math.min(1, getSoundVolume() * RELATIVE_GAIN[name]));
      },
      onplayerror: () => {
        playWebAudioFallback(name, Math.min(1, getSoundVolume() * RELATIVE_GAIN[name]));
      },
    });
    howlCache.set(name, howl);
    return howl;
  } catch {
    return null;
  }
}

function playSound(name: SoundEffectName, options?: { ignoreMute?: boolean }): void {
  if (typeof window === "undefined") return;
  try {
    installSoundUnlock();
    if (!options?.ignoreMute && isSoundMuted()) return;

    const baseVolume = getSoundVolume();
    if (!options?.ignoreMute && baseVolume <= 0) return;

    const targetVolume = Math.min(
      1,
      Math.max(0.05, (baseVolume > 0 ? baseVolume : DEFAULT_SOUND_VOLUME) * RELATIVE_GAIN[name])
    );

    resumeAudioContexts();
    Howler.mute(Boolean(!options?.ignoreMute && isSoundMuted()));
    Howler.volume(baseVolume > 0 ? baseVolume : DEFAULT_SOUND_VOLUME);

    const howl = getOrCreateHowl(name);
    if (!howl) {
      playWebAudioFallback(name, targetVolume);
      return;
    }

    howl.volume(Math.min(1, RELATIVE_GAIN[name]));
    howl.play();
  } catch {
    try {
      playWebAudioFallback(name, Math.min(1, DEFAULT_SOUND_VOLUME * RELATIVE_GAIN[name]));
    } catch {
      // Never break user workflows if sound playback fails or is blocked.
    }
  }
}

/** Play a subtle ascending chime for grievance submission, OTP verification, or repair approval. */
export function playSuccess(options?: { ignoreMute?: boolean }): void {
  playSound("success", options);
}

/** Play a calm caution pulse for SLA breach, escalation, rejection, or security block. */
export function playAlert(options?: { ignoreMute?: boolean }): void {
  playSound("alert", options);
}

/** Play a soft bell ping for live policy updates (V1–V4) or citizen reminder notifications. */
export function playNotification(options?: { ignoreMute?: boolean }): void {
  playSound("notification", options);
}

/** Play a short shutter snap when a camera evidence photo is captured. */
export function playSnap(options?: { ignoreMute?: boolean }): void {
  playSound("snap", options);
}

/** Play a very subtle low-volume click for buttons and tabs. */
export function playClick(options?: { ignoreMute?: boolean }): void {
  playSound("click", options);
}
