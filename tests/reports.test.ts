import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { lookup } from "./helpers";
import { TEST_OWNER_URL, TEST_URL } from "./env";

// The reports run through the app's own code (src/lib/reports) as the sms_app
// role, so Row-Level Security applies exactly as on the website.
process.env.DATABASE_URL = TEST_URL;
const { withContext, pool } = await import("@/lib/db");
const { REPORTS, reportBySlug } = await import("@/lib/reports/defs");
const { canRun, resolveFilters, toCsv } = await import("@/lib/reports/engine");
type ReportTable = import("@/lib/reports/engine").ReportTable;
type SchoolRole = import("@/lib/permissions").SchoolRole;

let S: Record<string, number>;
let U: Record<string, number>;
let owner: Client;
const ALL = new Set(["academics", "attendance", "results", "parent_portal", "finance", "expenses", "reports", "messaging", "hr_payroll"]);

beforeAll(async () => {
  const l = await lookup();
  S = l.schools;
  U = l.users;
  owner = new Client({ connectionString: TEST_OWNER_URL });
  await owner.connect();
});
afterAll(async () => {
  await owner.end();
  await pool.end();
});

const q1 = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await owner.query(sql, p)).rows[0] as T;

/** Runs a report as a person, with URL-style filters, the way the page does. */
async function run(email: string, school: string, role: SchoolRole, slug: string, sp: Record<string, string> = {}): Promise<ReportTable> {
  const def = reportBySlug(slug)!;
  return withContext({ userId: U[email], schoolId: S[school] }, async (tx) => {
    const { filters } = await resolveFilters(tx, def, sp);
    return def.run(tx, filters, { role, features: ALL });
  });
}

const ADMIN = "principal@greenfield.example";
const BURSAR = "bursar@greenfield.example";
const NGOZI = "ngozi.okafor@greenfield.example";
const PARENT = "eze.family@example.com";
const CREST = "head@crestview.example";

