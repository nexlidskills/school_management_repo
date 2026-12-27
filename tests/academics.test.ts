import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { asApp, attempt, lookup } from "./helpers";
import { TEST_OWNER_URL } from "./env";

let S: Record<string, number>;
let U: Record<string, number>;
const ids: Record<string, number> = {};

beforeAll(async () => {
  const l = await lookup();
  S = l.schools;
  U = l.users;
  const c = new Client({ connectionString: TEST_OWNER_URL });
  await c.connect();
  const q = async (k: string, sql: string, p: unknown[] = []) => { ids[k] = (await c.query(sql, p)).rows[0]?.id; };
  await q("cvaArm", "select a.id from class_arms a join schools s on s.id = a.school_id where s.short_code = 'CVA' limit 1");
  await q("gmsSession", "select x.id from academic_sessions x join schools s on s.id = x.school_id where s.short_code = 'GMS' and x.name = '2026/2027'");
  await q("gmsPrevSession", "select x.id from academic_sessions x join schools s on s.id = x.school_id where s.short_code = 'GMS' and x.name = '2025/2026'");
  await q("chidera", "select id from students where first_name = 'Chidera'");
  await q("obinna", "select id from students where first_name = 'Obinna'");
  await q("tolu", "select id from students where first_name = 'Tolu'");
  await q("samuel", "select id from students where first_name = 'Samuel' and last_name = 'Lawal'");
  await q("kemiCva", "select id from students where first_name = 'Kemi' and last_name = 'Adeyemi'");
  await q("jss1a", "select a.id from class_arms a join classes c on c.id = a.class_id join schools s on s.id = a.school_id where s.short_code = 'GMS' and c.name = 'JSS 1' and a.name = 'A'");
  await q("gmsEnglish", "select x.id from subjects x join schools s on s.id = x.school_id where s.short_code = 'GMS' and x.code = 'ENG'");
  await q("ngoziStaff", "select id from staff where first_name = 'Ngozi'");
  await q("term2", "select t.id from terms t where t.session_id = $1 and t.ordinal = 2", [ids.gmsSession]);
  await c.end();
});

const gmsAdmin = () => U["principal@greenfield.example"];
const cvaAdmin = () => U["head@crestview.example"];
const ngozi = () => U["ngozi.okafor@greenfield.example"];
const tunde = () => U["tunde.bakare@greenfield.example"];
const bursar = () => U["bursar@greenfield.example"];
const eze = () => U["eze.family@example.com"];
const adeyemi = () => U["adeyemi.family@example.com"];

describe("phase 1: school isolation of academic and student records", () => {
  it("each school sees only its own classes, students, staff and guardians", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      for (const t of ["academic_sessions", "terms", "classes", "class_arms", "subjects", "staff", "students", "guardians", "families", "enrollments"]) {
        const r = await c.query(`select distinct school_id from ${t}`);
        expect(r.rows.map((x) => x.school_id), t).toEqual([S.GMS]);
      }
    });
    await asApp(cvaAdmin(), S.CVA, async (c) => {
      const r = await c.query("select first_name from students order by first_name");
      expect(r.rows.map((x) => x.first_name)).toEqual(["Abubakar", "Edidiong", "Kemi"]);
    });
  });

  it("a school cannot create records for another school", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const err = await attempt(c, "insert into subjects(school_id, name, code) values ($1, 'Hacking', 'HCK')", [S.CVA]);
      expect(err?.code).toBe("42501");
    });
  });

  it("a record can never point at another school's row (composite foreign keys)", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      // Greenfield tries to enrol its own (currently unenrolled) student into a Crestview class arm.
      const err = await attempt(c,
        "insert into enrollments(school_id, student_id, session_id, class_arm_id, starts_on) values ($1,$2,$3,$4,'2026-09-14')",
        [S.GMS, ids.samuel, ids.gmsSession, ids.cvaArm]);
      expect(err?.code).toBe("23503");
    });
  });

  it("the shared parent sees only the child in the school they are signed in to", async () => {
    await asApp(adeyemi(), S.GMS, async (c) => {
      const r = await c.query("select id from students");
      expect(r.rows.map((x) => x.id)).toEqual([ids.tolu]);
    });
    await asApp(adeyemi(), S.CVA, async (c) => {
      const r = await c.query("select id from students");
      expect(r.rows.map((x) => x.id)).toEqual([ids.kemiCva]);
    });
  });
});

