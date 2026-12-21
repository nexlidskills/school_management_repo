import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { asApp, attempt, lookup } from "./helpers";
import { TEST_OWNER_URL } from "./env";

let S: Record<string, number>;
let U: Record<string, number>;
const ids: Record<string, number> = {};

beforeAll(async () => {
  const l = await lookup();
  S = l.schools;
  U = l.users;
  const c = new Client({ connectionString: TEST_OWNER_URL });
  await c.connect();
  const q = async (k: string, sql: string, p: unknown[] = []) => { ids[k] = (await c.query(sql, p)).rows[0]?.id; };
  const ann = (k: string, like: string) => q(k, "select id from announcements where title like $1", [like]);
  await ann("resume", "Second term resumes%");
  await ann("pta", "PTA general meeting%");
  await ann("excursion", "JSS 1 A excursion%");
  await ann("staff", "Staff meeting%");
  await ann("draft", "End-of-year party%");
  const arm = (k: string, label: string) => q(k, "select a.id from class_arms a join classes c on c.id = a.class_id where a.school_id = 1 and c.name || ' ' || a.name = $1", [label]);
  await arm("jss1a", "JSS 1 A");
  await arm("p4a", "Primary 4 A");
  await q("tolu", "select id from students where first_name = 'Tolu' and last_name = 'Adeyemi'");
  await c.end();
});

const gmsAdmin = () => U["principal@greenfield.example"];
const cvaAdmin = () => U["head@crestview.example"];
const bursar = () => U["bursar@greenfield.example"];
const ngozi = () => U["ngozi.okafor@greenfield.example"];     // class teacher of JSS 1 A
const tunde = () => U["tunde.bakare@greenfield.example"];     // class teacher of Primary 4 A
const eze = () => U["eze.family@example.com"];                // Chidera (Primary 4 A) and Obinna (JSS 1 A)
const adeyemi = () => U["adeyemi.family@example.com"];        // Tolu (SS 1 A) at Greenfield, Kemi at Crestview

const count = async (c: Client, sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows[0].n as number;
const visible = async (c: Client) => (await c.query("select id from announcements order by id")).rows.map((r) => r.id as number);

/** Drafts and publishes an announcement as the signed-in person; returns its id. */
async function publish(c: Client, me: number, audience: string, targets: { arms?: number[]; students?: number[] } = {}, channels = ["in_app"]) {
  const id = (await c.query(
    `insert into announcements(school_id, title, body, audience, channels, created_by, created_by_name)
     values (app.current_school_id(), 'Test notice', 'Test body', $1, $2, $3, 'Tester') returning id`, [audience, channels, me])).rows[0].id as number;
  for (const a of targets.arms ?? [])
    await c.query("insert into announcement_targets(school_id, announcement_id, class_arm_id) values (app.current_school_id(), $1, $2)", [id, a]);
  for (const s of targets.students ?? [])
    await c.query("insert into announcement_targets(school_id, announcement_id, student_id) values (app.current_school_id(), $1, $2)", [id, s]);
  await c.query("select * from app.publish_announcement($1)", [id]);
  return id;
}

describe("phase 5: announcements reach only the people they are for", () => {
  it("another school sees none of Greenfield's announcements, and a two-school parent sees each school separately", async () => {
    await asApp(cvaAdmin(), S.CVA, async (c) => {
      for (const t of ["announcements", "announcement_targets", "announcement_recipients", "notification_deliveries"])
        expect(await count(c, `select count(*)::int n from ${t}`), t).toBe(0);
      expect((await attempt(c, "select * from app.publish_announcement($1)", [ids.draft]))?.code).toBe("P0403");  // Crestview has no announcements
    });
    await asApp(adeyemi(), S.CVA, async (c) => {
      expect(await visible(c)).toEqual([]);
    });
  });

  it("a parent sees school-wide and all-parent notices and those for their own children's classes only", async () => {
    await asApp(eze(), S.GMS, async (c) => {
      expect(await visible(c)).toEqual([ids.resume, ids.pta, ids.excursion].sort((a, b) => a - b));
    });
    await asApp(adeyemi(), S.GMS, async (c) => {
      expect(await visible(c)).toEqual([ids.resume, ids.pta].sort((a, b) => a - b));   // not JSS 1 A, not staff, no drafts
    });
  });

  it("staff see staff notices; the bursar does not see parent notices", async () => {
    await asApp(bursar(), S.GMS, async (c) => {
      expect(await visible(c)).toEqual([ids.resume, ids.staff].sort((a, b) => a - b));
    });
    await asApp(tunde(), S.GMS, async (c) => {
      expect(await visible(c)).toEqual([ids.resume, ids.staff].sort((a, b) => a - b));
      expect(await count(c, "select count(*)::int n from announcement_recipients where announcement_id = $1", [ids.excursion])).toBe(0);
    });
    await asApp(ngozi(), S.GMS, async (c) => {
      // Her own notice (with its recipients and deliveries) plus those sent to her.
      expect(await visible(c)).toEqual([ids.resume, ids.excursion, ids.staff].sort((a, b) => a - b));
      expect(await count(c, "select count(*)::int n from announcement_recipients where announcement_id = $1", [ids.excursion])).toBe(1);
      expect(await count(c, "select count(*)::int n from notification_deliveries where announcement_id = $1", [ids.excursion])).toBe(1);
      expect(await count(c, "select count(*)::int n from notification_deliveries where announcement_id = $1", [ids.resume])).toBe(0);
    });
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      expect((await visible(c)).length).toBe(5);   // administrators see everything, drafts included
    });
  });

  it("parents see only their own notification rows and no delivery records", async () => {
    await asApp(eze(), S.GMS, async (c) => {
      expect(await count(c, "select count(*)::int n from announcement_recipients where user_id <> $1", [eze()])).toBe(0);
      expect(await count(c, "select count(*)::int n from announcement_recipients")).toBe(3);
      expect(await count(c, "select count(*)::int n from notification_deliveries")).toBe(0);
      expect(await count(c, "select count(*)::int n from announcement_targets")).toBe(0);
    });
  });
});

