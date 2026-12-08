import type { Metadata } from "next";

import AuthForm from "@/components/AuthForm";

export const metadata: Metadata = {
  title: "Create Citizen Account | LokVani AI",
  description:
    "Register for a verified LokVani AI citizen account to submit civic complaints and receive resolution updates.",
};

export default function RegisterPage() {
  return <AuthForm type="register" role="user" />;
}
