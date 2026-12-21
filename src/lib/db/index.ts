import { Pool, types } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql, type SQL } from "drizzle-orm";
import * as schema from "./schema";

/**
 * The application connects as the "sms_app" role, which owns no tables, so
 * PostgreSQL Row-Level Security applies to every query it makes.
 */
// DATE columns stay as 'YYYY-MM-DD' strings: a calendar date has no time zone.
types.setTypeParser(1082, (v) => v);
// COUNT(*) and other BIGINTs below 2^53 arrive as numbers.
types.setTypeParser(20, (v) => (Number.isSafeInteger(Number(v)) ? Number(v) : v) as never);

const globalForDb = globalThis as unknown as { __termlyPool?: Pool };

export const pool: Pool =
  globalForDb.__termlyPool ??
  new Pool({
    connectionString: process.env.DATABASE_URL,
    max: Number(process.env.DB_POOL_MAX ?? 10),
    // Hosted databases (Supabase): DATABASE_CA_CERT holds the provider's CA certificate (PEM),
    // so the connection is encrypted and the server's identity is checked.
    ...(process.env.DATABASE_CA_CERT ? { ssl: { ca: process.env.DATABASE_CA_CERT.replace(/\\n/g, "\n"), rejectUnauthorized: true } } : {}),
  });
if (process.env.NODE_ENV !== "production") globalForDb.__termlyPool = pool;

export const db = drizzle(pool, { schema });
export type Db = typeof db;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export type DbContext = { userId: number | null; schoolId: number | null };

/**
 * Runs `fn` inside one transaction that is bound to a user and a school.
 * The database only honours the school if the user has an active membership
 * in it (see app.current_school_id()). Every query in `fn` is therefore
 * limited to that school's rows by Row-Level Security.
 */
let roleChecked: Promise<void> | null = null;

/**
 * Once per server process: refuse to run if DATABASE_URL points at a role that
 * Row-Level Security does not bind (a superuser, a BYPASSRLS role or the owner
 * of the tables). That would silently remove the wall between schools.
 */
export function assertAppRole(): Promise<void> {
  roleChecked ??= pool.query<{ role: string; unsafe: boolean }>(`
    select current_user as role,
           r.rolsuper or r.rolbypassrls or exists (select 1 from pg_tables where schemaname = 'public' and tableowner = current_user) as unsafe
    from pg_roles r where r.rolname = current_user`).then(({ rows }) => {
    if (!rows[0] || rows[0].unsafe) {
      throw new Error(`DATABASE_URL connects as "${rows[0]?.role}", which bypasses Row-Level Security. Use the sms_app role.`);
    }
  }).catch((e) => { roleChecked = null; throw e; });
  return roleChecked;
}

export async function withContext<T>(ctx: DbContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  await assertAppRole();
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.user_id', ${ctx.userId == null ? "" : String(ctx.userId)}, true), set_config('app.school_id', ${ctx.schoolId == null ? "" : String(ctx.schoolId)}, true)`,
    );
    return fn(tx);
  });
}

/** Postgres error helpers */
export function pgErrorCode(e: unknown): string | undefined {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code ?? err?.cause?.code;
}
export function pgErrorMessage(e: unknown): string {
  const err = e as { message?: string; cause?: { message?: string } };
  return err?.cause?.message ?? err?.message ?? "Unknown database error";
}

/** Runs a raw SQL query in a transaction and returns its rows. */
export async function rows<T>(tx: Tx, q: SQL): Promise<T[]> {
  const r = await tx.execute(q);
  return r.rows as T[];
}

/** First row of a raw SQL query, or undefined. */
export async function one<T>(tx: Tx, q: SQL): Promise<T | undefined> {
  return (await rows<T>(tx, q))[0];
}
