import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";
import { studentName } from "@/lib/school";
import { batchById, fmtScore, ordinal, resultStudents, sheetById, sheetResults, sheetScores, termComponents } from "@/lib/results";
import { ActionForm } from "@/components/action-form";
import { Notice, PageHeader, Section, Stat, StatRow, formatDateTime } from "@/components/ui";
import { importScores, reviewSheet } from "@/app/actions/results";
import { BackLink, ResultsTabs, SheetChip } from "../../tabs";
import { ScoreGrid } from "./score-grid";

export const metadata: Metadata = { title: "Score sheet" };

const DONE: Record<string, string> = {
  submitted: "Scores submitted to the class teacher for review. They are locked unless the class teacher returns them.",
  accepted: "Subject accepted. Its scores now count on the class broadsheet.",
  returned: "Returned to the subject teacher with your reason.",
};

export default async function SheetPage({ params, searchParams }: PageProps<"/results/sheet/[id]">) {
  const me = await requireSchoolUser();
  if (!roleCan(me.membership.role, "scores.enter")) redirect("/dashboard");
  await requireFeature(me, "results");
  const id = parseId((await params).id);
  if (!id) notFound();
  const done = DONE[String((await searchParams).done ?? "")];

  const data = await withContext(contextOf(me), async (tx) => {
    const sheet = await sheetById(tx, id);
    if (!sheet) return null;
    const batch = await batchById(tx, sheet.batch_id);
    const comps = await termComponents(tx, sheet.config_id);
    const students = await resultStudents(tx, sheet.term_id, sheet.class_arm_id);
    const scores = await sheetScores(tx, sheet.id);
    const results = await sheetResults(tx, sheet.id);
    return { sheet, batch: batch!, comps, students, scores, results };
  });
  if (!data) notFound();
  const { sheet, batch, comps, students, scores, results } = data;
  const editable = sheet.can_enter && (sheet.status === "draft" || sheet.status === "returned") && sheet.batch_status === "in_progress";
  const reviewable = sheet.can_review && sheet.batch_status === "in_progress";
  const backHref = sheet.can_review ? `/results/class/${sheet.batch_id}` : `/results?term=${sheet.term_id}`;

  return (
    <>
      <BackLink href={backHref}>{sheet.can_review ? `${sheet.label} results` : "My subjects"}</BackLink>
      <PageHeader
        title={`${sheet.subject} · ${sheet.label}`}
        intro={<>{sheet.term_name}, {sheet.session} · Subject teacher: {sheet.teacher ?? "none"}{sheet.is_core ? "" : " · elective"} · <SheetChip status={sheet.status} /></>}
        actions={<Link href={`/results/sheet/${sheet.id}/csv`} className="btn btn-ghost btn-sm" prefetch={false}>Download CSV</Link>}
      />
      <ResultsTabs current="" role={me.membership.role} term={sheet.term_id} />

      {done ? <Notice tone="ok">{done}</Notice> : null}
      {sheet.status === "returned" ? <Notice tone="warn">Returned by {sheet.reviewed_by ?? "the class teacher"} ({formatDateTime(sheet.reviewed_at)}): {sheet.return_reason}</Notice> : null}
      {sheet.status === "submitted" ? <p className="mb-3 text-sm text-muted">Submitted by {sheet.submitted_by} on {formatDateTime(sheet.submitted_at)}.</p> : null}
      {sheet.status === "accepted" ? <p className="mb-3 text-sm text-muted">Accepted by {sheet.reviewed_by} on {formatDateTime(sheet.reviewed_at)}.</p> : null}
      {sheet.batch_status !== "in_progress" ? <Notice>This class&apos;s results are {sheet.batch_status === "submitted" ? "with the principal for approval" : sheet.batch_status}, so the scores are locked.</Notice> : null}
      {!sheet.can_enter && (sheet.status === "draft" || sheet.status === "returned") ? <Notice>The subject teacher is still entering these scores.</Notice> : null}

      {sheet.status === "submitted" && reviewable ? (
        <Section title="Review">
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <p className="mb-2 text-sm">Check the scores below. Accepting adds them to the class broadsheet.</p>
              <ActionForm action={reviewSheet} submit={`Accept ${sheet.subject}`} className="flex gap-3">
                <input type="hidden" name="sheet_id" value={sheet.id} /><input type="hidden" name="decision" value="accept" />
              </ActionForm>
            </div>
            <ReturnSheet id={sheet.id} />
          </div>
        </Section>
      ) : null}
      {sheet.status === "accepted" && reviewable ? (
        <details className="mb-6">
          <summary className="cursor-pointer text-sm font-semibold text-teal">Send this subject back for correction</summary>
          <div className="mt-3 max-w-xl"><ReturnSheet id={sheet.id} /></div>
        </details>
      ) : null}

      {sheet.status !== "draft" && sheet.status !== "returned" ? (
        <StatRow>
          <Stat value={results.size} label="Students scored" />
          <Stat value={fmtScore(sheet.class_average, 2)} label="Class average" />
          <Stat value={fmtScore(sheet.highest)} label="Highest" />
          <Stat value={fmtScore(sheet.lowest)} label="Lowest" />
        </StatRow>
      ) : null}

      <Section title="Scores">
        {editable ? (
          <ScoreGrid
            sheetId={sheet.id} subject={sheet.subject}
            students={students.map((s) => ({ id: s.id, name: studentName(s), admission_no: s.admission_no }))}
            comps={comps} initial={Object.fromEntries(scores)} bands={batch.grade_bands.map((b) => ({ grade: b.grade, min_score: Number(b.min_score) }))}
          />
        ) : (
          <div className="tbl-wrap max-w-full overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>#</th><th>Student</th>
                  {comps.map((c) => <th key={c.id} className="text-right" title={c.name}>{c.short_name} <span className="font-normal">/{c.max_score}</span></th>)}
                  <th className="text-right">Total</th><th>Grade</th><th>Remark</th>{sheet.show_positions ? <th className="text-right">Position</th> : null}
                </tr>
              </thead>
              <tbody>
                {students.map((s, i) => {
                  const r = results.get(s.id);
                  return (
                    <tr key={s.id}>
                      <td className="tabular-nums text-muted">{i + 1}</td>
                      <td className="whitespace-nowrap"><b>{studentName(s)}</b> <span className="text-sm text-muted">{s.admission_no}</span></td>
                      {comps.map((c) => <td key={c.id} className="text-right tabular-nums">{fmtScore(scores.get(`${s.id}:${c.id}`))}</td>)}
                      <td className="text-right font-semibold tabular-nums">{r ? fmtScore(r.total) : ""}</td>
                      <td>{r?.grade ?? (sheet.status === "draft" ? "" : <span className="text-sm text-muted">does not take</span>)}</td>
                      <td className="text-sm">{r?.remark}</td>
                      {sheet.show_positions ? <td className="text-right tabular-nums">{r ? ordinal(r.position) : ""}</td> : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {editable ? (
        <Section title="Import from a spreadsheet">
          <p className="mb-3 text-sm text-muted">
            Download the CSV above, fill in the scores in Excel or Google Sheets, save it as CSV and import it here.
            Columns: Admission No, {comps.map((c) => c.short_name).join(", ")}. Empty cells are left as they are.
          </p>
          <ActionForm action={importScores} submit="Import scores" className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="sheet_id" value={sheet.id} />
            <div>
              <label htmlFor="file" className="label">CSV file</label>
              <input id="file" name="file" type="file" accept=".csv,text/csv" required className="input py-2" />
            </div>
          </ActionForm>
        </Section>
      ) : null}
      <p className="text-sm text-muted">Components for this term: {comps.map((c) => `${c.name} (${c.max_score})`).join(", ")}.</p>
    </>
  );
}

function ReturnSheet({ id }: { id: number }) {
  return (
    <ActionForm action={reviewSheet} submit="Return to the subject teacher" buttonClass="btn btn-danger" className="grid gap-2">
      <input type="hidden" name="sheet_id" value={id} /><input type="hidden" name="decision" value="return" />
      <div>
        <label htmlFor={`why-${id}`} className="label">What needs correcting</label>
        <input id={`why-${id}`} name="reason" required minLength={3} maxLength={300} className="input" placeholder="e.g. Exam score for Ngozi looks wrong" />
      </div>
    </ActionForm>
  );
}
