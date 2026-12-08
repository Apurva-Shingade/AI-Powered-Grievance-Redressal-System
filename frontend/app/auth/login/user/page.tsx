import type { Metadata } from "next";

import AuthForm from "@/components/AuthForm";

export const metadata: Metadata = {
  title: "Citizen Sign In | LokVani AI",
  description:
    "Sign in to the LokVani AI citizen portal to file grievances and track municipal resolution progress.",
};

export default function UserLoginPage() {
  return <AuthForm type="login" role="user" />;
}
