import "server-only";
import { sql } from "drizzle-orm";
import { one, rows, type Tx } from "@/lib/db";
import { parseId } from "@/lib/ids";
import type { TermRow } from "@/lib/attendance";

export const BATCH_STATUS: Record<string, { label: string; chip: string }> = {
  in_progress: { label: "In progress", chip: "chip-wait" },
  submitted: { label: "Waiting for approval", chip: "chip-wait" },
  approved: { label: "Approved", chip: "chip-ok" },
  published: { label: "Published", chip: "chip-ok" },
};

export const SHEET_STATUS: Record<string, { label: string; chip: string }> = {
  draft: { label: "Draft", chip: "" },
  submitted: { label: "Submitted for review", chip: "chip-wait" },
  returned: { label: "Returned for correction", chip: "chip-bad" },
  accepted: { label: "Accepted", chip: "chip-ok" },
};

export const EVENT_LABELS: Record<string, string> = {
  sheet_opened: "Score sheet started",
  sheet_submitted: "Score sheet submitted",
  sheet_accepted: "Score sheet accepted",
  sheet_returned: "Score sheet returned",
  submitted: "Submitted for approval",
  approved: "Approved",
  returned: "Sent back to the class teacher",
  reopened: "Reopened after publication",
  published: "Published",
};

export const SKILL_RATINGS = ["not_yet", "emerging", "developing", "secure"] as const;
export type SkillRating = (typeof SKILL_RATINGS)[number];
export const SKILL_LABELS: Record<SkillRating, string> = {
  not_yet: "Not yet", emerging: "Emerging", developing: "Developing", secure: "Secure",
};
export const TRAIT_SCALE: Record<number, string> = { 5: "Excellent", 4: "Very good", 3: "Good", 2: "Fair", 1: "Poor" };

