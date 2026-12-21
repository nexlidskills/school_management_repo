import { assertAppRole, pool } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * For uptime monitors and after each deploy: 200 when the app can reach the
 * database as the limited sms_app role, 503 otherwise. It reveals no data,
 * only the latest migration, so you can confirm the database is up to date.
 */
export async function GET() {
  const started = Date.now();
  try {
    await assertAppRole();
    const v = await pool.query<{ version: string | null }>("select app.schema_version() as version");
    return Response.json(
      { status: "ok", database: "ok", schema: v.rows[0]?.version ?? null, ms: Date.now() - started },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ status: "error", database: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
