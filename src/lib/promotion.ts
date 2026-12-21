import "server-only";
import { sql } from "drizzle-orm";
import { one, rows, type Tx } from "@/lib/db";

// All queries run under Row-Level Security: administrators see every
// promotion record; a class teacher sees only the lists of arms they are
// class teacher of; nobody else sees any.

export const OUTCOMES: Record<string, { label: string; chip: string }> = {
  promote: { label: "Promote", chip: "chip-ok" },
  repeat: { label: "Repeat", chip: "chip-bad" },
  graduate: { label: "Graduate", chip: "chip-ok" },
};

export const LEVEL_NAMES: Record<string, string> = {
  nursery: "Nursery", primary: "Primary", junior_secondary: "Junior secondary (JSS)", senior_secondary: "Senior secondary (SSS)",
};

export type SessionRow = {
  id: number; name: string; status: string; starts_on: string; ends_on: string;
  t3_id: number; t3_starts: string; t3_status: string;
  rollover_id: number | null; decisions: number;
};

/** Every session, newest first, with its third term and whether it has moved on. */
export async function promotionSessions(tx: Tx) {
  return rows<SessionRow>(tx, sql`
    select s.id, s.name, s.status, s.starts_on, s.ends_on, t.id as t3_id, t.starts_on as t3_starts, t.status as t3_status,
           r.id as rollover_id, (select count(*)::int from promotion_decisions d where d.session_id = s.id) as decisions
    from academic_sessions s join terms t on t.session_id = s.id and t.ordinal = 3
    left join session_rollovers r on r.from_session_id = s.id
    order by s.starts_on desc`);
}

/** The session students are in now: the active one, else the latest that has not moved on. */
export function currentPromotionSession(list: SessionRow[]) {
  return list.find((s) => s.status === "active") ?? list.find((s) => !s.rollover_id && s.status !== "planned") ?? list[0] ?? null;
}

export type RolloverRow = {
  id: number; from_name: string; to_name: string; to_session_id: number; promoted: number; repeated: number; graduated: number;
  subjects_copied: number; teachers_copied: number; owing_kobo: number; owing_students: number; run_by_name: string; run_at: string;
};

export async function rolloverFrom(tx: Tx, sessionId: number) {
  return one<RolloverRow>(tx, sql`
    select r.id, f.name as from_name, t.name as to_name, r.to_session_id, r.promoted, r.repeated, r.graduated, r.subjects_copied,
           r.teachers_copied, r.owing_kobo, r.owing_students, r.run_by_name, r.run_at
    from session_rollovers r join academic_sessions f on f.id = r.from_session_id join academic_sessions t on t.id = r.to_session_id
    where r.from_session_id = ${sessionId}`);
}

export type DecisionRow = {
  id: number; session_id: number; student_id: number; student: string; admission_no: string; from_class_arm_id: number;
  from_label: string; class_id: number; class_name: string; is_terminal: boolean; next_class_id: number | null; next_class: string | null;
  average: string | null; terms_counted: number; subject_notes: string; suggested: string | null; suggestion_reason: string;
  decision: string | null; to_class_arm_id: number | null; to_label: string; note: string; decided_by_name: string;
  decided_at: string | null; rollover_id: number | null; student_status: string; suggested_arm: number | null;
};

const DECISION_COLS = sql`d.id, d.session_id, d.student_id, s.first_name || ' ' || s.last_name as student, s.admission_no,
  d.from_class_arm_id, d.from_label, c.id as class_id, c.name as class_name, c.is_terminal, c.next_class_id, nc.name as next_class,
  d.average, d.terms_counted, d.subject_notes, d.suggested, d.suggestion_reason, d.decision, d.to_class_arm_id, d.to_label, d.note,
  d.decided_by_name, d.decided_at, d.rollover_id, s.status as student_status,
  app.default_target_arm(d.from_class_arm_id, d.suggested) as suggested_arm`;
const DECISION_FROM = sql`promotion_decisions d join students s on s.id = d.student_id
  join class_arms a on a.id = d.from_class_arm_id join classes c on c.id = a.class_id
  left join classes nc on nc.id = c.next_class_id`;

