"use client";

import { useActionState } from "react";
import { login, type FormState } from "@/app/actions/auth";
import { Field, Notice } from "@/components/ui";

export function LoginForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(login, undefined);
  return (
    <form action={action} className="grid max-w-md gap-4">
      {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
      <Field label="Email address or phone number" name="identifier" required autoComplete="username"
        placeholder="e.g. 0803 555 0111 or name@school.com" />
      <Field label="Password" name="password" type="password" required autoComplete="current-password" />
      <button className="btn w-full" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</button>
      <p className="text-sm text-muted">Forgot your password? Ask your school&apos;s administrator to reset it.</p>
    </form>
  );
}
