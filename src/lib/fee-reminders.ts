import "server-only";
import { sql } from "drizzle-orm";
import { one, rows, type Tx } from "@/lib/db";

/**
 * Current pupils with an unpaid balance on their issued bills, for one term
 * (or all terms when termId is null), optionally only bills printed with one
 * class. The same rule as the "Outstanding fees (debtors)" report.
 */
export async function owingStudents(tx: Tx, termId: number | null, classLabel: string | null) {
  return rows<{ id: number; owing: number }>(tx, sql`
    select s.id, sum(i.total_kobo - i.paid_kobo)::bigint as owing
    from invoices i join students s on s.id = i.student_id
    where i.status = 'issued' and i.paid_kobo < i.total_kobo and s.status = 'active'
      and (${termId}::bigint is null or i.term_id = ${termId}::bigint)
      and (${classLabel}::text is null or i.class_label = ${classLabel}::text)
    group by s.id`);
}

/** How many of those pupils' parents can be reached in Termly (they have a parent sign-in). */
export async function reachableParents(tx: Tx, studentIds: number[]) {
  const r = await one<{ parents: number; pupils: number }>(tx, sql`
    select count(distinct g.user_id)::int as parents, count(distinct sg.student_id)::int as pupils
    from student_guardians sg
    join guardians g on g.id = sg.guardian_id and g.user_id is not null
    join memberships m on m.user_id = g.user_id and m.school_id = g.school_id and m.role = 'parent' and m.status = 'active'
    where sg.student_id = any (array(select (jsonb_array_elements_text(${JSON.stringify(studentIds)}::jsonb))::bigint))`);
  return { parents: r?.parents ?? 0, pupils: r?.pupils ?? 0 };
}

/** The suggested reminder. It names no amount: each parent sees their own child's balance in Termly. */
export function reminderText(school: string, period: string | null, sender: string) {
  return {
    title: "School fees reminder",
    body: [
      "Dear parent,",
      "",
      period ? `This is a friendly reminder that your child's school fees for ${period} have not been fully paid.` : "This is a friendly reminder that your child's school fees have not been fully paid.",
      "",
      "You can see the amount still to pay, and the full bill, in Termly under My children.",
      "",
      "Please pay as soon as you can. If you would like to talk about how to pay, please contact the school office.",
      "",
      "Thank you.",
      `${sender}, ${school}`,
    ].join("\n"),
  };
}
