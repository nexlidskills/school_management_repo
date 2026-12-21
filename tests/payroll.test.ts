import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { asApp, attempt, lookup } from "./helpers";
import { TEST_OWNER_URL } from "./env";

let S: Record<string, number>;
let U: Record<string, number>;
const ids: Record<string, number> = {};

beforeAll(async () => {
  const l = await lookup();
  S = l.schools;
  U = l.users;
  const c = new Client({ connectionString: TEST_OWNER_URL });
  await c.connect();
  const q = async (k: string, sql: string, p: unknown[] = []) => { ids[k] = (await c.query(sql, p)).rows[0]?.id; };
  await q("sep", "select id from payroll_runs where run_no = 'GMS/PAY/2026-09'");
  await q("dec", "select id from payroll_runs where run_no = 'GMS/PAY/2026-12'");
  await q("decNgozi", "select p.id from payslips p join payroll_runs r on r.id = p.run_id where r.run_no = 'GMS/PAY/2026-12' and p.staff_no = 'GMS/STF/0003'");
  await q("sepNgozi", "select p.id from payslips p join payroll_runs r on r.id = p.run_id where r.run_no = 'GMS/PAY/2026-09' and p.staff_no = 'GMS/STF/0003'");
  await q("sepTunde", "select p.id from payslips p join payroll_runs r on r.id = p.run_id where r.run_no = 'GMS/PAY/2026-09' and p.staff_no = 'GMS/STF/0004'");
  await q("sepLine", "select l.id from payslip_lines l where l.payslip_id = $1 limit 1", [ids.sepNgozi]);
  await q("decLine", "select l.id from payslip_lines l where l.payslip_id = $1 and l.name = 'Cooperative savings'", [ids.decNgozi]);
  await q("chairs", "select id from expenses where description like 'Twenty classroom chairs%'");
  await q("diesel", "select id from expenses where description like 'Diesel%' order by spent_on limit 1");
  await q("salaryExp", "select id from expenses where source = 'payroll' order by spent_on limit 1");
  await q("utilities", "select id from expense_categories where school_id = 1 and name = 'Utilities and diesel'");
  await q("salaries", "select id from expense_categories where school_id = 1 and name = 'Salaries'");
  await q("teachers", "select id from salary_structures where school_id = 1 and name = 'Graduate staff'");
  await c.end();
});

const gmsAdmin = () => U["principal@greenfield.example"];
const cvaAdmin = () => U["head@crestview.example"];
const bursar = () => U["bursar@greenfield.example"];
const ngozi = () => U["ngozi.okafor@greenfield.example"];
const tunde = () => U["tunde.bakare@greenfield.example"];
const eze = () => U["eze.family@example.com"];

const PAY_TABLES = ["salary_components", "salary_structures", "salary_structure_lines", "staff_pay", "staff_pay_lines",
  "payroll_runs", "payslips", "payslip_lines", "salary_payments", "expense_categories", "expenses", "expense_receipts"];
