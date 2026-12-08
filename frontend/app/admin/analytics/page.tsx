import type { Metadata } from "next";

import AdminCommandWorkspace from "@/components/admin/AdminCommandWorkspace";

export const metadata: Metadata = {
  title: "Volume Analytics & Forecasting | LokVani AI",
  description:
    "Analyze grievance volume forecasts, resolution distributions, and emerging hotspot anomalies across departments.",
};

export default function AdminAnalyticsPage() {
  return <AdminCommandWorkspace initialTab="analytics" />;
}
