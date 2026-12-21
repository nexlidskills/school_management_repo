"use client";

import { useActionState } from "react";
import Link from "next/link";
import { createSchool } from "@/app/actions/platform";
import type { FormState } from "@/app/actions/auth";
import { Field, Notice, SelectField } from "@/components/ui";

const LEVELS = [
  ["nursery", "Nursery"], ["primary", "Primary"], ["junior_secondary", "Junior secondary (JSS)"], ["senior_secondary", "Senior secondary (SS)"],
];

export function NewSchoolForm({ plans }: { plans: { value: string; label: string }[] }) {
  const [state, action, pending] = useActionState<FormState, FormData>(createSchool, undefined);
  const fe = state?.fieldErrors ?? {};
  if (state?.id) {
    return (
      <div className="max-w-2xl">
        <Notice tone="ok">
          {state.ok}
          {state.secret ? (
            <div className="mt-2"><code className="rounded bg-white px-3 py-1.5 text-base font-bold text-[#14161a]">{state.secret}</code>
              <span className="ml-2 text-xs">Shown only once. Share it privately.</span></div>
          ) : null}
        </Notice>
        <Link href={`/platform/schools/${state.id}`} className="btn">Open the school&apos;s account</Link>
      </div>
    );
  }
  return (
    <form action={action} className="grid max-w-3xl gap-6">
      {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 font-serif text-xl font-bold">School</legend>
        <div className="sm:col-span-2"><Field label="School name" name="name" required error={fe.name} placeholder="e.g. Greenfield Model Schools" /></div>
        <Field label="Short code" name="shortCode" required error={fe.shortCode} hint="Used in admission and receipt numbers, e.g. GMS" />
        <Field label="Phone" name="phone" inputMode="tel" />
        <Field label="Town / city" name="city" />
        <Field label="State" name="state" />
        <div className="sm:col-span-2">
          <span className="label">Levels taught</span>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {LEVELS.map(([v, l]) => (
              <label key={v} className="flex min-h-11 items-center gap-2"><input type="checkbox" name="levels" value={v} className="size-5" /> {l}</label>
            ))}
          </div>
          {fe.levels ? <p className="text-sm text-red">{fe.levels}</p> : null}
        </div>
      </fieldset>
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 font-serif text-xl font-bold">Subscription</legend>
        <div className="sm:col-span-2"><SelectField label="Plan" name="planKey" options={plans} /></div>
        <SelectField label="Status" name="status" options={[{ value: "trial", label: "Trial" }, { value: "active", label: "Active" }]} />
        <Field label="Subscription ends" name="subscriptionEndsOn" type="date" />
      </fieldset>
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 font-serif text-xl font-bold">First administrator</legend>
        <Field label="Full name" name="adminName" required error={fe.adminName} />
        <Field label="Job title" name="adminTitle" placeholder="Principal" />
        <Field label="Email address" name="adminEmail" type="email" error={fe.adminEmail} />
        <Field label="Phone number" name="adminPhone" inputMode="tel" error={fe.adminPhone} />
      </fieldset>
      <div><button className="btn" disabled={pending}>{pending ? "Creating…" : "Create school"}</button></div>
    </form>
  );
}
