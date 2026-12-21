import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { pool } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth/session";
import { chooseSchool, logout } from "@/app/actions/auth";
import { ROLE_LABELS, type SchoolRole } from "@/lib/permissions";
import { Chip, Notice } from "@/components/ui";

export const metadata: Metadata = { title: "Choose a school" };

export default async function SelectSchool({ searchParams }: PageProps<"/select-school">) {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  if (me.mustChangePassword) redirect("/account/password");
  const rows = (await pool.query("select * from app.auth_user_memberships($1)", [me.userId])).rows as {
    membership_id: number; school_name: string; school_status: string; role: SchoolRole; title: string;
  }[];
  const sp = await searchParams;

  return (
    <main className="mx-auto max-w-xl p-6 md:p-12">
      <h1 className="mb-2 text-3xl">Choose where to work</h1>
      <p className="mb-6 text-muted">Signed in as {me.fullName}. Each school&apos;s records are kept completely separate.</p>
      {sp.error ? <Notice tone="error">That school is not available to you right now.</Notice> : null}
      <div className="grid gap-3">
        {me.isPlatformAdmin ? (
          <form action={chooseSchool}>
            <input type="hidden" name="membershipId" value="platform" />
            <button className="w-full rounded-xl border border-rule p-4 text-left hover:border-teal hover:bg-soft">
              <b className="block text-teal">Platform administration</b>
              <span className="text-sm text-muted">All schools, plans and feature switches</span>
            </button>
          </form>
        ) : null}
        {rows.map((m) => (
          <form action={chooseSchool} key={m.membership_id}>
            <input type="hidden" name="membershipId" value={m.membership_id} />
            <button disabled={m.school_status === "suspended"}
              className="w-full rounded-xl border border-rule p-4 text-left hover:border-teal hover:bg-soft disabled:cursor-not-allowed disabled:opacity-60">
              <span className="flex items-center justify-between gap-2">
                <b>{m.school_name}</b>
                {m.school_status !== "active" ? <Chip value={m.school_status} /> : null}
              </span>
              <span className="text-sm text-muted">{m.title || ROLE_LABELS[m.role]}</span>
            </button>
          </form>
        ))}
      </div>
      <form action={logout} className="mt-6"><button className="btn btn-ghost">Sign out</button></form>
    </main>
  );
}
