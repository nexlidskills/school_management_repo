/**
 * Demo data: plans, feature switches, a platform administrator, three schools
 * and (scripts/seed-academics.ts, seed-attendance.ts) classes, staff, families, students, attendance and results. Runs as the OWNER role.
 *
 *   npm run db:seed
 *
 * Every demo account uses the password printed at the end. These are sample
 * people and fictional schools.
 */
import { Client } from "pg";
import { hash } from "@node-rs/argon2";
import { seedAcademics } from "./seed-academics";
import { seedAttendance } from "./seed-attendance";
import { seedResults } from "./seed-results";
import { seedFinance } from "./seed-finance";
import { seedMessaging } from "./seed-messaging";
import { seedPayroll } from "./seed-payroll";
import { seedPromotion } from "./seed-promotion";

export const DEMO_PASSWORD = "Termly2026!";

const FEATURES: [string, string, string][] = [
  ["academics", "Academics and students", "Sessions, terms, classes, subjects, admissions and student records"],
  ["attendance", "Attendance", "Daily class registers and staff attendance"],
  ["results", "Results and report cards", "CA and exam scores, approvals and report cards"],
  ["parent_portal", "Parent portal", "Parents see their children's results, attendance and fees"],
  ["finance", "Fees and payments", "Fee setup, invoices, payments, receipts and statements"],
  ["expenses", "Expenses", "Expense records and income and expenditure summaries"],
  ["reports", "Reports", "Academic, financial and administrative reports"],
  ["messaging", "Announcements", "Announcements and notifications to parents and staff"],
  ["hr_payroll", "Staff and payroll", "Staff records, salaries and payroll"],
];

const PLANS: [string, string, string, string[]][] = [
  ["starter", "Starter", "Academics, attendance, results and the parent portal",
    ["academics", "attendance", "results", "parent_portal"]],
  ["standard", "Standard", "Starter plus fees, expenses, reports and announcements",
    ["academics", "attendance", "results", "parent_portal", "finance", "expenses", "reports", "messaging"]],
  ["premium", "Premium", "Everything, including staff and payroll", FEATURES.map((f) => f[0])],
];

type SeedUser = { name: string; email?: string; phone?: string; role: string; title?: string };

