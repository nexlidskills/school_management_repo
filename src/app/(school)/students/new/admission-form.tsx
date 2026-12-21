"use client";

import { startTransition, useActionState, useState } from "react";
import Link from "next/link";
import { admitStudent } from "@/app/actions/students";
import type { FormState } from "@/app/actions/auth";
import { Secret } from "@/components/action-form";
import { Field, Notice, SelectField, TextArea, Check } from "@/components/ui";
import { BLOOD_GROUPS, GENOTYPES, RELATIONSHIPS, cap } from "@/lib/school";

type Opt = { value: string | number; label: string };

export function AdmissionForm({ session, today, arms, guardians }: { session: string; today: string; arms: Opt[]; guardians: Opt[] }) {
  const [state, action, pending] = useActionState<FormState, FormData>(admitStudent, undefined);
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [round, setRound] = useState(0);
  const [dismissed, setDismissed] = useState<FormState>(undefined);
  const fe = state?.fieldErrors ?? {};

  if (state?.ok && state.id && state !== dismissed) {
    return (
      <div>
        <Notice tone="ok">{state.ok}{state.secret ? <Secret value={state.secret} /> : null}</Notice>
        <div className="flex flex-wrap gap-2">
          <Link href={`/students/${state.id}`} className="btn">Open the student&apos;s profile</Link>
          <button type="button" className="btn btn-ghost" onClick={() => { setDismissed(state); setRound(round + 1); }}>
            Admit another student
          </button>
        </div>
      </div>
    );
  }

  return (
    <form key={round} onSubmit={(e) => { e.preventDefault(); const d = new FormData(e.currentTarget); startTransition(() => action(d)); }}
      className="grid gap-8">
      {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
      {Object.keys(fe).length ? <Notice tone="error">{Object.values(fe).map((m, i) => <span key={i} className="block">{m}</span>)}</Notice> : null}

      <fieldset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <legend className="mb-3 font-serif text-xl">Student</legend>
        <Field label="First name" name="first_name" required error={fe.first_name} />
        <Field label="Middle name" name="middle_name" />
        <Field label="Surname" name="last_name" required error={fe.last_name} />
        <SelectField label="Gender" name="gender" options={[{ value: "", label: "Choose…" }, { value: "female", label: "Female" }, { value: "male", label: "Male" }]} error={fe.gender} />
        <Field label="Date of birth" name="date_of_birth" type="date" required error={fe.date_of_birth} />
        <Field label="Address" name="address" />
        <Field label="State of origin" name="state_of_origin" />
        <Field label="LGA" name="lga" />
        <Field label="Religion" name="religion" />
        <SelectField label="Blood group (optional)" name="blood_group" required={false} options={[{ value: "", label: "Not known" }, ...BLOOD_GROUPS.map((b) => ({ value: b, label: b }))]} />
        <SelectField label="Genotype (optional)" name="genotype" required={false} options={[{ value: "", label: "Not known" }, ...GENOTYPES.map((b) => ({ value: b, label: b }))]} />
        <TextArea label="Allergies or medical notes" name="medical_notes" rows={2} />
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <legend className="mb-3 font-serif text-xl">Admission</legend>
        <SelectField label={`Class (session ${session})`} name="arm_id" options={[{ value: "", label: "Choose…" }, ...arms]} error={fe.arm_id} />
        <Field label="Admission date" name="admitted_on" type="date" defaultValue={today} required error={fe.admitted_on} />
        <Field label="Admission number" name="admission_no" hint="Leave empty to issue the next number automatically." />
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <legend className="mb-3 font-serif text-xl">Parent or guardian</legend>
        <div className="col-span-full flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2"><input type="radio" name="guardian_mode" value="new" checked={mode === "new"} onChange={() => setMode("new")} /> New family</label>
          <label className="flex items-center gap-2"><input type="radio" name="guardian_mode" value="existing" checked={mode === "existing"} onChange={() => setMode("existing")} disabled={!guardians.length} /> Sibling of a current student (existing parent)</label>
        </div>
        {mode === "existing" ? (
          <>
            <div className="sm:col-span-2"><SelectField label="Parent or guardian" name="existing_guardian_id" options={[{ value: "", label: "Choose…" }, ...guardians]} error={fe.existing_guardian_id} /></div>
            <SelectField label="Relationship to the student" name="guardian_relationship" options={RELATIONSHIPS.map((r) => ({ value: r, label: cap(r) }))} />
          </>
        ) : (
          <>
            <Field label="Full name" name="guardian_name" required placeholder="e.g. Mrs. Ada Okoro" error={fe.guardian_name} />
            <SelectField label="Relationship to the student" name="guardian_relationship" options={RELATIONSHIPS.map((r) => ({ value: r, label: cap(r) }))} />
            <Field label="Phone number" name="guardian_phone" inputMode="tel" placeholder="0803 555 0111" error={fe.guardian_phone} />
            <Field label="Email address" name="guardian_email" type="email" inputMode="email" />
            <Field label="Occupation" name="guardian_occupation" />
            <Check label="Give this parent a parent-portal sign-in" name="portal_access" />
          </>
        )}
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <legend className="mb-3 font-serif text-xl">Emergency contact and previous school (optional)</legend>
        <Field label="Emergency contact name" name="ec_name" />
        <Field label="Relationship" name="ec_relationship" placeholder="e.g. Aunt" />
        <Field label="Emergency phone" name="ec_phone" inputMode="tel" error={fe.ec_phone} />
        <Field label="Previous school" name="prev_school" />
        <Field label="Last class there" name="prev_class" />
        <Field label="Reason for leaving" name="prev_reason" />
      </fieldset>

      <div><button className="btn" disabled={pending}>{pending ? "Admitting…" : "Admit student"}</button></div>
    </form>
  );
}
