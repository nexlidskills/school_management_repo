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
  for (const a of ["JSS 1 A", "JSS 1 B", "SS 1 A", "Primary 4 A", "Primary 5 A", "Nursery 2 A"])
    await q(a, `select a.id from class_arms a join classes c on c.id = a.class_id where a.school_id = 1 and c.name || ' ' || a.name = $1`, [a]);
  for (const code of ["MTH", "ENG", "BSC"]) await q(code, "select id from subjects where school_id = 1 and code = $1", [code]);
  await q("term1", "select id from terms where school_id = 1 and status = 'active'");
  await q("term2", "select t2.id from terms t1 join terms t2 on t2.session_id = t1.session_id and t2.ordinal = 2 where t1.id = $1", [ids.term1]);
  await q("oldTerm", "select t.id from terms t join academic_sessions s on s.id = t.session_id where t.school_id = 1 and s.name = '2025/2026' and t.ordinal = 3");
  const batch = (k: string, arm: string) => q(k, "select id from class_result_batches where term_id = $1 and class_arm_id = $2", [ids.term1, ids[arm]]);
  await batch("bJss1a", "JSS 1 A"); await batch("bJss1b", "JSS 1 B"); await batch("bSs1a", "SS 1 A");
  await batch("bP4", "Primary 4 A"); await batch("bP5", "Primary 5 A"); await batch("bN2", "Nursery 2 A");
  const sheet = (k: string, arm: string, subj: string) =>
    q(k, "select id from score_sheets where term_id = $1 and class_arm_id = $2 and subject_id = $3", [ids.term1, ids[arm], ids[subj]]);
  await sheet("mthJss1a", "JSS 1 A", "MTH"); await sheet("engJss1b", "JSS 1 B", "ENG"); await sheet("bscJss1a", "JSS 1 A", "BSC");
  for (const n of ["Obinna", "Chidera", "Damilola", "Tolu", "Zainab"]) await q(n, "select id from students where first_name = $1", [n]);
  await q("ngoziStudent", "select id from students where first_name = 'Ngozi' and last_name = 'Okonkwo'");
  await q("chideraCard", "select id from report_cards where student_id = $1 and term_id = $2", [ids.Chidera, ids.term1]);
  await q("obinnaOldCard", "select id from report_cards where student_id = $1 and term_id = $2", [ids.Obinna, ids.oldTerm]);
  await q("examJss1b", `select tc.id from term_components tc join class_result_batches b on b.config_id = tc.config_id
                         where b.id = $1 and tc.short_name = 'Exam'`, [ids.bJss1b]);
  await q("ca1Jss1b", `select tc.id from term_components tc join class_result_batches b on b.config_id = tc.config_id
                        where b.id = $1 and tc.short_name = 'CA1'`, [ids.bJss1b]);
  await c.end();
});

const gmsAdmin = () => U["principal@greenfield.example"];
const cvaAdmin = () => U["head@crestview.example"];
const ngozi = () => U["ngozi.okafor@greenfield.example"];    // class teacher of JSS 1 A; English in JSS 1 A, JSS 1 B, SS 1 A
const tunde = () => U["tunde.bakare@greenfield.example"];    // class teacher of Primary 4 A; Mathematics in JSS 1 A and B
const bursar = () => U["bursar@greenfield.example"];
const eze = () => U["eze.family@example.com"];               // Chidera (Primary 4 A) and Obinna (JSS 1 A)
const adeyemi = () => U["adeyemi.family@example.com"];       // Tolu (SS 1 A), whose results are not published

const RESULT_TABLES = [
  "assessment_schemes", "assessment_components", "grading_scales", "grade_bands", "level_result_settings", "behaviour_traits",
  "skill_domains", "skill_items", "term_result_configs", "term_components", "class_result_batches", "score_sheets", "scores",
  "subject_results", "student_term_reports", "trait_ratings", "skill_ratings", "result_events", "report_cards", "report_card_versions",
];

