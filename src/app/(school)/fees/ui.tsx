import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSchoolUser, type SchoolUser } from "@/lib/auth/session";
import { requireFeature } from "@/lib/guards";
import { roleCan, type SchoolRole } from "@/lib/permissions";
import { Tabs } from "@/components/ui";
import { invoiceState, naira } from "@/lib/money";

/** Bursars and administrators (finance.view), on a plan with fees. */
export async function feesUser(): Promise<SchoolUser> {
  const me = await requireSchoolUser();
  if (me.membership.role === "parent") redirect("/dashboard#children");
  if (!roleCan(me.membership.role, "finance.view")) redirect("/dashboard?denied=1");
  await requireFeature(me, "finance");
  return me;
}

/** Finance staff, or a parent (Row-Level Security then shows only their own children's records). */
export async function feesOrParentUser(): Promise<SchoolUser> {
  const me = await requireSchoolUser();
  if (!roleCan(me.membership.role, "finance.view") && !roleCan(me.membership.role, "children.view")) redirect("/dashboard?denied=1");
  await requireFeature(me, "finance");
  return me;
}

export function FeesTabs({ current, role }: { current: string; role: SchoolRole }) {
  const items = [
    { href: "/fees", label: "Overview" },
    { href: "/fees/invoices", label: "Bills" },
    { href: "/fees/payments", label: "Payments" },
    { href: "/fees/discounts", label: roleCan(role, "finance.approve") ? "Discounts and approvals" : "Discounts" },
    { href: "/fees/setup", label: "Fee setup" },
  ];
  return <Tabs current={current} items={items} />;
}

export function InvoiceChip({ i }: { i: { status: string; total_kobo: number | string; paid_kobo: number | string } }) {
  const s = invoiceState(i);
  return <span className={`chip ${s.chip}`}>{s.label}</span>;
}

export function PaymentChip({ status, pending }: { status: string; pending?: boolean }) {
  if (status === "reversed") return <span className="chip chip-bad">Reversed</span>;
  if (pending) return <span className="chip chip-wait">Reversal requested</span>;
  return <span className="chip chip-ok">Valid</span>;
}

export function Money({ k, strong, muted }: { k: number | string | null | undefined; strong?: boolean; muted?: boolean }) {
  const cls = `tabular-nums whitespace-nowrap ${strong ? "font-semibold" : ""} ${muted ? "text-muted" : ""}`;
  return <span className={cls}>{naira(k)}</span>;
}

export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <p className="mb-2 text-sm"><Link href={href} className="text-teal underline">← {children}</Link></p>;
}

