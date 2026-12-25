"use client";

import { startTransition, useActionState, useState, type ReactNode } from "react";
import type { FormState } from "@/app/actions/auth";
import { Notice } from "./ui";

type Tracked = { res: FormState; v: number; okV: number };

/**
 * A form bound to a server action that returns FormState. Shows the result,
 * keeps what was typed when the server rejects it, and clears after success.
 */
export function ActionForm({
  action, children, submit, className = "grid gap-4 sm:grid-cols-2 lg:grid-cols-3", confirm, buttonClass = "btn",
  resetOnSuccess = true, inline = false, pendingLabel = "Saving…",
}: {
  action: (s: FormState, f: FormData) => Promise<FormState>;
  children?: ReactNode;
  submit: string;
  className?: string;
  confirm?: string;
  buttonClass?: string;
  resetOnSuccess?: boolean;
  inline?: boolean;
  pendingLabel?: string;
}) {
  const [st, formAction, pending] = useActionState<Tracked, FormData>(async (prev, data) => {
    const res = await action(prev.res, data);
    const v = prev.v + 1;
    return { res, v, okV: res?.ok ? v : prev.okV };
  }, { res: undefined, v: 0, okV: 0 });
  const state = st.res;
  const fe = state?.fieldErrors ? Object.values(state.fieldErrors) : [];

  const messages = (
    <>
      {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
      {fe.length ? <Notice tone="error">{fe.map((m, i) => <span key={i} className="block">{m}</span>)}</Notice> : null}
      {state?.ok ? <Notice tone="ok">{state.ok}{state.secret ? <Secret value={state.secret} /> : null}</Notice> : null}
    </>
  );

  return (
    <form
      key={resetOnSuccess ? st.okV : undefined}
      className={inline ? "inline" : className}
      onSubmit={(e) => {
        e.preventDefault();
        if (confirm && !window.confirm(confirm)) return;
        const data = new FormData(e.currentTarget);
        startTransition(() => formAction(data));
      }}
    >
      {inline ? null : <div className="col-span-full empty:hidden">{messages}</div>}
      {children}
      <div className={inline ? "inline" : "flex items-end"}>
        <button className={buttonClass} disabled={pending}>{pending ? pendingLabel : submit}</button>
      </div>
      {inline ? <div className="max-w-xs whitespace-normal text-left text-sm empty:hidden">{messages}</div> : null}
    </form>
  );
}

export function Secret({ value }: { value: string }) {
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
