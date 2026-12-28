"use client";

import { useActionState, useState } from "react";
import { resetAdminPassword } from "@/app/actions/platform";
import type { FormState } from "@/app/actions/auth";

export function ResetAdminPassword({ schoolId, userId, name }: { schoolId: number; userId: number; name: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(resetAdminPassword, undefined);
  const [copied, setCopied] = useState(false);
  return (
    <form action={action} className="mt-1.5"
      onSubmit={(e) => { if (!confirm(`Give ${name} a new temporary password? They will be signed out everywhere.`)) e.preventDefault(); }}>
      <input type="hidden" name="schoolId" value={schoolId} />
      <input type="hidden" name="userId" value={userId} />
      {state?.secret ? null : <button className="btn btn-ghost btn-sm" disabled={pending}>{pending ? "Resetting…" : "Reset password"}</button>}
      {state?.error ? <div className="mt-1 text-sm text-red">{state.error}</div> : null}
      {state?.secret ? (
        <div className="mt-1 rounded border border-rule bg-[#eef6f5] p-2 text-sm">
          {state.ok}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="rounded bg-white px-3 py-1.5 text-base font-bold text-[#14161a]">{state.secret}</code>
            <button type="button" className="btn btn-ghost btn-sm"
              onClick={() => navigator.clipboard?.writeText(state.secret!).then(() => setCopied(true)).catch(() => {})}>
              {copied ? "Copied" : "Copy"}
            </button>
            <span className="text-xs">This password is shown only once.</span>
          </div>
        </div>
      ) : null}
    </form>
  );
}
