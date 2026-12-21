import { redirect } from "next/navigation";
import { requireSchoolUser, type SchoolUser } from "@/lib/auth/session";
import { requireFeature } from "@/lib/guards";
import { roleCan } from "@/lib/permissions";
import { Tabs } from "@/components/ui";

/** Bursars and administrators, on a plan with expenses. */
export async function expensesUser(): Promise<SchoolUser> {
  const me = await requireSchoolUser();
  if (!roleCan(me.membership.role, "expenses.manage")) redirect("/dashboard?denied=1");
  await requireFeature(me, "expenses");
  return me;
}

export function ExpenseTabs({ current }: { current: string }) {
  return <Tabs current={current} items={[
    { href: "/expenses", label: "Expenses" },
    { href: "/expenses/new", label: "Record an expense" },
    { href: "/expenses/summary", label: "Income and expenditure" },
    { href: "/expenses/categories", label: "Categories" },
  ]} />;
}

export function ExpenseChip({ e }: { e: { status: string; payment_status: string } }) {
  if (e.status === "voided") return <span className="chip chip-bad">Voided</span>;
  if (e.payment_status === "unpaid") return <span className="chip chip-wait">Not yet paid</span>;
  return <span className="chip chip-ok">Paid</span>;
}

/** Today in Lagos as YYYY-MM-DD. */
export function lagosToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());
}