describe("phase 1: role scoping inside a school", () => {
  it("a parent sees only their own children, guardians and family", async () => {
    await asApp(eze(), S.GMS, async (c) => {
      const r = await c.query("select first_name from students order by first_name");
      expect(r.rows.map((x) => x.first_name)).toEqual(["Chidera", "Obinna"]);
      expect((await c.query("select * from guardians")).rowCount).toBe(1);
      expect((await c.query("select name from families")).rows.map((x) => x.name)).toEqual(["Eze family"]);
      expect((await c.query("select * from staff")).rowCount).toBe(0);
    });
  });

  it("a teacher sees only students in arms they teach", async () => {
    const seen = async (u: number) =>
      asApp(u, S.GMS, async (c) => (await c.query("select id from students")).rows.map((x) => x.id as number));
    const ng = await seen(ngozi());
    const tu = await seen(tunde());
    // Ngozi: JSS 1 A (class + English), JSS 1 B and SS 1 A (English). Tunde also has Primary 4 A.
    expect(ng).toContain(ids.obinna);
    expect(ng).toContain(ids.tolu);
    expect(ng).not.toContain(ids.chidera);
    expect(tu).toContain(ids.chidera);
    expect(tu).toContain(ids.obinna);
    expect(ng.length).toBeLessThan(34);
  });

  it("a teacher sees only their own staff record and cannot change students", async () => {
    await asApp(ngozi(), S.GMS, async (c) => {
      const r = await c.query("select first_name from staff");
      expect(r.rows.map((x) => x.first_name)).toEqual(["Ngozi"]);
      const u = await c.query("update students set first_name = 'X' where id = $1", [ids.obinna]);
      expect(u.rowCount).toBe(0);
      const err = await attempt(c,
        "insert into students(school_id, admission_no, first_name, last_name, gender, date_of_birth, admitted_on) values ($1,'X/1','A','B','male','2015-01-01','2026-09-14')",
        [S.GMS]);
      expect(err?.code).toBe("42501");
    });
  });

  it("the bursar sees and looks after every student, but cannot change staff records", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      expect((await c.query("select * from students")).rowCount).toBe(34);
      // Since the class-list approval change, bursars keep student records with the administrators.
      expect((await c.query("update students set middle_name = middle_name")).rowCount).toBe(34);
      // Greenfield has payroll, so the bursar reads staff records (Phase 6), but still cannot change them.
      expect((await c.query("select * from staff")).rowCount).toBe(8);
      expect((await c.query("update staff set last_name = 'X'")).rowCount).toBe(0);
    });
  });

  it("anyone in the school can see the names of assigned teachers through the directory", async () => {
    await asApp(eze(), S.GMS, async (c) => {
      expect((await c.query("select * from app.staff_directory()")).rowCount).toBe(0); // not for parents
    });
    await asApp(ngozi(), S.GMS, async (c) => {
      expect((await c.query("select * from app.staff_directory()")).rowCount).toBe(8);
    });
  });
});

