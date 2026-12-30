import type { Metadata } from "next";
import Link from "next/link";
import { sql } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext, rows } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { chosenSession } from "@/lib/academics-data";
import { ActionForm } from "@/components/action-form";
import { Chip, Empty, Field, PageHeader, Section, SelectField } from "@/components/ui";
import { createSubject, saveClassSubjects, updateSubject } from "@/app/actions/academics";
import { AcademicsTabs } from "../tabs";

export const metadata: Metadata = { title: "Subjects" };

type Subject = { id: number; name: string; code: string; status: string; classes: number };

export default async function SubjectsPage({ searchParams }: PageProps<"/academics/subjects">) {
  const me = await requireSchoolUser("academics.manage");
  await requireFeature(me, "academics");
  const sp = await searchParams;
  const data = await withContext(contextOf(me), async (tx) => {
    const { list, chosen } = await chosenSession(tx, sp.session);
    const subjects = await rows<Subject>(tx, sql`
      select s.id, s.name, s.code, s.status,
        (select count(*)::int from class_subjects cs where cs.subject_id = s.id and cs.session_id = ${chosen?.id ?? null}::bigint) as classes
      from subjects s order by s.status, s.name`);
    const classes = await rows<{ id: number; name: string }>(tx, sql`select id, name from classes where status = 'active' order by sort_order, name`);
    const offered = chosen ? await rows<{ class_id: number; subject_id: number; is_core: boolean }>(tx, sql`
      select class_id, subject_id, is_core from class_subjects where session_id = ${chosen.id}`) : [];
    return { sessions: list, session: chosen, subjects, classes, offered };
  });
  const active = data.subjects.filter((s) => s.status === "active");

  return (
    <>
      <PageHeader title="Classes and subjects" intro="The school's calendar, classes, subjects and who teaches them." />
      <AcademicsTabs current="/academics/subjects" />

      <Section title="Subjects each class offers"
        aside={data.sessions.length > 1 ? (
          <span className="flex flex-wrap gap-2 text-sm">
            {data.sessions.map((s) => (
              <Link key={s.id} href={`/academics/subjects?session=${s.id}`}
                className={s.id === data.session?.id ? "font-bold" : "text-teal underline"}>{s.name}</Link>
            ))}
          </span>
        ) : null}>
        {!data.session ? <Empty>Create a session first.</Empty> : (
          <>
            <p className="mb-3 text-sm text-muted">
              Session {data.session.name}. Tick the subjects each class takes. Tick “Optional” if only some pupils take it, for example
              CRS or IRS, or Further Mathematics. Leave it unticked if every pupil takes the subject.
            </p>
            <div className="grid gap-3">
              {data.classes.map((c) => {
                const mine = data.offered.filter((o) => o.class_id === c.id);
                return (
                  <details key={c.id} className="rounded-lg border border-rule p-3">
                    <summary className="cursor-pointer">
                      <b>{c.name}</b>{" "}
                      <span className="text-sm text-muted">
                        {mine.length} subjects{mine.some((m) => !m.is_core) ? `, ${mine.filter((m) => !m.is_core).length} optional` : ""}
                      </span>
                    </summary>
                    <ActionForm action={saveClassSubjects} submit={`Save ${c.name} subjects`} resetOnSuccess={false} className="mt-3 grid gap-3">
                      <input type="hidden" name="session_id" value={data.session!.id} />
                      <input type="hidden" name="class_id" value={c.id} />
                      <div className="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
                        {active.map((s) => {
                          const o = mine.find((m) => m.subject_id === s.id);
                          return (
                            <div key={s.id} className="flex items-center justify-between gap-2 border-b border-rule py-1.5 text-sm">
                              <label className="flex items-center gap-2">
                                <input type="checkbox" name="subject" value={s.id} defaultChecked={!!o} className="size-4 accent-teal" />
                                {s.name}
                              </label>
                              <label className="flex items-center gap-1 text-xs text-muted">
                                <input type="checkbox" name="elective" value={s.id} defaultChecked={o ? !o.is_core : false} className="size-3.5" />
                                Optional
                              </label>
                            </div>
                          );
                        })}
                      </div>
                    </ActionForm>
                  </details>
                );
              })}
            </div>
          </>
        )}
      </Section>

      <Section title="All subjects" aside={<span className="text-sm text-muted">{active.length} active</span>}>
        {data.subjects.length === 0 ? <Empty>No subjects yet.</Empty> : (
          <div className="tbl-wrap max-w-full overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Subject</th><th>Classes{data.session ? ` (${data.session.name})` : ""}</th><th /></tr></thead>
              <tbody>
                {data.subjects.map((s) => (
                  <tr key={s.id}>
                    <td><b>{s.name}</b> <span className="text-sm text-muted">{s.code}</span> {s.status === "archived" ? <Chip value="off" label="Archived" /> : null}</td>
                    <td>{s.classes}</td>
                    <td>
                      <details>
                        <summary className="cursor-pointer text-right text-sm font-semibold text-teal">Edit</summary>
                        <ActionForm action={updateSubject} submit="Save" resetOnSuccess={false} className="mt-2 grid gap-2 sm:grid-cols-3">
                          <input type="hidden" name="subject_id" value={s.id} />
                          <Field label="Name" name="name" defaultValue={s.name} required />
                          <Field label="Code" name="code" defaultValue={s.code} required />
                          <SelectField label="Status" name="status" defaultValue={s.status}
                            options={[{ value: "active", label: "Active" }, { value: "archived", label: "Archived" }]} />
                        </ActionForm>
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title="Add a subject">
        <ActionForm action={createSubject} submit="Add subject" className="grid gap-4 sm:grid-cols-3">
          <Field label="Subject name" name="name" required placeholder="e.g. Agricultural Science" />
          <Field label="Short code" name="code" required placeholder="AGR" hint="2 to 8 letters or digits." />
        </ActionForm>
      </Section>
    </>
  );
}
