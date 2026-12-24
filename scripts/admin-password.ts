/**
 * PRODUCTION: give the platform administrator a fresh temporary password.
 * Use it when the first temporary password was lost or does not work.
 *
 *   npm run db:admin-password
 *
 * Reads DATABASE_OWNER_URL and PLATFORM_ADMIN_EMAIL from .env.production.local.
 * It shows the account's recent sign-in attempts (to explain a refusal), sets a
 * new temporary password that must be changed at the next sign-in, clears the
 * lockout, signs the account out everywhere and records the change in the
 * activity log. The new password is printed once.
 */
import { Client } from "pg";
import { hashPassword, temporaryPassword } from "../src/lib/auth/password";
import { normalizeEmail } from "../src/lib/identifiers";

const REASONS: Record<string, string> = {
  "bad password": "wrong password",
  "unknown user": "no account with that email",
};

async function main() {
  const url = process.env.DATABASE_OWNER_URL;
  const email = normalizeEmail(process.env.PLATFORM_ADMIN_EMAIL ?? "");
  if (!url) throw new Error("DATABASE_OWNER_URL is not set (put it in .env.production.local).");
  if (!email) throw new Error("PLATFORM_ADMIN_EMAIL is not set (put it in .env.production.local).");

  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    const u = await c.query("select id, full_name, status, locked_until from users where email = $1 and is_platform_admin", [email]);
    if (!u.rowCount) {
      const any = await c.query("select email from users where is_platform_admin");
      throw new Error(`No platform administrator has the email ${email}.` +
        (any.rowCount ? ` Platform administrators: ${any.rows.map((r) => r.email).join(", ")}` : " Run npm run db:setup first."));
    }
    const user = u.rows[0];
    if (user.status !== "active") throw new Error(`That account is ${user.status}, not active.`);

    const ev = await c.query(
      `select created_at, success, reason, identifier from login_events
        where user_id = $1 or identifier = $2 order by created_at desc limit 8`, [user.id, email]);
    console.log(`\nRecent sign-in attempts for ${email}:`);
    if (!ev.rowCount) console.log("  none: the site has not received a sign-in with this email yet (check the address you typed).");
    for (const e of ev.rows) {
      const when = new Date(e.created_at).toLocaleString();
      console.log(`  ${when}  ${e.success ? "signed in" : "refused"}${e.reason ? ` (${REASONS[e.reason] ?? e.reason})` : ""}  typed: ${e.identifier}`);
    }
    if (user.locked_until && new Date(user.locked_until) > new Date()) console.log("  The account was locked after 5 wrong passwords; this clears it.");

    const secret = temporaryPassword();
    await c.query("begin");
    await c.query(
      `update users set password_hash = $2, must_change_password = true, failed_logins = 0, locked_until = null where id = $1`,
      [user.id, await hashPassword(secret)]);
    await c.query("delete from sessions where user_id = $1", [user.id]);
    await c.query(
      `insert into audit_logs(school_id, actor_user_id, actor_name, actor_role, action, entity_type, entity_id, summary)
       values (null, $1, 'Setup script', 'System', 'platform.admin_password_reset', 'user', $2, $3)`,
      [user.id, String(user.id), `Temporary password issued for ${user.full_name} from the owner's computer`]);
    await c.query("commit");

    const recent = await c.query(
      "select count(*)::int n from login_events where not success and identifier = $1 and created_at > now() - interval '15 minutes'", [email]);
    console.log(`\nNew temporary password for ${email} (shown once, change it at sign-in): ${secret}`);
    console.log("Type it exactly: the dashes and the upper and lower case letters matter.");
    if (recent.rows[0].n >= 10) console.log("Note: there were 10 or more failed attempts in the last 15 minutes. Wait 15 minutes before signing in.");
    console.log("");
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
