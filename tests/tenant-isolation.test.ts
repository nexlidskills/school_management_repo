import { beforeAll, describe, expect, it } from "vitest";
import { asApp, attempt, lookup } from "./helpers";

let S: Record<string, number>;
let U: Record<string, number>;

beforeAll(async () => {
  const l = await lookup();
  S = l.schools;
  U = l.users;
});

const gmsAdmin = () => U["principal@greenfield.example"];
const cvaAdmin = () => U["head@crestview.example"];

describe("record ids", () => {
  it("every school has an easy numeric id: Greenfield (the demo school) is 1", () => {
    expect(S).toEqual({ GMS: 1, CVA: 2, SBN: 3 });
  });

  it("a guessed id from another school still finds nothing", async () => {
    await asApp(cvaAdmin(), S.CVA, async (c) => {
      expect((await c.query("select id from schools where id = 1")).rowCount).toBe(0);
      expect((await c.query("select id from students where school_id = 1")).rowCount).toBe(0);
    });
  });
});

describe("school data isolation (enforced by the database)", () => {
  it("a school admin sees only their own school", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const r = await c.query("select short_code from schools order by short_code");
      expect(r.rows.map((x) => x.short_code)).toEqual(["GMS"]);
    });
  });

  it("a school admin sees only their own school's memberships and users", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const m = await c.query("select distinct school_id from memberships");
      expect(m.rows.map((x) => x.school_id)).toEqual([S.GMS]);
      const u = await c.query("select email from users where email = 'head@crestview.example'");
      expect(u.rowCount).toBe(0);
    });
  });

  it("claiming another school in the request context gives access to nothing", async () => {
    // Greenfield's principal pretends to act for Crestview.
    await asApp(gmsAdmin(), S.CVA, async (c) => {
      expect((await c.query("select * from schools")).rowCount).toBe(0);
      expect((await c.query("select * from memberships where school_id = $1", [S.CVA])).rowCount).toBe(0);
      expect((await c.query("select * from audit_logs")).rowCount).toBe(0);
    });
  });

  it("a school cannot add a user to another school", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const err = await attempt(c, "insert into memberships(school_id, user_id, role) values ($1, $2, 'teacher')", [
        S.CVA, U["ngozi.okafor@greenfield.example"],
      ]);
      expect(err?.code).toBe("42501"); // row-level security violation
    });
  });

  it("a school cannot change another school's records", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const r = await c.query("update schools set motto = 'hacked' where id = $1", [S.CVA]);
      expect(r.rowCount).toBe(0);
      const m = await c.query("update memberships set status = 'disabled' where school_id = $1", [S.CVA]);
      expect(m.rowCount).toBe(0);
    });
  });

  it("a school cannot reset the password of a parent who also belongs to another school", async () => {
    const shared = U["adeyemi.family@example.com"]; // parent at Greenfield and Crestview
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const r = await c.query("update users set password_hash = 'x' where id = $1", [shared]);
      expect(r.rowCount).toBe(0);
    });
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const r = await c.query("update users set full_name = 'Mr. Tunde Bakare' where id = $1", [U["tunde.bakare@greenfield.example"]]);
      expect(r.rowCount).toBe(1); // a user only in Greenfield can be managed by Greenfield
    });
  });

  it("the shared parent sees each school only while working in it", async () => {
    const shared = U["adeyemi.family@example.com"];
    await asApp(shared, S.CVA, async (c) => {
      expect((await c.query("select short_code from schools")).rows).toEqual([{ short_code: "CVA" }]);
    });
    await asApp(shared, S.GMS, async (c) => {
      expect((await c.query("select short_code from schools")).rows).toEqual([{ short_code: "GMS" }]);
    });
  });

  it("only school administrators can add users", async () => {
    await asApp(U["ngozi.okafor@greenfield.example"], S.GMS, async (c) => {
      const err = await attempt(c, "insert into users(full_name, email, password_hash) values ('Intruder','x@example.com','h')");
      expect(err?.code).toBe("42501");
      const err2 = await attempt(c, "select app.create_user('Intruder', 'x@example.com', null, 'h')");
      expect(err2?.code).toBe("42501");
    });
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const r = await c.query("select app.create_user('New Teacher', 'new.teacher@greenfield.example', null, 'h') as id");
      expect(typeof r.rows[0].id).toBe("number");
      const u = await c.query("select is_platform_admin, must_change_password from users where id = $1", [r.rows[0].id]);
      expect(u.rowCount).toBe(0); // not visible until they are given a role in this school
    });
  });

  it("a suspended school is locked out completely", async () => {
    await asApp(U["head@stbridgets.example"], S.SBN, async (c) => {
      expect((await c.query("select * from schools")).rowCount).toBe(0);
      expect((await c.query("select * from memberships where school_id = $1", [S.SBN])).rowCount).toBe(0);
    });
  });

  it("with no school context nothing is visible", async () => {
    await asApp(null, null, async (c) => {
      expect((await c.query("select * from schools")).rowCount).toBe(0);
      expect((await c.query("select * from users")).rowCount).toBe(0);
      expect((await c.query("select * from memberships")).rowCount).toBe(0);
    });
  });

  it("the application cannot read sessions or login history directly", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      expect((await attempt(c, "select * from sessions"))?.code).toBe("42501");
      expect((await attempt(c, "select * from login_events"))?.code).toBe("42501");
    });
  });
});

