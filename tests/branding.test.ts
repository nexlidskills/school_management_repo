import { describe, expect, it } from "vitest";
import { asApp, attempt, lookup } from "./helpers";
import { BRAND_PRESETS, brandCss, brandPalette, contrast } from "@/lib/branding-colors";

// A tiny valid PNG (1x1) padded past the 100-byte minimum.
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(120, 1)]);

describe("school branding", () => {
  it("any colour a school picks stays readable in both themes", () => {
    for (const hex of [...BRAND_PRESETS.map((p) => p.hex), "#ffff00", "#ffffff", "#000000", "#7fffd4", "#ff69b4"]) {
      const p = brandPalette(hex);
      expect(contrast(p.accent, "#ffffff"), `${hex} accent`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.side, "#ffffff"), `${hex} side`).toBeGreaterThanOrEqual(7);
      expect(contrast(p.darkAccent, "#0d1416"), `${hex} dark accent`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.darkSide, "#ffffff"), `${hex} dark side`).toBeGreaterThanOrEqual(7);
      expect(contrast(p.darkAccent, p.darkAccentInk), `${hex} dark button text`).toBeGreaterThanOrEqual(4.5);
    }
    // A dark colour that already reads well is used as it is.
    expect(brandPalette("#7f1d1d").accent).toBe("#7f1d1d");
    expect(brandCss(null)).toBe("");
    expect(brandCss("#7f1d1d")).toContain("--teal:#7f1d1d");
  });

  it("only the school's administrators set its logo and colour; everyone in the school sees the logo; other schools see nothing", async () => {
    const { schools: S, users: U } = await lookup();
    await asApp(U["principal@greenfield.example"], S.GMS, async (c) => {
      expect(await attempt(c, "insert into school_logos(school_id, content_type, data) values (1, 'image/png', $1)", [PNG])).toBeNull();
      expect(await attempt(c, "update schools set brand_color = '#7f1d1d' where id = 1")).toBeNull();
      expect((await attempt(c, "update schools set brand_color = 'red' where id = 1"))?.code).toBe("23514");
      expect((await attempt(c, "insert into school_logos(school_id, content_type, data) values (2, 'image/png', $1)", [PNG]))?.code).toBe("42501");
      expect((await attempt(c, "insert into school_logos(school_id, content_type, data) values (1, 'image/gif', $1)", [PNG]))?.code).not.toBeUndefined();
    });
    await asApp(U["ngozi.okafor@greenfield.example"], S.GMS, async (c) => {
      expect((await attempt(c, "insert into school_logos(school_id, content_type, data) values (1, 'image/png', $1)", [PNG]))?.code).toBe("42501");
      const r = await c.query("update schools set brand_color = '#000000' where id = 1");
      expect(r.rowCount).toBe(0); // a teacher cannot change the school
    });
    // With a logo in place (owner inserts it), a parent sees their school's logo and another school does not.
    const { Client } = await import("pg");
    const { TEST_OWNER_URL } = await import("./env");
    const o = new Client({ connectionString: TEST_OWNER_URL });
    await o.connect();
    await o.query("insert into school_logos(school_id, content_type, data) values (1, 'image/png', $1) on conflict (school_id) do nothing", [PNG]);
    try {
      await asApp(U["eze.family@example.com"], S.GMS, async (c) => {
        expect((await c.query("select count(*)::int n from school_logos")).rows[0].n).toBe(1);
        expect((await c.query("delete from school_logos")).rowCount).toBe(0);
      });
      await asApp(U["head@crestview.example"], S.CVA, async (c) => {
        expect((await c.query("select count(*)::int n from school_logos")).rows[0].n).toBe(0);
      });
    } finally {
      await o.query("delete from school_logos where school_id = 1");
      await o.end();
    }
  });
});
