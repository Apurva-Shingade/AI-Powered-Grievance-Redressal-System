import Link from "next/link";

export default function NotFound() {
  return (
    <main className="min-h-screen bg-[#FAFAFA] text-[#18181B] flex items-center justify-center px-6 py-16">
      <div className="max-w-lg w-full rounded-2xl bg-white border border-[#E4E4E7] p-8 space-y-6">
        <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#18181B] text-white font-mono title-3">
          L
        </div>
        <div className="space-y-2">
          <p className="caption-3 font-mono text-[#1D4ED8]">ERROR 404</p>
          <h1 className="heading-3 text-[#18181B]">This page could not be found</h1>
          <p className="body-3 text-[#52525B]">
            The civic record or portal route you requested is unavailable. Return to the overview or file a new grievance directly.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Link
            href="/"
            className="inline-flex items-center justify-center px-3 py-2 rounded-lg bg-[#18181B] hover:bg-[#27272A] text-white button-md transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
          >
            Back to overview
          </Link>
          <Link
            href="/user"
            className="inline-flex items-center justify-center px-3 py-2 rounded-lg bg-white hover:bg-[#F4F4F5] text-[#18181B] border border-[#D4D4D8] button-md transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
          >
            Open Citizen Portal
          </Link>
        </div>
      </div>
    </main>
  );
}