/** "1st", "2nd", "3rd", "11th" … */
export function ordinal(n: number | null | undefined): string {
  if (n == null) return "—";
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${s}`;
}

export function fmtScore(v: number | string | null | undefined, dp = 1): string {
  if (v == null || v === "") return "—";
  const n = Number(v);
  return Number.isInteger(n) && dp === 1 ? String(n) : n.toFixed(dp);
}

/** Terms results can be worked on (started or finished), newest first. */
export async function resultTerms(tx: Tx) {
  return rows<TermRow>(tx, sql`
    select t.id, t.name, t.session_id, s.name as session, t.starts_on, t.ends_on, t.status
    from terms t join academic_sessions s on s.id = t.session_id
    where t.status <> 'planned' order by t.starts_on desc`);
}

/** The term asked for in the URL, else the current term, else the latest. */
export async function chosenResultTerm(tx: Tx, raw: unknown) {
  const terms = await resultTerms(tx);
  const id = parseId(raw);
  const term = terms.find((t) => t.id === id) ?? terms.find((t) => t.status === "active") ?? terms[0] ?? null;
  return { terms, term };
}

export type ClassRow = {
  arm_id: number; label: string; level: string; class_teacher: string | null; is_class_teacher: boolean;
  students: number; batch_id: number | null; status: string | null; sheets: number; accepted: number; waiting: number;
  subjects: number; uses_scores: boolean | null;
};

/** Every class the signed-in person may see results for in the term. */
export async function resultClasses(tx: Tx, term: { id: number; session_id: number }) {
  return rows<ClassRow>(tx, sql`
    select a.id as arm_id, c.name || ' ' || a.name as label, c.level,
           (select d.display_name from class_teacher_assignments ct join app.staff_directory() d on d.staff_id = ct.staff_id
             where ct.class_arm_id = a.id and ct.session_id = ${term.session_id}) as class_teacher,
           app.is_class_teacher_for(a.id, ${term.id}) as is_class_teacher,
           (select count(*)::int from app.result_students(${term.id}, a.id)) as students,
           b.id as batch_id, b.status,
           (select count(*)::int from score_sheets s where s.batch_id = b.id) as sheets,
           (select count(*)::int from score_sheets s where s.batch_id = b.id and s.status = 'accepted') as accepted,
           (select count(*)::int from score_sheets s where s.batch_id = b.id and s.status = 'submitted') as waiting,
           (select count(*)::int from class_subjects cs where cs.class_id = c.id and cs.session_id = ${term.session_id}) as subjects,
           f.uses_scores
    from class_arms a join classes c on c.id = a.class_id
    left join class_result_batches b on b.class_arm_id = a.id and b.term_id = ${term.id}
    left join term_result_configs f on f.id = b.config_id
    where c.status = 'active' and (app.is_school_admin() or app.can_view_register(a.id, ${term.id}))
    order by c.sort_order, c.name, a.name`);
}

export type MySheetRow = {
  arm_id: number; label: string; subject_id: number; subject: string; sheet_id: number | null; status: string | null;
  batch_status: string | null; entered: number; students: number; return_reason: string;
};

/** The subjects the signed-in teacher teaches in the term, with their sheets. */
export async function mySubjectSheets(tx: Tx, term: { id: number; session_id: number }) {
  return rows<MySheetRow>(tx, sql`
    select a.id as arm_id, c.name || ' ' || a.name as label, sub.id as subject_id, sub.name as subject,
           sh.id as sheet_id, sh.status, b.status as batch_status, coalesce(sh.return_reason, '') as return_reason,
           (select count(distinct x.student_id)::int from scores x where x.sheet_id = sh.id) as entered,
           (select count(*)::int from app.result_students(${term.id}, a.id)) as students
    from subject_teacher_assignments sa
    join class_arms a on a.id = sa.class_arm_id join classes c on c.id = a.class_id
    join subjects sub on sub.id = sa.subject_id
    left join score_sheets sh on sh.term_id = ${term.id} and sh.class_arm_id = a.id and sh.subject_id = sub.id
    left join class_result_batches b on b.id = sh.batch_id
    where sa.session_id = ${term.session_id} and sa.staff_id = app.current_staff_id()
    order by c.sort_order, a.name, sub.name`);
}

export type BatchRow = {
  id: number; term_id: number; class_arm_id: number; status: string; label: string; level: string; class_id: number;
  term_name: string; session: string; session_id: number; term_status: string; config_id: number;
  scheme_name: string; grading_name: string; grade_bands: { grade: string; min_score: number; remark: string }[];
  uses_scores: boolean; uses_skills: boolean; show_positions: boolean; last_note: string; times_reopened: number;
  submitted_at: string | null; approved_at: string | null; published_at: string | null;
  is_class_teacher: boolean; class_teacher: string | null; problem: string | null;
};

export async function batchById(tx: Tx, id: number) {
  return one<BatchRow>(tx, sql`
    select b.id, b.term_id, b.class_arm_id, b.status, c.name || ' ' || a.name as label, c.level, c.id as class_id,
           t.name as term_name, s.name as session, t.session_id, t.status as term_status, b.config_id,
           f.scheme_name, f.grading_name, f.grade_bands, f.uses_scores, f.uses_skills, f.show_positions,
           b.last_note, b.times_reopened, b.submitted_at, b.approved_at, b.published_at,
           app.is_class_teacher_for(a.id, t.id) as is_class_teacher,
           (select d.display_name from class_teacher_assignments ct join app.staff_directory() d on d.staff_id = ct.staff_id
             where ct.class_arm_id = a.id and ct.session_id = t.session_id) as class_teacher,
           case when b.status = 'in_progress' then app.batch_problem(b.id) end as problem
    from class_result_batches b join class_arms a on a.id = b.class_arm_id join classes c on c.id = a.class_id
    join terms t on t.id = b.term_id join academic_sessions s on s.id = t.session_id
    join term_result_configs f on f.id = b.config_id
    where b.id = ${id}`);
}

export type Component = { id: number; name: string; short_name: string; max_score: number; is_exam: boolean };

export async function termComponents(tx: Tx, configId: number) {
  return rows<Component>(tx, sql`
    select id, name, short_name, max_score, is_exam from term_components where config_id = ${configId} order by sort_order`);
}

export type ResultStudent = { id: number; first_name: string; middle_name: string; last_name: string; admission_no: string; gender: string };

/** Students whose results belong to the class arm for the term. */
export async function resultStudents(tx: Tx, termId: number, armId: number) {
  return rows<ResultStudent>(tx, sql`
    select s.id, s.first_name, s.middle_name, s.last_name, s.admission_no, s.gender
    from app.result_students(${termId}, ${armId}) x join students s on s.id = x
    order by s.last_name, s.first_name`);
}

export type SheetRow = {
  id: number; batch_id: number; term_id: number; class_arm_id: number; subject_id: number; subject: string; status: string;
  batch_status: string; label: string; return_reason: string; submitted_at: string | null; reviewed_at: string | null;
  submitted_by: string | null; reviewed_by: string | null; class_average: string | null; highest: string | null; lowest: string | null;
  can_enter: boolean; can_review: boolean; is_core: boolean; teacher: string | null; config_id: number; show_positions: boolean;
  term_name: string; session: string;
};

export async function sheetById(tx: Tx, id: number) {
  return one<SheetRow>(tx, sql`
    select sh.id, sh.batch_id, sh.term_id, sh.class_arm_id, sh.subject_id, sub.name as subject, sh.status, b.status as batch_status,
           c.name || ' ' || a.name as label, sh.return_reason, sh.submitted_at, sh.reviewed_at,
           (select full_name from users where id = sh.submitted_by) as submitted_by,
           (select full_name from users where id = sh.reviewed_by) as reviewed_by,
           sh.class_average, sh.highest, sh.lowest,
           app.can_enter_scores(sh.id) as can_enter,
           (app.is_school_admin() or app.is_class_teacher_for(sh.class_arm_id, sh.term_id)) as can_review,
           coalesce((select cs.is_core from class_subjects cs where cs.class_id = a.class_id and cs.session_id = t.session_id
                       and cs.subject_id = sh.subject_id), true) as is_core,
           (select d.display_name from subject_teacher_assignments sa join app.staff_directory() d on d.staff_id = sa.staff_id
             where sa.class_arm_id = sh.class_arm_id and sa.session_id = t.session_id and sa.subject_id = sh.subject_id) as teacher,
           b.config_id, f.show_positions, t.name as term_name, s.name as session
    from score_sheets sh join subjects sub on sub.id = sh.subject_id join class_result_batches b on b.id = sh.batch_id
    join term_result_configs f on f.id = b.config_id
    join class_arms a on a.id = sh.class_arm_id join classes c on c.id = a.class_id
    join terms t on t.id = sh.term_id join academic_sessions s on s.id = t.session_id
    where sh.id = ${id}`);
}

/** Scores of a sheet as a map "student:component" → score. */
export async function sheetScores(tx: Tx, sheetId: number) {
  const r = await rows<{ student_id: number; component_id: number; score: string }>(tx, sql`
    select student_id, component_id, score from scores where sheet_id = ${sheetId}`);
  return new Map(r.map((x) => [`${x.student_id}:${x.component_id}`, Number(x.score)]));
}

export async function sheetResults(tx: Tx, sheetId: number) {
  const r = await rows<{ student_id: number; total: string; grade: string; remark: string; position: number | null }>(tx, sql`
    select student_id, total, grade, remark, position from subject_results where sheet_id = ${sheetId}`);
  return new Map(r.map((x) => [x.student_id, x]));
}

export type ReportCardRow = {
  id: number; student_id: number; term_id: number; latest_version: number; withdrawn: boolean; published_at: string;
  term_name: string; session: string; label: string;
};

/** Published report cards for a student, newest term first (RLS limits who sees them). */
export async function studentReportCards(tx: Tx, studentId: number) {
  return rows<ReportCardRow>(tx, sql`
    select rc.id, rc.student_id, rc.term_id, rc.latest_version, rc.withdrawn, rc.published_at,
           t.name as term_name, s.name as session, v.snapshot -> 'class' ->> 'name' as label
    from report_cards rc join terms t on t.id = rc.term_id join academic_sessions s on s.id = t.session_id
    -- The class comes from the published copy: parents cannot read the class's results batch.
    join report_card_versions v on v.report_card_id = rc.id and v.version = rc.latest_version
    where rc.student_id = ${studentId}
    order by t.starts_on desc`);
}

/** The snapshot stored when a report card was published. */
export type Snapshot = {
  school: { name: string; address: string; phone: string; email: string | null; motto: string };
  student: { id: number; name: string; admission_no: string; gender: string; date_of_birth: string | null };
  class: { name: string; level: string; size: number; class_teacher: string | null };
  term: { name: string; session: string; starts_on: string; ends_on: string; next_term_begins_on: string | null };
  assessment: {
    scheme: string; grading: string; grade_bands: { grade: string; min_score: number; remark: string }[];
    show_positions: boolean; uses_scores: boolean; uses_skills: boolean;
    components: { short_name: string; name: string; max: number }[];
  };
  subjects: {
    subject: string; code: string; scores: (number | null)[]; total: number; grade: string; remark: string;
    position: number | null; class_average: number; highest: number; lowest: number;
  }[];
  summary: { subjects_taken: number | null; total: number | null; average: number | null; position: number | null; class_size: number; grade: string | null };
  attendance: { days_marked: number; present: number; absent: number };
  traits: { name: string; kind: string; rating: number }[];
  skills: { domain: string; skill: string; rating: SkillRating }[];
  comments: { class_teacher: string; principal: string };
  approved_by: string | null;
  approved_at: string | null;
};

export type CardVersion = {
  card_id: number; version: number; latest_version: number; withdrawn: boolean; published_at: string;
  published_by: string | null; snapshot: Snapshot; versions: number[];
};

/** One version (default: the latest) of a report card the signed-in person may see. */
export async function reportCardVersion(tx: Tx, cardId: number, version?: number | null) {
  return one<CardVersion>(tx, sql`
    select rc.id as card_id, v.version, rc.latest_version, rc.withdrawn, v.published_at,
           (select full_name from users where id = v.published_by) as published_by, v.snapshot,
           (select array_agg(x.version order by x.version desc) from report_card_versions x where x.report_card_id = rc.id) as versions
    from report_cards rc join report_card_versions v on v.report_card_id = rc.id
    where rc.id = ${cardId} and v.version = coalesce(${version ?? null}::int, rc.latest_version)`);
}
