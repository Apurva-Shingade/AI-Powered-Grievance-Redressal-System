"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowRight, Eye, EyeSlash, ShieldCheck, UserCheck } from "@phosphor-icons/react";
import api, { extractApiError, requestEmailOtpApi, verifyEmailOtpApi, wakeBackendServer } from "@/lib/api";
import { setAuthSession, type UserRole } from "@/lib/auth-session";
import { playSuccess } from "@/lib/sound";
import Navbar from "@/components/Navbar";
import GovFooter from "@/components/GovFooter";
import SpotlightCard from "@/components/SpotlightCard";
import EmailOtpStepBox from "@/components/EmailOtpStepBox";
import TurnstileWidget, { isTurnstileEnabledClient } from "@/components/TurnstileWidget";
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
  const [slowWake, setSlowWake] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [signupOtpStep, setSignupOtpStep] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [otpMaskedEmail, setOtpMaskedEmail] = useState("");
  const [demoOtpPreview, setDemoOtpPreview] = useState<string | null>(null);
  const [resendingOtp, setResendingOtp] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = useState(0);

  useEffect(() => {
    void wakeBackendServer();
  }, []);

  const handleRequestSignupOtp = async () => {
    setError("");
    setSuccess("");
    if (isTurnstileEnabledClient() && !turnstileToken) {
      setError("Please complete the Cloudflare security check before continuing.");
      return;
    }
    setResendingOtp(true);
    try {
      const challenge = await requestEmailOtpApi(form.email, "SIGNUP", turnstileToken);
      setOtpMaskedEmail(challenge.email_masked);
      setDemoOtpPreview(challenge.demo_otp_preview ?? null);
      setOtpCode("");
      setSignupOtpStep(true);
      setTurnstileToken(null);
      setTurnstileReset((prev) => prev + 1);
    } catch (requestError) {
      setError(extractApiError(requestError, "Could not send a 6-digit verification code right now."));
      setTurnstileReset((prev) => prev + 1);
    } finally {
      setResendingOtp(false);
    }
  };

  const handleCitizenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (type === "register" && !signupOtpStep) {
      await handleRequestSignupOtp();
      return;
    }
    if (isTurnstileEnabledClient() && !turnstileToken) {
      setError("Please complete the Cloudflare security check before continuing.");
      return;
    }

    setLoading(true);
    setSlowWake(false);
    setError("");
    setSuccess("");
    const wakeTimer = window.setTimeout(() => setSlowWake(true), 4_500);

    try {
      let otpVerificationToken: string | undefined;
      if (type === "register") {
        const verified = await verifyEmailOtpApi(form.email, "SIGNUP", otpCode);
        otpVerificationToken = verified.verification_token;
      }

      const endpoint = type === "register" ? "/auth/register" : "/auth/login";
      const payload =
        type === "register"
          ? {
              name: form.name,
              email: form.email,
              password: form.password,
              role: "user",
              otp_verification_token: otpVerificationToken,
              ...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
            }
          : {
              email: form.email,
              password: form.password,
              role: "user",
              ...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
            };

      const res = await api.post(endpoint, payload, { timeout: 90_000 });
      const { access_token } = res.data;
      if (access_token && res.data?.user?.role === "user") {
        setAuthSession({
          token: access_token,
          role: "user",
          name: res.data.user.name,
          email: res.data.user.email,
        });
        setSuccess("Signed in cleanly. Redirecting to Citizen Dashboard...");
        playSuccess();
        setTimeout(() => router.push("/user/dashboard"), 400);
        return;
      }
      throw new Error("The server returned an invalid citizen session.");
    } catch (requestError) {
      setError(extractApiError(requestError, "Could not connect to the LokVani AI server."));
      setTurnstileReset((prev) => prev + 1);
    } finally {
      window.clearTimeout(wakeTimer);
      setSlowWake(false);
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F5F0] text-[#1F2937] flex flex-col">
      <Navbar />

      <main id="main-content" className="flex-1 flex items-center justify-center px-4 py-12">
        <SpotlightCard
          theme="light"
          spotlightColor="#133B6B"
          intensity={0.05}
          borderGlow={0.2}
          className="w-full max-w-xl !rounded-2xl border border-[#E2DED5] !bg-white !shadow-xs !p-6 sm:!p-8"
        >
          {/* Role Switcher ONLY on Login; Registration is strictly Citizen-Only */}
          {type === "login" ? (
            <div
              role="tablist"
              aria-label="Account role"
              className="grid grid-cols-2 gap-1 rounded-xl border border-[#E2DED5] bg-[#EFECE6] p-1 mb-6"
            >
              <button
                type="button"
                role="tab"
                aria-selected={role === "user"}
                onClick={() => setRole("user")}
                className={`inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg button-sm transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer ${
                  role === "user"
                    ? "bg-[#0B2545] text-white"
                    : "text-[#4B5563] hover:text-[#0B2545]"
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
                    ? "bg-[#0B2545] text-white"
                    : "text-[#4B5563] hover:text-[#0B2545]"
                }`}
              >
                <ShieldCheck size={16} weight="regular" />
                <span>Admin Officer Login</span>
              </button>
            </div>
          ) : (
            <div className="mb-5 flex items-center justify-between rounded-xl border border-[#E2DED5] bg-[#EFECE6] px-4 py-2.5">
              <span className="inline-flex items-center gap-2 text-sm font-bold text-[#0B2545]">
                <UserCheck size={16} weight="regular" className="text-[#133B6B]" />
                <span>Citizen Registration Only</span>
              </span>
              <Link
                href="/auth/login/admin"
                className="font-mono text-xs font-bold text-[#133B6B] hover:underline"
              >
                Officer Login →
              </Link>
            </div>
          )}

          {role === "admin" && type === "login" ? (
            <>
              <AdminLoginCard />
              <div className="h-px w-full bg-[#E2DED5] my-6" aria-hidden="true" />
              <div className="flex flex-wrap items-center justify-between gap-2 body-6 text-[#4B5563]">
                <span>Provisioned accounts only (Officer sign-up disabled).</span>
                <Link000 href="/auth/login/user" className="text-[#133B6B] button-sm">
                  Switch to Citizen Login
                </Link000>
              </div>
            </>
          ) : (
            <>
              <div className="mb-6 pb-4 space-y-2">
                <span className="inline-block font-mono caption-3 uppercase text-[#133B6B]">
                  Citizen Portal Access
                </span>
                <h1 className="heading-4 text-[#0B2545]">
                  {type === "register" ? "Create Citizen Account" : "Citizen Portal Sign In"}
                </h1>
                <p className="body-6 text-[#4B5563]">
                  {type === "register"
                    ? "Sign up to file multilingual grievances via interactive voice and track pending SLA statuses."
                    : "Sign in to file new complaints with the voice assistant or inspect pending ticket statuses."}
                </p>
                <div className="h-px w-full bg-[#E2DED5] pt-0" aria-hidden="true" />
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
                  className="mb-4 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 body-4 text-[#138808]"
                >
                  {success}
                </div>
              )}

              <form onSubmit={handleCitizenSubmit} className="space-y-4">
                {type === "register" && signupOtpStep ? (
                  <EmailOtpStepBox
                    emailMasked={otpMaskedEmail || form.email}
                    demoOtpPreview={demoOtpPreview}
                    otpCode={otpCode}
                    onOtpChange={setOtpCode}
                    onResend={() => void handleRequestSignupOtp()}
                    onBack={() => {
                      setSignupOtpStep(false);
                      setOtpCode("");
                      setError("");
                    }}
                    backLabel="Edit details"
                    resending={resendingOtp}
                    busy={loading}
                    submitLabel="Verify Code & Sign up"
                    inputId="citizen-signup-otp"
                  />
                ) : (
                  <>
                    {type === "register" && (
                      <div className="space-y-1.5">
                        <label htmlFor="citizen-name" className="block caption-3 uppercase text-[#4B5563]">Full Name</label>
                        <input
                          id="citizen-name"
                          type="text"
                          autoComplete="name"
                          placeholder="Aarav Kulkarni"
                          value={form.name}
                          onChange={(e) => setForm({ ...form, name: e.target.value })}
                          className="w-full h-11 px-3 rounded-lg bg-[#F7F5F0] border border-[#D1CCC0] body-3 text-[#1F2937] focus:border-[#133B6B] focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#133B6B]/30"
                          required
                        />
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label htmlFor="citizen-email" className="block caption-3 uppercase text-[#4B5563]">Email Address</label>
                      <input
                        id="citizen-email"
                        type="email"
                        autoComplete="email"
                        placeholder="resident@example.com"
                        value={form.email}
                        onChange={(e) => setForm({ ...form, email: e.target.value })}
                        className="w-full h-11 px-3 rounded-lg bg-[#F7F5F0] border border-[#D1CCC0] body-3 text-[#1F2937] focus:border-[#133B6B] focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#133B6B]/30"
                        required
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="citizen-password" className="block caption-3 uppercase text-[#4B5563]">Password</label>
                      <div className="relative">
                        <input
                          id="citizen-password"
                          type={showPassword ? "text" : "password"}
                          autoComplete={type === "register" ? "new-password" : "current-password"}
                          placeholder={type === "register" ? "Minimum 8 characters" : "Enter password"}
                          minLength={type === "register" ? 8 : 1}
                          maxLength={72}
                          value={form.password}
                          onChange={(e) => setForm({ ...form, password: e.target.value })}
                          className="w-full h-11 pl-3 pr-11 rounded-lg bg-[#F7F5F0] border border-[#D1CCC0] body-3 text-[#1F2937] focus:border-[#133B6B] focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#133B6B]/30"
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? "Hide password" : "Show password"}
                          className="absolute right-2 top-1.5 inline-flex h-8 w-8 items-center justify-center rounded text-[#4B5563] hover:text-[#0B2545] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#133B6B]"
                        >
                          {showPassword ? <EyeSlash size={18} weight="regular" /> : <Eye size={18} weight="regular" />}
                        </button>
                      </div>
                    </div>

                    {(loading || resendingOtp) && slowWake && (
                      <p role="status" className="rounded-lg border border-[#BFDBFE] bg-[#EBF2FA] px-3 py-2 text-xs font-medium text-[#133B6B]">
                        Waking the LokVani AI server from idle sleep — first sign-in may take ~30 seconds…
                      </p>
                    )}

                    <TurnstileWidget
                      onTokenChange={setTurnstileToken}
                      resetTrigger={turnstileReset}
                    />

                    <button
                      type="submit"
                      disabled={loading || resendingOtp}
                      className="w-full min-h-11 px-3 py-2 rounded-lg bg-[#0B2545] hover:bg-[#133B6B] active:scale-[0.98] disabled:opacity-50 text-white button-md inline-flex items-center justify-center gap-2 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#133B6B] focus-visible:ring-offset-2"
                    >
                      <span>
                        {resendingOtp
                          ? "Sending 6-Digit Email Code…"
                          : loading
                          ? slowWake
                            ? "Waking server & signing in…"
                            : "Authenticating..."
                          : type === "register"
                          ? "Send 6-Digit Email Code"
                          : "Sign in as Citizen"}
                      </span>
                      {!loading && !resendingOtp && <ArrowRight size={16} weight="regular" />}
                    </button>
                  </>
                )}

              </form>

              <div className="h-px w-full bg-[#E2DED5] my-6" aria-hidden="true" />

              <div className="flex flex-wrap items-center justify-between gap-2 body-6 text-[#4B5563]">
                {type === "register" ? (
                  <>
                    <span>Already have a citizen account?</span>
                    <Link000 href="/auth/login/user" className="text-[#133B6B] button-sm">
                      Sign in here
                    </Link000>
                  </>
                ) : (
                  <>
                    <span>New citizen resident?</span>
                    <Link href="/auth/register" className="text-[#133B6B] button-sm hover:underline">
                      Create Citizen account
                    </Link>
                  </>
                )}
              </div>
            </>
          )}
        </SpotlightCard>
      </main>

      <GovFooter />
    </div>
  );
}
