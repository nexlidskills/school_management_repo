import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import Link from "next/link";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage() {
  const me = await getCurrentUser();
  if (me && !me.mustChangePassword) redirect(me.membership ? "/dashboard" : me.isPlatformAdmin ? "/platform" : "/select-school");

  return (
    <main className="grid min-h-screen md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <section className="flex flex-col gap-4 bg-side p-8 text-white md:p-14">
        <div className="font-serif text-3xl font-bold">Termly</div>
        <h1 className="max-w-[16ch] text-[clamp(30px,4vw,46px)] text-white">School management, in one place</h1>
        <p className="max-w-[46ch] opacity-90">
          Admissions, attendance, results and report cards, fees and receipts, staff and expenses,
          with a portal for parents.
        </p>
      </section>
      <section className="p-8 md:p-14">
        <h2 className="mb-1 text-2xl">Sign in</h2>
        <p className="mb-6 text-muted">Staff, parents and administrators all sign in here.</p>
        <LoginForm />
        <p className="mt-8 text-sm text-muted"><Link href="/privacy" className="underline">Privacy notice</Link>: what Termly keeps and who can see it.</p>
      </section>
    </main>
  );
}
