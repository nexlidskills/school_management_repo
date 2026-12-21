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
  const st = (k: string, first: string, last: string) => q(k, "select id from students where first_name = $1 and last_name = $2", [first, last]);
  await st("chidera", "Chidera", "Eze"); await st("obinna", "Obinna", "Eze"); await st("usman", "Usman", "Musa");
  await st("aisha", "Aisha", "Musa"); await st("bolu", "Bolu", "Balogun"); await st("kelechi", "Kelechi", "Okonkwo");
  await st("tolu", "Tolu", "Adeyemi"); await st("kemi", "Kemi", "Adeyemi"); await st("tobi", "Tobi", "Adewale");
  await q("term1", "select id from terms where school_id = 1 and status = 'active'");
  await q("term2", "select t2.id from terms t1 join terms t2 on t2.session_id = t1.session_id and t2.ordinal = 2 where t1.id = $1", [ids.term1]);
  await q("oldTerm", "select id from terms where school_id = 1 and status = 'closed' order by starts_on desc limit 1");
  await q("usmanInv", "select id from invoices where student_id = $1 and term_id = $2", [ids.usman, ids.term1]);
  await q("aishaInv", "select id from invoices where student_id = $1 and term_id = $2", [ids.aisha, ids.term1]);
  await q("chideraInv", "select id from invoices where student_id = $1 and term_id = $2", [ids.chidera, ids.term1]);
  await q("toluInv", "select id from invoices where student_id = $1 and term_id = $2", [ids.tolu, ids.term1]);
  await q("kemiInv", "select id from invoices where student_id = $1", [ids.kemi]);
  await q("ezePayment", "select id from payments where student_id = $1", [ids.chidera]);
  await q("pendingRev", "select id from payment_reversals where status = 'pending'");
  await q("pendingAdj", "select id from fee_adjustments where status = 'pending'");
  await q("tuition", "select id from fee_items where school_id = 1 and name = 'Tuition'");
  await q("bus", "select id from fee_items where school_id = 1 and name = 'School bus'");
  await c.end();
});

const gmsAdmin = () => U["principal@greenfield.example"];
const cvaAdmin = () => U["head@crestview.example"];
const bursar = () => U["bursar@greenfield.example"];
const ngozi = () => U["ngozi.okafor@greenfield.example"];
const eze = () => U["eze.family@example.com"];                // Chidera and Obinna Eze
const adeyemi = () => U["adeyemi.family@example.com"];        // Tolu at Greenfield, Kemi at Crestview

const FINANCE_TABLES = ["fee_items", "fee_schedules", "fee_subscriptions", "fee_adjustments", "invoices", "invoice_lines",
  "payments", "payment_allocations", "payment_reversals"];

