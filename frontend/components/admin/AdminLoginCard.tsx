"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Buildings, Crown, Key, MapPin, ShieldCheck } from "@phosphor-icons/react";
import api from "@/lib/api";
import { setAdminBodySession, type ProvisionedAuthority } from "@/lib/admin-auth";
import type { AuthorityTierLevel } from "@/lib/grievance-store";

interface AdminLoginCardProps {
  onSuccess?: () => void;
  embedded?: boolean;
}

const LEVEL_OPTIONS: { key: AuthorityTierLevel; label: string; sublabel: string }[] = [
  { key: "DISTRICT", label: "District", sublabel: "Level 1 · Apex" },
  { key: "TAHSIL", label: "Tahsil", sublabel: "Level 2 · Town" },
  { key: "LOCAL_BODY", label: "Local Bodies", sublabel: "Level 3 · Departments" },
];

function apiError(error: unknown): string {
  const detail = (error as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
  return detail || "Could not reach the SamadhanAI server. Check the backend connection and try again.";
}

export default function AdminLoginCard({ onSuccess, embedded = false }: AdminLoginCardProps) {
  const router = useRouter();
  const [selectedLevel, setSelectedLevel] = useState<AuthorityTierLevel>("DISTRICT");
  const [authorities, setAuthorities] = useState<ProvisionedAuthority[]>([]);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loadingDirectory, setLoadingDirectory] = useState(true);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    api.get<ProvisionedAuthority[]>("/authorities/public")
      .then(({ data }) => {
        if (active) setAuthorities(data);
      })
      .catch((requestError) => {
        if (active) setError(apiError(requestError));
      })
      .finally(() => {
        if (active) setLoadingDirectory(false);
      });
    return () => { active = false; };
  }, []);

  const bodiesForLevel = useMemo(
    () => authorities.filter((authority) => authority.tier_level === selectedLevel),
    [authorities, selectedLevel]
  );

  const handleSelectLevel = (level: AuthorityTierLevel) => {
    setSelectedLevel(level);
    setError("");
    setIdentifier("");
    setPassword("");
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const { data } = await api.post("/auth/login", { email: identifier.trim(), password });
      const user = data?.user;
      if (!data?.access_token || user?.role !== "admin" || !user.authority) {
        throw new Error("This account is not provisioned for an authority desk.");
      }
      if (user.authority.tier_level !== selectedLevel) {
        throw new Error("This account belongs to a different hierarchy tier. Select its tier and try again.");
      }
      setAdminBodySession(data.access_token, user);
      if (onSuccess) onSuccess();
      else router.push("/admin");
    } catch (requestError) {
      setError(requestError instanceof Error && requestError.message !== "Request failed with status code 401"
        ? requestError.message
        : apiError(requestError));
    } finally {
      setLoading(false);
    }
  };

  const accountIcon = (authority: ProvisionedAuthority) => authority.tier_level === "DISTRICT"
    ? <Crown size={13} className="text-[#B91C1C] shrink-0" />
    : authority.tier_level === "TAHSIL"
    ? <MapPin size={13} className="text-[#1D4ED8] shrink-0" />
    : <Buildings size={13} className="text-[#047857] shrink-0" />;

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
          Select your authority tier and sign in with credentials provisioned by the system administrator.
        </p>
      </div>

      <div role="tablist" aria-label="Administrative Hierarchy Level" className="grid grid-cols-3 gap-1 rounded-xl border border-[#E4E4E7] bg-[#F4F4F5] p-1">
        {LEVEL_OPTIONS.map((level) => {
          const active = selectedLevel === level.key;
          return (
            <button key={level.key} type="button" role="tab" aria-selected={active} onClick={() => handleSelectLevel(level.key)}
              className={`flex flex-col items-center justify-center py-2 px-2 rounded-lg text-center transition-colors cursor-pointer ${active ? "bg-[#18181B] text-white" : "text-[#52525B] hover:text-[#18181B] hover:bg-white/70"}`}>
              <span className="text-xs sm:text-sm font-bold leading-tight">{level.label}</span>
              <span className={`font-mono text-[10px] mt-0.5 ${active ? "text-[#93C5FD]" : "text-[#71717A]"}`}>{level.sublabel}</span>
            </button>
          );
        })}
      </div>

      <div className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase text-[#52525B]">
            <Key size={13} weight="regular" className="text-[#1D4ED8]" />
            <span>Authority Directory ({bodiesForLevel.length}) · Select to fill email</span>
          </span>
        </div>
        {loadingDirectory ? (
          <p className="px-2 py-3 text-sm text-[#52525B]">Loading authorities from backend…</p>
        ) : bodiesForLevel.length ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-52 overflow-y-auto pr-0.5">
            {bodiesForLevel.map((authority) => {
              const selected = identifier.trim().toLowerCase() === authority.contact_email.toLowerCase();
              return (
                <button key={authority.id} type="button" onClick={() => { setIdentifier(authority.contact_email); setError(""); }}
                  className={`rounded-md border p-2.5 text-left transition-colors flex items-start gap-2 ${selected ? "bg-[#EFF6FF] border-[#BFDBFE]" : "bg-white border-[#E4E4E7] hover:border-[#D4D4D8]"}`}>
                  {accountIcon(authority)}
                  <span className="min-w-0">
                    <span className="block text-xs font-bold text-[#18181B] truncate">{authority.name}</span>
                    <span className="block font-mono text-[11px] text-[#52525B] truncate">{authority.head_title}</span>
                    <span className="block font-mono text-[10px] text-[#1D4ED8] truncate">{authority.contact_email}</span>
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="px-2 py-3 text-sm text-[#52525B]">No active authority is available at this tier.</p>
        )}
      </div>

      {error && <div role="alert" className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 body-4 text-[#B91C1C]">{error}</div>}

      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div className="space-y-1.5">
          <label className="block caption-3 uppercase text-[#52525B]">Official Email</label>
          <input type="email" placeholder="officer@department.gov.in" value={identifier} onChange={(event) => setIdentifier(event.target.value)}
            className="w-full h-11 px-3 rounded-lg bg-[#FAFAFA] border border-[#D4D4D8] body-3 font-mono text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none" required />
        </div>
        <div className="space-y-1.5">
          <label className="block caption-3 uppercase text-[#52525B]">Password</label>
          <input type="password" placeholder="Enter provisioned officer password" value={password} onChange={(event) => setPassword(event.target.value)}
            className="w-full h-11 px-3 rounded-lg bg-[#FAFAFA] border border-[#D4D4D8] body-3 font-mono text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none" required />
        </div>
        <button type="submit" disabled={loading || loadingDirectory} className="w-full h-11 px-3 rounded-lg bg-[#18181B] hover:bg-[#27272A] disabled:opacity-60 text-white button-md inline-flex items-center justify-center gap-2 cursor-pointer">
          <span>{loading ? "Authenticating…" : "Sign in to Authority Desk"}</span>
          {!loading && <ArrowRight size={16} weight="regular" />}
        </button>
      </form>
    </div>
  );
}
