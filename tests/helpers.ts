import { Client } from "pg";
import { TEST_OWNER_URL, TEST_URL } from "./env";

/** Looks up ids with the owner role (bypasses RLS) so tests can name people and schools. */
export async function lookup() {
  const c = new Client({ connectionString: TEST_OWNER_URL });
  await c.connect();
  const schools = Object.fromEntries(
    (await c.query("select short_code, id from schools")).rows.map((r) => [r.short_code, r.id as string]),
  );
  const users = Object.fromEntries(
    (await c.query("select coalesce(email::text, phone) as k, id from users")).rows.map((r) => [r.k, r.id as string]),
  );
  await c.end();
  return { schools, users };
}

/**
 * Runs `fn` as the application role, bound to a user and a school exactly the
 * way the web app does, then rolls everything back.
 */
export async function asApp<T>(userId: string | null, schoolId: string | null, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: TEST_URL });
  await c.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('app.user_id', $1, true), set_config('app.school_id', $2, true)", [userId ?? "", schoolId ?? ""]);
    return await fn(c);
  } finally {
    await c.query("rollback").catch(() => {});
    await c.end();
  }
}

/** Runs a statement inside a savepoint and returns the Postgres error, if any. */
export async function attempt(c: Client, sql: string, params: unknown[] = []): Promise<{ code?: string; message?: string } | null> {
  await c.query("savepoint t");
  try {
    await c.query(sql, params);
    await c.query("release savepoint t");
    return null;
  } catch (e) {
    await c.query("rollback to savepoint t");
    const err = e as { code?: string; message?: string };
    return { code: err.code, message: err.message };
  }
}
