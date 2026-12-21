import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { PasswordForm } from "./password-form";

export const metadata: Metadata = { title: "Change password" };

export default async function ChangePasswordPage() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  return (
    <main className="mx-auto max-w-md p-6 md:p-12">
      <h1 className="mb-2 text-3xl">{me.mustChangePassword ? "Choose your own password" : "Change password"}</h1>
      <p className="mb-6 text-muted">
        {me.mustChangePassword
          ? "You signed in with a temporary password. Choose a new one to continue."
          : "Changing your password signs you out on your other devices."}
      </p>
      <PasswordForm />
    </main>
  );
}
