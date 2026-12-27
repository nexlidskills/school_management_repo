import { sql } from "drizzle-orm";
import { getCurrentUser, contextOf, getSchoolFeatures, requestIp } from "@/lib/auth/session";
import { withContext, rows } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { batchById, type Snapshot } from "@/lib/results";
import { reportsPdf } from "@/lib/report-pdf";
import { pdfBrand } from "@/lib/branding";

// A large class can take a little while to draw.
export const maxDuration = 60;

/** The most report cards in one file, so one download cannot tie the server up. */
const MAX_CARDS = 120;

/**
 * A class's published report cards in one PDF, one per page: every student,
 * or the students chosen (?s=12&s=15). Row-Level Security decides whose cards
 * are returned: administrators, and the class teacher of that class.
 * Withdrawn (reopened) report cards are left out.
 */
export async function GET(req: Request, ctx: RouteContext<"/results/class/[id]/report-cards">) {
  const id = parseId((await ctx.params).id);
  const me = await getCurrentUser();
  if (!me?.membership || me.mustChangePassword || !id) return new Response(null, { status: 404 });
  if (!roleCan(me.membership.role, "scores.enter")) return new Response(null, { status: 404 });
  if (!(await getSchoolFeatures(me.membership.schoolId)).has("results")) return new Response(null, { status: 404 });
  const url = new URL(req.url);
  const chosen = url.searchParams.getAll("s").map((x) => parseId(x)).filter((x): x is number => !!x);
  const ip = await requestIp();

  const got = await withContext(contextOf(me), async (tx) => {
    const b = await batchById(tx, id);
    if (!b) return null;
    const cards = await rows<{ snapshot: Snapshot }>(tx, sql`
      select v.snapshot
      from report_cards rc join report_card_versions v on v.report_card_id = rc.id and v.version = rc.latest_version
      where rc.batch_id = ${b.id} and not rc.withdrawn
        and (${chosen.length === 0} or rc.student_id in (select jsonb_array_elements_text(${JSON.stringify(chosen)}::jsonb)::bigint))
      order by v.snapshot->'student'->>'name'`);
    if (!cards.length || cards.length > MAX_CARDS) return { b, cards, brand: null };
    await audit(tx, me, {
      schoolId: me.membership!.schoolId, action: "results.report_cards_downloaded", entityType: "class_result_batch", entityId: b.id,
      summary: `Downloaded ${cards.length} report card(s) for ${b.label}, ${b.term_name} ${b.session}`, ip,
    });
    return { b, cards, brand: await pdfBrand(tx) };
  });
  if (!got) return new Response(null, { status: 404 });
  if (!got.cards.length) return new Response("There are no published report cards to download for these students.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  if (!got.brand) return new Response(`Choose at most ${MAX_CARDS} students at a time.`, { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });

  const { b } = got;
  const pdf = await reportsPdf(got.cards.map((c) => c.snapshot), `${b.label} report cards – ${b.term_name} ${b.session}`, got.brand);
  const name = `${b.label} ${b.term_name} ${b.session} report cards`.replace(/[^A-Za-z0-9]+/g, "-");
  const download = url.searchParams.get("download") === "1";
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
