import type { Metadata } from "next";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { categories } from "@/lib/expenses";
import { ActionForm } from "@/components/action-form";
import { Field, PageHeader, Section } from "@/components/ui";
import { saveCategory, toggleCategory } from "@/app/actions/expenses";
import { ExpenseTabs, expensesUser } from "../ui";

export const metadata: Metadata = { title: "Expense categories" };

export default async function CategoriesPage() {
  const me = await expensesUser();
  const list = await withContext(contextOf(me), (tx) => categories(tx));
  return (
    <>
      <PageHeader title="Expense categories" intro="Group expenses for the income and expenditure summary. Archived categories keep their expenses but cannot be used for new ones." />
      <ExpenseTabs current="/expenses/categories" />
      <div className="grid gap-x-8 lg:grid-cols-[2fr_1fr]">
        <Section title={`${list.length} categories`}>
          <ul className="divide-y divide-rule">
            {list.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className={c.status === "archived" ? "text-muted line-through" : ""}>{c.name}
                  <span className="ml-2 text-xs text-muted">{c.used} expense{c.used === 1 ? "" : "s"}{c.is_system ? " · used by payroll" : ""}</span></span>
                {c.is_system ? null : (
                  <ActionForm action={toggleCategory} submit={c.status === "active" ? "Archive" : "Restore"} inline buttonClass="btn btn-ghost btn-sm">
                    <input type="hidden" name="id" value={c.id} />
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
        </Section>
        <Section title="New category">
          <ActionForm action={saveCategory} submit="Add category" className="grid gap-3">
            <Field label="Name" name="name" required placeholder="e.g. Security" />
          </ActionForm>
        </Section>
      </div>
    </>
  );
}
