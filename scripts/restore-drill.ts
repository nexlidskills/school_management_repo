/**
 * Restore drill: proves a backup can be restored and is complete and safe.
 *
 *   1. Create an EMPTY database owned by the owner role (locally:
 *        sudo -u postgres createdb -O sms_owner termly_drill;
 *      on Supabase: a separate project, or a branch).
 *   2. RESTORE_DRILL_URL=<owner URL of that database>
 *      RESTORE_DRILL_APP_URL=<sms_app URL of that database>   (optional; adds the isolation check)
 *      npm run db:restore-drill
 *
 * It backs up DATABASE_OWNER_URL, restores the file into the empty database
 * and compares the two: every table's row count, the migrations applied,
 * Row-Level Security on every table, the policies, and (with the app URL)
 * that a principal still sees only their own school. A report is written to
 * backups/. It refuses to touch a database that already has tables.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { dump, pgArgs, run } from "./backup";

type Counts = Map<string, number>;

async function inspect(url: string) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    const tables = (await c.query(`select c.relname as t, c.relrowsecurity as rls from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' order by 1`)).rows as { t: string; rls: boolean }[];
    const counts: Counts = new Map();
    for (const { t } of tables) counts.set(t, Number((await c.query(`select count(*) as n from public."${t}"`)).rows[0].n));
    const migrations = tables.some((t) => t.t === "schema_migrations")
      ? (await c.query("select name from schema_migrations order by name")).rows.map((r) => r.name as string) : [];
    const policies = Number((await c.query("select count(*) as n from pg_policies where schemaname = 'public'")).rows[0].n);
    const functions = Number((await c.query("select count(*) as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app'")).rows[0].n);
    const noRls = tables.filter((t) => !t.rls && t.t !== "schema_migrations").map((t) => t.t);
    return { counts, migrations, policies, functions, noRls };
  } finally {
    await c.end();
  }
}

/** As sms_app on the restored copy: a principal sees their own school's students and no one else's. */
async function isolation(appUrl: string, ownerUrl: string) {
  const o = new Client({ connectionString: ownerUrl });
  await o.connect();
  const m = (await o.query(`select m.user_id, m.school_id, (select count(*) from students s where s.school_id = m.school_id)::int as own,
      (select count(*) from students s where s.school_id <> m.school_id)::int as other
    from memberships m where m.role = 'school_admin' and m.status = 'active' order by m.school_id limit 1`)).rows[0];
  await o.end();
  if (!m) return "skipped (no school administrator in the backup)";
  const a = new Client({ connectionString: appUrl });
  await a.connect();
  try {
    await a.query("begin");
    await a.query("select set_config('app.user_id', $1, true), set_config('app.school_id', $2, true)", [String(m.user_id), String(m.school_id)]);
    const seen = Number((await a.query("select count(*) as n from students")).rows[0].n);
    const foreign = Number((await a.query("select count(*) as n from students where school_id <> $1", [m.school_id])).rows[0].n);
    await a.query("rollback");
    if (seen !== m.own || foreign !== 0) throw new Error(`Isolation check failed: saw ${seen} students (expected ${m.own}), ${foreign} from other schools`);
    return `passed (school ${m.school_id}: sees its ${seen} students, 0 of the other ${m.other})`;
  } finally {
    await a.end();
  }
}

export async function restoreDrill(sourceUrl: string, targetUrl: string, appUrl?: string, log = console.log) {
  const src = pgArgs(sourceUrl), dst = pgArgs(targetUrl);
  if (src.host === dst.host && src.name === dst.name) throw new Error("The drill database must not be the source database.");
  const t = new Client({ connectionString: targetUrl });
  await t.connect();
  const busy = Number((await t.query("select count(*) as n from pg_tables where schemaname in ('public', 'app')")).rows[0].n);
  if (busy) { await t.end(); throw new Error(`The drill database ${dst.name} already has ${busy} tables. Use an empty database.`); }
  await t.query("create extension if not exists citext");
  await t.end();

  const dir = join(process.cwd(), "backups");
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 16);
  const file = join(dir, `drill-${stamp}.dump`);
  const t0 = Date.now();
  const size = dump(sourceUrl, file);
  const t1 = Date.now();
  // A new database already has the public schema (and citext was added above), so those entries are skipped.
  const toc = run("pg_restore", ["--list", file], dst.env).split("\n")
    .filter((l) => !/ SCHEMA - public /.test(l) && !/ EXTENSION - citext /.test(l) && !/ COMMENT - SCHEMA public /.test(l));
  const listFile = file + ".list";
  writeFileSync(listFile, toc.join("\n"));
  run("pg_restore", ["--no-owner", "--exit-on-error", "--single-transaction", `--use-list=${listFile}`, `--dbname=${dst.dbname}`, file], dst.env);
  const t2 = Date.now();

  const a = await inspect(sourceUrl), b = await inspect(targetUrl);
  const problems: string[] = [];
  for (const [table, n] of a.counts) if (b.counts.get(table) !== n) problems.push(`${table}: ${n} rows in the source, ${b.counts.get(table) ?? "missing"} restored`);
  if (a.migrations.join() !== b.migrations.join()) problems.push("schema_migrations differ");
  if (a.policies !== b.policies) problems.push(`policies: ${a.policies} vs ${b.policies}`);
  if (a.functions !== b.functions) problems.push(`app functions: ${a.functions} vs ${b.functions}`);
  if (b.noRls.length) problems.push(`Row-Level Security off on: ${b.noRls.join(", ")}`);
  const iso = appUrl ? await isolation(appUrl, targetUrl) : "not run (set RESTORE_DRILL_APP_URL)";

  const rows = [...a.counts.values()].reduce((x, y) => x + y, 0);
  const report = [
    `Termly restore drill, ${new Date().toISOString()}`,
    `Source: ${src.name} on ${src.host}  →  drill copy: ${dst.name} on ${dst.host}`,
    `Backup: ${(size / 1024).toFixed(0)} KB in ${((t1 - t0) / 1000).toFixed(1)} s; restore: ${((t2 - t1) / 1000).toFixed(1)} s`,
    `Tables: ${a.counts.size}, rows: ${rows}, migrations: ${b.migrations.length} (latest ${b.migrations.at(-1) ?? "none"}), policies: ${b.policies}, app functions: ${b.functions}`,
    `Isolation as sms_app: ${iso}`,
    problems.length ? `RESULT: FAILED\n  - ${problems.join("\n  - ")}` : "RESULT: PASSED — every table restored with the same number of rows.",
  ].join("\n");
  writeFileSync(join(dir, `restore-drill-${stamp}.txt`), report + "\n");
  log(report);
  if (problems.length) throw new Error("Restore drill failed");
}

if (process.argv[1]?.endsWith("restore-drill.ts")) {
  const src = process.env.DATABASE_OWNER_URL, dst = process.env.RESTORE_DRILL_URL;
  if (!src || !dst) {
    console.error("Set DATABASE_OWNER_URL (the database to back up) and RESTORE_DRILL_URL (an empty database to restore into).");
    process.exit(1);
  }
  restoreDrill(src, dst, process.env.RESTORE_DRILL_APP_URL).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
