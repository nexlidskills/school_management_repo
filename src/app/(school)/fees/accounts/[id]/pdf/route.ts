import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { accountFor, schoolHeader, statement } from "@/lib/finance";
import { pdfResponse, statementPdf } from "@/lib/finance-pdf";
import { pdfUser } from "../../../pdf-guard";

/** A family's statement as PDF (finance staff, or that family's parents). */
export async function GET(_: Request, ctx: RouteContext<"/fees/accounts/[id]/pdf">) {
  const id = parseId((await ctx.params).id);
  const me = await pdfUser();
  if (!me || !id) return new Response(null, { status: 404 });
  const d = await withContext(contextOf(me), async (tx) => {
    const a = await accountFor(tx, id);
    if (!a) return null;
    return { a, lines: await statement(tx, id), school: await schoolHeader(tx) };
  });
  if (!d) return new Response(null, { status: 404 });
  return pdfResponse(await statementPdf(d.school, d.a, d.lines), `Statement ${d.a.name}`);
}
