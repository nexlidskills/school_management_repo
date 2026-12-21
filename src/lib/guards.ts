import "server-only";
import { redirect } from "next/navigation";
import { getSchoolFeatures, type SchoolUser } from "@/lib/auth/session";
import type { FeatureKey } from "@/lib/features";

/** Pages: send the user back to the dashboard when the school's plan lacks the feature. */
export async function requireFeature(me: SchoolUser, feature: FeatureKey) {
  const f = await getSchoolFeatures(me.membership.schoolId);
  if (!f.has(feature)) redirect(`/dashboard?nofeature=${feature}`);
}

/** Server actions: true when the school's plan includes the feature. */
export async function hasFeature(me: SchoolUser, feature: FeatureKey) {
  return (await getSchoolFeatures(me.membership.schoolId)).has(feature);
}
