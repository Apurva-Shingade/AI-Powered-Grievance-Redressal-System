"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, LockKey, ShieldCheck, UserCheck } from "@phosphor-icons/react";
import api from "@/lib/api";
import { setAuthSession, useAuthSession } from "@/lib/auth-session";
import SpotlightCard from "@/components/SpotlightCard";

interface CitizenAuthGateProps {
  pageTitle: string;
  pageSubtitle: string;
  children: React.ReactNode;
}

function getAuthErrorMessage(requestError: unknown): string {
  const detail = (requestError as {
    response?: { data?: { detail?: unknown } };
  })?.response?.data?.detail;

  if (typeof detail === "string") return detail;

  const validationIssues = Array.isArray(detail) ? detail : [detail];
  const messages = validationIssues.flatMap((issue) => {
    if (typeof issue === "object" && issue !== null && "msg" in issue && typeof issue.msg === "string") {
      return [issue.msg];
    }
    return [];
  });

  if (messages.length > 0) return messages.join(" ");
  return requestError instanceof Error
    ? requestError.message
    : "Could not connect to the SamadhanAI server.";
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
      setError(getAuthErrorMessage(requestError));
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#FAFAFA] text-[#18181B] px-4 pt-28 pb-16 flex items-center justify-center">
      <SpotlightCard
        theme="light"
        spotlightColor="#1D4ED8"
        intensity={0.05}
        borderGlow={0.2}
        className="w-full max-w-lg !rounded-2xl border border-[#E4E4E7] !bg-white !shadow-xs !p-6 sm:!p-8"
      >
        <div className="flex items-center justify-between gap-4 mb-5">
          <span className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-[#EFF6FF] border border-[#BFDBFE] caption-3 font-mono text-[#1D4ED8]">
            <LockKey size={14} weight="regular" />
            <span>CITIZEN SIGN IN REQUIRED</span>
          </span>
          <Link
            href="/auth/login/admin"
            className="inline-flex items-center gap-1 caption-3 text-[#52525B] hover:text-[#1D4ED8]"
          >
            <ShieldCheck size={14} weight="regular" />
            <span>Admin Login</span>
          </Link>
        </div>

        <h1 className="heading-4 text-[#18181B]">{pageTitle}</h1>
        <p className="body-6 text-[#52525B] mt-2">{pageSubtitle}</p>

        <div className="grid grid-cols-2 gap-1 rounded-xl border border-[#E4E4E7] bg-[#F4F4F5] p-1 my-6">
          <button
            type="button"
            onClick={() => setMode("login")}
            className={`py-2 px-3 rounded-lg button-sm transition-colors cursor-pointer ${
              mode === "login" ? "bg-[#18181B] text-white" : "text-[#52525B] hover:text-[#18181B]"
            }`}
          >
            Citizen Login
          </button>
          <button
            type="button"
            onClick={() => setMode("register")}
            className={`py-2 px-3 rounded-lg button-sm transition-colors cursor-pointer ${
              mode === "register"
                ? "bg-[#18181B] text-white"
                : "text-[#52525B] hover:text-[#18181B]"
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
                className="w-full h-11 px-3 rounded-lg bg-[#FAFAFA] border border-[#D4D4D8] body-3 text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block caption-3 uppercase text-[#52525B]">Email Address</label>
            <input
              type="email"
              required
              placeholder="resident@samadhan.in"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full h-11 px-3 rounded-lg bg-[#FAFAFA] border border-[#D4D4D8] body-3 text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block caption-3 uppercase text-[#52525B]">Password</label>
            <input
              type="password"
              required
              placeholder="Enter password"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className="w-full h-11 px-3 rounded-lg bg-[#FAFAFA] border border-[#D4D4D8] body-3 text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-11 px-3 py-2 rounded-lg bg-[#18181B] hover:bg-[#27272A] text-white button-md inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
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
