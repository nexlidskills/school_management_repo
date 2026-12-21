import { getCurrentUser, contextOf, getSchoolFeatures } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";
import { reportCardVersion } from "@/lib/results";
import { reportPdf } from "@/lib/report-pdf";

/**
 * A published report card as PDF. Row-Level Security decides who may read it
 * (administrators, the class teacher, the student's own parents).
 */
export async function GET(req: Request, ctx: RouteContext<"/results/report/[id]/pdf">) {
  const id = parseId((await ctx.params).id);
  const me = await getCurrentUser();
  if (!me?.membership || me.mustChangePassword || !id) return new Response(null, { status: 404 });
  const role = me.membership.role;
  if (!roleCan(role, "scores.enter") && !roleCan(role, "children.view")) return new Response(null, { status: 404 });
  if (!(await getSchoolFeatures(me.membership.schoolId)).has("results")) return new Response(null, { status: 404 });
  const version = parseId(new URL(req.url).searchParams.get("v"));
  const card = await withContext(contextOf(me), (tx) => reportCardVersion(tx, id, version));
  if (!card) return new Response(null, { status: 404 });
  const pdf = await reportPdf(card.snapshot);
  const s = card.snapshot;
  const name = `${s.student.name} ${s.term.name} ${s.term.session}${card.version > 1 ? ` v${card.version}` : ""}`.replace(/[^A-Za-z0-9]+/g, "-");
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${name}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
