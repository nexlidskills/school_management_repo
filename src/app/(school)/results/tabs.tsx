import Link from "next/link";
import { Tabs } from "@/components/ui";
import { roleCan, type SchoolRole } from "@/lib/permissions";
import { BATCH_STATUS, SHEET_STATUS } from "@/lib/results";

export function ResultsTabs({ current, role, term }: { current: string; role: SchoolRole; term?: number | null }) {
  const q = term ? `?term=${term}` : "";
  const items = [{ href: "/results", label: "Classes and subjects" }];
  if (roleCan(role, "results.approve")) items.push({ href: "/results/approvals", label: "Approvals" });
  if (roleCan(role, "academics.manage")) items.push({ href: "/results/settings", label: "Settings" });
  return <Tabs current={current} items={items.map((i) => ({ ...i, href: i.href === "/results/settings" ? i.href : i.href + q }))} />;
}

export function BatchChip({ status }: { status: string | null }) {
  if (!status) return <span className="chip">Not started</span>;
  const s = BATCH_STATUS[status];
  return <span className={`chip ${s?.chip ?? ""}`}>{s?.label ?? status}</span>;
}

export function SheetChip({ status }: { status: string | null }) {
  if (!status) return <span className="chip">Not started</span>;
  const s = SHEET_STATUS[status];
  return <span className={`chip ${s?.chip ?? ""}`}>{s?.label ?? status}</span>;
}

export function TermPicker({ terms, current, path }: { terms: { id: number; name: string; session: string; status: string }[]; current: number; path: string }) {
  return (
    <form className="mb-4 flex flex-wrap items-end gap-3" method="get" action={path}>
      <div>
        <label htmlFor="term" className="label">Term</label>
        <select id="term" name="term" defaultValue={current} className="input">
          {terms.map((t) => <option key={t.id} value={t.id}>{t.name}, {t.session}{t.status === "active" ? " (current)" : ""}</option>)}
        </select>
      </div>
      <button className="btn btn-ghost">Show</button>
    </form>
  );
}

export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <p className="mb-2 text-sm"><Link href={href} className="text-teal underline">← {children}</Link></p>;
}
