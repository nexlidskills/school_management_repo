/**
 * Loads the full demo data set (classes, staff, students and families,
 * attendance, results, fees and payments, announcements, payroll, expenses,
 * promotion and the activity log) into an EXISTING, EMPTY school, so that a
 * school can try every module. Runs as the owner, from your own computer:
 *
 *   npm run db:demo-school -- <SHORT CODE>
 *   npm run db:demo-school -- <SHORT CODE> --islamic   (a Muslim school: see demo-islamic.ts)
 *
 * The school's own administrator is used as the principal in the demo records.
 * Six demo logins are added (a bursar, two teachers and three parents) with
 * email addresses ending in .demo.example and one random password, printed once.
 *
 * The data stays: Termly never deletes results, payments or history. Use a
 * school account meant for testing, not one a school will run for real.
 */
import { Client } from "pg";
import { hashPassword, temporaryPassword } from "../src/lib/auth/password";
import { demo, named } from "./demo-config";
import { applyIslamicProfile } from "./demo-islamic";
import { seedAcademics } from "./seed-academics";
import { seedAttendance } from "./seed-attendance";
import { seedResults } from "./seed-results";
import { seedFinance } from "./seed-finance";
import { seedMessaging } from "./seed-messaging";
import { seedPayroll } from "./seed-payroll";
import { seedPromotion } from "./seed-promotion";
import { seedActivity } from "./seed-activity";

const LEVELS = ["nursery", "primary", "junior_secondary", "senior_secondary"];
const STANDARD_PEOPLE = [
  { key: "bursar@greenfield.example", name: "Mr. Ibrahim Musa", role: "bursar", title: "Bursar" },
  { key: "ngozi.okafor@greenfield.example", name: "Mrs. Ngozi Okafor", role: "teacher", title: "Class teacher" },
  { key: "tunde.bakare@greenfield.example", name: "Mr. Tunde Bakare", role: "teacher", title: "Mathematics teacher" },
  { key: "eze.family@example.com", name: "Mr. Chukwuemeka Eze", role: "parent", title: "" },
  { key: "bello.family@example.com", name: "Mrs. Aisha Bello", role: "parent", title: "" },
  { key: "adeyemi.family@example.com", name: "Mrs. Funmilayo Adeyemi", role: "parent", title: "" },
];

/** Errors where the connection dropped: the transaction was rolled back, so trying again is safe. */
export function isConnectionDrop(e: unknown) {
  const m = e instanceof Error ? `${(e as NodeJS.ErrnoException).code ?? ""} ${e.message}` : String(e);
  return /ECONNRESET|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|Connection terminated|connection timeout|socket hang up/i.test(m);
}

