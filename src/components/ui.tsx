import type { ReactNode } from "react";
import Link from "next/link";

export function PageHeader({ title, intro, actions }: { title: string; intro?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end gap-3">
      <div className="min-w-60 flex-1">
        <h1 className="text-[clamp(26px,3.2vw,34px)]">{title}</h1>
        {intro ? <p className="mt-1 text-muted">{intro}</p> : null}
      </div>
      {actions}
    </div>
  );
}

export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="mb-8">
      <div className="mb-3 flex items-end justify-between gap-3 border-b border-rule pb-2">
        <h2 className="text-xl">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Notice({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warn" | "error" | "ok" }) {
  const cls = {
    info: "bg-soft text-ink",
    warn: "bg-amber-bg text-amber",
    error: "bg-red-bg text-red",
    ok: "bg-ok-bg text-teal",
  }[tone];
  return <div role={tone === "error" ? "alert" : "status"} className={`my-3 rounded-lg px-4 py-3 text-sm ${cls}`}>{children}</div>;
}

const CHIP: Record<string, string> = {
  active: "chip-ok", trial: "chip-wait", suspended: "chip-bad", disabled: "chip-bad",
  on: "chip-ok", off: "", "add-on": "chip-wait", removed: "chip-bad",
  pending: "chip-wait", approved: "chip-ok", rejected: "chip-bad", withdrawn: "",
};
export function Chip({ value, label }: { value: string; label?: string }) {
  return <span className={`chip ${CHIP[value] ?? ""}`}>{label ?? value.charAt(0).toUpperCase() + value.slice(1)}</span>;
}

export function Field({
  label, name, type = "text", defaultValue, required, placeholder, error, autoComplete, hint, inputMode, id: idProp,
}: {
  label: string; name: string; type?: string; defaultValue?: string | null; required?: boolean; placeholder?: string;
  error?: string; autoComplete?: string; hint?: string; inputMode?: "text" | "tel" | "email" | "numeric";
  id?: string;   // when the same field name appears in several forms on one page
}) {
  const id = idProp ?? `f-${name}`;
  return (
    <div>
      <label htmlFor={id} className="label">{label}{required ? "" : " (optional)"}</label>
      <input
        id={id} name={name} type={type} defaultValue={defaultValue ?? ""} required={required} placeholder={placeholder}
        autoComplete={autoComplete} inputMode={inputMode} className="input" aria-invalid={!!error}
        aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined}
      />
      {hint && !error ? <p id={`${id}-hint`} className="mt-1 text-xs text-muted">{hint}</p> : null}
      {error ? <p id={`${id}-err`} className="mt-1 text-sm text-red">{error}</p> : null}
    </div>
  );
}

export function SelectField({
  label, name, options, defaultValue, required = true, error, id: idProp,
}: {
  label: string; name: string; options: { value: string | number; label: string }[]; defaultValue?: string | number | null; required?: boolean; error?: string;
  id?: string;
}) {
  const id = idProp ?? `f-${name}`;
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <select id={id} name={name} defaultValue={defaultValue ?? undefined} required={required} className="input">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {error ? <p className="mt-1 text-sm text-red">{error}</p> : null}
    </div>
  );
}

export function Stat({ value, label, note }: { value: ReactNode; label: string; note?: ReactNode }) {
  return (
    <div className="border-rule px-4 py-3 sm:border-r last:border-r-0">
      <div className="text-2xl font-bold tabular-nums leading-tight">{value}</div>
      <div className="text-[13px] text-muted">{label}</div>
      {note ? <div className="text-[13px] font-semibold text-teal">{note}</div> : null}
    </div>
  );
}

export function StatRow({ children }: { children: ReactNode }) {
  return (
    <div className="mb-8 grid grid-cols-2 border-y border-rule border-t-[3px] border-t-teal sm:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]">
      {children}
    </div>
  );
}

export function formatDateTime(d: Date | string | null | undefined): string {
  if (!d) return "—";
  return new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(new Date(d));
}

export function formatDate(d: Date | string | null | undefined): string {
  if (!d) return "—";
  return new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" }).format(new Date(d));
}

export function TextArea({ label, name, defaultValue, required, rows = 3, hint }: {
  label: string; name: string; defaultValue?: string | null; required?: boolean; rows?: number; hint?: string;
}) {
  const id = `f-${name}`;
  return (
    <div className="sm:col-span-2">
      <label htmlFor={id} className="label">{label}{required ? "" : " (optional)"}</label>
      <textarea id={id} name={name} defaultValue={defaultValue ?? ""} required={required} rows={rows} className="input min-h-0 py-2" />
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export function Check({ label, name, defaultChecked, value = "on" }: { label: string; name: string; defaultChecked?: boolean; value?: string }) {
  return (
    <label className="flex min-h-[42px] items-center gap-2 text-sm">
      <input type="checkbox" name={name} value={value} defaultChecked={defaultChecked} className="size-4 accent-teal" />
      {label}
    </label>
  );
}

/** Tabs that link between the pages of one module. */
export function Tabs({ items, current }: { items: { href: string; label: string }[]; current: string }) {
  return (
    <nav className="mb-6 flex gap-1 overflow-x-auto border-b border-rule">
      {items.map((t) => (
        <Link key={t.href} href={t.href} aria-current={t.href === current ? "page" : undefined}
          className={`-mb-px flex-none whitespace-nowrap border-b-[3px] px-3 py-2 text-sm font-semibold ${
            t.href === current ? "border-teal text-ink" : "border-transparent text-muted hover:text-ink"}`}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-3 text-muted">{children}</p>;
}
