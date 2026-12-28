import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lookup } from "./helpers";
import { TEST_URL } from "./env";

// The parent pages run through the app's own code as the sms_app role, so
// Row-Level Security applies exactly as on the website.
process.env.DATABASE_URL = TEST_URL;
const { withContext, rows, pool } = await import("@/lib/db");
const { studentReportCards } = await import("@/lib/results");
const { sql } = await import("drizzle-orm");

let S: Record<string, number>;
let U: Record<string, number>;
beforeAll(async () => { const l = await lookup(); S = l.schools; U = l.users; });
afterAll(async () => { await pool.end(); });

describe("parent's view of a child", () => {
  it("lists every published report card the parent can open, with the class it was for", async () => {
    await withContext({ userId: U["eze.family@example.com"], schoolId: S.GMS }, async (tx) => {
      const visible = await rows<{ student_id: number; n: number }>(tx, sql`select student_id, count(*)::int as n from report_cards group by student_id`);
      expect(visible.length).toBeGreaterThan(0);
      for (const v of visible) {
        const cards = await studentReportCards(tx, Number(v.student_id));
        expect(cards.length, `student ${v.student_id}`).toBe(v.n);
        for (const c of cards) expect(c.label).toMatch(/\w+ \w+/);
      }
    });
  });
});
