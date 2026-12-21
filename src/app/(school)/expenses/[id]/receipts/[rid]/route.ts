import { sql } from "drizzle-orm";
import { contextOf, getCurrentUser, getSchoolFeatures, type SchoolUser } from "@/lib/auth/session";
import { one, withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";

/** An expense's receipt file. Bursars and administrators only (Row-Level Security). */
export async function GET(_: Request, ctx: RouteContext<"/expenses/[id]/receipts/[rid]">) {
  const p = await ctx.params;
  const id = parseId(p.id);
  const rid = parseId(p.rid);
  const me = await getCurrentUser();
  if (!id || !rid || !me?.membership || me.mustChangePassword || !roleCan(me.membership.role, "expenses.manage")) return new Response(null, { status: 404 });
  if (!(await getSchoolFeatures(me.membership.schoolId)).has("expenses")) return new Response(null, { status: 404 });
  const f = await withContext(contextOf(me as SchoolUser), (tx) => one<{ file_name: string; content_type: string; data: Buffer }>(tx, sql`
    select file_name, content_type, data from expense_receipts where id = ${rid} and expense_id = ${id}`));
  if (!f) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(f.data), {
    headers: {
      "Content-Type": f.content_type,
      "Content-Disposition": `inline; filename="${f.file_name.replace(/[^\w.\- ]+/g, "_")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
