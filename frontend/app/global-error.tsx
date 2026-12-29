"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, RotateCcw } from "lucide-react";

import { reportFrontendError } from "@/lib/monitoring";

export default function GlobalErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    reportFrontendError(error, { boundary: "app/global-error.tsx", digest: error.digest });
  }, [error]);

  return (
    <html lang="en">
      <body className="min-h-screen bg-[#F7F5F0] text-[#1F2937] flex items-center justify-center px-4 py-12 font-sans antialiased">
        <div className="w-full max-w-lg rounded-2xl border border-[#E2DED5] bg-white p-6 sm:p-8 shadow-xs space-y-5 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]">
            <AlertTriangle size={24} />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl sm:text-2xl font-extrabold text-[#0B2545]">
              Unable to load LokVani Portal
            </h1>
            <p className="text-sm text-[#4B5563]">
              A temporary interface error occurred. Please reload or return to the homepage.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => reset()}
              className="inline-flex items-center gap-2 h-11 px-5 rounded-lg bg-[#0B2545] hover:bg-[#133B6B] text-white text-sm font-bold cursor-pointer"
            >
              <RotateCcw size={15} />
              <span>Reload View</span>
            </button>
            <Link
              href="/"
              className="inline-flex items-center gap-2 h-11 px-5 rounded-lg border border-[#D1CCC0] bg-[#F7F5F0] hover:bg-[#EFECE6] text-sm font-bold text-[#0B2545]"
            >
              Return Home
            </Link>
          </div>
        </div>
      </body>
    </html>
  );
}
