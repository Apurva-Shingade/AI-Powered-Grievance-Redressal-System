"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowRight, Buildings, Crown, Key, MapPin, ShieldCheck } from "@phosphor-icons/react";
import api, { extractApiError, wakeBackendServer } from "@/lib/api";
import { setAdminBodySession, type ProvisionedAuthority } from "@/lib/admin-auth";
import TurnstileWidget, { isTurnstileEnabledClient } from "@/components/TurnstileWidget";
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
  return extractApiError(
    error,
    "Could not reach the LokVani AI server. Check the backend connection and try again.",
  );
}

export default function AdminLoginCard({ onSuccess, embedded = false }: AdminLoginCardProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [selectedLevel, setSelectedLevel] = useState<AuthorityTierLevel>("DISTRICT");
  const [authorities, setAuthorities] = useState<ProvisionedAuthority[]>([]);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loadingDirectory, setLoadingDirectory] = useState(true);
  const [loading, setLoading] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = useState(0);

  useEffect(() => {
    void wakeBackendServer();
    let active = true;
    api.get<ProvisionedAuthority[]>("/authorities/public", { timeout: 90_000 })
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
    if (isTurnstileEnabledClient() && !turnstileToken) {
      setError("Please complete the Cloudflare security check before continuing.");
      return;
    }
    setLoading(true);
    try {
      const { data } = await api.post(
        "/auth/login",
        {
          email: identifier.trim(),
          password,
          ...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
        },
        { timeout: 90_000 },
      );
      const user = data?.user;
      if (!data?.access_token || user?.role !== "admin" || !user.authority) {
        throw new Error("This account is not provisioned for an authority desk.");
      }
      if (user.authority.tier_level !== selectedLevel) {
        throw new Error("This account belongs to a different hierarchy tier. Select its tier and try again.");
      }
      setAdminBodySession(data.access_token, user);
      if (onSuccess) onSuccess();
      else if (pathname?.startsWith("/admin")) router.refresh();
      else router.push("/admin");
    } catch (requestError) {
      setError(requestError instanceof Error && requestError.message !== "Request failed with status code 401"
        ? requestError.message
        : apiError(requestError));
      setTurnstileReset((prev) => prev + 1);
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

      <div role="tablist" aria-label="Administrative Hierarchy Level" className="grid grid-cols-1 sm:grid-cols-3 gap-1 rounded-xl border border-[#E2DED5] bg-[#EFECE6] p-1">
        {LEVEL_OPTIONS.map((level) => {
          const active = selectedLevel === level.key;
          return (
            <button key={level.key} type="button" role="tab" aria-selected={active} onClick={() => handleSelectLevel(level.key)}
              className={`flex flex-col items-center justify-center min-h-[44px] py-2 px-2 rounded-lg text-center transition-colors cursor-pointer ${active ? "bg-[#0B2545] text-white" : "text-[#4B5563] hover:text-[#0B2545] hover:bg-white/70"}`}>
              <span className="text-xs sm:text-sm font-bold leading-tight">{level.label}</span>
              <span className={`font-mono text-[10px] mt-0.5 ${active ? "text-[#FF9933]" : "text-[#6B7280]"}`}>{level.sublabel}</span>
            </button>
          );
        })}
      </div>

      <div className="rounded-lg border border-[#E2DED5] bg-[#F7F5F0] p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase text-[#4B5563]">
            <Key size={13} weight="regular" className="text-[#133B6B]" />
            <span>Authority Directory ({bodiesForLevel.length}) · Select to fill email</span>
          </span>
        </div>
        {loadingDirectory ? (
          <p className="px-2 py-3 text-sm text-[#4B5563]">Loading authorities from backend…</p>
        ) : bodiesForLevel.length ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-52 overflow-y-auto pr-0.5">
            {bodiesForLevel.map((authority) => {
              const selected = identifier.trim().toLowerCase() === authority.contact_email.toLowerCase();
              return (
                <button key={authority.id} type="button" onClick={() => { setIdentifier(authority.contact_email); setError(""); }}
                  className={`rounded-md border p-2.5 text-left transition-colors flex items-start gap-2 ${selected ? "bg-[#EBF2FA] border-[#BFDBFE]" : "bg-white border-[#E2DED5] hover:border-[#D1CCC0]"}`}>
                  {accountIcon(authority)}
                  <span className="min-w-0">
                    <span className="block text-xs font-bold text-[#0B2545] truncate">{authority.name}</span>
                    <span className="block font-mono text-[11px] text-[#4B5563] truncate">{authority.head_title}</span>
                    <span className="block font-mono text-[10px] text-[#133B6B] truncate">{authority.contact_email}</span>
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="px-2 py-3 text-sm text-[#4B5563]">No active authority is available at this tier.</p>
        )}
      </div>

      {error && <div role="alert" className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 body-4 text-[#B91C1C]">{error}</div>}

      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div className="space-y-1.5">
          <label htmlFor="admin-email" className="block caption-3 uppercase text-[#4B5563]">Official Email</label>
          <input id="admin-email" type="email" autoComplete="email" placeholder="officer@department.gov.in" value={identifier} onChange={(event) => setIdentifier(event.target.value)}
            className="w-full h-11 px-3 rounded-lg bg-[#F7F5F0] border border-[#D1CCC0] body-3 font-mono text-[#1F2937] focus:border-[#133B6B] focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#133B6B]/30" required />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="admin-password" className="block caption-3 uppercase text-[#4B5563]">Password</label>
          <input id="admin-password" type="password" autoComplete="current-password" placeholder="Enter provisioned officer password" value={password} onChange={(event) => setPassword(event.target.value)}
            className="w-full h-11 px-3 rounded-lg bg-[#F7F5F0] border border-[#D1CCC0] body-3 font-mono text-[#1F2937] focus:border-[#133B6B] focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#133B6B]/30" required />
        </div>
        <TurnstileWidget
          onTokenChange={setTurnstileToken}
          resetTrigger={turnstileReset}
        />
        <button type="submit" disabled={loading || loadingDirectory} className="w-full h-11 px-3 rounded-lg bg-[#0B2545] hover:bg-[#133B6B] disabled:opacity-60 text-white button-md inline-flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#133B6B] focus-visible:ring-offset-2">
          <span>{loading ? "Authenticating…" : "Sign in to Authority Desk"}</span>
          {!loading && <ArrowRight size={16} weight="regular" />}
        </button>
      </form>
    </div>
  );
}
