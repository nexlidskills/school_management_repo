/**
 * Phase 4 demo data: fees and payments.
 *
 * Greenfield (first term 2026/2027):
 *   - fee items and schedules for this term and next term (by level, SS 3 and
 *     JSS 3 exam fees by class, school bus and lunch as optional items);
 *   - a 10% sibling discount for the youngest of each three-child family and
 *     a 50% scholarship for Damilola Ogunleye (approved), and a staff-child
 *     exemption for Kelechi Okonkwo that is waiting for the principal;
 *   - every student's first-term bill, issued on 1 September 2026, plus a
 *     balance brought forward for Segun Lawal;
 *   - payments: most families paid in full, the Eze family in one payment for
 *     both children, the Lawal and Nwachukwu families part-paid, the Musa
 *     family not yet paid, the Balogun family overpaid (credit), a dishonoured
 *     cheque reversed for the Ibrahim family, and a cash payment the bursar
 *     entered twice for the Etim family with its reversal waiting for the
 *     principal.
 *   Second-term bills are not issued, so "Issue bills" can be tried.
 *
 * Crestview: tuition for its first term and one payment, so isolation can be
 * tested both ways.
 *
 * Runs as the owner inside seed.ts's transaction but goes through the same
 * database functions as the app, signed in as the bursar or principal.
 */
import type { Client } from "pg";
import { person } from "./demo-config";

const N = (naira: number) => naira * 100;   // kobo

async function as(c: Client, userId: number, school: number) {
  await c.query("select set_config('app.user_id', $1, false), set_config('app.school_id', $2, false)", [String(userId), String(school)]);
}

async function val<T>(c: Client, q: string, p: unknown[] = []): Promise<T> {
  const r = await c.query(q, p);
  return Object.values(r.rows[0] ?? {})[0] as T;
}

async function feeSetup(c: Client, school: number, terms: number[], items: {
  name: string; category: string; optional?: boolean; sort: number;
  amounts: { level?: string; className?: string; naira: number; firstTermOnly?: boolean }[];
}[]) {
  const ids: Record<string, number> = {};
  for (const it of items) {
    ids[it.name] = await val<number>(c,
      `insert into fee_items(school_id, name, category, is_optional, sort_order) values ($1,$2,$3,$4,$5) returning id`,
      [school, it.name, it.category, it.optional ?? false, it.sort]);
    for (const [i, term] of terms.entries()) {
      for (const a of it.amounts) {
        if (a.firstTermOnly && i > 0) continue;
        await c.query(
          `insert into fee_schedules(school_id, term_id, fee_item_id, level, class_id, amount_kobo)
           values ($1,$2,$3,$4,(select id from classes where school_id = $1 and name = $5),$6)`,
          [school, term, ids[it.name], a.level ?? null, a.className ?? null, N(a.naira)]);
      }
    }
  }
  return ids;
}

