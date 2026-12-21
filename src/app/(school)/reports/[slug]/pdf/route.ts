import { exportReport } from "@/lib/reports/export";

/** A report as a printable A4 landscape PDF. */
export async function GET(req: Request, ctx: RouteContext<"/reports/[slug]/pdf">) {
  return exportReport(req, (await ctx.params).slug, "pdf");
}
