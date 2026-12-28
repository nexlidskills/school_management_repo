import "server-only";
import { pdfBrand } from "@/lib/branding";
import { sql } from "drizzle-orm";
import { one, rows, type Tx } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { PAGE_SIZE, pageSql } from "@/lib/paging";
import type { TermRow } from "@/lib/attendance";
export { naira, nairaPlain, parseNaira, METHOD_LABELS, CATEGORY_LABELS, ADJ_KIND_LABELS, invoiceState } from "@/lib/money";

/** Terms bills can be issued or viewed for: all but far-future ones, newest first. */
export async function financeTerms(tx: Tx) {
  return rows<TermRow>(tx, sql`
    select t.id, t.name, t.session_id, s.name as session, t.starts_on, t.ends_on, t.status
    from terms t join academic_sessions s on s.id = t.session_id
    where t.status <> 'planned' or t.starts_on <= (select min(starts_on) from terms where status = 'planned')
    order by t.starts_on desc`);
}

/** The term asked for in the URL, else the current term, else the latest. */
export async function chosenFinanceTerm(tx: Tx, raw: unknown) {
  const terms = await financeTerms(tx);
  const id = parseId(raw);
  const term = terms.find((t) => t.id === id) ?? terms.find((t) => t.status === "active") ?? terms[0] ?? null;
  return { terms, term };
}

export type TermTotals = { invoices: number; billed: number; paid: number; outstanding: number; unpaid: number; part: number; settled: number };

export async function termTotals(tx: Tx, termId: number) {
  return (await one<TermTotals>(tx, sql`
    select count(*)::int as invoices, coalesce(sum(total_kobo), 0)::bigint as billed, coalesce(sum(paid_kobo), 0)::bigint as paid,
           coalesce(sum(total_kobo - paid_kobo), 0)::bigint as outstanding,
           count(*) filter (where paid_kobo = 0 and total_kobo > 0)::int as unpaid,
           count(*) filter (where paid_kobo > 0 and paid_kobo < total_kobo)::int as part,
           count(*) filter (where paid_kobo = total_kobo)::int as settled
    from invoices where term_id = ${termId} and status = 'issued'`))!;
}

export type ClassTotals = { class_label: string; invoices: number; billed: number; paid: number; outstanding: number };

export async function classTotals(tx: Tx, termId: number) {
  return rows<ClassTotals>(tx, sql`
    select i.class_label, count(*)::int as invoices, sum(i.total_kobo)::bigint as billed, sum(i.paid_kobo)::bigint as paid,
           sum(i.total_kobo - i.paid_kobo)::bigint as outstanding
    from invoices i left join classes c on c.school_id = i.school_id and i.class_label like c.name || ' %'
    where i.term_id = ${termId} and i.status = 'issued'
    group by i.class_label order by min(c.sort_order), i.class_label`);
}

/** Money received in a date range, by method (valid payments only). */
export async function collections(tx: Tx, from: string, to: string) {
  return rows<{ method: string; payments: number; amount: number }>(tx, sql`
    select method, count(*)::int as payments, sum(amount_kobo)::bigint as amount
    from payments where status = 'valid' and received_on between ${from}::date and ${to}::date
    group by method order by 3 desc`);
}

export type InvoiceListRow = {
  id: number; invoice_no: string; kind: string; title: string; student_id: number; student: string; admission_no: string;
  class_label: string; issued_on: string; due_on: string; total_kobo: number; paid_kobo: number; status: string;
};

