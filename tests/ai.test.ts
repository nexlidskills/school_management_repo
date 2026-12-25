import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { asApp, attempt, lookup } from "./helpers";
import { TEST_OWNER_URL, TEST_URL } from "./env";

// The drafting code runs as the sms_app role, so Row-Level Security applies as on the website.
process.env.DATABASE_URL = TEST_URL;
const { withContext, pool } = await import("@/lib/db");
const { studentsNeedingComments, draftComments } = await import("@/lib/ai/comments");
const { aiErrorMessage } = await import("@/lib/ai/client");

let S: Record<string, number>;
let U: Record<string, number>;
const ids: Record<string, number> = {};

beforeAll(async () => {
  const l = await lookup();
  S = l.schools;
  U = l.users;
  const c = new Client({ connectionString: TEST_OWNER_URL });
  await c.connect();
  const batch = async (k: string, arm: string) => {
    ids[k] = (await c.query(`
      select b.id from class_result_batches b join class_arms a on a.id = b.class_arm_id join classes c on c.id = a.class_id
      join terms t on t.id = b.term_id where b.school_id = 1 and t.status = 'active' and c.name || ' ' || a.name = $1`, [arm])).rows[0].id;
  };
  await batch("jss1a", "JSS 1 A"); await batch("ss1a", "SS 1 A"); await batch("p5", "Primary 5 A"); await batch("jss1b", "JSS 1 B");
  ids.obinna = (await c.query("select id from students where first_name = 'Obinna'")).rows[0].id;
  ids.term = (await c.query("select id, class_arm_id from class_result_batches where id = $1", [ids.jss1a])).rows[0].class_arm_id;
  await c.end();
});
afterAll(async () => { await pool.end(); });

const principal = () => U["principal@greenfield.example"];
const ngozi = () => U["ngozi.okafor@greenfield.example"];   // class teacher of JSS 1 A
const tunde = () => U["tunde.bakare@greenfield.example"];   // class teacher of Primary 4 A only
const cva = () => U["head@crestview.example"];

const insertDraft = (kind: string, batch: number, student: number, by: number): [string, unknown[]] => [
  `insert into ai_comment_drafts(school_id, batch_id, student_id, kind, body, created_by) values (1, $1, $2, $3, 'A steady term.', $4)`,
  [batch, student, kind, by],
];