const count = async (c: Client, sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows[0].n as number;
const pay = (c: Client, student: number, amount: number, opts: { on?: string; method?: string; ref?: string; alloc?: unknown } = {}) =>
  attempt(c, "select app.record_payment($1, coalesce($2::date, app.lagos_today()), $3, $4, 'Test payer', $5, $6::jsonb, '')",
    [student, opts.on ?? null, opts.method ?? "cash", opts.ref ?? "", amount, opts.alloc === undefined ? null : JSON.stringify(opts.alloc)]);

describe("phase 4: fees are private to each school", () => {
  it("another school sees none of Greenfield's finance data and cannot act on it", async () => {
    await asApp(cvaAdmin(), S.CVA, async (c) => {
      expect(await count(c, "select count(*)::int n from invoices")).toBe(3);   // Crestview's own
      expect(await count(c, "select count(*)::int n from invoices where school_id = $1", [S.GMS])).toBe(0);
      for (const t of FINANCE_TABLES) expect(await count(c, `select count(*)::int n from ${t} where school_id = $1`, [S.GMS]), t).toBe(0);
      expect((await pay(c, ids.chidera, 100000))?.code).toBe("P0002");
      expect((await attempt(c, "select app.apply_credit($1)", [ids.usmanInv]))?.code).toBe("P0002");
      expect((await attempt(c, "select app.request_reversal($1, 'not ours at all')", [ids.ezePayment]))?.code).toBe("P0002");
      expect((await attempt(c, "select app.cancel_invoice($1, 'not ours at all')", [ids.usmanInv]))?.code).toBe("P0002");
      expect(await count(c, "select app.account_credit($1)::int n", [ids.bolu])).toBe(0);
      expect(await count(c, "select cardinality(app.account_students($1))::int n", [ids.bolu])).toBe(0);
    });
    await asApp(bursar(), S.GMS, async (c) => {
      expect(await count(c, "select count(*)::int n from invoices where school_id <> $1", [S.GMS])).toBe(0);
      expect(await count(c, "select count(*)::int n from payments where school_id <> $1", [S.GMS])).toBe(0);
      expect((await pay(c, ids.kemi, 100000))?.code).toBe("P0002");
    });
  });

  it("a parent at two schools sees only that school's bills", async () => {
    await asApp(adeyemi(), S.GMS, async (c) => {
      expect((await c.query("select id from invoices")).rows.map((r) => r.id)).toEqual([ids.toluInv]);
    });
    await asApp(adeyemi(), S.CVA, async (c) => {
      expect((await c.query("select id from invoices")).rows.map((r) => r.id)).toEqual([ids.kemiInv]);
    });
  });
});

describe("phase 4: demo data", () => {
  it("has the expected bills, gap-free receipts and pending approvals", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      expect(await count(c, "select count(*)::int n from invoices where term_id = $1 and kind = 'term'", [ids.term1])).toBe(32);
      const nos = (await c.query("select receipt_no from payments order by id")).rows.map((r) => r.receipt_no as string);
      expect(nos.map((n) => Number(n.split("/").pop()))).toEqual(nos.map((_, i) => i + 1));
      expect(await count(c, "select count(*)::int n from payments where status = 'reversed'")).toBe(1);
      expect(await count(c, "select count(*)::int n from payment_reversals where status = 'pending'")).toBe(1);
      expect(await count(c, "select count(*)::int n from fee_adjustments where status = 'pending'")).toBe(1);
      expect(await count(c, "select count(*)::int n from invoices where total_kobo < paid_kobo")).toBe(0);
      // invoice totals equal their lines; paid equals valid allocations
      expect(await count(c, `select count(*)::int n from invoices i
        where i.total_kobo <> (select sum(amount_kobo) from invoice_lines l where l.invoice_id = i.id)
           or i.paid_kobo <> coalesce((select sum(a.amount_kobo) from payment_allocations a join payments p on p.id = a.payment_id
                                       where a.invoice_id = i.id and p.status = 'valid'), 0)`)).toBe(0);
      expect(await count(c, "select app.account_credit($1)::int n", [ids.bolu])).toBe(2000000);   // ₦20,000 overpaid
    });
  });
});

describe("phase 4: who can do what", () => {
  it("teachers see no finance records and cannot record payments", async () => {
    await asApp(ngozi(), S.GMS, async (c) => {
      for (const t of FINANCE_TABLES) expect(await count(c, `select count(*)::int n from ${t}`), t).toBe(0);
      expect((await pay(c, ids.chidera, 100000))?.code).toBe("42501");
      expect((await attempt(c, "select * from app.issue_term_invoices($1)", [ids.term2]))?.code).toBe("42501");
    });
  });

  it("parents see only their own children's bills and payments", async () => {
    await asApp(eze(), S.GMS, async (c) => {
      const kids = (await c.query("select distinct student_id from invoices order by 1")).rows.map((r) => r.student_id);
      expect(kids).toEqual([ids.chidera, ids.obinna].sort((a, b) => a - b));
      expect((await c.query("select id from payments")).rows.map((r) => r.id)).toEqual([ids.ezePayment]);
      for (const t of ["fee_adjustments", "payment_reversals", "fee_items", "fee_schedules"]) expect(await count(c, `select count(*)::int n from ${t}`), t).toBe(0);
      expect(await count(c, "select count(*)::int n from invoices where id = $1", [ids.usmanInv])).toBe(0);
      expect((await pay(c, ids.chidera, 100000))?.code).toBe("42501");
      expect(await count(c, "select cardinality(app.account_students($1))::int n", [ids.usman])).toBe(0);
    });
  });

  it("the app role cannot write bills or payments directly, and nobody can delete or edit them", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      expect((await attempt(c, "update invoices set total_kobo = 0 where id = $1", [ids.usmanInv]))?.code).toBe("42501");
      expect((await attempt(c, "update payments set amount_kobo = 1 where id = $1", [ids.ezePayment]))?.code).toBe("42501");
      expect((await attempt(c, "delete from payments where id = $1", [ids.ezePayment]))?.code).toBe("42501");
      expect((await attempt(c, `insert into payments(school_id, receipt_no, student_id, received_on, method, payer_name, amount_kobo)
                                values ($1, 'FAKE/1', $2, current_date, 'cash', 'Someone', 100)`, [S.GMS, ids.chidera]))?.code).toBe("42501");
      expect((await attempt(c, "insert into payment_allocations(school_id, payment_id, invoice_id, amount_kobo) values ($1,$2,$3,100)",
        [S.GMS, ids.ezePayment, ids.usmanInv]))?.code).toBe("42501");
      expect((await attempt(c, "select app.allocate($1, $2, 100, false)", [ids.ezePayment, ids.usmanInv]))?.code).toBe("42501");
    });
    const o = new Client({ connectionString: TEST_OWNER_URL });
    await o.connect();
    try {
      await o.query("begin");
      expect((await attempt(o, "delete from payments where id = $1", [ids.ezePayment]))?.code).toBe("42501");
      expect((await attempt(o, "update payments set amount_kobo = 1 where id = $1", [ids.ezePayment]))?.code).toBe("42501");
      expect((await attempt(o, "delete from invoice_lines where invoice_id = $1", [ids.usmanInv]))?.code).toBe("42501");
      expect((await attempt(o, "update invoice_lines set amount_kobo = 1 where invoice_id = $1", [ids.usmanInv]))?.code).toBe("42501");
      expect((await attempt(o, "delete from invoices where id = $1", [ids.usmanInv]))?.code).toBe("42501");
    } finally {
      await o.query("rollback");
      await o.end();
    }
  });
});

