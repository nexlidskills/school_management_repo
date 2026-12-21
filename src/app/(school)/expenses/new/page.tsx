import type { Metadata } from "next";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { categories } from "@/lib/expenses";
import { METHOD_LABELS } from "@/lib/money";
import { PageHeader } from "@/components/ui";
import { ExpenseForm } from "./expense-form";
import { ExpenseTabs, expensesUser, lagosToday } from "../ui";

export const metadata: Metadata = { title: "Record an expense" };

export default async function NewExpensePage() {
  const me = await expensesUser();
  const cats = await withContext(contextOf(me), (tx) => categories(tx));
  return (
    <>
      <PageHeader title="Record an expense" intro="Record what was spent, when and to whom. Attach the receipt on the next page. Salaries are recorded by paying a payroll, not here." />
      <ExpenseTabs current="/expenses/new" />
      <div className="max-w-3xl">
        <ExpenseForm today={lagosToday()}
          categories={cats.filter((c) => c.status === "active" && !c.is_system).map((c) => ({ value: c.id, label: c.name }))}
          methods={Object.entries(METHOD_LABELS).map(([value, label]) => ({ value, label }))} />
      </div>
    </>
  );
}
