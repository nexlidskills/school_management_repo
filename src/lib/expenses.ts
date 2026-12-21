import "server-only";
import { sql } from "drizzle-orm";
import { one, rows, type Tx } from "@/lib/db";
import { PAGE_SIZE, pageSql } from "@/lib/paging";

// Bursars and administrators only (Row-Level Security).

export type ExpenseRow = {
  id: number; expense_no: string; category_id: number; category: string; spent_on: string; description: string; payee: string;
  amount_kobo: number; payment_status: string; paid_on: string | null; method: string | null; reference: string;
  source: string; payroll_run_id: number | null; status: string; void_reason: string; voided_by_name: string; voided_at: string | null;
  recorded_by_name: string; created_at: string; receipts: number;
};

const COLS = sql`e.id, e.expense_no, e.category_id, c.name as category, e.spent_on, e.description, e.payee, e.amount_kobo,
  e.payment_status, e.paid_on, e.method, e.reference, e.source, e.payroll_run_id, e.status, e.void_reason, e.voided_by_name,
  e.voided_at, e.recorded_by_name, e.created_at,
  (select count(*)::int from expense_receipts r where r.expense_id = e.id) as receipts`;

export type PagedExpense = ExpenseRow & { total_rows: number; valid_n: number; valid_sum: number; unpaid_sum: number; salary_sum: number };

/** Expenses matching the filters, one page at a time, with totals over every matching expense. */
export async function listExpenses(tx: Tx, f: { from: string; to: string; category?: number | null; state?: string | null; q?: string | null }, page = 1, size = PAGE_SIZE) {
  const like = f.q ? `%${f.q.replace(/[%_\\]/g, (m) => "\\" + m)}%` : null;
  return rows<PagedExpense>(tx, sql`
    select ${COLS}, count(*) over ()::int as total_rows,
      count(*) filter (where e.status = 'valid') over ()::int as valid_n,
      coalesce(sum(e.amount_kobo) filter (where e.status = 'valid') over (), 0)::bigint as valid_sum,
      coalesce(sum(e.amount_kobo) filter (where e.status = 'valid' and e.payment_status = 'unpaid') over (), 0)::bigint as unpaid_sum,
      coalesce(sum(e.amount_kobo) filter (where e.status = 'valid' and e.source = 'payroll') over (), 0)::bigint as salary_sum
    from expenses e join expense_categories c on c.id = e.category_id
    where e.spent_on between ${f.from}::date and ${f.to}::date
      ${f.category ? sql`and e.category_id = ${f.category}` : sql``}
      ${f.state === "unpaid" ? sql`and e.payment_status = 'unpaid' and e.status = 'valid'` : sql``}
      ${f.state === "voided" ? sql`and e.status = 'voided'` : sql``}
      ${f.state === "valid" ? sql`and e.status = 'valid'` : sql``}
      ${like ? sql`and (e.description ilike ${like} or e.payee ilike ${like} or e.expense_no ilike ${like} or e.reference ilike ${like})` : sql``}
    order by e.spent_on desc, e.id desc
    ${pageSql(page, size)}`);
}

export async function expenseById(tx: Tx, id: number) {
  return one<ExpenseRow & { run_no: string | null }>(tx, sql`
    select ${COLS}, r.run_no from expenses e join expense_categories c on c.id = e.category_id
    left join payroll_runs r on r.id = e.payroll_run_id where e.id = ${id}`);
}

export type ReceiptRow = { id: number; file_name: string; content_type: string; size_bytes: number; uploaded_by_name: string; created_at: string };

export async function receipts(tx: Tx, expenseId: number) {
  return rows<ReceiptRow>(tx, sql`
    select id, file_name, content_type, size_bytes, uploaded_by_name, created_at from expense_receipts
    where expense_id = ${expenseId} order by id`);
}

export type Category = { id: number; name: string; is_system: boolean; status: string; sort_order: number; used: number };

export async function categories(tx: Tx) {
  return rows<Category>(tx, sql`
    select c.id, c.name, c.is_system, c.status, c.sort_order, (select count(*)::int from expenses e where e.category_id = c.id) as used
    from expense_categories c order by c.status, c.sort_order, c.name`);
}

/** Income (fee payments received, reversals excluded) against expenditure (valid expenses) for a period. */
export async function incomeAndExpenditure(tx: Tx, from: string, to: string, withIncome: boolean) {
  const spend = await rows<{ category: string; is_system: boolean; amount: number; unpaid: number; items: number }>(tx, sql`
    select c.name as category, c.is_system, sum(e.amount_kobo)::bigint as amount,
           coalesce(sum(e.amount_kobo) filter (where e.payment_status = 'unpaid'), 0)::bigint as unpaid, count(*)::int as items
    from expenses e join expense_categories c on c.id = e.category_id
    where e.status = 'valid' and e.spent_on between ${from}::date and ${to}::date
    group by c.name, c.is_system, c.sort_order order by sum(e.amount_kobo) desc`);
  const income = withIncome ? await rows<{ method: string; amount: number; items: number }>(tx, sql`
    select method, sum(amount_kobo)::bigint as amount, count(*)::int as items from payments
    where status = 'valid' and received_on between ${from}::date and ${to}::date group by method order by 2 desc`) : [];
  const months = await rows<{ month: string; income: number; spent: number }>(tx, sql`
    with m as (select generate_series(date_trunc('month', ${from}::date), date_trunc('month', ${to}::date), interval '1 month')::date as month)
    select m.month::text as month,
      ${withIncome ? sql`coalesce((select sum(amount_kobo) from payments p where p.status = 'valid'
        and p.received_on between greatest(m.month, ${from}::date) and least((m.month + interval '1 month - 1 day')::date, ${to}::date)), 0)::bigint` : sql`0::bigint`} as income,
      coalesce((select sum(amount_kobo) from expenses e where e.status = 'valid'
        and e.spent_on between greatest(m.month, ${from}::date) and least((m.month + interval '1 month - 1 day')::date, ${to}::date)), 0)::bigint as spent
    from m order by m.month`);
  return { spend, income, months };
}

/** Periods to choose from: each term, plus this calendar year. */
export async function periods(tx: Tx) {
  return rows<{ key: string; label: string; from: string; to: string }>(tx, sql`
    select 'term-' || t.id as key, t.name || ', ' || s.name as label, t.starts_on::text as from, t.ends_on::text as to
    from terms t join academic_sessions s on s.id = t.session_id
    where t.starts_on <= app.lagos_today() order by t.starts_on desc limit 6`);
}
