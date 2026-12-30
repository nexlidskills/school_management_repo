import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { asApp, attempt, lookup } from "./helpers";
import { TEST_OWNER_URL, TEST_URL } from "./env";

// The reminder's "who owes" list runs through the app's own code as the
// sms_app role, so Row-Level Security applies as on the website.
process.env.DATABASE_URL = TEST_URL;
const { withContext, pool } = await import("@/lib/db");
const { owingStudents, reachableParents, reminderText } = await import("@/lib/fee-reminders");

let S: Record<string, number>;
let U: Record<string, number>;
let owner: Client;
beforeAll(async () => {
  const l = await lookup();
  S = l.schools; U = l.users;
  owner = new Client({ connectionString: TEST_OWNER_URL });
  await owner.connect();
});
afterAll(async () => { await owner.end(); await pool.end(); });

const admin = () => U["principal@greenfield.example"];
const as = <T>(user: number, school: number, fn: Parameters<typeof withContext<T>>[1]) => withContext({ userId: user, schoolId: school }, fn);

describe("fee reminders reach only the parents of pupils who owe", () => {
  it("finds the same pupils as the books: current pupils with an unpaid balance", async () => {
    const expected = (await owner.query(`
      select distinct i.student_id as id from invoices i join students s on s.id = i.student_id
      where i.school_id = 1 and i.status = 'issued' and i.paid_kobo < i.total_kobo and s.status = 'active' order by 1`)).rows.map((r) => Number(r.id));
    const got = await as(admin(), S.GMS, (tx) => owingStudents(tx, null, null));
    expect(got.map((r) => Number(r.id)).sort((a, b) => a - b)).toEqual(expected);
    expect(got.every((r) => Number(r.owing) > 0)).toBe(true);
    // The fully-paid Eze children are not on it.
    const eze = (await owner.query("select id from students where school_id = 1 and last_name = 'Eze'")).rows.map((r) => Number(r.id));
    expect(got.some((r) => eze.includes(Number(r.id)))).toBe(false);
  });

  it("another school's list holds none of Greenfield's pupils, and a teacher sees no one", async () => {
    const gms = new Set((await owner.query("select id from students where school_id = 1")).rows.map((r) => Number(r.id)));
    const cva = await as(U["head@crestview.example"], S.CVA, (tx) => owingStudents(tx, null, null));
    expect(cva.some((r) => gms.has(Number(r.id)))).toBe(false);
    expect(await as(U["ngozi.okafor@greenfield.example"], S.GMS, (tx) => owingStudents(tx, null, null))).toEqual([]);
  });

  it("families who owe but cannot sign in are counted as not reachable", async () => {
    const owing = await as(admin(), S.GMS, (tx) => owingStudents(tx, null, null));
    const signedIn = (await owner.query(`select count(distinct g.user_id)::int n from student_guardians sg join guardians g on g.id = sg.guardian_id
      where sg.student_id = any ($1::bigint[]) and g.user_id is not null`, [owing.map((r) => Number(r.id))])).rows[0].n;
    const reach = await as(admin(), S.GMS, (tx) => reachableParents(tx, owing.map((r) => Number(r.id))));
    expect(reach.parents).toBe(signedIn);
  });

  it("publishing to those pupils reaches their parents and nobody else", async () => {
    const owing = await as(admin(), S.GMS, (tx) => owingStudents(tx, null, null));
    const ids = owing.map((r) => Number(r.id));
    const text = reminderText("Greenfield Model Schools", "First term, 2026/2027", "Mrs. Folake Adebayo");
    expect(text.body).not.toMatch(/₦|\d{3},\d{3}/);   // no amounts: each parent sees their own balance
    // Give one owing family a parent sign-in for this test only (rolled back).
    await owner.query("begin");
    try {
      const u = (await owner.query(`insert into users(full_name, email, password_hash) values ('Hauwa Musa', 'hauwa.musa@test.example', 'x') returning id`)).rows[0].id;
      await owner.query("insert into memberships(school_id, user_id, role) values (1, $1, 'parent')", [u]);
      await owner.query("update guardians set user_id = $1 where school_id = 1 and full_name = 'Mrs. Hauwa Musa'", [u]);
      await owner.query("select set_config('app.user_id', $1, true), set_config('app.school_id', '1', true)", [String(admin())]);
      const id = (await owner.query(`insert into announcements(school_id, title, body, audience, channels, created_by, created_by_name)
        values (app.current_school_id(), $1, $2, 'students', array['in_app'], $3, 'Principal') returning id`, [text.title, text.body, admin()])).rows[0].id;
      for (const s of ids) await owner.query("insert into announcement_targets(school_id, announcement_id, student_id) values (app.current_school_id(), $1, $2)", [id, s]);
      const r = (await owner.query("select * from app.publish_announcement($1)", [id])).rows[0];
      expect(r.recipients).toBe(1);
      const who = (await owner.query("select user_id, role, reason from announcement_recipients where announcement_id = $1", [id])).rows;
      expect(who).toHaveLength(1);
      expect(Number(who[0].user_id)).toBe(Number(u));
      expect(who[0].role).toBe("parent");
      expect(who[0].reason).toContain("Musa");
    } finally {
      await owner.query("rollback");
    }
  });

  it("with no reachable parent, publishing is refused rather than pretending", async () => {
    const ids = (await as(admin(), S.GMS, (tx) => owingStudents(tx, null, null))).map((r) => Number(r.id));
    await asApp(admin(), S.GMS, async (c) => {
      const id = (await c.query(`insert into announcements(school_id, title, body, audience, channels, created_by, created_by_name)
        values (app.current_school_id(), 'School fees reminder', 'Please pay', 'students', array['in_app'], $1, 'Principal') returning id`, [admin()])).rows[0].id;
      for (const s of ids) await c.query("insert into announcement_targets(school_id, announcement_id, student_id) values (app.current_school_id(), $1, $2)", [id, s]);
      const e = await attempt(c, "select * from app.publish_announcement($1)", [id]);
      expect(e?.message).toMatch(/Nobody with a sign-in/);
    });
  });

  it("a teacher cannot send a reminder to chosen pupils", async () => {
    await asApp(U["ngozi.okafor@greenfield.example"], S.GMS, async (c) => {
      const e = await attempt(c, `insert into announcements(school_id, title, body, audience, channels, created_by, created_by_name)
        values (app.current_school_id(), 'School fees reminder', 'Please pay', 'students', array['in_app'], $1, 'Teacher')`, [U["ngozi.okafor@greenfield.example"]]);
      expect(e?.code).toBe("42501");
    });
  });
});

