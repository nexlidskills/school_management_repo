import { exportReport } from "@/lib/reports/export";

/** A report as CSV (opens in Excel or Google Sheets). */
export async function GET(req: Request, ctx: RouteContext<"/reports/[slug]/csv">) {
  return exportReport(req, (await ctx.params).slug, "csv");
}
