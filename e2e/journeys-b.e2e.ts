/** Journeys through teaching, results, payroll, imports, reports, the platform, security and the phone app. */
import { afterAll, describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { BASE, PASSWORD, PEOPLE, closeBrowser, getBrowser, healthy, open, press, signIn, text, type Session } from "./helpers";

afterAll(closeBrowser);
const stamp = Date.now().toString().slice(-5);

async function pdf(s: Session, path: string) {
  const r = await s.ctx.request.get(`${BASE}${path}`);
  return { status: r.status(), isPdf: r.status() === 200 && (await r.body()).subarray(0, 4).toString() === "%PDF", type: r.headers()["content-type"] };
}

describe("Attendance", () => {
  it("ATT-01 Class teacher takes the register on a phone, marking one pupil absent", async () => {
    const s = await signIn("teacher", true);
    await open(s, "/attendance/register?arm=6&date=2026-12-11");
    await s.page.locator("input[type=radio][value=absent]").first().check({ force: true });
    await press(s, /Save register|Save corrections/);
    expect(await text(s)).toMatch(/Register for Primary 4 A, 11 Dec 2026 (saved|updated)/);
    await s.ctx.close();
  });
  it("ATT-02 The attendance summary for the class opens and shows the term's figures", async () => {
    const s = await signIn("teacher");
    await open(s, "/attendance/summary");
    expect(await text(s)).toMatch(/%|Present|Absent/i);
    await s.ctx.close();
  });
  it("ATT-03 A teacher cannot take the register of a class that is not theirs", async () => {
    const s = await signIn("teacher");
    await s.page.goto(`${BASE}/attendance/register?arm=1&date=2026-12-11`);
    await s.page.waitForLoadState("networkidle");
    expect(await s.page.getByRole("button", { name: /Save register|Save corrections/ }).count()).toBe(0);
    expect(await text(s)).toMatch(/Page not found|do not have access/);
    expect(await s.page.locator("main").count()).toBe(1);
    await s.ctx.close();
  });
});

describe("Results and report cards", () => {
  it("RES-02 A score above the maximum is refused", async () => {
    const s = await signIn("classTeacher");
    await open(s, "/results/sheet/158");
    const cell = s.page.locator("input[name^=sc_]").first();
    expect(await cell.isEditable()).toBe(true);
    await cell.fill("999");
    await press(s, "Save draft");
    expect(await text(s)).toMatch(/more than|maximum|out of|between|cannot be/i);
    expect(await text(s)).not.toMatch(/Saved \(/);
    await s.ctx.close();
  });
  it("RES-08 A sheet with missing scores cannot be submitted", async () => {
    const s = await signIn("classTeacher");
    await open(s, "/results/sheet/158");
    await s.page.locator("input[name^=sc_]").last().fill("");
    await press(s, "Save and submit to class teacher");
    expect(await text(s)).toMatch(/have some scores missing/);
    expect(await text(s)).toMatch(/Draft/);
    await s.ctx.close();
  });
  it("RES-01 Subject teacher fills in every score and submits the sheet to the class teacher", async () => {
    const s = await signIn("classTeacher");
    await open(s, "/results/sheet/158");
    const cells = s.page.locator("input[name^=sc_]");
    for (let i = 0; i < await cells.count(); i++) await cells.nth(i).fill("15");
    await press(s, "Save and submit to class teacher");
    await s.page.waitForURL(/done=submitted/);
    expect(await text(s)).toContain("Scores submitted to the class teacher for review.");
    expect(await s.page.locator("input[name^=sc_]:not([readonly]):not([disabled])").count()).toBe(0);
    await s.ctx.close();
  });
  it("RES-03 Class teacher accepts a submitted subject sheet", async () => {
    const s = await signIn("classTeacher");
    await open(s, "/results/sheet/149");
    await press(s, "Accept Mathematics");
    await s.page.waitForURL(/done=accepted/);
    await healthy(s);
    await s.ctx.close();
  });
  it("RES-04 Principal approves submitted class results, then publishes the report cards", async () => {
    const s = await signIn("principal");
    await open(s, "/results/class/19");
    await press(s, "Approve results");
    await s.page.waitForURL(/done=approve/);
    await press(s, "Publish report cards");
    await s.page.waitForURL(/done=publish/);
    expect(await text(s)).toMatch(/Published|published/);
    await s.ctx.close();
  });
  it("RES-05 Class teacher prints the whole class, and downloads two ticked pupils, as one PDF", async () => {
    const s = await signIn("teacher");
    const all = await pdf(s, "/results/class/17/report-cards");
    expect(all.isPdf).toBe(true);
    const ids = await s.page.goto(`${BASE}/results/class/17`).then(() => s.page.locator("input[form^=cards-]").evaluateAll((xs) => xs.slice(0, 2).map((x) => (x as HTMLInputElement).value)));
    const some = await pdf(s, `/results/class/17/report-cards?${ids.map((i) => `s=${i}`).join("&")}&download=1`);
    expect(some.isPdf).toBe(true);
    await s.ctx.close();
  });
  it("RES-06 A teacher cannot print another class's report cards", async () => {
    const s = await signIn("teacher");
    expect((await pdf(s, "/results/class/20/report-cards")).status).toBe(404);
    await s.ctx.close();
  });
  it("RES-07 The parent opens their child's published report card and downloads it", async () => {
    const s = await signIn("parent");
    await open(s, "/children");
    const kids = [...new Set(await s.page.locator("main a[href^='/children/']").evaluateAll((as) => as.map((a) => a.getAttribute("href")!)))];
    let found = false;
    for (const k of kids) { await open(s, k); if (await s.page.locator("a[href^='/results/report/']").count()) { found = true; break; } }
    expect(found).toBe(true);
    const rc = s.page.locator("a[href^='/results/report/']").first();
    const href = (await rc.getAttribute("href"))!;
    await open(s, href);
    expect(await text(s)).toMatch(/Total|Average|Grade/i);
    const link = await s.page.locator("a[href*='pdf']").first().getAttribute("href");
    expect((await pdf(s, link!)).isPdf).toBe(true);
    await s.ctx.close();
  });
});

describe("Payroll", () => {
  it("PAY-01 Principal approves the month's payroll and records it as paid", async () => {
    const s = await signIn("principal");
    await open(s, "/payroll/runs/4");
    await press(s, "Approve payroll");
    expect(await text(s)).toMatch(/Approved|approved/);
    await s.page.getByLabel("Reference").fill(`SAL${stamp}`);
    await press(s, "Record as paid");
    expect(await text(s)).toMatch(/Paid on/);
    await s.ctx.close();
  });
  it("PAY-02 A teacher opens their own payslip and sees the net pay", async () => {
    const s = await signIn("teacher");
    await open(s, "/payslips");
    const a = s.page.locator("a[href^='/payslips/']").first();
    expect(await a.count()).toBe(1);
    await open(s, (await a.getAttribute("href"))!);
    expect(await text(s)).toMatch(/Net pay|Gross/i);
    await s.ctx.close();
  });
  it("PAY-03 Teachers cannot open payroll", async () => {
    const s = await signIn("teacher");
    await s.page.goto(`${BASE}/payroll`);
    expect(s.page.url()).toMatch(/denied=1|\/dashboard|\/payslips$/);
    expect(await s.page.getByRole("button", { name: "Prepare payroll" }).count()).toBe(0);
    await s.ctx.close();
  });
});

describe("Imports and class lists", () => {
  it("IMP-01 Class teacher sends a class list from a CSV; the bursar sees it waiting, approves it, and the pupil exists", async () => {
    mkdirSync("e2e-results", { recursive: true });
    const file = "e2e-results/class-list.csv";
    writeFileSync(file, `Surname,First name,Other names,Gender,Date of birth,Class,Admission no,Parent name,Parent phone,Parent email\r\nListpupil${stamp},Bola,,Female,2014-05-06,JSS 1 A,,Mrs. Bola Mum,08035550000,\r\n`);
    const t = await signIn("classTeacher");
    await open(t, "/students/import");
    const arm = t.page.locator("select").first();
    if (await arm.count()) await arm.selectOption({ index: 1 }).catch(() => {});
    await t.page.locator("input[type=file]").first().setInputFiles(file);
    await t.page.getByRole("button", { name: /Send 1 student for approval/ }).waitFor({ timeout: 30000 });
    await t.page.getByRole("button", { name: /Send 1 student for approval/ }).click();
    await t.page.waitForTimeout(1500);
    expect(await text(t)).toMatch(/Sent 1 student/);
    await t.ctx.close();

    const b = await signIn("bursar");
    await open(b, "/dashboard");
    expect(await text(b)).toMatch(/class list.*waiting/i);
    await open(b, "/students/import/lists");
    await Promise.all([b.page.waitForURL(/\/students\/import\/lists\/\d+/), b.page.locator("a[href^='/students/import/lists/']").first().click()]);
    await b.page.waitForLoadState("networkidle");
    await b.page.getByRole("button", { name: /Approve and admit 1 student/ }).click();
    await b.page.waitForURL(/done=approved/);
    expect(await text(b)).toContain("The list was approved and the students were admitted.");
    await open(b, `/students?q=Listpupil${stamp}`);
    expect(await text(b)).toContain(`Listpupil${stamp}`);
    await b.ctx.close();
  });
  it("IMP-02 The import template downloads for the office", async () => {
    const s = await signIn("bursar");
    const r = await s.ctx.request.get(`${BASE}/students/import/template`);
    expect(r.status()).toBe(200);
    expect(await r.text()).toContain("Surname,First name");
    await s.ctx.close();
  });
});

describe("Reports", () => {
  it("REP-01 Every report opens for the principal and its CSV downloads", { timeout: 400000 }, async () => {
    const s = await signIn("principal");
    await open(s, "/reports");
    const links = [...new Set(await s.page.locator("main a[href^='/reports/']").evaluateAll((as) => as.map((a) => a.getAttribute("href")!)))];
    expect(links.length).toBeGreaterThan(3);
    const bad: string[] = [];
    for (const l of links) {
      s.errors.length = 0;
      await s.page.goto(`${BASE}${l}`); await s.page.waitForLoadState("networkidle");
      if (/Something went wrong/.test(await s.page.locator("body").innerText()) || s.errors.length) bad.push(l);
      const csv = await s.page.locator("a[href*='/csv']").first().getAttribute("href").catch(() => null);
      if (csv) { const r = await s.ctx.request.get(`${BASE}${csv}`); if (r.status() !== 200) bad.push(`${csv} (${r.status()})`); }
    }
    expect(bad).toEqual([]);
    await s.ctx.close();
  });
});

describe("School settings", () => {
  it("SET-01 Principal opens school settings and saves the branding without errors", async () => {
    const s = await signIn("principal");
    await open(s, "/settings/school");
    const sw = s.page.locator("button[aria-label*='#'], button[title*='#']").nth(2);
    if (await sw.count()) await sw.click();
    await press(s, /Save branding|Save logo and colour|Save/);
    await healthy(s);
    await s.ctx.close();
  });
});

describe("Platform administration", () => {
  it("PLT-01 Platform admin sees each school's student, staff and parent counts and downloads them", async () => {
    const s = await signIn("platform");
    await open(s, "/platform");
    expect(await text(s)).toMatch(/Students \(active\)/);
    const r = await s.ctx.request.get(`${BASE}/platform/schools/export`);
    expect(r.status()).toBe(200);
    expect(await r.text()).toMatch(/Greenfield Model Schools,GMS/);
    await Promise.all([s.page.waitForURL(/\/platform\/schools\/\d+/), s.page.locator("table a", { hasText: "Greenfield Model Schools" }).click()]);
    await s.page.waitForLoadState("networkidle");
    await healthy(s);
    expect(await text(s)).toMatch(/Setting up: \d+ of 10 done/);
    await s.ctx.close();
  });
  it("PLT-02 Platform admin adds a new school with its administrator", async () => {
    const s = await signIn("platform");
    await open(s, "/platform/schools/new");
    const p = s.page;
    await p.fill("[name=name]", `Test Academy ${stamp}`);
    await p.fill("[name=shortCode]", `T${stamp}`.slice(0, 6));
    await p.fill("[name=city]", "Yaba");
    const st = p.locator("[name=state]"); if ((await st.evaluate((e) => e.tagName)) === "SELECT") await st.selectOption({ index: 1 }); else await st.fill("Lagos");
    const lv = p.locator("[name=levels]"); if (await lv.count()) await lv.first().check({ force: true }).catch(() => {});
    await p.fill("[name=adminName]", "Mrs. Test Head");
    await p.fill("[name=adminEmail]", `head${stamp}@test.example`);
    await press(s, "Create school");
    expect(await text(s)).toMatch(/created|temporary password|Created/i);
    await s.ctx.close();
  });
  it("PLT-04 Platform admin resets a school administrator's password; they sign in with it and must choose their own", async () => {
    const s = await signIn("platform");
    await open(s, "/platform");
    await Promise.all([s.page.waitForURL(/\/platform\/schools\/\d+/), s.page.locator("table a", { hasText: `Test Academy ${stamp}` }).click()]);
    await s.page.waitForLoadState("networkidle");
    await s.page.getByRole("button", { name: "Reset password" }).first().click();
    await s.page.getByText("This password is shown only once").waitFor();
    const secret = (await s.page.locator("code").first().textContent())!.trim();
    expect(await text(s)).toMatch(/Temporary password for Mrs\. Test Head\. Give it to them in person or by phone, never by email/);
    await s.ctx.close();
    const ctx = await (await getBrowser()).newContext();
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login`);
    await page.fill("#f-identifier", `head${stamp}@test.example`);
    await page.fill("#f-password", secret);
    await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }), page.click('button:has-text("Sign in")')]);
    expect(new URL(page.url()).pathname).toBe("/account/password");
    await ctx.close();
  });
  it("PLT-03 School staff cannot open the platform pages", async () => {
    const s = await signIn("principal");
    await s.page.goto(`${BASE}/platform`);
    expect(s.page.url()).not.toMatch(/\/platform$/);
    await s.ctx.close();
  });
});

describe("Sign-in and security", () => {
  it("SEC-01 A wrong password is refused without saying which part was wrong", async () => {
    const b = await getBrowser(); const ctx = await b.newContext(); const p = await ctx.newPage();
    await p.goto(`${BASE}/login`);
    await p.fill("#f-identifier", PEOPLE.principal); await p.fill("#f-password", "wrong-password");
    await p.click('button:has-text("Sign in")'); await p.waitForTimeout(1200);
    expect(p.url()).toContain("/login");
    expect(await p.locator("body").innerText()).toMatch(/not correct/);
    await ctx.close();
  });
  it("SEC-02 Signing out ends the session; pages then ask to sign in", async () => {
    const s = await signIn("bursar");
    await s.page.getByRole("button", { name: "Sign out" }).click();
    await s.page.waitForURL(/\/login/);
    await s.page.goto(`${BASE}/fees`);
    expect(s.page.url()).toContain("/login");
    await s.ctx.close();
  });
  it("SEC-03 Pages need a sign-in", async () => {
    const b = await getBrowser(); const ctx = await b.newContext(); const p = await ctx.newPage();
    for (const path of ["/dashboard", "/students", "/fees", "/platform"]) {
      await p.goto(`${BASE}${path}`); expect(p.url(), path).toContain("/login");
    }
    await ctx.close();
  });
  it("SEC-04 Another school's head cannot open Greenfield's student or report card", async () => {
    const s = await signIn("otherSchool");
    for (const path of ["/students/1", "/results/report/1", "/fees/payments/1"]) {
      const r = await s.page.goto(`${BASE}${path}`);
      const body = await s.page.locator("body").innerText();
      expect(r!.status() === 404 || /not found|could not be found/i.test(body) || /denied=1/.test(s.page.url()), path).toBe(true);
    }
    await s.ctx.close();
  });
  it("SEC-05 A parent cannot open the students list or the results office", async () => {
    const s = await signIn("parent");
    for (const path of ["/students", "/results", "/staff"]) {
      await s.page.goto(`${BASE}${path}`);
      expect(s.page.url(), path).toMatch(/denied=1|\/dashboard|\/children/);
    }
    await s.ctx.close();
  });
  it("SEC-06 The password is case-sensitive and the sign-in page works on a phone", async () => {
    const b = await getBrowser(); const ctx = await b.newContext({ viewport: { width: 390, height: 800 } }); const p = await ctx.newPage();
    await p.goto(`${BASE}/login`);
    await p.fill("#f-identifier", PEOPLE.parent); await p.fill("#f-password", PASSWORD.toLowerCase());
    await p.click('button:has-text("Sign in")'); await p.waitForTimeout(1000);
    expect(p.url()).toContain("/login");
    await ctx.close();
  });
});

describe("Phone app and notifications", () => {
  it("APP-01 Termly can be installed: app manifest, icons, service worker and offline page", async () => {
    const s = await signIn("parent", true);
    for (const path of ["/manifest.webmanifest", "/sw.js", "/offline.html", "/icons/icon-512.png", "/apple-icon.png"]) {
      expect((await s.ctx.request.get(`${BASE}${path}`)).status(), path).toBe(200);
    }
    const m = await (await s.ctx.request.get(`${BASE}/manifest.webmanifest`)).json();
    expect(m.display).toBe("standalone");
    await s.ctx.close();
  });
  it("APP-02 With no network, opening a page shows the No network page", async () => {
    const s = await signIn("parent", true);
    await open(s, "/dashboard");
    await s.page.evaluate(() => navigator.serviceWorker.ready);
    await s.page.reload();
    await s.ctx.setOffline(true);
    await s.page.goto(`${BASE}/announcements`).catch(() => {});
    expect(await s.page.locator("h1").innerText()).toBe("No network");
    await s.ctx.setOffline(false);
    await s.ctx.close();
  });
  it("APP-03 A register saved while the network is down is sent when it returns", async () => {
    const s = await signIn("teacher", true);
    await open(s, "/attendance/register?arm=6&date=2026-12-10");
    await s.ctx.setOffline(true);
    await s.page.getByRole("button", { name: /Save register|Save corrections/ }).click();
    await s.page.waitForTimeout(1500);
    expect(await s.page.locator("body").innerText()).toMatch(/No network/);
    await s.ctx.setOffline(false);
    await s.page.waitForTimeout(6000);
    expect(await text(s)).toMatch(/Register for Primary 4 A, 10 Dec 2026 (saved|updated)|No changes/);
    await s.ctx.close();
  });
  it("APP-04 The Phone notifications page opens for every role", async () => {
    for (const who of ["principal", "bursar", "teacher", "parent"] as const) {
      const s = await signIn(who, true);
      await open(s, "/notifications");
      expect(await text(s)).toMatch(/You will be told when/);
      await s.ctx.close();
    }
  });
});