describe("phase 3: results are private to each school", () => {
  it("another school sees none of Greenfield's result data and cannot open its classes", async () => {
    await asApp(cvaAdmin(), S.CVA, async (c) => {
      for (const t of RESULT_TABLES) expect((await c.query(`select count(*)::int n from ${t}`)).rows[0].n, t).toBe(0);
      expect((await attempt(c, "select app.open_class_results($1, $2)", [ids.term1, ids["JSS 1 A"]]))?.code).toBe("P0002");
      expect((await attempt(c, "select app.publish_class_results($1)", [ids.bP5]))?.code).toBe("P0002");
      expect((await c.query("select count(*)::int n from app.result_students($1, $2)", [ids.term1, ids["JSS 1 A"]])).rows[0].n).toBe(0);
    });
  });

  it("the seed has every workflow stage and last session's published results", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const r = await c.query("select status, count(*)::int n from class_result_batches where term_id = $1 group by status", [ids.term1]);
      const by = Object.fromEntries(r.rows.map((x) => [x.status, x.n]));
      expect(by).toEqual({ in_progress: 3, submitted: 1, approved: 1, published: 2 });
      expect((await c.query("select count(*)::int n from report_cards where term_id = $1", [ids.oldTerm])).rows[0].n).toBeGreaterThan(20);
    });
  });
});

describe("score entry", () => {
  it("the subject teacher can enter scores; another teacher cannot", async () => {
    await asApp(ngozi(), S.GMS, async (c) => {
      // Ngozi teaches English in JSS 1 B: the exam column is still empty.
      await c.query("insert into scores(school_id, sheet_id, student_id, component_id, score) values ($1,$2,$3,$4,55)",
        [S.GMS, ids.engJss1b, ids.ngoziStudent, ids.examJss1b]);
    });
    await asApp(tunde(), S.GMS, async (c) => {
      // Tunde teaches maths there, not English. He cannot see or write the English sheet.
      expect((await c.query("select id from score_sheets where id = $1", [ids.engJss1b])).rowCount).toBe(0);
      const err = await attempt(c, "insert into scores(school_id, sheet_id, student_id, component_id, score) values ($1,$2,$3,$4,55)",
        [S.GMS, ids.engJss1b, ids.ngoziStudent, ids.examJss1b]);
      expect(err?.code).toBe("42501");
      expect((await attempt(c, "select app.open_score_sheet($1,$2,$3)", [ids.term1, ids["JSS 1 B"], ids.ENG]))?.code).toBe("42501");
      // He can start his own maths sheet.
      expect((await attempt(c, "select app.open_score_sheet($1,$2,$3)", [ids.term1, ids["JSS 1 B"], ids.MTH]))).toBeNull();
    });
  });

  it("scores above the component's maximum, or for a student not in the class, are refused", async () => {
    await asApp(ngozi(), S.GMS, async (c) => {
      const tooHigh = await attempt(c, "insert into scores(school_id, sheet_id, student_id, component_id, score) values ($1,$2,$3,$4,61)",
        [S.GMS, ids.engJss1b, ids.ngoziStudent, ids.examJss1b]);
      expect(tooHigh?.code).toBe("23514");
      expect(tooHigh?.message).toMatch(/Exam cannot be more than 60/);
      const wrongClass = await attempt(c, "insert into scores(school_id, sheet_id, student_id, component_id, score) values ($1,$2,$3,$4,10)",
        [S.GMS, ids.engJss1b, ids.Obinna, ids.ca1Jss1b]);
      expect(wrongClass?.code).toBe("23514");
    });
  });

  it("a submitted sheet is locked, and the app cannot change statuses or computed results directly", async () => {
    await asApp(tunde(), S.GMS, async (c) => {
      expect((await attempt(c, "update scores set score = 1 where sheet_id = $1", [ids.mthJss1a]))?.code).toBe("23514");
      expect((await attempt(c, "delete from scores where sheet_id = $1", [ids.mthJss1a]))?.code).toBe("23514");
      expect((await attempt(c, "update score_sheets set status = 'draft' where id = $1", [ids.mthJss1a]))?.code).toBe("42501");
      expect((await attempt(c, "update subject_results set total = 100 where sheet_id = $1", [ids.mthJss1a]))?.code).toBe("42501");
    });
  });

  it("an incomplete sheet cannot be submitted", async () => {
    await asApp(ngozi(), S.GMS, async (c) => {
      const err = await attempt(c, "select app.submit_score_sheet($1)", [ids.engJss1b]);
      expect(err?.code).toBe("23514");
      expect(err?.message).toMatch(/some scores missing/);
    });
  });

  it("totals, grades and shared positions are computed by the database", async () => {
    await asApp(tunde(), S.GMS, async (c) => {
      const sheet = (await c.query("select app.open_score_sheet($1,$2,$3) as id", [ids.term1, ids["JSS 1 B"], ids.MTH])).rows[0].id;
      const comps = (await c.query(`select tc.id, tc.short_name from term_components tc where tc.config_id =
                                      (select config_id from class_result_batches where id = $1) order by sort_order`, [ids.bJss1b])).rows;
      const students = (await c.query("select x as id from app.result_students($1,$2) x", [ids.term1, ids["JSS 1 B"]])).rows;
      expect(students.length).toBe(2);
      // Both students: 15 + 15 + 39.5 = 69.5 (a B on the A-F scale, just under an A).
      for (const s of students)
        for (const cp of comps)
          await c.query("insert into scores(school_id, sheet_id, student_id, component_id, score) values ($1,$2,$3,$4,$5)",
            [S.GMS, sheet, s.id, cp.id, cp.short_name === "Exam" ? 39.5 : 15]);
      await c.query("select app.submit_score_sheet($1)", [sheet]);
      const r = (await c.query("select total, grade, remark, position from subject_results where sheet_id = $1", [sheet])).rows;
      expect(r.map((x) => [Number(x.total), x.grade, x.position])).toEqual([[69.5, "B", 1], [69.5, "B", 1]]);
      const sh = (await c.query("select status, class_average, highest, lowest from score_sheets where id = $1", [sheet])).rows[0];
      expect([sh.status, Number(sh.class_average), Number(sh.highest)]).toEqual(["submitted", 69.5, 69.5]);
    });
  });

  it("grades follow the bands; competition ranking skips after a tie", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const bands = JSON.stringify([{ grade: "A1", min_score: 75 }, { grade: "B2", min_score: 70 }, { grade: "F9", min_score: 0 }]);
      const g = async (n: number) => (await c.query("select app.grade_for($1::jsonb, $2) ->> 'grade' as g", [bands, n])).rows[0].g;
      expect([await g(100), await g(75), await g(74.9), await g(70), await g(0)]).toEqual(["A1", "A1", "B2", "B2", "F9"]);
      // The ranking used for positions: 1, 2, 2, 4.
      const r = await c.query("select rank() over (order by t desc)::int as p from unnest(array[90, 80, 80, 70]) t");
      expect(r.rows.map((x) => x.p)).toEqual([1, 2, 2, 4]);
    });
  });
});

