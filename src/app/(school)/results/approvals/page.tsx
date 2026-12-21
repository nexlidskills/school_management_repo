import type { Metadata } from "next";
import Link from "next/link";
import { sql } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext, rows } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { chosenResultTerm } from "@/lib/results";
import { Empty, PageHeader, Section, formatDateTime } from "@/components/ui";
import { BatchChip, ResultsTabs, TermPicker } from "../tabs";

export const metadata: Metadata = { title: "Result approvals" };

type Row = {
  id: number; label: string; status: string; class_teacher: string | null; students: number;
  submitted_at: string | null; approved_at: string | null; published_at: string | null; times_reopened: number;
};

/** The principal's queue: results waiting for approval or publication, and those already published. */
export default async function ApprovalsPage({ searchParams }: PageProps<"/results/approvals">) {
  const me = await requireSchoolUser("results.approve");
  await requireFeature(me, "results");
  const sp = await searchParams;
  const data = await withContext(contextOf(me), async (tx) => {
    const { terms, term } = await chosenResultTerm(tx, sp.term);
    if (!term) return null;
    const list = await rows<Row>(tx, sql`
      select b.id, c.name || ' ' || a.name as label, b.status, b.submitted_at, b.approved_at, b.published_at, b.times_reopened,
             (select d.display_name from class_teacher_assignments ct join app.staff_directory() d on d.staff_id = ct.staff_id
               where ct.class_arm_id = a.id and ct.session_id = ${term.session_id}) as class_teacher,
             (select count(*)::int from student_term_reports r where r.batch_id = b.id) as students
      from class_result_batches b join class_arms a on a.id = b.class_arm_id join classes c on c.id = a.class_id
      where b.term_id = ${term.id} and b.status <> 'in_progress'
      order by c.sort_order, a.name`);
    return { terms, term, list };
  });
  if (!data) return <><PageHeader title="Result approvals" /><Empty>No term has started yet.</Empty></>;
  const { term, list } = data;
  const groups: [string, string, Row[]][] = [
    ["submitted", "Waiting for your approval", list.filter((r) => r.status === "submitted")],
    ["approved", "Approved, ready to publish", list.filter((r) => r.status === "approved")],
    ["published", "Published", list.filter((r) => r.status === "published")],
  ];
  return (
    <>
      <PageHeader title="Result approvals" intro={`${term.name}, ${term.session}`} />
      <ResultsTabs current="/results/approvals" role={me.membership.role} term={term.id} />
      <TermPicker terms={data.terms} current={term.id} path="/results/approvals" />
      {groups.map(([key, title, rs]) => (
        <Section key={key} title={`${title} (${rs.length})`}>
          {rs.length === 0 ? <Empty>None.</Empty> : (
            <div className="tbl-wrap max-w-full overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Class</th><th>Class teacher</th><th className="text-right">Students</th><th>Status</th><th>When</th><th></th></tr></thead>
                <tbody>
                  {rs.map((r) => (
                    <tr key={r.id}>
                      <td><b>{r.label}</b></td>
                      <td>{r.class_teacher ?? <span className="text-muted">none</span>}</td>
                      <td className="text-right tabular-nums">{r.students}</td>
                      <td><BatchChip status={r.status} />{r.times_reopened ? <span className="ml-2 text-sm text-muted">reopened {r.times_reopened}×</span> : null}</td>
                      <td className="text-sm">{formatDateTime(key === "submitted" ? r.submitted_at : key === "approved" ? r.approved_at : r.published_at)}</td>
                      <td className="text-right"><Link href={`/results/class/${r.id}`} className={`btn btn-sm ${key === "published" ? "btn-ghost" : ""}`}>{key === "submitted" ? "Review" : key === "approved" ? "Publish" : "Open"}</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      ))}
    </>
  );
}
