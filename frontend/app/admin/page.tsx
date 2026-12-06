import type { Metadata } from "next";

import AdminCommandWorkspace from "@/components/admin/AdminCommandWorkspace";

export const metadata: Metadata = {
  title: "Officer Command Queue | SamadhanAI",
  description:
    "Inspect prioritized citizen grievances, evaluate Rank 1 escalations, and execute inter-authority transfers.",
};

export default function AdminCommandPage() {
  return <AdminCommandWorkspace initialTab="queue" />;
}
