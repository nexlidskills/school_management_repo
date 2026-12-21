/**
 * DEVELOPMENT ONLY: wipes the database, re-applies all migrations and loads the
 * demo data. Refuses to run when NODE_ENV=production.
 *
 *   npm run db:reset
 */
import { Client } from "pg";
import { migrate } from "./migrate";
import { seed } from "./seed";

export async function resetDatabase(ownerUrl: string, withSeed = true, log = console.log) {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to reset a production database");
  const c = new Client({ connectionString: ownerUrl });
  await c.connect();
  await c.query("drop schema if exists app cascade; drop schema if exists public cascade; create schema public;");
  await c.end();
  await migrate(ownerUrl, log);
  if (withSeed) await seed(ownerUrl, log);
}

if (process.argv[1]?.endsWith("reset.ts")) {
  resetDatabase(process.env.DATABASE_OWNER_URL!).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
