import type { Metadata } from "next";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { components, structureLines, structures } from "@/lib/payroll";
import { ActionForm } from "@/components/action-form";
import { Empty, Field, PageHeader, Section, SelectField } from "@/components/ui";
import { removeStructureLine, saveComponent, saveStructure, setStructureLine, toggleComponent } from "@/app/actions/payroll";
import { Money } from "../../fees/ui";
import { PayrollTabs, payrollUser } from "../ui";

export const metadata: Metadata = { title: "Salary structures" };

export default async function SetupPage() {
  const me = await payrollUser();
  const { comps, structs, lines } = await withContext(contextOf(me), async (tx) => ({
    comps: await components(tx), structs: await structures(tx), lines: await structureLines(tx),
  }));
  const active = comps.filter((c) => c.status === "active");

  return (
    <>
      <PageHeader title="Salary structures"
        intro="A structure is a grade's monthly pay: its earnings (basic, allowances) and deductions. Changing a structure affects the next payroll prepared, never a payslip already prepared." />
      <PayrollTabs current="/payroll/setup" />

      {structs.map((s) => {
        const mine = lines.filter((l) => l.structure_id === s.id);
        return (
          <Section key={s.id} title={s.name} aside={<span className="text-sm text-muted">{s.staff} on payroll</span>}>
            {s.description ? <p className="mb-2 text-sm text-muted">{s.description}</p> : null}
            {mine.length ? (
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead><tr><th>Item</th><th className="text-right">Monthly amount</th><th /></tr></thead>
                  <tbody>
                    {mine.map((l) => (
                      <tr key={l.id}>
                        <td>{l.component}{l.kind === "deduction" ? <span className="ml-2 text-xs text-muted">deduction</span> : null}</td>
                        <td className="text-right"><Money k={l.kind === "deduction" ? -l.amount_kobo : l.amount_kobo} /></td>
                        <td className="text-right">
                          <ActionForm action={removeStructureLine} submit="Remove" inline buttonClass="btn btn-ghost btn-sm" confirm={`Remove ${l.component} from ${s.name}?`}>
                            <input type="hidden" name="id" value={l.id} />
                          </ActionForm>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr className="font-semibold"><td>Net pay</td><td className="text-right"><Money k={Number(s.gross) - Number(s.deductions)} /></td><td /></tr></tfoot>
                </table>
              </div>
            ) : <Empty>No amounts yet.</Empty>}
            <ActionForm action={setStructureLine} submit="Set amount" className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
              <input type="hidden" name="structure_id" value={s.id} />
              <SelectField label="Item" name="component_id" id={`f-component-${s.id}`} options={active.map((c) => ({ value: c.id, label: `${c.name} (${c.kind})` }))} />
              <Field label="Monthly amount (₦)" name="amount" id={`f-amount-${s.id}`} required inputMode="numeric" placeholder="e.g. 165,000" />
            </ActionForm>
          </Section>
        );
      })}

      <div className="grid gap-x-8 lg:grid-cols-2">
        <Section title="New structure">
          <ActionForm action={saveStructure} submit="Add structure" className="grid gap-3">
            <Field label="Name" name="name" required placeholder="e.g. Graduate staff" />
            <Field label="Description" name="description" placeholder="e.g. Teachers with a degree or HND" />
          </ActionForm>
        </Section>

        <Section title="Pay items">
          <ul className="mb-4 divide-y divide-rule text-sm">
            {comps.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 py-2">
                <span className={c.status === "archived" ? "text-muted line-through" : ""}>{c.name} <span className="text-xs text-muted">{c.kind}{c.used ? ` · used ${c.used}×` : ""}</span></span>
                <ActionForm action={toggleComponent} submit={c.status === "active" ? "Archive" : "Restore"} inline buttonClass="btn btn-ghost btn-sm">
                  <input type="hidden" name="id" value={c.id} />
                </ActionForm>
              </li>
            ))}
          </ul>
          <ActionForm action={saveComponent} submit="Add item" className="grid gap-3 sm:grid-cols-2">
            <Field label="Name" name="name" id="f-item-name" required placeholder="e.g. Utility allowance" />
            <SelectField label="Kind" name="kind" options={[{ value: "earning", label: "Earning" }, { value: "deduction", label: "Deduction" }]} />
          </ActionForm>
        </Section>
      </div>
    </>
  );
}
