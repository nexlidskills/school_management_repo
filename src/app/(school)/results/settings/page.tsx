import type { Metadata } from "next";
import { sql } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext, rows, one } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { LEVEL_LABELS, type Level } from "@/lib/school";
import { ActionForm } from "@/components/action-form";
import { Check, Empty, Notice, PageHeader, Section } from "@/components/ui";
import {
  addTraitOrSkill, deleteSetting, installResultDefaults, saveGradingScale, saveLevelSettings, saveScheme, toggleTraitOrSkill,
} from "@/app/actions/results";
import { ResultsTabs } from "../tabs";

export const metadata: Metadata = { title: "Result settings" };

type Scheme = { id: number; name: string; components: { name: string; short_name: string; max_score: number; is_exam: boolean }[] };
type Scale = { id: number; name: string; bands: { grade: string; min_score: string; remark: string }[] };

function SchemeForm({ s }: { s?: Scheme }) {
  const rowsN = Array.from({ length: 6 }, (_, i) => s?.components[i]);
  return (
    <ActionForm action={saveScheme} submit={s ? "Save scheme" : "Add scheme"} resetOnSuccess={!s} className="grid gap-2">
      {s ? <input type="hidden" name="scheme_id" value={s.id} /> : null}
      <div className="max-w-sm">
        <label className="label" htmlFor={`sn-${s?.id ?? "new"}`}>Scheme name</label>
        <input id={`sn-${s?.id ?? "new"}`} name="name" defaultValue={s?.name ?? ""} required className="input" placeholder="e.g. CA 40, exam 60" />
      </div>
      <div className="tbl-wrap max-w-full overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>Component</th><th>Short name</th><th>Out of</th><th>Exam</th></tr></thead>
          <tbody>
            {rowsN.map((c, i) => (
              <tr key={i}>
                <td><input name={`c_name_${i}`} defaultValue={c?.name ?? ""} aria-label={`Component ${i + 1} name`} className="input min-h-9 py-1" placeholder={i === 0 ? "First continuous assessment" : ""} /></td>
                <td><input name={`c_short_${i}`} defaultValue={c?.short_name ?? ""} aria-label={`Component ${i + 1} short name`} maxLength={8} className="input min-h-9 w-24 py-1" placeholder={i === 0 ? "CA1" : ""} /></td>
                <td><input name={`c_max_${i}`} defaultValue={c?.max_score ?? ""} aria-label={`Component ${i + 1} maximum`} inputMode="numeric" className="input min-h-9 w-20 py-1" /></td>
                <td><input type="checkbox" name={`c_exam_${i}`} defaultChecked={c?.is_exam} aria-label={`Component ${i + 1} is the exam`} className="size-4 accent-[#0b5d63]" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-muted">The &ldquo;out of&rdquo; scores must add up to 100. Leave unused rows empty.</p>
    </ActionForm>
  );
}

function ScaleForm({ s }: { s?: Scale }) {
  const rowsN = Array.from({ length: 12 }, (_, i) => s?.bands[i]);
  return (
    <ActionForm action={saveGradingScale} submit={s ? "Save grading scale" : "Add grading scale"} resetOnSuccess={!s} className="grid gap-2">
      {s ? <input type="hidden" name="scale_id" value={s.id} /> : null}
      <div className="max-w-sm">
        <label className="label" htmlFor={`gn-${s?.id ?? "new"}`}>Scale name</label>
        <input id={`gn-${s?.id ?? "new"}`} name="name" defaultValue={s?.name ?? ""} required className="input" />
      </div>
      <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
        {rowsN.map((b, i) => (
          <div key={i} className="flex gap-2">
            <input name={`g_${i}`} defaultValue={b?.grade ?? ""} aria-label={`Grade ${i + 1}`} maxLength={4} className="input min-h-9 w-16 py-1" placeholder="Grade" />
            <input name={`m_${i}`} defaultValue={b ? Number(b.min_score) : ""} aria-label={`Grade ${i + 1} lowest score`} inputMode="decimal" className="input min-h-9 w-20 py-1" placeholder="From" />
            <input name={`r_${i}`} defaultValue={b?.remark ?? ""} aria-label={`Grade ${i + 1} remark`} maxLength={40} className="input min-h-9 flex-1 py-1" placeholder="Remark" />
          </div>
        ))}
      </div>
      <p className="text-sm text-muted">&ldquo;From&rdquo; is the lowest total for the grade; it runs up to the next grade. The lowest grade must start at 0.</p>
    </ActionForm>
  );
}

export default async function ResultSettingsPage() {
  const me = await requireSchoolUser("academics.manage");
  await requireFeature(me, "results");

  const data = await withContext(contextOf(me), async (tx) => {
    const levels = (await one<{ levels: Level[] }>(tx, sql`select levels from schools where id = app.current_school_id()`))?.levels ?? [];
    const schemes = await rows<Scheme>(tx, sql`
      select s.id, s.name, coalesce((select json_agg(json_build_object('name', c.name, 'short_name', c.short_name, 'max_score', c.max_score, 'is_exam', c.is_exam)
                                              order by c.sort_order, c.id) from assessment_components c where c.scheme_id = s.id), '[]') as components
      from assessment_schemes s order by s.name`);
    const scales = await rows<Scale>(tx, sql`
      select g.id, g.name, coalesce((select json_agg(json_build_object('grade', b.grade, 'min_score', b.min_score, 'remark', b.remark)
                                              order by b.min_score desc) from grade_bands b where b.scale_id = g.id), '[]') as bands
      from grading_scales g order by g.name`);
    const settings = await rows<{ level: Level; scheme_id: number; grading_scale_id: number; uses_scores: boolean; uses_skills: boolean; show_positions: boolean }>(tx, sql`
      select level, scheme_id, grading_scale_id, uses_scores, uses_skills, show_positions from level_result_settings`);
    const traits = await rows<{ id: number; name: string; kind: string; status: string }>(tx, sql`
      select id, name, kind, status from behaviour_traits order by kind, sort_order, name`);
    const domains = await rows<{ id: number; name: string; status: string; items: { id: number; name: string; status: string }[] }>(tx, sql`
      select d.id, d.name, d.status, coalesce((select json_agg(json_build_object('id', i.id, 'name', i.name, 'status', i.status) order by i.sort_order, i.name)
                                             from skill_items i where i.domain_id = d.id), '[]') as items
      from skill_domains d order by d.sort_order, d.name`);
    const frozen = await rows<{ term: string; level: Level; scheme_name: string }>(tx, sql`
      select t.name || ', ' || s.name as term, f.level, f.scheme_name from term_result_configs f join terms t on t.id = f.term_id
      join academic_sessions s on s.id = t.session_id where t.status = 'active' order by f.level`);
    return { levels, schemes, scales, settings, traits, domains, frozen };
  });
  const { levels, schemes, scales, settings, traits, domains } = data;

  return (
    <>
      <PageHeader title="Result settings" intro="How each level is assessed, graded and reported" />
      <ResultsTabs current="/results/settings" role={me.membership.role} />

      {schemes.length === 0 ? (
        <>
          <Notice>Results are not set up yet. Start with the usual Nigerian settings and adjust them, or add your own below.</Notice>
          <ActionForm action={installResultDefaults} submit="Add starter settings" className="mb-8 flex gap-3" />
        </>
      ) : null}

      <Notice>
        Changing these settings never alters results that have already started: each term keeps the copy it took when its first class results were opened.
        {data.frozen.length ? ` This term already uses: ${[...new Set(data.frozen.map((f) => `${LEVEL_LABELS[f.level]} (${f.scheme_name})`))].join(", ")}.` : ""}
      </Notice>

      {schemes.length && scales.length ? (
        <Section title="Per level">
          <ActionForm action={saveLevelSettings} submit="Save level settings" resetOnSuccess={false} className="grid gap-3">
            <div className="tbl-wrap max-w-full overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Level</th><th>Assessment scheme</th><th>Grading</th><th>Report</th><th>Positions</th></tr></thead>
                <tbody>
                  {levels.map((l) => {
                    const s = settings.find((x) => x.level === l);
                    return (
                      <tr key={l}>
                        <td className="whitespace-nowrap"><b>{LEVEL_LABELS[l]}</b></td>
                        <td>
                          <select name={`scheme_${l}`} defaultValue={s?.scheme_id ?? schemes[0].id} aria-label={`${LEVEL_LABELS[l]} scheme`} className="input min-h-9 py-1">
                            {schemes.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                          </select>
                        </td>
                        <td>
                          <select name={`scale_${l}`} defaultValue={s?.grading_scale_id ?? scales[0].id} aria-label={`${LEVEL_LABELS[l]} grading`} className="input min-h-9 py-1">
                            {scales.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                          </select>
                        </td>
                        <td className="whitespace-nowrap">
                          <Check name={`scores_${l}`} label="Subject scores" defaultChecked={s ? s.uses_scores : l !== "nursery"} />
                          <Check name={`skills_${l}`} label="Skills ratings" defaultChecked={s ? s.uses_skills : l === "nursery"} />
                        </td>
                        <td><Check name={`pos_${l}`} label="Show" defaultChecked={s ? s.show_positions : l !== "nursery"} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </ActionForm>
        </Section>
      ) : null}

      <Section title="Assessment schemes (CA and exam)">
        <div className="grid gap-6">
          {schemes.map((s) => (
            <details key={s.id} className="rounded-lg border border-rule p-4">
              <summary className="cursor-pointer font-semibold">{s.name} <span className="font-normal text-muted">· {s.components.map((c) => `${c.short_name} ${c.max_score}`).join(", ")}</span></summary>
              <div className="mt-3"><SchemeForm s={s} /></div>
              <ActionForm action={deleteSetting} submit="Delete this scheme" inline buttonClass="btn btn-sm btn-danger mt-3" confirm={`Delete ${s.name}?`}>
                <input type="hidden" name="kind" value="scheme" /><input type="hidden" name="id" value={s.id} />
              </ActionForm>
            </details>
          ))}
          <details className="rounded-lg border border-dashed border-rule p-4">
            <summary className="cursor-pointer font-semibold text-teal">Add an assessment scheme</summary>
            <div className="mt-3"><SchemeForm /></div>
          </details>
        </div>
      </Section>

      <Section title="Grading scales">
        <div className="grid gap-6">
          {scales.map((s) => (
            <details key={s.id} className="rounded-lg border border-rule p-4">
              <summary className="cursor-pointer font-semibold">{s.name} <span className="font-normal text-muted">· {s.bands.map((b) => `${b.grade} ${Number(b.min_score)}+`).join(", ")}</span></summary>
              <div className="mt-3"><ScaleForm s={s} /></div>
              <ActionForm action={deleteSetting} submit="Delete this scale" inline buttonClass="btn btn-sm btn-danger mt-3" confirm={`Delete ${s.name}?`}>
                <input type="hidden" name="kind" value="scale" /><input type="hidden" name="id" value={s.id} />
              </ActionForm>
            </details>
          ))}
          <details className="rounded-lg border border-dashed border-rule p-4">
            <summary className="cursor-pointer font-semibold text-teal">Add a grading scale</summary>
            <div className="mt-3"><ScaleForm /></div>
          </details>
        </div>
      </Section>

      <Section title="Behaviour and skills ratings (1 to 5)">
        {traits.length === 0 ? <Empty>No traits yet.</Empty> : (
          <div className="grid gap-4 sm:grid-cols-2">
            {[["affective", "Behaviour (affective)"], ["psychomotor", "Skills and activities (psychomotor)"]].map(([k, title]) => (
              <div key={k}>
                <h3 className="mb-2 font-semibold">{title}</h3>
                <ul className="divide-y divide-rule border-y border-rule">
                  {traits.filter((t) => t.kind === k).map((t) => (
                    <li key={t.id} className="flex items-center justify-between gap-2 py-1.5 text-sm">
                      <span className={t.status === "archived" ? "text-muted line-through" : ""}>{t.name}</span>
                      <ActionForm action={toggleTraitOrSkill} submit={t.status === "active" ? "Stop using" : "Use again"} inline buttonClass="btn btn-sm btn-ghost">
                        <input type="hidden" name="kind" value="trait" /><input type="hidden" name="id" value={t.id} />
                      </ActionForm>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
        <ActionForm action={addTraitOrSkill} submit="Add" className="mt-4 flex flex-wrap items-end gap-3">
          <div><label className="label" htmlFor="trait-name">New trait</label><input id="trait-name" name="name" required className="input" /></div>
          <div>
            <label className="label" htmlFor="trait-kind">Kind</label>
            <select id="trait-kind" name="kind" className="input"><option value="affective">Behaviour</option><option value="psychomotor">Skills and activities</option></select>
          </div>
        </ActionForm>
      </Section>

      {levels.includes("nursery") ? (
        <Section title="Nursery skills report">
          <div className="grid gap-4 sm:grid-cols-2">
            {domains.map((d) => (
              <div key={d.id}>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <h3 className={`font-semibold ${d.status === "archived" ? "text-muted line-through" : ""}`}>{d.name}</h3>
                  <ActionForm action={toggleTraitOrSkill} submit={d.status === "active" ? "Stop using area" : "Use again"} inline buttonClass="btn btn-sm btn-ghost">
                    <input type="hidden" name="kind" value="domain" /><input type="hidden" name="id" value={d.id} />
                  </ActionForm>
                </div>
                <ul className="divide-y divide-rule border-y border-rule">
                  {d.items.map((i) => (
                    <li key={i.id} className="flex items-center justify-between gap-2 py-1.5 text-sm">
                      <span className={i.status === "archived" ? "text-muted line-through" : ""}>{i.name}</span>
                      <ActionForm action={toggleTraitOrSkill} submit={i.status === "active" ? "Stop using" : "Use again"} inline buttonClass="btn btn-sm btn-ghost">
                        <input type="hidden" name="kind" value="skill" /><input type="hidden" name="id" value={i.id} />
                      </ActionForm>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            {domains.length ? (
              <ActionForm action={addTraitOrSkill} submit="Add skill" className="flex flex-wrap items-end gap-3">
                <input type="hidden" name="kind" value="skill" />
                <div>
                  <label className="label" htmlFor="skill-domain">Area</label>
                  <select id="skill-domain" name="domain_id" className="input">{domains.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
                </div>
                <div><label className="label" htmlFor="skill-name">New skill</label><input id="skill-name" name="name" required className="input" /></div>
              </ActionForm>
            ) : null}
            <ActionForm action={addTraitOrSkill} submit="Add area" className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="kind" value="domain" />
              <div><label className="label" htmlFor="domain-name">New area</label><input id="domain-name" name="name" required className="input" placeholder="e.g. Creative development" /></div>
            </ActionForm>
          </div>
        </Section>
      ) : null}
    </>
  );
}
