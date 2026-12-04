import { redirect } from "next/navigation";

export default function AdminRegisterPage() {
  // Officer accounts are strictly provisioned by the District Administration (Login Only)
  redirect("/auth/login/admin");
}
