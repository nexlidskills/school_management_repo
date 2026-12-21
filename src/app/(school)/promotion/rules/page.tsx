import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { LEVEL_NAMES, activeSubjects, promotionRules } from "@/lib/promotion";
import { ActionForm } from "@/components/action-form";
import { Empty, Field, PageHeader, Section, formatDate } from "@/components/ui";
import { saveRule } from "@/app/actions/promotion";
import { PromotionTabs, promotionUser } from "../ui";

export const metadata: Metadata = { title: "Promotion rules" };

export default async function RulesPage() {
  const me = await promotionUser();
  if (!me.manage) redirect("/promotion");
  const { rules, subjects } = await withContext(contextOf(me), async (tx) => ({
    rules: await promotionRules(tx), subjects: await activeSubjects(tx),
  }));

  return (
    <>
      <PageHeader title="Promotion rules"
        intro="How Termly suggests promotion at the end of a session, for each level. These are suggestions only: you decide every student, and a decision that differs needs a note." />
      <PromotionTabs current="/promotion/rules" />
      {rules.length ? rules.map((r) => (
        <Section key={r.level} title={LEVEL_NAMES[r.level]}>
          <p className="mb-3 text-sm">
            {r.method === "automatic"
              ? "Every student is promoted automatically (you can still decide otherwise)."
              : <>Promote when the session average is at least <b>{Number(r.min_average)}</b>{r.subjects ? <> and the student scores at least <b>{Number(r.pass_mark)}</b> in {r.subjects}</> : null}; otherwise repeat. Students in a final class graduate instead of moving up.</>}
            <span className="ml-1 text-muted">Last changed {formatDate(r.updated_at)}.</span>
          </p>
          <ActionForm action={saveRule} submit="Save rule" resetOnSuccess={false} className="grid gap-4 sm:grid-cols-3">
            <input type="hidden" name="level" value={r.level} />
            <div>
              <label htmlFor={`m-${r.level}`} className="label">Promotion</label>
              <select id={`m-${r.level}`} name="method" defaultValue={r.method} className="input">
                <option value="results">On results</option>
                <option value="automatic">Automatic</option>
              </select>
            </div>
            <Field id={`a-${r.level}`} label="Pass average" name="min_average" type="number" required defaultValue={String(Number(r.min_average))}
              hint="Session average needed, out of 100" />
            <Field id={`p-${r.level}`} label="Subject pass mark" name="pass_mark" type="number" required defaultValue={String(Number(r.pass_mark))}
              hint="For each required subject" />
            <fieldset className="col-span-full">
              <legend className="label">Required subjects (ignored for automatic promotion)</legend>
              <div className="grid gap-1 sm:grid-cols-3 lg:grid-cols-4">
                {subjects.map((s) => (
                  <label key={s.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="subject_ids" value={s.id} defaultChecked={r.subject_ids.map(Number).includes(s.id)} />
                    {s.name}
                  </label>
                ))}
              </div>
            </fieldset>
          </ActionForm>
        </Section>
      )) : <Empty>The rules are created, with the usual defaults, the first time you prepare a promotion list.</Empty>}
    </>
  );
}