describe("review and approval", () => {
  it("only the class teacher (or an administrator) reviews; a return needs a reason", async () => {
    await asApp(tunde(), S.GMS, async (c) => {
      expect((await attempt(c, "select app.review_score_sheet($1, true, '')", [ids.mthJss1a]))?.code).toBe("42501");
    });
    await asApp(ngozi(), S.GMS, async (c) => {
      expect((await attempt(c, "select app.review_score_sheet($1, false, '')", [ids.mthJss1a]))?.code).toBe("23514");
      await c.query("select app.review_score_sheet($1, true, '')", [ids.mthJss1a]);
      expect((await c.query("select status from score_sheets where id = $1", [ids.mthJss1a])).rows[0].status).toBe("accepted");
      const ev = await c.query("select action, actor_name from result_events where sheet_id = $1 order by id desc limit 1", [ids.mthJss1a]);
      expect(ev.rows[0]).toEqual({ action: "sheet_accepted", actor_name: "Mrs. Ngozi Okafor" });
    });
  });

  it("a class cannot be submitted until every subject is accepted and every student has a comment", async () => {
    await asApp(ngozi(), S.GMS, async (c) => {
      const err = await attempt(c, "select app.submit_class_results($1)", [ids.bJss1a]);
      expect(err?.message).toMatch(/not been accepted yet: Mathematics/);
      await c.query("select app.review_score_sheet($1, true, '')", [ids.mthJss1a]);
      expect((await attempt(c, "select app.submit_class_results($1)", [ids.bJss1a]))?.message).toMatch(/need a class teacher's comment/);
      await c.query("update student_term_reports set class_teacher_comment = 'Good term.' where batch_id = $1", [ids.bJss1a]);
      expect(await attempt(c, "select app.submit_class_results($1)", [ids.bJss1a])).toBeNull();
      // Now locked: no more comment changes, and only the principal approves.
      expect((await attempt(c, "update student_term_reports set class_teacher_comment = 'x' where batch_id = $1", [ids.bJss1a]))?.code).toBe("23514");
      expect((await attempt(c, "select app.approve_class_results($1)", [ids.bJss1a]))?.code).toBe("42501");
    });
  });

  it("teachers cannot change the computed totals or the principal's comment", async () => {
    await asApp(ngozi(), S.GMS, async (c) => {
      expect((await attempt(c, "update student_term_reports set average = 99 where batch_id = $1", [ids.bJss1a]))?.code).toBe("42501");
      expect((await attempt(c, "update student_term_reports set principal_comment = 'x' where batch_id = $1", [ids.bJss1a]))?.code).toBe("42501");
    });
  });

  it("the principal approves and publishes; report cards are issued as version 1", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      await c.query("select app.approve_class_results($1)", [ids.bSs1a]);
      const n = (await c.query("select app.publish_class_results($1) as n", [ids.bSs1a])).rows[0].n;
      expect(n).toBe(2);
      const v = await c.query(`select v.version, v.snapshot -> 'summary' ->> 'position' as pos, v.snapshot -> 'class' ->> 'name' as cls
                               from report_card_versions v join report_cards rc on rc.id = v.report_card_id
                               where rc.batch_id = $1 and rc.student_id = $2`, [ids.bSs1a, ids.Tolu]);
      expect(v.rows).toEqual([{ version: 1, pos: "1", cls: "SS 1 A" }]);
    });
  });

  it("publishing needs approval first, and reopening needs a reason", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      expect((await attempt(c, "select app.publish_class_results($1)", [ids.bSs1a]))?.message).toMatch(/must be approved/);
      expect((await attempt(c, "select app.reopen_class_results($1, 'no')", [ids.bP4]))?.code).toBe("23514");
    });
  });
});

