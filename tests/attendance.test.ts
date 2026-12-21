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
  const arm = (label: string) => q(label, `select a.id from class_arms a join classes c on c.id = a.class_id
    where a.school_id = 1 and c.name || ' ' || a.name = $1`, [label]);
  for (const a of ["JSS 1 A", "JSS 1 B", "SS 2 A", "Primary 4 A", "Primary 5 A"]) await arm(a);
  await q("term1", "select id from terms where school_id = 1 and status = 'active'");
  await q("term2", "select t2.id from terms t1 join terms t2 on t2.session_id = t1.session_id and t2.ordinal = 2 where t1.id = $1", [ids.term1]);
  await q("oldTerm", "select t.id from terms t join academic_sessions s on s.id = t.session_id where t.school_id = 1 and s.name = '2025/2026' and t.ordinal = 3");
  await q("jss1aReg", "select id from attendance_registers where class_arm_id = $1 and taken_on = '2026-12-18'", [ids["JSS 1 A"]]);
  await q("obinna", "select id from students where first_name = 'Obinna'");
  await q("chidera", "select id from students where first_name = 'Chidera'");
  await q("samuel", "select id from students where first_name = 'Samuel' and last_name = 'Lawal'");
  await q("ngoziStaff", "select id from staff where first_name = 'Ngozi'");
  await c.end();
});

const gmsAdmin = () => U["principal@greenfield.example"];
const cvaAdmin = () => U["head@crestview.example"];
const ngozi = () => U["ngozi.okafor@greenfield.example"];    // class teacher of JSS 1 A
const tunde = () => U["tunde.bakare@greenfield.example"];    // class teacher of Primary 4 A; maths in JSS 1 A
const bursar = () => U["bursar@greenfield.example"];
const eze = () => U["eze.family@example.com"];               // Chidera (Primary 4 A) and Obinna (JSS 1 A)

const newRegister = "insert into attendance_registers(school_id, term_id, class_arm_id, taken_on, taken_by_name) values ($1,$2,$3,$4,'Test') returning id";

describe("phase 2: attendance is private to each school", () => {
  it("another school sees none of Greenfield's registers, marks, holidays or staff attendance", async () => {
    await asApp(cvaAdmin(), S.CVA, async (c) => {
      for (const t of ["attendance_registers", "attendance_records", "school_holidays", "staff_attendance"]) {
        expect((await c.query(`select count(*)::int n from ${t}`)).rows[0].n, t).toBe(0);
      }
      const err = await attempt(c, newRegister, [S.GMS, ids.term1, ids["SS 2 A"], "2026-12-18"]);
      expect(err?.code).toBe("42501");
    });
  });

  it("Greenfield has a full term of registers", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const r = await c.query("select count(distinct taken_on)::int days, count(*)::int n from attendance_registers");
      expect(r.rows[0].days).toBe(64);
      expect((await c.query("select count(*)::int n from attendance_records")).rows[0].n).toBeGreaterThan(2000);
    });
  });
});

describe("who can take and see registers", () => {
  it("the class teacher can take their own class's register", async () => {
    await asApp(tunde(), S.GMS, async (c) => {
      const r = await c.query(newRegister, [S.GMS, ids.term1, ids["Primary 4 A"], "2026-12-18"]);
      const err = await attempt(c, "insert into attendance_records(school_id, register_id, student_id, status) values ($1,$2,$3,'present')",
        [S.GMS, r.rows[0].id, ids.chidera]);
      expect(err).toBeNull();
    });
  });

  it("a subject teacher can view the register but cannot take or correct it", async () => {
    await asApp(tunde(), S.GMS, async (c) => {
      expect((await c.query("select id from attendance_registers where id = $1", [ids.jss1aReg])).rowCount).toBe(1);
      const upd = await c.query("update attendance_records set status = 'absent' where register_id = $1", [ids.jss1aReg]);
      expect(upd.rowCount).toBe(0);
      const err = await attempt(c, newRegister, [S.GMS, ids.term1, ids["SS 2 A"], "2026-12-18"]);
      expect(err?.code).toBe("42501");
    });
  });

  it("a teacher cannot see registers of classes they do not teach", async () => {
    await asApp(ngozi(), S.GMS, async (c) => {
      const r = await c.query("select count(*)::int n from attendance_registers where class_arm_id = $1", [ids["Primary 4 A"]]);
      expect(r.rows[0].n).toBe(0);
    });
  });

  it("the class teacher can correct a mark; the change is kept with who made it", async () => {
    await asApp(ngozi(), S.GMS, async (c) => {
      const r = await c.query("update attendance_records set status = 'late', updated_by = $3 where register_id = $1 and student_id = $2 returning status",
        [ids.jss1aReg, ids.obinna, ngozi()]);
      expect(r.rows[0].status).toBe("late");
    });
  });

  it("parents see only their own children's marks, and cannot record attendance", async () => {
    await asApp(eze(), S.GMS, async (c) => {
      const kids = await c.query("select distinct student_id from attendance_records order by 1");
      expect(kids.rows.map((r) => r.student_id).sort()).toEqual([ids.chidera, ids.obinna].sort());
      const arms = await c.query("select distinct class_arm_id from attendance_registers");
      expect(arms.rows.map((r) => r.class_arm_id).sort()).toEqual([ids["Primary 4 A"], ids["JSS 1 A"]].sort());
      // The statement runs but matches no row the parent may change.
      expect((await c.query("update attendance_records set status = 'present' where student_id = $1", [ids.obinna])).rowCount).toBe(0);
      const err = await attempt(c, newRegister, [S.GMS, ids.term1, ids["SS 2 A"], "2026-12-18"]);
      expect(err?.code).toBe("42501");
    });
  });

  it("bursars do not see attendance", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      expect((await c.query("select count(*)::int n from attendance_records")).rows[0].n).toBe(0);
      expect((await c.query("select count(*)::int n from attendance_registers")).rows[0].n).toBe(0);
    });
  });
});