describe("phase 4: payments", () => {
  it("checks dates, references and duplicates", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      expect((await pay(c, ids.usman, 1000, { on: "2099-01-01" }))?.message).toMatch(/future/);
      expect((await pay(c, ids.usman, 1000, { method: "bank_transfer" }))?.message).toMatch(/reference/);
      expect((await pay(c, ids.usman, 0))?.code).toBe("22023");
      expect(await pay(c, ids.usman, 1000, { method: "pos", ref: "POS/TEST/77" })).toBeNull();
      expect((await pay(c, ids.usman, 1000, { method: "pos", ref: "pos/test/77" }))?.code).toBe("23505");
    });
  });

  it("allocations cannot exceed a bill's balance or the payment, or reach another family's bill", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      const bal = await count(c, "select (total_kobo - paid_kobo)::int n from invoices where id = $1", [ids.usmanInv]);
      expect((await pay(c, ids.usman, bal + 100, { alloc: [{ invoice: ids.usmanInv, amount: bal + 100 }] }))?.message).toMatch(/balance/);
      expect((await pay(c, ids.usman, 100, { alloc: [{ invoice: ids.usmanInv, amount: 50 }, { invoice: ids.aishaInv, amount: 60 }] }))?.message).toMatch(/more than the payment/);
      expect((await pay(c, ids.usman, 100, { alloc: [{ invoice: ids.chideraInv, amount: 100 }] }))?.message).toMatch(/another family/);
    });
  });

  it("settles the family's oldest bills first, keeps the rest as credit, and numbers receipts without gaps", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      const due = await count(c, "select sum(total_kobo - paid_kobo)::int n from invoices where student_id = any (app.account_students($1)) and status = 'issued'", [ids.usman]);
      const before = (await c.query("select max(receipt_no) m from payments")).rows[0].m as string;
      expect((await pay(c, ids.usman, 1, { on: "2099-01-01" }))).not.toBeNull();   // refused: must not use up a number
      const r = await c.query("select app.record_payment($1, app.lagos_today(), 'cash', '', 'Alhaji Musa', $2) id", [ids.usman, due + 500000]);
      const p = (await c.query("select receipt_no from payments where id = $1", [r.rows[0].id])).rows[0].receipt_no as string;
      expect(Number(p.split("/").pop())).toBe(Number(before.split("/").pop()) + 1);
      expect(await count(c, "select count(*)::int n from invoices where student_id = any (app.account_students($1)) and paid_kobo < total_kobo", [ids.usman])).toBe(0);
      expect(await count(c, "select app.account_credit($1)::int n", [ids.aisha])).toBe(500000);   // credit is the family's
    });
  });

  it("credit can be used on a later bill", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      const inv = (await c.query("select app.create_other_invoice($1, $2, 'Excursion to the museum', 300000, app.lagos_today()) id", [ids.bolu, ids.term1])).rows[0].id;
      expect(await count(c, "select app.apply_credit($1)::int n", [inv])).toBe(300000);
      expect(await count(c, "select (total_kobo - paid_kobo)::int n from invoices where id = $1", [inv])).toBe(0);
      expect(await count(c, "select app.account_credit($1)::int n", [ids.bolu])).toBe(2000000 - 300000);
      expect((await attempt(c, "select app.apply_credit($1)", [inv]))?.message).toMatch(/nothing left/);
    });
  });
});

