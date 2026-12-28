"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { notify } from "@/lib/push";
import { parseId, zId } from "@/lib/ids";
import { withContext, one, type Tx } from "@/lib/db";
import { contextOf, requestIp, requireSchoolUser, type SchoolUser } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { dbRefusal, zodErrors } from "@/lib/action-errors";
import { hasFeature } from "@/lib/guards";
import { naira, parseNaira, METHOD_LABELS, CATEGORY_LABELS, ADJ_KIND_LABELS } from "@/lib/money";
import { LEVELS, LEVEL_LABELS, type Level } from "@/lib/school";
import { roleCan, type Permission } from "@/lib/permissions";
import type { FormState } from "./auth";

const text = (v: FormDataEntryValue | null, max = 300) => String(v ?? "").trim().slice(0, max);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid date");

async function financeUser(p: Permission = "finance.manage") {
  return requireSchoolUser(p);
}

/** Runs `fn` in the signed-in school's context, words database refusals, and refreshes the finance pages. */
async function run(me: SchoolUser, fn: (tx: Tx, ip: string | null) => Promise<FormState>, duplicate?: string): Promise<FormState> {
  if (!(await hasFeature(me, "finance"))) return { error: "Your school's plan does not include fees and payments." };
  const ip = await requestIp();
  try {
    const r = await withContext(contextOf(me), (tx) => fn(tx, ip));
    revalidatePath("/fees", "layout");
    revalidatePath("/dashboard");
    return r;
  } catch (e) {
    return dbRefusal(e, duplicate);
  }
}

const log = (tx: Tx, me: SchoolUser, ip: string | null, action: string, entityType: string, entityId: number | string | null,
  summary: string, changes?: Record<string, unknown>) =>
  audit(tx, me, { schoolId: me.membership.schoolId, action, entityType, entityId, summary, changes: changes ?? null, ip });

async function studentLabel(tx: Tx, id: number) {
  return (await one<{ n: string }>(tx, sql`select first_name || ' ' || last_name || ' (' || admission_no || ')' as n from students where id = ${id}`))?.n ?? "the student";
}

// ============================================================================
// Fee setup
// ============================================================================
const itemSchema = z.object({
  name: z.string().trim().min(2, "Give the fee a name").max(60),
  category: z.enum(Object.keys(CATEGORY_LABELS) as [string, ...string[]]),
  sort_order: z.coerce.number().int().min(0).max(999),
});

/** Adds or renames a fee item (bursar or administrator). */
export async function saveFeeItem(_: FormState, form: FormData): Promise<FormState> {
  const me = await financeUser();
  const p = itemSchema.safeParse({ name: form.get("name"), category: form.get("category"), sort_order: form.get("sort_order") || 0 });
  if (!p.success) return zodErrors(p.error.issues);
  const id = parseId(form.get("id"));
  const optional = form.get("is_optional") === "on";
  return run(me, async (tx, ip) => {
    if (id) {
      const r = await one<{ id: number }>(tx, sql`
        update fee_items set name = ${p.data.name}, category = ${p.data.category}, sort_order = ${p.data.sort_order}, is_optional = ${optional}
        where id = ${id} returning id`);
      if (!r) return { error: "Fee item not found." };
      await log(tx, me, ip, "finance.fee_item_updated", "fee_item", id, `Updated fee item ${p.data.name}`);
      return { ok: `${p.data.name} saved.` };
    }
    const r = await one<{ id: number }>(tx, sql`
      insert into fee_items(school_id, name, category, is_optional, sort_order)
      values (${me.membership.schoolId}, ${p.data.name}, ${p.data.category}, ${optional}, ${p.data.sort_order}) returning id`);
    await log(tx, me, ip, "finance.fee_item_created", "fee_item", r!.id, `Added fee item ${p.data.name}${optional ? " (optional)" : ""}`);
    return { ok: `${p.data.name} added. Now set what it costs for each term below.` };
  }, "A fee item with that name already exists.");
}

/** Archives or restores a fee item. Archived items are left out of new bills. */
export async function toggleFeeItem(_: FormState, form: FormData): Promise<FormState> {
  const me = await financeUser();
  const id = parseId(form.get("id"));
  if (!id) return { error: "Fee item not found." };
  return run(me, async (tx, ip) => {
    const r = await one<{ name: string; status: string }>(tx, sql`
      update fee_items set status = case status when 'active' then 'archived' else 'active' end where id = ${id} returning name, status`);
    if (!r) return { error: "Fee item not found." };
    await log(tx, me, ip, "finance.fee_item_" + r.status, "fee_item", id, `${r.status === "archived" ? "Archived" : "Restored"} fee item ${r.name}`);
    return { ok: `${r.name} ${r.status === "archived" ? "archived" : "restored"}.` };
  });
}

