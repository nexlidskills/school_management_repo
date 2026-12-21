"use client";

import { useState } from "react";
import { ActionForm } from "@/components/action-form";
import { Field, SelectField } from "@/components/ui";
import { recordExpense } from "@/app/actions/expenses";

type Opt = { value: string | number; label: string };

export function ExpenseForm({ today, categories, methods }: { today: string; categories: Opt[]; methods: Opt[] }) {
  const [paid, setPaid] = useState(true);
  return (
    <ActionForm action={recordExpense} submit="Record expense" className="grid gap-4 sm:grid-cols-2">
      <SelectField label="Category" name="category_id" options={[{ value: "", label: "Choose…" }, ...categories]} />
      <Field label="Date" name="spent_on" type="date" required defaultValue={today} />
      <div className="sm:col-span-2"><Field label="Description" name="description" required placeholder="e.g. Diesel for the generator (400 litres)" /></div>
      <Field label="Paid to" name="payee" placeholder="e.g. Total Energies, Ikeja" />
      <Field label="Amount (₦)" name="amount" required inputMode="numeric" placeholder="e.g. 520,000" />
      <label className="flex min-h-[42px] items-center gap-2 text-sm sm:col-span-2">
        <input type="checkbox" name="paid" checked={paid} onChange={(e) => setPaid(e.target.checked)} className="size-4 accent-[#0b5d63]" />
        Already paid (untick for a supplier&apos;s bill still to pay)
      </label>
      {paid ? (
        <>
          <SelectField label="How it was paid" name="method" options={methods} />
          <Field label="Reference" name="reference" placeholder="Transfer, POS or cheque number" hint="Required except for cash" />
        </>
      ) : null}
    </ActionForm>
  );
}
