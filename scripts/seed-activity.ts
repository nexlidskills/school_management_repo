/**
 * Demo activity log: one entry for each action the demo data represents
 * (bills issued, payments recorded, results published, payroll approved, ...),
 * with the person and the time stored on those records. In a real school these
 * entries are written by the app as each action happens.
 */
import type { Client } from "pg";

// The role label of a user at a school, as the app records it.
const ROLE = (user: string, school: string) => `(select case m.role when 'school_admin' then coalesce(nullif(m.title, ''), 'School administrator')
  when 'bursar' then 'Bursar / accountant' when 'teacher' then 'Teacher' else 'Parent / guardian' end
  from memberships m where m.user_id = ${user} and m.school_id = ${school} limit 1)`;
const NAIRA = (k: string) => `'₦' || to_char(${k} / 100.0, 'FM999,999,999,990.00')`;
const NAME = (u: string) => `(select full_name from users where id = ${u})`;

const ENTRIES: string[] = [
  // Bills issued, one entry per batch (term, person, day).
  `select i.school_id, i.issued_by, min(i.issued_by_name), ${ROLE("i.issued_by", "i.school_id")}, 'finance.bills_issued', 'term', i.term_id::text,
     'Issued ' || count(*) || ' bills for ' || t.name || ', ' || s.name || ' (' || ${NAIRA("sum(i.total_kobo)")} || ')', min(i.created_at)
   from invoices i join terms t on t.id = i.term_id join academic_sessions s on s.id = t.session_id
   where i.issued_by is not null group by i.school_id, i.issued_by, i.term_id, t.name, s.name, date(i.created_at)`,
  `select p.school_id, p.recorded_by, p.recorded_by_name, ${ROLE("p.recorded_by", "p.school_id")}, 'finance.payment_recorded', 'payment', p.id::text,
     'Recorded ' || p.receipt_no || ': ' || ${NAIRA("p.amount_kobo")} || ' ' || replace(p.method, '_', ' ') || ' from ' || p.payer_name, p.created_at
   from payments p where p.recorded_by is not null`,
  `select r.school_id, r.requested_by, r.requested_by_name, ${ROLE("r.requested_by", "r.school_id")}, 'finance.reversal_requested', 'payment', r.payment_id::text,
     'Requested reversal of ' || p.receipt_no || ': ' || r.reason, r.requested_at
   from payment_reversals r join payments p on p.id = r.payment_id where r.requested_by is not null`,
  `select r.school_id, r.decided_by, r.decided_by_name, ${ROLE("r.decided_by", "r.school_id")}, 'finance.reversal_' || r.status, 'payment', r.payment_id::text,
     initcap(r.status) || ' reversal of ' || p.receipt_no || coalesce(': ' || nullif(r.decision_note, ''), ''), r.decided_at
   from payment_reversals r join payments p on p.id = r.payment_id where r.decided_at is not null and r.decided_by is not null`,
  `select a.school_id, a.requested_by, a.requested_by_name, ${ROLE("a.requested_by", "a.school_id")}, 'finance.adjustment_requested', 'student', a.student_id::text,
     'Requested ' || case when a.kind ~ '^[aeiou]' then 'an ' else 'a ' end || replace(a.kind, '_', ' ') || ' for ' || s.first_name || ' ' || s.last_name || ': ' || a.reason, a.requested_at
   from fee_adjustments a join students s on s.id = a.student_id where a.requested_by is not null`,
  `select a.school_id, a.decided_by, a.decided_by_name, ${ROLE("a.decided_by", "a.school_id")}, 'finance.adjustment_' || a.status, 'student', a.student_id::text,
     initcap(a.status) || ' ' || replace(a.kind, '_', ' ') || ' for ' || s.first_name || ' ' || s.last_name, a.decided_at
   from fee_adjustments a join students s on s.id = a.student_id where a.decided_at is not null and a.decided_by is not null`,
  `select b.school_id, b.approved_by, ${NAME("b.approved_by")}, ${ROLE("b.approved_by", "b.school_id")}, 'results.approved', 'class_result_batch', b.id::text,
     'Approved ' || c.name || ' ' || a.name || ' results, ' || t.name || ' ' || s.name, b.approved_at
   from class_result_batches b join class_arms a on a.id = b.class_arm_id join classes c on c.id = a.class_id
   join terms t on t.id = b.term_id join academic_sessions s on s.id = t.session_id where b.approved_at is not null and b.approved_by is not null`,
  `select b.school_id, b.published_by, ${NAME("b.published_by")}, ${ROLE("b.published_by", "b.school_id")}, 'results.published', 'class_result_batch', b.id::text,
     'Published ' || c.name || ' ' || a.name || ' report cards, ' || t.name || ' ' || s.name, b.published_at
   from class_result_batches b join class_arms a on a.id = b.class_arm_id join classes c on c.id = a.class_id
   join terms t on t.id = b.term_id join academic_sessions s on s.id = t.session_id where b.published_at is not null and b.published_by is not null`,
  `select n.school_id, n.published_by, n.published_by_name, ${ROLE("n.published_by", "n.school_id")}, 'announcement.published', 'announcement', n.id::text,
     'Published announcement: ' || n.title, n.published_at
   from announcements n where n.published_at is not null and n.published_by is not null`,
  `select r.school_id, r.prepared_by, r.prepared_by_name, ${ROLE("r.prepared_by", "r.school_id")}, 'payroll.prepared', 'payroll_run', r.id::text,
     'Prepared ' || r.run_no || ' for ' || r.staff_count || ' staff (' || ${NAIRA("r.net_kobo")} || ' net)', r.prepared_at
   from payroll_runs r where r.prepared_by is not null`,
  `select r.school_id, r.approved_by, r.approved_by_name, ${ROLE("r.approved_by", "r.school_id")}, 'payroll.approved', 'payroll_run', r.id::text,
     'Approved ' || r.run_no, r.approved_at
   from payroll_runs r where r.approved_at is not null and r.approved_by is not null`,
  `select r.school_id, r.approved_by, r.paid_by_name, ${ROLE("(select u.id from users u join memberships m on m.user_id = u.id and m.school_id = r.school_id where u.full_name = r.paid_by_name limit 1)", "r.school_id")}, 'payroll.paid', 'payroll_run', r.id::text,
     'Marked ' || r.run_no || ' paid (' || coalesce(r.pay_reference, '') || ')', r.paid_at
   from payroll_runs r where r.paid_at is not null`,
  `select e.school_id, e.recorded_by, e.recorded_by_name, ${ROLE("e.recorded_by", "e.school_id")}, 'expense.recorded', 'expense', e.id::text,
     'Recorded ' || e.expense_no || ': ' || e.description || ' (' || ${NAIRA("e.amount_kobo")} || ')', e.created_at
   from expenses e where e.recorded_by is not null and e.source <> 'payroll'`,
  `select h.school_id, h.recorded_by, h.recorded_by_name, ${ROLE("h.recorded_by", "h.school_id")}, 'student.status_changed', 'student', h.student_id::text,
     s.first_name || ' ' || s.last_name || ': ' || h.from_status || ' → ' || h.to_status || coalesce(' (' || nullif(h.reason, '') || ')', ''), h.created_at
   from student_status_history h join students s on s.id = h.student_id where h.recorded_by is not null`,
  `select r.school_id, r.run_by, r.run_by_name, ${ROLE("r.run_by", "r.school_id")}, 'session.rolled_over', 'academic_session', r.to_session_id::text,
     'Moved the school to ' || s.name || ': ' || r.promoted || ' promoted, ' || r.repeated || ' repeating, ' || r.graduated || ' graduated', r.run_at
   from session_rollovers r join academic_sessions s on s.id = r.to_session_id where r.run_by is not null`,
];

/** Writes the entries for every school, or only for one when schoolId is given. */
export async function seedActivity(c: Client, schoolId?: number) {
  let n = 0;
  for (const q of ENTRIES) {
    const r = await c.query(
      `insert into audit_logs(school_id, actor_user_id, actor_name, actor_role, action, entity_type, entity_id, summary, created_at)
       select * from (${q}) e where $1::bigint is null or e.school_id = $1`, [schoolId ?? null]);
    n += r.rowCount ?? 0;
  }
  return n;
}