/** Bills of a term matching the filters, one page at a time, with totals over every matching issued bill. */
export async function listInvoices(tx: Tx, f: { termId: number; cls?: string | null; state?: string | null; q?: string | null }, page = 1, size = PAGE_SIZE) {
  const q = f.q?.trim() ? `%${f.q.trim().toLowerCase()}%` : null;
  return rows<InvoiceListRow & { total_rows: number; sum_total: number; sum_paid: number }>(tx, sql`
    select i.id, i.invoice_no, i.kind, i.title, i.student_id, s.first_name || ' ' || s.last_name as student, s.admission_no,
           i.class_label, i.issued_on, i.due_on, i.total_kobo, i.paid_kobo, i.status, count(*) over ()::int as total_rows,
           coalesce(sum(i.total_kobo) filter (where i.status = 'issued') over (), 0)::bigint as sum_total,
           coalesce(sum(i.paid_kobo) filter (where i.status = 'issued') over (), 0)::bigint as sum_paid
    from invoices i join students s on s.id = i.student_id
    where i.term_id = ${f.termId}
      and (${f.cls ?? null}::text is null or i.class_label = ${f.cls ?? null})
      and (${q}::text is null or lower(s.first_name || ' ' || s.last_name) like ${q} or lower(s.admission_no) like ${q} or lower(i.invoice_no) like ${q})
      and case ${f.state ?? "all"}
            when 'unpaid' then i.status = 'issued' and i.paid_kobo = 0
            when 'part' then i.status = 'issued' and i.paid_kobo > 0 and i.paid_kobo < i.total_kobo
            when 'owing' then i.status = 'issued' and i.paid_kobo < i.total_kobo
            when 'paid' then i.status = 'issued' and i.paid_kobo = i.total_kobo
            when 'cancelled' then i.status = 'cancelled'
            else true end
    order by i.class_label, s.last_name, s.first_name, i.id
    ${pageSql(page, size)}`);
}

export type InvoiceDetail = InvoiceListRow & {
  family_id: number | null; term_id: number; term_name: string; session: string; issued_by_name: string; created_at: string;
  cancelled_by_name: string; cancelled_at: string | null; cancel_reason: string; family: string | null;
};

export async function invoiceById(tx: Tx, id: number) {
  return one<InvoiceDetail>(tx, sql`
    select i.id, i.invoice_no, i.kind, i.title, i.student_id, s.first_name || ' ' || s.last_name as student, s.admission_no,
           i.class_label, i.issued_on, i.due_on, i.total_kobo, i.paid_kobo, i.status, i.family_id, i.term_id,
           t.name as term_name, se.name as session, i.issued_by_name, i.created_at, i.cancelled_by_name, i.cancelled_at,
           i.cancel_reason, f.name as family
    from invoices i join students s on s.id = i.student_id join terms t on t.id = i.term_id
    join academic_sessions se on se.id = t.session_id left join families f on f.id = i.family_id
    where i.id = ${id}`);
}

export type Arrears = { owing: number; bills: string[] };

/**
 * Unpaid on the student's earlier bills (issued before this one), e.g. last
 * session's fees. Shown on a bill as arrears brought forward; those bills
 * still carry the debt, so it is never added to this bill's own total.
 */
export async function earlierArrears(tx: Tx, inv: { id: number; student_id: number; issued_on: string }) {
  const r = await one<{ owing: number; bills: string[] | null }>(tx, sql`
    select coalesce(sum(total_kobo - paid_kobo), 0)::bigint as owing, array_agg(invoice_no order by issued_on, id) as bills
    from invoices
    where student_id = ${inv.student_id} and status = 'issued' and total_kobo > paid_kobo and id <> ${inv.id}
      and (issued_on, id) < (${inv.issued_on}::date, ${inv.id})`);
  return { owing: Number(r?.owing ?? 0), bills: r?.bills ?? [] } satisfies Arrears;
}

export type LineRow = { id: number; kind: string; description: string; amount_kobo: number; added_by_name: string; created_at: string };

export async function invoiceLines(tx: Tx, id: number) {
  return rows<LineRow>(tx, sql`
    select id, kind, description, amount_kobo, added_by_name, created_at from invoice_lines where invoice_id = ${id}
    order by case kind when 'fee' then 0 when 'discount' then 1 else 2 end, id`);
}

export type AllocationRow = {
  id: number; payment_id: number; receipt_no: string; received_on: string; method: string; amount_kobo: number;
  from_credit: boolean; payment_status: string; invoice_id: number; invoice_no: string; student: string; created_at: string;
};

