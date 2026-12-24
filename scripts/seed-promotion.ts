/**
 * Phase 7 demo data: promotion rules for every school, and Greenfield's
 * promotion record for 2025/2026, which moved the school into 2026/2027 on
 * 14 September 2026.
 *
 * The 2025/2026 decisions match the classes students are in now:
 *   - everyone in Nursery 1 to SS 2 was promoted (nursery automatically, the
 *     rest on their third-term results, the only term of 2025/2026 in Termly);
 *   - Ebuka Okoro scored 33 in English, so the system suggested he repeat
 *     Primary 4; the principal promoted him on trial, with a note;
 *   - Blessing Okonkwo graduated from SS 3.
 *
 * The current session (2026/2027) is in its first term, so its promotion list
 * opens in the third term (from 26 April 2027).
 *
 * Runs as the owner inside seed.ts's transaction. The suggestions use the same
 * rule as app.prepare_promotions.
 */
import type { Client } from "pg";
import { demo, lit } from "./demo-config";

const TRIAL_NOTE = "Promoted on trial: holiday English lessons agreed with his parents; review at mid-term";

export async function seedPromotion(c: Client, schools: { GMS: number; CVA?: number }, users: Map<string, number>) {
  for (const s of [schools.GMS, schools.CVA].filter((x): x is number => !!x)) await c.query("select app.ensure_promotion_rules($1)", [s]);

  const school = schools.GMS;
  const principal = users.get("principal@greenfield.example")!;
  const sess = async (name: string) =>
    (await c.query("select id, starts_on, ends_on from academic_sessions where school_id = $1 and name = $2", [school, name])).rows[0];
  const from = await sess("2025/2026");
  const to = await sess("2026/2027");

  // Every 2025/2026 class place, with its result basis and where the student went.
  const { rows } = await c.query(
    `select e.id as enrollment_id, e.student_id, e.class_arm_id, c.name || ' ' || a.name as label, c.level, c.is_terminal,
            st.status as student_status, st.first_name || ' ' || st.last_name as name,
            r.method, r.min_average, r.pass_mark,
            (select round(avg(str.average), 2) from student_term_reports str join class_result_batches b on b.id = str.batch_id
               join terms t on t.id = b.term_id
              where t.session_id = $2 and b.status = 'published' and str.student_id = e.student_id and str.average is not null) as average,
            (select count(*) from student_term_reports str join class_result_batches b on b.id = str.batch_id
               join terms t on t.id = b.term_id
              where t.session_id = $2 and b.status = 'published' and str.student_id = e.student_id and str.average is not null)::int as terms,
            (select json_agg(json_build_object('name', sj.name, 'total',
                    (select round(avg(sr.total), 1) from subject_results sr join score_sheets sh on sh.id = sr.sheet_id
                       join class_result_batches b on b.id = sh.batch_id join terms t on t.id = b.term_id
                      where t.session_id = $2 and b.status = 'published' and sh.subject_id = sj.id and sr.student_id = e.student_id))
                    order by sj.name)
               from promotion_rule_subjects ps join subjects sj on sj.id = ps.subject_id where ps.rule_id = r.id) as subjects,
            ne.class_arm_id as to_arm, nc.name || ' ' || na.name as to_label
     from enrollments e join class_arms a on a.id = e.class_arm_id join classes c on c.id = a.class_id
     join students st on st.id = e.student_id
     join promotion_rules r on r.school_id = e.school_id and r.level = c.level
     left join enrollments ne on ne.student_id = e.student_id and ne.session_id = $3
     left join class_arms na on na.id = ne.class_arm_id left join classes nc on nc.id = na.class_id
     where e.school_id = $1 and e.session_id = $2
     order by c.sort_order, a.name, st.last_name`,
    [school, from.id, to.id],
  );

  type Row = (typeof rows)[number];
  const plan = rows.map((r: Row) => {
    const subjects = r.method === "automatic" ? [] : (r.subjects ?? []) as { name: string; total: string | null }[];
    const failed = subjects.filter((s) => s.total == null || Number(s.total) < Number(r.pass_mark)).map((s) => s.name);
    const level = r.level === "junior_secondary" ? "JSS" : r.level === "senior_secondary" ? "SSS" : r.level[0].toUpperCase() + r.level.slice(1);
    let pass: boolean | null;
    let reason: string;
    if (r.method === "automatic") {
      pass = true;
      reason = `Automatic promotion for ${level}`;
    } else if (r.terms === 0) {
      pass = null;
      reason = "No published results this session: decide from the class teacher's report";
    } else {
      pass = Number(r.average) >= Number(r.min_average) && failed.length === 0;
      reason = `Session average ${Number(r.average).toFixed(2)} (needs ${Number(r.min_average)}, ${r.terms} term${r.terms === 1 ? "" : "s"} published)`;
      if (failed.length) reason += `; below ${Number(r.pass_mark)} in ${failed.join(" and ")}`;
    }
    const suggested = pass === null ? null : pass ? (r.is_terminal ? "graduate" : "promote") : "repeat";
    const graduated = r.student_status === "graduated" && r.to_arm == null;
    const decision = graduated ? "graduate" : "promote";
    const note = decision === suggested ? "" : TRIAL_NOTE;
    if (!graduated && r.to_arm == null) throw new Error(`No 2026/2027 class for ${r.name}`);
    return { r, suggested, reason, decision, note, notes: subjects.map((s) => `${s.name} ${s.total == null ? "no result" : Number(s.total).toFixed(1)}`).join(", ") };
  });

  const count = (d: string) => plan.filter((p) => p.decision === d).length;
  const subjectsCopied = (await c.query("select count(*)::int as n from class_subjects where session_id = $1", [to.id])).rows[0].n;
  const teachersCopied = (await c.query(
    `select (select count(*) from class_teacher_assignments where session_id = $1)
          + (select count(*) from subject_teacher_assignments where session_id = $1) as n`, [to.id])).rows[0].n;
  const roll = await c.query(
    `insert into session_rollovers(school_id, from_session_id, to_session_id, promoted, repeated, graduated, subjects_copied,
                                   teachers_copied, owing_kobo, owing_students, run_by, run_by_name, run_at)
     values ($1,$2,$3,$4,0,$5,$6,$7,0,0,$8,${lit(demo.principalName)},'2026-09-14 07:45:00+01') returning id`,
    [school, from.id, to.id, count("promote"), count("graduate"), subjectsCopied, teachersCopied, principal],
  );
  const rolloverId = roll.rows[0].id;

  for (const [i, p] of plan.entries()) {
    const r = p.r;
    await c.query(
      `insert into promotion_decisions(school_id, session_id, student_id, enrollment_id, from_class_arm_id, from_label, average,
                                       terms_counted, subject_notes, suggested, suggestion_reason, decision, to_class_arm_id, to_label,
                                       note, decided_by, decided_by_name, decided_at, rollover_id, updated_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,${lit(demo.principalName)},$17,$18,$17)`,
      [school, from.id, r.student_id, r.enrollment_id, r.class_arm_id, r.label, r.average, r.terms, p.notes, p.suggested, p.reason,
       p.decision, p.decision === "graduate" ? null : r.to_arm, p.decision === "graduate" ? "" : r.to_label, p.note, principal,
       `2026-07-2${i < 15 ? 2 : 3} 1${i % 6}:${String(10 + i).padStart(2, "0")}:00+01`, rolloverId],
    );
    await c.query("update enrollments set note = $2 where id = $1 and note = ''",
      [r.enrollment_id, p.decision === "graduate" ? "Graduated" : `Promoted to ${r.to_label}`]);
  }
}
