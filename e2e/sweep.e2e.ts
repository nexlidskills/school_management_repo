/**
 * Every page each person can reach, on a computer and on a phone: it opens,
 * shows no error, has no browser errors, and fits the phone screen.
 */
import { afterAll, describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { BASE, closeBrowser, menuLinks, signIn, type Who } from "./helpers";

const SKIP = /pdf|\/csv|export|download|\.csv|logo|template|school-logo|sign-?out|report-cards|\/api\//i;
const results: Record<string, { path: string; ok: boolean; problem?: string }[]> = {};

async function sweep(who: Who, phone: boolean) {
  const s = await signIn(who, phone);
  const seen = new Set<string>();
  const queue: string[] = ["/dashboard", ...(await menuLinks(s))];
  if (who === "platform") queue.unshift("/platform");
  const out: { path: string; ok: boolean; problem?: string }[] = [];
  while (queue.length && seen.size < 150) {
    const path = queue.shift()!;
    const key = path.replace(/\/\d+/g, "/:id").split("?")[0];
    if (seen.has(key) || SKIP.test(path)) continue;
    seen.add(key);
    s.errors.length = 0;
    let problem = "";
    try {
      const r = await s.page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
      await s.page.waitForLoadState("networkidle").catch(() => {});
      const body = await s.page.locator("body").innerText();
      if ((r?.status() ?? 200) >= 400) problem = `answered ${r?.status()}`;
      else if (/Something went wrong|This page could not be found|Application error/.test(body)) problem = "error page";
      else if (s.errors.length) problem = `browser error: ${s.errors[0].slice(0, 120)}`;
      else if (phone) {
        const wide = await s.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (wide > 4) problem = `wider than the phone screen by ${wide}px`;
      }
      if (!problem && seen.size < 150) {
        const links = await s.page.locator("main a[href^='/']").evaluateAll((as) => as.map((a) => a.getAttribute("href")!));
        for (const l of links) if (!SKIP.test(l)) queue.push(l);
      }
    } catch (e) {
      problem = (e as Error).message.slice(0, 120);
    }
    out.push({ path, ok: !problem, problem: problem || undefined });
  }
  await s.ctx.close();
  results[`${who}${phone ? " (phone)" : ""}`] = out;
  return out;
}

const ROLES: [Who, string][] = [
  ["principal", "Principal"], ["bursar", "Bursar"], ["classTeacher", "Class teacher"], ["teacher", "Subject teacher"],
  ["parent", "Parent"], ["platform", "Platform admin"],
];

describe("Navigation: every page opens", () => {
  let n = 0;
  for (const [who, label] of ROLES) {
    for (const phone of [false, true]) {
      if (phone && who === "platform") continue;
      n++;
      it(`NAV-${String(n).padStart(2, "0")} ${label}: every reachable page opens without errors (${phone ? "phone" : "computer"})`, async () => {
        const out = await sweep(who, phone);
        expect(out.length).toBeGreaterThan(3);
        expect(out.filter((x) => !x.ok).map((x) => `${x.path}: ${x.problem}`)).toEqual([]);
      });
    }
  }
  afterAll(async () => {
    mkdirSync("e2e-results", { recursive: true });
    writeFileSync("e2e-results/pages.json", JSON.stringify(results, null, 2));
    await closeBrowser();
  });
});
