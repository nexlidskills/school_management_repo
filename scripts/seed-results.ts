/**
 * Phase 3 demo data for Greenfield: result settings, last session's third
 * term published for every class (past results), and this term's results at
 * every stage of the workflow so each screen has something to show:
 *
 *   Nursery 1 A   in progress, nothing rated yet
 *   Nursery 2 A   skills report published
 *   Primary 4 A   published (Chidera Eze, visible to the Eze parent)
 *   Primary 5 A   approved by the principal, not yet published
 *   JSS 1 A       in progress: Mathematics submitted, waiting for the class teacher
 *   JSS 1 B       in progress: English half entered, Mathematics not started
 *   SS 1 A        submitted to the principal for approval
 *
 * Runs as the OWNER role inside seed.ts's transaction, but goes through the
 * same database functions the app uses (they check the signed-in user, so the
 * seed signs in as the principal or the teacher concerned). Scores are
 * pseudo-random but repeatable.
 */
import type { Client } from "pg";

type Ctx = { c: Client; school: number; admin: number; users: Map<string, number> };

async function as(ctx: Ctx, userId: number) {
  await ctx.c.query("select set_config('app.user_id', $1, false), set_config('app.school_id', $2, false)", [String(userId), String(ctx.school)]);
}

async function val<T>(c: Client, q: string, p: unknown[] = []): Promise<T> {
  const r = await c.query(q, p);
  return Object.values(r.rows[0] ?? {})[0] as T;
}

const MUSLIM_FAMILIES = ["Bello", "Ibrahim", "Musa"];

/** Does this student take this elective? */
function takes(code: string, last: string, gender: string): boolean {
  if (code === "IRS") return MUSLIM_FAMILIES.includes(last);
  if (code === "CRS") return !MUSLIM_FAMILIES.includes(last);
  if (code === "LIT") return gender === "female";
  if (code === "FMT") return gender === "male";
  return true;
}

type Stage = "draft-half" | "submitted" | "accepted";

async function fillSheet(ctx: Ctx, term: number, arm: number, subject: { id: number; code: string; core: boolean }, stage: Stage, teacher: number | null) {
  const { c } = ctx;
  await as(ctx, teacher ?? ctx.admin);
  const students = (await c.query(
    `select s.id, s.last_name, s.gender from app.result_students($1,$2) x join students s on s.id = x`, [term, arm])).rows;
  const ids = students.filter((s) => subject.core || takes(subject.code, s.last_name, s.gender)).map((s) => s.id);
  if (ids.length === 0) return null;   // nobody in the class takes this elective
  const sheet = await val<number>(c, "select app.open_score_sheet($1,$2,$3)", [term, arm, subject.id]);
  // ability 0.45-0.89 per student, +/-0.10 per subject and per component
  await c.query(
    `insert into scores(school_id, sheet_id, student_id, component_id, score)
     select $1, $2, st, tc.id,
            least(tc.max_score, greatest(0, round(tc.max_score * (
              0.45 + (abs(hashtext(st::text)) % 45) / 100.0
              + ((abs(hashtext(st::text || '-' || $3::text)) % 21) - 10) / 100.0
              + ((abs(hashtext(st::text || '-' || $3::text || '-' || tc.short_name)) % 21) - 10) / 100.0))))
     from unnest($4::bigint[]) st
     join score_sheets sh on sh.id = $2
     join class_result_batches b on b.id = sh.batch_id
     join term_components tc on tc.config_id = b.config_id
     where $5 = false or not tc.is_exam`,
    [ctx.school, sheet, subject.code, ids, stage === "draft-half"],
  );
  if (stage === "draft-half") return sheet;
  await c.query("select app.submit_score_sheet($1)", [sheet]);
  return sheet;
}

async function accept(ctx: Ctx, sheet: number, classTeacher: number | null) {
  await as(ctx, classTeacher ?? ctx.admin);
  await ctx.c.query("select app.review_score_sheet($1, true, '')", [sheet]);
}