const count = async (c: Client, sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows[0].n as number;
const naira = (n: number) => n * 100;

async function asOwner<T>(fn: (c: Client) => Promise<T>) {
  const c = new Client({ connectionString: TEST_OWNER_URL });
  await c.connect();
  try {
    await c.query("begin");
    return await fn(c);
  } finally {
    await c.query("rollback").catch(() => {});
    await c.end();
  }
}

describe("phase 6: payroll and expenses are private", () => {
  it("another school sees nothing and cannot act on Greenfield's records", async () => {
    await asApp(cvaAdmin(), S.CVA, async (c) => {
      for (const t of PAY_TABLES) expect(await count(c, `select count(*)::int n from ${t}`), t).toBe(0);
      // Crestview's plan has neither feature.
      expect((await attempt(c, "select app.prepare_payroll('2026-12-01')"))?.code).toBe("P0403");
      expect((await attempt(c, "select app.void_expense($1, 'not ours at all')", [ids.chairs]))?.code).toBe("P0403");
      expect((await attempt(c, "insert into expense_categories(school_id, name) values (2, 'Diesel')"))?.code).toBe("P0403");
    });
  });

  it("parents see none of it; a teacher sees only their own approved payslips", async () => {
    await asApp(eze(), S.GMS, async (c) => {
      for (const t of PAY_TABLES) expect(await count(c, `select count(*)::int n from ${t}`), t).toBe(0);
    });
    await asApp(ngozi(), S.GMS, async (c) => {
      // September, October, November (paid); not December (still a draft).
      expect((await c.query("select staff_no, period::text from payslips order by period")).rows).toEqual([
        { staff_no: "GMS/STF/0003", period: "2026-09-01" },
        { staff_no: "GMS/STF/0003", period: "2026-10-01" },
        { staff_no: "GMS/STF/0003", period: "2026-11-01" },
      ]);
      expect(await count(c, "select count(*)::int n from payslip_lines where payslip_id = $1", [ids.sepTunde])).toBe(0);
      expect(await count(c, "select count(*)::int n from salary_payments")).toBe(3);
      for (const t of ["payroll_runs", "staff_pay", "staff_pay_lines", "expenses", "expense_receipts", "salary_structures"])
        expect(await count(c, `select count(*)::int n from ${t}`), t).toBe(0);
      expect((await attempt(c, "select app.prepare_payroll('2027-01-01')"))?.code).toBe("42501");
      expect((await attempt(c, "select app.record_expense($1, current_date, 'Pens', '', 100, false, null, null, null)", [ids.utilities]))?.code).toBe("42501");
    });
  });

  it("the bursar sees payroll, staff records and expenses", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      expect(await count(c, "select count(*)::int n from payroll_runs")).toBe(4);
      expect(await count(c, "select count(*)::int n from staff")).toBe(8);
      expect(await count(c, "select count(*)::int n from expenses")).toBe(18);
    });
  });
});

describe("phase 6: demo data adds up", () => {
  it("payslip totals match their lines, and run totals match their payslips", async () => {
    await asOwner(async (c) => {
      expect(await count(c, `select count(*)::int n from payslips p where gross_kobo <> coalesce((select sum(amount_kobo) from payslip_lines l where l.payslip_id = p.id and kind = 'earning'), 0)
        or deductions_kobo <> coalesce((select sum(amount_kobo) from payslip_lines l where l.payslip_id = p.id and kind = 'deduction'), 0)
        or net_kobo <> gross_kobo - deductions_kobo`)).toBe(0);
      expect(await count(c, `select count(*)::int n from payroll_runs r where net_kobo <> (select coalesce(sum(net_kobo), 0) from payslips where run_id = r.id)
        or staff_count <> (select count(*) from payslips where run_id = r.id)`)).toBe(0);
      // Each paid run: one salary payment per payslip and one Salaries expense for the net total.
      expect(await count(c, `select count(*)::int n from payroll_runs r where r.status = 'paid' and (
        (select coalesce(sum(amount_kobo), 0) from salary_payments where run_id = r.id) <> r.net_kobo
        or (select amount_kobo from expenses where payroll_run_id = r.id) <> r.net_kobo)`)).toBe(0);
      expect((await c.query("select net_kobo from payslips where id = $1", [ids.sepNgozi])).rows[0].net_kobo).toBe(naira(226800));
    });
  });
});

