import type { Metadata } from "next";
import { sql } from "drizzle-orm";
import { requireSchoolUser, contextOf } from "@/lib/auth/session";
import { withContext, rows } from "@/lib/db";
import { requireFeature } from "@/lib/guards";
import { flagPercent } from "@/lib/attendance";
import { ActionForm } from "@/components/action-form";
import { Empty, Field, PageHeader, Section, formatDate } from "@/components/ui";
import { addHoliday, removeHoliday, setFlagPercent } from "@/app/actions/attendance";
import { AttendanceTabs } from "../tabs";

export const metadata: Metadata = { title: "Holidays and settings" };

export default async function AttendanceSettings() {
  const me = await requireSchoolUser("academics.manage");
  await requireFeature(me, "attendance");
  const data = await withContext(contextOf(me), async (tx) => ({
    flag: await flagPercent(tx),
    holidays: await rows<{ id: number; name: string; starts_on: string; ends_on: string; days: number; locked: boolean }>(tx, sql`
      select h.id, h.name, h.starts_on, h.ends_on,
             (select count(*)::int from generate_series(h.starts_on, h.ends_on, interval '1 day') d where extract(isodow from d) < 6) as days,
             exists (select 1 from terms t where t.status = 'closed' and h.starts_on <= t.ends_on and h.ends_on >= t.starts_on) as locked
      from school_holidays h order by h.starts_on desc`),
  }));

  return (
    <>
      <PageHeader title="Attendance" intro="Holidays, breaks and the attendance flag." />
      <AttendanceTabs current="/attendance/settings" role={me.membership.role} />
      <div className="grid gap-x-10 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Section title="Holidays and breaks">
          <p className="mb-3 text-sm text-muted">No registers can be taken on these days. Saturdays and Sundays are never school days.</p>
          <ActionForm action={addHoliday} submit="Add holiday">
            <Field label="Name" name="name" placeholder="e.g. Mid-term break" required />
            <Field label="First day" name="starts_on" type="date" required />
            <Field label="Last day (if more than one day)" name="ends_on" type="date" />
          </ActionForm>
          {data.holidays.length === 0 ? <Empty>No holidays added yet.</Empty> : (
            <ul className="mt-4">
              {data.holidays.map((h) => (
                <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-rule py-2.5">
                  <span><b>{h.name}</b><br /><span className="text-sm text-muted">
                    {h.starts_on === h.ends_on ? formatDate(h.starts_on) : `${formatDate(h.starts_on)} to ${formatDate(h.ends_on)}`} · {h.days} school day{h.days === 1 ? "" : "s"}
                  </span></span>
                  {h.locked ? <span className="text-sm text-muted">Closed term</span> : (
                    <ActionForm action={removeHoliday} submit="Remove" inline buttonClass="btn btn-ghost btn-sm" confirm={`Remove ${h.name}?`}>
                      <input type="hidden" name="holiday_id" value={h.id} />
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Attendance flag">
          <p className="mb-3 text-sm text-muted">
            Students whose attendance falls below this percentage are flagged on the attendance pages and the dashboard.
            Attendance = (present + late) ÷ (days marked − excused).
          </p>
          <ActionForm action={setFlagPercent} submit="Save" resetOnSuccess={false} className="grid gap-3 sm:grid-cols-[10rem_auto]">
            <Field label="Flag below (%)" name="percent" type="number" defaultValue={String(data.flag)} required inputMode="numeric" />
          </ActionForm>
        </Section>
      </div>
    </>
  );
}
