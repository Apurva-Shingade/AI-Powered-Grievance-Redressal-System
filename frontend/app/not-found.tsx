import Link from "next/link";
import GovHeader from "@/components/GovHeader";
import GovFooter from "@/components/GovFooter";

export default function NotFound() {
  return (
    <div className="min-h-screen bg-[#F7F5F0] text-[#1F2937] flex flex-col">
      <GovHeader />
      <main id="main-content" className="flex-1 flex items-center justify-center px-6 py-16">
        <div className="max-w-lg w-full rounded-2xl bg-white border border-[#E2DED5] p-8 space-y-6 shadow-xs">
          <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#0B2545] text-white font-mono title-3">
            L
          </div>
          <div className="space-y-2">
            <p className="caption-3 font-mono text-[#133B6B]">ERROR 404</p>
            <h1 className="heading-3 text-[#0B2545]">This page could not be found</h1>
            <p className="body-3 text-[#4B5563]">
              The civic record or portal route you requested is unavailable. Return to the overview or file a new grievance directly.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link
              href="/"
              className="inline-flex items-center justify-center px-3.5 py-2 rounded-lg bg-[#0B2545] hover:bg-[#133B6B] text-white button-md transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
            >
              Back to overview
            </Link>
            <Link
              href="/user"
              className="inline-flex items-center justify-center px-3.5 py-2 rounded-lg bg-white hover:bg-[#EFECE6] text-[#0B2545] border border-[#D1CCC0] button-md transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
            >
              Open Citizen Portal
            </Link>
          </div>
        </div>
      </main>
      <GovFooter />
    </div>
  );
}
