import type { Metadata } from "next";

import AdminCommandWorkspace from "@/components/admin/AdminCommandWorkspace";

export const metadata: Metadata = {
  title: "Authority Dashboard | SamadhanAI",
  description:
    "Monitor SLA adherence, authority rankings, supervisor alerts, and live civic grievance resolution queues.",
};

export default function AdminDashboardPage() {
  return <AdminCommandWorkspace initialTab="queue" />;
}