describe("phase 4: reversals need a second person", () => {
  it("the requester cannot approve, the bursar cannot decide, and approval re-opens the bills", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      expect((await attempt(c, "select app.decide_reversal($1, true, '')", [ids.pendingRev]))?.code).toBe("42501");
      expect((await attempt(c, "select app.request_reversal($1, 'no')", [ids.ezePayment]))?.code).toBe("22023");   // reason too short
    });
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const rev = (await c.query("select app.request_reversal($1, 'Testing the four-eyes rule') id", [ids.ezePayment])).rows[0].id;
      expect((await attempt(c, "select app.decide_reversal($1, true, '')", [rev]))?.message).toMatch(/Someone other/);
      // The bursar's pending request: the principal may decide it.
      const pid = (await c.query("select payment_id from payment_reversals where id = $1", [ids.pendingRev])).rows[0].payment_id;
      const amount = await count(c, "select amount_kobo::int n from payments where id = $1", [pid]);
      expect((await attempt(c, "select app.decide_reversal($1, false, '')", [ids.pendingRev]))?.message).toMatch(/why/);
      await c.query("select app.decide_reversal($1, true, 'Duplicate confirmed')", [ids.pendingRev]);
      expect((await c.query("select status from payments where id = $1", [pid])).rows[0].status).toBe("reversed");
      // the duplicate was all credit, so the Etim bills stay paid and the credit disappears
      expect(await count(c, "select app.account_credit((select student_id from payments where id = $1))::int n", [pid])).toBe(0);
      expect((await attempt(c, "select app.request_reversal($1, 'reverse it again')", [pid]))?.message).toMatch(/already reversed/);
      expect(amount).toBeGreaterThan(0);
    });
  });

  it("reversing a payment that paid bills makes them owing again", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      const before = await count(c, "select sum(paid_kobo)::int n from invoices where student_id = any (app.account_students($1))", [ids.chidera]);
      const rev = (await c.query("select app.request_reversal($1, 'Transfer recalled by the bank') id", [ids.ezePayment])).rows[0].id;
      await c.query("select set_config('app.user_id', $1, true)", [String(gmsAdmin())]);
      await c.query("select app.decide_reversal($1, true, 'Confirmed')", [rev]);
      const after = await count(c, "select sum(paid_kobo)::int n from invoices where student_id = any (app.account_students($1))", [ids.chidera]);
      expect(before).toBeGreaterThan(0);
      expect(after).toBe(0);
      expect(await count(c, "select count(*)::int n from payment_allocations where payment_id = $1", [ids.ezePayment])).toBe(2);   // history kept
    });
  });
});

