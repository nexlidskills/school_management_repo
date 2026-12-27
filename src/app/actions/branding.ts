"use server";

import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { withContext, one, type DbContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { contextOf, getCurrentUser, requestIp, requireSchoolUser, type CurrentUser } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { roleCan } from "@/lib/permissions";
import { isHex } from "@/lib/branding-colors";
import type { FormState } from "./auth";

/** PNG or JPEG, told by the file's first bytes (not by its name). */
function imageType(b: Buffer): "image/png" | "image/jpeg" | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  return null;
}

/**
 * Saves a school's colour and logo. A school administrator changes their own
 * school; the platform administrator can change any school (school_id given).
 */
export async function saveBranding(_: FormState, form: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  const forSchool = parseId(form.get("school_id"));
  let me: CurrentUser, ctx: DbContext, schoolId: number;
  if (forSchool) {
    if (!user?.isPlatformAdmin) return { error: "Only the platform administrator can do that." };
    me = user; ctx = { userId: user.userId, schoolId: null }; schoolId = forSchool;
  } else {
    const s = await requireSchoolUser("school.edit");
    if (!roleCan(s.membership.role, "school.edit")) return { error: "Only the school's administrators can change this." };
    me = s; ctx = contextOf(s); schoolId = s.membership.schoolId;
  }

  const rawColor = String(form.get("color") ?? "").trim().toLowerCase();
  const color = rawColor === "" || rawColor === "default" ? null : rawColor;
  if (color !== null && !isHex(color)) return { error: "Choose a colour from the list or the colour picker." };
  const removeLogo = form.get("remove_logo") === "on";
  const file = form.get("logo");
  let logo: { type: string; data: Buffer } | null = null;
  if (file instanceof File && file.size > 0) {
    if (file.size > 512 * 1024) return { error: "The logo must be 512 KB or smaller." };
    const data = Buffer.from(await file.arrayBuffer());
    const type = imageType(data);
    if (!type) return { error: "Use a PNG or JPEG image for the logo." };
    logo = { type, data };
  }

  const ip = await requestIp();
  const changed = await withContext(ctx, async (tx) => {
    const before = await one<{ brand_color: string | null; name: string }>(tx, sql`select brand_color, name from schools where id = ${schoolId}`);
    if (!before) return null;
    const done: string[] = [];
    if ((before.brand_color ?? null) !== color) {
      await tx.execute(sql`update schools set brand_color = ${color} where id = ${schoolId}`);
      done.push(color ? `colour ${color}` : "Termly's colour");
    }
    if (logo) {
      await tx.execute(sql`
        insert into school_logos(school_id, content_type, data, updated_by) values (${schoolId}, ${logo.type}, ${logo.data}, ${me.userId})
        on conflict (school_id) do update set content_type = excluded.content_type, data = excluded.data,
          updated_by = excluded.updated_by, updated_at = now()`);
      done.push("new logo");
    } else if (removeLogo) {
      const r = await tx.execute(sql`delete from school_logos where school_id = ${schoolId}`);
      if (r.rowCount) done.push("logo removed");
    }
    if (done.length) await audit(tx, me, {
      schoolId, action: "school.branding_changed", entityType: "school", entityId: schoolId,
      summary: `Changed ${before.name}'s branding: ${done.join(", ")}`, changes: { color: { from: before.brand_color, to: color }, logo: logo ? "uploaded" : removeLogo ? "removed" : "unchanged" }, ip,
    });
    return done;
  });
  if (!changed) return { error: "School not found." };
  revalidatePath("/", "layout");
  return { ok: changed.length ? "Saved. The new look shows on every page, report card, receipt and payslip." : "No changes to save." };
}