describe("phase 5: who may send what", () => {
  it("a class teacher sends only to the parents of their own class", async () => {
    await asApp(tunde(), S.GMS, async (c) => {
      // Not to all parents, staff or everyone.
      for (const audience of ["all_parents", "all_staff", "everyone"])
        expect((await attempt(c, `insert into announcements(school_id, title, body, audience, created_by)
          values (app.current_school_id(), 'Hello all', 'Body', $1, $2)`, [audience, tunde()]))?.code, audience).toBe("42501");
      // Not to someone else's class.
      const id = (await c.query(`insert into announcements(school_id, title, body, audience, created_by)
        values (app.current_school_id(), 'Trip', 'Body', 'classes', $1) returning id`, [tunde()])).rows[0].id;
      expect((await attempt(c, "insert into announcement_targets(school_id, announcement_id, class_arm_id) values (app.current_school_id(), $1, $2)",
        [id, ids.jss1a]))?.code).toBe("42501");
      // Their own class works, and reaches the Eze family (Chidera is in Primary 4 A).
      await c.query("insert into announcement_targets(school_id, announcement_id, class_arm_id) values (app.current_school_id(), $1, $2)", [id, ids.p4a]);
      const r = (await c.query("select * from app.publish_announcement($1)", [id])).rows[0];
      expect(r.recipients).toBe(1);
      expect((await c.query("select user_id, reason from announcement_recipients where announcement_id = $1", [id])).rows)
        .toEqual([{ user_id: eze(), reason: "Parent of Chidera Eze (Primary 4 A)" }]);
      // Cannot publish or withdraw someone else's announcement.
      expect((await attempt(c, "select app.withdraw_announcement($1, 'not mine')", [ids.resume]))?.code).toBe("42501");
    });
  });

  it("a teacher can edit and delete their own draft, but not a published notice's classes", async () => {
    await asApp(ngozi(), S.GMS, async (c) => {
      const id = (await c.query(`insert into announcements(school_id, title, body, audience, created_by)
        values (app.current_school_id(), 'Draft', 'Body', 'classes', $1) returning id`, [ngozi()])).rows[0].id;
      await c.query("insert into announcement_targets(school_id, announcement_id, class_arm_id) values (app.current_school_id(), $1, $2)", [id, ids.jss1a]);
      expect((await c.query("update announcements set title = 'Draft 2' where id = $1", [id])).rowCount).toBe(1);
      expect((await c.query("delete from announcements where id = $1", [id])).rowCount).toBe(1);
      expect(await count(c, "select count(*)::int n from announcement_targets where announcement_id = $1", [id])).toBe(0);
      expect((await attempt(c, "delete from announcement_targets where announcement_id = $1", [ids.excursion]))).toBeNull();
      expect(await count(c, "select count(*)::int n from announcement_targets where announcement_id = $1", [ids.excursion])).toBe(1);
    });
  });

  it("parents and bursars cannot write announcements", async () => {
    for (const who of [eze(), bursar()])
      await asApp(who, S.GMS, async (c) => {
        expect((await attempt(c, `insert into announcements(school_id, title, body, audience, created_by)
          values (app.current_school_id(), 'Hello', 'Body', 'classes', $1)`, [who]))?.code).toBe("42501");
        expect((await attempt(c, "select * from app.publish_announcement($1)", [ids.draft]))?.code).toBe("42501");
      });
  });

  it("publishing works out recipients from classes and students at the time", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      const toTolu = await publish(c, gmsAdmin(), "students", { students: [ids.tolu] });
      expect((await c.query("select user_id from announcement_recipients where announcement_id = $1", [toTolu])).rows)
        .toEqual([{ user_id: adeyemi() }]);
      const everyone = await publish(c, gmsAdmin(), "everyone");
      expect(await count(c, "select count(*)::int n from announcement_recipients where announcement_id = $1", [everyone])).toBe(7);
      // An empty class audience is refused; publishing twice is refused.
      const empty = (await c.query(`insert into announcements(school_id, title, body, audience, created_by)
        values (app.current_school_id(), 'Empty', 'Body', 'classes', $1) returning id`, [gmsAdmin()])).rows[0].id;
      expect((await attempt(c, "select * from app.publish_announcement($1)", [empty]))?.code).toBe("22023");
      expect((await attempt(c, "select * from app.publish_announcement($1)", [everyone]))?.code).toBe("22023");
    });
  });
});

