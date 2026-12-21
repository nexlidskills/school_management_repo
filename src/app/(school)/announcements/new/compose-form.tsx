"use client";

import { useState } from "react";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/ui";
import { saveAnnouncement } from "@/app/actions/messaging";

type Option = { id: number; label: string };

export type Draft = {
  id: number; title: string; body: string; audience: string; channels: string[]; arms: number[]; students: number[];
};

const AUDIENCES: [string, string][] = [
  ["everyone", "Everyone (parents and staff)"],
  ["all_parents", "All parents"],
  ["all_staff", "All staff"],
  ["classes", "Parents of chosen classes"],
  ["students", "Parents of chosen students"],
];

const OUTSIDE: [string, string][] = [["email", "Email"], ["sms", "SMS"], ["whatsapp", "WhatsApp"]];

/** Writes or edits a draft. Teachers can only pick their own classes. */
export function ComposeForm({ admin, arms, students, draft, connected }: {
  admin: boolean; arms: (Option & { students?: number })[]; students: Option[]; draft?: Draft; connected: string[];
}) {
  const [audience, setAudience] = useState(draft?.audience ?? (admin ? "all_parents" : "classes"));

  return (
    <ActionForm action={saveAnnouncement} submit={draft ? "Save draft" : "Save as draft"} className="grid gap-5" resetOnSuccess={false}>
      {draft ? <input type="hidden" name="id" value={draft.id} /> : null}
      <Field label="Title" name="title" required defaultValue={draft?.title} placeholder="e.g. Mid-term break" />
      <div>
        <label htmlFor="f-body" className="label">Message</label>
        <textarea id="f-body" name="body" required rows={8} defaultValue={draft?.body} className="input min-h-0 py-2" maxLength={5000} />
      </div>

      {admin ? (
        <fieldset>
          <legend className="label">Who is it for?</legend>
          <div className="grid gap-1 sm:grid-cols-2">
            {AUDIENCES.map(([v, l]) => (
              <label key={v} className="flex min-h-[38px] items-center gap-2 text-sm">
                <input type="radio" name="audience" value={v} checked={audience === v} onChange={() => setAudience(v)} className="size-4 accent-[#0b5d63]" />
                {l}
              </label>
            ))}
          </div>
        </fieldset>
      ) : <input type="hidden" name="audience" value="classes" />}

      {audience === "classes" ? (
        <fieldset>
          <legend className="label">{admin ? "Classes" : "Your classes"}</legend>
          {arms.length ? (
            <div className="grid gap-1 sm:grid-cols-3 lg:grid-cols-4">
              {arms.map((a) => (
                <label key={a.id} className="flex min-h-[38px] items-center gap-2 text-sm">
                  <input type="checkbox" name="arm" value={a.id} defaultChecked={draft?.arms.includes(a.id) ?? arms.length === 1}
                    className="size-4 accent-[#0b5d63]" />
                  {a.label}{a.students !== undefined ? <span className="text-muted">({a.students})</span> : null}
                </label>
              ))}
            </div>
          ) : <p className="text-sm text-muted">You are not class teacher of any class this session, so you cannot send announcements.</p>}
          <p className="mt-1 text-xs text-muted">It goes to the parents and guardians, with a sign-in, of the students now in these classes.</p>
        </fieldset>
      ) : null}

      {audience === "students" ? (
        <div>
          <label htmlFor="f-student" className="label">Students</label>
          <select id="f-student" name="student" multiple size={8} defaultValue={draft?.students.map(String)} className="input h-auto py-1">
            {students.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          <p className="mt-1 text-xs text-muted">Hold Ctrl (or ⌘) to choose more than one. It goes to their parents and guardians.</p>
        </div>
      ) : null}

      <fieldset>
        <legend className="label">How to send it</legend>
        <label className="flex min-h-[38px] items-center gap-2 text-sm">
          <input type="checkbox" checked disabled className="size-4" /> In the app (always)
        </label>
        {OUTSIDE.map(([v, l]) => (
          <label key={v} className="flex min-h-[38px] items-center gap-2 text-sm">
            <input type="checkbox" name={`ch_${v}`} defaultChecked={draft?.channels.includes(v)} className="size-4 accent-[#0b5d63]" />
            {l}
            {connected.includes(v) ? null : <span className="text-xs text-muted">no {l === "Email" ? "email" : l} provider connected yet: it will be recorded as not sent</span>}
          </label>
        ))}
      </fieldset>
    </ActionForm>
  );
}
