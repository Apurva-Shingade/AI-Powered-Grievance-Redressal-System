"use client";

import { useState } from "react";
import { CheckCircle, Eye, EyeSlash, LockKey } from "@phosphor-icons/react";
import EmailOtpStepBox from "@/components/EmailOtpStepBox";
import {
  changePasswordApi,
  extractApiError,
  requestEmailOtpApi,
  verifyEmailOtpApi,
} from "@/lib/api";
import { playSuccess } from "@/lib/sound";

interface ChangePasswordCardProps {
  userEmail: string;
}

export default function ChangePasswordCard({ userEmail }: ChangePasswordCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);

  const [otpRequested, setOtpRequested] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [emailMasked, setEmailMasked] = useState(userEmail);
  const [demoOtpPreview, setDemoOtpPreview] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const handleRequestOtp = async () => {
    setError("");
    setSuccess("");
    if (!currentPassword) {
      setError("Enter your current password before requesting a verification code.");
      return;
    }
    if (newPassword.length < 8) {
      setError("Your new password must be at least 8 characters long.");
      return;
    }
    if (newPassword === currentPassword) {
      setError("Your new password must be different from your current password.");
      return;
    }
    setResending(true);
    try {
      const challenge = await requestEmailOtpApi(userEmail, "PASSWORD_CHANGE");
      setEmailMasked(challenge.email_masked);
      setDemoOtpPreview(challenge.demo_otp_preview ?? null);
      setOtpCode("");
      setOtpRequested(true);
    } catch (cause) {
      setError(extractApiError(cause, "Could not send a verification code right now."));
    } finally {
      setResending(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!otpRequested) {
      await handleRequestOtp();
      return;
    }
    setError("");
    setSuccess("");
    setBusy(true);
    try {
      const verified = await verifyEmailOtpApi(userEmail, "PASSWORD_CHANGE", otpCode);
      const res = await changePasswordApi({
        currentPassword,
        newPassword,
        otpVerificationToken: verified.verification_token,
      });
      setSuccess(res.message || "Your password has been updated cleanly.");
      playSuccess();
      setCurrentPassword("");
      setNewPassword("");
      setOtpCode("");
      setOtpRequested(false);
      setDemoOtpPreview(null);
    } catch (cause) {
      setError(extractApiError(cause, "Could not update your password. Check the code and retry."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      id="account-security"
      className="rounded-xl border border-[#E2DED5] bg-white p-5 sm:p-6 shadow-xs space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#BFDBFE] bg-[#EBF2FA] text-[#0B2545]">
            <LockKey size={18} weight="regular" />
          </div>
          <div>
            <h2 className="title-3 text-[#0B2545]">Account Security &amp; Password Change</h2>
            <p className="body-6 text-[#4B5563]">
              Update the password for <strong className="text-[#0B2545]">{userEmail}</strong> using a 6-digit email verification code.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setExpanded((prev) => !prev);
            setError("");
            setSuccess("");
          }}
          className="self-start sm:self-auto inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-[#D1CCC0] bg-[#F7F5F0] hover:bg-[#EFECE6] text-xs font-bold text-[#0B2545] cursor-pointer"
        >
          <LockKey size={14} weight="regular" />
          <span>{expanded ? "Hide Password Form" : "Change Password"}</span>
        </button>
      </div>

      {success && (
        <div
          role="status"
          className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 text-xs font-semibold text-[#138808] flex items-center gap-2"
        >
          <CheckCircle size={16} weight="regular" />
          <span>{success}</span>
        </div>
      )}

      {expanded && (
        <form onSubmit={handleSubmit} className="space-y-4 pt-2 border-t border-[#E2DED5]">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs font-semibold text-[#B91C1C]"
            >
              {error}
            </div>
          )}

          {!otpRequested ? (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="pwd-current" className="block caption-3 uppercase text-[#4B5563]">
                    Current Password
                  </label>
                  <div className="relative">
                    <input
                      id="pwd-current"
                      type={showCurrent ? "text" : "password"}
                      autoComplete="current-password"
                      placeholder="Enter current password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      required
                      className="w-full h-11 pl-3 pr-10 rounded-lg bg-[#F7F5F0] border border-[#D1CCC0] text-sm text-[#1F2937] focus:border-[#133B6B] focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrent((p) => !p)}
                      aria-label={showCurrent ? "Hide current password" : "Show current password"}
                      className="absolute right-2 top-1.5 inline-flex h-8 w-8 items-center justify-center text-[#4B5563] cursor-pointer"
                    >
                      {showCurrent ? <EyeSlash size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="pwd-new" className="block caption-3 uppercase text-[#4B5563]">
                    New Password
                  </label>
                  <div className="relative">
                    <input
                      id="pwd-new"
                      type={showNew ? "text" : "password"}
                      autoComplete="new-password"
                      minLength={8}
                      maxLength={72}
                      placeholder="Minimum 8 characters"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      required
                      className="w-full h-11 pl-3 pr-10 rounded-lg bg-[#F7F5F0] border border-[#D1CCC0] text-sm text-[#1F2937] focus:border-[#133B6B] focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNew((p) => !p)}
                      aria-label={showNew ? "Hide new password" : "Show new password"}
                      className="absolute right-2 top-1.5 inline-flex h-8 w-8 items-center justify-center text-[#4B5563] cursor-pointer"
                    >
                      {showNew ? <EyeSlash size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={resending}
                className="inline-flex items-center justify-center gap-2 min-h-10 px-4 py-2 rounded-lg bg-[#0B2545] hover:bg-[#133B6B] disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                {resending ? "Sending 6-Digit Code…" : "Send 6-Digit Email Code"}
              </button>
            </>
          ) : (
            <EmailOtpStepBox
              title="Confirm Password Change"
              emailMasked={emailMasked}
              demoOtpPreview={demoOtpPreview}
              otpCode={otpCode}
              onOtpChange={setOtpCode}
              onResend={() => void handleRequestOtp()}
              onBack={() => {
                setOtpRequested(false);
                setOtpCode("");
                setError("");
              }}
              backLabel="Edit passwords"
              resending={resending}
              busy={busy}
              submitLabel="Verify Code & Update Password"
              inputId="pwd-change-otp"
            />
          )}
        </form>
      )}
    </section>
  );
}
