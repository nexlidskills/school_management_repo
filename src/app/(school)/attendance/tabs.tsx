import { Tabs } from "@/components/ui";
import { roleCan, type SchoolRole } from "@/lib/permissions";

export function AttendanceTabs({ current, role }: { current: string; role: SchoolRole }) {
  const items = [
    { href: "/attendance", label: "Class registers" },
    { href: "/attendance/summary", label: "Summary" },
  ];
  if (roleCan(role, "staff.manage")) items.push({ href: "/attendance/staff", label: "Staff attendance" });
  if (roleCan(role, "academics.manage")) items.push({ href: "/attendance/settings", label: "Holidays and settings" });
  return <Tabs current={current} items={items} />;
}

/** A small coloured mark: P, A, L or E. */
export function MarkChip({ mark }: { mark: string }) {
  const cls = mark === "present" ? "chip-ok" : mark === "absent" ? "chip-bad" : mark === "late" ? "chip-wait" : "";
  const label = { present: "Present", absent: "Absent", late: "Late", excused: "Excused" }[mark] ?? mark;
  return <span className={`chip ${cls}`}>{label}</span>;
}

export function Percent({ value, flag }: { value: number | null; flag: number }) {
  if (value === null) return <span className="text-muted">—</span>;
  return value < flag
    ? <span className="chip chip-bad tabular-nums" title={`Below ${flag}%`}>{value.toFixed(1)}%</span>
    : <span className="tabular-nums">{value.toFixed(1)}%</span>;
}