async function commentAndRate(ctx: Ctx, batch: number, classTeacher: number | null, skills: boolean) {
  const { c } = ctx;
  await as(ctx, classTeacher ?? ctx.admin);
  await c.query(
    `update student_term_reports r set class_teacher_comment = case
        when $2 then (array['A cheerful child who is settling in well and enjoys group activities.',
                            'Shows good curiosity and is growing in confidence. Encourage reading at home.',
                            'A delight to teach. Keep practising letters and numbers at home.'])[1 + abs(hashtext(r.student_id::text)) % 3]
        when r.average >= 70 then 'An excellent term''s work. Keep it up.'
        when r.average >= 60 then 'A very good result. With a little more effort you can reach the top.'
        when r.average >= 50 then 'A fair result. Aim higher next term, especially in your weaker subjects.'
        else 'You need to work harder and ask for help where you find things difficult.' end
     where r.batch_id = $1`, [batch, skills]);
  await c.query(
    `insert into trait_ratings(school_id, batch_id, student_id, trait_id, rating)
     select $1, $2, r.student_id, t.id, 3 + abs(hashtext(r.student_id::text || t.name)) % 3
     from student_term_reports r, behaviour_traits t where r.batch_id = $2 and t.school_id = $1`, [ctx.school, batch]);
  if (skills)
    await c.query(
      `insert into skill_ratings(school_id, batch_id, student_id, item_id, rating)
       select $1, $2, r.student_id, i.id,
              (array['emerging','developing','secure','secure','developing'])[1 + abs(hashtext(r.student_id::text || i.name)) % 5]
       from student_term_reports r, skill_items i where r.batch_id = $2 and i.school_id = $1`, [ctx.school, batch]);
}

async function principalComments(ctx: Ctx, batch: number) {
  await as(ctx, ctx.admin);
  await ctx.c.query(
    `update student_term_reports set principal_comment = case
        when average is null then 'Well done. We look forward to more progress next term.'
        when average >= 70 then 'Outstanding performance. Well done.'
        when average >= 50 then 'Good work. Keep striving for excellence.'
        else 'There is room for improvement. We will support you.' end
     where batch_id = $1`, [batch]);
}

type ClassPlan = {
  arm: string;
  until: "open" | "sheets" | "submitted" | "approved" | "published";
  sheetStage?: (code: string) => Stage | null;   // null = do not open the sheet
};

