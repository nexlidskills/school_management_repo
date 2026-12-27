import { describe, expect, it } from "vitest";
import type { Client } from "pg";
import { asApp, attempt, lookup } from "./helpers";

const row = (arm: number, name = "Testpupil") => ({ key: "k1", surname: name, first_name: "Ada", middle_name: "", gender: "female", gender_guessed: false,
  date_of_birth: "", arm_id: arm, class_text: "", admission_no: "", parent_name: "", parent_phone: "", parent_email: "", notes: [] });

async function arms(c: Client) {
  const r = await c.query(`select a.id, c.name || ' ' || a.name as label from class_arms a join classes c on c.id = a.class_id`);
  return Object.fromEntries(r.rows.map((x) => [x.label, Number(x.id)])) as Record<string, number>;
}
const sessionId = async (c: Client) => Number((await c.query("select id from academic_sessions where status = 'active'")).rows[0].id);
const send = (arm: number, session: number, rows = [row(arm)]) => [
  "insert into class_list_submissions(school_id, session_id, class_arm_id, rows, student_count, submitted_by) values (1, $1, $2, $3::jsonb, $4, 1) returning id",
  [session, arm, JSON.stringify(rows), rows.length],
] as const;

describe("bursars look after student records", () => {
  it("a bursar can admit and edit students, and issue admission numbers, but not staff numbers", async () => {
    const { schools: S, users: U } = await lookup();
    await asApp(U["bursar@greenfield.example"], S.GMS, async (c) => {
      const n = (await c.query("select app.next_number('admission', 2026) as n")).rows[0].n;
      expect(n).toMatch(/^GMS\/2026\//);
      expect((await attempt(c, "select app.next_number('staff', 0)"))?.code).toBe("42501");
      expect(await attempt(c, `insert into students(school_id, admission_no, first_name, last_name, gender, admitted_on) values (1, $1, 'Test', 'Pupil', 'male', current_date)`, [n])).toBeNull();
      expect((await c.query("update students set middle_name = 'Bursar' where admission_no = $1", [n])).rowCount).toBe(1);
      expect(await attempt(c, "select app.change_student_status((select id from students where admission_no = $1), 'withdrawn', current_date, 'Moved away', '')", [n])).toBeNull();
    });
    // A teacher still cannot.
    await asApp(U["ngozi.okafor@greenfield.example"], S.GMS, async (c) => {
      expect((await attempt(c, "select app.next_number('admission', 2026)"))?.code).toBe("42501");
      expect((await attempt(c, `insert into students(school_id, admission_no, first_name, last_name, gender, admitted_on) values (1, 'X/1', 'T', 'P', 'male', current_date)`))?.code).toBe("42501");
    });
  });
});

describe("class lists sent for approval", () => {
  it("a class teacher sends a list for their own class only, every row in that class", async () => {
    const { schools: S, users: U } = await lookup();
    await asApp(U["ngozi.okafor@greenfield.example"], S.GMS, async (c) => {
      const A = await arms(c); const s = await sessionId(c);
      const [q, p] = send(A["JSS 1 A"], s);
      const r = await c.query(q, [...p]);
      const id = r.rows[0].id;
      const saved = (await c.query("select submitted_by, submitted_by_name, status from class_list_submissions where id = $1", [id])).rows[0];
      expect(saved.submitted_by).toBe(U["ngozi.okafor@greenfield.example"]); // recorded by the database, not the app
      expect(saved.status).toBe("pending");
      // Another class: refused.
      const [q2, p2] = send(A["Primary 4 A"], s);
      expect((await attempt(c, q2, [...p2]))?.code).toBe("42501");
      // A row in another class inside the list: refused.
      const [q3, p3] = send(A["JSS 1 A"], s, [row(A["Primary 4 A"])]);
      expect((await attempt(c, q3, [...p3]))?.code).toBe("23514");
      // The teacher cannot approve it.
      expect((await attempt(c, "update class_list_submissions set status = 'approved' where id = $1", [id]))?.code).toBe("42501");
      // But can correct it, then withdraw it.
      expect(await attempt(c, "update class_list_submissions set rows = $2::jsonb where id = $1", [id, JSON.stringify([row(A["JSS 1 A"], "Corrected")])])).toBeNull();
      expect(await attempt(c, "update class_list_submissions set status = 'withdrawn' where id = $1", [id])).toBeNull();
      expect((await c.query("update class_list_submissions set status = 'pending' where id = $1", [id])).rowCount).toBe(0);
      expect((await attempt(c, "delete from class_list_submissions where id = $1", [id]))?.code).toBe("42501");
    });
  });

  it("an administrator or bursar approves; a decided list never changes; other teachers and schools cannot see it", async () => {
    const { schools: S, users: U } = await lookup();
    const { Client } = await import("pg");
    const { TEST_OWNER_URL } = await import("./env");
    let id = 0;
    await asApp(U["ngozi.okafor@greenfield.example"], S.GMS, async (c) => {
      const A = await arms(c); const s = await sessionId(c);
      const [q, p] = send(A["JSS 1 A"], s);
      id = (await c.query(q, [...p])).rows[0].id;
      await c.query("commit");
    });
    try {
      await asApp(U["tunde.bakare@greenfield.example"], S.GMS, async (c) => {
        expect((await c.query("select count(*)::int n from class_list_submissions where id = $1", [id])).rows[0].n).toBe(0);
        expect((await c.query("update class_list_submissions set status = 'approved' where id = $1", [id])).rowCount).toBe(0);
      });
      await asApp(U["head@crestview.example"], S.CVA, async (c) => {
        expect((await c.query("select count(*)::int n from class_list_submissions")).rows[0].n).toBe(0);
      });
      await asApp(U["bursar@greenfield.example"], S.GMS, async (c) => {
        expect(await attempt(c, "update class_list_submissions set status = 'approved' where id = $1", [id])).toBeNull();
        const r = (await c.query("select reviewed_by_name, reviewed_at from class_list_submissions where id = $1", [id])).rows[0];
        expect(r.reviewed_by_name).toBe("Mr. Ibrahim Musa");
        expect(r.reviewed_at).not.toBeNull();
        // Once approved it cannot change again.
        expect((await c.query("update class_list_submissions set note = 'x' where id = $1", [id])).rowCount).toBe(0);
      });
    } finally {
      const o = new Client({ connectionString: TEST_OWNER_URL });
      await o.connect();
      await o.query("alter table class_list_submissions disable trigger class_list_no_delete");
      await o.query("delete from class_list_submissions where id = $1", [id]);
      await o.query("alter table class_list_submissions enable trigger class_list_no_delete");
      await o.end();
    }
  });
});