/**
 * Sets what a fee item costs in a term: for everyone, a level or one class.
 * Saving the same item and scope again changes the amount. Bills already
 * issued keep the amount they were issued with.
 */
export async function saveSchedule(_: FormState, form: FormData): Promise<FormState> {
  const me = await financeUser();
  const termId = parseId(form.get("term_id"));
  const itemId = parseId(form.get("fee_item_id"));
  const scope = text(form.get("scope"), 60);
  const amount = parseNaira(text(form.get("amount"), 30));
  if (!termId || !itemId) return { error: "Choose the fee item." };
  if (!amount) return { fieldErrors: { amount: "Enter an amount in naira, such as 45,000" } };
  let level: Level | null = null, classId: number | null = null;
  if (scope.startsWith("level:")) {
    const l = scope.slice(6) as Level;
    if (!LEVELS.includes(l)) return { error: "Choose who the fee applies to." };
    level = l;
  } else if (scope.startsWith("class:")) {
    classId = parseId(scope.slice(6));
    if (!classId) return { error: "Choose who the fee applies to." };
  } else if (scope !== "all") return { error: "Choose who the fee applies to." };

  return run(me, async (tx, ip) => {
    const term = await one<{ status: string; label: string }>(tx, sql`
      select t.status, t.name || ' ' || s.name as label from terms t join academic_sessions s on s.id = t.session_id where t.id = ${termId}`);
    if (!term) return { error: "Term not found." };
    if (term.status === "closed") return { error: "That term is closed; its fees can no longer change." };
    const r = await one<{ id: number; item: string; old: number | null; who: string }>(tx, sql`
      with old as (
        select id, amount_kobo from fee_schedules
        where term_id = ${termId} and fee_item_id = ${itemId} and coalesce(level, '') = ${level ?? ""} and coalesce(class_id, 0) = ${classId ?? 0})
      , ins as (
        insert into fee_schedules(school_id, term_id, fee_item_id, level, class_id, amount_kobo)
        values (${me.membership.schoolId}, ${termId}, ${itemId}, ${level}, ${classId}, ${amount})
        on conflict (term_id, fee_item_id, coalesce(level, ''), coalesce(class_id, 0)) do update set amount_kobo = excluded.amount_kobo
        returning id)
      select (select id from ins) as id, (select name from fee_items where id = ${itemId}) as item,
             (select amount_kobo from old) as old,
             coalesce((select name from classes where id = ${classId}), '') as who`);
    const who = classId ? r!.who : level ? LEVEL_LABELS[level] : "everyone";
    await log(tx, me, ip, "finance.fee_set", "fee_schedule", r!.id,
      `${r!.item} for ${who}, ${term.label}: ${r!.old != null ? `${naira(r!.old)} → ` : ""}${naira(amount)}`);
    return { ok: `${r!.item} for ${who}: ${naira(amount)}.` };
  });
}

export async function deleteSchedule(_: FormState, form: FormData): Promise<FormState> {
  const me = await financeUser();
  const id = parseId(form.get("id"));
  if (!id) return { error: "Not found." };
  let termId = 0;
  const res = await run(me, async (tx, ip) => {
    const r = await one<{ item: string; amount_kobo: number; status: string; term_id: number }>(tx, sql`
      select fi.name as item, fs.amount_kobo, t.status, fs.term_id from fee_schedules fs join fee_items fi on fi.id = fs.fee_item_id
      join terms t on t.id = fs.term_id where fs.id = ${id}`);
    if (!r) return { error: "Not found." };
    if (r.status === "closed") return { error: "That term is closed; its fees can no longer change." };
    await tx.execute(sql`delete from fee_schedules where id = ${id}`);
    await log(tx, me, ip, "finance.fee_removed", "fee_schedule", id, `Removed ${r.item} (${naira(r.amount_kobo)}) from a term's fees`);
    termId = r.term_id;
    return { ok: `${r.item} removed from this term.` };
  });
  // The row disappears with its form, so the result is shown on the reloaded page.
  if (termId) redirect(`/fees/setup?term=${termId}&done=removed`);
  return res;
}

