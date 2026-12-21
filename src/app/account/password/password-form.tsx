"use client";

import { useActionState } from "react";
import { changePassword, type FormState } from "@/app/actions/auth";
import { Field, Notice } from "@/components/ui";

export function PasswordForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(changePassword, undefined);
  const fe = state?.fieldErrors ?? {};
  return (
    <form action={action} className="grid gap-4">
      {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
      <Field label="Current password" name="current" type="password" required autoComplete="current-password" error={fe.current} />
      <Field label="New password" name="next" type="password" required autoComplete="new-password" error={fe.next}
        hint="At least 8 characters, with a letter and a number." />
      <Field label="Repeat new password" name="confirm" type="password" required autoComplete="new-password" error={fe.confirm} />
      <button className="btn" disabled={pending}>{pending ? "Saving…" : "Save new password"}</button>
    </form>
  );
}