export async function invoiceAllocations(tx: Tx, invoiceId: number) {
  return rows<AllocationRow>(tx, sql`
    select a.id, a.payment_id, p.receipt_no, p.received_on, p.method, a.amount_kobo, a.from_credit, p.status as payment_status,
           a.invoice_id, i.invoice_no, s.first_name || ' ' || s.last_name as student, a.created_at
    from payment_allocations a join payments p on p.id = a.payment_id join invoices i on i.id = a.invoice_id
    join students s on s.id = i.student_id
    where a.invoice_id = ${invoiceId} order by a.created_at, a.id`);
}

export async function paymentAllocations(tx: Tx, paymentId: number) {
  return rows<AllocationRow & { title: string; class_label: string; bill_total: number; bill_paid: number; bill_status: string }>(tx, sql`
    select a.id, a.payment_id, p.receipt_no, p.received_on, p.method, a.amount_kobo, a.from_credit, p.status as payment_status,
           a.invoice_id, i.invoice_no, s.first_name || ' ' || s.last_name as student, a.created_at, i.title, i.class_label,
           i.total_kobo as bill_total, i.paid_kobo as bill_paid, i.status as bill_status
    from payment_allocations a join payments p on p.id = a.payment_id join invoices i on i.id = a.invoice_id
    join students s on s.id = i.student_id
    where a.payment_id = ${paymentId} order by a.created_at, a.id`);
}

export type PaymentRow = {
  id: number; receipt_no: string; student_id: number; student: string; admission_no: string; family: string | null;
  received_on: string; method: string; reference: string; payer_name: string; amount_kobo: number; allocated: number;
  status: string; recorded_by_name: string; created_at: string; note: string; reversed_at: string | null; pending_reversal: boolean;
};

const PAYMENT_COLUMNS = sql`
  p.id, p.receipt_no, p.student_id, s.first_name || ' ' || s.last_name as student, s.admission_no, f.name as family,
  p.received_on, p.method, p.reference, p.payer_name, p.amount_kobo, p.status, p.recorded_by_name, p.created_at, p.note, p.reversed_at,
  coalesce((select sum(a.amount_kobo) from payment_allocations a where a.payment_id = p.id), 0)::bigint as allocated,
  exists (select 1 from payment_reversals r where r.payment_id = p.id and r.status = 'pending') as pending_reversal`;

export type PagedPayment = PaymentRow & { total_rows: number; valid_n: number; valid_sum: number };

/** Payments matching the filters, one page at a time, with counts and the valid total over every matching payment. */
export async function listPayments(tx: Tx, f: { from: string; to: string; method?: string | null; q?: string | null }, page = 1, size = PAGE_SIZE) {
  const q = f.q?.trim() ? `%${f.q.trim().toLowerCase()}%` : null;
  return rows<PagedPayment>(tx, sql`
    select ${PAYMENT_COLUMNS}, count(*) over ()::int as total_rows,
           count(*) filter (where p.status = 'valid') over ()::int as valid_n,
           coalesce(sum(p.amount_kobo) filter (where p.status = 'valid') over (), 0)::bigint as valid_sum
    from payments p join students s on s.id = p.student_id left join families f on f.id = p.family_id
    where p.received_on between ${f.from}::date and ${f.to}::date
      and (${f.method ?? null}::text is null or p.method = ${f.method ?? null})
      and (${q}::text is null or lower(s.first_name || ' ' || s.last_name) like ${q} or lower(p.receipt_no) like ${q}
           or lower(p.reference) like ${q} or lower(p.payer_name) like ${q} or lower(coalesce(f.name, '')) like ${q})
    order by p.received_on desc, p.id desc
    ${pageSql(page, size)}`);
}

export async function paymentById(tx: Tx, id: number) {
  return one<PaymentRow>(tx, sql`
    select ${PAYMENT_COLUMNS}
    from payments p join students s on s.id = p.student_id left join families f on f.id = p.family_id
    where p.id = ${id}`);
}

