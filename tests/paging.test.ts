import { afterAll, describe, expect, it } from "vitest";
import { lookup } from "./helpers";
import { TEST_URL } from "./env";

process.env.DATABASE_URL = TEST_URL;
const { withContext, pool, one } = await import("@/lib/db");
const { sql } = await import("drizzle-orm");
const { listInvoices, listPayments } = await import("@/lib/finance");
const { pageFrom, pageInfo } = await import("@/lib/paging");

afterAll(async () => { await pool.end(); });

describe("paging long lists", () => {
  it("reads the page number strictly", () => {
    expect(pageFrom(undefined)).toBe(1);
    expect(pageFrom("3")).toBe(3);
    for (const bad of ["0", "-1", "2.5", "abc", "01", "9999999"]) expect(pageFrom(bad)).toBe(1);
    expect(pageInfo([{ total_rows: 101 }], 2, 50)).toEqual({ page: 2, size: 50, total: 101, pages: 3 });
  });

  it("pages hold different rows, and totals cover every matching row", async () => {
    const { schools, users } = await lookup();
    await withContext({ userId: users["bursar@greenfield.example"], schoolId: schools.GMS }, async (tx) => {
      const termId = (await one<{ id: number }>(tx, sql`select id from terms where status = 'active'`))!.id;
      const all = await listInvoices(tx, { termId }, 1, 1000);
      const p1 = await listInvoices(tx, { termId }, 1, 10);
      const p2 = await listInvoices(tx, { termId }, 2, 10);
      expect(p1.length).toBe(10);
      expect(p1[0].total_rows).toBe(all.length);
      expect(p1.map((r) => r.id).filter((id) => p2.some((x) => x.id === id))).toEqual([]);
      const issued = all.filter((r) => r.status === "issued");
      expect(Number(p2[0].sum_total)).toBe(issued.reduce((n, r) => n + Number(r.total_kobo), 0));
      const pays = await listPayments(tx, { from: "2000-01-01", to: "2999-12-31" }, 1, 3);
      const allPays = await listPayments(tx, { from: "2000-01-01", to: "2999-12-31" }, 1, 1000);
      expect(pays.length).toBe(3);
      expect(Number(pays[0].valid_sum)).toBe(allPays.filter((p) => p.status === "valid").reduce((n, p) => n + Number(p.amount_kobo), 0));
    });
  });
});