describe("phase 1: business rules in the database", () => {
  it("a session must have exactly three terms", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      await c.query("savepoint s");
      const r = await c.query("insert into academic_sessions(school_id, name, starts_on, ends_on) values ($1,'2027/2028','2027-09-13','2028-07-21') returning id", [S.GMS]);
      await c.query("insert into terms(school_id, session_id, ordinal, starts_on, ends_on) values ($1,$2,1,'2027-09-13','2027-12-17')", [S.GMS, r.rows[0].id]);
      await c.query("insert into terms(school_id, session_id, ordinal, starts_on, ends_on) values ($1,$2,2,'2028-01-10','2028-04-07')", [S.GMS, r.rows[0].id]);
      const err = await c.query("set constraints all immediate").then(() => null, (e) => e);
      expect(err?.message).toMatch(/exactly three terms/);
      await c.query("rollback to savepoint s");
      const fourth = await attempt(c, "insert into terms(school_id, session_id, ordinal, starts_on, ends_on) values ($1,$2,4,'2027-01-01','2027-02-01')", [S.GMS, ids.gmsSession]);
      expect(fourth?.code).toBe("23514");
    });
  });

  it("term dates must be inside the session and in order", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const err = await attempt(c, "update terms set starts_on = '2026-12-01' where id = $1", [ids.term2]);
      expect(err?.message).toMatch(/after the previous term ends/);
    });
  });

  it("only one term is active, and activating a term closes the previous one", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      await c.query("select app.activate_term($1)", [ids.term2]);
      const r = await c.query("select ordinal, status from terms where session_id = $1 order by ordinal", [ids.gmsSession]);
      expect(r.rows.map((x) => x.status)).toEqual(["closed", "active", "planned"]);
      const err = await attempt(c, "update terms set status = 'active' where session_id = $1 and ordinal = 3", [ids.gmsSession]);
      expect(err?.code).toBe("23505");
    });
    await asApp(ngozi(), S.GMS, async (c) => {
      const err = await attempt(c, "select app.activate_term($1)", [ids.term2]);
      expect(err?.code).toBe("42501");
    });
  });

  it("admission numbers are issued in sequence per school and year", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const a = (await c.query("select app.next_number('admission', 2026) as n")).rows[0].n;
      const b = (await c.query("select app.next_number('admission', 2026) as n")).rows[0].n;
      expect(a).toBe("GMS/2026/0004"); // three students were admitted in 2026 in the demo data
      expect(b).toBe("GMS/2026/0005");
      const s = (await c.query("select app.next_number('staff', 0) as n")).rows[0].n;
      expect(s).toBe("GMS/STF/0009");
    });
    await asApp(bursar(), S.GMS, async (c) => {
      expect((await attempt(c, "select app.next_number('admission', 2026)"))).toBeNull();
      expect((await attempt(c, "select app.next_number('staff', 0)"))?.code).toBe("42501");
    });
  });

  it("students cannot be deleted, and status changes go through the audited function", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      expect((await attempt(c, "delete from students where id = $1", [ids.tolu]))?.code).toBe("42501");
      expect((await attempt(c, "update students set status = 'withdrawn' where id = $1", [ids.tolu]))?.code).toBe("42501");
      await c.query("select app.change_student_status($1, 'transferred', '2026-12-01', 'Moved to Abuja', 'Crestview Academy')", [ids.tolu]);
      const s = await c.query("select status from students where id = $1", [ids.tolu]);
      expect(s.rows[0].status).toBe("transferred");
      const e = await c.query("select status, ends_on from enrollments where student_id = $1 and session_id = $2", [ids.tolu, ids.gmsSession]);
      expect(e.rows[0].status).toBe("left");
      const h = await c.query("select from_status, to_status, destination_school, recorded_by from student_status_history where student_id = $1", [ids.tolu]);
      expect(h.rows[0]).toMatchObject({ from_status: "active", to_status: "transferred", destination_school: "Crestview Academy", recorded_by: gmsAdmin() });
      expect((await attempt(c, "update student_status_history set reason = 'x' where student_id = $1", [ids.tolu]))?.code).toBe("42501");
      expect((await attempt(c, "update enrollments set note = 'x' where student_id = $1 and status = 'left'", [ids.tolu]))?.code).toBe("42501");
    });
  });

  it("a student has at most one active enrolment", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const err = await attempt(c,
        "insert into enrollments(school_id, student_id, session_id, class_arm_id, starts_on) values ($1,$2,$3,$4,'2026-10-01')",
        [S.GMS, ids.obinna, ids.gmsSession, ids.jss1a]);
      expect(err?.code).toBe("23505");
    });
  });

  it("a subject teacher can only be assigned a subject the class offers", async () => {
    const owner = new Client({ connectionString: TEST_OWNER_URL });
    await owner.connect();
    const nursery = (await owner.query("select a.id from class_arms a join classes c on c.id = a.class_id where c.name = 'Nursery 1' and a.school_id = $1", [S.GMS])).rows[0].id;
    await owner.end();
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const err = await attempt(c,
        "insert into subject_teacher_assignments(school_id, session_id, class_arm_id, subject_id, staff_id) values ($1,$2,$3,$4,$5)",
        [S.GMS, ids.gmsSession, nursery, ids.gmsEnglish, ids.ngoziStaff]);
      expect(err?.message).toMatch(/does not offer that subject/);
    });
  });

  it("a guardian's login must be a parent of the same school", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const err = await attempt(c, "update guardians set user_id = $1 where full_name = 'Mr. Ifeanyi Okonkwo'", [ngozi()]);
      expect(err?.message).toMatch(/parent account of this school/);
    });
  });

  it("staff changes are recorded in employment history automatically", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      await c.query("update staff set status = 'exited', exited_on = '2026-12-01', exit_reason = 'Resigned' where first_name = 'Emeka'");
      const r = await c.query("select h.event, h.recorded_by from staff_employment_history h join staff s on s.id = h.staff_id where s.first_name = 'Emeka' order by h.id");
      expect(r.rows.map((x) => x.event)).toEqual(["hired", "exited"]);
      expect(r.rows[1].recorded_by).toBe(gmsAdmin());
    });
  });

  it("new academic records are refused when the plan lacks the academics feature", async () => {
    const owner = new Client({ connectionString: TEST_OWNER_URL });
    await owner.connect();
    await owner.query("insert into school_feature_overrides(school_id, feature_id, enabled, reason) select $1, id, false, 'test' from features where key = 'academics'", [S.CVA]);
    try {
      await asApp(cvaAdmin(), S.CVA, async (c) => {
        const err = await attempt(c, "insert into subjects(school_id, name, code) values ($1, 'French', 'FRE')", [S.CVA]);
        expect(err?.code).toBe("P0403");
      });
    } finally {
      await owner.query("delete from school_feature_overrides where school_id = $1 and feature_id = (select id from features where key = 'academics')", [S.CVA]);
      await owner.end();
    }
  });
});
