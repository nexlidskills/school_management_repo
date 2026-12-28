import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { accountFor, paymentAllocations, paymentById, schoolHeader } from "@/lib/finance";
import { pdfResponse, receiptPdf } from "@/lib/finance-pdf";
import { pdfUser } from "../../../pdf-guard";

/** A receipt as PDF. Row-Level Security decides who may read it (finance staff, the paying family's parents). */
export async function GET(_: Request, ctx: RouteContext<"/fees/payments/[id]/pdf">) {
  const id = parseId((await ctx.params).id);
  const me = await pdfUser();
  if (!me || !id) return new Response(null, { status: 404 });
  const d = await withContext(contextOf(me), async (tx) => {
    const p = await paymentById(tx, id);
    if (!p) return null;
    return { p, allocs: await paymentAllocations(tx, id), school: await schoolHeader(tx), account: await accountFor(tx, Number(p.student_id)) };
  });
  if (!d) return new Response(null, { status: 404 });
  return pdfResponse(await receiptPdf(d.school, d.p, d.allocs, d.account), `Receipt ${d.p.receipt_no}`);
}
