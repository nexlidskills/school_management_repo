import type { Metadata } from "next";
import { contextOf, getSchoolFeatures } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { incomeAndExpenditure, periods } from "@/lib/expenses";
import { METHOD_LABELS, naira, nairaWhole } from "@/lib/money";
import { monthLabel } from "@/lib/payroll";
import { Empty, Notice, PageHeader, Section, Stat, StatRow, formatDate } from "@/components/ui";
import { Money } from "../../fees/ui";
import { ExpenseTabs, expensesUser, lagosToday } from "../ui";

export const metadata: Metadata = { title: "Income and expenditure" };

const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

export default async function SummaryPage({ searchParams }: PageProps<"/expenses/summary">) {
  const me = await expensesUser();
  const sp = await searchParams;
  const withIncome = (await getSchoolFeatures(me.membership.schoolId)).has("finance");
  const data = await withContext(contextOf(me), async (tx) => {
    const terms = await periods(tx);
    const pick = terms.find((t) => t.key === sp.period);
    const from = pick?.from ?? (isDay(sp.from) ? sp.from : terms[0]?.from ?? `${lagosToday().slice(0, 4)}-01-01`);
    const to = pick?.to ?? (isDay(sp.to) ? sp.to : terms[0]?.to ?? lagosToday());
    return { terms, from, to, ...(await incomeAndExpenditure(tx, from, to, withIncome)) };
  });
  const income = data.income.reduce((n, r) => n + Number(r.amount), 0);
  const spent = data.spend.reduce((n, r) => n + Number(r.amount), 0);
  const unpaid = data.spend.reduce((n, r) => n + Number(r.unpaid), 0);
  const surplus = income - spent;

  return (
    <>
      <PageHeader title="Income and expenditure" intro="Fees received against what the school spent, for a term or any dates. Reversed payments and voided expenses are left out." />
      <ExpenseTabs current="/expenses/summary" />

      <form className="mb-6 flex flex-wrap items-end gap-3" method="get">
        <div><label htmlFor="f-period" className="label">Term</label>
          <select id="f-period" name="period" defaultValue={String(sp.period ?? "")} className="input">
            <option value="">Dates below</option>{data.terms.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select></div>
        <div><label htmlFor="f-from" className="label">From</label><input id="f-from" type="date" name="from" defaultValue={data.from} className="input" /></div>
        <div><label htmlFor="f-to" className="label">To</label><input id="f-to" type="date" name="to" defaultValue={data.to} className="input" /></div>
        <button className="btn btn-ghost">Show</button>
      </form>

      {!withIncome ? <Notice>Your school&apos;s plan does not include fees, so income is not shown.</Notice> : null}
      <StatRow>
        {withIncome ? <Stat value={nairaWhole(income)} label="Fees received" /> : null}
        <Stat value={nairaWhole(spent)} label="Spent" note={unpaid ? `${nairaWhole(unpaid)} not yet paid` : undefined} />
        {withIncome ? <Stat value={nairaWhole(surplus)} label={surplus >= 0 ? "Surplus" : "Deficit"} /> : null}
      </StatRow>
      <p className="-mt-5 mb-6 text-sm text-muted">{formatDate(data.from)} to {formatDate(data.to)}</p>

      <div className="grid gap-x-8 lg:grid-cols-2">
        <Section title="Expenditure by category">
          {data.spend.length ? (
            <table className="tbl">
              <thead><tr><th>Category</th><th className="text-right">Amount</th><th className="text-right">Share</th></tr></thead>
              <tbody>
                {data.spend.map((r) => (
                  <tr key={r.category}>
                    <td>{r.category}<span className="block text-xs text-muted">{r.items} item{r.items === 1 ? "" : "s"}{Number(r.unpaid) ? ` · ${naira(r.unpaid)} not yet paid` : ""}</span></td>
                    <td className="text-right"><Money k={r.amount} /></td>
                    <td className="text-right tabular-nums text-muted">{spent ? `${Math.round((Number(r.amount) / spent) * 100)}%` : ""}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="font-semibold"><td>Total</td><td className="text-right"><Money k={spent} /></td><td /></tr></tfoot>
            </table>
          ) : <Empty>Nothing spent in this period.</Empty>}
        </Section>

        {withIncome ? (
          <Section title="Income by method">
            {data.income.length ? (
              <table className="tbl">
                <thead><tr><th>Fees received by</th><th className="text-right">Amount</th></tr></thead>
                <tbody>
                  {data.income.map((r) => (
                    <tr key={r.method}><td>{METHOD_LABELS[r.method] ?? r.method}<span className="block text-xs text-muted">{r.items} payment{r.items === 1 ? "" : "s"}</span></td>
                      <td className="text-right"><Money k={r.amount} /></td></tr>
                  ))}
                </tbody>
                <tfoot><tr className="font-semibold"><td>Total</td><td className="text-right"><Money k={income} /></td></tr></tfoot>
              </table>
            ) : <Empty>No fees received in this period.</Empty>}
          </Section>
        ) : null}
      </div>

      <Section title="Month by month">
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Month</th>{withIncome ? <th className="text-right">Income</th> : null}<th className="text-right">Spent</th>{withIncome ? <th className="text-right">Surplus</th> : null}</tr></thead>
            <tbody>
              {data.months.map((m) => (
                <tr key={m.month}><td>{monthLabel(m.month)}</td>
                  {withIncome ? <td className="text-right"><Money k={m.income} /></td> : null}
                  <td className="text-right"><Money k={m.spent} /></td>
                  {withIncome ? <td className="text-right"><Money k={Number(m.income) - Number(m.spent)} strong /></td> : null}</tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}