export async function loadDemoSchool(ownerUrl: string, code: string, log = console.log, islamic = false) {
  if (islamic) applyIslamicProfile();
  const PEOPLE = STANDARD_PEOPLE.map((p) => ({ ...p, name: named(p.name) }));
  // Keep-alive, and no crash when the network drops: the running query fails
  // instead, the transaction is rolled back by the server, and the caller retries.
  const c = new Client({ connectionString: ownerUrl, keepAlive: true, keepAliveInitialDelayMillis: 10_000 });
  c.on("error", () => {});
  await c.connect();
  const started = Date.now();
  const step = (what: string) => log(`  ${what}… (${Math.round((Date.now() - started) / 1000)}s)`);
  try {
    const s = (await c.query(
      `select s.id, s.name, s.short_code, s.status, s.levels, p.key as plan from schools s join plans p on p.id = s.plan_id
        where upper(s.short_code) = upper($1)`, [code])).rows[0];
    if (!s) {
      const all = await c.query("select short_code, name from schools order by id");
      throw new Error(`No school has the short code "${code}". Schools: ${all.rows.map((r) => `${r.short_code} (${r.name})`).join(", ") || "none"}`);
    }
    if (s.status === "suspended") throw new Error(`${s.name} is suspended. Set it to Trial or Active first.`);
    if (s.plan !== "premium") throw new Error(`${s.name} is on the ${s.plan} plan. Set it to Premium on its account page first, so every module can be loaded.`);
    for (const t of ["academic_sessions", "classes", "staff", "students", "families"]) {
      const n = (await c.query(`select count(*)::int n from ${t} where school_id = $1`, [s.id])).rows[0].n;
      if (n) throw new Error(`${s.name} already has ${t.replace("_", " ")} (${n}). Demo data can only go into an empty school.`);
    }
    const admin = (await c.query(
      `select u.id, u.full_name, u.email from memberships m join users u on u.id = m.user_id
        where m.school_id = $1 and m.role = 'school_admin' order by m.id limit 1`, [s.id])).rows[0];
    if (!admin) throw new Error(`${s.name} has no school administrator.`);
    const domain = `${s.short_code.toLowerCase().replace(/[^a-z0-9]/g, "")}.demo.example`;
    const mail = (e: string) => (e === "principal@greenfield.example" ? admin.email ?? "" : `${named(e.split("@")[0])}@${domain}`);
    const taken = await c.query("select email from users where email = any($1)", [PEOPLE.map((p) => mail(p.key))]);
    if (taken.rowCount) throw new Error(`Demo logins already exist (${taken.rows.map((r) => r.email).join(", ")}).`);

    const parts = String(admin.full_name).trim().split(/\s+/);
    const titled = /^(mr|mrs|miss|ms|dr|prof)\.?$/i.test(parts[0]) && parts.length > 2;
    const title = titled ? parts.shift()! : "";
    demo.code = s.short_code;
    demo.principalName = admin.full_name;
    demo.principal = { title, first: parts[0], last: parts.slice(1).join(" ") || parts[0], gender: null };
    demo.email = (e) => mail(e) || e;

    const password = temporaryPassword();
    const hash = await hashPassword(password);
    const creator = (await c.query("select id from users where is_platform_admin order by id limit 1")).rows[0]?.id ?? admin.id;

    await c.query("begin");
    if (!LEVELS.every((l) => s.levels.includes(l))) {
      await c.query("update schools set levels = $2 where id = $1", [s.id, LEVELS]);
      log("Turned on all four levels (nursery, primary, JSS and SS) for the demo classes.");
    }
    const ids = new Map<string, number>([["principal@greenfield.example", admin.id]]);
    for (const p of PEOPLE) {
      const u = (await c.query(
        `insert into users(full_name, email, password_hash, must_change_password) values ($1,$2,$3,false) returning id`,
        [p.name, mail(p.key), hash])).rows[0];
      await c.query("insert into memberships(school_id,user_id,role,title,created_by) values ($1,$2,$3,$4,$5)",
        [s.id, u.id, p.role, p.title, creator]);
      ids.set(p.key, u.id);
    }
    step("Classes, staff, pupils and families");
    await seedAcademics(c, { GMS: s.id }, ids);
    step("Attendance");
    await seedAttendance(c, s.id, ids);
    step("Scores, results and report cards (the longest step)");
    await seedResults(c, s.id, ids);
    step("School fees, bills and payments");
    await seedFinance(c, { GMS: s.id }, ids);
    step("Announcements");
    await seedMessaging(c, s.id, ids);
    step("Payroll and expenses");
    await seedPayroll(c, s.id, ids);
    step("Promotion");
    await seedPromotion(c, { GMS: s.id }, ids);
    step("Activity log");
    const entries = await seedActivity(c, s.id);
    step("Saving");
    await c.query(
      `insert into audit_logs(school_id, actor_user_id, actor_name, actor_role, action, entity_type, entity_id, summary)
       values ($1, $2, 'Setup script', 'System', 'school.demo_data_loaded', 'school', $3, 'Demo data loaded for testing')`,
      [s.id, creator, String(s.id)]);
    await c.query("commit");

    const count = async (t: string) => (await c.query(`select count(*)::int n from ${t} where school_id = $1`, [s.id])).rows[0].n;
    log(`\n${islamic ? "Islamic school demo" : "Demo"} data loaded into ${s.name} (${s.short_code}):`);
    log(`  ${await count("students")} students, ${await count("staff")} staff, ${await count("classes")} classes, ` +
      `${await count("invoices")} bills, ${await count("payments")} payments, ${await count("payroll_runs")} payroll runs, ${entries} activity entries`);
    log(`\nThe principal (${admin.full_name}) signs in with their own password. Demo logins, all with the password below:`);
    for (const p of PEOPLE) log(`  ${p.title || "Parent"}: ${p.name}  ${mail(p.key)}`);
    log(`\nPassword for the demo logins (shown once): ${password}\n`);
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    await c.end().catch(() => {});
  }
}

if (process.argv[1]?.endsWith("demo-school.ts")) {
  const url = process.env.DATABASE_OWNER_URL;
  const args = process.argv.slice(2);
  const islamic = args.some((a) => /^--(islamic|muslim)$/i.test(a));
  const code = args.find((a) => !a.startsWith("--")) ?? process.env.DEMO_SCHOOL_CODE;
  if (!url) { console.error("DATABASE_OWNER_URL is not set (put it in .env.production.local)."); process.exit(1); }
  if (!code) { console.error("Give the school's short code: npm run db:demo-school -- GMS"); process.exit(1); }
  (async () => {
    console.log("Loading the demo data. From Nigeria this takes several minutes: keep this window open and stay online.");
    for (let attempt = 1; ; attempt++) {
      try {
        await loadDemoSchool(url, code, console.log, islamic);
        return;
      } catch (e) {
        if (!isConnectionDrop(e) || attempt === 3) {
          console.error(e instanceof Error ? e.message : e);
          if (isConnectionDrop(e)) console.error("The connection kept dropping. Nothing was saved. Try again on a steadier connection (Wi-Fi rather than a phone hotspot).");
          process.exit(1);
        }
        console.log(`\nThe connection to the database dropped (${(e as NodeJS.ErrnoException).code ?? "network"}). Nothing was saved. Trying again in 10 seconds (attempt ${attempt + 1} of 3)…`);
        await new Promise((r) => setTimeout(r, 10_000));
      }
    }
  })();
}
