import type { Metadata } from "next";

import CitizenDashboardWorkspace from "@/components/CitizenDashboardWorkspace";

export const metadata: Metadata = {
  title: "Citizen Portal | SamadhanAI",
  description:
    "Access your civic grievance records, monitor SLA status, and collaborate with local resolution desks.",
};

export default function CitizenPortalPage() {
  return <CitizenDashboardWorkspace />;
}
