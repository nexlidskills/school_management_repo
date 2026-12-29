/**
 * Phase 6 demo data: payroll and expenses (Greenfield only; Crestview's plan
 * has neither).
 *
 * Payroll:
 *   - components (basic, housing, transport, responsibility allowance; pension,
 *     PAYE as entered by the school, cooperative savings, staff loan repayment);
 *   - three structures (senior management, graduate staff, support staff) and
 *     every staff member's pay setup with fictional bank details;
 *   - September, October and November 2026 payrolls prepared by the bursar,
 *     approved by the principal and paid by bank transfer (each one created a
 *     "Salaries" expense);
 *   - December 2026 prepared by the bursar, waiting for the principal.
 *
 * Expenses for the first term: diesel, electricity, repairs, printing,
 * inter-house sports, internet and bank charges; twenty chairs not yet paid
 * for; and a sports expense entered twice, voided by the principal.
 *
 * Runs as the owner inside seed.ts's transaction but goes through the same
 * database functions as the app, signed in as the bursar or principal.
 */
import type { Client } from "pg";
import { demo, staffNo, lit } from "./demo-config";

const N = (naira: number) => naira * 100;   // kobo

async function as(c: Client, userId: number, school: number) {
  await c.query("select set_config('app.user_id', $1, false), set_config('app.school_id', $2, false)", [String(userId), String(school)]);
}

async function val<T>(c: Client, q: string, p: unknown[] = []): Promise<T> {
  const r = await c.query(q, p);
  return Object.values(r.rows[0] ?? {})[0] as T;
}