export type ReversalRow = {
  id: number; payment_id: number; receipt_no: string; amount_kobo: number; student: string; reason: string; status: string;
  requested_by: number | null; requested_by_name: string; requested_at: string; decided_by_name: string; decided_at: string | null;
  decision_note: string; payer_name: string; received_on: string;
};

export async function reversals(tx: Tx, f: { paymentId?: number; pendingOnly?: boolean }) {
  return rows<ReversalRow>(tx, sql`
    select r.id, r.payment_id, p.receipt_no, p.amount_kobo, s.first_name || ' ' || s.last_name as student, r.reason, r.status,
           r.requested_by, r.requested_by_name, r.requested_at, r.decided_by_name, r.decided_at, r.decision_note, p.payer_name, p.received_on
    from payment_reversals r join payments p on p.id = r.payment_id join students s on s.id = p.student_id
    where (${f.paymentId ?? null}::bigint is null or r.payment_id = ${f.paymentId ?? null})
      and (not ${f.pendingOnly ?? false} or r.status = 'pending')
    order by r.requested_at desc`);
}

export type AdjustmentRow = {
  id: number; student_id: number; student: string; admission_no: string; kind: string; item: string | null; percent: string | null;
  amount_kobo: number | null; term: string | null; reason: string; status: string; requested_by: number | null;
  requested_by_name: string; requested_at: string; decided_by_name: string; decided_at: string | null; decision_note: string;
};

export async function adjustments(tx: Tx, f: { status?: string | null; studentId?: number }) {
  return rows<AdjustmentRow>(tx, sql`
    select a.id, a.student_id, s.first_name || ' ' || s.last_name as student, s.admission_no, a.kind, fi.name as item,
           a.percent::text as percent, a.amount_kobo, case when t.id is null then null else t.name || ' ' || se.name end as term,
           a.reason, a.status, a.requested_by, a.requested_by_name, a.requested_at, a.decided_by_name, a.decided_at, a.decision_note
    from fee_adjustments a join students s on s.id = a.student_id left join fee_items fi on fi.id = a.fee_item_id
    left join terms t on t.id = a.term_id left join academic_sessions se on se.id = t.session_id
    where (${f.status ?? null}::text is null or a.status = ${f.status ?? null})
      and (${f.studentId ?? null}::bigint is null or a.student_id = ${f.studentId ?? null})
    order by case a.status when 'pending' then 0 else 1 end, a.requested_at desc`);
}

export function adjustmentValue(a: { percent: string | null; amount_kobo: number | null; item: string | null }, fmt: (k: number) => string) {
  const off = a.item ?? "the term bill";
  return a.percent != null ? `${Number(a.percent)}% off ${off}` : `${fmt(Number(a.amount_kobo))} off ${off}`;
}

export type FeeItem = { id: number; name: string; category: string; is_optional: boolean; status: string; sort_order: number; subscribers: number };

export async function feeItems(tx: Tx) {
  return rows<FeeItem>(tx, sql`
    select fi.id, fi.name, fi.category, fi.is_optional, fi.status, fi.sort_order,
           (select count(*)::int from fee_subscriptions fs where fs.fee_item_id = fi.id and fs.status = 'active') as subscribers
    from fee_items fi order by fi.status, fi.sort_order, fi.name`);
}

export type ScheduleRow = { id: number; fee_item_id: number; item: string; level: string | null; class_id: number | null; class_name: string | null; amount_kobo: number; is_optional: boolean };

export async function termSchedules(tx: Tx, termId: number) {
  return rows<ScheduleRow>(tx, sql`
    select fs.id, fs.fee_item_id, fi.name as item, fs.level, fs.class_id, c.name as class_name, fs.amount_kobo, fi.is_optional
    from fee_schedules fs join fee_items fi on fi.id = fs.fee_item_id left join classes c on c.id = fs.class_id
    where fs.term_id = ${termId}
    order by fi.sort_order, fi.name, (fs.class_id is not null), (fs.level is not null),
             array_position(array['nursery','primary','junior_secondary','senior_secondary'], fs.level), c.sort_order`);
}

