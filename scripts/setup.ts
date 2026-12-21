/**
 * PRODUCTION setup (safe to run again): applies migrations, adds the plans and
 * features, and creates the first platform administrator. It never loads demo
 * data and never deletes anything.
 *
 *   1. Put the owner connection in .env.production.local (git-ignored):
 *        DATABASE_OWNER_URL=postgres://postgres:...@db.<ref>.supabase.co:5432/postgres
 *        PLATFORM_ADMIN_NAME="Your Name"
 *        PLATFORM_ADMIN_EMAIL=you@yourcompany.com
 *   2. npm run db:setup
 *
 * The administrator's temporary password is printed once, here in the
 * terminal, and must be changed at first sign-in.
 */
import { Client } from "pg";
import { migrate } from "./migrate";
import { ensureReferenceData } from "./reference-data";
import { hashPassword, temporaryPassword } from "../src/lib/auth/password";
import { normalizeEmail } from "../src/lib/identifiers";

export async function setup(ownerUrl: string, admin: { name?: string; email?: string }, log = console.log) {
  const c = new Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    const app = await c.query("select rolsuper, rolbypassrls from pg_roles where rolname = 'sms_app'");
    if (!app.rowCount) throw new Error("The sms_app role does not exist yet. Run db/roles.sql (with a strong password) first.");
    if (app.rows[0].rolsuper || app.rows[0].rolbypassrls) throw new Error("sms_app must not be a superuser or bypass Row-Level Security.");
  } finally {
    await c.end();
  }

  await migrate(ownerUrl, log);

  const d = new Client({ connectionString: ownerUrl });
  await d.connect();
  try {
    await d.query("begin");
    const added = await ensureReferenceData(d);
    log(added ? `Added ${added} plans and features.` : "Plans and features are in place.");

    const existing = await d.query("select email from users where is_platform_admin and status = 'active' limit 1");
    let secret: string | null = null;
    let createdEmail = "";
    if (existing.rowCount) {
      log(`A platform administrator already exists (${existing.rows[0].email}). No account created.`);
    } else {
      const email = normalizeEmail(admin.email ?? "");
      const name = (admin.name ?? "").trim();
      if (!email || name.length < 2) throw new Error("Set PLATFORM_ADMIN_NAME and PLATFORM_ADMIN_EMAIL to create the first platform administrator.");
      secret = temporaryPassword();
      createdEmail = email;
      const u = await d.query(
        `insert into users(full_name, email, password_hash, is_platform_admin, must_change_password)
         values ($1, $2, $3, true, true) returning id`, [name, email, await hashPassword(secret)]);
      await d.query(
        `insert into audit_logs(school_id, actor_user_id, actor_name, actor_role, action, entity_type, entity_id, summary)
         values (null, $1, 'Setup script', 'System', 'platform.admin_created', 'user', $2, $3)`,
        [u.rows[0].id, String(u.rows[0].id), `First platform administrator created: ${name}`]);
    }
    await d.query("commit");
    if (secret) {
      log(`\nPlatform administrator: ${createdEmail}`);
      log(`Temporary password (shown once, change it at first sign-in): ${secret}\n`);
    }
  } catch (e) {
    await d.query("rollback").catch(() => {});
    throw e;
  } finally {
    await d.end();
  }
}

if (process.argv[1]?.endsWith("setup.ts")) {
  const url = process.env.DATABASE_OWNER_URL;
  if (!url) {
    console.error("DATABASE_OWNER_URL is not set (put it in .env.production.local).");
    process.exit(1);
  }
  setup(url, { name: process.env.PLATFORM_ADMIN_NAME, email: process.env.PLATFORM_ADMIN_EMAIL }).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
