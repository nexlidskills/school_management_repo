import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { asApp } from "./helpers";
import { TEST_OWNER_URL, TEST_URL } from "./env";

let owner: Client;
beforeAll(async () => {
  owner = new Client({ connectionString: TEST_OWNER_URL });
  await owner.connect();
});
afterAll(async () => {
  await owner.end();
});

describe("launch hardening (0009)", () => {
  it("every table has Row-Level Security switched on", async () => {
    const r = await owner.query(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity and c.relname <> 'schema_migrations'`);
    expect(r.rows).toEqual([]);
    // schema_migrations is not readable by the app at all.
    const app = new Client({ connectionString: TEST_URL });
    await app.connect();
    await expect(app.query("select * from schema_migrations")).rejects.toThrow(/permission denied/);
    await app.end();
  });

  it("no database role other than sms_app can call the app's functions", async () => {
    const pub = await owner.query(`select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and has_function_privilege('public', p.oid, 'execute')`);
    expect(pub.rows[0].n).toBe(0);
    await owner.query("begin");
    try {
      await owner.query("create role termly_intruder nologin");
      await owner.query("grant termly_intruder to current_user with set true");
      await owner.query("set local role termly_intruder");
      await expect(owner.query("select * from app.auth_find_user('principal@greenfield.example')")).rejects.toThrow(/permission denied/);
    } finally {
      await owner.query("rollback");
    }
  });

  it("the app role cannot prune sign-in history; the owner can", async () => {
    await asApp(null, null, async (c) => {
      await expect(c.query("select app.prune_login_events()")).rejects.toThrow(/permission denied/);
    });
    await owner.query("begin");
    expect(Number((await owner.query("select app.prune_login_events() as n")).rows[0].n)).toBeGreaterThanOrEqual(0);
    await owner.query("rollback");
  });

  it("sign-in is throttled per email or phone and per IP address", async () => {
    await asApp(null, null, async (c) => {
      const t = async (id: string, ip: string) => (await c.query("select app.auth_throttled($1, $2) as t", [id, ip])).rows[0].t;
      expect(await t("ghost@nowhere.example", "203.0.113.9")).toBeNull();
      for (let i = 0; i < 10; i++) await c.query("select app.auth_register_attempt(null, 'ghost@nowhere.example', false, 'unknown user', '203.0.113.9')");
      expect(await t("ghost@nowhere.example", "198.51.100.1")).toBe("identifier");
      expect(await t("someone.else@nowhere.example", "198.51.100.1")).toBeNull();
      // Password spraying: one IP trying many different accounts.
      for (let i = 0; i < 20; i++) await c.query("select app.auth_register_attempt(null, $1, false, 'unknown user', '203.0.113.9')", [`spray${i}@nowhere.example`]);
      expect(await t("fresh@nowhere.example", "203.0.113.9")).toBe("ip");
      // A successful sign-in does not count against anyone.
      await c.query("select app.auth_register_attempt(null, 'ok@nowhere.example', true, '', '192.0.2.5')");
      expect(await t("ok@nowhere.example", "192.0.2.5")).toBeNull();
    });
  });

  it("foreign keys used for lookups have an index", async () => {
    const r = await owner.query(`
      with fk as (
        select distinct c.conrelid as rel, c.conrelid::regclass::text as tbl, c.conkey[array_length(c.conkey, 1)] as attnum
        from pg_constraint c join pg_namespace n on n.oid = c.connamespace where c.contype = 'f' and n.nspname = 'public')
      select tbl || '.' || a.attname as col from fk join pg_attribute a on a.attrelid = fk.rel and a.attnum = fk.attnum
      where a.attname !~ '(_by|actor_id|actor_user_id)$' and tbl not in ('plan_features', 'school_feature_overrides')
        and not exists (select 1 from pg_index i where i.indrelid = fk.rel and i.indkey[0] = fk.attnum)`);
    expect(r.rows.map((x) => x.col)).toEqual([]);
  });

  it("the app refuses to start on a connection that bypasses Row-Level Security", async () => {
    const g = globalThis as unknown as { __termlyPool?: { end(): Promise<void> } };
    for (const [url, ok] of [[TEST_OWNER_URL, false], [TEST_URL, true]] as const) {
      vi.resetModules();
      delete g.__termlyPool;
      process.env.DATABASE_URL = url;
      const { assertAppRole, pool } = await import("@/lib/db");
      if (ok) await expect(assertAppRole()).resolves.toBeUndefined();
      else await expect(assertAppRole()).rejects.toThrow(/bypasses Row-Level Security/);
      await pool.end();
      delete g.__termlyPool;
    }
  });
});
