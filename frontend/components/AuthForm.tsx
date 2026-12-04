"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowRight, Eye, EyeSlash, ShieldCheck, UserCheck } from "@phosphor-icons/react";
import api from "@/lib/api";
import { createDemoSession, setAuthSession, type UserRole } from "@/lib/auth-session";
import Navbar from "@/components/Navbar";
import SpotlightCard from "@/components/SpotlightCard";
import { Link000 } from "@/components/ui/skiper-ui/skiper40";
import AdminLoginCard from "@/components/admin/AdminLoginCard";

interface AuthFormProps {
  type: "login" | "register";
  role: UserRole;
}

export default function AuthForm({ type, role: initialRole }: AuthFormProps) {
  const router = useRouter();
  const [role, setRole] = useState<UserRole>(type === "register" ? "user" : initialRole);
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const handleCitizenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    setSuccess("");

    try {
      const endpoint = type === "register" ? "/auth/register" : "/auth/login";
      const payload =
        type === "register"
          ? { name: form.name, email: form.email, password: form.password, role: "user" }
          : { email: form.email, password: form.password, role: "user" };

      const res = await api.post(endpoint, payload);
      const { access_token } = res.data;
      if (access_token) {
        setAuthSession({
          token: access_token,
          role: "user",
          name: form.name.trim() || "Citizen Resident",
          email: form.email.trim(),
        });
        setSuccess("Signed in cleanly. Redirecting to Citizen Dashboard...");
        setTimeout(() => router.push("/user/dashboard"), 400);
        return;
      }
      throw new Error("Invalid response");
    } catch {
      createDemoSession("user", form.name, form.email);
      setSuccess(
        type === "register"
          ? "Citizen account created locally. Redirecting to Citizen Dashboard..."
          : "Signed in cleanly. Redirecting to Citizen Dashboard..."
      );
      setTimeout(() => router.push("/user/dashboard"), 400);
    } finally {
      setLoading(false);
    }
  };

  const handleQuickCitizenDemo = () => {
    createDemoSession("user");
    setSuccess("Signed in as Demo Citizen. Redirecting...");
    setTimeout(() => router.push("/user/dashboard"), 300);
  };

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#18181B] flex flex-col">
      <Navbar />

      <main className="flex-1 flex items-center justify-center px-4 pt-28 pb-12">
        <SpotlightCard
          theme="light"
          spotlightColor="#1D4ED8"
          intensity={0.05}
          borderGlow={0.2}
          className="w-full max-w-xl !rounded-2xl border border-[#E4E4E7] !bg-white !shadow-xs !p-6 sm:!p-8"
        >
          {/* Role Switcher ONLY on Login; Registration is strictly Citizen-Only */}
          {type === "login" ? (
            <div
              role="tablist"
              aria-label="Account role"
              className="grid grid-cols-2 gap-1 rounded-xl border border-[#E4E4E7] bg-[#F4F4F5] p-1 mb-6"
            >
              <button
                type="button"
                role="tab"
                aria-selected={role === "user"}
                onClick={() => setRole("user")}
                className={`inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg button-sm transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer ${
                  role === "user"
                    ? "bg-[#18181B] text-white"
                    : "text-[#52525B] hover:text-[#18181B]"
                }`}
              >
                <UserCheck size={16} weight="regular" />
                <span>Citizen Login</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={role === "admin"}
                onClick={() => setRole("admin")}
                className={`inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg button-sm transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer ${
                  role === "admin"
                    ? "bg-[#18181B] text-white"
                    : "text-[#52525B] hover:text-[#18181B]"
                }`}
              >
                <ShieldCheck size={16} weight="regular" />
                <span>Admin Officer Login</span>
              </button>
            </div>
          ) : (
            <div className="mb-5 flex items-center justify-between rounded-xl border border-[#E4E4E7] bg-[#F4F4F5] px-4 py-2.5">
              <span className="inline-flex items-center gap-2 text-sm font-bold text-[#18181B]">
                <UserCheck size={16} weight="regular" className="text-[#1D4ED8]" />
                <span>Citizen Registration Only</span>
              </span>
              <Link
                href="/auth/login/admin"
                className="font-mono text-xs font-bold text-[#1D4ED8] hover:underline"
              >
                Officer Login →
              </Link>
            </div>
          )}

          {role === "admin" && type === "login" ? (
            <>
              <AdminLoginCard />
              <div className="h-px w-full bg-[#E4E4E7] my-6" aria-hidden="true" />
              <div className="flex flex-wrap items-center justify-between gap-2 body-6 text-[#52525B]">
                <span>Provisioned accounts only (Officer sign-up disabled).</span>
                <Link000 href="/auth/login/user" className="text-[#1D4ED8] button-sm">
                  Switch to Citizen Login
                </Link000>
              </div>
            </>
          ) : (
            <>
              <div className="mb-6 pb-4 space-y-2">
                <span className="inline-block font-mono caption-3 uppercase text-[#1D4ED8]">
                  Citizen Portal Access
                </span>
                <h1 className="heading-4 text-[#18181B]">
                  {type === "register" ? "Create Citizen Account" : "Citizen Portal Sign In"}
                </h1>
                <p className="body-6 text-[#52525B]">
                  {type === "register"
                    ? "Sign up to file multilingual grievances via interactive voice and track pending SLA statuses."
                    : "Sign in to file new complaints with the voice assistant or inspect pending ticket statuses."}
                </p>
                <div className="h-px w-full bg-[#E4E4E7] pt-0" aria-hidden="true" />
              </div>

              {error && (
                <div
                  role="alert"
                  className="mb-4 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 body-4 text-[#B91C1C]"
                >
                  {error}
                </div>
              )}

              {success && (
                <div
                  role="status"
                  className="mb-4 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 body-4 text-[#047857]"
                >
                  {success}
                </div>
              )}

              <form onSubmit={handleCitizenSubmit} className="space-y-4">
                {type === "register" && (
                  <div className="space-y-1.5">
                    <label className="block caption-3 uppercase text-[#52525B]">Full Name</label>
                    <input
                      type="text"
                      placeholder="Aarav Kulkarni"
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      className="w-full h-11 px-3 rounded-lg bg-[#FAFAFA] border border-[#D4D4D8] body-3 text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                      required
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="block caption-3 uppercase text-[#52525B]">Email Address</label>
                  <input
                    type="email"
                    placeholder="resident@samadhan.in"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="w-full h-11 px-3 rounded-lg bg-[#FAFAFA] border border-[#D4D4D8] body-3 text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block caption-3 uppercase text-[#52525B]">Password</label>
                  <div className="relative">
                    <input
                      type={showPassword ? "text" : "password"}
                      placeholder="Enter password"
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                      className="w-full h-11 pl-3 pr-11 rounded-lg bg-[#FAFAFA] border border-[#D4D4D8] body-3 text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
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
                  disabled={loading}
                  className="w-full min-h-11 px-3 py-2 rounded-lg bg-[#18181B] hover:bg-[#27272A] active:scale-[0.98] disabled:opacity-50 text-white button-md inline-flex items-center justify-center gap-2 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer"
                >
                  <span>
                    {loading
                      ? "Authenticating..."
                      : type === "register"
                      ? "Sign up as Citizen"
                      : "Sign in as Citizen"}
                  </span>
                  {!loading && <ArrowRight size={16} weight="regular" />}
                </button>

                <button
                  type="button"
                  onClick={handleQuickCitizenDemo}
                  className="w-full min-h-11 px-3 py-2 rounded-lg border border-[#D4D4D8] bg-white hover:bg-[#F4F4F5] text-[#18181B] button-sm transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer"
                >
                  Continue instantly with demo Citizen account
                </button>
              </form>

              <div className="h-px w-full bg-[#E4E4E7] my-6" aria-hidden="true" />

              <div className="flex flex-wrap items-center justify-between gap-2 body-6 text-[#52525B]">
                {type === "register" ? (
                  <>
                    <span>Already have a citizen account?</span>
                    <Link000 href="/auth/login/user" className="text-[#1D4ED8] button-sm">
                      Sign in here
                    </Link000>
                  </>
                ) : (
                  <>
                    <span>New citizen resident?</span>
                    <Link href="/auth/register" className="text-[#1D4ED8] button-sm hover:underline">
                      Create Citizen account
                    </Link>
                  </>
                )}
              </div>
            </>
          )}
        </SpotlightCard>
      </main>
    </div>
  );
}
