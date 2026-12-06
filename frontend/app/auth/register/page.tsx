import type { Metadata } from "next";

import AuthForm from "@/components/AuthForm";

export const metadata: Metadata = {
  title: "Create Citizen Account | SamadhanAI",
  description:
    "Register for a verified SamadhanAI citizen account to submit civic complaints and receive resolution updates.",
};

export default function RegisterPage() {
  return <AuthForm type="register" role="user" />;
}