export async function seed(connectionString: string, log = console.log) {
  const c = new Client({ connectionString });
  await c.connect();
  try {
    const existing = await c.query("select count(*)::int as n from schools");
    if (existing.rows[0].n > 0) {
      log("Schools already exist. Seed skipped (run npm run db:reset for a fresh database).");
      return;
    }
    await c.query("begin");
    const pw = await hash(DEMO_PASSWORD, { memoryCost: 19456, timeCost: 2, parallelism: 1 });

    for (const [i, [key, name, desc]] of FEATURES.entries())
      await c.query("insert into features(key,name,description,sort_order) values ($1,$2,$3,$4)", [key, name, desc, i]);
    for (const [i, [key, name, desc, feats]] of PLANS.entries()) {
      await c.query("insert into plans(key,name,description,sort_order) values ($1,$2,$3,$4)", [key, name, desc, i]);
      await c.query(
        `insert into plan_features(plan_id, feature_id)
         select p.id, f.id from plans p, features f where p.key = $1 and f.key = any($2::text[])`, [key, feats]);
    }

    const userIds = new Map<string, number>();
    async function user(u: { name: string; email?: string; phone?: string; platform?: boolean }) {
      const k = u.email ?? u.phone!;
      if (userIds.has(k)) return userIds.get(k)!;
      const { rows } = await c.query<{ id: number }>(
        `insert into users(full_name, email, phone, password_hash, is_platform_admin, must_change_password)
         values ($1,$2,$3,$4,$5,false) returning id`,
        [u.name, u.email ?? null, u.phone ?? null, pw, !!u.platform],
      );
      const id = rows[0].id;
      userIds.set(k, id);
      return id;
    }

    const platformId = await user({ name: "Termly Operations", email: "platform@termly.example", platform: true });

    // Schools get fixed, easy-to-remember ids: Greenfield (the demo school) is 1.
    async function school(s: {
      id: number; name: string; code: string; levels: string[]; plan: string; status: string; city: string; state: string;
      address: string; phone: string; email: string; motto: string; ends: string | null; people: SeedUser[];
    }) {
      const sid = s.id;
      await c.query(
        `insert into schools(id,name,short_code,levels,address,city,state,phone,email,motto,status,plan_id,subscription_ends_on)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,(select id from plans where key = $12),$13)`,
        [sid, s.name, s.code, s.levels, s.address, s.city, s.state, s.phone, s.email, s.motto, s.status, s.plan, s.ends],
      );
      await c.query(
        `insert into audit_logs(school_id, actor_user_id, actor_name, actor_role, action, entity_type, entity_id, summary)
         values ($1,$2,'Termly Operations','Platform administrator','school.created','school',$4,$3)`,
        [sid, platformId, `School account created on the ${s.plan} plan`, String(sid)],
      );
      for (const p of s.people) {
        const uid = await user(p);
        await c.query("insert into memberships(school_id,user_id,role,title,created_by) values ($1,$2,$3,$4,$5)",
          [sid, uid, p.role, p.title ?? "", platformId]);
      }
      return sid;
    }

    const gms = await school({
      id: 1, name: "Greenfield Model Schools", code: "GMS", levels: ["nursery", "primary", "junior_secondary", "senior_secondary"],
      plan: "premium", status: "active", city: "Ikeja", state: "Lagos", address: "14 Adeola Crescent",
      phone: "0801 555 0142", email: "info@greenfield.example", motto: "Knowledge, character, service", ends: "2027-09-15",
      people: [
        { name: "Mrs. Folake Adebayo", email: "principal@greenfield.example", role: "school_admin", title: "Principal" },
        { name: "Mr. Ibrahim Musa", email: "bursar@greenfield.example", role: "bursar", title: "Bursar" },
        { name: "Mrs. Ngozi Okafor", email: "ngozi.okafor@greenfield.example", role: "teacher", title: "Class teacher" },
        { name: "Mr. Tunde Bakare", email: "tunde.bakare@greenfield.example", role: "teacher", title: "Mathematics teacher" },
        { name: "Mr. Chukwuemeka Eze", email: "eze.family@example.com", phone: "+2348035550111", role: "parent" },
        { name: "Mrs. Aisha Bello", email: "bello.family@example.com", role: "parent" },
        { name: "Mrs. Funmilayo Adeyemi", email: "adeyemi.family@example.com", phone: "+2348055550133", role: "parent" },
      ],
    });
    const cva = await school({
      id: 2, name: "Crestview Academy", code: "CVA", levels: ["primary", "junior_secondary", "senior_secondary"],
      plan: "starter", status: "active", city: "Gwarinpa", state: "FCT Abuja", address: "3 Crescent Close",
      phone: "0902 555 0170", email: "office@crestview.example", motto: "Excellence in all things", ends: "2027-01-10",
      people: [
        { name: "Dr. Samuel Okon", email: "head@crestview.example", role: "school_admin", title: "Principal" },
        { name: "Miss Halima Garba", email: "halima.garba@crestview.example", role: "teacher", title: "Teacher" },
        // Same parent as at Greenfield: one login, two schools, each school sees only its own data.
        { name: "Mrs. Funmilayo Adeyemi", email: "adeyemi.family@example.com", role: "parent" },
      ],
    });
    // Crestview bought fees and payments as an add-on to the Starter plan.
    await c.query(
      `insert into school_feature_overrides(school_id, feature_id, enabled, reason, updated_by)
       values ($1,(select id from features where key = 'finance'),true,'Add-on purchased',$2)`,
      [cva, platformId]);
    await school({
      id: 3, name: "St. Bridget's Nursery and Primary", code: "SBN", levels: ["nursery", "primary"],
      plan: "standard", status: "suspended", city: "Independence Layout", state: "Enugu", address: "21 Park Avenue",
      phone: "0813 555 0190", email: "admin@stbridgets.example", motto: "Faith and learning", ends: "2026-11-30",
      people: [{ name: "Mrs. Chinwe Obi", email: "head@stbridgets.example", role: "school_admin", title: "Head teacher" }],
    });

    // New schools created on the platform continue from 4.
    await c.query("select setval(pg_get_serial_sequence('schools','id'), (select max(id) from schools))");

    await seedAcademics(c, { GMS: gms, CVA: cva }, userIds);
    await seedAttendance(c, gms, userIds);
    await seedResults(c, gms, userIds);
    await seedFinance(c, { GMS: gms, CVA: cva }, userIds);
    await seedMessaging(c, gms, userIds);
    await seedPayroll(c, gms, userIds);
    await seedPromotion(c, { GMS: gms, CVA: cva }, userIds);

    await c.query("commit");
    log("Demo data created. Password for every demo account: " + DEMO_PASSWORD);
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    await c.end();
  }
}

if (process.argv[1]?.endsWith("seed.ts")) {
  seed(process.env.DATABASE_OWNER_URL!).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