describe("phase 4: bills", () => {
  it("issues next term's bills from the schedule with optional fees and discounts, once", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      const r = (await c.query("select * from app.issue_term_invoices($1, null, null)", [ids.term2])).rows[0];
      expect(r.issued).toBe(32);
      expect((await c.query("select * from app.issue_term_invoices($1, null, null)", [ids.term2])).rows[0].issued).toBe(0);
      const lines = (await c.query(`select l.description, l.amount_kobo::int amt from invoice_lines l join invoices i on i.id = l.invoice_id
                                    where i.student_id = $1 and i.term_id = $2 order by l.id`, [ids.tobi, ids.term2])).rows;
      expect(lines.map((l) => l.description)).toEqual(["Tuition", "Development levy", "PTA levy", "School bus", "Lunch",
        "Sibling discount: third child in the school (10% off Tuition)"]);   // no books in second term
      expect(lines[5].amt).toBe(-850000);
      expect((await attempt(c, "select app.issue_term_invoice($1, $2)", [ids.tobi, ids.term2]))?.code).toBe("23505");
      expect((await attempt(c, "select * from app.issue_term_invoices($1)", [ids.oldTerm]))?.message).toMatch(/closed/);
    });
  });

  it("changing a fee later does not change a bill already issued", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      const before = await count(c, "select total_kobo::int n from invoices where id = $1", [ids.usmanInv]);
      await c.query("update fee_schedules set amount_kobo = amount_kobo * 2 where term_id = $1", [ids.term1]);
      expect(await count(c, "select total_kobo::int n from invoices where id = $1", [ids.usmanInv])).toBe(before);
    });
  });

  it("only administrators reduce or cancel bills, and never below what was paid", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      expect((await attempt(c, "select app.add_invoice_line($1, 'Goodwill', -1000)", [ids.usmanInv]))?.code).toBe("42501");
      expect(await attempt(c, "select app.add_invoice_line($1, 'Replacement tie', 250000)", [ids.usmanInv])).toBeNull();
      expect((await attempt(c, "select app.cancel_invoice($1, 'Billed in error')", [ids.usmanInv]))?.code).toBe("42501");
    });
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const paid = await count(c, "select (total_kobo - paid_kobo)::int n from invoices where id = $1", [ids.toluInv]);
      expect(paid).toBe(0);
      expect((await attempt(c, "select app.add_invoice_line($1, 'Correction', -1000)", [ids.toluInv]))?.message).toMatch(/already been paid/);
      expect((await attempt(c, "select app.cancel_invoice($1, 'Billed in error')", [ids.toluInv]))?.message).toMatch(/reverse them/);
      await c.query("select app.cancel_invoice($1, 'Billed in error, reissuing')", [ids.usmanInv]);
      expect((await c.query("select status from invoices where id = $1", [ids.usmanInv])).rows[0].status).toBe("cancelled");
      expect((await c.query("select app.issue_term_invoice($1, $2) id", [ids.usman, ids.term1])).rows[0].id).toBeGreaterThan(ids.usmanInv);
    });
  });
});

describe("phase 4: discounts need an administrator", () => {
  it("the bursar requests, the principal approves, and the discount reaches unpaid bills once", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      expect((await attempt(c, "select app.decide_adjustment($1, true, '')", [ids.pendingAdj]))?.code).toBe("42501");
      const id = (await c.query("select app.request_adjustment($1, 'discount', null, null, 2000000, $2, 'Hardship support for this term') id",
        [ids.usman, ids.term1])).rows[0].id;
      const before = await count(c, "select total_kobo::int n from invoices where id = $1", [ids.usmanInv]);
      await c.query("select set_config('app.user_id', $1, true)", [String(gmsAdmin())]);
      expect(await count(c, "select app.decide_adjustment($1, true, 'Approved')::int n", [id])).toBe(1);
      expect(await count(c, "select total_kobo::int n from invoices where id = $1", [ids.usmanInv])).toBe(before - 2000000);
      expect((await attempt(c, "select app.apply_adjustments($1)", [ids.usmanInv]))?.code).toBe("42501");   // internal only
      expect((await attempt(c, "select app.decide_adjustment($1, true, '')", [id]))?.message).toMatch(/already been decided/);
    });
  });

  it("a fully paid bill is not taken below what was paid", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const inv = (await c.query("select id, total_kobo::int t from invoices where student_id = $1 and term_id = $2", [ids.kelechi, ids.term1])).rows[0];
      expect(await count(c, "select app.decide_adjustment($1, true, 'Approved')::int n", [ids.pendingAdj])).toBe(0);
      expect(await count(c, "select total_kobo::int n from invoices where id = $1", [inv.id])).toBe(inv.t);
    });
  });
});

describe("phase 4: plan features", () => {
  it("a school without the fees feature cannot record payments or issue bills", async () => {
    const o = new Client({ connectionString: TEST_OWNER_URL });
    await o.connect();
    try {
      await o.query("begin");
      await o.query(`update school_feature_overrides set enabled = false
                     where school_id = $1 and feature_id = (select id from features where key = 'finance')`, [S.CVA]);
      await o.query("select set_config('app.user_id', $1, true), set_config('app.school_id', $2, true)", [String(cvaAdmin()), String(S.CVA)]);
      expect((await attempt(o, "select app.record_payment($1, app.lagos_today(), 'cash', '', 'x y', 100)", [ids.kemi]))?.code).toBe("P0403");
      expect((await attempt(o, "insert into fee_items(school_id, name) values ($1, 'Sports')", [S.CVA]))?.code).toBe("P0403");
    } finally {
      await o.query("rollback");
      await o.end();
    }
  });
});
