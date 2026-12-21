import { redirect } from "next/navigation";
import { requireSchoolUser, type SchoolUser } from "@/lib/auth/session";
import { requireFeature } from "@/lib/guards";
import { roleCan } from "@/lib/permissions";
import { Tabs } from "@/components/ui";
import { RUN_STATUS } from "@/lib/payroll";

/** Bursars and administrators, on a plan with payroll. */
export async function payrollUser(): Promise<SchoolUser> {
  const me = await requireSchoolUser();
  if (!roleCan(me.membership.role, "payroll.manage")) redirect(roleCan(me.membership.role, "payslips.own") ? "/payslips" : "/dashboard?denied=1");
  await requireFeature(me, "hr_payroll");
  return me;
}

export function PayrollTabs({ current }: { current: string }) {
  return <Tabs current={current} items={[
    { href: "/payroll", label: "Payroll runs" },
    { href: "/payroll/staff", label: "Staff pay" },
    { href: "/payroll/setup", label: "Salary structures" },
  ]} />;
}

export function RunChip({ status }: { status: string }) {
  const s = RUN_STATUS[status] ?? { label: status, chip: "" };
  return <span className={`chip ${s.chip}`}>{s.label}</span>;
}
