import { Suspense } from "react";
import type { Metadata } from "next";

import AdminGrievanceDetailWorkspace from "@/components/admin/AdminGrievanceDetailWorkspace";

export const metadata: Metadata = {
  title: "Checklist & Map | LokVani AI",
  description:
    "Full-page grievance execution workspace with interactive field checklist, Leaflet GPS origin map, linked department tasks, verification, and audit timeline.",
};

interface AdminGrievanceDetailPageProps {
  params: Promise<{ id: string }>;
}

export default async function AdminGrievanceDetailPage({
  params,
}: AdminGrievanceDetailPageProps) {
  const { id } = await params;

  return (
    <Suspense
      fallback={
        <div className="flex flex-1 flex-col space-y-6 pb-10">
          <div className="h-24 animate-pulse rounded-lg border border-[#E2DED5] bg-white" />
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <div className="xl:col-span-7 h-96 animate-pulse rounded-lg border border-[#E2DED5] bg-white" />
            <div className="xl:col-span-5 h-96 animate-pulse rounded-lg border border-[#E2DED5] bg-white" />
          </div>
        </div>
      }
    >
      <AdminGrievanceDetailWorkspace grievanceRef={id} />
    </Suspense>
  );
}
