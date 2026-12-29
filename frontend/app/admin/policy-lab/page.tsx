import type { Metadata } from "next";

import AdminCommandWorkspace from "@/components/admin/AdminCommandWorkspace";

export const metadata: Metadata = {
  title: "Policy Lab (V1–V4) | LokVani AI",
  description:
    "Activate V1–V4 CSV policy snapshots live, validate invalid_V3 rejections, and inspect C001 rule evolution.",
};

export default function AdminPolicyLabPage() {
  return <AdminCommandWorkspace initialTab="live-policy" />;
}
