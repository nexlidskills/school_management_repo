import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { lookup } from "./helpers";
import { TEST_OWNER_URL, TEST_URL } from "./env";

// Runs as the sms_app role, so Row-Level Security applies as on the website.
process.env.DATABASE_URL = TEST_URL;
const { withContext, pool } = await import("@/lib/db");
const { resetSchoolAdminPassword } = await import("@/lib/platform-accounts");
const { verifyPassword } = await import("@/lib/auth/password");

let S: Record<string, number>;
let U: Record<string, number>;
const owner = new Client({ connectionString: TEST_OWNER_URL });

const as = (userId: number, isPlatformAdmin: boolean) => ({
  sessionId: 0, userId, fullName: isPlatformAdmin ? "Termly Operations" : "Someone", email: null, phone: null,
  isPlatformAdmin, mustChangePassword: false, membership: null,
});

beforeAll(async () => {
  ({ schools: S, users: U } = await lookup());
  await owner.connect();
});
afterAll(async () => { await owner.end(); await pool.end(); });

describe("platform team resets a school administrator's password", () => {
  it("gives a new temporary password, unlocks the account, signs them out and records it", async () => {
    const principal = U["principal@greenfield.example"];
    await owner.query("update users set failed_logins = 5, locked_until = now() + interval '15 minutes' where id = $1", [principal]);
    const r = await withContext({ userId: U["platform@termly.example"], schoolId: null }, (tx) =>
      resetSchoolAdminPassword(tx, as(U["platform@termly.example"], true), { schoolId: S.GMS, userId: principal }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const row = (await owner.query("select password_hash, must_change_password, failed_logins, locked_until from users where id = $1", [principal])).rows[0];
    expect(await verifyPassword(row.password_hash, r.secret)).toBe(true);
    expect(row.must_change_password).toBe(true);
    expect(row.failed_logins).toBe(0);
    expect(row.locked_until).toBeNull();
    expect((await owner.query("select count(*)::int as n from sessions where user_id = $1", [principal])).rows[0].n).toBe(0);
    const log = (await owner.query("select school_id, summary from audit_logs where action = 'user.password_reset' and entity_id = $1 order by id desc limit 1", [String(principal)])).rows[0];
    expect(Number(log.school_id)).toBe(S.GMS);
    expect(log.summary).not.toContain(r.secret);
    // Put the demo password back for the other tests.
    await owner.query("update users set password_hash = (select password_hash from users where id = $2), must_change_password = false where id = $1",
      [principal, U["bursar@greenfield.example"]]);
  });

  it("only resets administrators of that school", async () => {
    const pa = U["platform@termly.example"];
    const run = (schoolId: number, userId: number) => withContext({ userId: pa, schoolId: null }, (tx) =>
      resetSchoolAdminPassword(tx, as(pa, true), { schoolId, userId }));
    // A teacher is reset by their own school, not by the platform.
    expect(await run(S.GMS, U["ngozi.okafor@greenfield.example"])).toMatchObject({ ok: false });
    // Greenfield's principal is not an administrator of another school.
    expect(await run(S.SBN, U["principal@greenfield.example"])).toMatchObject({ ok: false });
    // The platform administrator cannot reset themselves here.
    expect(await run(S.GMS, pa)).toMatchObject({ ok: false });
  });

  it("is refused for anyone who is not on the platform team", async () => {
    const principal = U["principal@greenfield.example"];
    const r = await withContext({ userId: principal, schoolId: S.GMS }, (tx) =>
      resetSchoolAdminPassword(tx, as(principal, false), { schoolId: S.GMS, userId: U["bursar@greenfield.example"] }));
    expect(r).toMatchObject({ ok: false });
  });
});