describe("phase 10: AI assistant", () => {
  it("is an add-on: in no plan, switched on for Greenfield only", async () => {
    const c = new Client({ connectionString: TEST_OWNER_URL });
    await c.connect();
    try {
      expect((await c.query(`select count(*)::int n from plan_features pf join features f on f.id = pf.feature_id where f.key = 'ai_assist'`)).rows[0].n).toBe(0);
      expect((await c.query("select app.school_has_feature(1, 'ai_assist') a, app.school_has_feature(2, 'ai_assist') b")).rows[0]).toEqual({ a: true, b: false });
    } finally { await c.end(); }
  });

  it("the class teacher may draft their own class's comments, never the principal's or another class's", async () => {
    await asApp(ngozi(), S.GMS, async (c) => {
      const student = (await c.query("select student_id from student_term_reports where batch_id = $1 limit 1", [ids.jss1a])).rows[0].student_id;
      expect(await attempt(c, ...insertDraft("class_teacher", ids.jss1a, student, ngozi()))).toBeNull();
      expect((await attempt(c, ...insertDraft("principal", ids.jss1a, student, ngozi())))?.code).toBe("42501");
      expect((await c.query("select count(*)::int n from ai_comment_drafts")).rows[0].n).toBe(1);
      // Not their class: JSS 1 B.
      const other = (await c.query("select student_id from student_term_reports where batch_id = $1 limit 1", [ids.jss1b])).rows[0];
      expect(other).toBeUndefined();
    });
    await asApp(tunde(), S.GMS, async (c) => {
      // Refused: they cannot even see that class's results.
      expect(await attempt(c, ...insertDraft("class_teacher", ids.jss1a, ids.obinna, tunde()))).not.toBeNull();
    });
  });

  it("drafts follow the results workflow: locked comments cannot be drafted", async () => {
    await asApp(principal(), S.GMS, async (c) => {
      const s = (await c.query("select student_id from student_term_reports where batch_id = $1 limit 1", [ids.ss1a])).rows[0].student_id;
      expect((await attempt(c, ...insertDraft("class_teacher", ids.ss1a, s, principal())))?.message).toMatch(/locked/);
      expect(await attempt(c, ...insertDraft("principal", ids.ss1a, s, principal()))).toBeNull();
      const p = (await c.query("select student_id from student_term_reports where batch_id = $1 limit 1", [ids.p5])).rows[0].student_id;
      expect((await attempt(c, ...insertDraft("principal", ids.p5, p, principal())))?.message).toMatch(/locked/);
      // A student who is not in the class results.
      const outsider = (await c.query("select id from students where school_id = 1 and id not in (select student_id from student_term_reports where batch_id = $1) limit 1", [ids.ss1a])).rows[0].id;
      expect(await attempt(c, ...insertDraft("principal", ids.ss1a, outsider, principal()))).not.toBeNull();
    });
  });

  it("another school sees no drafts or AI use, and cannot use the add-on it has not bought", async () => {
    const c0 = new Client({ connectionString: TEST_OWNER_URL });
    await c0.connect();
    await c0.query(`insert into ai_comment_drafts(school_id, batch_id, student_id, kind, body, created_by)
      select 1, $1, student_id, 'class_teacher', 'Owner-made draft.', $2 from student_term_reports where batch_id = $1 limit 1`, [ids.jss1a, ngozi()]);
    await c0.query(`insert into ai_requests(school_id, user_id, user_name, purpose, subject_id, status) values (1, $1, 'x', 'report_comments', $2, 'ok')`, [ngozi(), ids.jss1a]);
    try {
      await asApp(cva(), S.CVA, async (c) => {
        expect((await c.query("select count(*)::int n from ai_comment_drafts")).rows[0].n).toBe(0);
        expect((await c.query("select count(*)::int n from ai_requests")).rows[0].n).toBe(0);
        expect((await attempt(c, `insert into ai_requests(school_id, user_id, purpose, status) values (2, $1, 'report_comments', 'ok')`, [cva()]))?.message).toMatch(/plan|feature|include/i);
      });
      await asApp(tunde(), S.GMS, async (c) => {
        expect((await c.query("select count(*)::int n from ai_comment_drafts")).rows[0].n).toBe(0);
        expect((await c.query("select count(*)::int n from ai_requests")).rows[0].n).toBe(0); // only their own
      });
      await asApp(principal(), S.GMS, async (c) => {
        expect((await c.query("select count(*)::int n from ai_requests")).rows[0].n).toBe(1);
        // Someone else's name on a usage record is refused.
        expect((await attempt(c, `insert into ai_requests(school_id, user_id, purpose, status) values (1, $1, 'report_comments', 'ok')`, [ngozi()]))?.code).toBe("42501");
      });
    } finally {
      await c0.query("delete from ai_comment_drafts where body = 'Owner-made draft.'");
      await c0.query("alter table ai_requests disable trigger ai_requests_no_change");
      await c0.query("delete from ai_requests where user_name = 'x'");
      await c0.query("alter table ai_requests enable trigger ai_requests_no_change");
      await c0.end();
    }
  });

  it("the AI usage log cannot be changed or deleted", async () => {
    await asApp(principal(), S.GMS, async (c) => {
      await c.query(`insert into ai_requests(school_id, user_id, purpose, status) values (1, $1, 'report_comments', 'ok')`, [principal()]);
      expect(await attempt(c, "update ai_requests set output_tokens = 0")).not.toBeNull();
      expect(await attempt(c, "delete from ai_requests")).not.toBeNull();
    });
  });

  it("only first names and results leave the school: no surnames, admission numbers or birthdays", async () => {
    const facts = await withContext({ userId: ngozi(), schoolId: S.GMS }, async (tx) => {
      const b = (await tx.execute(`select b.term_id, b.class_arm_id, t.starts_on::text, t.ends_on::text from class_result_batches b join terms t on t.id = b.term_id where b.id = ${ids.jss1a}`)).rows[0] as { term_id: number; class_arm_id: number; starts_on: string; ends_on: string };
      return studentsNeedingComments(tx, {
        batchId: ids.jss1a, termId: b.term_id, armId: b.class_arm_id, classLabel: "JSS 1 A", level: "junior_secondary",
        termName: "First term, 2026/2027", showPositions: true, termStarts: b.starts_on, termEnds: b.ends_on,
      }, "class_teacher");
    });
    expect(facts.length).toBe(3);
    const owner = new Client({ connectionString: TEST_OWNER_URL });
    await owner.connect();
    const people = (await owner.query("select last_name, admission_no, date_of_birth::text from students where id = any($1)", [facts.map((f) => f.student_id)])).rows;
    await owner.end();
    const sent = JSON.stringify(facts.map((f) => ({ ...f, student_id: undefined })));
    for (const p of people) {
      expect(sent).not.toContain(p.last_name);
      expect(sent).not.toContain(p.admission_no);
      expect(sent).not.toContain(p.date_of_birth);
    }
    expect(facts[0].subjects.length).toBeGreaterThan(0);
    expect(facts.every((f) => f.attendance_percent !== null)).toBe(true);
  });

  it("drafts are matched to students by reference, trimmed to the comment limit, and refusals are reported", async () => {
    const g = globalThis as unknown as { __termlyAi?: unknown };
    const calls: { content: string }[] = [];
    let reply: { stop_reason: string; comments: { ref: string; comment: string }[] } = { stop_reason: "end_turn", comments: [] };
    // A stand-in for the provider: this checks Termly's own handling, not the AI's writing.
    g.__termlyAi = { beta: { messages: { parse: async (p: { messages: { content: string }[] }) => {
      calls.push({ content: p.messages[0].content });
      return { stop_reason: reply.stop_reason, model: "test-model", usage: { input_tokens: 10, output_tokens: 5 },
        parsed_output: reply.stop_reason === "end_turn" ? { comments: reply.comments } : null };
    } } } };
    process.env.ANTHROPIC_API_KEY = "configured-for-test";
    try {
      const students = [1, 2, 3].map((n) => ({ ref: `S${n}`, student_id: 100 + n, first_name: `Name${n}`, gender: "female", average: 60, position: n,
        class_size: 3, subjects: [], attendance_percent: 90, previous_average: null, class_teacher_comment: "" }));
      const ctx = { batchId: 1, termId: 1, armId: 1, classLabel: "JSS 1 A", level: "junior_secondary", termName: "First term", showPositions: true, termStarts: "2026-09-14", termEnds: "2026-12-18" };
      reply = { stop_reason: "end_turn", comments: [{ ref: "S2", comment: "  Good   work.  " }, { ref: "S9", comment: "Unknown ref." }, { ref: "S1", comment: "x".repeat(450) }] };
      const r = await draftComments(ctx, "class_teacher", students);
      expect(r.drafts.get(102)).toBe("Good work.");
      expect(r.drafts.get(101)!.length).toBeLessThanOrEqual(400);
      expect(r.drafts.has(103)).toBe(false);
      expect(r.inputTokens).toBe(10);
      expect(calls[0].content).toContain("Name1");

      reply = { stop_reason: "refusal", comments: [] };
      const err = await draftComments(ctx, "class_teacher", students).catch((e) => e);
      expect(aiErrorMessage(err)).toMatch(/declined/);
    } finally {
      delete g.__termlyAi;
      delete process.env.ANTHROPIC_API_KEY;
    }
  });

  it("without a provider key, the assistant says it is not connected", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const err = await draftComments({ batchId: 1, termId: 1, armId: 1, classLabel: "x", level: "primary", termName: "x", showPositions: false, termStarts: "2026-01-01", termEnds: "2026-01-02" },
      "class_teacher", [{ ref: "S1", student_id: 1, first_name: "A", gender: null, average: null, position: null, class_size: 1, subjects: [], attendance_percent: null, previous_average: null, class_teacher_comment: "" }]).catch((e) => e);
    expect(aiErrorMessage(err)).toMatch(/not connected/);
  });
});