describe("phase 6: payroll workflow", () => {
  it("the bursar prepares; the same person cannot approve; another administrator can", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      expect((await attempt(c, "select app.approve_payroll($1)", [ids.dec]))?.code).toBe("42501");   // not an administrator
      expect((await attempt(c, "select app.prepare_payroll('2026-12-15')"))?.code).toBe("23505");   // December exists
      expect((await attempt(c, "select app.prepare_payroll('2027-03-01')"))?.code).toBe("22023");   // too far ahead
      const jan = (await c.query("select app.prepare_payroll('2027-01-01') as id")).rows[0].id;
      expect((await c.query("select run_no, staff_count, prepared_by from payroll_runs where id = $1", [jan])).rows[0])
        .toEqual({ run_no: "GMS/PAY/2027-01", staff_count: 8, prepared_by: bursar() });
    });
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const jan = (await c.query("select app.prepare_payroll('2027-01-01') as id")).rows[0].id;
      expect((await attempt(c, "select app.approve_payroll($1)", [jan]))?.code).toBe("42501");   // prepared it herself
      await c.query("select app.approve_payroll($1)", [ids.dec]);                                 // the bursar prepared December
      expect((await c.query("select status, approved_by from payroll_runs where id = $1", [ids.dec])).rows[0])
        .toEqual({ status: "approved", approved_by: gmsAdmin() });
    });
  });

  it("one-off lines change a draft only; approved payslips never change", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      const before = (await c.query("select net_kobo from payroll_runs where id = $1", [ids.dec])).rows[0].net_kobo;
      await c.query("select app.add_payslip_line($1, 'Christmas bonus', 'earning', $2)", [ids.decNgozi, naira(20000)]);
      await c.query("select app.remove_payslip_line($1)", [ids.decLine]);   // cooperative savings paused this month
      expect((await c.query("select net_kobo from payslips where id = $1", [ids.decNgozi])).rows[0].net_kobo).toBe(naira(226800 + 20000 + 10000));
      expect((await c.query("select net_kobo from payroll_runs where id = $1", [ids.dec])).rows[0].net_kobo).toBe(before + naira(30000));
      // A deduction larger than the pay is refused.
      expect((await attempt(c, "select app.add_payslip_line($1, 'Loan', 'deduction', $2)", [ids.decNgozi, naira(900000)]))?.code).toBe("23514");
      // September is paid: nothing changes.
      expect((await attempt(c, "select app.add_payslip_line($1, 'Bonus', 'earning', 100)", [ids.sepNgozi]))?.code).toBe("42501");
      expect((await attempt(c, "select app.remove_payslip_line($1)", [ids.sepLine]))?.code).toBe("42501");
      expect((await attempt(c, "select app.remove_payslip($1)", [ids.sepNgozi]))?.code).toBe("42501");
      // The app cannot write payslips or runs directly.
      expect((await attempt(c, "update payslips set net_kobo = 1 where id = $1", [ids.decNgozi]))?.code).toBe("42501");
      expect((await attempt(c, "update payroll_runs set status = 'paid' where id = $1", [ids.dec]))?.code).toBe("42501");
    });
    await asOwner(async (c) => {
      expect((await attempt(c, "update payslip_lines set amount_kobo = 1 where id = $1", [ids.sepLine]))?.code).toBe("42501");
      expect((await attempt(c, "delete from payroll_runs where id = $1", [ids.sep]))?.code).toBe("42501");
      expect((await attempt(c, "update payroll_runs set net_kobo = 1 where id = $1", [ids.sep]))?.code).toBe("42501");
      expect((await attempt(c, "delete from salary_payments"))?.code).toBe("42501");
    });
  });

  it("paying an approved run records payments and one Salaries expense; paying twice is refused", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      expect((await attempt(c, "select app.pay_payroll($1, current_date, 'bank_transfer', 'X1')", [ids.dec]))?.code).toBe("22023");  // still a draft
      await c.query("select app.approve_payroll($1)", [ids.dec]);
      expect((await attempt(c, "select app.pay_payroll($1, current_date, 'bank_transfer', '')", [ids.dec]))?.code).toBe("22023");     // no reference
      expect((await attempt(c, "select app.pay_payroll($1, current_date + 3, 'bank_transfer', 'GTB/1')", [ids.dec]))?.code).toBe("22023");  // future
      const exp = (await c.query("select app.pay_payroll($1, current_date, 'bank_transfer', 'GTB/SAL/1226') as id", [ids.dec])).rows[0].id;
      const run = (await c.query("select status, net_kobo, staff_count from payroll_runs where id = $1", [ids.dec])).rows[0];
      expect(run.status).toBe("paid");
      expect(await count(c, "select count(*)::int n from salary_payments where run_id = $1", [ids.dec])).toBe(run.staff_count);
      expect((await c.query("select amount_kobo, category_id, source, payment_status from expenses where id = $1", [exp])).rows[0])
        .toEqual({ amount_kobo: run.net_kobo, category_id: ids.salaries, source: "payroll", payment_status: "paid" });
      expect((await attempt(c, "select app.pay_payroll($1, current_date, 'bank_transfer', 'GTB/2')", [ids.dec]))?.code).toBe("22023");
      expect((await attempt(c, "select app.cancel_payroll($1, 'changed my mind')", [ids.dec]))?.code).toBe("22023");
      expect((await attempt(c, "select app.void_expense($1, 'salaries were wrong')", [exp]))?.code).toBe("22023");
    });
  });

  it("a cancelled run frees the month for a new one", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      expect((await attempt(c, "select app.cancel_payroll($1, 'no')", [ids.dec]))?.code).toBe("22023");
      await c.query("select app.cancel_payroll($1, 'Wrong allowances; preparing again')", [ids.dec]);
      await c.query("select set_config('app.user_id', $1, true)", [String(bursar())]);
      const again = (await c.query("select app.prepare_payroll('2026-12-01') as id")).rows[0].id;
      expect((await c.query("select run_no from payroll_runs where id = $1", [again])).rows[0].run_no).toBe("GMS/PAY/2026-12-2");
    });
  });

  it("someone who left is not paid; staff with no structure are refused clearly", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      await c.query("select app.cancel_payroll($1, 'Preparing again for the test')", [ids.dec]);
      await c.query("update staff set status = 'exited', exited_on = '2026-11-30', exit_reason = 'Resigned' where staff_no = 'GMS/STF/0005'");
      const id = (await c.query("select app.prepare_payroll('2026-12-01') as id")).rows[0].id;
      expect(await count(c, "select count(*)::int n from payslips where run_id = $1", [id])).toBe(7);
      expect(await count(c, "select count(*)::int n from payslips where run_id = $1 and staff_no = 'GMS/STF/0005'", [id])).toBe(0);
      await c.query("update staff_pay set structure_id = null where staff_id = (select id from staff where staff_no = 'GMS/STF/0004')");
      expect((await attempt(c, "select app.prepare_payroll('2027-01-01')"))?.code).toBe("22023");
    });
  });
});