describe("the database checks the day and the student", () => {
  const tryDay = (day: string, term = () => ids.term1) =>
    asApp(gmsAdmin(), S.GMS, (c) => attempt(c, newRegister, [S.GMS, term(), ids["SS 2 A"], day]));

  it("refuses weekends, holidays and days outside the term", async () => {
    expect((await tryDay("2026-12-12"))?.message).toMatch(/Saturdays and Sundays/);
    expect((await tryDay("2026-10-01"))?.message).toMatch(/holiday \(Independence Day\)/);
    expect((await tryDay("2026-12-21"))?.message).toMatch(/outside the first term/);
    expect(await tryDay("2026-12-18")).toBeNull();
  });

  it("refuses a term that is not current, and locks a closed term", async () => {
    expect((await tryDay("2027-01-12", () => ids.term2))?.message).toMatch(/only be recorded in the current term/);
    expect((await tryDay("2026-05-04", () => ids.oldTerm))?.message).toMatch(/closed/);
  });

  it("refuses a student who was not in that class on that day", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const err = await attempt(c, "insert into attendance_records(school_id, register_id, student_id, status) values ($1,$2,$3,'present')",
        [S.GMS, ids.jss1aReg, ids.chidera]);
      expect(err?.message).toMatch(/was not in that class/);
      // Samuel was withdrawn on 6 Nov 2026, so he cannot be marked after it.
      const reg = (await c.query("select id from attendance_registers where class_arm_id = $1 and taken_on = '2026-12-17'", [ids["Primary 5 A"]])).rows[0].id;
      const err2 = await attempt(c, "insert into attendance_records(school_id, register_id, student_id, status) values ($1,$2,$3,'present')",
        [S.GMS, reg, ids.samuel]);
      expect(err2?.message).toMatch(/was not in that class/);
    });
  });

  it("a register's date or class cannot be changed, and nothing can be deleted", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      expect((await attempt(c, "update attendance_registers set taken_on = '2026-12-17' where id = $1", [ids.jss1aReg]))?.code).toBe("23514");
      expect((await attempt(c, "delete from attendance_records where register_id = $1", [ids.jss1aReg]))?.code).toBe("42501");
      expect((await attempt(c, "delete from attendance_registers where id = $1", [ids.jss1aReg]))?.code).toBe("42501");
      expect((await attempt(c, "delete from staff_attendance"))?.code).toBe("42501");
    });
  });

  it("a holiday cannot be declared over days that already have registers", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const err = await attempt(c, "insert into school_holidays(school_id, name, starts_on, ends_on) values ($1,'Surprise','2026-12-14','2026-12-15')", [S.GMS]);
      expect(err?.message).toMatch(/Registers were already taken/);
    });
  });
});

describe("staff attendance and settings", () => {
  it("staff see only their own attendance; only administrators record it", async () => {
    await asApp(ngozi(), S.GMS, async (c) => {
      const r = await c.query("select distinct staff_id from staff_attendance");
      expect(r.rows.map((x) => x.staff_id)).toEqual([ids.ngoziStaff]);
      const err = await attempt(c, "insert into staff_attendance(school_id, term_id, staff_id, taken_on, status) values ($1,$2,$3,'2026-12-18','present')",
        [S.GMS, ids.term1, ids.ngoziStaff]);
      expect(err?.code).toBe("42501");
    });
  });

  it("only administrators change the attendance flag, within 1 to 100", async () => {
    await asApp(ngozi(), S.GMS, async (c) => {
      expect((await c.query("update schools set attendance_flag_percent = 50 where id = $1", [S.GMS])).rowCount).toBe(0);
    });
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      expect((await c.query("update schools set attendance_flag_percent = 80 where id = $1", [S.GMS])).rowCount).toBe(1);
      expect((await attempt(c, "update schools set attendance_flag_percent = 0 where id = $1", [S.GMS]))?.code).toBe("23514");
    });
  });

  it("new attendance is refused when the plan lacks attendance", async () => {
    const owner = new Client({ connectionString: TEST_OWNER_URL });
    await owner.connect();
    await owner.query("insert into school_feature_overrides(school_id, feature_id, enabled, reason) select $1, id, false, 'test' from features where key = 'attendance'", [S.CVA]);
    try {
      await asApp(cvaAdmin(), S.CVA, async (c) => {
        const err = await attempt(c, "insert into school_holidays(school_id, name, starts_on, ends_on) values ($1,'Test','2027-02-01','2027-02-01')", [S.CVA]);
        expect(err?.code).toBe("P0403");
      });
    } finally {
      await owner.query("delete from school_feature_overrides where school_id = $1 and feature_id = (select id from features where key = 'attendance')", [S.CVA]);
      await owner.end();
    }
  });
});
