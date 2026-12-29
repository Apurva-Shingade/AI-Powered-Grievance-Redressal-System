"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, LockKey, ShieldCheck, UserCheck } from "@phosphor-icons/react";
import api, { extractApiError } from "@/lib/api";
import { setAuthSession, useAuthSession } from "@/lib/auth-session";
import SpotlightCard from "@/components/SpotlightCard";

interface CitizenAuthGateProps {
  pageTitle: string;
  pageSubtitle: string;
  children: React.ReactNode;
}

export default function CitizenAuthGate({
  pageTitle,
  pageSubtitle,
  children,
}: CitizenAuthGateProps) {
  const session = useAuthSession();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  if (session?.role === "user") {
    return <>{children}</>;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const endpoint = mode === "register" ? "/auth/register" : "/auth/login";
      const payload =
        mode === "register"
          ? { name: form.name, email: form.email, password: form.password, role: "user" }
          : { email: form.email, password: form.password };
      const res = await api.post(endpoint, payload);
      if (res.data?.access_token && res.data?.user?.role === "user") {
        setAuthSession({
          token: res.data.access_token,
          role: "user",
          name: res.data.user.name,
          email: res.data.user.email,
        });
        return;
      }
      throw new Error("Invalid auth response");
    } catch (requestError) {
      setError(extractApiError(requestError, "Could not connect to the LokVani AI server."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <main id="main-content" className="min-h-[70vh] bg-[#F7F5F0] text-[#1F2937] px-4 py-12 flex items-center justify-center">
      <SpotlightCard
        theme="light"
        spotlightColor="#133B6B"
        intensity={0.05}
        borderGlow={0.2}
        className="w-full max-w-lg !rounded-2xl border border-[#E2DED5] !bg-white !shadow-xs !p-6 sm:!p-8"
      >
        <div className="flex items-center justify-between gap-4 mb-5">
          <span className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-[#EBF2FA] border border-[#BFDBFE] caption-3 font-mono text-[#133B6B]">
            <LockKey size={14} weight="regular" />
            <span>CITIZEN SIGN IN REQUIRED</span>
          </span>
          <Link
            href="/auth/login/admin"
            className="inline-flex items-center gap-1 caption-3 text-[#4B5563] hover:text-[#133B6B]"
          >
            <ShieldCheck size={14} weight="regular" />
            <span>Admin Login</span>
          </Link>
        </div>

        <h1 className="heading-4 text-[#0B2545]">{pageTitle}</h1>
        <p className="body-6 text-[#4B5563] mt-2">{pageSubtitle}</p>

        <div className="grid grid-cols-2 gap-1 rounded-xl border border-[#E2DED5] bg-[#EFECE6] p-1 my-6">
          <button
            type="button"
            onClick={() => setMode("login")}
            className={`py-2 px-3 rounded-lg button-sm transition-colors cursor-pointer ${
              mode === "login" ? "bg-[#0B2545] text-white" : "text-[#4B5563] hover:text-[#0B2545]"
            }`}
          >
            Citizen Login
          </button>
          <button
            type="button"
            onClick={() => setMode("register")}
            className={`py-2 px-3 rounded-lg button-sm transition-colors cursor-pointer ${
              mode === "register"
                ? "bg-[#0B2545] text-white"
                : "text-[#4B5563] hover:text-[#0B2545]"
            }`}
          >
            Citizen Sign Up
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 body-6 text-[#B91C1C]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === "register" && (
            <div className="space-y-1.5">
              <label className="block caption-3 uppercase text-[#52525B]">Full Name</label>
              <input
                type="text"
                required
                placeholder="Aarav Kulkarni"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full h-11 px-3 rounded-lg bg-[#F7F5F0] border border-[#D1CCC0] body-3 text-[#1F2937] focus:border-[#133B6B] focus:bg-white focus:outline-none"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block caption-3 uppercase text-[#4B5563]">Email Address</label>
            <input
              type="email"
              required
              placeholder="resident@example.com"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full h-11 px-3 rounded-lg bg-[#F7F5F0] border border-[#D1CCC0] body-3 text-[#1F2937] focus:border-[#133B6B] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block caption-3 uppercase text-[#4B5563]">Password</label>
            <input
              type="password"
              required
              placeholder="Enter password"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className="w-full h-11 px-3 rounded-lg bg-[#F7F5F0] border border-[#D1CCC0] body-3 text-[#1F2937] focus:border-[#133B6B] focus:bg-white focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-11 px-3 py-2 rounded-lg bg-[#0B2545] hover:bg-[#133B6B] text-white button-md inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <UserCheck size={16} weight="regular" />
            <span>
              {loading
                ? "Please wait..."
                : mode === "register"
                ? "Create Citizen Account"
                : "Sign In to Continue"}
            </span>
            <ArrowRight size={16} weight="regular" />
          </button>

        </form>
      </SpotlightCard>
    </main>
  );
}