/** Copies every fee line of one term into another that does not have it yet. */
export async function copySchedules(_: FormState, form: FormData): Promise<FormState> {
  const me = await financeUser();
  const from = parseId(form.get("from_term"));
  const to = parseId(form.get("term_id"));
  if (!from || !to || from === to) return { error: "Choose a different term to copy from." };
  return run(me, async (tx, ip) => {
    const t = await one<{ status: string }>(tx, sql`select status from terms where id = ${to}`);
    if (!t || t.status === "closed") return { error: "That term is closed; its fees can no longer change." };
    const r = await one<{ n: number }>(tx, sql`
      with ins as (
        insert into fee_schedules(school_id, term_id, fee_item_id, level, class_id, amount_kobo)
        select school_id, ${to}, fee_item_id, level, class_id, amount_kobo from fee_schedules where term_id = ${from}
        on conflict (term_id, fee_item_id, coalesce(level, ''), coalesce(class_id, 0)) do nothing
        returning 1)
      select count(*)::int as n from ins`);
    await log(tx, me, ip, "finance.fees_copied", "term", to, `Copied ${r!.n} fee lines from another term`);
    return { ok: r!.n ? `${r!.n} fee line${r!.n === 1 ? "" : "s"} copied. Check them before issuing bills.` : "Nothing to copy: this term already has those fees." };
  });
}

/** Signs a student up for, or off, an optional fee such as the school bus. */
export async function setSubscription(_: FormState, form: FormData): Promise<FormState> {
  const me = await financeUser();
  const studentId = parseId(form.get("student_id"));
  const itemId = parseId(form.get("fee_item_id"));
  const on = form.get("on") === "1";
  if (!studentId || !itemId) return { error: "Choose the student and the fee." };
  return run(me, async (tx, ip) => {
    const item = await one<{ name: string; is_optional: boolean }>(tx, sql`select name, is_optional from fee_items where id = ${itemId}`);
    if (!item?.is_optional) return { error: "Only optional fees are signed up for." };
    await tx.execute(sql`
      insert into fee_subscriptions(school_id, student_id, fee_item_id, status)
      values (${me.membership.schoolId}, ${studentId}, ${itemId}, ${on ? "active" : "ended"})
      on conflict (student_id, fee_item_id) do update set status = excluded.status`);
    const who = await studentLabel(tx, studentId);
    await log(tx, me, ip, on ? "finance.optional_fee_added" : "finance.optional_fee_ended", "student", studentId,
      `${on ? "Signed up" : "Ended"} ${item.name} for ${who}`);
    return { ok: `${item.name} ${on ? "added for" : "ended for"} ${who}. It applies to bills issued from now on.` };
  });
}

// ============================================================================
// Bills
// ============================================================================
/** Issues the term's bill to every current student (or one class) without one. */
export async function issueBills(_: FormState, form: FormData): Promise<FormState> {
  const me = await financeUser();
  const p = z.object({ term_id: zId("Choose the term"), due_on: day }).safeParse({ term_id: form.get("term_id"), due_on: form.get("due_on") });
  if (!p.success) return zodErrors(p.error.issues);
  const classId = parseId(form.get("class_id"));
  const done = { issued: 0, skipped: 0 };
  const res = await run(me, async (tx, ip) => {
    const r = await one<{ issued: number; skipped: number; label: string; cls: string | null }>(tx, sql`
      select x.issued, x.skipped, (select t.name || ' ' || s.name from terms t join academic_sessions s on s.id = t.session_id where t.id = ${p.data.term_id}) as label,
             (select name from classes where id = ${classId}) as cls
      from app.issue_term_invoices(${p.data.term_id}, ${classId}, ${p.data.due_on}::date) x`);
    if (!r!.issued) {
      return { error: r!.skipped ? `No bills issued: no fees apply to the ${r!.skipped} student${r!.skipped === 1 ? "" : "s"} left. Set the term's fees first.`
        : "Everyone already has a bill for this term." };
    }
    await log(tx, me, ip, "finance.bills_issued", "term", p.data.term_id,
      `Issued ${r!.issued} ${r!.label} bill${r!.issued === 1 ? "" : "s"}${r!.cls ? ` for ${r!.cls}` : ""}${r!.skipped ? ` (${r!.skipped} skipped: no fees apply)` : ""}`);
    done.issued = r!.issued;
    done.skipped = r!.skipped;
    return { ok: "Issued." };
  });
  // The form disappears once everyone has a bill, so the result is shown on the reloaded page.
  if (done.issued) redirect(`/fees/setup?term=${p.data.term_id}&issued=${done.issued}&skipped=${done.skipped}`);
  return res;
}

