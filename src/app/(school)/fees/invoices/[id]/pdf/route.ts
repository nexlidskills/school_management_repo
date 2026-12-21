import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { earlierArrears, invoiceAllocations, invoiceById, invoiceLines, schoolHeader } from "@/lib/finance";
import { invoicePdf, pdfResponse } from "@/lib/finance-pdf";
import { pdfUser } from "../../../pdf-guard";

/** A bill as PDF. Row-Level Security decides who may read it (finance staff, the student's own parents). */
export async function GET(_: Request, ctx: RouteContext<"/fees/invoices/[id]/pdf">) {
  const id = parseId((await ctx.params).id);
  const me = await pdfUser();
  if (!me || !id) return new Response(null, { status: 404 });
  const d = await withContext(contextOf(me), async (tx) => {
    const inv = await invoiceById(tx, id);
    if (!inv) return null;
    return {
      inv, lines: await invoiceLines(tx, id), allocs: await invoiceAllocations(tx, id), school: await schoolHeader(tx),
      arrears: inv.status === "issued" ? await earlierArrears(tx, inv) : undefined,
    };
  });
  if (!d) return new Response(null, { status: 404 });
  return pdfResponse(await invoicePdf(d.school, d.inv, d.lines, d.allocs, d.arrears), `${d.inv.invoice_no} ${d.inv.student}`);
}
