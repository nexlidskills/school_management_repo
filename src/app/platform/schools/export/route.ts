import { asc, eq } from "drizzle-orm";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { plans, schools } from "@/lib/db/schema";
import { schoolStats } from "@/lib/platform-stats";

const cell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /^[=+\-@]/.test(s) || /[",\n]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : "") + s.replace(/"/g, '""')}"` : s;
};

/** Every school's counts as a spreadsheet, for billing and follow-up. */
export async function GET() {
  const me = await requirePlatformAdmin();
  const { list, stats } = await withContext({ userId: me.userId, schoolId: null }, async (tx) => ({
    stats: await schoolStats(tx),
    list: await tx.select({ id: schools.id, name: schools.name, code: schools.shortCode, status: schools.status, plan: plans.name, ends: schools.subscriptionEndsOn })
      .from(schools).innerJoin(plans, eq(plans.id, schools.planId)).orderBy(asc(schools.name)),
  }));
  const head = ["School", "Code", "Status", "Plan", "Subscription ends", "Current term", "Students (active)", "New this term", "Students left",
    "Classes", "Staff records", "Admins", "Bursars", "Teachers", "Parents signing in", "Parents recorded", "People active this week", "Last active",
    "Registers this term", "Results published this term", "Bills this term", "Payments this term"];
  const lines = [head.join(",")];
  for (const s of list) {
    const x = stats.get(s.id);
    lines.push([s.name, s.code, s.status, s.plan, s.ends, x?.current_term, x?.students_active, x?.students_new_this_term, x?.students_left,
      x?.classes, x?.staff_records, x?.admins, x?.bursars, x?.teachers, x?.parent_accounts, x?.guardians, x?.users_active_7d,
      x?.last_activity ? new Date(x.last_activity).toISOString().slice(0, 10) : "", x?.registers_this_term, x?.results_published_this_term,
      x?.bills_this_term, x?.payments_this_term].map(cell).join(","));
  }
  return new Response("\uFEFF" + lines.join("\r\n") + "\r\n", {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="termly-schools-${new Date().toISOString().slice(0, 10)}.csv"`, "Cache-Control": "no-store" },
  });
}
