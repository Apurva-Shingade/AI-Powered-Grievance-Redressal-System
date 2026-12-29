"use client";

import { useState } from "react";
import Link from "next/link";
import { ShieldCheck, X } from "lucide-react";

const NOTICE_CONTENT = {
  accessibility: {
    title: "Accessibility Statement (GIGW)",
    body: "LokVani (IGRS 2.0) supports keyboard-only navigation, visible focus rings, ARIA landmarks, high-contrast ivory-and-navy typography (#F7F5F0 / #0B2545), multilingual English/Hindi/Marathi switching, and top-bar text scaling (A- / A / A+).",
  },
  privacy: {
    title: "Privacy & PII Protection Policy",
    body: "Citizen complaints retain only the details required for official ward resolution. Protected/sensitive complaints automatically mask citizen identities across action logs, audit ledgers, and the public /observability trace explorer.",
  },
} as const;

export default function GovFooter() {
  const [modalKind, setModalKind] = useState<"accessibility" | "privacy" | null>(null);

  return (
    <footer className="mt-auto border-t-4 border-[#FF9933] bg-[#0B2545] text-white">
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 space-y-6">
        <div className="grid grid-cols-1 gap-6 md:grid-cols-12 md:items-start">
          <div className="md:col-span-6 space-y-2">
            <div className="flex items-center gap-2 text-sm font-extrabold tracking-wide text-white">
              <ShieldCheck className="size-4 text-[#FF9933] shrink-0" />
              <span>LokVani (IGRS 2.0) — Public Grievance &amp; Accountability Portal</span>
            </div>
            <p className="text-xs sm:text-[13px] text-white/85 leading-relaxed">
              LokVani (IGRS 2.0) — HackFusion 4.0 Demonstration Portal | Nanded District Synthetic Dataset.
            </p>
          </div>

          <nav
            aria-label="Government Portal Footer Links"
            className="md:col-span-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs sm:text-[13px] font-medium text-white/90 md:justify-end"
          >
            <Link href="/user/complaint" className="hover:text-[#FF9933] hover:underline">
              Grievance Intake
            </Link>
            <Link href="/user/dashboard" className="hover:text-[#FF9933] hover:underline">
              Track Grievance
            </Link>
            <Link href="/admin/policy-lab" className="hover:text-[#FF9933] hover:underline">
              Policy Lab (V1–V4)
            </Link>
            <Link href="/observability" className="hover:text-[#FF9933] hover:underline">
              Public Observability Audit
            </Link>
            <button
              type="button"
              onClick={() => setModalKind("accessibility")}
              className="hover:text-[#FF9933] hover:underline cursor-pointer"
            >
              Accessibility Statement
            </button>
            <button
              type="button"
              onClick={() => setModalKind("privacy")}
              className="hover:text-[#FF9933] hover:underline cursor-pointer"
            >
              Privacy Policy
            </button>
          </nav>
        </div>

        <div className="border-t border-white/15 pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-white/75">
          <span>
            Designed in alignment with Guidelines for Indian Government Websites (GIGW) aesthetic standards.
          </span>
          <span className="font-mono text-white/80">
            Digital India • e-Governance Demo ({new Date().getFullYear()})
          </span>
        </div>
      </div>

      {modalKind && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="gov-footer-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B2545]/70 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-[#E2DED5] bg-[#FCFBFA] p-6 text-[#1F2937] shadow-lg space-y-4">
            <div className="flex items-center justify-between gap-3 border-b border-[#E2DED5] pb-3">
              <h2 id="gov-footer-modal-title" className="text-base font-bold text-[#0B2545]">
                {NOTICE_CONTENT[modalKind].title}
              </h2>
              <button
                type="button"
                onClick={() => setModalKind(null)}
                aria-label="Close modal"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E2DED5] bg-white text-[#4B5563] hover:text-[#0B2545] cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>
            <p className="text-sm text-[#374151] leading-relaxed">
              {NOTICE_CONTENT[modalKind].body}
            </p>
          </div>
        </div>
      )}
    </footer>
  );
}
