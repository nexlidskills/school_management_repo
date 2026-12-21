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
  await q("past", "select id from academic_sessions where school_id = 1 and name = '2025/2026'");
  await q("now", "select id from academic_sessions where school_id = 1 and name = '2026/2027'");
  await q("t3", "select id from terms where session_id = $1 and ordinal = 3", [ids.now]);
  await q("jss1a", "select a.id from class_arms a join classes c on c.id = a.class_id where c.school_id = 1 and c.name = 'JSS 1' and a.name = 'A'");
  await q("jss1b", "select a.id from class_arms a join classes c on c.id = a.class_id where c.school_id = 1 and c.name = 'JSS 1' and a.name = 'B'");
  await q("jss2a", "select a.id from class_arms a join classes c on c.id = a.class_id where c.school_id = 1 and c.name = 'JSS 2' and a.name = 'A'");
  await q("ss1a", "select a.id from class_arms a join classes c on c.id = a.class_id where c.school_id = 1 and c.name = 'SS 1' and a.name = 'A'");
  await q("ebuka", "select id from students where school_id = 1 and first_name = 'Ebuka' and last_name = 'Okoro'");
  await q("tunde", "select id from students where school_id = 1 and first_name = 'Tunde' and last_name = 'Lawal'");
  await q("obinna", "select id from students where school_id = 1 and first_name = 'Obinna' and last_name = 'Eze'");
  await q("chinedu", "select id from students where school_id = 1 and first_name = 'Chinedu'");
  await q("chidera", "select id from students where school_id = 1 and first_name = 'Chidera'");
  await q("pastDecision", "select id from promotion_decisions where session_id = $1 limit 1", [ids.past]);
  await c.end();
});

const gmsAdmin = () => U["principal@greenfield.example"];
const cvaAdmin = () => U["head@crestview.example"];
const bursar = () => U["bursar@greenfield.example"];
const ngozi = () => U["ngozi.okafor@greenfield.example"];
const eze = () => U["eze.family@example.com"];

