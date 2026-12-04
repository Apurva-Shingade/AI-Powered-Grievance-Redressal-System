"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Buildings,
  Crown,
  Eye,
  EyeSlash,
  Key,
  MapPin,
  ShieldCheck,
} from "@phosphor-icons/react";
import {
  ADMIN_CREDENTIALS,
  authenticateAdminBody,
  setAdminBodySession,
  type AdminCredentialRecord,
} from "@/lib/admin-auth";
import type { AuthorityTierLevel } from "@/lib/grievance-store";

interface AdminLoginCardProps {
  onSuccess?: () => void;
  embedded?: boolean;
}

const LEVEL_OPTIONS: {
  key: AuthorityTierLevel;
  label: string;
  sublabel: string;
}[] = [
  { key: "DISTRICT", label: "District", sublabel: "Level 1 · Apex" },
  { key: "TAHSIL", label: "Tahsil", sublabel: "Level 2 · Town" },
  { key: "LOCAL_BODY", label: "Local Bodies", sublabel: "Level 3 · 6 Units" },
];

export default function AdminLoginCard({ onSuccess, embedded = false }: AdminLoginCardProps) {
  const router = useRouter();
  const [selectedLevel, setSelectedLevel] = useState<AuthorityTierLevel>("DISTRICT");
  const [identifier, setIdentifier] = useState(ADMIN_CREDENTIALS[0].username);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const bodiesForLevel = ADMIN_CREDENTIALS.filter((c) => c.level === selectedLevel);

  const handleSelectLevel = (level: AuthorityTierLevel) => {
    setSelectedLevel(level);
    setError("");
    setSuccess("");
    const first = ADMIN_CREDENTIALS.find((c) => c.level === level);
    if (first) {
      setIdentifier(first.username);
      setPassword("");
    }
  };

  const handleFillBody = (cred: AdminCredentialRecord) => {
    setSelectedLevel(cred.level);
    setIdentifier(cred.username);
    setPassword(cred.password);
    setError("");
    setSuccess("");
  };

  const handleInstantLogin = (cred: AdminCredentialRecord) => {
    setAdminBodySession(cred);
    setError("");
    setSuccess(`Authenticated as ${cred.bodyName}. Opening desk...`);
    if (onSuccess) {
      onSuccess();
    } else {
      setTimeout(() => router.push("/admin"), 250);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccess("");

    const result = authenticateAdminBody(identifier, password, selectedLevel);
    if (!result.ok) {
      setError(result.error);
      return;
    }

    setSuccess(`Signed in as ${result.record.bodyName} (${result.record.levelLabel}).`);
    if (onSuccess) {
      onSuccess();
    } else {
      setTimeout(() => router.push("/admin"), 300);
    }
  };

  return (
    <div className={embedded ? "space-y-5" : "space-y-5"}>
      <div className="space-y-2 border-b border-[#E4E4E7] pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-mono caption-3 uppercase text-[#1D4ED8]">
            <ShieldCheck size={15} weight="regular" />
            <span>Administrative Portal · Login Only</span>
          </span>
          <span className="font-mono text-[11px] font-bold uppercase px-2 py-0.5 rounded-md bg-[#F4F4F5] border border-[#E4E4E7] text-[#52525B]">
            No Self Sign Up
          </span>
        </div>
        <h2 className="heading-4 text-[#18181B]">Officer Command Sign In</h2>
        <p className="body-6 text-[#52525B]">
          Select your administrative hierarchy tier (District, Tahsil, or Local Body) and sign in with provisioned credentials.
        </p>
      </div>

      {/* 3-Tier Level Selector */}
      <div
        role="tablist"
        aria-label="Administrative Hierarchy Level"
        className="grid grid-cols-3 gap-1 rounded-xl border border-[#E4E4E7] bg-[#F4F4F5] p-1"
      >
        {LEVEL_OPTIONS.map((lvl) => {
          const active = selectedLevel === lvl.key;
          return (
            <button
              key={lvl.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleSelectLevel(lvl.key)}
              className={`flex flex-col items-center justify-center py-2 px-2 rounded-lg text-center transition-colors cursor-pointer ${
                active
                  ? "bg-[#18181B] text-white"
                  : "text-[#52525B] hover:text-[#18181B] hover:bg-white/70"
              }`}
            >
              <span className="text-xs sm:text-sm font-bold leading-tight">{lvl.label}</span>
              <span
                className={`font-mono text-[10px] mt-0.5 ${
                  active ? "text-[#93C5FD]" : "text-[#71717A]"
                }`}
              >
                {lvl.sublabel}
              </span>
            </button>
          );
        })}
      </div>

      {/* Body Directory Chips for Selected Level */}
      <div className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase text-[#52525B]">
            <Key size={13} weight="regular" className="text-[#1D4ED8]" />
            <span>Provisioned Accounts ({bodiesForLevel.length}) — Click to fill</span>
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-52 overflow-y-auto pr-0.5">
          {bodiesForLevel.map((cred) => {
            const isSelected = identifier.toLowerCase() === cred.username.toLowerCase();
            return (
              <div
                key={cred.id}
                className={`rounded-md border p-2.5 transition-colors flex flex-col justify-between gap-2 ${
                  isSelected
                    ? "bg-[#EFF6FF] border-[#BFDBFE]"
                    : "bg-white border-[#E4E4E7] hover:border-[#D4D4D8]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleFillBody(cred)}
                  className="text-left cursor-pointer space-y-0.5"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#18181B]">
                    {cred.level === "DISTRICT" ? (
                      <Crown size={13} className="text-[#B91C1C] shrink-0" />
                    ) : cred.level === "TAHSIL" ? (
                      <MapPin size={13} className="text-[#1D4ED8] shrink-0" />
                    ) : (
                      <Buildings size={13} className="text-[#047857] shrink-0" />
                    )}
                    <span className="truncate">{cred.bodyName}</span>
                  </div>
                  <div className="font-mono text-[11px] text-[#52525B] truncate">
                    User: <strong className="text-[#18181B]">{cred.username}</strong> · Pass:{" "}
                    <strong className="text-[#1D4ED8]">{cred.password}</strong>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => handleInstantLogin(cred)}
                  className="text-[11px] font-mono font-bold text-[#1D4ED8] hover:underline self-end cursor-pointer"
                >
                  Sign in directly →
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 body-4 text-[#B91C1C]"
        >
          {error}
        </div>
      )}

      {success && (
        <div
          role="status"
          className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 body-4 text-[#047857]"
        >
          {success}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div className="space-y-1.5">
          <label className="block caption-3 uppercase text-[#52525B]">
            Officer Username or Official Email
          </label>
          <input
            type="text"
            placeholder="e.g. district.collector or hospital.body"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            className="w-full h-11 px-3 rounded-lg bg-[#FAFAFA] border border-[#D4D4D8] body-3 font-mono text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
            required
          />
        </div>

        <div className="space-y-1.5">
          <label className="block caption-3 uppercase text-[#52525B]">Password</label>
          <div className="relative">
            <input
              type={showPassword ? "text" : "password"}
              placeholder="Enter officer password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full h-11 pl-3 pr-11 rounded-lg bg-[#FAFAFA] border border-[#D4D4D8] body-3 font-mono text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute right-2 top-1.5 inline-flex h-8 w-8 items-center justify-center rounded text-[#52525B] hover:text-[#18181B] cursor-pointer"
            >
              {showPassword ? <EyeSlash size={18} weight="regular" /> : <Eye size={18} weight="regular" />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          className="w-full min-h-11 px-3 py-2 rounded-lg bg-[#18181B] hover:bg-[#27272A] active:scale-[0.98] text-white button-md inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
        >
          <span>Sign In to Admin Command Desk</span>
          <ArrowRight size={16} weight="regular" />
        </button>
      </form>
    </div>
  );
}
