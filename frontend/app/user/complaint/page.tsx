import type { Metadata } from "next";

import CitizenComplaintWorkspace from "@/components/CitizenComplaintWorkspace";

export const metadata: Metadata = {
  title: "Submit Grievance | LokVani AI",
  description:
    "File a civic grievance in English, Hindi, or Marathi via guided intake or voice assistant with instant three-tier AI routing.",
};

export default function UserComplaintPage() {
  return <CitizenComplaintWorkspace />;
}