describe("phase 6: expenses", () => {
  it("the bursar records expenses with gap-free numbers; dates and references are checked", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      const rec = (d: string, paid: boolean, method: string | null, ref: string) =>
        attempt(c, "select app.record_expense($1, $2::date, 'Diesel', 'Total', $3, $4, $2::date, $5, $6)", [ids.utilities, d, naira(1000), paid, method, ref]);
      expect((await rec("2099-01-01", false, null, ""))?.code).toBe("22023");
      expect((await rec("2020-01-01", false, null, ""))?.code).toBe("22023");
      expect((await rec("2026-12-01", true, "bank_transfer", ""))?.code).toBe("22023");   // no reference
      expect((await attempt(c, "select app.record_expense($1, current_date, 'Pay', '', 100, false, null, null, null)", [ids.salaries]))?.code).toBe("22023");
      // A failed attempt does not use up a number.
      const id = (await c.query("select app.record_expense($1, '2026-12-01', 'Diesel', 'Total', 100000, true, '2026-12-01', 'cash', '') as id", [ids.utilities])).rows[0].id;
      expect((await c.query("select expense_no from expenses where id = $1", [id])).rows[0].expense_no).toBe("GMS/EXP/2026/000019");
      // The app cannot write expenses directly.
      expect((await attempt(c, "update expenses set amount_kobo = 1 where id = $1", [ids.diesel]))?.code).toBe("42501");
      expect((await attempt(c, "insert into expenses(school_id, expense_no, category_id, spent_on, description, amount_kobo, payment_status) values (1, 'X', $1, current_date, 'Fake', 1, 'unpaid')", [ids.utilities]))?.code).toBe("42501");
    });
  });

  it("an unpaid expense is marked paid once; only an administrator voids, with a reason; nothing is deleted", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      expect((await attempt(c, "select app.void_expense($1, 'Chairs not delivered')", [ids.chairs]))?.code).toBe("42501");
      await c.query("select app.mark_expense_paid($1, current_date, 'bank_transfer', 'GTB/TRF/40001')", [ids.chairs]);
      expect((await attempt(c, "select app.mark_expense_paid($1, current_date, 'cash', '')", [ids.chairs]))?.code).toBe("22023");
    });
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      expect((await attempt(c, "select app.void_expense($1, 'no')", [ids.diesel]))?.code).toBe("22023");
      await c.query("select app.void_expense($1, 'Recorded against the wrong month')", [ids.diesel]);
      expect((await c.query("select status, voided_by from expenses where id = $1", [ids.diesel])).rows[0]).toEqual({ status: "voided", voided_by: gmsAdmin() });
      expect((await attempt(c, "select app.void_expense($1, 'again and again')", [ids.diesel]))?.code).toBe("22023");
      expect((await attempt(c, "select app.void_expense($1, 'salaries were wrong')", [ids.salaryExp]))?.code).toBe("22023");
    });
    await asOwner(async (c) => {
      expect((await attempt(c, "delete from expenses where id = $1", [ids.chairs]))?.code).toBe("42501");
      expect((await attempt(c, "update expenses set amount_kobo = 1 where id = $1", [ids.chairs]))?.code).toBe("42501");
      expect((await attempt(c, "update expenses set status = 'voided', voided_at = now() where id = $1 and false", [ids.chairs]))).toBeNull();
    });
  });

  it("receipt files attach to valid expenses, within the size and type limits, and never change", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      const add = (exp: number, type: string, bytes: Buffer) => attempt(c, `insert into expense_receipts(school_id, expense_id, file_name, content_type, size_bytes, data, uploaded_by)
        values (1, $1, 'r.pdf', $2, $3, $4, $5)`, [exp, type, bytes.length, bytes, bursar()]);
      expect(await add(ids.chairs, "application/pdf", Buffer.from("%PDF-1.4 test"))).toBeNull();
      expect((await add(ids.chairs, "application/x-msdownload", Buffer.from("MZ")))?.code).toBe("23514");
      expect((await add(ids.chairs, "image/png", Buffer.alloc(2 * 1024 * 1024 + 1)))?.code).toBe("23514");
      expect((await attempt(c, "update expense_receipts set file_name = 'x'"))?.code).toBe("42501");
      expect((await attempt(c, "delete from expense_receipts"))?.code).toBe("42501");
    });
    await asApp(tunde(), S.GMS, async (c) => {
      expect((await attempt(c, `insert into expense_receipts(school_id, expense_id, file_name, content_type, size_bytes, data, uploaded_by)
        values (1, $1, 'r.pdf', 'application/pdf', 3, '\\x010203', $2)`, [ids.chairs, tunde()]))?.code).toBe("42501");
    });
  });

  it("setup tables are writable by finance staff only", async () => {
    await asApp(tunde(), S.GMS, async (c) => {
      expect((await attempt(c, "insert into salary_components(school_id, name, kind) values (1, 'Bonus', 'earning')"))?.code).toBe("42501");
      expect((await c.query("update salary_structure_lines set amount_kobo = 1")).rowCount).toBe(0);
    });
    await asApp(bursar(), S.GMS, async (c) => {
      expect((await c.query("update salary_structure_lines set amount_kobo = amount_kobo + 100 where structure_id = $1", [ids.teachers])).rowCount).toBe(4);
      // Changing a structure never changes a payslip already issued.
      expect((await c.query("select net_kobo from payslips where id = $1", [ids.sepNgozi])).rows[0].net_kobo).toBe(naira(226800));
    });
  });
});
