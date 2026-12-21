import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";
import { PAY_METHODS, monthLabel, runById, runPayslips } from "@/lib/payroll";
import { METHOD_LABELS, nairaWhole } from "@/lib/money";
import { ActionForm } from "@/components/action-form";
import { Field, Notice, PageHeader, Section, SelectField, Stat, StatRow, formatDate, formatDateTime } from "@/components/ui";
import { approvePayroll, cancelPayroll, payPayroll } from "@/app/actions/payroll";
import { BackLink, Money } from "../../../fees/ui";
import { RunChip, payrollUser } from "../../ui";

export const metadata: Metadata = { title: "Payroll run" };

export default async function RunPage({ params, searchParams }: PageProps<"/payroll/runs/[id]">) {
  const me = await payrollUser();
  const id = parseId((await params).id);
  if (!id) notFound();
  const sp = await searchParams;
  const data = await withContext(contextOf(me), async (tx) => {
    const r = await runById(tx, id);
    return r ? { r, slips: await runPayslips(tx, id) } : null;
  });
  if (!data) notFound();
  const { r, slips } = data;
  const admin = roleCan(me.membership.role, "payroll.approve");
  const mine = r.prepared_by === me.userId;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());
  const noBank = slips.filter((s) => !s.account_number);
  const done = ({
    prepared: `Payroll prepared for ${slips.length} staff. Check each payslip, add any one-off pay or deductions, then ask an administrator to approve it.`,
    approved: "Approved. The payslips are now final and staff can see them. Pay the staff, then record the payment below.",
    paid: "Recorded as paid. A salary payment was recorded for each payslip and the total was added to expenses as Salaries.",
    cancelled: "Cancelled. The month can be prepared again.",
    removed: "Removed from this payroll.",
  } as Record<string, string>)[String(sp.done)];

  return (
    <>
      <BackLink href="/payroll">Payroll</BackLink>
      <PageHeader title={`Payroll for ${monthLabel(r.period)}`} intro={`${r.run_no} · prepared by ${r.prepared_by_name}, ${formatDateTime(r.prepared_at)}`}
        actions={<RunChip status={r.status} />} />
      {done ? <Notice tone="ok">{done}</Notice> : null}

      <StatRow>
        <Stat value={r.staff_count} label="Staff" />
        <Stat value={nairaWhole(r.gross_kobo)} label="Gross pay" />
        <Stat value={nairaWhole(r.deductions_kobo)} label="Deductions" />
        <Stat value={nairaWhole(r.net_kobo)} label="Net pay to transfer" />
      </StatRow>

      {r.status === "approved" || r.status === "paid" ? (
        <p className="mb-4 text-sm">Approved by <b>{r.approved_by_name}</b>, {formatDateTime(r.approved_at)}.
          {r.status === "paid" ? <> Paid on <b>{formatDate(r.paid_on)}</b> by {METHOD_LABELS[r.pay_method ?? ""] ?? r.pay_method}{r.pay_reference ? ` (${r.pay_reference})` : ""}, recorded by {r.paid_by_name}.
            {r.expense_id ? <> Expense <Link href={`/expenses/${r.expense_id}`} className="text-teal underline">{r.expense_no}</Link>.</> : null}</> : null}</p>
      ) : null}
      {r.status === "cancelled" ? <Notice tone="warn">Cancelled by {r.cancelled_by_name}, {formatDateTime(r.cancelled_at)}: {r.cancel_reason}</Notice> : null}
      {noBank.length && r.status !== "cancelled" ? (
        <Notice tone="warn">No bank account on record for {noBank.map((s) => s.staff_name).join(", ")}. Pay them another way or add their account in Staff pay before preparing the next payroll.</Notice>
      ) : null}

      <Section title="Payslips" aside={r.status !== "cancelled" ? <a href={`/payroll/runs/${r.id}/bank.csv`} className="text-sm font-semibold text-teal underline">Bank schedule (CSV)</a> : null}>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr><th>Staff</th><th className="hidden md:table-cell">Bank</th><th className="hidden text-right sm:table-cell">Gross</th>
                <th className="hidden text-right sm:table-cell">Deductions</th><th className="text-right">Net</th></tr>
            </thead>
            <tbody>
              {slips.map((s) => (
                <tr key={s.id}>
                  <td><Link href={`/payslips/${s.id}`} className="font-semibold underline">{s.staff_name}</Link>
                    <span className="block text-xs text-muted">{s.staff_no} · {s.position || s.structure}{s.one_offs ? ` · ${s.one_offs} one-off` : ""}</span></td>
                  <td className="hidden text-sm md:table-cell">{s.bank_name || "—"}<span className="block text-xs text-muted">{s.account_number}</span></td>
                  <td className="hidden text-right sm:table-cell"><Money k={s.gross_kobo} /></td>
                  <td className="hidden text-right sm:table-cell"><Money k={s.deductions_kobo} /></td>
                  <td className="text-right"><Money k={s.net_kobo} strong /></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold"><td>Total</td><td className="hidden md:table-cell" />
                <td className="hidden text-right sm:table-cell"><Money k={r.gross_kobo} /></td>
                <td className="hidden text-right sm:table-cell"><Money k={r.deductions_kobo} /></td>
                <td className="text-right"><Money k={r.net_kobo} strong /></td></tr>
            </tfoot>
          </table>
        </div>
        {r.status === "draft" ? <p className="mt-2 text-sm text-muted">Open a payslip to add one-off pay (overtime, a bonus) or a deduction, or to leave someone out this month.</p> : null}
      </Section>

      {r.status === "draft" ? (
        <Section title="Approve">
          {admin && !mine ? (
            <>
              <p className="mb-3 text-sm">Check the totals and payslips. Once approved, payslips cannot change and staff can see theirs.</p>
              <ActionForm action={approvePayroll} submit="Approve payroll" inline confirm={`Approve ${monthLabel(r.period)} payroll: ${nairaWhole(r.net_kobo)} net to ${r.staff_count} staff?`}>
                <input type="hidden" name="id" value={r.id} />
              </ActionForm>
            </>
          ) : (
            <p className="text-sm">{mine ? "You prepared this payroll, so another administrator must approve it." : "An administrator must approve this payroll before it is paid."}</p>
          )}
        </Section>
      ) : null}

      {r.status === "approved" ? (
        <Section title="Record the payment">
          <p className="mb-3 text-sm">After paying the staff (usually one bulk transfer from the bank schedule), record it here. This records a salary payment on each payslip and adds the total to expenses.</p>
          <ActionForm action={payPayroll} submit="Record as paid" confirm="Record this payroll as paid? This cannot be undone.">
            <input type="hidden" name="id" value={r.id} />
            <Field label="Date paid" name="paid_on" type="date" required defaultValue={today} />
            <SelectField label="How" name="method" options={PAY_METHODS.map((m) => ({ value: m, label: METHOD_LABELS[m] }))} />
            <Field label="Reference" name="reference" placeholder="e.g. GTB/SAL/1226" hint="Required except for cash" />
          </ActionForm>
        </Section>
      ) : null}

      {admin && (r.status === "draft" || r.status === "approved") ? (
        <Section title="Cancel">
          <p className="mb-3 text-sm text-muted">Cancel if it was prepared wrongly; the record stays and the month can be prepared again. A paid payroll cannot be cancelled.</p>
          <ActionForm action={cancelPayroll} submit="Cancel payroll" buttonClass="btn btn-danger" className="grid max-w-xl gap-3 sm:grid-cols-[1fr_auto]"
            confirm="Cancel this payroll?">
            <input type="hidden" name="id" value={r.id} />
            <Field label="Reason" name="reason" required placeholder="e.g. Wrong allowances; preparing again" />
          </ActionForm>
        </Section>
      ) : null}
    </>
  );
}