describe("phase 5: nothing is shown as sent without a provider", () => {
  it("with no provider connected, email/SMS deliveries are recorded as not configured, never sent", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      expect(await count(c, "select count(*)::int n from notification_deliveries where status in ('sent','queued')")).toBe(0);
      expect(await count(c, "select count(*)::int n from notification_deliveries where status = 'not_configured'")).toBeGreaterThan(0);
      const id = await publish(c, gmsAdmin(), "all_parents", {}, ["in_app", "sms", "email", "whatsapp"]);
      const by = (await c.query("select channel, status, count(*)::int n from notification_deliveries where announcement_id = $1 group by 1, 2 order by 1, 2", [id])).rows;
      expect(by).toEqual([
        { channel: "email", status: "not_configured", n: 3 },
        { channel: "sms", status: "not_configured", n: 3 },
        { channel: "whatsapp", status: "not_configured", n: 3 },
      ]);
    });
  });

  it("the app cannot mark a delivery sent, add one, or connect a provider", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      expect((await attempt(c, "update notification_deliveries set status = 'sent', provider = 'x', provider_message_id = 'y'"))?.code).toBe("42501");
      expect((await attempt(c, `insert into notification_deliveries(school_id, announcement_id, recipient_id, channel, status)
        select school_id, announcement_id, id, 'email', 'sent' from announcement_recipients limit 1`))?.code).toBe("42501");
      expect((await attempt(c, "insert into messaging_providers(school_id, channel, provider) values (1, 'sms', 'fake')"))?.code).toBe("42501");
      expect((await attempt(c, "delete from notification_deliveries"))?.code).toBe("42501");
    });
  });

  it("even the owner cannot record a delivery as sent without the provider's message id", async () => {
    const c = new Client({ connectionString: TEST_OWNER_URL });
    await c.connect();
    try {
      await c.query("begin");
      const e = await attempt(c, "update notification_deliveries set status = 'sent', provider = 'termii' where id = (select min(id) from notification_deliveries)");
      expect(e?.code).toBe("23514");
    } finally {
      await c.query("rollback");
      await c.end();
    }
  });
});

describe("phase 5: reading and withdrawing", () => {
  it("a person can mark only their own notification read, and nothing else about it", async () => {
    await asApp(eze(), S.GMS, async (c) => {
      const r = await c.query("update announcement_recipients set read_at = now() where read_at is null returning user_id");
      expect(r.rows.every((x) => x.user_id === eze())).toBe(true);
      expect(r.rowCount).toBe(1);   // the JSS 1 A notice (the other two were read in the demo data)
      expect((await attempt(c, "update announcement_recipients set reason = 'x'"))?.code).toBe("42501");
    });
    await asApp(adeyemi(), S.GMS, async (c) => {
      const r = await c.query("update announcement_recipients set read_at = now() where user_id = $1", [eze()]);
      expect(r.rowCount).toBe(0);
    });
  });

  it("a published announcement cannot be edited or deleted; withdrawing hides it from recipients", async () => {
    await asApp(gmsAdmin(), S.GMS, async (c) => {
      expect((await c.query("update announcements set title = 'Changed' where id = $1", [ids.pta])).rowCount).toBe(0);  // drafts only
      expect((await attempt(c, "delete from announcements where id = $1", [ids.pta]))).toBeNull();
      expect(await count(c, "select count(*)::int n from announcements where id = $1", [ids.pta])).toBe(1);
      expect((await attempt(c, "select app.withdraw_announcement($1, '')", [ids.pta]))?.code).toBe("22023");
      await c.query("select app.withdraw_announcement($1, 'Meeting moved')", [ids.pta]);
      expect((await c.query("select status, withdraw_reason from announcements where id = $1", [ids.pta])).rows[0])
        .toEqual({ status: "withdrawn", withdraw_reason: "Meeting moved" });
      await c.query("select set_config('app.user_id', $1, true)", [String(eze())]);
      expect(await visible(c)).not.toContain(ids.pta);
    });
    const o = new Client({ connectionString: TEST_OWNER_URL });
    await o.connect();
    try {
      await o.query("begin");
      expect((await attempt(o, "update announcements set body = 'Rewritten' where id = $1", [ids.pta]))?.code).toBe("42501");
      expect((await attempt(o, "delete from announcement_recipients where announcement_id = $1", [ids.pta]))?.code).toBe("42501");
    } finally {
      await o.query("rollback");
      await o.end();
    }
  });

  it("a school without the announcements feature cannot create them", async () => {
    await asApp(cvaAdmin(), S.CVA, async (c) => {
      expect((await attempt(c, `insert into announcements(school_id, title, body, audience, created_by)
        values (app.current_school_id(), 'Hello', 'Body', 'all_parents', $1)`, [cvaAdmin()]))?.code).toBe("P0403");
    });
  });
});