export async function seedFinance(c: Client, schools: { GMS: number; CVA?: number }, users: Map<string, number>) {
  const gms = schools.GMS;
  const principal = users.get("principal@greenfield.example")!;
  const bursar = users.get("bursar@greenfield.example")!;
  const term1 = await val<number>(c, "select id from terms where school_id = $1 and status = 'active'", [gms]);
  const term2 = await val<number>(c, "select id from terms where session_id = (select session_id from terms where id = $1) and ordinal = 2", [term1]);

  await as(c, bursar, gms);
  const items = await feeSetup(c, gms, [term1, term2], [
    { name: "Tuition", category: "tuition", sort: 1, amounts: [
      { level: "nursery", naira: 85000 }, { level: "primary", naira: 110000 },
      { level: "junior_secondary", naira: 140000 }, { level: "senior_secondary", naira: 165000 }] },
    { name: "Development levy", category: "levy", sort: 2, amounts: [{ naira: 15000 }] },
    { name: "PTA levy", category: "levy", sort: 3, amounts: [{ naira: 3000 }] },
    { name: "Books and stationery", category: "books", sort: 4, amounts: [
      { level: "nursery", naira: 12000, firstTermOnly: true }, { level: "primary", naira: 18000, firstTermOnly: true },
      { level: "junior_secondary", naira: 22000, firstTermOnly: true }, { level: "senior_secondary", naira: 25000, firstTermOnly: true }] },
    { name: "Examination fee", category: "exam", sort: 5, amounts: [
      { className: "JSS 3", naira: 15000, firstTermOnly: true }, { className: "SS 3", naira: 38500, firstTermOnly: true }] },
    { name: "School bus", category: "transport", optional: true, sort: 6, amounts: [{ naira: 45000 }] },
    { name: "Lunch", category: "feeding", optional: true, sort: 7, amounts: [{ naira: 30000 }] },
  ]);

  const sid = async (first: string, last: string) =>
    val<number>(c, "select id from students where school_id = $1 and first_name = $2 and last_name = $3", [gms, ...person(first, last)]);

  // Optional fees
  for (const [first, last] of [["Tobi", "Adewale"], ["Precious", "Adewale"], ["Kunle", "Adewale"], ["David", "Etim"], ["Victor", "Etim"]])
    await c.query("insert into fee_subscriptions(school_id, student_id, fee_item_id) values ($1,$2,$3)", [gms, await sid(first, last), items["School bus"]]);
  for (const [first, last] of [["Bolu", "Balogun"], ["Amara", "Okoro"], ["Zainab", "Bello"], ["Tobi", "Adewale"], ["Fatima", "Ibrahim"]])
    await c.query("insert into fee_subscriptions(school_id, student_id, fee_item_id) values ($1,$2,$3)", [gms, await sid(first, last), items["Lunch"]]);

  // Discounts: requested by the bursar, decided by the principal
  const adj = async (first: string, last: string, kind: string, item: number | null, pct: number | null, reason: string) =>
    val<number>(c, "select app.request_adjustment($1,$2,$3,$4,null,null,$5)", [await sid(first, last), kind, item, pct, reason]);
  const approve: number[] = [];
  for (const [first, last] of [["Tobi", "Adewale"], ["Bolu", "Balogun"], ["David", "Etim"], ["Fatima", "Ibrahim"],
                               ["Ibrahim", "Musa"], ["Chiamaka", "Nwachukwu"], ["Ayomide", "Ogunleye"], ["Amara", "Okoro"]])
    approve.push(await adj(first, last, "discount", items["Tuition"], 10, "Sibling discount: third child in the school"));
  approve.push(await adj("Damilola", "Ogunleye", "scholarship", items["Tuition"], 50, "Academic scholarship, 2026/2027 entrance examination"));
  await adj("Kelechi", "Okonkwo", "exemption", items["Tuition"], null, "Staff child: mother is the school nurse");
  await as(c, principal, gms);
  for (const id of approve) await c.query("select app.decide_adjustment($1, true, 'Approved')", [id]);

  // First-term bills
  await as(c, bursar, gms);
  await c.query("select * from app.issue_term_invoices($1, null, '2026-09-28')", [term1]);
  const segun = await sid("Segun", "Lawal");
  await c.query("select app.create_other_invoice($1,$2,'Balance brought forward from 2025/2026',$3,'2026-09-28')", [segun, term1, N(45000)]);

  // Payments
  const accountDue = async (studentId: number) => Number(await val<string>(c,
    "select coalesce(sum(total_kobo - paid_kobo), 0)::bigint from invoices where student_id = any (app.account_students($1)) and status = 'issued'",
    [studentId]));
  let ref = 4100;
  const payerOf = (s: number) => val<string>(c, `select coalesce((select g.full_name from student_guardians sg join guardians g on g.id = sg.guardian_id
                                         where sg.student_id = $1 order by sg.is_primary desc, g.id limit 1), 'Parent')`, [s]);
  const pay = async (studentId: number, on: string, method: string, _payer: string, amount: number, note = "") => {
    const payer = await payerOf(studentId);
    const reference = method === "cash" ? "" : `${method === "pos" ? "POS" : method === "cheque" ? "CHQ" : "TRF"}/${on.replaceAll("-", "")}/${ref++}`;
    return val<number>(c, "select app.record_payment($1,$2::date,$3,$4,$5,$6,null,$7)", [studentId, on, method, reference, payer, amount, note]);
  };
  const full = async (first: string, last: string, on: string, payer: string, method = "bank_transfer") => {
    const s = await sid(first, last);
    return pay(s, on, method, payer, await accountDue(s));
  };

  await full("Chidera", "Eze", "2026-09-10", "");                   // one payment for both Eze children
  await full("Tolu", "Adeyemi", "2026-09-12", "", "pos");
  await full("Tobi", "Adewale", "2026-09-14", "");
  await full("Zainab", "Bello", "2026-09-15", "");
  await full("Ayomide", "Ogunleye", "2026-09-18", "");
  const balogun = await sid("Bolu", "Balogun");
  await pay(balogun, "2026-09-11", "bank_transfer", "", (await accountDue(balogun)) + N(20000),
    "Paid ₦20,000 more than the bill; kept as credit for next term");
  const okoro = await sid("Amara", "Okoro");
  const okoroDue = await accountDue(okoro);
  await pay(okoro, "2026-09-16", "bank_transfer", "", Math.round(okoroDue / 2 / 100) * 100, "First instalment");
  await pay(okoro, "2026-10-30", "bank_transfer", "", await accountDue(okoro), "Second instalment");
  await pay(segun, "2026-09-21", "cash", "", N(150000), "Part payment");
  await pay(await sid("Chiamaka", "Nwachukwu"), "2026-10-05", "bank_transfer", "", N(250000));

  // Ibrahim family: the cheque was dishonoured, so the bursar asked for a
  // reversal, the principal approved it, and the family then paid by transfer.
  const fatima = await sid("Fatima", "Ibrahim");
  const cheque = await pay(fatima, "2026-09-17", "cheque", "", await accountDue(fatima));
  const chequeRev = await val<number>(c, "select app.request_reversal($1, 'Cheque dishonoured by the bank (insufficient funds)')", [cheque]);
  await as(c, principal, gms);
  await c.query("select app.decide_reversal($1, true, 'Confirmed with the bank statement')", [chequeRev]);
  await as(c, bursar, gms);
  await full("Fatima", "Ibrahim", "2026-10-02", "");

  // Etim family: paid cash, and the bursar entered it twice by mistake.
  const david = await sid("David", "Etim");
  const etimDue = await accountDue(david);
  await pay(david, "2026-09-22", "cash", "", etimDue);
  const dup = await pay(david, "2026-09-22", "cash", "", etimDue);
  await c.query("select app.request_reversal($1, 'Entered twice by mistake; the family paid once (see the receipt before this one)')", [dup]);

  // Everyone else except the Musa family pays in full during September.
  const rest = (await c.query(
    `select distinct on (coalesce(s.family_id, -s.id)) s.id from students s
     where s.school_id = $1 and s.status = 'active'
       and exists (select 1 from invoices i where i.student_id = s.id and i.status = 'issued')
       and not exists (select 1 from payments p where p.student_id = any (app.account_students(s.id)))
       and s.last_name <> 'Musa'
     order by coalesce(s.family_id, -s.id), s.id`, [gms])).rows.map((r) => r.id as number);
  for (const [i, s] of rest.entries()) {
    await pay(s, `2026-09-${String(14 + (i % 14)).padStart(2, "0")}`, i % 3 === 2 ? "pos" : "bank_transfer", "", await accountDue(s));
  }

  // Backdate the bills and decisions to the start of term (the functions use
  // today's date). Owner only, guards paused for the seed.
  await c.query("alter table invoices disable trigger invoices_guard");
  await c.query("alter table invoice_lines disable trigger invoice_lines_no_update");
  await c.query("alter table fee_adjustments disable trigger fee_adjustments_guard");
  await c.query("alter table payments disable trigger payments_guard");
  await c.query("alter table payment_allocations disable trigger payment_allocations_no_update");
  await c.query("alter table payment_reversals disable trigger payment_reversals_guard");
  await c.query(`update invoices set issued_on = '2026-09-01', due_on = '2026-09-28', created_at = '2026-09-01 09:00+01'
                 where school_id = $1 and term_id = $2`, [gms, term1]);
  await c.query(`update invoice_lines l set created_at = i.created_at from invoices i where i.id = l.invoice_id and i.school_id = $1`, [gms]);
  await c.query(`update fee_adjustments set requested_at = '2026-08-24 10:00+01',
                   decided_at = case when status = 'pending' then null else timestamptz '2026-08-26 12:00+01' end
                 where school_id = $1`, [gms]);
  await c.query(`update fee_adjustments set requested_at = '2026-12-15 11:20+01' where school_id = $1 and status = 'pending'`, [gms]);
  await c.query(`update payments set created_at = received_on + time '10:30' + (id % 300) * interval '1 minute' where school_id = $1`, [gms]);
  await c.query(`update payments set reversed_at = '2026-09-24 14:00+01' where school_id = $1 and status = 'reversed'`, [gms]);
  await c.query(`update payment_allocations a set created_at = p.created_at from payments p where p.id = a.payment_id and a.school_id = $1`, [gms]);
  await c.query(`update payment_reversals set requested_at = '2026-09-23 09:15+01', decided_at = '2026-09-24 14:00+01'
                 where school_id = $1 and status = 'approved'`, [gms]);
  await c.query(`update payment_reversals set requested_at = '2026-12-17 15:40+01' where school_id = $1 and status = 'pending'`, [gms]);
  await c.query("alter table invoices enable trigger invoices_guard");
  await c.query("alter table invoice_lines enable trigger invoice_lines_no_update");
  await c.query("alter table fee_adjustments enable trigger fee_adjustments_guard");
  await c.query("alter table payments enable trigger payments_guard");
  await c.query("alter table payment_allocations enable trigger payment_allocations_no_update");
  await c.query("alter table payment_reversals enable trigger payment_reversals_guard");

  // ---- Crestview ------------------------------------------------------------
  const cva = schools.CVA;
  if (!cva) {
    await c.query("select set_config('app.user_id', '', false), set_config('app.school_id', '', false)");
    return;
  }
  const head = users.get("head@crestview.example")!;
  await as(c, head, cva);
  const cvaTerm = await val<number>(c, "select id from terms where school_id = $1 and status = 'active'", [cva]);
  await feeSetup(c, cva, [cvaTerm], [
    { name: "Tuition", category: "tuition", sort: 1, amounts: [{ naira: 95000 }] },
    { name: "Development levy", category: "levy", sort: 2, amounts: [{ naira: 10000 }] },
  ]);
  await c.query("select * from app.issue_term_invoices($1, null, '2026-09-30')", [cvaTerm]);
  const kemi = await val<number>(c, "select id from students where school_id = $1 and first_name = 'Kemi'", [cva]);
  await c.query("select app.record_payment($1, '2026-09-20', 'bank_transfer', 'TRF/CVA/0001', 'Mrs. Adeyemi', $2, null, '')", [kemi, N(60000)]);

  await c.query("select set_config('app.user_id', '', false), set_config('app.school_id', '', false)");
}
