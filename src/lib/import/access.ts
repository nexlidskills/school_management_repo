import "server-only";
import { sql } from "drizzle-orm";
import { withContext, rows } from "@/lib/db";
import { contextOf, requireSchoolUser, type SchoolUser } from "@/lib/auth/session";
import { roleCan } from "@/lib/permissions";
import type { ArmOption, ImportRow } from "@/lib/import/students";

/**
 * Who may bring in a list, and for which classes: school administrators and
 * bursars for every class; a class teacher for their own class(es) this
 * session, sent for approval. The database applies the same rules.
 */
export type Access = { me: SchoolUser; manager: boolean; arms: ArmOption[] };

export async function importAccess(): Promise<Access | null> {
  const me = await requireSchoolUser();
  const manager = roleCan(me.membership.role, "students.manage");
  if (!manager && !roleCan(me.membership.role, "students.submit")) return null;
  const arms = await withContext(contextOf(me), (tx) => rows<ArmOption>(tx, sql`
    select a.id, c.name || ' ' || a.name as label, c.name as class_name, a.name as arm
    from class_arms a join classes c on c.id = a.class_id
    where a.status = 'active' and c.status = 'active'
      and (${manager} or a.id = any (app.my_class_arm_ids()))
    order by c.sort_order, c.name, a.name`));
  if (!manager && !arms.length) return null;
  return { me, manager, arms };
}

/** Flags rows that look like students the school already has, or that appear twice. */
export async function flagDuplicates(me: SchoolUser, list: ImportRow[]) {
  const existing = await withContext(contextOf(me), (tx) => rows<{ k: string; admission_no: string }>(tx, sql`
    select lower(first_name || ' ' || last_name) as k, admission_no from students`));
  const byName = new Map(existing.map((e) => [e.k, e.admission_no]));
  const adm = new Set(existing.map((e) => e.admission_no.toLowerCase()));
  const seen = new Set<string>();
  for (const r of list) {
    const k = `${r.first_name} ${r.surname}`.toLowerCase();
    if (byName.has(k)) r.notes.push(`The school already has a student with this name (${byName.get(k)}). Remove this row if it is the same child.`);
    if (seen.has(k)) r.notes.push("This name appears twice in the list.");
    seen.add(k);
    if (r.admission_no && adm.has(r.admission_no.toLowerCase())) r.notes.push(`Admission number ${r.admission_no} is already in use.`);
  }
}

