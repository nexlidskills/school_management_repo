"use client";

import { useActionState } from "react";
import { updateSchoolProfile } from "@/app/actions/school";
import type { FormState } from "@/app/actions/auth";
import { Field, Notice } from "@/components/ui";

type School = { address: string; city: string; state: string; phone: string; email: string | null; motto: string };

export function ProfileForm({ school }: { school: School }) {
  const [state, action, pending] = useActionState<FormState, FormData>(updateSchoolProfile, undefined);
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
        {state?.ok ? <Notice tone="ok">{state.ok}</Notice> : null}
      </div>
      <div className="sm:col-span-2"><Field label="Street address" name="address" defaultValue={school.address} /></div>
      <Field label="Town / city" name="city" defaultValue={school.city} />
      <Field label="State" name="state" defaultValue={school.state} />
      <Field label="Phone" name="phone" defaultValue={school.phone} inputMode="tel" />
      <Field label="Email" name="email" type="email" defaultValue={school.email} error={state?.fieldErrors?.email} />
      <div className="sm:col-span-2"><Field label="Motto" name="motto" defaultValue={school.motto} /></div>
      <div><button className="btn" disabled={pending}>{pending ? "Saving…" : "Save details"}</button></div>
    </form>
  );
}
