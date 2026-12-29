import type { Metadata } from "next";

import AdminCommandWorkspace from "@/components/admin/AdminCommandWorkspace";

export const metadata: Metadata = {
  title: "Recurring Hotspots & Root Causes | LokVani AI",
  description:
    "Separate single-incident duplicate bursts from chronic post-repair hotspots, inspect cited records, and review preventive inspections.",
};

export default function AdminHotspotsPage() {
  return <AdminCommandWorkspace initialTab="hotspots" />;
}
