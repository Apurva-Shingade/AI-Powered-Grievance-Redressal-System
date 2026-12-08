import type { Metadata } from "next";

import AuthForm from "@/components/AuthForm";

export const metadata: Metadata = {
  title: "Authority Officer Sign In | LokVani AI",
  description:
    "Sign in to the District, Tahsil, or Local Body Officer Command desk for hierarchical grievance evaluation.",
};

export default function AdminLoginPage() {
  return <AuthForm type="login" role="admin" />;
}
