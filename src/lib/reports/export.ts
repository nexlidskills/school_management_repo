import "server-only";
import { contextOf, getCurrentUser, getSchoolFeatures, type SchoolUser } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canRun, exportName, missingFeatures, resolveFilters, schoolName, toCsv, type Params } from "./engine";
import { reportBySlug } from "./defs";
import { reportPdf } from "./pdf";
import { pdfBrand } from "@/lib/branding";

/**
 * Downloads a report as CSV or PDF. The same checks as the page run on the
 * server: a signed-in school user whose role may run the report, on a plan with
 * Reports and the report's own features; anything else answers 404. The query
 * runs under Row-Level Security and every download is written to the activity log.
 */
export async function exportReport(req: Request, slug: string, format: "csv" | "pdf") {
  const def = reportBySlug(slug);
  const me = await getCurrentUser();
  if (!def || !me?.membership || me.mustChangePassword || !canRun(def, me.membership.role)) return new Response(null, { status: 404 });
  const features = await getSchoolFeatures(me.membership.schoolId);
  if (!features.has("reports") || missingFeatures(def, features).length) return new Response(null, { status: 404 });
  const sp: Params = Object.fromEntries(new URL(req.url).searchParams);
  const user = me as SchoolUser;
  const out = await withContext(contextOf(user), async (tx) => {
    const { filters } = await resolveFilters(tx, def, sp);
    if (filters.missing.length) return null;
    const table = await def.run(tx, filters, { role: user.membership.role, features });
    const school = await schoolName(tx);
    const brand = format === "pdf" ? await pdfBrand(tx) : undefined;
    await audit(tx, user, {
      schoolId: user.membership.schoolId, action: "report.exported", entityType: "report", entityId: def.slug,
      summary: `Downloaded ${def.title} (${format.toUpperCase()}): ${table.subtitle}`,
      changes: { report: def.slug, format, filters: sp, rows: table.rows.length },
    });
    return { table, school, brand };
  });
  if (!out) return new Response("Choose the report's filters first.", { status: 400 });
  const name = exportName(def.title, out.table);
  if (format === "csv") {
    return new Response(toCsv(def.title, out.school, out.table), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}.csv"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  const buf = await reportPdf(out.school, def.title, out.table, user.fullName, out.brand);
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${name}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
