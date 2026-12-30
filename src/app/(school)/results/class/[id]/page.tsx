import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext, rows } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";
import { studentName } from "@/lib/school";
import { batchById, EVENT_LABELS, fmtScore, ordinal, resultStudents } from "@/lib/results";
import { ActionForm } from "@/components/action-form";
import { Empty, Notice, PageHeader, Section, formatDateTime } from "@/components/ui";
import { classStep, startScoreSheet } from "@/app/actions/results";
import { BackLink, BatchChip, ResultsTabs, SheetChip } from "../../tabs";
import { ReportCardsBar, TickAll } from "./report-cards-bar";

export const metadata: Metadata = { title: "Class results" };

type SubjectRow = {
  subject_id: number; name: string; code: string; is_core: boolean; teacher: string | null; sheet_id: number | null;
  status: string | null; class_average: string | null; highest: string | null; lowest: string | null; entered: number;
};

const DONE: Record<string, string> = {
  submit: "Submitted to the principal for approval. Scores and comments are now locked.",
  approve: "Results approved. Publish them when you are ready for parents to see the report cards.",
  publish: "Report cards published. Parents can now see them.",
  returned: "Sent back to the class teacher with your reason.",
  reopened: "Results reopened. The published report cards are kept and hidden from parents until you publish again.",
};

