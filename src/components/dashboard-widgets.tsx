/**
 * Dashboard widgets: quick actions, simple charts and the term calendar.
 * Plain server-rendered HTML and SVG (no chart library, no browser JavaScript),
 * so they load fast on any phone and print cleanly.
 */
import Link from "next/link";
import type { ReactNode } from "react";

// ---- Quick actions ---------------------------------------------------------

export type QuickAction = { href: string; label: string; hint: string; icon: keyof typeof ICONS };

const ICONS = {
  pay: <path d="M3 7h18v10H3zM3 10h18M7 14h3" />,
  pupil: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" /></>,
  notice: <path d="M4 10v4h3l6 4V6L7 10zM16 9a4 4 0 0 1 0 6" />,
  register: <><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4v2h6V4M8.5 12l2 2 4-4M8.5 17h7" /></>,
  approve: <><circle cx="12" cy="12" r="8.5" /><path d="m8.5 12 2.5 2.5 4.5-5" /></>,
  expense: <path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6" />,
  staff: <><circle cx="9" cy="8" r="3" /><path d="M3.5 19c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6M16 6.5a2.6 2.6 0 0 1 0 5M17.5 14.6c1.7.5 2.8 1.9 3.2 4.4" /></>,
  bills: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8M8 12h8M8 16h5" /></>,
  scores: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
};

export function QuickActions({ actions }: { actions: QuickAction[] }) {
  if (!actions.length) return null;
  return (
    <nav aria-label="Quick actions" className="mb-8 grid grid-cols-2 gap-2.5 sm:grid-cols-3 2xl:grid-cols-6">
      {actions.map((a) => (
        <Link key={a.href + a.label} href={a.href}
          className="group flex items-center gap-3 rounded-lg border border-rule p-3 no-underline hover:border-teal hover:bg-soft">
          <span className="grid h-9 w-9 flex-none place-items-center rounded-full bg-ok-bg text-teal group-hover:bg-teal group-hover:text-teal-ink">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[a.icon]}</svg>
          </span>
          <span className="min-w-0 leading-tight">
            <b className="block text-sm text-ink">{a.label}</b>
            <span className="text-xs text-muted">{a.hint}</span>
          </span>
        </Link>
      ))}
    </nav>
  );
}

// ---- Chart card --------------------------------------------------------------

export function ChartCard({ title, href, link, children, footer, wide }: { title: string; href?: string; link?: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  return (
    <section className={`rounded-lg border border-rule p-4 ${wide ? "md:col-span-2" : ""}`}>
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="text-base font-bold">{title}</h2>
        {href ? <Link href={href} className="text-sm text-teal underline">{link ?? "Open"}</Link> : null}
      </div>
      {children}
      {footer ? <p className="mt-3 text-xs text-muted">{footer}</p> : null}
    </section>
  );
}

/** Fees paid against billed this term, as a ring. */
export function FeeRing({ paid, billed, paidLabel, owedLabel }: { paid: number; billed: number; paidLabel: string; owedLabel: string }) {
  const pct = billed > 0 ? Math.min(100, Math.round((paid / billed) * 100)) : 0;
  const r = 42, c = 2 * Math.PI * r;
  return (
    <div className="flex items-center gap-5">
      <svg viewBox="0 0 100 100" className="h-32 w-32 flex-none" role="img" aria-label={`${pct}% of this term's fees paid`}>
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--amber-bg)" strokeWidth="13" />
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--teal)" strokeWidth="13" strokeLinecap={pct > 0 && pct < 100 ? "round" : "butt"}
          strokeDasharray={`${(pct / 100) * c} ${c}`} transform="rotate(-90 50 50)" />
        <text x="50" y="49" textAnchor="middle" fontSize="20" fontWeight="700" fill="var(--ink)">{pct}%</text>
        <text x="50" y="64" textAnchor="middle" fontSize="9" fill="var(--muted)">paid</text>
      </svg>
      <ul className="space-y-2 text-sm">
        <li className="flex items-start gap-2"><span className="mt-1 h-3 w-3 flex-none rounded-sm bg-teal" /><span><b className="tabular-nums">{paidLabel}</b><br /><span className="text-muted">paid</span></span></li>
        <li className="flex items-start gap-2"><span className="mt-1 h-3 w-3 flex-none rounded-sm bg-amber-bg ring-1 ring-amber/40" /><span><b className="tabular-nums">{owedLabel}</b><br /><span className="text-muted">still owed</span></span></li>
      </ul>
    </div>
  );
}

