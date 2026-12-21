import { contextOf, getCurrentUser, getSchoolFeatures, type SchoolUser } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";
import { runById, runPayslips } from "@/lib/payroll";

const cell = (v: string) => (/[",\n]/.test(v) || /^[=+\-@]/.test(v) ? `"${v.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : v);

/** The bank schedule of a payroll run: one row per payslip with the net pay. Bursars and administrators only. */
export async function GET(_: Request, ctx: RouteContext<"/payroll/runs/[id]/bank.csv">) {
  const id = parseId((await ctx.params).id);
  const me = await getCurrentUser();
  if (!id || !me?.membership || me.mustChangePassword || !roleCan(me.membership.role, "payroll.manage")) return new Response(null, { status: 404 });
  if (!(await getSchoolFeatures(me.membership.schoolId)).has("hr_payroll")) return new Response(null, { status: 404 });
  const d = await withContext(contextOf(me as SchoolUser), async (tx) => {
    const r = await runById(tx, id);
    return r ? { r, slips: await runPayslips(tx, id) } : null;
  });
  if (!d || d.r.status === "cancelled") return new Response(null, { status: 404 });
  const lines = [["Staff number", "Name", "Bank", "Account number", "Account name", "Net pay (NGN)", "Narration"]];
  for (const s of d.slips) {
    if (Number(s.net_kobo) <= 0) continue;
    lines.push([s.staff_no, s.staff_name, s.bank_name, s.account_number, s.account_name, (Number(s.net_kobo) / 100).toFixed(2),
      `Salary ${d.r.run_no}`]);
  }
  const body = "\uFEFF" + lines.map((l) => l.map(cell).join(",")).join("\r\n") + "\r\n";
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${d.r.run_no.replace(/\//g, "-")}-bank-schedule.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
