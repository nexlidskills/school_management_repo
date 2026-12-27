import { sql } from "drizzle-orm";
import { getCurrentUser, contextOf } from "@/lib/auth/session";
import { withContext, one } from "@/lib/db";
import { logoResponse } from "@/lib/branding";

/** The signed-in person's school's logo. Row-Level Security limits it to that school. */
export async function GET() {
  const me = await getCurrentUser();
  if (!me?.membership) return new Response(null, { status: 404 });
  const logo = await withContext(contextOf(me), (tx) =>
    one<{ content_type: string; data: Buffer }>(tx, sql`select content_type, data from school_logos where school_id = app.current_school_id()`));
  return logoResponse(logo);
}