/** A one-page PDF, standing in for a scanned receipt. */
function receiptPdf(lines: string[]) {
  const text = lines.map((l, i) => `BT /F1 12 Tf 50 ${780 - i * 18} Td (${l.replace(/[()\\]/g, "")}) Tj ET`).join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

export async function seedPayroll(c: Client, gms: number, userIds: Map<string, number>) {
  const u = (email: string) => {
    const id = userIds.get(email);
    if (!id) throw new Error(`No demo user ${email}`);
    return id;
  };
  const principal = u("principal@greenfield.example");
  const bursar = u("bursar@greenfield.example");
  await as(c, principal, gms);

  // ---- Components and structures ------------------------------------------
  const comp: Record<string, number> = {};
  const components: [string, string][] = [
    ["Basic salary", "earning"], ["Housing allowance", "earning"], ["Transport allowance", "earning"],
    ["Responsibility allowance", "earning"], ["Pension (employee, 8%)", "deduction"], ["PAYE tax", "deduction"],
    ["Cooperative savings", "deduction"], ["Staff loan repayment", "deduction"],
  ];
  for (const [i, [name, kind]] of components.entries())
    comp[name] = Number(await val(c, "insert into salary_components(school_id, name, kind, sort_order) values ($1,$2,$3,$4) returning id", [gms, name, kind, i * 10]));

  const structures: [string, string, [string, number][]][] = [
    ["Senior management", "Principal and vice principal", [["Basic salary", 350000], ["Housing allowance", 140000], ["Transport allowance", 60000], ["Pension (employee, 8%)", 28000]]],
    ["Graduate staff", "Teachers and officers with a degree or HND", [["Basic salary", 165000], ["Housing allowance", 55000], ["Transport allowance", 30000], ["Pension (employee, 8%)", 13200]]],
    ["Support staff", "Security, cleaning and drivers", [["Basic salary", 80000], ["Transport allowance", 15000]]],
  ];
  const struct: Record<string, number> = {};
  for (const [name, desc, lines] of structures) {
    const id = Number(await val(c, "insert into salary_structures(school_id, name, description) values ($1,$2,$3) returning id", [gms, name, desc]));
    struct[name] = id;
    for (const [cn, amt] of lines)
      await c.query("insert into salary_structure_lines(school_id, structure_id, component_id, amount_kobo) values ($1,$2,$3,$4)", [gms, id, comp[cn], N(amt)]);
  }

  // ---- Staff pay (bank details are fictional) ------------------------------
  const pay: [string, string, string, string, [string, number, string][]][] = [
    ["GMS/STF/0001", "Senior management", "Zenith Bank", "2087713450", [["PAYE tax", 32500, "As advised by the accountant"]]],
    ["GMS/STF/0002", "Graduate staff", "GTBank", "0123498877", [["Responsibility allowance", 45000, "Bursar"]]],
    ["GMS/STF/0003", "Graduate staff", "Access Bank", "0691120345", [["Cooperative savings", 10000, "Staff cooperative"]]],
    ["GMS/STF/0004", "Graduate staff", "First Bank", "3047781196", []],
    ["GMS/STF/0005", "Graduate staff", "UBA", "2154409873", []],
    ["GMS/STF/0006", "Graduate staff", "Fidelity Bank", "6012237784", [["Staff loan repayment", 25000, "₦150,000 loan, Sept 2026 to Feb 2027"]]],
    ["GMS/STF/0007", "Graduate staff", "Zenith Bank", "2211906458", [["Responsibility allowance", 30000, "Head of Sciences"]]],
    ["GMS/STF/0008", "Support staff", "Wema Bank", "0239917765", []],
    ...(demo.profile === "islamic" ? [
      ["GMS/STF/0009", "Graduate staff", "Jaiz Bank", "0004417728", []],
      ["GMS/STF/0010", "Graduate staff", "Jaiz Bank", "0004418863", [["Cooperative savings", 10000, "Staff cooperative"]]],
    ] as [string, string, string, string, [string, number, string][]][] : []),
  ];
  for (const [no, s, bank, acct, extras] of pay) {
    const st = (await c.query<{ id: number; name: string }>(
      "select id, first_name || ' ' || last_name as name from staff where school_id = $1 and staff_no = $2", [gms, staffNo(no)])).rows[0];
    const pid = Number(await val(c, `insert into staff_pay(school_id, staff_id, structure_id, bank_name, account_number, account_name, updated_by_name)
      values ($1,$2,$3,$4,$5,upper($6),${lit(demo.principalName)}) returning id`, [gms, st.id, struct[s], bank, acct, st.name]));
    for (const [cn, amt, note] of extras)
      await c.query("insert into staff_pay_lines(school_id, staff_pay_id, component_id, amount_kobo, note) values ($1,$2,$3,$4,$5)", [gms, pid, comp[cn], N(amt), note]);
  }

  // ---- Expense categories ---------------------------------------------------
  const cat: Record<string, number> = {};
  for (const [i, name] of ["Salaries", "Utilities and diesel", "Repairs and maintenance", "Furniture and equipment", "Teaching materials",
    "Printing and stationery", "Events and sports", "Internet and phone", "Bank charges", "Other"].entries())
    cat[name] = Number(await val(c, "insert into expense_categories(school_id, name, is_system, sort_order) values ($1,$2,$3,$4) returning id",
      [gms, name, name === "Salaries", i * 10]));

  // ---- Expenses ------------------------------------------------------------
  type Exp = [string, string, string, string, number, string | null, string?];   // date, category, description, payee, naira, method (null = unpaid), reference
  const list: Exp[] = [
    ["2026-09-03", "Teaching materials", "Chalk, markers and wall charts for the new term", "Lagos Educational Supplies", 68500, "bank_transfer", "GTB/TRF/30911"],
    ["2026-09-08", "Utilities and diesel", "Diesel for the generator (400 litres)", "Total Energies, Ikeja", 520000, "bank_transfer", "GTB/TRF/30962"],
    ["2026-09-15", "Utilities and diesel", "Electricity bill, August", "Ikeja Electric", 184300, "online", "IE-08-55019"],
    ["2026-10-02", "Repairs and maintenance", "Repair of the borehole pump", "Adewale Plumbing Works", 95000, "cash"],
    ["2026-10-06", "Utilities and diesel", "Diesel for the generator (400 litres)", "Total Energies, Ikeja", 540000, "bank_transfer", "GTB/TRF/31207"],
    ["2026-10-15", "Utilities and diesel", "Electricity bill, September", "Ikeja Electric", 176900, "online", "IE-09-55019"],
    ["2026-10-20", "Printing and stationery", "Printing of mid-term test papers", "Bright Print, Ogba", 42000, "cash"],
    ["2026-11-05", "Utilities and diesel", "Diesel for the generator (400 litres)", "Total Energies, Ikeja", 560000, "bank_transfer", "GTB/TRF/31588"],
    ["2026-11-14", "Events and sports", "Inter-house sports: medals, canopies and refreshments", "Funke Events and Rentals", 310000, "bank_transfer", "GTB/TRF/31702"],
    ["2026-11-14", "Events and sports", "Inter-house sports: medals, canopies and refreshments", "Funke Events and Rentals", 310000, "bank_transfer", "GTB/TRF/31702-A"],
    ["2026-11-20", "Internet and phone", "Internet subscription, November to January", "Spectranet", 90000, "online", "SPN-449120"],
    ["2026-12-04", "Printing and stationery", "Printing of first-term examination papers", "Bright Print, Ogba", 128000, "bank_transfer", "GTB/TRF/32011"],
    ["2026-12-09", "Furniture and equipment", "Twenty classroom chairs for JSS 1", "Oshodi Furniture Makers", 240000, null],
    ["2026-12-10", "Utilities and diesel", "Electricity bill, November", "Ikeja Electric", 191250, "online", "IE-11-55019"],
    ["2026-12-15", "Bank charges", "Bank charges and SMS alerts, November", "GTBank", 6450, "other", "Statement Nov 2026"],
  ];
  const ids: number[] = [];
  // Records, in date order, the expenses up to a date (so numbers follow the calendar).
  async function expensesUpTo(day: string) {
    await as(c, bursar, gms);
    while (ids.length < list.length && list[ids.length][0] <= day) {
      const [d, cname, desc, payee, amt, method, ref] = list[ids.length];
      ids.push(Number(await val(c, "select app.record_expense($1, $2::date, $3, $4, $5, $6, $2::date, $7, $8)",
        [cat[cname], d, desc, payee, N(amt), method !== null, method, ref ?? ""])));
    }
  }
  // ---- Payroll runs ---------------------------------------------------------
  const runs: { month: string; paid?: string; ref?: string; extra?: [string, string, number][] }[] = [
    { month: "2026-09-01", paid: "2026-09-28", ref: "GTB/SAL/0926" },
    { month: "2026-10-01", paid: "2026-10-28", ref: "GTB/SAL/1026", extra: [["GMS/STF/0008", "Overtime (open day)", 12000]] },
    { month: "2026-11-01", paid: "2026-11-27", ref: "GTB/SAL/1126", extra: [["GMS/STF/0008", "Overtime (inter-house sports)", 15000]] },
    { month: "2026-12-01", extra: [["GMS/STF/0008", "Overtime (end-of-term events)", 15000]] },
  ];
  for (const r of runs) {
    await as(c, bursar, gms);
    const id = Number(await val(c, "select app.prepare_payroll($1::date)", [r.month]));
    for (const [no, name, amt] of r.extra ?? []) {
      const slip = await val<number>(c, "select p.id from payslips p where p.run_id = $1 and p.staff_no = $2", [id, staffNo(no)]);
      await c.query("select app.add_payslip_line($1, $2, 'earning', $3)", [slip, name, N(amt)]);
    }
    const prepared = r.paid ? `${r.paid.slice(0, 8)}22 11:00+01` : "2026-12-18 10:30+01";
    if (r.paid) {
      await expensesUpTo(r.paid);
      await as(c, principal, gms);
      await c.query("select app.approve_payroll($1)", [id]);
      await as(c, bursar, gms);
      await c.query("select app.pay_payroll($1, $2::date, 'bank_transfer', $3)", [id, r.paid, r.ref]);
    }
    // Backdate to when it happened (guards off only for this).
    await c.query("alter table payroll_runs disable trigger payroll_runs_guard");
    await c.query(`update payroll_runs set prepared_at = $2::timestamptz,
        approved_at = case when approved_at is not null then $2::timestamptz + interval '1 day 2 hours' end,
        paid_at = case when paid_at is not null then paid_on + time '15:00' end where id = $1`, [id, prepared]);
    await c.query("alter table payroll_runs enable trigger payroll_runs_guard");
  }
  await expensesUpTo("2026-12-31");

  // The duplicate sports entry, voided by the principal.
  const first = await val<string>(c, "select expense_no from expenses where id = $1", [ids[8]]);
  await as(c, principal, gms);
  await c.query("select app.void_expense($1, $2)", [ids[9], `Entered twice; the payment is ${first}`]);
  await c.query("alter table expenses disable trigger expenses_guard");
  await c.query("update expenses set created_at = spent_on + time '13:20' where source = 'manual' and school_id = $1", [gms]);
  await c.query("update expenses set created_at = paid_on + time '15:05' where source = 'payroll' and school_id = $1", [gms]);
  await c.query("update expenses set voided_at = timestamptz '2026-11-16 09:10+01' where id = $1", [ids[9]]);
  await c.query("alter table expenses enable trigger expenses_guard");

  // A scanned receipt for the September diesel.
  const pdf = receiptPdf(["TOTAL ENERGIES - IKEJA SERVICE STATION", "Invoice 0098812   8 September 2026", "Customer: Greenfield Model Schools",
    "AGO (diesel) 400 litres @ N1,300", "Total: N520,000.00", "Paid by transfer GTB/TRF/30962. Thank you."]);
  await c.query(`insert into expense_receipts(school_id, expense_id, file_name, content_type, size_bytes, data, uploaded_by, uploaded_by_name, created_at)
    values ($1,$2,'total-diesel-invoice-0098812.pdf','application/pdf',$3,$4,$5,'Mr. Ibrahim Musa','2026-09-08 16:00+01')`,
    [gms, ids[1], pdf.length, pdf, bursar]);

  await c.query("select set_config('app.user_id', '', false), set_config('app.school_id', '', false)");
}
