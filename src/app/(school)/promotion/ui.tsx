import { redirect } from "next/navigation";
import { requireSchoolUser, type SchoolUser } from "@/lib/auth/session";
import { requireFeature } from "@/lib/guards";
import { roleCan } from "@/lib/permissions";
import { Tabs } from "@/components/ui";
import { OUTCOMES, type DecisionRow } from "@/lib/promotion";
import { Notice } from "@/components/ui";

/** Administrators (who decide) and teachers (who see their own classes' lists), on a plan with academics. */
export async function promotionUser(): Promise<SchoolUser & { manage: boolean }> {
  const me = await requireSchoolUser();
  const manage = roleCan(me.membership.role, "promotion.manage");
  if (!manage && !roleCan(me.membership.role, "promotion.view")) redirect("/dashboard?denied=1");
  await requireFeature(me, "academics");
  return { ...me, manage };
}

export function PromotionTabs({ current }: { current: string }) {
  return <Tabs current={current} items={[
    { href: "/promotion", label: "Promotion list" },
    { href: "/promotion/rules", label: "Promotion rules" },
  ]} />;
}

export function OutcomeChip({ value, none = "No suggestion" }: { value: string | null; none?: string }) {
  if (!value) return <span className="chip">{none}</span>;
  const o = OUTCOMES[value];
  return <span className={`chip ${o?.chip ?? ""}`}>{o?.label ?? value}</span>;
}

/** "Saved: Obinna Eze moves up to JSS 2 A." after a decision, shown on the page the action went to next. */
export function SavedNotice({ d, next }: { d: DecisionRow | null | undefined; next?: boolean }) {
  if (!d?.decision) return null;
  const what = d.decision === "graduate" ? "graduates" : d.decision === "promote" ? `moves up to ${d.to_label}` : `repeats in ${d.to_label}`;
  return <Notice tone="ok">Saved: {d.student} {what}.{next ? " Here is the next student waiting for a decision." : ""}</Notice>;
}
