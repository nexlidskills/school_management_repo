import type { Metadata } from "next";
import Link from "next/link";
import { sql } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext, rows } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { arms as loadArms, chosenSession, staffDirectory } from "@/lib/academics-data";
import { ActionForm } from "@/components/action-form";
import { Empty, Notice, PageHeader } from "@/components/ui";
import { assignClassTeacher, assignSubjectTeacher } from "@/app/actions/academics";
import { AcademicsTabs } from "../tabs";

export const metadata: Metadata = { title: "Teacher assignments" };

export default async function TeachersPage({ searchParams }: PageProps<"/academics/teachers">) {
  const me = await requireSchoolUser("academics.manage");
  await requireFeature(me, "academics");
  const sp = await searchParams;
  const data = await withContext(contextOf(me), async (tx) => {
    const { list, chosen } = await chosenSession(tx, sp.session);
    if (!chosen) return null;
    const arms = await loadArms(tx, chosen.id);
    const staff = await staffDirectory(tx);
    const classTeachers = await rows<{ class_arm_id: number; staff_id: number }>(tx, sql`
      select class_arm_id, staff_id from class_teacher_assignments where session_id = ${chosen.id}`);
    const subjects = await rows<{ class_id: number; subject_id: number; name: string; is_core: boolean }>(tx, sql`
      select cs.class_id, cs.subject_id, s.name, cs.is_core from class_subjects cs join subjects s on s.id = cs.subject_id
      where cs.session_id = ${chosen.id} order by s.name`);
    const subjectTeachers = await rows<{ class_arm_id: number; subject_id: number; staff_id: number }>(tx, sql`
      select class_arm_id, subject_id, staff_id from subject_teacher_assignments where session_id = ${chosen.id}`);
    return { sessions: list, session: chosen, arms, staff, classTeachers, subjects, subjectTeachers };
  });

  if (!data) {
    return (<><PageHeader title="Classes and subjects" /><AcademicsTabs current="/academics/teachers" /><Empty>Create a session first.</Empty></>);
  }
  const staffOptions = [{ value: "", label: "— not assigned —" }, ...data.staff.map((s) => ({ value: s.staff_id, label: s.display_name }))];
  const unassigned = data.arms.reduce((n, a) =>
    n + data.subjects.filter((s) => s.class_id === a.class_id && !data.subjectTeachers.some((t) => t.class_arm_id === a.id && t.subject_id === s.subject_id)).length, 0);

  return (
    <>
      <PageHeader title="Classes and subjects" intro="The school's calendar, classes, subjects and who teaches them." />
      <AcademicsTabs current="/academics/teachers" />
      <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
        <span>Session:</span>
        {data.sessions.map((s) => (
          <Link key={s.id} href={`/academics/teachers?session=${s.id}`} className={s.id === data.session.id ? "font-bold" : "text-teal underline"}>{s.name}</Link>
        ))}
      </div>
      <Notice>
        Teachers see only the students of the class arms they are assigned to here, as class teacher or subject teacher.
        The database enforces it. {unassigned ? `${unassigned} subject places have no teacher yet.` : "Every subject has a teacher."}
      </Notice>
      {data.staff.length === 0 ? <Notice tone="warn">Add staff records first (Staff in the menu).</Notice> : null}

      {data.arms.map((a) => {
        const ct = data.classTeachers.find((c) => c.class_arm_id === a.id);
        const subs = data.subjects.filter((s) => s.class_id === a.class_id);
        const done = subs.filter((x) => data.subjectTeachers.some((t) => t.class_arm_id === a.id && t.subject_id === x.subject_id)).length;
        const ctName = data.staff.find((x) => x.staff_id === ct?.staff_id)?.display_name;
        return (
          <details key={a.id} className="mb-3 rounded-lg border border-rule p-3">
            <summary className="flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-1">
              <b className="font-serif text-lg">{a.label}</b>
              <span className="text-sm text-muted">{a.students} students</span>
              <span className="text-sm">Class teacher: {ctName ?? <span className="text-amber">not assigned</span>}</span>
              <span className={`text-sm ${done < subs.length ? "text-amber" : "text-teal"}`}>{done} of {subs.length} subjects have a teacher</span>
            </summary>
            <div className="mt-3 grid gap-x-6 gap-y-1 lg:grid-cols-2">
              <Row label={<b>Class teacher</b>}>
                <ActionForm action={assignClassTeacher} submit="Save" buttonClass="btn btn-ghost btn-sm" resetOnSuccess={false} className="flex items-center gap-2">
                  <input type="hidden" name="session_id" value={data.session.id} />
                  <input type="hidden" name="arm_id" value={a.id} />
                  <Select name="staff_id" value={ct?.staff_id} options={staffOptions} />
                </ActionForm>
              </Row>
              {subs.map((s) => {
                const t = data.subjectTeachers.find((x) => x.class_arm_id === a.id && x.subject_id === s.subject_id);
                return (
                  <Row key={s.subject_id} label={<>{s.name}{s.is_core ? "" : <span className="text-xs text-muted"> (elective)</span>}</>}>
                    <ActionForm action={assignSubjectTeacher} submit="Save" buttonClass="btn btn-ghost btn-sm" resetOnSuccess={false} className="flex items-center gap-2">
                      <input type="hidden" name="session_id" value={data.session.id} />
                      <input type="hidden" name="arm_id" value={a.id} />
                      <input type="hidden" name="subject_id" value={s.subject_id} />
                      <Select name="staff_id" value={t?.staff_id} options={staffOptions} />
                    </ActionForm>
                  </Row>
                );
              })}
              {subs.length === 0 ? <p className="text-sm text-muted">No subjects set for this class. Add them under Subjects.</p> : null}
            </div>
          </details>
        );
      })}
    </>
  );
}

function Row({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-rule py-1.5 text-sm">
      <span className="min-w-0">{label}</span>
      {children}
    </div>
  );
}

function Select({ name, value, options }: { name: string; value?: string | number; options: { value: string | number; label: string }[] }) {
  return (
    <select name={name} defaultValue={value ?? ""} className="input min-h-9 w-48 py-1 text-sm sm:w-56" aria-label="Teacher">
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}
