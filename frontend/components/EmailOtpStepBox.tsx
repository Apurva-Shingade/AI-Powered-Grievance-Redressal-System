"use client";

import { ArrowLeft, ArrowRight, EnvelopeSimple, Key } from "@phosphor-icons/react";

interface EmailOtpStepBoxProps {
  title?: string;
  emailMasked: string;
  demoOtpPreview?: string | null;
  otpCode: string;
  onOtpChange: (nextCode: string) => void;
  onResend: () => void;
  onBack?: () => void;
  backLabel?: string;
  resending?: boolean;
  busy?: boolean;
  submitLabel: string;
  inputId?: string;
}

export default function EmailOtpStepBox({
  title = "Verify Your Email (6-Digit Code)",
  emailMasked,
  demoOtpPreview,
  otpCode,
  onOtpChange,
  onResend,
  onBack,
  backLabel = "Edit details",
  resending = false,
  busy = false,
  submitLabel,
  inputId = "email-otp-code",
}: EmailOtpStepBoxProps) {
  const digitsOnly = otpCode.replace(/\D/g, "").slice(0, 6);

  return (
    <div
      data-testid="email-otp-step"
      className="rounded-xl border border-[#BFDBFE] bg-[#F7F5F0] p-4 sm:p-5 space-y-4"
    >
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#EBF2FA] border border-[#BFDBFE] text-[#0B2545]">
          <EnvelopeSimple size={17} weight="regular" />
        </div>
        <div className="space-y-1">
          <h2 className="text-sm sm:text-base font-extrabold text-[#0B2545]">
            {title}
          </h2>
          <p className="text-xs text-[#4B5563]">
            Enter the 6-digit verification code sent to <strong className="text-[#0B2545]">{emailMasked}</strong>.
          </p>
        </div>
      </div>

      {demoOtpPreview && (
        <div
          role="status"
          data-testid="demo-otp-preview"
          className="rounded-lg border border-[#FCD34D] bg-[#FFFBEB] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#92400E]"
        >
          <span>
            Demo Email Preview — your 6-digit verification code is{" "}
            <strong className="font-mono text-sm tracking-wider text-[#0B2545]">
              {demoOtpPreview}
            </strong>
          </span>
          <button
            type="button"
            onClick={() => onOtpChange(demoOtpPreview)}
            className="rounded border border-[#D97706]/40 bg-white px-2.5 py-1 text-[11px] font-bold text-[#92400E] hover:bg-[#FEF3C7] cursor-pointer"
          >
            Fill Code
          </button>
        </div>
      )}

      <div className="space-y-1.5">
        <label htmlFor={inputId} className="block caption-3 uppercase text-[#4B5563]">
          6-Digit Verification Code
        </label>
        <div className="relative">
          <Key
            size={16}
            weight="regular"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#6B7280]"
          />
          <input
            id={inputId}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            placeholder="000000"
            value={digitsOnly}
            onChange={(e) => onOtpChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
            className="w-full h-12 pl-9 pr-3 rounded-lg bg-white border border-[#D1CCC0] text-center font-mono text-lg font-extrabold tracking-[0.45em] text-[#0B2545] placeholder:tracking-[0.45em] placeholder:text-[#9CA3AF] focus:border-[#133B6B] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#133B6B]/30"
            required
          />
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            disabled={busy || resending}
            className="inline-flex items-center gap-1 font-semibold text-[#4B5563] hover:text-[#0B2545] cursor-pointer disabled:opacity-50"
          >
            <ArrowLeft size={13} />
            <span>{backLabel}</span>
          </button>
        ) : (
          <span />
        )}

        <button
          type="button"
          onClick={onResend}
          disabled={busy || resending}
          className="font-bold text-[#133B6B] hover:underline cursor-pointer disabled:opacity-50 text-left sm:text-right"
        >
          {resending ? "Sending new code…" : "Resend 6-digit code"}
        </button>
      </div>

      <button
        type="submit"
        disabled={busy || digitsOnly.length !== 6}
        className="w-full min-h-11 px-4 py-2 rounded-lg bg-[#0B2545] hover:bg-[#133B6B] disabled:opacity-50 text-white button-md inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
      >
        <span>{busy ? "Verifying code…" : submitLabel}</span>
        {!busy && <ArrowRight size={16} weight="regular" />}
      </button>
    </div>
  );
}