describe("platform-only controls", () => {
  it("a school admin cannot change their school's plan or status", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const err = await attempt(c, "update schools set plan_id = (select id from plans where key = 'starter') where id = $1", [S.GMS]);
      expect(err?.code).toBe("42501");
      const err2 = await attempt(c, "update schools set status = 'active', subscription_ends_on = '2030-01-01' where id = $1", [S.GMS]);
      expect(err2?.code).toBe("42501");
      expect(await attempt(c, "update schools set motto = 'New motto' where id = $1", [S.GMS])).toBeNull();
    });
  });

  it("a school cannot switch its own features on", async () => {
    await asApp(cvaAdmin(), S.CVA, async (c) => {
      const err = await attempt(c, "insert into school_feature_overrides(school_id, feature_id, enabled) select $1, id, true from features where key = 'hr_payroll'", [S.CVA]);
      expect(err?.code).toBe("42501");
    });
  });

  it("a school admin cannot make anyone a platform administrator", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const err = await attempt(c, "update users set is_platform_admin = true where id = $1", [U["bursar@greenfield.example"]]);
      expect(err?.code).toBe("42501");
    });
  });

  it("the platform administrator sees every school", async () => {
    await asApp(U["platform@termly.example"], null, async (c) => {
      const r = await c.query("select short_code from schools order by short_code");
      expect(r.rows.map((x) => x.short_code)).toEqual(["CVA", "GMS", "SBN"]);
    });
  });
});

describe("feature switches", () => {
  it("follow the plan, with per-school overrides", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const f = async (school: number) =>
        (await c.query("select app.school_features($1) as f", [school])).rows.map((r) => r.f);
      expect(await f(S.GMS)).toContain("hr_payroll"); // premium
      const cva = await f(S.CVA); // starter + finance add-on
      expect(cva).toContain("finance");
      expect(cva).not.toContain("hr_payroll");
      expect(cva).not.toContain("expenses");
    });
  });

  it("the database refuses work in a module the school does not have", async () => {
    await asApp(cvaAdmin(), S.CVA, async (c) => {
      const err = await attempt(c, "select app.require_feature($1, 'hr_payroll')", [S.CVA]);
      expect(err?.code).toBe("P0403");
      expect(await attempt(c, "select app.require_feature($1, 'finance')", [S.CVA])).toBeNull();
    });
  });
});

describe("activity log", () => {
  it("cannot be edited or deleted, even by the school's own administrator", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const upd = await attempt(c, "update audit_logs set summary = 'changed'");
      expect(upd?.code).toBe("42501");
      const del = await attempt(c, "delete from audit_logs");
      expect(del?.code).toBe("42501");
    });
  });

  it("entries must be written as the signed-in user, for their own school", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const forged = await attempt(c,
        "insert into audit_logs(school_id, actor_user_id, action, entity_type) values ($1, $2, 'x', 'y')",
        [S.GMS, U["bursar@greenfield.example"]]);
      expect(forged?.code).toBe("42501");
      const otherSchool = await attempt(c,
        "insert into audit_logs(school_id, actor_user_id, action, entity_type) values ($1, $2, 'x', 'y')",
        [S.CVA, gmsAdmin()]);
      expect(otherSchool?.code).toBe("42501");
      expect(await attempt(c,
        "insert into audit_logs(school_id, actor_user_id, action, entity_type) values ($1, $2, 'x', 'y')",
        [S.GMS, gmsAdmin()])).toBeNull();
    });
  });
});

describe("sessions", () => {
  it("a session cannot be opened in a suspended school or someone else's membership", async () => {
    await asApp(null, null, async (c) => {
      const sbn = (await c.query("select membership_id from app.auth_user_memberships($1)", [U["head@stbridgets.example"]])).rows[0].membership_id;
      const err = await attempt(c, "select app.session_create($1, $2, $3, 1, null, '')", [U["head@stbridgets.example"], Buffer.from("t1"), sbn]);
      expect(err?.code).toBe("42501");
      const gmsMembership = (await c.query("select membership_id from app.auth_user_memberships($1)", [gmsAdmin()])).rows[0].membership_id;
      const steal = await attempt(c, "select app.session_create($1, $2, $3, 1, null, '')", [cvaAdmin(), Buffer.from("t2"), gmsMembership]);
      expect(steal?.code).toBe("42501");
    });
  });

  it("five wrong passwords lock the account for 15 minutes", async () => {
    await asApp(null, null, async (c) => {
      const id = U["bello.family@example.com"];
      for (let i = 0; i < 5; i++) await c.query("select app.auth_register_attempt($1, 'x', false, 'bad password', null)", [id]);
      const r = await c.query("select locked_until from app.auth_find_user('bello.family@example.com')");
      expect(new Date(r.rows[0].locked_until).getTime()).toBeGreaterThan(Date.now() + 14 * 60 * 1000);
    });
  });
});
