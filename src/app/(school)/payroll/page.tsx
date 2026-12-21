import type { Metadata } from "next";
import Link from "next/link";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { roleCan } from "@/lib/permissions";
import { listRuns, monthLabel, nextPeriod, staffPay } from "@/lib/payroll";
import { nairaWhole } from "@/lib/money";
import { ActionForm } from "@/components/action-form";
import { Empty, Field, Notice, PageHeader, Section, Stat, StatRow, formatDate } from "@/components/ui";
import { preparePayroll } from "@/app/actions/payroll";
import { Money } from "../fees/ui";
import { PayrollTabs, RunChip, payrollUser } from "./ui";

export const metadata: Metadata = { title: "Payroll" };

export default async function PayrollPage() {
  const me = await payrollUser();
  const { runs, next, staff } = await withContext(contextOf(me), async (tx) => ({
    runs: await listRuns(tx), next: await nextPeriod(tx), staff: await staffPay(tx),
  }));
  const onPayroll = staff.filter((s) => s.on_payroll && s.structure_id);
  const missing = staff.filter((s) => !s.pay_id || (s.on_payroll && !s.structure_id));
  const waiting = runs.filter((r) => r.status === "draft" || r.status === "approved");
  const paid = runs.filter((r) => r.status === "paid");
  const canApprove = roleCan(me.membership.role, "payroll.approve");

  return (
    <>
      <PageHeader title="Payroll"
        intro="Each month the bursar prepares the payroll from the salary structures and staff pay details, an administrator who did not prepare it approves it, and then it is marked paid. Approved payslips never change." />
      <PayrollTabs current="/payroll" />

      <StatRow>
        <Stat value={onPayroll.length} label="Staff on payroll" />
        <Stat value={nairaWhole(onPayroll.reduce((n, s) => n + Number(s.monthly_net ?? 0), 0))} label="Expected monthly net pay" />
        <Stat value={paid[0] ? nairaWhole(paid[0].net_kobo) : "—"} label={paid[0] ? `Paid for ${monthLabel(paid[0].period)}` : "Nothing paid yet"} />
        <Stat value={waiting.length} label="Waiting for approval or payment" />
      </StatRow>

      {waiting.map((r) => (
        <Notice key={r.id} tone="warn">
          {monthLabel(r.period)} payroll ({r.run_no}) is {r.status === "draft"
            ? <>prepared by {r.prepared_by_name} and waiting for {canApprove && r.prepared_by !== me.userId ? "your" : "an administrator's"} approval.</>
            : <>approved and waiting to be marked paid.</>}{" "}
          <Link href={`/payroll/runs/${r.id}`} className="font-semibold underline">Open it</Link>
        </Notice>
      ))}
      {missing.length ? (
        <Notice tone="warn">{missing.length} current staff {missing.length === 1 ? "member has" : "members have"} no salary structure and will not be on payroll: {missing.map((s) => s.name).join(", ")}. <Link href="/payroll/staff" className="underline">Set up staff pay</Link>.</Notice>
      ) : null}

      <Section title="Prepare a payroll">
        <ActionForm action={preparePayroll} submit="Prepare payroll" className="grid max-w-xl gap-3 sm:grid-cols-[1fr_auto]">
          <Field label="Month" name="month" type="month" required defaultValue={next.slice(0, 7)}
            hint="Payslips are worked out from today's structures and staff pay. You can adjust each payslip before approval." />
        </ActionForm>
      </Section>

      <Section title="Payroll runs">
        {runs.length ? (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr><th>Month</th><th className="text-right">Staff</th><th className="hidden text-right md:table-cell">Gross</th>
                  <th className="hidden text-right md:table-cell">Deductions</th><th className="text-right">Net pay</th><th>Status</th></tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td><Link href={`/payroll/runs/${r.id}`} className="font-semibold underline">{monthLabel(r.period)}</Link>
                      <span className="block text-xs text-muted">{r.run_no}{r.paid_on ? ` · paid ${formatDate(r.paid_on)}` : ""}</span></td>
                    <td className="text-right tabular-nums">{r.staff_count}</td>
                    <td className="hidden text-right md:table-cell"><Money k={r.gross_kobo} /></td>
                    <td className="hidden text-right md:table-cell"><Money k={r.deductions_kobo} /></td>
                    <td className="text-right"><Money k={r.net_kobo} strong /></td>
                    <td><RunChip status={r.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No payroll has been prepared yet.</Empty>}
        <p className="mt-2 text-sm text-muted">Termly does not work out PAYE tax automatically yet. Enter tax as a deduction (for example in a staff member&apos;s personal pay lines) as advised by your accountant.</p>
      </Section>
    </>
  );
}