describe("published report cards", () => {
  it("can never be changed or deleted", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      expect((await attempt(c, "update report_card_versions set snapshot = '{}' where report_card_id = $1", [ids.chideraCard]))?.code).toBe("42501");
      expect((await attempt(c, "delete from report_card_versions where report_card_id = $1", [ids.chideraCard]))?.code).toBe("42501");
    });
    const owner = new Client({ connectionString: TEST_OWNER_URL });
    await owner.connect();
    try {
      const err = await owner.query("update report_card_versions set snapshot = '{}' where report_card_id = $1", [ids.chideraCard]).catch((e) => e);
      expect(err.message).toMatch(/cannot be changed or deleted/);
    } finally { await owner.end(); }
  });

  it("reopening withdraws them from parents; republishing adds version 2 and keeps version 1", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      await c.query("select app.reopen_class_results($1, 'Correcting a Mathematics score')", [ids.bP4]);
      expect((await c.query("select withdrawn from report_cards where id = $1", [ids.chideraCard])).rows[0].withdrawn).toBe(true);
      // The parent no longer sees it (same transaction, different user).
      await c.query("select set_config('app.user_id', $1, true)", [String(eze())]);
      expect((await c.query("select id from report_cards where id = $1", [ids.chideraCard])).rowCount).toBe(0);
      await c.query("select set_config('app.user_id', $1, true)", [String(gmsAdmin())]);
      await c.query("select app.submit_class_results($1)", [ids.bP4]);
      await c.query("select app.approve_class_results($1)", [ids.bP4]);
      await c.query("select app.publish_class_results($1)", [ids.bP4]);
      const v = await c.query("select version from report_card_versions where report_card_id = $1 order by version", [ids.chideraCard]);
      expect(v.rows.map((x) => x.version)).toEqual([1, 2]);
      const ev = await c.query("select action, note from result_events where batch_id = $1 and action = 'reopened'", [ids.bP4]);
      expect(ev.rows).toEqual([{ action: "reopened", note: "Correcting a Mathematics score" }]);
    });
  });

  it("parents see only their own children's published report cards, and no scores", async () => {
    await asApp(eze(), S.GMS, async (c) => {
      const cards = (await c.query("select id from report_cards order by id")).rows.map((r) => r.id);
      expect(cards).toContain(ids.chideraCard);
      expect(cards).toContain(ids.obinnaOldCard);
      const students = (await c.query("select distinct student_id from report_cards")).rows.map((r) => r.student_id).sort();
      expect(students).toEqual([ids.Obinna, ids.Chidera].sort());
      expect((await c.query("select count(*)::int n from report_card_versions")).rows[0].n).toBe(cards.length);
      for (const t of ["scores", "score_sheets", "subject_results", "student_term_reports", "class_result_batches"])
        expect((await c.query(`select count(*)::int n from ${t}`)).rows[0].n, t).toBe(0);
    });
    await asApp(adeyemi(), S.GMS, async (c) => {
      // Tolu's SS 1 A results are only submitted, not published.
      expect((await c.query("select count(*)::int n from report_cards where term_id = $1", [ids.term1])).rows[0].n).toBe(0);
    });
  });

  it("bursars see no results and cannot enter scores", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      for (const t of ["scores", "score_sheets", "subject_results", "report_cards", "report_card_versions", "class_result_batches", "assessment_schemes"])
        expect((await c.query(`select count(*)::int n from ${t}`)).rows[0].n, t).toBe(0);
      expect((await attempt(c, "insert into scores(school_id, sheet_id, student_id, component_id, score) values ($1,$2,$3,$4,10)",
        [S.GMS, ids.engJss1b, ids.ngoziStudent, ids.ca1Jss1b]))?.code).toBe("42501");
      expect((await attempt(c, "select app.open_class_results($1, $2)", [ids.term1, ids["JSS 1 A"]]))?.code).toBe("42501");
    });
  });
});

