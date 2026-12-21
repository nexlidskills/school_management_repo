import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { roleCan } from "@/lib/permissions";
import { chosenResultTerm, mySubjectSheets, resultClasses, type ClassRow } from "@/lib/results";
import { ActionForm } from "@/components/action-form";
import { Empty, Notice, PageHeader, Section, Stat, StatRow } from "@/components/ui";
import { startClassResults, startScoreSheet } from "@/app/actions/results";
import { BatchChip, ResultsTabs, SheetChip, TermPicker } from "./tabs";

export const metadata: Metadata = { title: "Results" };

function ClassTable({ classes, termId, canStart }: { classes: ClassRow[]; termId: number; canStart: boolean }) {
  return (
    <div className="tbl-wrap max-w-full overflow-x-auto">
      <table className="tbl">
        <thead><tr><th>Class</th><th>Class teacher</th><th className="text-right">Students</th><th>Status</th><th>Subjects</th><th></th></tr></thead>
        <tbody>
          {classes.map((c) => (
            <tr key={c.arm_id}>
              <td className="whitespace-nowrap"><b>{c.label}</b></td>
              <td>{c.class_teacher ?? <span className="text-muted">none</span>}</td>
              <td className="text-right tabular-nums">{c.students}</td>
              <td><BatchChip status={c.status} /></td>
              <td className="text-sm">
                {!c.batch_id ? <span className="text-muted">—</span>
                  : c.uses_scores === false ? <span className="text-muted">Skills report</span>
                  : <>{c.accepted} of {c.subjects} accepted{c.waiting ? <span className="chip chip-wait ml-2">{c.waiting} to review</span> : null}</>}
              </td>
              <td className="whitespace-nowrap text-right">
                {c.batch_id ? <Link href={`/results/class/${c.batch_id}`} className="btn btn-sm btn-ghost">Open</Link>
                  : c.students === 0 ? <span className="text-sm text-muted">No students</span>
                  : canStart || c.is_class_teacher ? (
                    <ActionForm action={startClassResults} submit="Start" inline buttonClass="btn btn-sm">
                      <input type="hidden" name="term_id" value={termId} /><input type="hidden" name="arm_id" value={c.arm_id} />
                    </ActionForm>
                  ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function ResultsPage({ searchParams }: PageProps<"/results">) {
  const me = await requireSchoolUser();
  if (me.membership.role === "parent") redirect("/dashboard#children");
  if (!roleCan(me.membership.role, "scores.enter")) redirect("/dashboard");
  await requireFeature(me, "results");
  const sp = await searchParams;
  const isAdmin = me.membership.role === "school_admin";

  const data = await withContext(contextOf(me), async (tx) => {
    const { terms, term } = await chosenResultTerm(tx, sp.term);
    if (!term) return null;
    const classes = await resultClasses(tx, term);
    const mine = isAdmin ? [] : await mySubjectSheets(tx, term);
    return { terms, term, classes, mine };
  });

  if (!data) {
    return (
      <>
        <PageHeader title="Results" />
        <Empty>No term has started yet. An administrator sets the current term under Classes and subjects.</Empty>
      </>
    );
  }
  const { term, classes, mine } = data;
  const count = (s: string) => classes.filter((c) => c.status === s).length;
  const myClasses = classes.filter((c) => c.is_class_teacher);

  return (
    <>
      <PageHeader title="Results" intro={`${term.name}, ${term.session}${term.status === "closed" ? " (closed term)" : ""}`} />
      <ResultsTabs current="/results" role={me.membership.role} term={term.id} />
      <TermPicker terms={data.terms} current={term.id} path="/results" />

      {isAdmin ? (
        <>
          <StatRow>
            <Stat value={classes.filter((c) => c.batch_id).length} label="Classes started" note={`of ${classes.filter((c) => c.students > 0).length} with students`} />
            <Stat value={count("in_progress")} label="In progress" />
            <Stat value={count("submitted")} label="Waiting for your approval" note={count("submitted") ? <Link href={`/results/approvals?term=${term.id}`} className="underline">Review</Link> : undefined} />
            <Stat value={count("approved")} label="Approved, not published" />
            <Stat value={count("published")} label="Published" />
          </StatRow>
          <Section title="Classes">
            <ClassTable classes={classes} termId={term.id} canStart />
          </Section>
        </>
      ) : (
        <>
          <Section title="My subjects">
            {mine.length === 0 ? <Empty>You are not a subject teacher this session.</Empty> : (
              <div className="tbl-wrap max-w-full overflow-x-auto">
                <table className="tbl">
                  <thead><tr><th>Class</th><th>Subject</th><th>Score sheet</th><th className="text-right">Students scored</th><th></th></tr></thead>
                  <tbody>
                    {mine.map((s) => (
                      <tr key={`${s.arm_id}-${s.subject_id}`}>
                        <td className="whitespace-nowrap"><b>{s.label}</b></td>
                        <td>{s.subject}</td>
                        <td>
                          <SheetChip status={s.status} />
                          {s.status === "returned" && s.return_reason ? <span className="mt-1 block text-sm text-red">{s.return_reason}</span> : null}
                        </td>
                        <td className="text-right tabular-nums">{s.sheet_id ? `${s.entered} of ${s.students}` : ""}</td>
                        <td className="whitespace-nowrap text-right">
                          {s.sheet_id ? (
                            <Link href={`/results/sheet/${s.sheet_id}`} className={`btn btn-sm ${s.status === "draft" || s.status === "returned" ? "" : "btn-ghost"}`}>
                              {(s.status === "draft" || s.status === "returned") && s.batch_status === "in_progress" ? "Enter scores" : "View"}
                            </Link>
                          ) : s.students === 0 ? <span className="text-sm text-muted">No students</span> : (
                            <ActionForm action={startScoreSheet} submit="Enter scores" inline buttonClass="btn btn-sm">
                              <input type="hidden" name="term_id" value={term.id} />
                              <input type="hidden" name="arm_id" value={s.arm_id} />
                              <input type="hidden" name="subject_id" value={s.subject_id} />
                            </ActionForm>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
          <Section title="Classes I am class teacher of">
            {myClasses.length === 0 ? <Empty>You are not a class teacher this session.</Empty> : (
              <>
                {myClasses.some((c) => c.waiting) ? <Notice tone="warn">Some subject teachers have submitted scores for you to review.</Notice> : null}
                <ClassTable classes={myClasses} termId={term.id} canStart={false} />
              </>
            )}
          </Section>
        </>
      )}
      <p className="text-sm text-muted">
        Subject teachers enter and submit scores; the class teacher accepts each subject, writes comments and submits the class;
        the principal approves and publishes. Published report cards cannot be changed: reopening keeps every published version.
      </p>
    </>
  );
}
