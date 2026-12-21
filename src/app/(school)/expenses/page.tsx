import type { Metadata } from "next";
import Link from "next/link";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { categories, listExpenses, periods } from "@/lib/expenses";
import { METHOD_LABELS, nairaWhole } from "@/lib/money";
import { Empty, PageHeader, Section, Stat, StatRow, formatDate } from "@/components/ui";
import { Money } from "../fees/ui";
import { ExpenseChip, ExpenseTabs, expensesUser, lagosToday } from "./ui";
import { pageFrom, pageInfo } from "@/lib/paging";
import { Pager } from "@/components/pager";

export const metadata: Metadata = { title: "Expenses" };

const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

export default async function ExpensesPage({ searchParams }: PageProps<"/expenses">) {
  const me = await expensesUser();
  const sp = await searchParams;
  const page = pageFrom(sp.page);
  const data = await withContext(contextOf(me), async (tx) => {
    const terms = await periods(tx);
    const from = isDay(sp.from) ? sp.from : terms[0]?.from ?? `${lagosToday().slice(0, 4)}-01-01`;
    const to = isDay(sp.to) ? sp.to : terms[0]?.to ?? lagosToday();
    const category = parseId(sp.category);
    const state = typeof sp.state === "string" ? sp.state : null;
    const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : null;
    return { from, to, category, state, q, cats: await categories(tx), list: await listExpenses(tx, { from, to, category, state, q }, page) };
  });
  const info = pageInfo(data.list, page);
  const head = data.list[0];
  const total = Number(head?.valid_sum ?? 0);
  const unpaid = Number(head?.unpaid_sum ?? 0);
  const salaries = Number(head?.salary_sum ?? 0);

  return (
    <>
      <PageHeader title="Expenses" intro="Everything the school spends, with receipts. An expense is never edited or deleted: an administrator voids a wrong one with a reason, and it is recorded again." />
      <ExpenseTabs current="/expenses" />

      <form className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(5,minmax(0,1fr))_auto]" method="get">
        <div><label htmlFor="f-from" className="label">From</label><input id="f-from" type="date" name="from" defaultValue={data.from} className="input" /></div>
        <div><label htmlFor="f-to" className="label">To</label><input id="f-to" type="date" name="to" defaultValue={data.to} className="input" /></div>
        <div><label htmlFor="f-category" className="label">Category</label>
          <select id="f-category" name="category" defaultValue={data.category ?? ""} className="input">
            <option value="">All</option>{data.cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></div>
        <div><label htmlFor="f-state" className="label">Show</label>
          <select id="f-state" name="state" defaultValue={data.state ?? ""} className="input">
            <option value="">Everything</option><option value="valid">Valid only</option><option value="unpaid">Not yet paid</option><option value="voided">Voided</option>
          </select></div>
        <div><label htmlFor="f-q" className="label">Search</label><input id="f-q" name="q" defaultValue={data.q ?? ""} placeholder="Payee, description, number" className="input" /></div>
        <div className="flex items-end"><button className="btn btn-ghost">Show</button></div>
      </form>

      <StatRow>
        <Stat value={nairaWhole(total)} label="Spent in this period" />
        <Stat value={nairaWhole(salaries)} label="of which salaries" />
        <Stat value={nairaWhole(unpaid)} label="Not yet paid" />
        <Stat value={Number(head?.valid_n ?? 0)} label="Expenses" />
      </StatRow>

      <Section title={`${formatDate(data.from)} to ${formatDate(data.to)}`}>
        {data.list.length ? (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Date</th><th>Expense</th><th className="hidden md:table-cell">Category</th><th className="text-right">Amount</th><th /></tr></thead>
              <tbody>
                {data.list.map((e) => (
                  <tr key={e.id} className={e.status === "voided" ? "text-muted" : ""}>
                    <td className="whitespace-nowrap text-sm tabular-nums">{formatDate(e.spent_on)}</td>
                    <td><Link href={`/expenses/${e.id}`} className={`font-semibold underline ${e.status === "voided" ? "line-through" : ""}`}>{e.description}</Link>
                      <span className="block text-xs text-muted">{e.expense_no}{e.payee ? ` · ${e.payee}` : ""}{e.method ? ` · ${METHOD_LABELS[e.method]}` : ""}{e.receipts ? ` · ${e.receipts} receipt${e.receipts === 1 ? "" : "s"}` : ""}</span></td>
                    <td className="hidden text-sm md:table-cell">{e.category}</td>
                    <td className="text-right"><Money k={e.amount_kobo} strong={e.status === "valid"} /></td>
                    <td><ExpenseChip e={e} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager info={info} path="/expenses" params={sp} />
          </div>
        ) : <Empty>No expenses in this period. <Link href="/expenses/new" className="text-teal underline">Record one</Link>.</Empty>}
      </Section>
    </>
  );
}