describe("settings", () => {
  it("a term keeps its own copy of the assessment scheme", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const before = (await c.query("select count(*)::int n from term_components tc join class_result_batches b on b.config_id = tc.config_id where b.id = $1", [ids.bSs1a])).rows[0].n;
      expect(before).toBe(4);   // senior: CA1, CA2, Test, Exam
      await c.query(`update level_result_settings set scheme_id = (select id from assessment_schemes where name = 'CA 40, exam 60')
                     where level = 'senior_secondary'`);
      const after = (await c.query("select count(*)::int n from term_components tc join class_result_batches b on b.config_id = tc.config_id where b.id = $1", [ids.bSs1a])).rows[0].n;
      expect(after).toBe(4);
      expect((await attempt(c, "update term_components set max_score = 50 where config_id = (select config_id from class_result_batches where id = $1)", [ids.bSs1a]))?.code).toBe("42501");
    });
  });

  it("a scheme's components must add up to 100; a grading scale must start at 0", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const scheme = (await c.query("insert into assessment_schemes(school_id, name) values ($1, 'Bad') returning id", [S.GMS])).rows[0].id;
      await c.query("insert into assessment_components(school_id, scheme_id, name, short_name, max_score) values ($1,$2,'Exam','Exam',90)", [S.GMS, scheme]);
      expect((await attempt(c, "set constraints all immediate"))?.message).toMatch(/add up to 100 \(they add up to 90\)/);
    });
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const scale = (await c.query("insert into grading_scales(school_id, name) values ($1, 'Bad') returning id", [S.GMS])).rows[0].id;
      await c.query("insert into grade_bands(school_id, scale_id, grade, min_score) values ($1,$2,'A',70),($1,$2,'B',50)", [S.GMS, scale]);
      expect((await attempt(c, "set constraints all immediate"))?.message).toMatch(/must start at 0/);
    });
  });

  it("teachers cannot change settings; results cannot start in a term that has not begun", async () => {
    await asApp(ngozi(), S.GMS, async (c) => {
      expect((await c.query("update grade_bands set min_score = 1 where grade = 'A'")).rowCount).toBe(0);
      expect((await attempt(c, "select app.open_class_results($1, $2)", [ids.term2, ids["JSS 1 A"]]))?.message).toMatch(/not begun/);
    });
  });

  it("nursery classes use a skills report instead of score sheets", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const err = await attempt(c, "select app.open_score_sheet($1, $2, (select id from subjects where code = 'NUM'))", [ids.term1, ids["Nursery 2 A"]]);
      expect(err?.message).toMatch(/skills report/);
      const v = await c.query(`select jsonb_array_length(v.snapshot -> 'skills') as n from report_card_versions v
                               join report_cards rc on rc.id = v.report_card_id where rc.batch_id = $1 and rc.student_id = $2`, [ids.bN2, ids.Zainab]);
      expect(v.rows[0].n).toBe(11);
    });
  });

  it("new results are refused when the plan lacks results", async () => {
    const owner = new Client({ connectionString: TEST_OWNER_URL });
    await owner.connect();
    await owner.query("insert into school_feature_overrides(school_id, feature_id, enabled, reason) select $1, id, false, 'test' from features where key = 'results'", [S.GMS]);
    try {
      await asApp(gmsAdmin(), S.GMS, async (c) => {
        expect((await attempt(c, "select app.open_class_results($1, $2)", [ids.term1, ids["JSS 2 A"] ?? ids["SS 1 A"]]))?.code).toBe("P0403");
        expect((await attempt(c, "insert into behaviour_traits(school_id, name, kind) values ($1,'Test','affective')", [S.GMS]))?.code).toBe("P0403");
      });
    } finally {
      await owner.query("delete from school_feature_overrides o using features f where f.id = o.feature_id and f.key = 'results' and o.school_id = $1", [S.GMS]);
      await owner.end();
    }
  });
});
