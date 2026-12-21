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
import { monthLabel } from "@/lib/payroll";
import type { FormState } from "./auth";

const text = (v: FormDataEntryValue | null, max = 200) => String(v ?? "").trim().slice(0, max);

/** Runs `fn` in the signed-in school's context, words database refusals, and refreshes the payroll pages. */
async function run(me: SchoolUser, fn: (tx: Tx, ip: string | null) => Promise<FormState>, duplicate?: string): Promise<FormState> {
  if (!(await hasFeature(me, "hr_payroll"))) return { error: "Your school's plan does not include payroll." };
  const ip = await requestIp();
  try {
    const r = await withContext(contextOf(me), (tx) => fn(tx, ip));
    revalidatePath("/payroll", "layout");
    revalidatePath("/payslips", "layout");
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

const payUser = () => requireSchoolUser("payroll.manage");

// ============================================================================
// Components and structures
// ============================================================================
const componentSchema = z.object({
  name: z.string().trim().min(2, "Name the component").max(60),
  kind: z.enum(["earning", "deduction"], { message: "Choose earning or deduction" }),
  sort_order: z.coerce.number().int().min(0).max(999),
});

export async function saveComponent(_: FormState, form: FormData): Promise<FormState> {
  const me = await payUser();
  const p = componentSchema.safeParse({ name: form.get("name"), kind: form.get("kind"), sort_order: form.get("sort_order") || 0 });
  if (!p.success) return zodErrors(p.error.issues);
  const id = parseId(form.get("id"));
  return run(me, async (tx, ip) => {
    if (id) {
      const r = await one<{ id: number }>(tx, sql`update salary_components set name = ${p.data.name}, sort_order = ${p.data.sort_order} where id = ${id} returning id`);
      if (!r) return { error: "Component not found." };
      await log(tx, me, ip, "payroll.component_updated", "salary_component", id, `Renamed pay component to ${p.data.name}`);
      return { ok: `${p.data.name} saved.` };
    }
    const r = await one<{ id: number }>(tx, sql`
      insert into salary_components(school_id, name, kind, sort_order) values (${me.membership.schoolId}, ${p.data.name}, ${p.data.kind}, ${p.data.sort_order}) returning id`);
    await log(tx, me, ip, "payroll.component_created", "salary_component", r!.id, `Added pay component ${p.data.name} (${p.data.kind})`);
    return { ok: `${p.data.name} added.` };
  }, "A component with that name already exists.");
}

export async function toggleComponent(_: FormState, form: FormData): Promise<FormState> {
  const me = await payUser();
  const id = parseId(form.get("id"));
  if (!id) return { error: "Component not found." };
  return run(me, async (tx, ip) => {
    const r = await one<{ name: string; status: string }>(tx, sql`
      update salary_components set status = case status when 'active' then 'archived' else 'active' end where id = ${id} returning name, status`);
    if (!r) return { error: "Component not found." };
    await log(tx, me, ip, "payroll.component_" + r.status, "salary_component", id, `${r.status === "archived" ? "Archived" : "Restored"} pay component ${r.name}`);
    return { ok: `${r.name} ${r.status === "archived" ? "archived: it is left out of new payrolls" : "restored"}.` };
  });
}

const structureSchema = z.object({
  name: z.string().trim().min(2, "Name the structure, e.g. Graduate staff").max(60),
  description: z.string().trim().max(200),
});

export async function saveStructure(_: FormState, form: FormData): Promise<FormState> {
  const me = await payUser();
  const p = structureSchema.safeParse({ name: form.get("name"), description: form.get("description") ?? "" });
  if (!p.success) return zodErrors(p.error.issues);
  const id = parseId(form.get("id"));
  return run(me, async (tx, ip) => {
    if (id) {
      const r = await one<{ id: number }>(tx, sql`update salary_structures set name = ${p.data.name}, description = ${p.data.description} where id = ${id} returning id`);
      if (!r) return { error: "Structure not found." };
      await log(tx, me, ip, "payroll.structure_updated", "salary_structure", id, `Updated salary structure ${p.data.name}`);
      return { ok: `${p.data.name} saved.` };
    }
    const r = await one<{ id: number }>(tx, sql`
      insert into salary_structures(school_id, name, description) values (${me.membership.schoolId}, ${p.data.name}, ${p.data.description}) returning id`);
    await log(tx, me, ip, "payroll.structure_created", "salary_structure", r!.id, `Added salary structure ${p.data.name}`);
    return { ok: `${p.data.name} added. Now add its amounts.` };
  }, "A structure with that name already exists.");
}

/** Sets (adds or changes) one amount of a structure. Payslips already issued keep their amounts. */
export async function setStructureLine(_: FormState, form: FormData): Promise<FormState> {
  const me = await payUser();
  const structureId = parseId(form.get("structure_id"));
  const componentId = parseId(form.get("component_id"));
  const amount = parseNaira(text(form.get("amount")));
  if (!structureId || !componentId) return { error: "Choose a component." };
  if (!amount || amount <= 0) return { fieldErrors: { amount: "Give an amount, e.g. 165,000" } };
  return run(me, async (tx, ip) => {
    const r = await one<{ structure: string; component: string }>(tx, sql`
      with up as (
        insert into salary_structure_lines(school_id, structure_id, component_id, amount_kobo)
        values (${me.membership.schoolId}, ${structureId}, ${componentId}, ${amount})
        on conflict (structure_id, component_id) do update set amount_kobo = excluded.amount_kobo returning structure_id, component_id)
      select s.name as structure, c.name as component from up join salary_structures s on s.id = up.structure_id join salary_components c on c.id = up.component_id`);
    if (!r) return { error: "Structure not found." };
    await log(tx, me, ip, "payroll.structure_line_set", "salary_structure", structureId, `Set ${r.component} to ${naira(amount)} in ${r.structure}`);
    return { ok: `${r.component} set to ${naira(amount)}. It applies from the next payroll prepared.` };
  });
}

export async function removeStructureLine(_: FormState, form: FormData): Promise<FormState> {
  const me = await payUser();
  const id = parseId(form.get("id"));
  if (!id) return { error: "Line not found." };
  return run(me, async (tx, ip) => {
    const r = await one<{ structure_id: number; structure: string; component: string }>(tx, sql`
      with d as (delete from salary_structure_lines where id = ${id} returning structure_id, component_id)
      select d.structure_id, s.name as structure, c.name as component from d join salary_structures s on s.id = d.structure_id join salary_components c on c.id = d.component_id`);
    if (!r) return { error: "Line not found." };
    await log(tx, me, ip, "payroll.structure_line_removed", "salary_structure", r.structure_id, `Removed ${r.component} from ${r.structure}`);
    return { ok: `${r.component} removed from ${r.structure}.` };
  });
}

// ============================================================================
// Staff pay
// ============================================================================
export async function saveStaffPay(_: FormState, form: FormData): Promise<FormState> {
  const me = await payUser();
  const staffId = parseId(form.get("staff_id"));
  const structureId = parseId(form.get("structure_id"));
  const bank = text(form.get("bank_name"), 60);
  const acct = text(form.get("account_number"), 20).replace(/\s/g, "");
  const acctName = text(form.get("account_name"), 100);
  const onPayroll = form.get("on_payroll") === "on";
  if (!staffId) return { error: "Staff member not found." };
  if (acct && !/^[0-9]{10}$/.test(acct)) return { fieldErrors: { account_number: "A NUBAN account number has 10 digits" } };
  if (onPayroll && !structureId) return { fieldErrors: { structure_id: "Choose a salary structure to put them on payroll" } };
  return run(me, async (tx, ip) => {
    const r = await one<{ name: string }>(tx, sql`
      with up as (
        insert into staff_pay(school_id, staff_id, structure_id, bank_name, account_number, account_name, on_payroll, updated_by_name)
        values (${me.membership.schoolId}, ${staffId}, ${structureId}, ${bank}, ${acct}, ${acctName}, ${onPayroll}, ${me.fullName})
        on conflict (staff_id) do update set structure_id = excluded.structure_id, bank_name = excluded.bank_name,
          account_number = excluded.account_number, account_name = excluded.account_name, on_payroll = excluded.on_payroll,
          updated_by_name = excluded.updated_by_name
        returning staff_id)
      select trim(st.title || ' ' || st.first_name || ' ' || st.last_name) as name from up join staff st on st.id = up.staff_id`);
    if (!r) return { error: "Staff member not found." };
    await log(tx, me, ip, "payroll.staff_pay_saved", "staff", staffId, `Updated pay details of ${r.name}${onPayroll ? "" : " (off payroll)"}`,
      { structure_id: structureId, bank, account_ending: acct ? acct.slice(-4) : null, on_payroll: onPayroll });
    return { ok: `Pay details of ${r.name} saved. They apply from the next payroll prepared.` };
  });
}

export async function setStaffPayLine(_: FormState, form: FormData): Promise<FormState> {
  const me = await payUser();
  const payId = parseId(form.get("pay_id"));
  const componentId = parseId(form.get("component_id"));
  const amount = parseNaira(text(form.get("amount")));
  const note = text(form.get("note"), 100);
  if (!payId) return { error: "Save the pay details first." };
  if (!componentId) return { fieldErrors: { component_id: "Choose a component" } };
  if (!amount || amount <= 0) return { fieldErrors: { amount: "Give an amount" } };
  return run(me, async (tx, ip) => {
    const r = await one<{ staff_id: number; component: string }>(tx, sql`
      with up as (
        insert into staff_pay_lines(school_id, staff_pay_id, component_id, amount_kobo, note)
        values (${me.membership.schoolId}, ${payId}, ${componentId}, ${amount}, ${note})
        on conflict (staff_pay_id, component_id) do update set amount_kobo = excluded.amount_kobo, note = excluded.note
        returning staff_pay_id, component_id)
      select sp.staff_id, c.name as component from up join staff_pay sp on sp.id = up.staff_pay_id join salary_components c on c.id = up.component_id`);
    if (!r) return { error: "Pay details not found." };
    await log(tx, me, ip, "payroll.staff_line_set", "staff", r.staff_id, `Set personal ${r.component} to ${naira(amount)}${note ? ` (${note})` : ""}`);
    return { ok: `${r.component} set to ${naira(amount)}.` };
  });
}

export async function removeStaffPayLine(_: FormState, form: FormData): Promise<FormState> {
  const me = await payUser();
  const id = parseId(form.get("id"));
  if (!id) return { error: "Line not found." };
  return run(me, async (tx, ip) => {
    const r = await one<{ staff_id: number; component: string }>(tx, sql`
      with d as (delete from staff_pay_lines where id = ${id} returning staff_pay_id, component_id)
      select sp.staff_id, c.name as component from d join staff_pay sp on sp.id = d.staff_pay_id join salary_components c on c.id = d.component_id`);
    if (!r) return { error: "Line not found." };
    await log(tx, me, ip, "payroll.staff_line_removed", "staff", r.staff_id, `Removed personal ${r.component}`);
    return { ok: `${r.component} removed.` };
  });
}

// ============================================================================
// Payroll runs
// ============================================================================
export async function preparePayroll(_: FormState, form: FormData): Promise<FormState> {
  const me = await payUser();
  const month = text(form.get("month"), 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { fieldErrors: { month: "Choose the month" } };
  let id: number | null = null;
  const r = await run(me, async (tx, ip) => {
    const x = await one<{ id: number }>(tx, sql`select app.prepare_payroll(${month + "-01"}::date) as id`);
    id = x!.id;
    const runRow = await one<{ run_no: string; staff_count: number; net_kobo: number }>(tx, sql`select run_no, staff_count, net_kobo from payroll_runs where id = ${id}`);
    await log(tx, me, ip, "payroll.prepared", "payroll_run", id,
      `Prepared payroll ${runRow!.run_no} for ${monthLabel(month + "-01")}: ${runRow!.staff_count} staff, ${naira(runRow!.net_kobo)} net`);
    return { ok: "Prepared." };
  });
  if (id) redirect(`/payroll/runs/${id}?done=prepared`);
  return r;
}

async function runLabel(tx: Tx, id: number) {
  return (await one<{ run_no: string; net_kobo: number }>(tx, sql`select run_no, net_kobo from payroll_runs where id = ${id}`)) ?? { run_no: "payroll", net_kobo: 0 };
}

export async function approvePayroll(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireSchoolUser("payroll.approve");
  const id = parseId(form.get("id"));
  if (!id) return { error: "Payroll not found." };
  const r = await run(me, async (tx, ip) => {
    await tx.execute(sql`select app.approve_payroll(${id})`);
    const x = await runLabel(tx, id);
    await log(tx, me, ip, "payroll.approved", "payroll_run", id, `Approved payroll ${x.run_no} (${naira(x.net_kobo)} net)`);
    return { ok: "Approved." };
  });
  if (r?.ok) redirect(`/payroll/runs/${id}?done=approved`);
  return r;
}

export async function payPayroll(_: FormState, form: FormData): Promise<FormState> {
  const me = await payUser();
  const id = parseId(form.get("id"));
  const paidOn = text(form.get("paid_on"), 10);
  const method = text(form.get("method"), 20);
  const reference = text(form.get("reference"), 60);
  if (!id) return { error: "Payroll not found." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) return { fieldErrors: { paid_on: "Give the date paid" } };
  const r = await run(me, async (tx, ip) => {
    await tx.execute(sql`select app.pay_payroll(${id}, ${paidOn}::date, ${method}, ${reference})`);
    const x = await runLabel(tx, id);
    await log(tx, me, ip, "payroll.paid", "payroll_run", id,
      `Recorded payroll ${x.run_no} as paid (${naira(x.net_kobo)}, ${METHOD_LABELS[method] ?? method}${reference ? ` ${reference}` : ""})`);
    return { ok: "Paid." };
  });
  if (r?.ok) redirect(`/payroll/runs/${id}?done=paid`);
  return r;
}

export async function cancelPayroll(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireSchoolUser("payroll.approve");
  const id = parseId(form.get("id"));
  const reason = text(form.get("reason"), 300);
  if (!id) return { error: "Payroll not found." };
  const r = await run(me, async (tx, ip) => {
    await tx.execute(sql`select app.cancel_payroll(${id}, ${reason})`);
    const x = await runLabel(tx, id);
    await log(tx, me, ip, "payroll.cancelled", "payroll_run", id, `Cancelled payroll ${x.run_no}: ${reason}`);
    return { ok: "Cancelled." };
  });
  if (r?.ok) redirect(`/payroll/runs/${id}?done=cancelled`);
  return r;
}

// ============================================================================
// Payslips (draft runs only)
// ============================================================================
async function slipLabel(tx: Tx, id: number) {
  return (await one<{ staff_name: string; run_id: number; run_no: string }>(tx, sql`
    select p.staff_name, p.run_id, r.run_no from payslips p join payroll_runs r on r.id = p.run_id where p.id = ${id}`)) ?? null;
}

export async function addPayslipLine(_: FormState, form: FormData): Promise<FormState> {
  const me = await payUser();
  const id = parseId(form.get("payslip_id"));
  const name = text(form.get("name"), 60);
  const kind = text(form.get("kind"), 20);
  const amount = parseNaira(text(form.get("amount")));
  if (!id) return { error: "Payslip not found." };
  if (name.length < 2) return { fieldErrors: { name: "Describe it, e.g. Overtime" } };
  if (!amount || amount <= 0) return { fieldErrors: { amount: "Give an amount" } };
  return run(me, async (tx, ip) => {
    await tx.execute(sql`select app.add_payslip_line(${id}, ${name}, ${kind}, ${amount})`);
    const s = await slipLabel(tx, id);
    await log(tx, me, ip, "payroll.line_added", "payslip", id,
      `Added ${kind === "deduction" ? "deduction" : "earning"} "${name}" (${naira(amount)}) to ${s?.staff_name}'s payslip in ${s?.run_no}`);
    return { ok: `${name} added.` };
  });
}

export async function removePayslipLine(_: FormState, form: FormData): Promise<FormState> {
  const me = await payUser();
  const id = parseId(form.get("id"));
  const slip = parseId(form.get("payslip_id"));
  if (!id || !slip) return { error: "Line not found." };
  return run(me, async (tx, ip) => {
    const l = await one<{ name: string; amount_kobo: number }>(tx, sql`select name, amount_kobo from payslip_lines where id = ${id}`);
    await tx.execute(sql`select app.remove_payslip_line(${id})`);
    const s = await slipLabel(tx, slip);
    await log(tx, me, ip, "payroll.line_removed", "payslip", slip, `Removed "${l?.name}" (${naira(l?.amount_kobo)}) from ${s?.staff_name}'s payslip in ${s?.run_no}`);
    return { ok: `${l?.name ?? "Line"} removed.` };
  });
}

export async function removePayslip(_: FormState, form: FormData): Promise<FormState> {
  const me = await payUser();
  const id = parseId(form.get("id"));
  if (!id) return { error: "Payslip not found." };
  let runId: number | null = null;
  const r = await run(me, async (tx, ip) => {
    const s = await slipLabel(tx, id);
    if (!s) return { error: "Payslip not found." };
    await tx.execute(sql`select app.remove_payslip(${id})`);
    runId = s.run_id;
    await log(tx, me, ip, "payroll.payslip_removed", "payroll_run", s.run_id, `Left ${s.staff_name} out of payroll ${s.run_no}`);
    return { ok: "Removed." };
  });
  if (runId) redirect(`/payroll/runs/${runId}?done=removed`);
  return r;
}
