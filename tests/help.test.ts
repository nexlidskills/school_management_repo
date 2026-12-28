import { describe, expect, it } from "vitest";
import { HELP, topicsFor } from "@/lib/help";

const ALL = new Set(["academics", "attendance", "results", "parent_portal", "finance", "expenses", "reports", "messaging", "hr_payroll"]);
const STARTER = new Set(["academics", "attendance", "results", "parent_portal"]);

describe("user guide", () => {
  it("every role has a guide, and topic ids are unique", () => {
    for (const r of ["school_admin", "bursar", "teacher", "parent", "platform"] as const) expect(topicsFor(r, ALL).length).toBeGreaterThan(0);
    expect(new Set(HELP.map((t) => t.id)).size).toBe(HELP.length);
  });

  it("shows only what the role and the school's plan include", () => {
    const ids = (r: Parameters<typeof topicsFor>[0], f: Set<string>) => topicsFor(r, f).map((t) => t.id);
    expect(ids("school_admin", STARTER)).not.toContain("fees-admin");
    expect(ids("school_admin", STARTER)).not.toContain("payroll-admin");
    expect(ids("school_admin", ALL)).toContain("fees-admin");
    expect(ids("teacher", ALL)).not.toContain("payments");
    expect(ids("bursar", ALL)).not.toContain("scores");
    expect(ids("parent", ALL)).toEqual(["signing-in", "phone-app", "phone-notifications", "parent"]);
  });
});
