import type { Metadata } from "next";

import AdminCommandWorkspace from "@/components/admin/AdminCommandWorkspace";

export const metadata: Metadata = {
  title: "Spatial Triage Map | LokVani AI",
  description:
    "Inspect ward-level civic grievance clusters and geographic priority hotspots across the jurisdiction.",
};

export default function AdminMapPage() {
  return <AdminCommandWorkspace initialTab="map" />;
}
