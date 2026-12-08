import type { Metadata } from "next";

import CitizenDashboardWorkspace from "@/components/CitizenDashboardWorkspace";

export const metadata: Metadata = {
  title: "Citizen Dashboard | LokVani AI",
  description:
    "Track submitted grievances, AI triage tier assignments, District Authority transfers, and real-time resolution timelines.",
};

export default function UserDashboardPage() {
  return <CitizenDashboardWorkspace />;
}
