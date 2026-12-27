import { getCurrentUser, contextOf, getSchoolFeatures } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";
import { reportCardVersion } from "@/lib/results";
import { reportPdf } from "@/lib/report-pdf";
import { pdfBrand } from "@/lib/branding";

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
  const url = new URL(req.url);
  const version = parseId(url.searchParams.get("v"));
  const got = await withContext(contextOf(me), async (tx) => {
    const card = await reportCardVersion(tx, id, version);
    return card ? { card, brand: await pdfBrand(tx) } : null;
  });
  if (!got) return new Response(null, { status: 404 });
  const { card } = got;
  const pdf = await reportPdf(card.snapshot, got.brand);
  const s = card.snapshot;
  const name = `${s.student.name} ${s.term.name} ${s.term.session}${card.version > 1 ? ` v${card.version}` : ""}`.replace(/[^A-Za-z0-9]+/g, "-");
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${url.searchParams.get("download") === "1" ? "attachment" : "inline"}; filename="${name}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
