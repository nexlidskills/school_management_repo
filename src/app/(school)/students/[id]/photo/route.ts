import { sql } from "drizzle-orm";
import { getCurrentUser, contextOf } from "@/lib/auth/session";
import { withContext, one } from "@/lib/db";
import { parseId } from "@/lib/ids";

/**
 * Serves a student's photo. The query runs under the signed-in user's
 * context, so Row-Level Security decides who may see it (admins and bursars,
 * the student's teachers and the student's own parents).
 */
export async function GET(_: Request, ctx: RouteContext<"/students/[id]/photo">) {
  const id = parseId((await ctx.params).id);
  const me = await getCurrentUser();
  if (!me?.membership || me.mustChangePassword || !id) return new Response(null, { status: 404 });
  const photo = await withContext(contextOf(me), (tx) =>
    one<{ content_type: string; data: Buffer }>(tx, sql`select content_type, data from student_photos where student_id = ${id}`));
  if (!photo) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(photo.data), {
    headers: {
      "Content-Type": photo.content_type,
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline",
    },
  });
}