export async function sessionDecisions(tx: Tx, sessionId: number) {
  return rows<DecisionRow>(tx, sql`select ${DECISION_COLS} from ${DECISION_FROM}
    where d.session_id = ${sessionId} order by c.sort_order, a.name, s.last_name, s.first_name`);
}

export async function decisionById(tx: Tx, id: number) {
  return one<DecisionRow>(tx, sql`select ${DECISION_COLS} from ${DECISION_FROM} where d.id = ${id}`);
}

/** Students in a class this session who are not on the promotion list (new since it was prepared, or never prepared). */
export async function unlisted(tx: Tx, sessionId: number) {
  return one<{ n: number }>(tx, sql`
    select count(*)::int as n from enrollments e
    where e.session_id = ${sessionId} and e.status = 'active'
      and not exists (select 1 from promotion_decisions d where d.enrollment_id = e.id)`);
}

export type ArmOption = { id: number; label: string; class_id: number };

/** Active arms of a class, for choosing where a student goes. */
export async function classArms(tx: Tx, classIds: number[]) {
  if (!classIds.length) return [];
  return rows<ArmOption>(tx, sql`
    select a.id, c.name || ' ' || a.name as label, c.id as class_id from class_arms a join classes c on c.id = a.class_id
    where a.status = 'active' and c.id::text = any (string_to_array(${classIds.join(",")}, ','))
    order by c.sort_order, a.name`);
}

/** The session that follows (2027/2028 after 2026/2027), if it has been created. */
export async function followingSession(tx: Tx, name: string) {
  const second = name.split("/")[1];
  return one<{ id: number; name: string; status: string; starts_on: string }>(tx, sql`
    select id, name, status, starts_on from academic_sessions where split_part(name, '/', 1) = ${second}`);
}

/** Unpaid on a session's bills (administrators and the bursar can see bills). */
export async function sessionOwing(tx: Tx, sessionId: number) {
  return one<{ owing: number; students: number }>(tx, sql`
    select coalesce(sum(i.total_kobo - i.paid_kobo), 0)::bigint as owing,
           count(distinct i.student_id) filter (where i.total_kobo > i.paid_kobo)::int as students
    from invoices i join terms t on t.id = i.term_id where t.session_id = ${sessionId} and i.status = 'issued'`);
}

export type RuleRow = {
  id: number; level: string; method: string; min_average: string; pass_mark: string; updated_at: string; subject_ids: number[];
  subjects: string;
};

export async function promotionRules(tx: Tx) {
  return rows<RuleRow>(tx, sql`
    select r.id, r.level, r.method, r.min_average, r.pass_mark, r.updated_at,
           coalesce(array_agg(ps.subject_id order by sj.name) filter (where ps.id is not null), '{}') as subject_ids,
           coalesce(string_agg(sj.name, ' and ' order by sj.name), '') as subjects
    from promotion_rules r left join promotion_rule_subjects ps on ps.rule_id = r.id left join subjects sj on sj.id = ps.subject_id
    group by r.id
    order by array_position(array['nursery','primary','junior_secondary','senior_secondary'], r.level)`);
}

export async function activeSubjects(tx: Tx) {
  return rows<{ id: number; name: string; code: string }>(tx, sql`select id, name, code from subjects where status = 'active' order by name`);
}

/** Students on the current session's list still waiting for a decision (for the dashboard). */
export async function waitingDecisions(tx: Tx) {
  return one<{ session: string; session_id: number; total: number; waiting: number }>(tx, sql`
    select s.name as session, s.id as session_id, count(d.id)::int as total, count(d.id) filter (where d.decision is null)::int as waiting
    from academic_sessions s join terms t on t.session_id = s.id and t.ordinal = 3 and t.status = 'active'
    left join promotion_decisions d on d.session_id = s.id
    where s.status = 'active' and not exists (select 1 from session_rollovers r where r.from_session_id = s.id)
    group by s.id`);
}
