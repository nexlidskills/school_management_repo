import type { Metadata } from "next";
import Link from "next/link";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { staffPay } from "@/lib/payroll";
import { Empty, PageHeader, Section } from "@/components/ui";
import { Money } from "../../fees/ui";
import { PayrollTabs, payrollUser } from "../ui";

export const metadata: Metadata = { title: "Staff pay" };

const TYPE: Record<string, string> = { full_time: "Full time", part_time: "Part time", contract: "Contract", volunteer: "Volunteer" };

export default async function StaffPayPage() {
  const me = await payrollUser();
  const list = await withContext(contextOf(me), (tx) => staffPay(tx));

  return (
    <>
      <PageHeader title="Staff pay" intro="Each staff member's salary structure, bank account and personal pay lines. Changes apply from the next payroll prepared; payslips already prepared keep their amounts." />
      <PayrollTabs current="/payroll/staff" />
      <Section title={`${list.length} current staff`}>
        {list.length ? (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Staff</th><th>Structure</th><th className="hidden md:table-cell">Bank</th><th className="text-right">Monthly net</th></tr></thead>
              <tbody>
                {list.map((s) => (
                  <tr key={s.staff_id}>
                    <td><Link href={`/payroll/staff/${s.staff_id}`} className="font-semibold underline">{s.name}</Link>
                      <span className="block text-xs text-muted">{s.staff_no} · {s.position ?? "—"} · {TYPE[s.employment_type] ?? s.employment_type}</span></td>
                    <td className="text-sm">
                      {!s.pay_id ? <span className="chip chip-wait">Not set up</span>
                        : !s.on_payroll ? <span className="chip">Off payroll</span>
                        : s.structure ?? <span className="chip chip-wait">No structure</span>}
                      {s.extras ? <span className="block text-xs text-muted">+ {s.extras} personal line{s.extras === 1 ? "" : "s"}</span> : null}
                    </td>
                    <td className="hidden text-sm md:table-cell">{s.bank_name || "—"}<span className="block text-xs text-muted">{s.account_number}</span></td>
                    <td className="text-right">{s.on_payroll && s.monthly_net !== null ? <Money k={s.monthly_net} strong /> : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No staff yet. Add staff in the Staff module first.</Empty>}
      </Section>
    </>
  );
}