/** Issues one student's term bill (for example, a student admitted mid-term). */
export async function issueOneBill(_: FormState, form: FormData): Promise<FormState> {
  const me = await financeUser();
  const studentId = parseId(form.get("student_id"));
  const termId = parseId(form.get("term_id"));
  if (!studentId || !termId) return { error: "Choose the student and term." };
  let id: number | null = null;
  const r = await run(me, async (tx, ip) => {
    const x = await one<{ id: number | null }>(tx, sql`select app.issue_term_invoice(${studentId}, ${termId}) as id`);
    if (!x?.id) return { error: "No fees apply to this student this term. Set the term's fees first." };
    id = x.id;
    const inv = await one<{ invoice_no: string; total_kobo: number }>(tx, sql`select invoice_no, total_kobo from invoices where id = ${x.id}`);
    await log(tx, me, ip, "finance.bill_issued", "invoice", x.id, `Issued bill ${inv!.invoice_no} (${naira(inv!.total_kobo)}) to ${await studentLabel(tx, studentId)}`);
    return { ok: "Bill issued." };
  }, "This student already has a bill for this term.");
  if (id) redirect(`/fees/invoices/${id}?done=issued`);
  return r;
}

/** A separate bill: balance brought forward, an excursion, a replacement ID card. */
export async function createOtherBill(_: FormState, form: FormData): Promise<FormState> {
  const me = await financeUser();
  const studentId = parseId(form.get("student_id"));
  const termId = parseId(form.get("term_id"));
  const title = text(form.get("title"), 120);
  const amount = parseNaira(text(form.get("amount"), 30));
  const due = text(form.get("due_on"), 10);
  if (!studentId || !termId) return { error: "Choose the student and term." };
  if (title.length < 2) return { fieldErrors: { title: "Say what the bill is for" } };
  if (!amount) return { fieldErrors: { amount: "Enter an amount in naira, such as 45,000" } };
  if (!day.safeParse(due).success) return { fieldErrors: { due_on: "Choose the due date" } };
  let id: number | null = null;
  const r = await run(me, async (tx, ip) => {
    const x = await one<{ id: number }>(tx, sql`select app.create_other_invoice(${studentId}, ${termId}, ${title}, ${amount}, ${due}::date) as id`);
    id = x!.id;
    const inv = await one<{ invoice_no: string }>(tx, sql`select invoice_no from invoices where id = ${id}`);
    await log(tx, me, ip, "finance.bill_issued", "invoice", id, `Issued bill ${inv!.invoice_no} "${title}" (${naira(amount)}) to ${await studentLabel(tx, studentId)}`);
    return { ok: "Bill issued." };
  });
  if (id) redirect(`/fees/invoices/${id}?done=issued`);
  return r;
}

/** Adds a charge to a bill, or (administrators) a credit that reduces it. */
export async function addInvoiceLine(_: FormState, form: FormData): Promise<FormState> {
  const me = await financeUser();
  const invoiceId = parseId(form.get("invoice_id"));
  const description = text(form.get("description"), 160);
  const amount = parseNaira(text(form.get("amount"), 30));
  const isCredit = form.get("kind") === "credit";
  if (!invoiceId) return { error: "Invoice not found." };
  if (description.length < 2) return { fieldErrors: { description: "Describe the line" } };
  if (!amount) return { fieldErrors: { amount: "Enter an amount in naira, such as 5,000" } };
  if (isCredit && me.membership.role !== "school_admin") return { error: "Only an administrator can reduce a bill." };
  return run(me, async (tx, ip) => {
    await tx.execute(sql`select app.add_invoice_line(${invoiceId}, ${description}, ${isCredit ? -amount : amount}, null)`);
    const inv = await one<{ invoice_no: string; total_kobo: number }>(tx, sql`select invoice_no, total_kobo from invoices where id = ${invoiceId}`);
    await log(tx, me, ip, isCredit ? "finance.bill_reduced" : "finance.bill_charge_added", "invoice", invoiceId,
      `${isCredit ? "Reduced" : "Added to"} bill ${inv!.invoice_no}: ${description} ${isCredit ? "−" : "+"}${naira(amount)} (new total ${naira(inv!.total_kobo)})`);
    return { ok: `${isCredit ? "Credit" : "Charge"} added. New total ${naira(inv!.total_kobo)}.` };
  });
}

