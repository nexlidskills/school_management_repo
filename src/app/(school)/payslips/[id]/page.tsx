import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { contextOf, requireSchoolUser } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { requireFeature } from "@/lib/guards";
import { roleCan } from "@/lib/permissions";
import { SOURCE_LABELS, monthLabel, payslipById, payslipLines } from "@/lib/payroll";
import { METHOD_LABELS } from "@/lib/money";
import { ActionForm } from "@/components/action-form";
import { Field, Notice, PageHeader, Section, SelectField, formatDate } from "@/components/ui";
import { addPayslipLine, removePayslip, removePayslipLine } from "@/app/actions/payroll";
import { BackLink, Money } from "../../fees/ui";
import { RunChip } from "../../payroll/ui";

export const metadata: Metadata = { title: "Payslip" };

/** A payslip: the staff member's own (approved), or any for the bursar and administrators (Row-Level Security). */
export default async function PayslipPage({ params }: PageProps<"/payslips/[id]">) {
  const me = await requireSchoolUser();
  if (!roleCan(me.membership.role, "payslips.own") && !roleCan(me.membership.role, "payroll.manage")) redirect("/dashboard?denied=1");
  await requireFeature(me, "hr_payroll");
  const id = parseId((await params).id);
  if (!id) notFound();
  const data = await withContext(contextOf(me), async (tx) => {
    const p = await payslipById(tx, id);
    return p ? { p, lines: await payslipLines(tx, id) } : null;
  });
  if (!data) notFound();
  const { p, lines } = data;
  const manage = roleCan(me.membership.role, "payroll.manage") && p.run_status !== null;
  const editable = manage && p.run_status === "draft";
  const month = monthLabel(p.period);
  const earn = lines.filter((l) => l.kind === "earning");
  const ded = lines.filter((l) => l.kind === "deduction");

  const lineRows = (items: typeof lines) => items.map((l) => (
    <tr key={l.id}>
      <td>{l.name}{manage && l.source !== "structure" ? <span className="block text-xs text-muted">{SOURCE_LABELS[l.source]}{l.added_by_name ? `, added by ${l.added_by_name}` : ""}</span> : null}</td>
      <td className="text-right"><Money k={l.amount_kobo} /></td>
      {editable ? (
        <td className="text-right">
          <ActionForm action={removePayslipLine} submit="Remove" inline buttonClass="btn btn-ghost btn-sm" confirm={`Remove ${l.name} from this payslip?`}>
            <input type="hidden" name="id" value={l.id} /><input type="hidden" name="payslip_id" value={p.id} />
          </ActionForm>
        </td>
      ) : null}
    </tr>
  ));

  return (
    <>
      <BackLink href={manage ? `/payroll/runs/${p.run_id}` : "/payslips"}>{manage ? `Payroll for ${month}` : "My payslips"}</BackLink>
      <PageHeader title={`Payslip: ${month}`} intro={`${p.staff_name} · ${p.staff_no}${p.position ? ` · ${p.position}` : ""}`}
        actions={<div className="flex items-center gap-2">{manage && p.run_status ? <RunChip status={p.run_status} /> : null}<a href={`/payslips/${p.id}/pdf`} className="btn btn-ghost">PDF</a></div>} />
      {editable ? <Notice>This payroll is still a draft: you can add one-off pay or deductions for this month only. Regular changes belong in <Link href={`/payroll/staff/${p.staff_id}`} className="underline">Staff pay</Link>.</Notice> : null}

      <div className="grid gap-x-8 lg:grid-cols-2">
        <Section title="Earnings">
          <table className="tbl"><tbody>{lineRows(earn)}</tbody>
            <tfoot><tr className="font-semibold"><td>Gross pay</td><td className="text-right"><Money k={p.gross_kobo} /></td>{editable ? <td /> : null}</tr></tfoot></table>
        </Section>
        <Section title="Deductions">
          {ded.length ? (
            <table className="tbl"><tbody>{lineRows(ded)}</tbody>
              <tfoot><tr className="font-semibold"><td>Total deductions</td><td className="text-right"><Money k={p.deductions_kobo} /></td>{editable ? <td /> : null}</tr></tfoot></table>
          ) : <p className="py-2 text-muted">None this month.</p>}
        </Section>
      </div>

      <div className="mb-8 flex flex-wrap items-end justify-between gap-4 rounded-lg border border-rule bg-white p-4">
        <div className="text-sm">
          <p>{p.bank_name ? <>Paid into <b>{p.bank_name}</b> {p.account_number ? `******${p.account_number.slice(-4)}` : ""} ({p.account_name})</> : "No bank account on record"}</p>
          <p className="text-muted">{p.paid_on ? `Paid on ${formatDate(p.paid_on)}${p.pay_method ? ` by ${(METHOD_LABELS[p.pay_method] ?? p.pay_method).toLowerCase()}` : ""}` : "Not yet paid"}</p>
        </div>
        <div className="sm:text-right"><div className="text-[13px] text-muted">Net pay</div><div className="text-2xl font-bold tabular-nums"><Money k={p.net_kobo} /></div></div>
      </div>

      {editable ? (
        <div className="grid gap-x-8 lg:grid-cols-2">
          <Section title="Add for this month only">
            <ActionForm action={addPayslipLine} submit="Add" className="grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="payslip_id" value={p.id} />
              <Field label="Description" name="name" required placeholder="e.g. Overtime, Bonus, Salary advance" />
              <SelectField label="Kind" name="kind" options={[{ value: "earning", label: "Earning (adds)" }, { value: "deduction", label: "Deduction (takes off)" }]} />
              <Field label="Amount (₦)" name="amount" required inputMode="numeric" placeholder="e.g. 15,000" />
            </ActionForm>
          </Section>
          <Section title="Leave out of this payroll">
            <p className="mb-3 text-sm text-muted">For example unpaid leave. They are left out of this month only.</p>
            <ActionForm action={removePayslip} submit={`Leave ${p.staff_name} out`} inline buttonClass="btn btn-danger" confirm={`Leave ${p.staff_name} out of the ${month} payroll?`}>
              <input type="hidden" name="id" value={p.id} />
            </ActionForm>
          </Section>
        </div>
      ) : null}
    </>
  );
}
