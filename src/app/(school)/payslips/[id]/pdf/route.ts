import { contextOf, getCurrentUser, getSchoolFeatures, type SchoolUser } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";
import { schoolHeader } from "@/lib/finance";
import { monthLabel, payslipById, payslipLines } from "@/lib/payroll";
import { pdfResponse, payslipPdf } from "@/lib/finance-pdf";

/** A payslip as PDF. Row-Level Security decides who may read it: the staff member (once approved), the bursar, administrators. */
export async function GET(_: Request, ctx: RouteContext<"/payslips/[id]/pdf">) {
  const id = parseId((await ctx.params).id);
  const me = await getCurrentUser();
  if (!id || !me?.membership || me.mustChangePassword) return new Response(null, { status: 404 });
  const role = me.membership.role;
  if (!roleCan(role, "payslips.own") && !roleCan(role, "payroll.manage")) return new Response(null, { status: 404 });
  if (!(await getSchoolFeatures(me.membership.schoolId)).has("hr_payroll")) return new Response(null, { status: 404 });
  const d = await withContext(contextOf(me as SchoolUser), async (tx) => {
    const p = await payslipById(tx, id);
    return p ? { p, lines: await payslipLines(tx, id), school: await schoolHeader(tx) } : null;
  });
  if (!d) return new Response(null, { status: 404 });
  const month = monthLabel(d.p.period);
  return pdfResponse(await payslipPdf(d.school, d.p, d.lines, month), `Payslip ${d.p.staff_no} ${month}`);
}