/** Students without a bill for the term, by class (to show what "Issue bills" would do). */
export async function unbilledByClass(tx: Tx, term: { id: number; session_id: number }) {
  return rows<{ class_id: number; class_name: string; students: number; unbilled: number }>(tx, sql`
    select c.id as class_id, c.name as class_name, count(distinct e.student_id)::int as students,
           count(distinct e.student_id) filter (where not exists (
             select 1 from invoices i where i.student_id = e.student_id and i.term_id = ${term.id} and i.kind = 'term' and i.status = 'issued'))::int as unbilled
    from enrollments e join students s on s.id = e.student_id and s.status = 'active'
    join class_arms a on a.id = e.class_arm_id join classes c on c.id = a.class_id
    where e.session_id = ${term.session_id} and e.status = 'active'
    group by c.id, c.name, c.sort_order order by c.sort_order`);
}

// ---------------------------------------------------------------------------
// Accounts: a family (or a student with no family) and its statement
// ---------------------------------------------------------------------------
export type AccountStudent = { id: number; name: string; admission_no: string; status: string; class_label: string | null };

export type Account = {
  key: number;                  // the student id used to open the account
  name: string;                 // "Eze family" or the student's name
  family_id: number | null;
  students: AccountStudent[];
  billed: number; paid: number; balance: number; credit: number;
};

export async function accountFor(tx: Tx, studentId: number): Promise<Account | null> {
  const head = await one<{ family_id: number | null; family: string | null; name: string }>(tx, sql`
    select s.family_id, f.name as family, s.first_name || ' ' || s.last_name as name
    from students s left join families f on f.id = s.family_id where s.id = ${studentId}`);
  if (!head) return null;
  const students = await rows<AccountStudent>(tx, sql`
    select s.id, s.first_name || ' ' || s.last_name as name, s.admission_no, s.status,
           (select c.name || ' ' || a.name from enrollments e join class_arms a on a.id = e.class_arm_id join classes c on c.id = a.class_id
             where e.student_id = s.id and e.status = 'active' limit 1) as class_label
    from students s where s.id = any (app.account_students(${studentId})) order by s.date_of_birth desc`);
  if (!students.length) return null;
  const t = (await one<{ billed: number; paid: number; credit: number }>(tx, sql`
    select coalesce((select sum(total_kobo) from invoices where student_id = any (app.account_students(${studentId})) and status = 'issued'), 0)::bigint as billed,
           coalesce((select sum(paid_kobo) from invoices where student_id = any (app.account_students(${studentId})) and status = 'issued'), 0)::bigint as paid,
           app.account_credit(${studentId}) as credit`))!;
  return {
    key: studentId, name: head.family ?? head.name, family_id: head.family_id, students,
    billed: Number(t.billed), paid: Number(t.paid), balance: Number(t.billed) - Number(t.paid), credit: Number(t.credit),
  };
}

export async function accountInvoices(tx: Tx, studentId: number) {
  return rows<InvoiceListRow & { term: string }>(tx, sql`
    select i.id, i.invoice_no, i.kind, i.title, i.student_id, s.first_name || ' ' || s.last_name as student, s.admission_no,
           i.class_label, i.issued_on, i.due_on, i.total_kobo, i.paid_kobo, i.status, t.name || ' ' || se.name as term
    from invoices i join students s on s.id = i.student_id join terms t on t.id = i.term_id join academic_sessions se on se.id = t.session_id
    where i.student_id = any (app.account_students(${studentId}))
    order by i.issued_on desc, i.id desc`);
}

export async function accountPayments(tx: Tx, studentId: number) {
  return rows<PaymentRow>(tx, sql`
    select ${PAYMENT_COLUMNS}
    from payments p join students s on s.id = p.student_id left join families f on f.id = p.family_id
    where p.student_id = any (app.account_students(${studentId}))
    order by p.received_on desc, p.id desc`);
}

