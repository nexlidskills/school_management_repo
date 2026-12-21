"use client";

import { useActionState } from "react";
import { updateSchoolAccount } from "@/app/actions/platform";
import type { FormState } from "@/app/actions/auth";
import { Field, Notice, SelectField } from "@/components/ui";

export function AccountForm({ school, plans }: {
  school: { id: string; status: string; planKey: string; ends: string | null };
  plans: { value: string; label: string }[];
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(updateSchoolAccount, undefined);
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-3">
      <input type="hidden" name="schoolId" value={school.id} />
      <div className="sm:col-span-3">
        {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
        {state?.ok ? <Notice tone="ok">{state.ok}</Notice> : null}
      </div>
      <SelectField label="Status" name="status" defaultValue={school.status}
        options={[{ value: "trial", label: "Trial" }, { value: "active", label: "Active" }, { value: "suspended", label: "Suspended" }]} />
      <SelectField label="Plan" name="planKey" defaultValue={school.planKey} options={plans} />
      <Field label="Subscription ends" name="subscriptionEndsOn" type="date" defaultValue={school.ends} />
      <div><button className="btn" disabled={pending}>{pending ? "Saving…" : "Save account"}</button></div>
    </form>
  );
}
