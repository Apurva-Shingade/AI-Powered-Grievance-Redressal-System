"use client";

import { useEffect, useRef, useState } from "react";
import {
  Bell,
  Camera,
  CheckCircle2,
  MousePointerClick,
  ShieldAlert,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  installSoundUnlock,
  playAlert,
  playClick,
  playNotification,
  playSnap,
  playSuccess,
  setSoundVolume,
  toggleSoundMuted,
  useSoundPreferences,
} from "@/lib/sound";

const PREVIEW_ITEMS = [
  { key: "success", label: "Success Chime", hint: "Submit / OTP / Approve", icon: CheckCircle2, play: () => playSuccess({ ignoreMute: true }) },
  { key: "notification", label: "Policy Notice", hint: "V1–V4 / Reminder", icon: Bell, play: () => playNotification({ ignoreMute: true }) },
  { key: "alert", label: "Alert Pulse", hint: "SLA / Security / Error", icon: ShieldAlert, play: () => playAlert({ ignoreMute: true }) },
  { key: "snap", label: "Camera Snap", hint: "Photo captured", icon: Camera, play: () => playSnap({ ignoreMute: true }) },
  { key: "click", label: "Subtle Click", hint: "Button / tab tap", icon: MousePointerClick, play: () => playClick({ ignoreMute: true }) },
] as const;

export default function SoundControl() {
  const { muted, volume } = useSoundPreferences();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    installSoundUnlock();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const handleToggleMute = () => {
    const nextMuted = toggleSoundMuted();
    if (!nextMuted) {
      playClick();
    }
  };

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <div
        role="group"
        aria-label="Sound effects controls"
        className="inline-flex items-center overflow-hidden rounded border border-[#D1CCC0] bg-[#FCFBFA]"
      >
        <button
          type="button"
          onClick={handleToggleMute}
          aria-pressed={muted}
          aria-label={muted ? "Unmute interface sound effects" : "Mute interface sound effects"}
          title={muted ? "Sound muted — click to turn on" : "Sound on — click to mute"}
          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold transition-colors cursor-pointer ${
            muted
              ? "bg-[#EFECE6] text-[#6B7280] hover:bg-[#E2DED5]"
              : "bg-[#FCFBFA] text-[#0B2545] hover:bg-[#EFECE6]"
          }`}
        >
          {muted ? (
            <VolumeX className="size-3.5 text-[#6B7280]" aria-hidden="true" />
          ) : (
            <Volume2 className="size-3.5 text-[#133B6B]" aria-hidden="true" />
          )}
          <span className="hidden sm:inline">{muted ? "Muted" : "Sound"}</span>
        </button>

        <span className="h-3.5 w-px bg-[#D1CCC0]" aria-hidden="true" />

        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label="Open sound settings and previews"
          title="Sound Settings & Previews"
          className={`inline-flex items-center px-1.5 py-0.5 text-[11px] transition-colors cursor-pointer ${
            open
              ? "bg-[#0B2545] text-white"
              : "bg-[#FCFBFA] text-[#374151] hover:bg-[#EFECE6]"
          }`}
        >
          <SlidersHorizontal className="size-3" aria-hidden="true" />
        </button>
      </div>

      {open && (
        <div
          role="dialog"
          aria-label="Sound settings"
          className="absolute right-0 top-full z-50 mt-2 w-64 rounded-lg border border-[#D1CCC0] bg-[#FCFBFA] p-3 text-[#1F2937] shadow-lg"
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E2DED5]">
            <div className="text-xs font-bold text-[#0B2545]">Sound Settings</div>
            <button
              type="button"
              onClick={handleToggleMute}
              className={`rounded-md border px-2 py-0.5 text-[11px] font-bold transition-colors cursor-pointer ${
                muted
                  ? "border-[#D1CCC0] bg-[#EFECE6] text-[#4B5563] hover:bg-[#E2DED5]"
                  : "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857] hover:bg-[#D1FAE5]"
              }`}
            >
              {muted ? "Sound Off" : "Sound On"}
            </button>
          </div>

          <div className="py-2.5 border-b border-[#E2DED5] space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <label htmlFor="lokvani-sound-volume" className="font-semibold text-[#374151]">
                Volume
              </label>
              <span className="font-mono font-bold text-[#0B2545]">
                {muted ? "0%" : `${Math.round(volume * 100)}%`}
              </span>
            </div>
            <input
              id="lokvani-sound-volume"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(event) => setSoundVolume(Number.parseFloat(event.target.value))}
              className="h-1.5 w-full cursor-pointer accent-[#0B2545]"
            />
          </div>

          <div className="pt-2 space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280] px-1">
              Preview Sounds
            </div>
            {PREVIEW_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={item.play}
                  className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-[#EFECE6] cursor-pointer"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Icon className="size-3.5 text-[#133B6B] shrink-0" aria-hidden="true" />
                    <span className="truncate font-semibold text-[#0B2545]">{item.label}</span>
                  </span>
                  <span className="text-[10px] text-[#6B7280] shrink-0">{item.hint}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