/** Attendance by week: one bar per school week, its height the share present (or late). */
export function WeekBars({ weeks, flag }: { weeks: { label: string; pct: number | null }[]; flag: number }) {
  if (!weeks.length) return <p className="text-sm text-muted">No registers taken this term yet.</p>;
  return (
    <div>
      <div className="relative flex h-32 items-end gap-1.5 border-b border-rule">
        <div className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-dashed border-amber" style={{ bottom: `${flag}%` }} />
        {weeks.map((w) => (
          <div key={w.label} className="flex h-full flex-1 flex-col justify-end" title={`${w.label}: ${w.pct ?? "-"}%`}>
            <div className={`rounded-t-sm ${w.pct !== null && w.pct < flag ? "bg-amber" : "bg-teal"}`} style={{ height: `${w.pct ?? 0}%` }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1.5 text-[10px] text-muted">
        {weeks.map((w, i) => <span key={w.label} className="flex-1 text-center">{weeks.length <= 8 || i % 2 === 0 ? w.label : ""}</span>)}
      </div>
    </div>
  );
}

/** Pupils in each class, as horizontal bars. */
export function ClassBars({ classes }: { classes: { label: string; n: number }[] }) {
  if (!classes.length) return <p className="text-sm text-muted">No pupils are in classes yet.</p>;
  const max = Math.max(...classes.map((c) => c.n), 1);
  return (
    <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
      {classes.map((c) => (
        <li key={c.label} className="grid grid-cols-[5.5rem_1fr_2rem] items-center gap-2 text-sm">
          <span className="truncate text-muted">{c.label}</span>
          <span className="h-3 rounded-sm bg-soft"><span className="block h-3 rounded-sm bg-teal" style={{ width: `${(c.n / max) * 100}%` }} /></span>
          <b className="text-right tabular-nums">{c.n}</b>
        </li>
      ))}
    </ul>
  );
}

// ---- Term calendar -----------------------------------------------------------

export type CalEvent = { from: string; to: string; label: string; kind: "holiday" | "term" | "event" };

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

function shiftMonth(month: string, by: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** A month grid with today, term dates and holidays marked, and what is coming up. */
export function TermCalendar({ month, today, events, baseHref }: { month: string; today: string; events: CalEvent[]; baseHref: string }) {
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;   // Monday first
  const title = new Intl.DateTimeFormat("en-NG", { month: "long", year: "numeric", timeZone: "UTC" }).format(first);
  const on = (d: string) => events.filter((e) => d >= e.from && d <= e.to);
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const upcoming = events.filter((e) => e.to >= today).sort((a, b) => a.from.localeCompare(b.from)).slice(0, 4);
  const fmt = (d: string) => new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
  const link = (mm: string) => `${baseHref}${baseHref.includes("?") ? "&" : "?"}month=${mm}#calendar`;

  return (
    <section id="calendar" className="mb-8 rounded-lg border border-rule p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-base font-bold">{title}</h2>
        <span className="flex gap-1">
          <Link href={link(shiftMonth(month, -1))} className="btn btn-ghost btn-sm" aria-label="Previous month">‹</Link>
          <Link href={link(today.slice(0, 7))} className="btn btn-ghost btn-sm">Today</Link>
          <Link href={link(shiftMonth(month, 1))} className="btn btn-ghost btn-sm" aria-label="Next month">›</Link>
        </span>
      </div>
      <div className="grid grid-cols-7 text-center text-[11px] font-semibold text-muted">
        {WEEKDAYS.map((w) => <span key={w} className="py-1">{w}</span>)}
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center text-sm">
        {cells.map((d, i) => {
          if (!d) return <span key={i} />;
          const date = iso(y, m, d);
          const evs = on(date);
          const holiday = evs.some((e) => e.kind === "holiday");
          const mark = evs.some((e) => e.kind !== "holiday");
          const weekend = i % 7 >= 5;
          return (
            <span key={i} title={evs.map((e) => e.label).join(", ") || undefined}
              className={`relative grid h-8 place-items-center rounded tabular-nums ${date === today ? "bg-teal font-bold text-teal-ink" : holiday ? "bg-amber-bg text-amber" : weekend ? "text-muted" : ""}`}>
              {d}
              {mark ? <span className={`absolute bottom-0.5 h-1 w-1 rounded-full ${date === today ? "bg-teal-ink" : "bg-teal"}`} /> : null}
            </span>
          );
        })}
      </div>
      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
        <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-teal align-middle" />Today</span>
        <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-amber-bg align-middle ring-1 ring-amber/40" />Holiday</span>
        <span><span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-teal align-middle" />Term date</span>
      </p>
      <h3 className="mt-3 text-sm font-bold">Coming up</h3>
      {upcoming.length ? (
        <ul className="mt-1 text-sm">
          {upcoming.map((e) => (
            <li key={e.from + e.label} className="flex justify-between gap-3 border-b border-rule py-1.5">
              <span>{e.label}</span>
              <span className="whitespace-nowrap text-muted">{fmt(e.from)}{e.to !== e.from ? ` to ${fmt(e.to)}` : ""}</span>
            </li>
          ))}
        </ul>
      ) : <p className="mt-1 text-sm text-muted">Nothing set yet.</p>}
    </section>
  );
}
