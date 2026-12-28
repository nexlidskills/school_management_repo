import { chromium, devices, type Browser, type BrowserContext, type Page } from "playwright";
import { expect } from "vitest";

export const BASE = "http://localhost:3200";
export const PASSWORD = "Termly2026!";
export const PEOPLE = {
  platform: "platform@termly.example",
  principal: "principal@greenfield.example",
  bursar: "bursar@greenfield.example",
  classTeacher: "ngozi.okafor@greenfield.example", // class teacher of JSS 1 A
  teacher: "tunde.bakare@greenfield.example", // class teacher of Primary 4 A, Mathematics
  parent: "eze.family@example.com",
  otherSchool: "head@crestview.example",
} as const;
export type Who = keyof typeof PEOPLE;

let browser: Browser | null = null;
export async function getBrowser() {
  browser ??= await chromium.launch();
  return browser;
}
export async function closeBrowser() { await browser?.close(); browser = null; }

export type Session = { ctx: BrowserContext; page: Page; errors: string[] };

/** Signs in as a person, on a desktop screen or a phone. */
export async function signIn(who: Who, phone = false): Promise<Session> {
  const b = await getBrowser();
  const ctx = await b.newContext({ ...(phone ? devices["Pixel 7"] : { viewport: { width: 1366, height: 900 } }), acceptDownloads: true });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept().catch(() => {}));
  await page.goto(`${BASE}/login`);
  await page.fill("#f-identifier", PEOPLE[who]);
  await page.fill("#f-password", PASSWORD);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }), page.click('button:has-text("Sign in")')]);
  return { ctx, page, errors };
}

/** Opens a page and checks it loaded properly. */
export async function open(s: Session, path: string) {
  const r = await s.page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
  await s.page.waitForLoadState("networkidle").catch(() => {});
  await healthy(s, path, r?.status());
}

export async function healthy(s: Session, path = s.page.url(), status?: number) {
  expect(status ?? 200, `${path} answered ${status}`).toBeLessThan(400);
  const body = await s.page.locator("body").innerText();
  expect(body, `${path} shows an error page`).not.toMatch(/Something went wrong|This page could not be found|Application error/);
  expect(s.errors, `${path} had browser errors`).toEqual([]);
}

/** Submits a form by its button text and waits for the result. */
export async function press(s: Session, text: string | RegExp, scope?: string) {
  const root = scope ? s.page.locator(scope) : s.page;
  const btn = root.getByRole("button", { name: text }).first();
  await btn.click();
  await s.page.waitForLoadState("networkidle").catch(() => {});
  await s.page.waitForTimeout(400);
}

export async function text(s: Session) { return s.page.locator("main").innerText(); }

/** The pages a person can open from the menu. */
export async function menuLinks(s: Session): Promise<string[]> {
  const hrefs = await s.page.locator("nav a[href^='/']").evaluateAll((as) => as.map((a) => a.getAttribute("href")!));
  return [...new Set(hrefs)].filter((h) => !h.startsWith("/api"));
}
