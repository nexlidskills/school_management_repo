import type { Metadata } from "next";
import { sql } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext, rows } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { arms as loadArms, currentSession } from "@/lib/academics-data";
import { LEVEL_LABELS, LEVELS, type Level } from "@/lib/school";
import { ActionForm } from "@/components/action-form";
import { Check, Chip, Empty, Field, PageHeader, Section, SelectField } from "@/components/ui";
import { addArm, createClass, setArmStatus, updateClass } from "@/app/actions/academics";
import { AcademicsTabs } from "../tabs";

export const metadata: Metadata = { title: "Classes and arms" };

type ClassRow = { id: string; name: string; level: Level; sort_order: number; next_class_id: string | null; is_terminal: boolean; status: string };

export default async function ClassesPage() {
  const me = await requireSchoolUser("academics.manage");
  await requireFeature(me, "academics");
  const data = await withContext(contextOf(me), async (tx) => {
    const session = await currentSession(tx);
    const classes = await rows<ClassRow>(tx, sql`select id, name, level, sort_order, next_class_id, is_terminal, status from classes order by sort_order, name`);
    const arms = await loadArms(tx, session?.id, true);
    const levels = await rows<{ levels: Level[] }>(tx, sql`select levels from schools`);
    return { session, classes, arms, levels: levels[0]?.levels ?? [] };
  });
  const offered = LEVELS.filter((l) => data.levels.includes(l));

  return (
    <>
      <PageHeader title="Classes and subjects" intro="The school's calendar, classes, subjects and who teaches them." />
      <AcademicsTabs current="/academics/classes" />

      {offered.map((level) => {
        const list = data.classes.filter((c) => c.level === level);
        return (
          <Section key={level} title={LEVEL_LABELS[level]} aside={<span className="text-sm text-muted">{list.length} classes</span>}>
            {list.length === 0 ? <Empty>No {LEVEL_LABELS[level].toLowerCase()} classes yet.</Empty> : (
              <div className="grid gap-4">
                {list.map((c) => {
                  const arms = data.arms.filter((a) => a.class_id === c.id);
                  return (
                    <div key={c.id} className="rounded-lg border border-rule p-4">
                      <div className="mb-3 flex flex-wrap items-center gap-2">
                        <h3 className="text-lg">{c.name}</h3>
                        {c.status === "archived" ? <Chip value="off" label="Archived" /> : null}
                        {c.is_terminal ? <Chip value="add-on" label="Students graduate from here" /> : null}
                        <span className="flex-1" />
                        <span className="text-sm text-muted">
                          {arms.reduce((n, a) => n + a.students, 0)} students{data.session ? ` in ${data.session.name}` : ""}
                        </span>
                      </div>
                      <div className="mb-3 flex flex-wrap gap-2">
                        {arms.map((a) => (
                          <span key={a.id} className="inline-flex items-center gap-2 rounded-lg border border-rule px-3 py-1.5 text-sm">
                            <b>Arm {a.arm}</b>
                            <span className="text-muted">{a.students}{a.capacity ? ` / ${a.capacity}` : ""} students</span>
                            <ActionForm action={setArmStatus} inline submit={a.status === "active" ? "Archive" : "Restore"}
                              buttonClass="text-xs font-semibold text-teal underline">
                              <input type="hidden" name="arm_id" value={a.id} />
                              <input type="hidden" name="status" value={a.status === "active" ? "archived" : "active"} />
                            </ActionForm>
                            {a.status === "archived" ? <Chip value="off" label="Archived" /> : null}
                          </span>
                        ))}
                      </div>
                      <details>
                        <summary className="cursor-pointer text-sm font-semibold text-teal">Edit class or add an arm</summary>
                        <div className="mt-3 grid gap-6 lg:grid-cols-[2fr_1fr]">
                          <ActionForm action={updateClass} submit="Save class" resetOnSuccess={false} className="grid gap-3 sm:grid-cols-2">
                            <input type="hidden" name="class_id" value={c.id} />
                            <Field label="Name" name="name" defaultValue={c.name} required />
                            <SelectField label="Students move up to" name="next_class_id" defaultValue={c.next_class_id ?? ""} required={false}
                              options={[{ value: "", label: "— none —" }, ...data.classes.filter((x) => x.id !== c.id).map((x) => ({ value: x.id, label: x.name }))]} />
                            <Field label="Order in lists" name="sort_order" type="number" defaultValue={String(c.sort_order)} required />
                            <SelectField label="Status" name="status" defaultValue={c.status}
                              options={[{ value: "active", label: "Active" }, { value: "archived", label: "Archived" }]} />
                            <Check label="Final class: students graduate from here" name="is_terminal" defaultChecked={c.is_terminal} />
                          </ActionForm>
                          <ActionForm action={addArm} submit="Add arm" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
                            <input type="hidden" name="class_id" value={c.id} />
                            <Field label="New arm name" name="name" required placeholder="e.g. B or Gold" />
                            <Field label="Capacity" name="capacity" type="number" placeholder="30" />
                          </ActionForm>
                        </div>
                      </details>
                    </div>
                  );
                })}
              </div>
            )}
          </Section>
        );
      })}

      <Section title="Add a class">
        <ActionForm action={createClass} submit="Create class" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Class name" name="name" required placeholder="e.g. JSS 1" />
          <SelectField label="Level" name="level" options={offered.map((l) => ({ value: l, label: LEVEL_LABELS[l] }))} />
          <Field label="Arms" name="arms" placeholder="A, B" hint="Separate with commas. Leave empty for a single arm A." />
          <Check label="Final class (students graduate from here)" name="is_terminal" />
        </ActionForm>
      </Section>
    </>
  );
}
