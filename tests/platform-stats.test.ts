import { describe, expect, it } from "vitest";
import { asApp, attempt, lookup } from "./helpers";

describe("platform counts per school", () => {
  it("only the platform team can see them, and they are numbers only", async () => {
    const { schools: S, users: U } = await lookup();
    await asApp(U["platform@termly.example"], null, async (c) => {
      const r = (await c.query("select * from app.platform_school_stats()")).rows;
      const gms = r.find((x) => Number(x.school_id) === S.GMS)!;
      expect(gms.students_active).toBeGreaterThan(0);
      expect(gms.teachers).toBeGreaterThan(0);
      expect(Object.keys(gms).some((k) => /name|amount|kobo|email/.test(k))).toBe(false);
      // The platform still cannot read the students themselves.
      expect((await c.query("select count(*)::int as n from students")).rows[0].n).toBe(0);
    });
    await asApp(U["principal@greenfield.example"], S.GMS, async (c) => {
      expect((await attempt(c, "select * from app.platform_school_stats()"))?.code).toBe("42501");
    });
  });
});