describe("the bursar can send fee reminders, and nothing else", () => {
  const bursar = () => U["bursar@greenfield.example"];
  const insert = (kind: string, audience = "students") =>
    `insert into announcements(school_id, title, body, audience, kind, channels, created_by, created_by_name)
     values (app.current_school_id(), 'School fees reminder', 'Please pay', '${audience}', '${kind}', array['in_app'], $1, 'Bursar') returning id`;
  const target = "insert into announcement_targets(school_id, announcement_id, student_id) values (app.current_school_id(), $1, $2)";

  it("a bursar cannot write an ordinary announcement", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      expect((await attempt(c, insert("general", "all_parents"), [bursar()]))?.code).toBe("42501");
      expect((await attempt(c, insert("general"), [bursar()]))?.code).toBe("42501");
      // A "fee reminder" to everyone is not allowed either.
      expect((await attempt(c, insert("fee_reminder", "all_parents"), [bursar()]))?.code).toMatch(/42501|23514/);
    });
  });

  it("a bursar's reminder that includes a pupil who has paid is refused", async () => {
    const paid = (await owner.query("select id from students where school_id = 1 and last_name = 'Eze' limit 1")).rows[0].id;
    await asApp(bursar(), S.GMS, async (c) => {
      const id = (await c.query(insert("fee_reminder"), [bursar()])).rows[0].id;
      await c.query(target, [id, paid]);
      const e = await attempt(c, "select * from app.publish_announcement($1)", [id]);
      expect(e?.message).toMatch(/only go to the parents of current pupils who owe/);
    });
  });

  it("a bursar's reminder to pupils who owe reaches their parents, and the bursar sees who got it", async () => {
    const ids = (await as(admin(), S.GMS, (tx) => owingStudents(tx, null, null))).map((r) => Number(r.id));
    await owner.query("begin");
    try {
      const u = (await owner.query(`insert into users(full_name, email, password_hash) values ('Hauwa Musa', 'hauwa.musa2@test.example', 'x') returning id`)).rows[0].id;
      await owner.query("insert into memberships(school_id, user_id, role) values (1, $1, 'parent')", [u]);
      await owner.query("update guardians set user_id = $1 where school_id = 1 and full_name = 'Mrs. Hauwa Musa'", [u]);
      await owner.query("select set_config('app.user_id', $1, true), set_config('app.school_id', '1', true)", [String(bursar())]);
      const id = (await owner.query(insert("fee_reminder"), [bursar()])).rows[0].id;
      for (const s of ids) await owner.query(target, [id, s]);
      const r = (await owner.query("select * from app.publish_announcement($1)", [id])).rows[0];
      expect(r.recipients).toBe(1);
      // The bursar can withdraw their own reminder.
      await owner.query("select app.withdraw_announcement($1, 'Sent by mistake')", [id]);
      expect((await owner.query("select status from announcements where id = $1", [id])).rows[0].status).toBe("withdrawn");
    } finally {
      await owner.query("rollback");
    }
  });

  it("a teacher cannot send a fee reminder", async () => {
    const t = U["ngozi.okafor@greenfield.example"];
    await asApp(t, S.GMS, async (c) => {
      expect((await attempt(c, insert("fee_reminder"), [t]))?.code).toBe("42501");
    });
  });
});