export type StatementLine = { date: string; ref: string; description: string; debit: number; credit: number; balance: number; href: string };

/**
 * The account's statement: bills (debits) and payments (credits) by date,
 * with a reversed payment shown as received and then reversed, and a running
 * balance. A negative balance is credit in the family's favour.
 */
export async function statement(tx: Tx, studentId: number): Promise<StatementLine[]> {
  const raw = await rows<{ date: string; sort: string; ref: string; description: string; debit: number; credit: number; href: string }>(tx, sql`
    select i.issued_on as date, i.created_at::text as sort, i.invoice_no as ref,
           i.title || ' – ' || s.first_name || coalesce(' (' || nullif(i.class_label, '') || ')', '') as description,
           i.total_kobo as debit, 0::bigint as credit, '/fees/invoices/' || i.id as href
    from invoices i join students s on s.id = i.student_id
    where i.student_id = any (app.account_students(${studentId})) and i.status = 'issued'
    union all
    select p.received_on, p.created_at::text, p.receipt_no,
           'Payment, ' || replace(p.method, '_', ' ') || coalesce(' ' || nullif(p.reference, ''), '') || ' – ' || p.payer_name,
           0, p.amount_kobo, '/fees/payments/' || p.id
    from payments p where p.student_id = any (app.account_students(${studentId}))
    union all
    select (p.reversed_at at time zone 'Africa/Lagos')::date, p.reversed_at::text, p.receipt_no,
           'Reversal of payment ' || p.receipt_no, p.amount_kobo, 0, '/fees/payments/' || p.id
    from payments p where p.student_id = any (app.account_students(${studentId})) and p.status = 'reversed'
    order by 1, 2`);
  let bal = 0;
  return raw.map((r) => {
    bal += Number(r.debit) - Number(r.credit);
    return { date: r.date, ref: r.ref, description: r.description, debit: Number(r.debit), credit: Number(r.credit), balance: bal, href: r.href };
  });
}

/** Students matching a name or admission number, for recording payments. */
export async function findStudents(tx: Tx, q: string) {
  const like = `%${q.trim().toLowerCase()}%`;
  return rows<{ id: number; name: string; admission_no: string; family: string | null; class_label: string | null; status: string }>(tx, sql`
    select s.id, s.first_name || ' ' || s.last_name as name, s.admission_no, f.name as family, s.status,
           (select c.name || ' ' || a.name from enrollments e join class_arms a on a.id = e.class_arm_id join classes c on c.id = a.class_id
             where e.student_id = s.id and e.status = 'active' limit 1) as class_label
    from students s left join families f on f.id = s.family_id
    where lower(s.first_name || ' ' || s.last_name) like ${like} or lower(s.last_name || ' ' || s.first_name) like ${like}
       or lower(s.admission_no) like ${like} or lower(coalesce(f.name, '')) like ${like}
    order by s.last_name, s.first_name limit 30`);
}

/** Totals for the signed-in parent's children (Row-Level Security limits the rows). */
export async function childBalances(tx: Tx) {
  return rows<{ student_id: number; billed: number; paid: number; latest_invoice: number | null }>(tx, sql`
    select student_id, sum(total_kobo)::bigint as billed, sum(paid_kobo)::bigint as paid,
           (array_agg(id order by issued_on desc, id desc))[1] as latest_invoice
    from invoices where status = 'issued' group by student_id`);
}

/** School details for receipts and statements. */
export async function schoolHeader(tx: Tx) {
  const brand = await pdfBrand(tx);
  const h = (await one<{ name: string; address: string; phone: string; email: string; motto: string }>(tx, sql`
    select name, concat_ws(', ', nullif(address, ''), nullif(city, ''), nullif(state, '')) as address, coalesce(phone, '') as phone, coalesce(email::text, '') as email,
           coalesce(motto, '') as motto
    from schools where id = app.current_school_id()`))!;
  return { ...h, brand };
}
