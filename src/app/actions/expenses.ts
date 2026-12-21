"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { parseId } from "@/lib/ids";
import { withContext, one, type Tx } from "@/lib/db";
import { contextOf, requestIp, requireSchoolUser, type SchoolUser } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { dbRefusal, zodErrors } from "@/lib/action-errors";
import { hasFeature } from "@/lib/guards";
import { naira, parseNaira, METHOD_LABELS } from "@/lib/money";
import type { FormState } from "./auth";

const text = (v: FormDataEntryValue | null, max = 300) => String(v ?? "").trim().slice(0, max);
const day = /^\d{4}-\d{2}-\d{2}$/;

async function run(me: SchoolUser, fn: (tx: Tx, ip: string | null) => Promise<FormState>, duplicate?: string): Promise<FormState> {
  if (!(await hasFeature(me, "expenses"))) return { error: "Your school's plan does not include expenses." };
  const ip = await requestIp();
  try {
    const r = await withContext(contextOf(me), (tx) => fn(tx, ip));
    revalidatePath("/expenses", "layout");
    revalidatePath("/dashboard");
    return r;
  } catch (e) {
    return dbRefusal(e, duplicate);
  }
}

const log = (tx: Tx, me: SchoolUser, ip: string | null, action: string, entityType: string, entityId: number | null,
  summary: string, changes?: Record<string, unknown>) =>
  audit(tx, me, { schoolId: me.membership.schoolId, action, entityType, entityId, summary, changes: changes ?? null, ip });

const expUser = () => requireSchoolUser("expenses.manage");

async function label(tx: Tx, id: number) {
  return (await one<{ expense_no: string; description: string; amount_kobo: number }>(tx, sql`
    select expense_no, description, amount_kobo from expenses where id = ${id}`)) ?? { expense_no: "expense", description: "", amount_kobo: 0 };
}

// ============================================================================
// Categories
// ============================================================================
const catSchema = z.object({
  name: z.string().trim().min(2, "Name the category").max(60),
  sort_order: z.coerce.number().int().min(0).max(999),
});

export async function saveCategory(_: FormState, form: FormData): Promise<FormState> {
  const me = await expUser();
  const p = catSchema.safeParse({ name: form.get("name"), sort_order: form.get("sort_order") || 0 });
  if (!p.success) return zodErrors(p.error.issues);
  const id = parseId(form.get("id"));
  return run(me, async (tx, ip) => {
    if (id) {
      const r = await one<{ id: number }>(tx, sql`
        update expense_categories set name = ${p.data.name}, sort_order = ${p.data.sort_order} where id = ${id} and not is_system returning id`);
      if (!r) return { error: "This category cannot be renamed." };
      await log(tx, me, ip, "expenses.category_updated", "expense_category", id, `Renamed expense category to ${p.data.name}`);
      return { ok: `${p.data.name} saved.` };
    }
    const r = await one<{ id: number }>(tx, sql`
      insert into expense_categories(school_id, name, sort_order) values (${me.membership.schoolId}, ${p.data.name}, ${p.data.sort_order}) returning id`);
    await log(tx, me, ip, "expenses.category_created", "expense_category", r!.id, `Added expense category ${p.data.name}`);
    return { ok: `${p.data.name} added.` };
  }, "A category with that name already exists.");
}

export async function toggleCategory(_: FormState, form: FormData): Promise<FormState> {
  const me = await expUser();
  const id = parseId(form.get("id"));
  if (!id) return { error: "Category not found." };
  return run(me, async (tx, ip) => {
    const r = await one<{ name: string; status: string }>(tx, sql`
      update expense_categories set status = case status when 'active' then 'archived' else 'active' end
      where id = ${id} and not is_system returning name, status`);
    if (!r) return { error: "This category cannot be archived." };
    await log(tx, me, ip, "expenses.category_" + r.status, "expense_category", id, `${r.status === "archived" ? "Archived" : "Restored"} expense category ${r.name}`);
    return { ok: `${r.name} ${r.status}.` };
  });
}

