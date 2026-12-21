import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { components, staffPay, staffPayLines, structureLines, structures } from "@/lib/payroll";
import { naira } from "@/lib/money";
import { ActionForm } from "@/components/action-form";
import { Check, Empty, Field, PageHeader, Section, SelectField } from "@/components/ui";
import { removeStaffPayLine, saveStaffPay, setStaffPayLine } from "@/app/actions/payroll";
import { BackLink, Money } from "../../../fees/ui";
import { payrollUser } from "../../ui";

export const metadata: Metadata = { title: "Staff pay" };

export default async function StaffPayDetail({ params }: PageProps<"/payroll/staff/[id]">) {
  const me = await payrollUser();
  const id = parseId((await params).id);
  if (!id) notFound();
  const data = await withContext(contextOf(me), async (tx) => {
    const [s] = await staffPay(tx, id);
    if (!s) return null;
    return {
      s, lines: s.pay_id ? await staffPayLines(tx, s.pay_id) : [],
      comps: (await components(tx)).filter((c) => c.status === "active"),
      structs: (await structures(tx)).filter((x) => x.status === "active" || x.id === s.structure_id),
      sLines: (await structureLines(tx)).filter((l) => l.structure_id === s.structure_id),
    };
  });
  if (!data) notFound();
  const { s, lines, comps, structs, sLines } = data;
  const replaced = new Set(lines.map((l) => l.component_id));

  return (
    <>
      <BackLink href="/payroll/staff">Staff pay</BackLink>
      <PageHeader title={s.name} intro={`${s.staff_no} · ${s.position ?? "No position"}`} />

      <Section title="Pay details">
        <ActionForm action={saveStaffPay} submit="Save pay details" resetOnSuccess={false}>
          <input type="hidden" name="staff_id" value={s.staff_id} />
          <SelectField label="Salary structure" name="structure_id" required={false} defaultValue={s.structure_id ?? ""}
            options={[{ value: "", label: "None" }, ...structs.map((x) => ({ value: x.id, label: x.name }))]} />
          <Field label="Bank" name="bank_name" defaultValue={s.bank_name} placeholder="e.g. GTBank" />
          <Field label="Account number (NUBAN)" name="account_number" defaultValue={s.account_number} inputMode="numeric" placeholder="10 digits" />
          <Field label="Account name" name="account_name" defaultValue={s.account_name} />
          <Check label="On payroll" name="on_payroll" defaultChecked={s.on_payroll ?? true} />
        </ActionForm>
      </Section>

      {s.pay_id ? (
        <Section title="This month's pay, from the next payroll">
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Item</th><th>From</th><th className="text-right">Amount</th><th /></tr></thead>
              <tbody>
                {sLines.filter((l) => !replaced.has(l.component_id)).map((l) => (
                  <tr key={`s${l.id}`}><td>{l.component}</td><td className="text-sm text-muted">Structure</td>
                    <td className="text-right"><Money k={l.kind === "deduction" ? -l.amount_kobo : l.amount_kobo} /></td><td /></tr>
                ))}
                {lines.map((l) => (
                  <tr key={`p${l.id}`}><td>{l.component}{l.note ? <span className="block text-xs text-muted">{l.note}</span> : null}</td>
                    <td className="text-sm text-muted">Personal</td>
                    <td className="text-right"><Money k={l.kind === "deduction" ? -l.amount_kobo : l.amount_kobo} /></td>
                    <td className="text-right">
                      <ActionForm action={removeStaffPayLine} submit="Remove" inline buttonClass="btn btn-ghost btn-sm" confirm={`Remove ${l.component}?`}>
                        <input type="hidden" name="id" value={l.id} />
                      </ActionForm>
                    </td></tr>
                ))}
              </tbody>
              <tfoot><tr className="font-semibold"><td>Net pay</td><td /><td className="text-right">{s.monthly_net !== null ? naira(s.monthly_net) : "—"}</td><td /></tr></tfoot>
            </table>
          </div>
          {!sLines.length && !lines.length ? <Empty>No pay lines yet. Choose a salary structure above.</Empty> : null}
          <h3 className="mb-2 mt-6 font-semibold">Add or change a personal line</h3>
          <p className="mb-3 text-sm text-muted">A personal line replaces the structure&apos;s amount for the same item, or adds one (for example a responsibility allowance, PAYE or a loan repayment).</p>
          <ActionForm action={setStaffPayLine} submit="Save line">
            <input type="hidden" name="pay_id" value={s.pay_id} />
            <SelectField label="Item" name="component_id" options={comps.map((c) => ({ value: c.id, label: `${c.name} (${c.kind})` }))} />
            <Field label="Amount (₦)" name="amount" required inputMode="numeric" placeholder="e.g. 25,000" />
            <Field label="Note" name="note" placeholder="e.g. ₦150,000 loan, Sept to Feb" />
          </ActionForm>
        </Section>
      ) : null}
    </>
  );
}
