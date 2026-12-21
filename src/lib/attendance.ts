import "server-only";
import { sql } from "drizzle-orm";
import { one, rows, type Tx } from "@/lib/db";

export const MARKS = ["present", "absent", "late", "excused"] as const;
export type Mark = (typeof MARKS)[number];
export const MARK_LABELS: Record<Mark, string> = { present: "Present", absent: "Absent", late: "Late", excused: "Excused" };
export const MARK_SHORT: Record<Mark, string> = { present: "P", absent: "A", late: "L", excused: "E" };

export type Counts = { days: number; present: number; absent: number; late: number; excused: number };

/**
 * Attendance % = (Present + Late) / (days marked − Excused), to one decimal.
 * Null when there is nothing to measure yet.
 */
export function attendancePercent(c: Counts): number | null {
  const base = c.days - c.excused;
  if (base <= 0) return null;
  return Math.round(((c.present + c.late) * 1000) / base) / 10;
}

export type TermRow = { id: number; name: string; session_id: number; session: string; starts_on: string; ends_on: string; status: string };

/** The school's current (active) term. Attendance is only recorded in it. */
export async function activeTerm(tx: Tx) {
  return one<TermRow>(tx, sql`
    select t.id, t.name, t.session_id, s.name as session, t.starts_on, t.ends_on, t.status
    from terms t join academic_sessions s on s.id = t.session_id where t.status = 'active'`);
}

/** Every term, newest first, for choosing a summary period. */
export async function allTerms(tx: Tx) {
  return rows<TermRow>(tx, sql`
    select t.id, t.name, t.session_id, s.name as session, t.starts_on, t.ends_on, t.status
    from terms t join academic_sessions s on s.id = t.session_id order by t.starts_on desc`);
}

/** Why a day cannot carry attendance in the term, or null when it can. */
export async function dayProblem(tx: Tx, termId: number, day: string) {
  const r = await one<{ p: string | null }>(tx, sql`
    select app.attendance_day_problem(app.current_school_id(), ${termId}, ${day}::date) as p`);
  return r?.p ?? null;
}

/** The latest day, up to today, on which attendance can be recorded in the term. */
export async function latestSchoolDay(tx: Tx, term: TermRow): Promise<string | null> {
  const r = await one<{ d: string }>(tx, sql`
    select d::date as d from generate_series(least(app.today_lagos(), ${term.ends_on}::date), ${term.starts_on}::date, interval '-1 day') d
    where app.attendance_day_problem(app.current_school_id(), ${term.id}, d::date) is null
    limit 1`);
  return r?.d ?? null;
}

export type MyArm = {
  id: number; label: string; class_name: string; level: string; sort_order: number;
  can_take: boolean; is_class_teacher: boolean; class_teacher: string | null; students: number;
};

/**
 * Arms the signed-in person may see attendance for in the term's session:
 * every arm for administrators; for teachers, the arms they teach.
 * can_take is true for administrators and the arm's class teacher.
 */
export async function myArms(tx: Tx, term: { id: number; session_id: number }) {
  return rows<MyArm>(tx, sql`
    select a.id, c.name || ' ' || a.name as label, c.name as class_name, c.level, c.sort_order,
           app.can_take_register(a.id, ${term.id}) as can_take,
           exists (select 1 from class_teacher_assignments ct where ct.class_arm_id = a.id and ct.session_id = ${term.session_id}
                     and ct.staff_id = app.current_staff_id()) as is_class_teacher,
           (select d.display_name from class_teacher_assignments ct join app.staff_directory() d on d.staff_id = ct.staff_id
             where ct.class_arm_id = a.id and ct.session_id = ${term.session_id}) as class_teacher,
           (select count(*)::int from enrollments e where e.class_arm_id = a.id and e.status = 'active') as students
    from class_arms a join classes c on c.id = a.class_id
    where a.status = 'active' and c.status = 'active' and app.can_view_register(a.id, ${term.id})
    order by c.sort_order, c.name, a.name`);
}

/** Students who were in an arm on a day (the people who belong on that day's register). */
export async function armStudentsOn(tx: Tx, armId: number, day: string) {
  return rows<{ id: number; first_name: string; middle_name: string; last_name: string; admission_no: string; gender: string }>(tx, sql`
    select s.id, s.first_name, s.middle_name, s.last_name, s.admission_no, s.gender
    from enrollments e join students s on s.id = e.student_id
    where e.class_arm_id = ${armId} and e.starts_on <= ${day}::date and (e.ends_on is null or e.ends_on > ${day}::date)
    order by s.last_name, s.first_name`);
}

/** The school's flag threshold (percent). */
export async function flagPercent(tx: Tx) {
  return (await one<{ p: number }>(tx, sql`select attendance_flag_percent as p from schools where id = app.current_school_id()`))?.p ?? 75;
}

export type StudentSummary = Counts & {
  student_id: number; first_name: string; middle_name: string; last_name: string; admission_no: string; arm: string | null;
};

/**
 * Per-student totals between two dates. Limited by Row-Level Security to the
 * students the signed-in person may see; optionally to one arm.
 */
export async function studentSummaries(tx: Tx, from: string, to: string, armId?: number | null) {
  return rows<StudentSummary>(tx, sql`
    select s.id as student_id, s.first_name, s.middle_name, s.last_name, s.admission_no,
           string_agg(distinct c.name || ' ' || a.name, ', ') as arm,
           count(*)::int as days,
           count(*) filter (where r.status = 'present')::int as present,
           count(*) filter (where r.status = 'absent')::int as absent,
           count(*) filter (where r.status = 'late')::int as late,
           count(*) filter (where r.status = 'excused')::int as excused
    from attendance_records r
    join attendance_registers g on g.id = r.register_id
    join students s on s.id = r.student_id
    join class_arms a on a.id = g.class_arm_id join classes c on c.id = a.class_id
    where g.taken_on between ${from}::date and ${to}::date
      and (${armId ?? null}::bigint is null or g.class_arm_id = ${armId ?? null}::bigint)
    group by s.id
    order by s.last_name, s.first_name`);
}
