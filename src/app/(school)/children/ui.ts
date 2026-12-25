import "server-only";
import { redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { requireSchoolUser, getSchoolFeatures, type SchoolUser } from "@/lib/auth/session";
import { requireFeature } from "@/lib/guards";
import { roleCan } from "@/lib/permissions";
import { rows, type Tx } from "@/lib/db";

/** Parents only. Row-Level Security then returns only their own children. */
export async function parentUser(): Promise<{ me: SchoolUser; features: Awaited<ReturnType<typeof getSchoolFeatures>> }> {
  const me = await requireSchoolUser();
  if (!roleCan(me.membership.role, "children.view")) redirect("/students");
  await requireFeature(me, "parent_portal");
  return { me, features: await getSchoolFeatures(me.membership.schoolId) };
}

export type Child = {
  id: number; first_name: string; middle_name: string; last_name: string; admission_no: string; status: string;
  gender: string; date_of_birth: string | null; arm: string | null; arm_id: number | null;
};

/** The signed-in parent's children (Row-Level Security returns no one else). */
export async function myChildren(tx: Tx, id?: number) {
  return rows<Child>(tx, sql`
    select s.id, s.first_name, s.middle_name, s.last_name, s.admission_no, s.status, s.gender, s.date_of_birth,
           c.name || ' ' || a.name as arm, a.id as arm_id
    from students s
    left join enrollments e on e.student_id = s.id and e.status = 'active'
    left join class_arms a on a.id = e.class_arm_id left join classes c on c.id = a.class_id
    where s.id = any (app.my_children_ids()) ${id ? sql`and s.id = ${id}` : sql``}
    order by s.date_of_birth`);
}
