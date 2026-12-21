"use client";

import { useActionState, useState } from "react";
import { addSchoolUser, resetUserPassword } from "@/app/actions/school";
import type { FormState } from "@/app/actions/auth";
import { Field, Notice, SelectField } from "@/components/ui";

function Secret({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <code className="rounded bg-white px-3 py-1.5 text-base font-bold text-[#14161a]">{value}</code>
      <button type="button" className="btn btn-ghost btn-sm"
        onClick={() => navigator.clipboard?.writeText(value).then(() => setCopied(true)).catch(() => {})}>
        {copied ? "Copied" : "Copy"}
      </button>
      <span className="text-xs">This password is shown only once.</span>
    </div>
  );
}

export function AddUserForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(addSchoolUser, undefined);
  const fe = state?.fieldErrors ?? {};
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" key={state?.ok ?? "form"}>
      <div className="sm:col-span-2 lg:col-span-3">
        {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
        {state?.ok ? <Notice tone="ok">{state.ok}{state.secret ? <Secret value={state.secret} /> : null}</Notice> : null}
      </div>
      <Field label="Full name" name="fullName" required error={fe.fullName} placeholder="e.g. Mrs. Bisi Ojo" />
      <SelectField label="Role" name="role" options={[
        { value: "teacher", label: "Teacher" },
        { value: "parent", label: "Parent / guardian" },
        { value: "bursar", label: "Bursar / accountant" },
        { value: "school_admin", label: "School administrator" },
      ]} error={fe.role} />
      <Field label="Job title" name="title" placeholder="e.g. Vice principal" />
      <Field label="Email address" name="email" type="email" error={fe.email} inputMode="email" />
      <Field label="Phone number" name="phone" error={fe.phone} inputMode="tel" placeholder="0803 555 0111"
        hint="Parents can sign in with their phone number." />
      <div className="flex items-end"><button className="btn w-full" disabled={pending}>{pending ? "Adding…" : "Add person"}</button></div>
    </form>
  );
}

export function ResetPasswordButton({ userId }: { userId: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(resetUserPassword, undefined);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="userId" value={userId} />
      <button className="btn btn-ghost btn-sm" disabled={pending}>Reset password</button>
      {state?.error ? <div className="mt-1 max-w-xs whitespace-normal text-left text-sm text-red">{state.error}</div> : null}
      {state?.secret ? <div className="mt-1 max-w-xs whitespace-normal text-left text-sm"><Secret value={state.secret} /></div> : null}
    </form>
  );
}
