/** Journeys through the office modules: students, staff, fees, expenses, announcements. */
import { afterAll, describe, expect, it } from "vitest";
import { BASE, closeBrowser, healthy, open, press, signIn, text } from "./helpers";

afterAll(closeBrowser);
const stamp = Date.now().toString().slice(-5);

describe("Students", () => {
  it("STU-01 Principal admits a new student with a new parent, and finds them on the Students page", async () => {
    const s = await signIn("principal");
    await open(s, "/students/new");
    const p = s.page;
    await p.fill("[name=first_name]", "Adaeze");
    await p.fill("[name=last_name]", `Tester${stamp}`);
    await p.selectOption("[name=gender]", { index: 1 });
    await p.fill("[name=date_of_birth]", "2016-03-04");
    await p.selectOption("[name=arm_id]", { index: 1 });
    await p.fill("[name=guardian_name]", "Mrs. Ifeoma Tester");
    await p.fill("[name=guardian_phone]", "08031234567");
    await p.selectOption("[name=guardian_relationship]", { index: 1 }).catch(() => p.fill("[name=guardian_relationship]", "Mother"));
    await press(s, "Admit student");
    expect(await text(s)).toMatch(/admitted|Admission number|GMS\//i);
    await open(s, `/students?q=Tester${stamp}`);
    expect(await text(s)).toContain(`Tester${stamp}`);
    await Promise.all([p.waitForURL(/\/students\/\d+/), p.getByRole("link", { name: new RegExp(`Tester${stamp}`) }).first().click()]);
    await p.waitForLoadState("networkidle");
    await healthy(s);
    expect(await text(s)).toContain("Mrs. Ifeoma Tester");
    await s.ctx.close();
  });

  it("STU-02 A form with missing details is refused with a clear message, nothing saved", async () => {
    const s = await signIn("principal");
    await open(s, "/students/new");
    await s.page.fill("[name=first_name]", "Nolast");
    await s.page.evaluate(() => document.querySelectorAll("form [required]").forEach((e) => e.removeAttribute("required")));
    await press(s, "Admit student");
    expect(await text(s)).toContain("Enter the surname");
    expect(s.page.url()).toContain("/students/new");
    await open(s, "/students?q=Nolast");
    expect(await text(s)).not.toContain("Nolast");
    await s.ctx.close();
  });

  it("STU-03 Bursar can admit students; a teacher cannot open the admission form", async () => {
    const b = await signIn("bursar");
    await open(b, "/students/new");
    expect(await b.page.getByRole("button", { name: "Admit student" }).count()).toBe(1);
    await b.ctx.close();
    const t = await signIn("teacher");
    await t.page.goto(`${BASE}/students/new`);
    expect(t.page.url()).toMatch(/denied=1|\/students\/import|\/dashboard/);
    await t.ctx.close();
  });
});

describe("Staff", () => {
  it("STF-01 Principal adds a staff member with a teacher sign-in", async () => {
    const s = await signIn("principal");
    await open(s, "/staff");
    const p = s.page;
    await p.fill("[name=first_name]", "Kemi");
    await p.fill("[name=last_name]", `Staff${stamp}`);
    await p.fill("[name=phone]", `0803${stamp}11`.slice(0, 11));
    await p.fill("[name=email]", `kemi${stamp}@greenfield.example`);
    const role = p.locator("[name=login_role]");
    if (await role.count()) await role.selectOption("teacher").catch(() => {});
    await press(s, "Add staff member");
    await open(s, `/staff?q=Staff${stamp}`);
    expect(await text(s)).toContain(`Staff${stamp}`);
    await s.ctx.close();
  });
  it("STF-02 A staff number already used by someone else is refused", async () => {
    const s = await signIn("principal");
    await open(s, "/staff");
    const existing = (await s.page.locator("main table tbody tr td:first-child span.text-muted").first().innerText()).trim();
    expect(existing).toMatch(/\w/);
    const p = s.page;
    await p.fill("[name=first_name]", "Dupe");
    await p.fill("[name=last_name]", `Number${stamp}`);
    await p.fill("[name=staff_no]", existing);
    await press(s, "Add staff member");
    expect(await text(s)).toContain("That staff number, or that person's login, is already used by another staff record.");
    await s.ctx.close();
  });
  it("STF-03 Teachers and parents cannot open the staff records", async () => {
    for (const who of ["teacher", "parent"] as const) {
      const s = await signIn(who);
      await s.page.goto(`${BASE}/staff`);
      expect(s.page.url(), who).toMatch(/denied=1|\/dashboard|\/children/);
      await s.ctx.close();
    }
  });
});

describe("Fees and payments", () => {
  it("FEE-01 Bursar records a bank transfer and gets a receipt with the account balance", async () => {
    const s = await signIn("bursar");
    await open(s, "/fees/payments/new?q=Eze");
    await Promise.all([s.page.waitForURL(/student=\d+/), s.page.getByRole("link", { name: "Choose" }).first().click()]);
    await s.page.waitForLoadState("networkidle");
    await s.page.fill("[name=amount]", "25,000");
    await s.page.fill("[name=reference]", `TRF${stamp}`);
    await s.page.fill("[name=payer_name]", "Mr. Eze");
    await press(s, "Save payment and issue receipt");
    await s.page.waitForURL(/\/fees\/payments\/\d+/);
    await healthy(s);
    expect(await text(s)).toMatch(/RCT|Receipt/i);
    expect(await text(s)).toContain("25,000");
    expect(await text(s)).toMatch(/The account today[\s\S]*Balance owed/);
    // The receipt downloads as a PDF.
    const pdfHref = await s.page.locator("a[href*='pdf']").first().getAttribute("href");
    expect(pdfHref).toBeTruthy();
    const r = await s.ctx.request.get(`${BASE}${pdfHref}`);
    expect(r.status()).toBe(200);
    expect((await r.body()).subarray(0, 4).toString()).toBe("%PDF");
    await s.ctx.close();
  });

  it("FEE-05 A part payment shows, for each bill it paid, how much is still to pay, and the note", async () => {
    const s = await signIn("bursar");
    await open(s, "/fees/payments/new?q=Nwachukwu");
    await Promise.all([s.page.waitForURL(/student=\d+/), s.page.getByRole("link", { name: "Choose" }).first().click()]);
    await s.page.fill("[name=amount]", "10,000");
    await s.page.fill("[name=reference]", `PART${stamp}`);
    await s.page.fill("[name=payer_name]", "Mrs. Nwachukwu");
    await s.page.fill("[name=note]", `Part payment ${stamp}`);
    await press(s, "Save payment and issue receipt");
    await s.page.waitForURL(/\/fees\/payments\/\d+/);
    const t = await text(s);
    expect(t).toContain("Still to pay on the bill");
    expect(t).toContain(`Part payment ${stamp}`);
    expect(t).toMatch(/Balance owed\s*₦[1-9]/);
    await s.ctx.close();
  });

  it("FEE-02 An amount that is not a number is refused", async () => {
    const s = await signIn("bursar");
    await open(s, "/fees/payments/new?q=Eze");
    await Promise.all([s.page.waitForURL(/student=\d+/), s.page.getByRole("link", { name: "Choose" }).first().click()]);
    await s.page.waitForLoadState("networkidle");
    await s.page.fill("[name=amount]", "abc");
    await s.page.fill("[name=payer_name]", "Mr. Eze");
    await press(s, "Save payment and issue receipt");
    expect(await text(s)).toMatch(/Enter the amount/i);
    expect(s.page.url()).toContain("/fees/payments/new");
    await s.ctx.close();
  });

  it("FEE-03 The parent sees the new payment and the balance on their child's fee statement", async () => {
    const s = await signIn("parent");
    await open(s, "/children");
    const kids = [...new Set(await s.page.locator("main a[href^='/children/']").evaluateAll((as) => as.map((a) => a.getAttribute("href")!)))];
    let seen = false;
    for (const k of kids) {
      await open(s, k);
      await Promise.all([s.page.waitForURL(/\/fees\/accounts\/\d+/), s.page.getByRole("link", { name: "Full statement" }).click()]);
      await s.page.waitForLoadState("networkidle");
      await healthy(s);
      if ((await text(s)).includes("25,000")) { seen = true; break; }
    }
    expect(seen).toBe(true);
    expect(await text(s)).toMatch(/Balance|owed|credit/i);
    await s.ctx.close();
  });

  it("FEE-04 Teachers and parents cannot open the fees office", async () => {
    for (const who of ["teacher", "parent"] as const) {
      const s = await signIn(who);
      await s.page.goto(`${BASE}/fees/payments/new`);
      expect(s.page.url()).toMatch(/denied=1|\/dashboard|\/children/);
      await s.ctx.close();
    }
  });
});

describe("Expenses", () => {
  it("EXP-01 Bursar records an expense and gets an expense number", async () => {
    const s = await signIn("bursar");
    await open(s, "/expenses/new");
    const p = s.page;
    await p.selectOption("[name=category_id]", { index: 1 });
    await p.getByLabel("Description").fill(`Chalk and markers ${stamp}`);
    await p.getByLabel("Amount (₦)").fill("12,500");
    await p.getByLabel("Paid to").fill("Ikeja Stationers");
    await p.getByLabel("Reference").fill(`POS${stamp}`);
    await press(s, "Record expense");
    await s.page.waitForURL(/\/expenses\/\d+\?done=recorded/);
    await healthy(s);
    expect(await text(s)).toContain(`Chalk and markers ${stamp}`);
    expect(await text(s)).toMatch(/GMS\/EXP\/\d{4}\/\d+/);
    expect(await text(s)).toContain("₦12,500.00");
    await s.ctx.close();
  });
  it("EXP-02 A bank or POS expense with no reference is refused", async () => {
    const s = await signIn("bursar");
    await open(s, "/expenses/new");
    const p = s.page;
    await p.selectOption("[name=category_id]", { index: 1 });
    await p.getByLabel("Description").fill(`No reference ${stamp}`);
    await p.getByLabel("Amount (₦)").fill("4,000");
    await p.getByLabel("How it was paid").selectOption("bank_transfer");
    await press(s, "Record expense");
    expect(await text(s)).toContain("Give the transfer, POS or cheque reference");
    expect(s.page.url()).toContain("/expenses/new");
    await s.ctx.close();
  });
  it("EXP-03 Teachers and parents cannot open expenses", async () => {
    for (const who of ["teacher", "parent"] as const) {
      const s = await signIn(who);
      await s.page.goto(`${BASE}/expenses`);
      expect(s.page.url(), who).toMatch(/denied=1|\/dashboard|\/children|\/payslips/);
      expect(await s.page.getByRole("link", { name: "Record expense" }).count(), who).toBe(0);
      await s.ctx.close();
    }
  });
});

describe("Announcements", () => {
  it("ANN-01 Principal writes an announcement to all parents, publishes it, and the parent reads it", async () => {
    const s = await signIn("principal");
    await open(s, "/announcements/new");
    const p = s.page;
    await p.fill("[name=title]", `Inter-house sports ${stamp}`);
    await p.fill("[name=body]", "Inter-house sports holds on Friday. Pupils should come in house colours.");
    await p.locator("[name=audience]").first().evaluate((el) => { if (el instanceof HTMLSelectElement) { el.value = "all_parents"; el.dispatchEvent(new Event("change", { bubbles: true })); } });
    const radio = p.locator("input[name=audience][value=all_parents]");
    if (await radio.count()) await radio.check();
    await press(s, /Save as draft/);
    await s.page.waitForURL(/\/announcements\/\d+/);
    await press(s, "Publish now");
    expect(await text(s)).toMatch(/Published|published/);
    await s.ctx.close();

    const parent = await signIn("parent");
    await open(parent, "/announcements");
    expect(await text(parent)).toContain(`Inter-house sports ${stamp}`);
    await Promise.all([parent.page.waitForURL(/\/announcements\/\d+/), parent.page.getByRole("link", { name: new RegExp(`Inter-house sports ${stamp}`) }).first().click()]);
    await parent.page.waitForLoadState("networkidle");
    await healthy(parent);
    expect(await text(parent)).toContain("house colours");
    await parent.ctx.close();
  });
});