const TABLES = ["promotion_decisions", "session_rollovers"];
const count = async (c: Client, sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows[0].n as number;

async function asOwner<T>(fn: (c: Client) => Promise<T>) {
  const c = new Client({ connectionString: TEST_OWNER_URL });
  await c.connect();
  try {
    await c.query("begin");
    return await fn(c);
  } finally {
    await c.query("rollback").catch(() => {});
    await c.end();
  }
}

/** Makes the third term of 2026/2027 current and creates 2027/2028 with its three terms. */
async function endOfSession(c: Client) {
  await c.query("select app.activate_term($1)", [ids.t3]);
  const next = (await c.query(
    "insert into academic_sessions(school_id, name, starts_on, ends_on) values (1, '2027/2028', '2027-09-13', '2028-07-21') returning id")).rows[0].id;
  for (const [o, a, b] of [[1, "2027-09-13", "2027-12-17"], [2, "2028-01-08", "2028-04-07"], [3, "2028-04-23", "2028-07-21"]]) {
    await c.query("insert into terms(school_id, session_id, ordinal, starts_on, ends_on) values (1, $1, $2, $3, $4)", [next, o, a, b]);
  }
  return next as number;
}

const decision = (c: Client, student: number) =>
  c.query("select * from promotion_decisions where session_id = $1 and student_id = $2", [ids.now, student]).then((r) => r.rows[0]);

/** Decides every undecided student: suggestions first, then graduates from SS 3 and promotes the rest. */
async function decideAll(c: Client) {
  await c.query("select app.accept_promotion_suggestions($1)", [ids.now]);
  const open = (await c.query(
    `select d.id, c.is_terminal from promotion_decisions d join class_arms a on a.id = d.from_class_arm_id join classes c on c.id = a.class_id
     where d.session_id = $1 and d.decision is null`, [ids.now])).rows;
  for (const d of open) {
    await c.query("select app.decide_promotion($1, $2, null, 'Decided from the class teacher''s report')", [d.id, d.is_terminal ? "graduate" : "promote"]);
  }
}

describe("phase 7: promotion and moving to a new session", () => {
  it("the 2025/2026 record is kept: suggestions, decisions, the override note and the move", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const r = (await c.query("select * from session_rollovers")).rows;
      expect(r).toHaveLength(1);
      expect(r[0]).toMatchObject({ from_session_id: ids.past, to_session_id: ids.now, promoted: 29, repeated: 0, graduated: 1 });
      expect(await count(c, "select count(*)::int n from promotion_decisions where session_id = $1 and rollover_id is not null", [ids.past])).toBe(30);
      const ebuka = (await c.query("select * from promotion_decisions where session_id = $1 and student_id = $2", [ids.past, ids.ebuka])).rows[0];
      expect(ebuka).toMatchObject({ suggested: "repeat", decision: "promote", from_label: "Primary 4 A", to_label: "Primary 5 A" });
      expect(ebuka.suggestion_reason).toMatch(/below 40 in English Language/);
      expect(ebuka.note).toMatch(/on trial/);
      // Applied decisions are history: not for the app, and not even for the owner.
      expect((await attempt(c, "update promotion_decisions set note = 'x' where id = $1", [ids.pastDecision]))?.code).toBe("42501");
      expect((await attempt(c, "select app.decide_promotion($1, 'repeat', null, 'Changed my mind')", [ids.pastDecision]))?.code).toBe("22023");
      expect((await attempt(c, "select app.prepare_promotions($1)", [ids.past]))?.message).toMatch(/already moved/);
    });
    await asOwner(async (c) => {
      expect((await attempt(c, "update promotion_decisions set note = 'x' where id = $1", [ids.pastDecision]))?.code).toBe("42501");
      expect((await attempt(c, "delete from promotion_decisions where id = $1", [ids.pastDecision]))?.code).toBe("42501");
      expect((await attempt(c, "delete from session_rollovers"))?.code).toBe("42501");
      expect((await attempt(c, "update session_rollovers set promoted = 1"))?.code).toBe("42501");
    });
  });

  it("other schools, parents and the bursar see nothing; a class teacher sees only their own arm", async () => {
    await asApp(cvaAdmin(), S.CVA, async (c) => {
      for (const t of TABLES) expect(await count(c, `select count(*)::int n from ${t}`), t).toBe(0);
      expect((await attempt(c, "select app.decide_promotion($1, 'repeat', null, 'Not our student')", [ids.pastDecision]))?.code).toBe("P0002");
      expect((await attempt(c, "select app.rollover_session($1, $2)", [ids.past, ids.now]))?.code).toBe("P0002");
    });
    for (const who of [eze(), bursar()]) {
      await asApp(who, S.GMS, async (c) => {
        for (const t of TABLES) expect(await count(c, `select count(*)::int n from ${t}`), t).toBe(0);
        expect((await attempt(c, "select app.prepare_promotions($1)", [ids.now]))?.code).toBe("42501");
      });
    }
    // A class teacher (Mrs. Okafor, JSS 1 A) sees her arm's list, and nothing else, and cannot decide.
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      await c.query("select app.activate_term($1)", [ids.t3]);
      await c.query("select app.prepare_promotions($1)", [ids.now]);
      await c.query("select set_config('app.user_id', $1, true)", [String(ngozi())]);
      const arms = (await c.query("select distinct from_label from promotion_decisions where session_id = $1", [ids.now])).rows;
      expect(arms).toEqual([{ from_label: "JSS 1 A" }]);
      expect(await count(c, "select count(*)::int n from promotion_decisions where session_id = $1", [ids.past])).toBe(0);
      const d = await decision(c, ids.obinna);
      expect((await attempt(c, "select app.decide_promotion($1, 'promote', null, '')", [d.id]))?.code).toBe("42501");
      expect((await attempt(c, "select app.rollover_session($1, $2)", [ids.now, ids.now]))?.code).toBe("42501");
    });
  });

  it("the promotion list opens in the third term and suggests from published results", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const early = await attempt(c, "select app.prepare_promotions($1)", [ids.now]);
      expect(early?.message).toMatch(/opens in the third term of 2026\/2027 \(from 26 Apr 2027\)/);
      await c.query("select app.activate_term($1)", [ids.t3]);
      expect((await c.query("select app.prepare_promotions($1) as n", [ids.now])).rows[0].n).toBe(32);
      // Nursery is automatic; Primary 4 A has published first-term results; classes without results need a decision.
      const rows = (await c.query("select from_label, suggested, terms_counted from promotion_decisions where session_id = $1 order by id", [ids.now])).rows;
      expect(rows.filter((r) => r.from_label.startsWith("Nursery")).every((r) => r.suggested === "promote")).toBe(true);
      expect(rows.filter((r) => r.from_label === "Primary 4 A").every((r) => r.terms_counted === 1 && r.suggested)).toBe(true);
      const jss = await decision(c, ids.obinna);
      expect(jss.suggested).toBeNull();
      expect(jss.suggestion_reason).toMatch(/No published results/);
      const chidera = await decision(c, ids.chidera);
      expect(chidera.subject_notes).toMatch(/English Language \d+\.\d, Mathematics \d+\.\d/);
      // Raising the bar changes the suggestion on the next prepare.
      await c.query("update promotion_rules set min_average = 99 where level = 'primary'");
      await c.query("select app.prepare_promotions($1)", [ids.now]);
      expect((await decision(c, ids.chidera)).suggested).toBe("repeat");
    });
    // Teachers can read the rules but not change them.
    await asApp(ngozi(), S.GMS, async (c) => {
      expect(await count(c, "select count(*)::int n from promotion_rules")).toBe(4);
      expect((await c.query("update promotion_rules set min_average = 10")).rowCount).toBe(0);
      expect((await attempt(c, "insert into promotion_rule_subjects(school_id, rule_id, subject_id) select 1, id, 1 from promotion_rules limit 1"))?.code).toBe("42501");
    });
  });

  it("decisions follow the class order, need a note when they differ, and can be cleared", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      await c.query("select app.activate_term($1)", [ids.t3]);
      await c.query("select app.prepare_promotions($1)", [ids.now]);
      const obinna = await decision(c, ids.obinna);
      // No suggestion, so a note is needed.
      expect((await attempt(c, "select app.decide_promotion($1, 'promote', null, '')", [obinna.id]))?.message).toMatch(/Explain why/);
      expect((await attempt(c, "select app.decide_promotion($1, 'graduate', null, 'Leaving early')", [obinna.id]))?.message).toMatch(/final class/);
      expect((await attempt(c, "select app.decide_promotion($1, 'promote', $2, 'Good report')", [obinna.id, ids.ss1a]))?.message).toMatch(/arm of JSS 2/);
      await c.query("select app.decide_promotion($1, 'promote', null, 'Good report from the class teacher')", [obinna.id]);
      expect(await decision(c, ids.obinna)).toMatchObject({ decision: "promote", to_class_arm_id: ids.jss2a, to_label: "JSS 2 A" });
      // Repeating stays in the same class (a different arm is allowed).
      const tunde = await decision(c, ids.tunde);
      expect((await attempt(c, "select app.decide_promotion($1, 'repeat', $2, 'Parents asked')", [tunde.id, ids.jss2a]))?.message).toMatch(/arm of JSS 1/);
      await c.query("select app.decide_promotion($1, 'repeat', $2, 'Long illness this session; parents agree')", [tunde.id, ids.jss1a]);
      expect(await decision(c, ids.tunde)).toMatchObject({ decision: "repeat", to_label: "JSS 1 A" });
      await c.query("select app.clear_promotion_decision($1)", [tunde.id]);
      expect((await decision(c, ids.tunde)).decision).toBeNull();
      // SS 3 can graduate.
      const chinedu = await decision(c, ids.chinedu);
      await c.query("select app.decide_promotion($1, 'graduate', null, 'Completed WAEC')", [chinedu.id]);
      expect(await decision(c, ids.chinedu)).toMatchObject({ decision: "graduate", to_class_arm_id: null });
      expect((await attempt(c, "select app.decide_promotion($1, 'promote', null, 'Try')", [chinedu.id]))?.message).toMatch(/no next class/);
      // The app cannot write decisions directly.
      expect((await attempt(c, "update promotion_decisions set decision = 'promote' where id = $1", [tunde.id]))?.code).toBe("42501");
    });
  });

  it("a later session's term cannot become current while students are still in the old session", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const next = await endOfSession(c);
      const t1 = (await c.query("select id from terms where session_id = $1 and ordinal = 1", [next])).rows[0].id;
      expect((await attempt(c, "select app.activate_term($1)", [t1]))?.message).toMatch(/32 students are still in classes of an earlier session/);
    });
  });

  it("the move needs every decision, the next session and the third term", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      expect((await attempt(c, "select app.rollover_session($1, $2)", [ids.past, ids.now]))?.code).toBe("23505");
      const next = await endOfSession(c);
      await c.query("select app.prepare_promotions($1)", [ids.now]);
      expect((await attempt(c, "select app.rollover_session($1, $2)", [ids.now, next]))?.message).toMatch(/32 students still need a promotion decision/);
      await c.query("select app.accept_promotion_suggestions($1)", [ids.now]);
      const left = await count(c, "select count(*)::int n from promotion_decisions where session_id = $1 and decision is null", [ids.now]);
      expect(left).toBeGreaterThan(0);
      expect((await attempt(c, "select app.rollover_session($1, $2)", [ids.now, next]))?.message).toMatch(new RegExp(`${left} students? still need`));
      // Not to a session that does not follow.
      const far = (await c.query(
        "insert into academic_sessions(school_id, name, starts_on, ends_on) values (1, '2029/2030', '2029-09-10', '2030-07-19') returning id")).rows[0].id;
      expect((await attempt(c, "select app.rollover_session($1, $2)", [ids.now, far]))?.message).toMatch(/follows it \(2027\/2028\)/);
    });
  });

  it("moving to the new session promotes, repeats and graduates in one step, and copies the set-up", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const next = await endOfSession(c);
      await c.query("select app.prepare_promotions($1)", [ids.now]);
      const tunde = await decision(c, ids.tunde);
      await c.query("select app.decide_promotion($1, 'repeat', null, 'Long illness this session; parents agree')", [tunde.id]);
      await decideAll(c);
      // Owing on this session's bills, which stays on the families' accounts.
      const owing = (await c.query(
        `select coalesce(sum(i.total_kobo - i.paid_kobo), 0)::bigint as k from invoices i join terms t on t.id = i.term_id
         where t.session_id = $1 and i.status = 'issued'`, [ids.now])).rows[0].k;
      const rid = (await c.query("select app.rollover_session($1, $2, true) as id", [ids.now, next])).rows[0].id;
      const r = (await c.query("select * from session_rollovers where id = $1", [rid])).rows[0];
      expect(r).toMatchObject({ promoted: 29, repeated: 1, graduated: 2, subjects_copied: 128, teachers_copied: 25, run_by: gmsAdmin() });
      expect(Number(r.owing_kobo)).toBe(Number(owing));
      expect(Number(r.owing_kobo)).toBeGreaterThan(0);

      // Everyone left 2026/2027; promoted and repeating students are in 2027/2028.
      expect(await count(c, "select count(*)::int n from enrollments where session_id = $1 and status = 'active'", [ids.now])).toBe(0);
      expect(await count(c, "select count(*)::int n from enrollments where session_id = $1 and status = 'active'", [next])).toBe(30);
      const arm = async (s: number) => (await c.query(
        `select c.name || ' ' || a.name as l from enrollments e join class_arms a on a.id = e.class_arm_id join classes c on c.id = a.class_id
         where e.student_id = $1 and e.session_id = $2 and e.status = 'active'`, [s, next])).rows[0]?.l;
      expect(await arm(ids.obinna)).toBe("JSS 2 A");
      expect(await arm(ids.tunde)).toBe("JSS 1 B");
      const old = (await c.query("select status, ends_on::text, note from enrollments where student_id = $1 and session_id = $2", [ids.obinna, ids.now])).rows[0];
      expect(old).toEqual({ status: "completed", ends_on: "2027-07-23", note: "Promoted to JSS 2 A" });
      // Graduates.
      expect((await c.query("select status from students where id = $1", [ids.chinedu])).rows[0].status).toBe("graduated");
      expect((await c.query("select to_status, reason from student_status_history where student_id = $1 order by id desc limit 1", [ids.chinedu])).rows[0])
        .toEqual({ to_status: "graduated", reason: "Completed SS 3 A, 2026/2027" });
      // The first term of 2027/2028 is now current; 2026/2027 is closed.
      expect((await c.query("select s.name, t.ordinal from terms t join academic_sessions s on s.id = t.session_id where t.status = 'active'")).rows)
        .toEqual([{ name: "2027/2028", ordinal: 1 }]);
      expect((await c.query("select status from academic_sessions where id = $1", [ids.now])).rows[0].status).toBe("closed");
      // Decisions are applied and frozen; the move happens once.
      expect(await count(c, "select count(*)::int n from promotion_decisions where session_id = $1 and rollover_id = $2", [ids.now, rid])).toBe(32);
      expect((await attempt(c, "select app.clear_promotion_decision($1)", [tunde.id]))?.message).toMatch(/already been applied/);
      expect((await attempt(c, "select app.rollover_session($1, $2)", [ids.now, next]))?.code).toBe("23505");
      // Results history stays: this session's published report cards still belong to the old class.
      expect((await c.query(`select c.name || ' ' || a.name as l from report_cards rc join class_result_batches b on b.id = rc.batch_id
                              join class_arms a on a.id = b.class_arm_id join classes c on c.id = a.class_id
                              join terms t on t.id = b.term_id where rc.student_id = $1 and t.session_id = $2`, [ids.chidera, ids.now])).rows)
        .toEqual([{ l: "Primary 4 A" }]);
      expect(await arm(ids.chidera)).toBe("Primary 5 A");
      // A class teacher keeps seeing the students of the arm she teaches in the new session.
      await c.query("select set_config('app.user_id', $1, true)", [String(ngozi())]);
      expect(await count(c, "select count(*)::int n from students where id = $1", [ids.tunde])).toBe(1);
    });
  });

  it("the move can leave teacher assignments for the school to set", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const next = await endOfSession(c);
      await c.query("select app.prepare_promotions($1)", [ids.now]);
      await decideAll(c);
      const rid = (await c.query("select app.rollover_session($1, $2, false) as id", [ids.now, next])).rows[0].id;
      expect((await c.query("select teachers_copied, subjects_copied from session_rollovers where id = $1", [rid])).rows[0])
        .toEqual({ teachers_copied: 0, subjects_copied: 128 });
      expect(await count(c, "select count(*)::int n from class_teacher_assignments where session_id = $1", [next])).toBe(0);
    });
  });

  it("a student who leaves after the list is prepared drops off it", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      await c.query("select app.activate_term($1)", [ids.t3]);
      await c.query("select app.prepare_promotions($1)", [ids.now]);
      await c.query("select app.change_student_status($1, 'withdrawn', '2027-05-02', 'Relocated to Port Harcourt', '')", [ids.obinna]);
      expect(await decision(c, ids.obinna)).toBeDefined();
      expect((await c.query("select app.prepare_promotions($1) as n", [ids.now])).rows[0].n).toBe(31);
      expect(await decision(c, ids.obinna)).toBeUndefined();
    });
  });
});
