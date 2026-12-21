import "server-only";
import { sql } from "drizzle-orm";
import { one, rows, type Tx } from "@/lib/db";

// All queries run under Row-Level Security: bursars and administrators see
// payroll; staff see only their own approved payslips.

export const RUN_STATUS: Record<string, { label: string; chip: string }> = {
  draft: { label: "Draft: waiting for approval", chip: "chip-wait" },
  approved: { label: "Approved: to be paid", chip: "chip-wait" },
  paid: { label: "Paid", chip: "chip-ok" },
  cancelled: { label: "Cancelled", chip: "chip-bad" },
};

export const SOURCE_LABELS: Record<string, string> = { structure: "Structure", personal: "Personal", one_off: "This month only" };

export const PAY_METHODS = ["bank_transfer", "cash", "cheque", "other"] as const;

export function monthLabel(period: string) {
  return new Intl.DateTimeFormat("en-NG", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${period.slice(0, 10)}T00:00:00Z`));
}

export type RunRow = {
  id: number; run_no: string; period: string; status: string; staff_count: number;
  gross_kobo: number; deductions_kobo: number; net_kobo: number;
  prepared_by: number | null; prepared_by_name: string; prepared_at: string;
  approved_by_name: string; approved_at: string | null;
  paid_on: string | null; pay_method: string | null; pay_reference: string; paid_by_name: string;
  cancel_reason: string; cancelled_by_name: string; cancelled_at: string | null;
  expense_id: number | null; expense_no: string | null;
};

const RUN_COLS = sql`r.id, r.run_no, r.period, r.status, r.staff_count, r.gross_kobo, r.deductions_kobo, r.net_kobo,
  r.prepared_by, r.prepared_by_name, r.prepared_at, r.approved_by_name, r.approved_at, r.paid_on, r.pay_method, r.pay_reference,
  r.paid_by_name, r.cancel_reason, r.cancelled_by_name, r.cancelled_at, e.id as expense_id, e.expense_no`;

export async function listRuns(tx: Tx) {
  return rows<RunRow>(tx, sql`select ${RUN_COLS} from payroll_runs r left join expenses e on e.payroll_run_id = r.id
    order by r.period desc, r.id desc`);
}

export async function runById(tx: Tx, id: number) {
  return one<RunRow>(tx, sql`select ${RUN_COLS} from payroll_runs r left join expenses e on e.payroll_run_id = r.id where r.id = ${id}`);
}

export type PayslipRow = {
  id: number; run_id: number; staff_id: number; period: string; staff_no: string; staff_name: string; position: string;
  department: string; structure: string; bank_name: string; account_number: string; account_name: string;
  gross_kobo: number; deductions_kobo: number; net_kobo: number; one_offs: number;
};

export async function runPayslips(tx: Tx, runId: number) {
  return rows<PayslipRow>(tx, sql`
    select p.*, (select count(*)::int from payslip_lines l where l.payslip_id = p.id and l.source = 'one_off') as one_offs
    from payslips p where p.run_id = ${runId} order by p.staff_no`);
}

export type PayslipDetail = PayslipRow & {
  run_no: string | null; run_status: string | null; paid_on: string | null; pay_method: string | null;
};

/** A payslip with its run's status (the run is hidden from staff, so its status comes from the payment). */
export async function payslipById(tx: Tx, id: number) {
  return one<PayslipDetail>(tx, sql`
    select p.*, 0 as one_offs, r.run_no, r.status as run_status,
           coalesce(sp.paid_on, r.paid_on) as paid_on, coalesce(sp.method, r.pay_method) as pay_method
    from payslips p left join payroll_runs r on r.id = p.run_id left join salary_payments sp on sp.payslip_id = p.id
    where p.id = ${id}`);
}

export type PayslipLine = { id: number; name: string; kind: string; amount_kobo: number; source: string; added_by_name: string };

export async function payslipLines(tx: Tx, id: number) {
  return rows<PayslipLine>(tx, sql`
    select id, name, kind, amount_kobo, source, added_by_name from payslip_lines where payslip_id = ${id}
    order by kind = 'deduction', sort_order, id`);
}

/** The signed-in staff member's own payslips (approved runs only). */
export async function myPayslips(tx: Tx) {
  return rows<PayslipDetail>(tx, sql`
    select p.*, 0 as one_offs, null as run_no, null as run_status, sp.paid_on, sp.method as pay_method
    from payslips p left join salary_payments sp on sp.payslip_id = p.id
    where p.id = any (app.my_payslip_ids()) order by p.period desc`);
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------
export type Component = { id: number; name: string; kind: string; sort_order: number; status: string; used: number };

export async function components(tx: Tx) {
  return rows<Component>(tx, sql`
    select c.id, c.name, c.kind, c.sort_order, c.status,
           (select count(*)::int from salary_structure_lines l where l.component_id = c.id)
           + (select count(*)::int from staff_pay_lines l where l.component_id = c.id) as used
    from salary_components c order by c.status, c.kind, c.sort_order, c.name`);
}

export type Structure = { id: number; name: string; description: string; status: string; staff: number; gross: number; deductions: number };

export async function structures(tx: Tx) {
  return rows<Structure>(tx, sql`
    select s.id, s.name, s.description, s.status,
           (select count(*)::int from staff_pay sp where sp.structure_id = s.id and sp.on_payroll) as staff,
           coalesce((select sum(l.amount_kobo) from salary_structure_lines l join salary_components c on c.id = l.component_id where l.structure_id = s.id and c.kind = 'earning'), 0)::bigint as gross,
           coalesce((select sum(l.amount_kobo) from salary_structure_lines l join salary_components c on c.id = l.component_id where l.structure_id = s.id and c.kind = 'deduction'), 0)::bigint as deductions
    from salary_structures s order by s.status, s.name`);
}

export type StructureLine = { id: number; structure_id: number; component_id: number; component: string; kind: string; amount_kobo: number };

export async function structureLines(tx: Tx) {
  return rows<StructureLine>(tx, sql`
    select l.id, l.structure_id, l.component_id, c.name as component, c.kind, l.amount_kobo
    from salary_structure_lines l join salary_components c on c.id = l.component_id order by c.kind, c.sort_order`);
}

export type StaffPayRow = {
  staff_id: number; staff_no: string; name: string; position: string | null; status: string; employment_type: string;
  pay_id: number | null; structure_id: number | null; structure: string | null; bank_name: string | null; account_number: string | null;
  account_name: string | null; on_payroll: boolean | null; extras: number; monthly_net: number | null;
};

/** Every current staff member with their pay setup and expected monthly net pay. */
export async function staffPay(tx: Tx, staffId?: number) {
  return rows<StaffPayRow>(tx, sql`
    select st.id as staff_id, st.staff_no, trim(st.title || ' ' || st.first_name || ' ' || st.last_name) as name, po.name as position,
           st.status, st.employment_type, sp.id as pay_id, sp.structure_id, ss.name as structure, sp.bank_name, sp.account_number,
           sp.account_name, sp.on_payroll,
           (select count(*)::int from staff_pay_lines l where l.staff_pay_id = sp.id) as extras,
           case when sp.structure_id is not null then (
             select coalesce(sum(case c.kind when 'earning' then x.amt else -x.amt end), 0)::bigint from (
               select l.component_id, l.amount_kobo as amt from salary_structure_lines l
               where l.structure_id = sp.structure_id and not exists (select 1 from staff_pay_lines pl where pl.staff_pay_id = sp.id and pl.component_id = l.component_id)
               union all select pl.component_id, pl.amount_kobo from staff_pay_lines pl where pl.staff_pay_id = sp.id) x
             join salary_components c on c.id = x.component_id where c.status = 'active') end as monthly_net
    from staff st left join positions po on po.id = st.position_id
    left join staff_pay sp on sp.staff_id = st.id left join salary_structures ss on ss.id = sp.structure_id
    where st.status <> 'exited' ${staffId ? sql`and st.id = ${staffId}` : sql``}
    order by st.staff_no`);
}

export type StaffPayLine = { id: number; component_id: number; component: string; kind: string; amount_kobo: number; note: string };

export async function staffPayLines(tx: Tx, payId: number) {
  return rows<StaffPayLine>(tx, sql`
    select l.id, l.component_id, c.name as component, c.kind, l.amount_kobo, l.note
    from staff_pay_lines l join salary_components c on c.id = l.component_id where l.staff_pay_id = ${payId} order by c.kind, c.sort_order`);
}

/** The month to suggest for the next payroll: the month after the latest run, or this month. */
export async function nextPeriod(tx: Tx) {
  return (await one<{ p: string }>(tx, sql`
    select coalesce((select (max(period) + interval '1 month')::date from payroll_runs where status <> 'cancelled'),
                    date_trunc('month', app.lagos_today())::date)::text as p`))!.p;
}