describe("reports", () => {
  it("every report runs for the principal and returns rows the same width as its columns", async () => {
    const chidera = (await q1<{ id: number }>("select id from students where school_id = 1 and first_name = 'Chidera'")).id;
    const p4a = (await q1<{ id: number }>("select a.id from class_arms a join classes c on c.id = a.class_id where c.school_id = 1 and c.name = 'Primary 4' and a.name = 'A'")).id;
    for (const def of REPORTS) {
      const sp: Record<string, string> = { student: String(chidera), arm: String(p4a), status: def.statuses?.at(-1)?.value ?? "" };
      const t = await run(ADMIN, "GMS", "school_admin", def.slug, sp);
      expect(t.subtitle, def.slug).toBeTruthy();
      for (const r of t.rows) expect(r.length, def.slug).toBe(t.columns.length);
      if (t.totals) expect(t.totals.length, def.slug).toBe(t.columns.length);
    }
    expect(REPORTS.length).toBe(19);
  });

  it("only the right roles may run each group of reports", () => {
    const groups = (role: SchoolRole) => [...new Set(REPORTS.filter((r) => canRun(r, role)).map((r) => r.group))].sort();
    expect(groups("school_admin")).toEqual(["academic", "administrative", "financial"]);
    expect(groups("bursar")).toEqual(["financial"]);
    expect(groups("teacher")).toEqual(["academic"]);
    expect(groups("parent")).toEqual([]);
  });

  it("fee totals agree with the bills in the database", async () => {
    const term = await q1<{ id: number }>("select id from terms where school_id = 1 and status = 'active'");
    const db = await q1<{ billed: number; paid: number }>(
      "select sum(total_kobo)::bigint as billed, sum(paid_kobo)::bigint as paid from invoices where term_id = $1 and status = 'issued'", [term.id]);
    const billed = await run(BURSAR, "GMS", "bursar", "fees-billed", { term: String(term.id) });
    const collected = await run(BURSAR, "GMS", "bursar", "fees-collected", { term: String(term.id) });
    const owing = await run(BURSAR, "GMS", "bursar", "outstanding", { term: String(term.id) });
    expect(billed.totals![6]).toBe(Number(db.billed));
    // Fees + discounts + other charges = total billed.
    expect(Number(billed.totals![3]) + Number(billed.totals![4]) + Number(billed.totals![5])).toBe(Number(db.billed));
    expect(collected.totals![2]).toBe(Number(db.billed));
    expect(collected.totals![3]).toBe(Number(db.paid));
    expect(owing.totals![8]).toBe(Number(db.billed) - Number(db.paid));
    // Each debtor row names a parent to call.
    expect(owing.rows.every((r) => String(r[3]).length > 0)).toBe(true);
  });

  it("a teacher's reports hold only the teacher's own students", async () => {
    const session = await q1<{ id: number }>("select id from academic_sessions where school_id = 1 and status = 'active'");
    const mine = await q1<{ n: number }>(`
      select count(distinct e.student_id)::int as n from enrollments e
      where e.session_id = $1 and e.status = 'active' and e.class_arm_id in (
        select class_arm_id from class_teacher_assignments where staff_id = (select id from staff where user_id = $2) and session_id = $1
        union select class_arm_id from subject_teacher_assignments where staff_id = (select id from staff where user_id = $2) and session_id = $1)`,
      [session.id, U[NGOZI]]);
    const all = await run(ADMIN, "GMS", "school_admin", "class-list", { session: String(session.id) });
    const t = await run(NGOZI, "GMS", "teacher", "class-list", { session: String(session.id) });
    expect(new Set(t.rows.map((r) => r[1])).size).toBe(mine.n);
    expect(t.rows.length).toBeLessThan(all.rows.length);
    // Even if a teacher reached a financial query, Row-Level Security returns nothing.
    expect((await run(NGOZI, "GMS", "teacher", "fees-billed")).rows).toEqual([]);
    expect((await run(NGOZI, "GMS", "teacher", "payment-history", { term: "all" })).rows).toEqual([]);
  });

  it("the bursar can never read results, and a parent sees only their own children", async () => {
    const term = await q1<{ id: number }>("select t.id from terms t join academic_sessions s on s.id = t.session_id where t.school_id = 1 and s.name = '2025/2026' and t.ordinal = 3");
    expect((await run(ADMIN, "GMS", "school_admin", "class-performance", { term: String(term.id) })).rows.length).toBeGreaterThan(0);
    expect((await run(BURSAR, "GMS", "bursar", "class-performance", { term: String(term.id) })).rows).toEqual([]);
    expect((await run(BURSAR, "GMS", "bursar", "subject-performance", { term: String(term.id) })).rows).toEqual([]);
    const kids = await run(PARENT, "GMS", "parent", "class-list");
    expect(kids.rows.length).toBe(2);
    for (const r of kids.rows) expect(String(r[2])).toMatch(/^Eze /);
    expect((await run(PARENT, "GMS", "parent", "staff", { status: "all" })).rows).toEqual([]);
    expect((await run(PARENT, "GMS", "parent", "fees-collected")).rows.every((r) => Number(r[1]) <= 2)).toBe(true);
  });

  it("one school's reports never include another school's records", async () => {
    const gms = await owner.query("select admission_no from students where school_id = 1");
    const ours = new Set(gms.rows.map((r) => r.admission_no as string));
    for (const slug of ["class-list", "admissions", "outstanding", "payment-history", "guardians", "staff", "enrolment"]) {
      const t = await run(CREST, "CVA", "school_admin", slug, { term: "all", status: "all" });
      for (const r of t.rows) for (const v of r) expect(ours.has(String(v)), `${slug} leaked ${v}`).toBe(false);
    }
    // A Crestview session id asked for from Greenfield is simply not offered.
    const cvSession = await q1<{ id: number }>("select id from academic_sessions where school_id = 2 limit 1");
    const t = await run(ADMIN, "GMS", "school_admin", "class-list", { session: String(cvSession.id) });
    expect(t.subtitle).not.toContain("Crestview");
    for (const r of t.rows) expect(String(r[1])).toMatch(/^GMS\//);
  });

  it("administrative reports find leavers and guardians' portal access", async () => {
    const leavers = await run(ADMIN, "GMS", "school_admin", "leavers", { from: "2020-01-01", to: "2030-12-31", status: "all" });
    expect(leavers.rows.map((r) => r[4])).toEqual(expect.arrayContaining(["Withdrawn", "Graduated"]));
    const withdrawn = await run(ADMIN, "GMS", "school_admin", "leavers", { from: "2020-01-01", to: "2030-12-31" });
    expect(withdrawn.rows.every((r) => r[4] !== "Graduated")).toBe(true);
    const g = await run(ADMIN, "GMS", "school_admin", "guardians");
    expect(g.rows.find((r) => String(r[1]).includes("Eze"))?.[7]).toBe("Yes");
  });

  it("CSV exports escape spreadsheet formulas and keep amounts as plain numbers", () => {
    const csv = toCsv("Test", "School", {
      subtitle: "x", columns: [{ label: "Name" }, { label: "Amount", kind: "money" }],
      rows: [["=HYPERLINK(\"http://evil\")", 1234567], ["+1", -500], ["Okafor, Ngozi", 0]],
    });
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")",12345.67`);
    expect(csv).toContain(`"'+1",-5.00`);
    expect(csv).toContain(`"Okafor, Ngozi",0.00`);
    expect(csv).toContain("Amount (NGN)");
  });
});
