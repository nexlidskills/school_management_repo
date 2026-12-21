import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext, one, rows } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { parseId } from "@/lib/ids";
import { activeTerm, armStudentsOn, dayProblem, latestSchoolDay, MARK_LABELS, MARK_SHORT, MARKS, myArms, type Mark } from "@/lib/attendance";
import { studentName, todayLagos } from "@/lib/school";
import { ActionForm } from "@/components/action-form";
import { Empty, Notice, PageHeader, formatDate, formatDateTime } from "@/components/ui";
import { saveRegister } from "@/app/actions/attendance";
import { AttendanceTabs, MarkChip } from "../tabs";
import { MarkAll } from "./mark-all";

export const metadata: Metadata = { title: "Class register" };

export default async function RegisterPage({ searchParams }: PageProps<"/attendance/register">) {
  const me = await requireSchoolUser("attendance.view");
  await requireFeature(me, "attendance");
  const sp = await searchParams;
  const armId = parseId(sp.arm);
  if (!armId) notFound();
  const asked = typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : null;

  const data = await withContext(contextOf(me), async (tx) => {
    const term = await activeTerm(tx);
    if (!term) return null;
    const arm = (await myArms(tx, term)).find((a) => a.id === armId);
    if (!arm) return "hidden" as const;   // not an arm this person teaches (or not in this school)
    const date = asked ?? (await latestSchoolDay(tx, term)) ?? todayLagos();
    const problem = await dayProblem(tx, term.id, date);
    const register = await one<{ id: number; taken_by_name: string; created_at: string; updated_at: string }>(tx, sql`
      select id, taken_by_name, created_at, updated_at from attendance_registers where class_arm_id = ${armId} and taken_on = ${date}::date`);
    const students = await armStudentsOn(tx, armId, date);
    const marks = register ? await rows<{ student_id: number; status: Mark; note: string }>(tx, sql`
      select student_id, status, note from attendance_records where register_id = ${register.id}`) : [];
    return { term, arm, date, problem, register, students, marks };
  });

  if (data === "hidden") notFound();
  if (!data) return <><PageHeader title="Class register" /><Empty>There is no current term.</Empty></>;
  const { arm, date, register, students } = data;
  const markOf = (id: number) => data.marks.find((m) => m.student_id === id);
  const editable = arm.can_take && !data.problem;
  const counts = MARKS.map((m) => [m, data.marks.filter((x) => x.status === m).length] as const);

  return (
    <>
      <PageHeader title={`Register: ${arm.label}`} intro={`${formatDate(date)} · ${data.term.name}, ${data.term.session}${arm.class_teacher ? ` · Class teacher: ${arm.class_teacher}` : ""}`} />
      <AttendanceTabs current="/attendance" role={me.membership.role} />

      <form className="mb-4 flex flex-wrap items-end gap-3" method="get">
        <input type="hidden" name="arm" value={arm.id} />
        <div>
          <label htmlFor="date" className="label">Day</label>
          <input id="date" name="date" type="date" defaultValue={date} min={data.term.starts_on} max={data.term.ends_on} className="input" />
        </div>
        <button className="btn btn-ghost">Show</button>
        <Link href={`/attendance?date=${date}`} className="pb-2 text-sm text-teal underline">All classes on this day</Link>
      </form>

      {data.problem ? <Notice tone="warn">{data.problem}.</Notice> : null}
      {register ? (
        <p className="mb-3 text-sm text-muted">
          Taken by <b className="text-ink">{register.taken_by_name}</b>, {formatDateTime(register.created_at)}
          {new Date(register.updated_at).getTime() - new Date(register.created_at).getTime() > 60000 ? ` · last corrected ${formatDateTime(register.updated_at)}` : ""}
          {" · "}{counts.filter(([, n]) => n).map(([m, n]) => `${n} ${MARK_LABELS[m].toLowerCase()}`).join(", ")}
        </p>
      ) : !data.problem ? <Notice tone="warn">The register for this day has not been taken yet.</Notice> : null}
      {!arm.can_take ? <Notice>Only the class teacher or an administrator can take this register. You can view it.</Notice> : null}

      {students.length === 0 ? <Empty>No students were in this class on {formatDate(date)}.</Empty> : editable ? (
        <ActionForm action={saveRegister} submit={register ? "Save corrections" : "Save register"} resetOnSuccess={false} className="grid gap-3">
          <input type="hidden" name="arm_id" value={arm.id} />
          <input type="hidden" name="date" value={date} />
          <div className="flex flex-wrap items-center gap-2">
            <MarkAll />
            <span className="text-sm text-muted">P = present, A = absent, L = late, E = excused (with permission).</span>
          </div>
          <ol className="divide-y divide-rule border-y border-rule">
            {students.map((s, i) => {
              const m = markOf(s.id);
              const current = m?.status ?? "present";
              return (
                <li key={s.id} className="grid gap-2 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,14rem)] sm:items-center">
                  <div><span className="text-muted tabular-nums">{i + 1}.</span> <b>{studentName(s)}</b> <span className="text-sm text-muted">{s.admission_no}</span>
                    {!m && register ? <span className="ml-2 chip chip-wait">not yet marked</span> : null}
                  </div>
                  <fieldset className="flex gap-1" aria-label={`Mark for ${studentName(s)}`}>
                    {MARKS.map((k) => (
                      <label key={k} className="mark-opt" title={MARK_LABELS[k]}>
                        <input type="radio" name={`s_${s.id}`} value={k} defaultChecked={current === k} className="peer sr-only" />
                        <span className={`mark mark-${k}`}>{MARK_SHORT[k]}</span>
                        <span className="sr-only">{MARK_LABELS[k]}</span>
                      </label>
                    ))}
                  </fieldset>
                  <input name={`n_${s.id}`} defaultValue={m?.note ?? ""} maxLength={200} placeholder="Note (optional)" aria-label={`Note for ${studentName(s)}`} className="input min-h-9 py-1 text-sm" />
                </li>
              );
            })}
          </ol>
        </ActionForm>
      ) : (
        <div className="tbl-wrap max-w-full overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>#</th><th>Student</th><th>Mark</th><th>Note</th></tr></thead>
            <tbody>
              {students.map((s, i) => {
                const m = markOf(s.id);
                return (
                  <tr key={s.id}>
                    <td className="tabular-nums text-muted">{i + 1}</td>
                    <td><b>{studentName(s)}</b> <span className="text-sm text-muted">{s.admission_no}</span></td>
                    <td>{m ? <MarkChip mark={m.status} /> : <span className="text-muted">—</span>}</td>
                    <td className="text-sm">{m?.note}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