/** Cancels a bill with nothing paid on it (administrators). */
export async function cancelInvoice(_: FormState, form: FormData): Promise<FormState> {
  const me = await financeUser("finance.approve");
  const invoiceId = parseId(form.get("invoice_id"));
  const reason = text(form.get("reason"));
  if (!invoiceId) return { error: "Invoice not found." };
  if (reason.length < 5) return { fieldErrors: { reason: "Give a reason for cancelling" } };
  const r = await run(me, async (tx, ip) => {
    await tx.execute(sql`select app.cancel_invoice(${invoiceId}, ${reason})`);
    const inv = await one<{ invoice_no: string; total_kobo: number }>(tx, sql`select invoice_no, total_kobo from invoices where id = ${invoiceId}`);
    await log(tx, me, ip, "finance.bill_cancelled", "invoice", invoiceId, `Cancelled bill ${inv!.invoice_no} (${naira(inv!.total_kobo)}): ${reason}`);
    return { ok: "Cancelled." };
  });
  if (r?.ok) redirect(`/fees/invoices/${invoiceId}?done=cancelled`);
  return r;
}

// ============================================================================
// Payments
// ============================================================================
const paymentSchema = z.object({
  student_id: zId("Choose the student"),
  received_on: day,
  method: z.enum(Object.keys(METHOD_LABELS) as [string, ...string[]], { message: "Choose how it was paid" }),
  payer_name: z.string().trim().min(2, "Enter who paid").max(120),
});

/**
 * Records money received. Amounts typed against each bill are allocated to
 * those bills; with none typed, the money settles the oldest bills first.
 * Anything left over stays on the account as credit.
 */
export async function recordPayment(_: FormState, form: FormData): Promise<FormState> {
  const me = await financeUser();
  const p = paymentSchema.safeParse({
    student_id: form.get("student_id"), received_on: form.get("received_on"), method: form.get("method"), payer_name: form.get("payer_name"),
  });
  if (!p.success) return zodErrors(p.error.issues);
  const amount = parseNaira(text(form.get("amount"), 30));
  if (!amount) return { fieldErrors: { amount: "Enter the amount received, such as 150,000" } };
  const reference = text(form.get("reference"), 80);
  if (p.data.method !== "cash" && reference.length < 3) return { fieldErrors: { reference: "Enter the bank, POS or cheque reference" } };
  const allocations: { invoice: number; amount: number }[] = [];
  for (const [k, v] of form.entries()) {
    const m = /^alloc_(\d+)$/.exec(k);
    if (!m || !String(v).trim()) continue;
    const a = parseNaira(String(v));
    if (a == null) return { error: `"${String(v)}" is not an amount.` };
    if (a > 0) allocations.push({ invoice: Number(m[1]), amount: a });
  }
  const allocated = allocations.reduce((s, a) => s + a.amount, 0);
  if (allocated > amount) return { error: `The amounts against the bills (${naira(allocated)}) add up to more than the payment (${naira(amount)}).` };

  let id: number | null = null;
  let receipt = "";
  const r = await run(me, async (tx, ip) => {
    const x = await one<{ id: number }>(tx, sql`
      select app.record_payment(${p.data.student_id}, ${p.data.received_on}::date, ${p.data.method}, ${reference}, ${p.data.payer_name},
                                ${amount}, ${allocations.length ? JSON.stringify(allocations) : null}::jsonb, ${text(form.get("note"))}) as id`);
    id = x!.id;
    const pay = await one<{ receipt_no: string; allocated: number }>(tx, sql`
      select receipt_no, coalesce((select sum(amount_kobo) from payment_allocations where payment_id = ${id}), 0)::bigint as allocated
      from payments where id = ${id}`);
    const credit = amount - Number(pay!.allocated);
    receipt = pay!.receipt_no;
    await log(tx, me, ip, "finance.payment_recorded", "payment", id,
      `Recorded ${pay!.receipt_no}: ${naira(amount)} ${METHOD_LABELS[p.data.method].toLowerCase()}${reference ? ` (${reference})` : ""} from ${p.data.payer_name} for ${await studentLabel(tx, p.data.student_id)}${credit > 0 ? `; ${naira(credit)} kept as credit` : ""}`,
      { allocations: allocations.length ? allocations : "oldest bills first" });
    return { ok: "Recorded." };
  });
  if (id && r?.ok) notify(me, "payment", id, { amount: naira(amount), receipt });
  if (id) redirect(`/fees/payments/${id}?done=recorded`);
  return r;
}

