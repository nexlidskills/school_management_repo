import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import * as schema from "./schema";

/**
 * The application connects as the "sms_app" role, which owns no tables, so
 * PostgreSQL Row-Level Security applies to every query it makes.
 */
const globalForDb = globalThis as unknown as { __termlyPool?: Pool };

export const pool: Pool =
  globalForDb.__termlyPool ??
  new Pool({ connectionString: process.env.DATABASE_URL, max: Number(process.env.DB_POOL_MAX ?? 10) });
if (process.env.NODE_ENV !== "production") globalForDb.__termlyPool = pool;

export const db = drizzle(pool, { schema });
export type Db = typeof db;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export type DbContext = { userId: string | null; schoolId: string | null };

/**
 * Runs `fn` inside one transaction that is bound to a user and a school.
 * The database only honours the school if the user has an active membership
 * in it (see app.current_school_id()). Every query in `fn` is therefore
 * limited to that school's rows by Row-Level Security.
 */
export async function withContext<T>(ctx: DbContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.user_id', ${ctx.userId ?? ""}, true), set_config('app.school_id', ${ctx.schoolId ?? ""}, true)`,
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
