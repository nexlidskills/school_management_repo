/**
 * Backs up the Termly schemas (public and app) with pg_dump, in PostgreSQL's
 * compressed custom format, to backups/ (git-ignored).
 *
 *   npm run db:backup                 (uses DATABASE_OWNER_URL; production: put it in .env.production.local)
 *
 * Use a pg_dump at least as new as the server (Supabase runs PostgreSQL 15 or 17).
 * Keep copies off the machine too, and run the restore drill regularly.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** Splits a connection URL so the password goes in PGPASSWORD, not the command line. */
export function pgArgs(url: string) {
  const u = new URL(url);
  const env = { ...process.env, PGPASSWORD: decodeURIComponent(u.password) };
  u.password = "";
  return { dbname: u.toString(), env, name: u.pathname.slice(1), host: u.hostname };
}

export function run(cmd: string, args: string[], env: NodeJS.ProcessEnv) {
  const r = spawnSync(cmd, args, { env, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${cmd} failed: ${(r.stderr || r.error?.message || "").trim()}`);
  return r.stdout;
}

export function dump(url: string, file: string) {
  const { dbname, env } = pgArgs(url);
  run("pg_dump", ["--format=custom", "--no-owner", "--schema=public", "--schema=app", `--file=${file}`, `--dbname=${dbname}`], env);
  return statSync(file).size;
}

if (process.argv[1]?.endsWith("backup.ts")) {
  const url = process.env.DATABASE_OWNER_URL;
  if (!url) {
    console.error("DATABASE_OWNER_URL is not set");
    process.exit(1);
  }
  const dir = join(process.cwd(), "backups");
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 16);
  const file = join(dir, `termly-${pgArgs(url).name}-${stamp}.dump`);
  try {
    const size = dump(url, file);
    console.log(`Backup written: ${file} (${(size / 1024).toFixed(0)} KB)`);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