/** Uses the account's credit towards a bill. */
export async function applyCredit(_: FormState, form: FormData): Promise<FormState> {
  const me = await financeUser();
  const invoiceId = parseId(form.get("invoice_id"));
  if (!invoiceId) return { error: "Invoice not found." };
  const raw = text(form.get("credit_amount"), 30);
  const amount = raw ? parseNaira(raw) : null;
  if (raw && !amount) return { fieldErrors: { credit_amount: "Enter an amount, or leave it empty to use as much credit as needed" } };
  return run(me, async (tx, ip) => {
    const x = await one<{ n: number }>(tx, sql`select app.apply_credit(${invoiceId}, ${amount}) as n`);
    const inv = await one<{ invoice_no: string }>(tx, sql`select invoice_no from invoices where id = ${invoiceId}`);
    await log(tx, me, ip, "finance.credit_applied", "invoice", invoiceId, `Used ${naira(x!.n)} of the account's credit towards bill ${inv!.invoice_no}`);
    return { ok: `${naira(x!.n)} of credit used.` };
  });
}

/** Asks for a payment to be reversed. Someone else must approve it. */
export async function requestReversal(_: FormState, form: FormData): Promise<FormState> {
  const me = await financeUser();
  if (!roleCan(me.membership.role, "payments.reverse.request")) return { error: "You cannot request reversals." };
  const paymentId = parseId(form.get("payment_id"));
  const reason = text(form.get("reason"));
  if (!paymentId) return { error: "Payment not found." };
  if (reason.length < 5) return { fieldErrors: { reason: "Say why the payment should be reversed" } };
  const r = await run(me, async (tx, ip) => {
    const x = await one<{ id: number }>(tx, sql`select app.request_reversal(${paymentId}, ${reason}) as id`);
    const pay = await one<{ receipt_no: string; amount_kobo: number }>(tx, sql`select receipt_no, amount_kobo from payments where id = ${paymentId}`);
    await log(tx, me, ip, "finance.reversal_requested", "payment", paymentId, `Asked for ${pay!.receipt_no} (${naira(pay!.amount_kobo)}) to be reversed: ${reason}`, { reversal: x!.id });
    return { ok: "Requested." };
  });
  if (r?.ok) redirect(`/fees/payments/${paymentId}?done=requested`);
  return r;
}

/** Approves or rejects a reversal (an administrator other than the requester). */
export async function decideReversal(_: FormState, form: FormData): Promise<FormState> {
  const me = await financeUser("payments.reverse.approve");
  const id = parseId(form.get("reversal_id"));
  const approve = form.get("decision") === "approve";
  const note = text(form.get("note"));
  if (!id) return { error: "Request not found." };
  if (!approve && note.length < 3) return { fieldErrors: { note: "Say why the reversal is rejected" } };
  let paymentId: number | null = null;
  const r = await run(me, async (tx, ip) => {
    await tx.execute(sql`select app.decide_reversal(${id}, ${approve}, ${note})`);
    const pay = await one<{ id: number; receipt_no: string; amount_kobo: number }>(tx, sql`
      select p.id, p.receipt_no, p.amount_kobo from payment_reversals r join payments p on p.id = r.payment_id where r.id = ${id}`);
    paymentId = pay!.id;
    await log(tx, me, ip, approve ? "finance.reversal_approved" : "finance.reversal_rejected", "payment", pay!.id,
      `${approve ? "Approved" : "Rejected"} the reversal of ${pay!.receipt_no} (${naira(pay!.amount_kobo)})${note ? `: ${note}` : ""}`);
    return { ok: "Done." };
  });
  if (paymentId) redirect(`/fees/payments/${paymentId}?done=${approve ? "reversed" : "kept"}`);
  return r;
}

