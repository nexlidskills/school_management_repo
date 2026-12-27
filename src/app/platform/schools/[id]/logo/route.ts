import { sql } from "drizzle-orm";
import { getCurrentUser } from "@/lib/auth/session";
import { withContext, one } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { logoResponse } from "@/lib/branding";

/** Any school's logo, for the platform administrator. */
export async function GET(_: Request, ctx: RouteContext<"/platform/schools/[id]/logo">) {
  const id = parseId((await ctx.params).id);
  const me = await getCurrentUser();
  if (!me?.isPlatformAdmin || !id) return new Response(null, { status: 404 });
  const logo = await withContext({ userId: me.userId, schoolId: null }, (tx) =>
    one<{ content_type: string; data: Buffer }>(tx, sql`select content_type, data from school_logos where school_id = ${id}`));
  return logoResponse(logo);
}
