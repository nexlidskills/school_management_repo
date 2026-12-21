import "server-only";
import { getCurrentUser, getSchoolFeatures, type SchoolUser } from "@/lib/auth/session";
import { roleCan } from "@/lib/permissions";

/** Finance staff or a parent on a plan with fees; null otherwise (the route answers 404). */
export async function pdfUser(): Promise<SchoolUser | null> {
  const me = await getCurrentUser();
  if (!me?.membership || me.mustChangePassword) return null;
  const role = me.membership.role;
  if (!roleCan(role, "finance.view") && !roleCan(role, "children.view")) return null;
  if (!(await getSchoolFeatures(me.membership.schoolId)).has("finance")) return null;
  return me as SchoolUser;
}