// ============================================================================
// Discounts, scholarships and exemptions
// ============================================================================
export async function requestAdjustment(_: FormState, form: FormData): Promise<FormState> {
  const me = await financeUser();
  const studentId = parseId(form.get("student_id"));
  const kind = text(form.get("kind"), 20);
  const itemId = parseId(form.get("fee_item_id"));
  const termId = parseId(form.get("term_id"));
  const mode = text(form.get("mode"), 10);
  const reason = text(form.get("reason"));
  if (!studentId) return { fieldErrors: { student_id: "Choose the student" } };
  if (!(kind in ADJ_KIND_LABELS)) return { error: "Choose discount, scholarship or exemption." };
  let percent: number | null = null, amount: number | null = null;
  if (kind !== "exemption") {
    const v = text(form.get("value"), 30);
    if (mode === "percent") {
      percent = Number(v);
      if (!/^\d{1,3}(\.\d{1,2})?$/.test(v) || percent <= 0 || percent > 100) return { fieldErrors: { value: "Enter a percentage between 1 and 100" } };
    } else {
      amount = parseNaira(v);
      if (!amount) return { fieldErrors: { value: "Enter an amount in naira, such as 20,000" } };
    }
  }
  if (reason.length < 3) return { fieldErrors: { reason: "Give the reason" } };
  return run(me, async (tx, ip) => {
    const x = await one<{ id: number }>(tx, sql`
      select app.request_adjustment(${studentId}, ${kind}, ${itemId}, ${percent}, ${amount}, ${termId}, ${reason}) as id`);
    const item = itemId ? (await one<{ name: string }>(tx, sql`select name from fee_items where id = ${itemId}`))?.name : null;
    const what = kind === "exemption" ? `exemption from ${item ?? "the term bill"}` : `${ADJ_KIND_LABELS[kind].toLowerCase()} of ${percent != null ? `${percent}%` : naira(amount)} off ${item ?? "the term bill"}`;
    await log(tx, me, ip, "finance.adjustment_requested", "fee_adjustment", x!.id, `Asked for a ${what} for ${await studentLabel(tx, studentId)}: ${reason}`);
    return { ok: me.membership.role === "school_admin" ? "Request saved. Approve it below to apply it." : "Request saved. An administrator will approve or reject it." };
  });
}

export async function decideAdjustment(_: FormState, form: FormData): Promise<FormState> {
  const me = await financeUser("finance.approve");
  const id = parseId(form.get("id"));
  const approve = form.get("decision") === "approve";
  const note = text(form.get("note"));
  if (!id) return { error: "Request not found." };
  if (!approve && note.length < 3) return { fieldErrors: { note: "Say why the request is rejected" } };
  let applied = -1;
  const res = await run(me, async (tx, ip) => {
    const x = await one<{ n: number }>(tx, sql`select app.decide_adjustment(${id}, ${approve}, ${note}) as n`);
    applied = x!.n;
    const a = await one<{ student_id: number; kind: string }>(tx, sql`select student_id, kind from fee_adjustments where id = ${id}`);
    const who = await studentLabel(tx, a!.student_id);
    await log(tx, me, ip, approve ? "finance.adjustment_approved" : "finance.adjustment_rejected", "fee_adjustment", id,
      `${approve ? "Approved" : "Rejected"} the ${a!.kind} for ${who}${approve && x!.n ? ` (applied to ${x!.n} unpaid bill${x!.n === 1 ? "" : "s"})` : ""}${note ? `: ${note}` : ""}`);
    return { ok: "Done." };
  });
  // The request leaves the waiting list, so the result is shown on the reloaded page.
  if (applied >= 0) redirect(`/fees/discounts?done=${approve ? "approved" : "rejected"}&applied=${applied}`);
  return res;
}

export async function revokeAdjustment(_: FormState, form: FormData): Promise<FormState> {
  const me = await financeUser("finance.approve");
  const id = parseId(form.get("id"));
  const reason = text(form.get("reason"));
  if (!id) return { error: "Not found." };
  if (reason.length < 3) return { fieldErrors: { reason: "Give a reason" } };
  const res = await run(me, async (tx, ip) => {
    await tx.execute(sql`select app.revoke_adjustment(${id}, ${reason})`);
    const a = await one<{ student_id: number; kind: string }>(tx, sql`select student_id, kind from fee_adjustments where id = ${id}`);
    await log(tx, me, ip, "finance.adjustment_revoked", "fee_adjustment", id, `Revoked the ${a!.kind} for ${await studentLabel(tx, a!.student_id)}: ${reason}`);
    return { ok: "Revoked." };
  });
  if (res?.ok) redirect("/fees/discounts?done=revoked");
  return res;
}