// ============================================================================
// Expenses
// ============================================================================
export async function recordExpense(_: FormState, form: FormData): Promise<FormState> {
  const me = await expUser();
  const category = parseId(form.get("category_id"));
  const spentOn = text(form.get("spent_on"), 10);
  const description = text(form.get("description"), 300);
  const payee = text(form.get("payee"), 120);
  const amount = parseNaira(text(form.get("amount")));
  const paid = form.get("paid") === "on";
  const method = paid ? text(form.get("method"), 20) : null;
  const reference = paid ? text(form.get("reference"), 60) : "";
  const errors: Record<string, string> = {};
  if (!category) errors.category_id = "Choose a category";
  if (!day.test(spentOn)) errors.spent_on = "Give the date";
  if (description.length < 3) errors.description = "Describe the expense";
  if (!amount || amount <= 0) errors.amount = "Give the amount, e.g. 45,000";
  if (Object.keys(errors).length) return { fieldErrors: errors };
  let id: number | null = null;
  const r = await run(me, async (tx, ip) => {
    const x = await one<{ id: number }>(tx, sql`
      select app.record_expense(${category}, ${spentOn}::date, ${description}, ${payee}, ${amount}, ${paid}, ${spentOn}::date, ${method}, ${reference}) as id`);
    id = x!.id;
    const e = await label(tx, id);
    await log(tx, me, ip, "expenses.recorded", "expense", id,
      `Recorded expense ${e.expense_no}: ${description} (${naira(amount)}${paid ? `, paid by ${METHOD_LABELS[method!] ?? method}` : ", not yet paid"})`);
    return { ok: "Recorded." };
  });
  if (id) redirect(`/expenses/${id}?done=recorded`);
  return r;
}

export async function markExpensePaid(_: FormState, form: FormData): Promise<FormState> {
  const me = await expUser();
  const id = parseId(form.get("id"));
  const paidOn = text(form.get("paid_on"), 10);
  const method = text(form.get("method"), 20);
  const reference = text(form.get("reference"), 60);
  if (!id) return { error: "Expense not found." };
  if (!day.test(paidOn)) return { fieldErrors: { paid_on: "Give the date paid" } };
  const r = await run(me, async (tx, ip) => {
    await tx.execute(sql`select app.mark_expense_paid(${id}, ${paidOn}::date, ${method}, ${reference})`);
    const e = await label(tx, id);
    await log(tx, me, ip, "expenses.paid", "expense", id, `Recorded ${e.expense_no} (${naira(e.amount_kobo)}) as paid by ${METHOD_LABELS[method] ?? method}`);
    return { ok: "Paid." };
  });
  if (r?.ok) redirect(`/expenses/${id}?done=paid`);
  return r;
}

export async function voidExpense(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireSchoolUser("expenses.void");
  const id = parseId(form.get("id"));
  const reason = text(form.get("reason"), 300);
  if (!id) return { error: "Expense not found." };
  const r = await run(me, async (tx, ip) => {
    await tx.execute(sql`select app.void_expense(${id}, ${reason})`);
    const e = await label(tx, id);
    await log(tx, me, ip, "expenses.voided", "expense", id, `Voided expense ${e.expense_no} (${naira(e.amount_kobo)}): ${reason}`);
    return { ok: "Voided." };
  });
  if (r?.ok) redirect(`/expenses/${id}?done=voided`);
  return r;
}

// ============================================================================
// Receipt files
// ============================================================================
const MAX = 2 * 1024 * 1024;

/** The real type of a file, from its first bytes (the browser's claim is not trusted). */
function sniff(b: Buffer): string | null {
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

export async function uploadReceipt(_: FormState, form: FormData): Promise<FormState> {
  const me = await expUser();
  const id = parseId(form.get("id"));
  const file = form.get("file");
  if (!id) return { error: "Expense not found." };
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a file." };
  if (file.size > MAX) return { error: "The file must be 2 MB or smaller. Scan at a lower resolution or save as JPEG." };
  const data = Buffer.from(await file.arrayBuffer());
  const type = sniff(data);
  if (!type) return { error: "Use a PDF, JPEG, PNG or WebP file." };
  const name = (file.name || "receipt").replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "receipt";
  return run(me, async (tx, ip) => {
    const r = await one<{ id: number }>(tx, sql`
      insert into expense_receipts(school_id, expense_id, file_name, content_type, size_bytes, data, uploaded_by, uploaded_by_name)
      values (${me.membership.schoolId}, ${id}, ${name}, ${type}, ${data.length}, ${data}, ${me.userId}, ${me.fullName}) returning id`);
    const e = await label(tx, id);
    await log(tx, me, ip, "expenses.receipt_added", "expense", id, `Attached ${name} to expense ${e.expense_no}`, { receipt_id: r!.id, bytes: data.length });
    return { ok: `${name} attached.` };
  });
}
