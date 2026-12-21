import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { contextOf, requireSchoolUser } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { roleCan } from "@/lib/permissions";
import { monthLabel, myPayslips } from "@/lib/payroll";
import { Empty, PageHeader, Section, formatDate } from "@/components/ui";
import { Money } from "../fees/ui";

export const metadata: Metadata = { title: "My payslips" };

export default async function MyPayslipsPage() {
  const me = await requireSchoolUser();
  if (!roleCan(me.membership.role, "payslips.own")) redirect("/dashboard?denied=1");
  await requireFeature(me, "hr_payroll");
  const list = await withContext(contextOf(me), (tx) => myPayslips(tx));

  return (
    <>
      <PageHeader title="My payslips" intro="Your payslips appear here once the school approves each month's payroll. Only you, the bursar and administrators can see them." />
      <Section title={list.length ? `${list.length} payslip${list.length === 1 ? "" : "s"}` : "Payslips"}>
        {list.length ? (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Month</th><th className="hidden text-right sm:table-cell">Gross</th><th className="hidden text-right sm:table-cell">Deductions</th><th className="text-right">Net pay</th><th /></tr></thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.id}>
                    <td><Link href={`/payslips/${p.id}`} className="font-semibold underline">{monthLabel(p.period)}</Link>
                      <span className="block text-xs text-muted">{p.paid_on ? `Paid ${formatDate(p.paid_on)}` : "Approved, not yet paid"}</span></td>
                    <td className="hidden text-right sm:table-cell"><Money k={p.gross_kobo} /></td>
                    <td className="hidden text-right sm:table-cell"><Money k={p.deductions_kobo} /></td>
                    <td className="text-right"><Money k={p.net_kobo} strong /></td>
                    <td className="text-right"><a href={`/payslips/${p.id}/pdf`} className="btn btn-ghost btn-sm">PDF</a></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No payslips yet. {roleCan(me.membership.role, "payroll.manage") ? "Your payslips appear once you are on payroll and a payroll is approved." : "If you expected one, ask the bursar whether you are on payroll."}</Empty>}
      </Section>
    </>
  );
}