export default async function ClassResultsPage({ params, searchParams }: PageProps<"/results/class/[id]">) {
  const me = await requireSchoolUser();
  if (!roleCan(me.membership.role, "scores.enter")) redirect("/dashboard");
  await requireFeature(me, "results");
  const id = parseId((await params).id);
  if (!id) notFound();
  const done = DONE[String((await searchParams).done ?? "")];
  const isAdmin = me.membership.role === "school_admin";

  const data = await withContext(contextOf(me), async (tx) => {
    const b = await batchById(tx, id);
    if (!b) return null;
    const subjects = b.uses_scores ? await rows<SubjectRow>(tx, sql`
      select sub.id as subject_id, sub.name, sub.code, cs.is_core,
             (select d.display_name from subject_teacher_assignments sa join app.staff_directory() d on d.staff_id = sa.staff_id
               where sa.class_arm_id = ${b.class_arm_id} and sa.session_id = ${b.session_id} and sa.subject_id = sub.id) as teacher,
             sh.id as sheet_id, sh.status, sh.class_average, sh.highest, sh.lowest,
             (select count(distinct x.student_id)::int from scores x where x.sheet_id = sh.id) as entered
      from class_subjects cs join subjects sub on sub.id = cs.subject_id
      left join score_sheets sh on sh.batch_id = ${b.id} and sh.subject_id = sub.id
      where cs.class_id = ${b.class_id} and cs.session_id = ${b.session_id}
      order by cs.is_core desc, sub.name`) : [];
    const students = await resultStudents(tx, b.term_id, b.class_arm_id);
    const reports = await rows<{ student_id: number; total: string | null; average: string | null; position: number | null; subjects_taken: number | null; has_ct: boolean }>(tx, sql`
      select student_id, total, average, position, subjects_taken, length(trim(class_teacher_comment)) > 0 as has_ct
      from student_term_reports where batch_id = ${b.id}`);
    const totals = await rows<{ student_id: number; subject_id: number; total: string; grade: string }>(tx, sql`
      select sr.student_id, sh.subject_id, sr.total, sr.grade from subject_results sr join score_sheets sh on sh.id = sr.sheet_id
      where sh.batch_id = ${b.id} and sh.status = 'accepted'`);
    const cards = await rows<{ id: number; student_id: number; latest_version: number; withdrawn: boolean }>(tx, sql`
      select id, student_id, latest_version, withdrawn from report_cards where batch_id = ${b.id}`);
    const events = await rows<{ id: number; action: string; note: string; actor_name: string; created_at: string; subject: string | null }>(tx, sql`
      select e.id, e.action, e.note, e.actor_name, e.created_at, sub.name as subject
      from result_events e left join score_sheets sh on sh.id = e.sheet_id left join subjects sub on sub.id = sh.subject_id
      where e.batch_id = ${b.id} and e.action <> 'sheet_opened' order by e.created_at desc, e.id desc limit 40`);
    return { b, subjects, students, reports, totals, cards, events };
  });
  if (!data) notFound();
  const { b, subjects, students, reports, totals, cards, events } = data;
  const canManage = isAdmin || b.is_class_teacher;
  const reportOf = (sid: number) => reports.find((r) => r.student_id === sid);
  const taken = subjects.filter((s) => s.status === "accepted");
  const missingComments = reports.filter((r) => !r.has_ct).length;
  // Published report cards that can be printed (not withdrawn while results are reopened).
  const printable = cards.filter((c) => !c.withdrawn).length;

  return (
    <>
      <BackLink href={`/results?term=${b.term_id}`}>All classes</BackLink>
      <PageHeader
        title={`${b.label} results`}
        intro={<>{b.term_name}, {b.session} · Class teacher: {b.class_teacher ?? "none"} · <BatchChip status={b.status} /></>}
      />
      <ResultsTabs current="" role={me.membership.role} term={b.term_id} />

      {done ? <Notice tone="ok">{done}</Notice> : null}
      {b.status === "in_progress" && b.last_note ? (
        <Notice tone="warn">{b.times_reopened ? "Reopened" : "Sent back"} by the principal: {b.last_note}</Notice>
      ) : null}

      {/* ---- Workflow ---- */}
      <Section title="Progress">
        <ol className="mb-4 flex flex-wrap gap-2 text-sm">
          {[["in_progress", "1. Scores and comments"], ["submitted", "2. Principal's approval"], ["approved", "3. Approved"], ["published", "4. Published"]].map(([k, l]) => (
            <li key={k} className={`rounded-full border px-3 py-1 ${b.status === k ? "border-teal bg-ok-bg font-semibold text-teal" : "border-rule text-muted"}`}>{l}</li>
          ))}
        </ol>
        {b.status === "in_progress" ? (
          b.problem ? <Notice>Before this class can be submitted for approval: {b.problem}.</Notice>
            : canManage ? (
              <ActionForm action={classStep} submit="Submit to the principal for approval" className="flex flex-wrap gap-3" confirm="Submit these results for approval? Scores and comments will be locked.">
                <input type="hidden" name="batch_id" value={b.id} /><input type="hidden" name="step" value="submit" />
              </ActionForm>
            ) : <Notice tone="ok">Every subject is accepted. The class teacher can now submit the class.</Notice>
        ) : null}
        {b.status === "submitted" ? (
          isAdmin ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <p className="mb-2 text-sm">Submitted {formatDateTime(b.submitted_at)}. Check the broadsheet and comments, then approve.</p>
                <ActionForm action={classStep} submit="Approve results" className="flex flex-wrap gap-3">
                  <input type="hidden" name="batch_id" value={b.id} /><input type="hidden" name="step" value="approve" />
                </ActionForm>
              </div>
              <ReturnForm batchId={b.id} label="Send back to the class teacher" />
            </div>
          ) : <Notice>Submitted {formatDateTime(b.submitted_at)}. Waiting for the principal&apos;s approval.</Notice>
        ) : null}
        {b.status === "approved" ? (
          isAdmin ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <p className="mb-2 text-sm">Approved {formatDateTime(b.approved_at)}. Publishing issues a report card to each student&apos;s parents.</p>
                <ActionForm action={classStep} submit="Publish report cards" className="flex flex-wrap gap-3" confirm="Publish report cards for this class? Parents will be able to see them.">
                  <input type="hidden" name="batch_id" value={b.id} /><input type="hidden" name="step" value="publish" />
                </ActionForm>
              </div>
              <ReturnForm batchId={b.id} label="Send back to the class teacher" />
            </div>
          ) : <Notice tone="ok">Approved {formatDateTime(b.approved_at)}. The principal will publish the report cards.</Notice>
        ) : null}
        {b.status === "published" ? (
          <>
            <Notice tone="ok">Published {formatDateTime(b.published_at)}. Report cards are below: print or download one student, several, or the whole class.</Notice>
            {isAdmin ? <ReturnForm batchId={b.id} label="Reopen these results" hint="The published report cards are kept as they are and hidden from parents until you publish again (as a new version)." /> : null}
          </>
        ) : null}
        {canManage ? (
          <p className="mt-3">
            <Link href={`/results/class/${b.id}/comments`} className="btn btn-ghost btn-sm">
              {b.status === "in_progress" ? "Comments and ratings" : "View comments and ratings"}
            </Link>
            {b.status === "in_progress" && missingComments ? <span className="ml-2 text-sm text-muted">{missingComments} student(s) still need a comment</span> : null}
          </p>
        ) : null}
        <p className="mt-3 text-sm text-muted">
          Assessment: {b.scheme_name}; grading: {b.grading_name}{b.show_positions ? "; positions shown" : "; positions not shown"}.
          These were fixed for this term when its results started.
        </p>
      </Section>

      {/* ---- Subjects ---- */}
      {b.uses_scores ? (
        <Section title="Subjects">
          <div className="tbl-wrap max-w-full overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Subject</th><th>Teacher</th><th>Score sheet</th><th className="text-right">Scored</th><th className="text-right">Average</th><th className="text-right">Highest</th><th className="text-right">Lowest</th><th></th></tr></thead>
              <tbody>
                {subjects.map((s) => (
                  <tr key={s.subject_id}>
                    <td><b>{s.name}</b>{s.is_core ? null : <span className="ml-1 text-sm text-muted">(optional)</span>}</td>
                    <td>{s.teacher ?? <span className="text-muted">none</span>}</td>
                    <td><SheetChip status={s.status} /></td>
                    <td className="text-right tabular-nums">{s.sheet_id ? `${s.entered} of ${students.length}` : ""}</td>
                    <td className="text-right tabular-nums">{fmtScore(s.class_average, 2)}</td>
                    <td className="text-right tabular-nums">{fmtScore(s.highest)}</td>
                    <td className="text-right tabular-nums">{fmtScore(s.lowest)}</td>
                    <td className="whitespace-nowrap text-right">
                      {s.sheet_id ? <Link href={`/results/sheet/${s.sheet_id}`} className={`btn btn-sm ${s.status === "submitted" && canManage ? "" : "btn-ghost"}`}>{s.status === "submitted" && canManage ? "Review" : "Open"}</Link>
                        : b.status === "in_progress" && canManage ? (
                          <ActionForm action={startScoreSheet} submit="Start" inline buttonClass="btn btn-sm btn-ghost">
                            <input type="hidden" name="term_id" value={b.term_id} /><input type="hidden" name="arm_id" value={b.class_arm_id} />
                            <input type="hidden" name="subject_id" value={s.subject_id} />
                          </ActionForm>
                        ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      ) : null}

      {/* ---- Broadsheet ---- */}
      {canManage ? (
        <Section title={b.uses_scores ? "Broadsheet" : "Students"}>
          {printable ? <ReportCardsBar batchId={b.id} total={printable} /> : null}
          {students.length === 0 ? <Empty>No students in this class for the term.</Empty> : (
            <div className="tbl-wrap max-w-full overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    {printable ? <th className="w-8"><TickAll batchId={b.id} /></th> : null}
                    <th>Student</th>
                    {b.uses_scores ? taken.map((s) => <th key={s.subject_id} className="text-right" title={s.name}>{s.code}</th>) : null}
                    {b.uses_scores ? <><th className="text-right">Total</th><th className="text-right">Average</th>{b.show_positions ? <th className="text-right">Position</th> : null}</> : null}
                    <th>Comment</th>
                    {cards.length ? <th>Report card</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {students.map((st) => {
                    const r = reportOf(st.id);
                    const card = cards.find((c) => c.student_id === st.id);
                    return (
                      <tr key={st.id}>
                        {printable ? (
                          <td>{card && !card.withdrawn ? <input type="checkbox" name="s" value={st.id} form={`cards-${b.id}`}
                            aria-label={`Tick ${studentName(st)}`} className="size-4 accent-teal" /> : null}</td>
                        ) : null}
                        <td className="whitespace-nowrap"><Link href={`/students/${st.id}`} className="font-semibold text-teal underline">{studentName(st)}</Link><br /><span className="text-sm text-muted">{st.admission_no}</span></td>
                        {b.uses_scores ? taken.map((s) => {
                          const t = totals.find((x) => x.student_id === st.id && x.subject_id === s.subject_id);
                          return <td key={s.subject_id} className="text-right tabular-nums">{t ? <>{fmtScore(t.total)}<span className="ml-1 text-xs text-muted">{t.grade}</span></> : <span className="text-muted">—</span>}</td>;
                        }) : null}
                        {b.uses_scores ? (
                          <>
                            <td className="text-right tabular-nums">{fmtScore(r?.total)}</td>
                            <td className="text-right tabular-nums">{fmtScore(r?.average, 2)}</td>
                            {b.show_positions ? <td className="text-right tabular-nums">{ordinal(r?.position)}</td> : null}
                          </>
                        ) : null}
                        <td>{r?.has_ct ? <span className="chip chip-ok">Written</span> : <span className="chip">Not yet</span>}</td>
                        {cards.length ? (
                          <td className="whitespace-nowrap">
                            {card ? <Link href={`/results/report/${card.id}`} className="text-teal underline">View{card.latest_version > 1 ? ` (v${card.latest_version})` : ""}</Link> : null}
                            {card?.withdrawn ? <span className="chip chip-bad ml-2">Withdrawn</span> : null}
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {b.uses_scores ? <p className="mt-2 text-sm text-muted">Totals include accepted subjects only. Position is by average; equal averages share a position (1, 2, 2, 4).</p> : null}
        </Section>
      ) : null}

      <Section title="History">
        {events.length === 0 ? <Empty>Nothing has happened yet.</Empty> : (
          <ul className="grid gap-2 text-sm">
            {events.map((e) => (
              <li key={e.id} className="border-b border-rule pb-2">
                <b>{EVENT_LABELS[e.action] ?? e.action}</b>{e.subject ? ` · ${e.subject}` : ""}
                <span className="text-muted"> · {e.actor_name || "System"} · {formatDateTime(e.created_at)}</span>
                {e.note ? <span className="block text-muted">“{e.note}”</span> : null}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

function ReturnForm({ batchId, label, hint }: { batchId: number; label: string; hint?: string }) {
  return (
    <div>
      <ActionForm action={classStep} submit={label} buttonClass="btn btn-danger" className="grid gap-2"
        confirm={`${label}? The class teacher will be able to change scores and comments again.`}>
        <input type="hidden" name="batch_id" value={batchId} /><input type="hidden" name="step" value="reopen" />
        <div>
          <label htmlFor={`reason-${batchId}`} className="label">Reason (kept in the history)</label>
          <input id={`reason-${batchId}`} name="reason" required minLength={5} maxLength={300} className="input" placeholder="e.g. Mathematics scores for two students need correcting" />
        </div>
      </ActionForm>
      {hint ? <p className="mt-1 text-sm text-muted">{hint}</p> : null}
    </div>
  );
}