export async function seedResults(c: Client, school: number, users: Map<string, number>) {
  const admin = users.get("principal@greenfield.example")!;
  const ctx: Ctx = { c, school, admin, users };
  await as(ctx, admin);
  await c.query("select app.install_result_defaults()");

  // Senior secondary uses its own scheme (three CAs and a 70-mark exam).
  const senior = await val<number>(c, "insert into assessment_schemes(school_id, name) values ($1, 'Senior: 3 CAs and exam 70') returning id", [school]);
  await c.query(
    `insert into assessment_components(school_id, scheme_id, name, short_name, max_score, is_exam, sort_order) values
       ($1,$2,'First continuous assessment','CA1',10,false,1), ($1,$2,'Second continuous assessment','CA2',10,false,2),
       ($1,$2,'Mid-term test','Test',10,false,3), ($1,$2,'Examination','Exam',70,true,4)`, [school, senior]);
  await c.query("update level_result_settings set scheme_id = $2 where school_id = $1 and level = 'senior_secondary'", [school, senior]);

  const arms = new Map<string, number>((await c.query(
    `select c.name || ' ' || a.name as n, a.id from class_arms a join classes c on c.id = a.class_id where a.school_id = $1`, [school])).rows.map((r) => [r.n, r.id]));
  const staffUser = new Map<number, number>((await c.query(
    "select id, user_id from staff where school_id = $1 and user_id is not null", [school])).rows.map((r) => [r.id, r.user_id]));

  async function runClass(term: number, plan: ClassPlan) {
    const arm = arms.get(plan.arm)!;
    const ct = await val<number | null>(c,
      `select ct.staff_id from class_teacher_assignments ct join terms t on t.session_id = ct.session_id where t.id = $1 and ct.class_arm_id = $2`, [term, arm]);
    const ctUser = ct ? staffUser.get(ct) ?? null : null;
    await as(ctx, admin);
    const n = await val<number>(c, "select count(*)::int from app.result_students($1,$2)", [term, arm]);
    if (n === 0) return null;   // no students in that class that term
    const batch = await val<number>(c, "select app.open_class_results($1,$2)", [term, arm]);
    if (plan.until === "open") return batch;
    const cfg = (await c.query(
      "select uses_scores, uses_skills from term_result_configs f join class_result_batches b on b.config_id = f.id where b.id = $1", [batch])).rows[0];
    if (cfg.uses_scores) {
      const subjects = (await c.query(
        `select cs.subject_id as id, s.code, cs.is_core as core,
                (select st.user_id from subject_teacher_assignments sa join staff st on st.id = sa.staff_id
                  where sa.session_id = t.session_id and sa.class_arm_id = $2 and sa.subject_id = cs.subject_id) as teacher
         from class_subjects cs join terms t on t.session_id = cs.session_id join class_arms a on a.class_id = cs.class_id
         join subjects s on s.id = cs.subject_id where t.id = $1 and a.id = $2 order by s.code`, [term, arm])).rows;
      for (const s of subjects) {
        const stage = plan.sheetStage ? plan.sheetStage(s.code) : "accepted";
        if (!stage) continue;
        const sheet = await fillSheet(ctx, term, arm, s, stage, s.teacher);
        if (sheet && stage === "accepted") await accept(ctx, sheet, ctUser);
      }
    }
    if (plan.until === "sheets") return batch;
    await commentAndRate(ctx, batch, ctUser, cfg.uses_skills && !cfg.uses_scores);
    await as(ctx, ctUser ?? admin);
    await c.query("select app.submit_class_results($1)", [batch]);
    await principalComments(ctx, batch);
    if (plan.until === "submitted") return batch;
    await as(ctx, admin);
    await c.query("select app.approve_class_results($1)", [batch]);
    if (plan.until === "approved") return batch;
    await c.query("select app.publish_class_results($1)", [batch]);
    return batch;
  }

  // ---- Last session, third term: every class published --------------------
  const past = await val<number>(c,
    `select t.id from terms t join academic_sessions s on s.id = t.session_id
     where t.school_id = $1 and s.name = '2025/2026' and t.ordinal = 3`, [school]);
  for (const arm of arms.keys()) await runClass(past, { arm, until: "published" });
  // Dates as they would have been: approved and published at the end of that term.
  await c.query("alter table report_card_versions disable trigger report_card_versions_immutable");
  await c.query(
    `update report_card_versions v set published_at = '2026-07-24 15:00+01'
     from report_cards rc where rc.id = v.report_card_id and rc.term_id = $1`, [past]);
  await c.query("alter table report_card_versions enable trigger report_card_versions_immutable");
  await c.query(
    `update class_result_batches set submitted_at = '2026-07-20 14:00+01', approved_at = '2026-07-23 11:00+01',
            published_at = '2026-07-24 15:00+01' where term_id = $1`, [past]);
  await c.query("update report_cards set published_at = '2026-07-24 15:00+01' where term_id = $1", [past]);
  await c.query(
    `update result_events e set created_at = case e.action when 'published' then timestamptz '2026-07-24 15:00+01'
       when 'approved' then timestamptz '2026-07-23 11:00+01' when 'submitted' then timestamptz '2026-07-20 14:00+01'
       else timestamptz '2026-07-17 10:00+01' end
     from class_result_batches b where b.id = e.batch_id and b.term_id = $1`, [past]);

  // ---- This term ------------------------------------------------------------
  const cur = await val<number>(c, "select id from terms where school_id = $1 and status = 'active'", [school]);
  await runClass(cur, { arm: "Nursery 1 A", until: "open" });
  await runClass(cur, { arm: "Nursery 2 A", until: "published" });
  await runClass(cur, { arm: "Primary 4 A", until: "published" });
  await runClass(cur, { arm: "Primary 5 A", until: "approved" });
  await runClass(cur, { arm: "SS 1 A", until: "submitted" });
  await runClass(cur, { arm: "JSS 1 A", until: "sheets", sheetStage: (code) => (code === "MTH" ? "submitted" : "accepted") });
  await runClass(cur, {
    arm: "JSS 1 B", until: "sheets",
    sheetStage: (code) => (code === "ENG" ? "draft-half" : code === "MTH" ? null : "accepted"),
  });

  await c.query("select set_config('app.user_id', '', false), set_config('app.school_id', '', false)");
}
