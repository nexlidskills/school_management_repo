import type { Metadata } from "next";
import { sql } from "drizzle-orm";
import { contextOf } from "@/lib/auth/session";
import { rows, withContext } from "@/lib/db";
import { chosenFinanceTerm, feeItems, termSchedules, unbilledByClass } from "@/lib/finance";
import { CATEGORY_LABELS } from "@/lib/money";
import { LEVEL_LABELS, LEVELS, type Level } from "@/lib/school";
import { ActionForm } from "@/components/action-form";
import { Check, Empty, Field, Notice, PageHeader, Section, SelectField, formatDate } from "@/components/ui";
import { copySchedules, deleteSchedule, issueBills, saveFeeItem, saveSchedule, toggleFeeItem } from "@/app/actions/finance";
import { TermPicker } from "../../results/tabs";
import { FeesTabs, Money, feesUser } from "../ui";

export const metadata: Metadata = { title: "Fee setup" };

function addDays(d: string, n: number) {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}

export default async function FeeSetupPage({ searchParams }: PageProps<"/fees/setup">) {
  const me = await feesUser();
  const sp = await searchParams;
  const issued = Number(sp.issued), skipped = Number(sp.skipped) || 0;
  const done = sp.done === "removed" ? "Fee removed from this term. Bills already issued keep it." : Number.isInteger(issued) && issued > 0
    ? `${issued} bill${issued === 1 ? "" : "s"} issued${skipped ? `; ${skipped} student${skipped === 1 ? "" : "s"} skipped because no fees apply` : ""}. They are listed under Bills.`
    : null;

  const data = await withContext(contextOf(me), async (tx) => {
    const { terms, term } = await chosenFinanceTerm(tx, sp.term);
    const items = await feeItems(tx);
    if (!term) return { terms, term, items, schedules: [], classes: [], unbilled: [], levels: [] as Level[] };
    const schedules = await termSchedules(tx, term.id);
    const classes = await rows<{ id: number; name: string; level: Level }>(tx, sql`select id, name, level from classes where status = 'active' order by sort_order`);
    const unbilled = await unbilledByClass(tx, term);
    const school = await rows<{ levels: Level[] }>(tx, sql`select levels from schools where id = app.current_school_id()`);
    return { terms, term, items, schedules, classes, unbilled, levels: school[0]?.levels ?? [] };
  });
  const { terms, term, items, schedules, classes, unbilled, levels } = data;
  const active = items.filter((i) => i.status === "active");
  const closed = term?.status === "closed";
  const scopeOptions = [
    { value: "all", label: "Everyone" },
    ...LEVELS.filter((l) => levels.includes(l)).map((l) => ({ value: `level:${l}`, label: `All ${LEVEL_LABELS[l]}` })),
    ...classes.map((c) => ({ value: `class:${c.id}`, label: `${c.name} only` })),
  ];
  const byItem = active.map((it) => ({ it, rows: schedules.filter((s) => s.fee_item_id === it.id) }));
  const totalUnbilled = unbilled.reduce((s, c) => s + c.unbilled, 0);

  return (
    <>
      {done ? <Notice tone="ok">{done}</Notice> : null}
      <PageHeader title="Fee setup" intro="Fee items, what each costs per term, and issuing the term's bills. Bills copy the amounts when they are issued, so changing a fee later never changes a bill already sent." />
      <FeesTabs current="/fees/setup" role={me.membership.role} />

      <Section title="Fee items">
        <div className="tbl-wrap mb-4">
          <table className="tbl">
            <thead><tr><th>Item</th><th>Category</th><th>Charged to</th><th></th></tr></thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id} className={i.status === "archived" ? "text-muted" : ""}>
                  <td><b>{i.name}</b>{i.status === "archived" ? <span className="chip ml-2">Archived</span> : null}</td>
                  <td>{CATEGORY_LABELS[i.category]}</td>
                  <td className="text-sm">{i.is_optional ? `Only students signed up (${i.subscribers})` : "Every student it applies to"}</td>
                  <td className="text-right">
                    <ActionForm action={toggleFeeItem} submit={i.status === "active" ? "Archive" : "Restore"} inline buttonClass="btn btn-sm btn-ghost">
                      <input type="hidden" name="id" value={i.id} />
                    </ActionForm>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ActionForm action={saveFeeItem} submit="Add fee item" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Name" name="name" required placeholder="e.g. Sports levy" />
          <SelectField label="Category" name="category" options={Object.entries(CATEGORY_LABELS).map(([value, label]) => ({ value, label }))} defaultValue="levy" />
          <Field label="Order on the bill" name="sort_order" type="number" defaultValue="10" />
          <Check label="Optional (only students who sign up, e.g. school bus)" name="is_optional" />
        </ActionForm>
      </Section>

      {term ? (
        <>
          <TermPicker terms={terms} current={term.id} path="/fees/setup" />
          <Section title={`Fees for ${term.name}, ${term.session}`}>
            {closed ? <Notice tone="warn">This term is closed, so its fees can no longer change.</Notice> : null}
            {byItem.some((b) => b.rows.length) ? (
              <div className="tbl-wrap mb-4">
                <table className="tbl">
                  <thead><tr><th>Item</th><th>Applies to</th><th className="text-right">Amount</th><th></th></tr></thead>
                  <tbody>
                    {byItem.flatMap(({ it, rows: rs }) => rs.map((s, n) => (
                      <tr key={s.id}>
                        <td>{n === 0 ? <b>{it.name}</b> : null}{n === 0 && it.is_optional ? <span className="block text-xs text-muted">optional</span> : null}</td>
                        <td>{s.class_name ? `${s.class_name} only` : s.level ? `All ${LEVEL_LABELS[s.level as Level]}` : "Everyone"}</td>
                        <td className="text-right"><Money k={s.amount_kobo} /></td>
                        <td className="text-right">
                          {closed ? null : (
                            <ActionForm action={deleteSchedule} submit="Remove" inline buttonClass="btn btn-sm btn-ghost">
                              <input type="hidden" name="id" value={s.id} />
                            </ActionForm>
                          )}
                        </td>
                      </tr>
                    )))}
                  </tbody>
                </table>
              </div>
            ) : <Empty>No fees set for this term yet.</Empty>}
            <p className="mb-4 text-sm text-muted">When a student matches more than one row for the same item, the class row wins over the level row, and the level row over “Everyone”.</p>
            {!closed ? (
              <div className="grid gap-6 lg:grid-cols-2">
                <div>
                  <h3 className="mb-2 font-semibold">Set a fee</h3>
                  <ActionForm action={saveSchedule} submit="Save" className="grid gap-3 sm:grid-cols-3">
                    <input type="hidden" name="term_id" value={term.id} />
                    <SelectField label="Item" name="fee_item_id" options={active.map((i) => ({ value: i.id, label: i.name }))} />
                    <SelectField label="Applies to" name="scope" options={scopeOptions} />
                    <Field label="Amount (₦)" name="amount" required inputMode="numeric" placeholder="e.g. 110,000" />
                  </ActionForm>
                  <p className="mt-1 text-xs text-muted">Saving the same item for the same group again changes its amount.</p>
                </div>
                {terms.length > 1 ? (
                  <div>
                    <h3 className="mb-2 font-semibold">Copy from another term</h3>
                    <ActionForm action={copySchedules} submit="Copy fees" className="flex flex-wrap items-end gap-3">
                      <input type="hidden" name="term_id" value={term.id} />
                      <SelectField label="From" name="from_term" options={terms.filter((t) => t.id !== term.id).map((t) => ({ value: t.id, label: `${t.name}, ${t.session}` }))} />
                    </ActionForm>
                    <p className="mt-1 text-xs text-muted">Adds the other term&apos;s fees where this term has none; nothing here is overwritten.</p>
                  </div>
                ) : null}
              </div>
            ) : null}
          </Section>

          <Section title="Issue bills">
            <div id="issue" />
            {closed ? <Notice tone="warn">This term is closed; no new bills can be issued for it.</Notice> : (
              <>
                <p className="mb-3 text-sm text-muted">
                  Every current student without a bill for this term gets one, built from the fees above, their optional fees and any approved discounts.
                  {totalUnbilled ? ` ${totalUnbilled} student${totalUnbilled === 1 ? " has" : "s have"} no bill yet.` : " Every current student already has one."}
                </p>
                {unbilled.length ? (
                  <div className="tbl-wrap mb-4">
                    <table className="tbl">
                      <thead><tr><th>Class</th><th className="text-right">Students</th><th className="text-right">Without a bill</th></tr></thead>
                      <tbody>
                        {unbilled.map((c) => (
                          <tr key={c.class_id}><td>{c.class_name}</td><td className="text-right tabular-nums">{c.students}</td>
                            <td className="text-right tabular-nums">{c.unbilled ? <b>{c.unbilled}</b> : <span className="text-muted">0</span>}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
                {totalUnbilled ? (
                  <ActionForm action={issueBills} submit="Issue bills" className="flex flex-wrap items-end gap-3"
                    confirm="Issue this term's bills now? Each bill gets its own number and cannot be deleted, only cancelled.">
                    <input type="hidden" name="term_id" value={term.id} />
                    <SelectField label="For" name="class_id" required={false} options={[{ value: "", label: "Every class" }, ...unbilled.filter((c) => c.unbilled).map((c) => ({ value: c.class_id, label: c.class_name }))]} />
                    <Field label="Due" name="due_on" type="date" required defaultValue={addDays(term.starts_on, 14)} />
                  </ActionForm>
                ) : null}
                <p className="mt-2 text-xs text-muted">Term starts {formatDate(term.starts_on)}.</p>
              </>
            )}
          </Section>
        </>
      ) : <Notice tone="warn">There are no terms yet.</Notice>}
    </>
  );
}
