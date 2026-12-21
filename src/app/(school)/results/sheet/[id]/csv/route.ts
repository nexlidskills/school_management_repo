import { getCurrentUser, contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";
import { resultStudents, sheetById, sheetScores, termComponents } from "@/lib/results";

const cell = (v: string | number) => {
  const s = String(v);
  // Quote when needed; a leading = + - @ is prefixed so spreadsheets do not treat it as a formula.
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** The score sheet as CSV (a template to fill in, with any scores already entered). */
export async function GET(_: Request, ctx: RouteContext<"/results/sheet/[id]/csv">) {
  const id = parseId((await ctx.params).id);
  const me = await getCurrentUser();
  if (!me?.membership || me.mustChangePassword || !id || !roleCan(me.membership.role, "scores.enter")) return new Response(null, { status: 404 });
  const data = await withContext(contextOf(me), async (tx) => {
    const sheet = await sheetById(tx, id);
    if (!sheet) return null;
    return {
      sheet,
      comps: await termComponents(tx, sheet.config_id),
      students: await resultStudents(tx, sheet.term_id, sheet.class_arm_id),
      scores: await sheetScores(tx, sheet.id),
    };
  });
  if (!data) return new Response(null, { status: 404 });
  const { sheet, comps, students, scores } = data;
  const lines = [
    ["Admission No", "Student", ...comps.map((c) => c.short_name)],
    ...students.map((s) => [s.admission_no, `${s.last_name} ${s.first_name}`, ...comps.map((c) => scores.get(`${s.id}:${c.id}`) ?? "")]),
  ].map((r) => r.map(cell).join(","));
  const name = `${sheet.label} ${sheet.subject} ${sheet.term_name} ${sheet.session}`.replace(/[^A-Za-z0-9]+/g, "-");
  return new Response(lines.join("\r\n") + "\r\n", {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
