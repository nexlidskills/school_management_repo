import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";
import { expenseById, receipts } from "@/lib/expenses";
import { METHOD_LABELS } from "@/lib/money";
import { ActionForm } from "@/components/action-form";
import { Field, Notice, PageHeader, Section, SelectField, formatDate, formatDateTime } from "@/components/ui";
import { markExpensePaid, uploadReceipt, voidExpense } from "@/app/actions/expenses";
import { BackLink, Money } from "../../fees/ui";
import { ExpenseChip, expensesUser, lagosToday } from "../ui";

export const metadata: Metadata = { title: "Expense" };

const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export default async function ExpensePage({ params, searchParams }: PageProps<"/expenses/[id]">) {
  const me = await expensesUser();
  const id = parseId((await params).id);
  if (!id) notFound();
  const sp = await searchParams;
  const data = await withContext(contextOf(me), async (tx) => {
    const e = await expenseById(tx, id);
    return e ? { e, files: await receipts(tx, id) } : null;
  });
  if (!data) notFound();
  const { e, files } = data;
  const canVoid = roleCan(me.membership.role, "expenses.void");
  const done = ({
    recorded: "Expense recorded. Attach the receipt or invoice below.",
    paid: "Recorded as paid.",
    voided: "Voided. It no longer counts in totals; the record is kept.",
  } as Record<string, string>)[String(sp.done)];

  return (
    <>
      <BackLink href="/expenses">Expenses</BackLink>
      <PageHeader title={e.description} intro={`${e.expense_no} · ${e.category}`} actions={<ExpenseChip e={e} />} />
      {done ? <Notice tone="ok">{done}</Notice> : null}
      {e.status === "voided" ? <Notice tone="warn">Voided by {e.voided_by_name} on {formatDateTime(e.voided_at)}: {e.void_reason}</Notice> : null}

      <Section title="Details">
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
          <dt className="text-muted">Amount</dt><dd className="text-lg font-bold"><Money k={e.amount_kobo} /></dd>
          <dt className="text-muted">Date</dt><dd>{formatDate(e.spent_on)}</dd>
          <dt className="text-muted">Paid to</dt><dd>{e.payee || "—"}</dd>
          <dt className="text-muted">Payment</dt>
          <dd>{e.payment_status === "paid" ? `Paid ${formatDate(e.paid_on)} by ${METHOD_LABELS[e.method ?? ""] ?? e.method}${e.reference ? ` (${e.reference})` : ""}` : "Not yet paid"}</dd>
          {e.source === "payroll" ? (<><dt className="text-muted">From payroll</dt><dd><Link href={`/payroll/runs/${e.payroll_run_id}`} className="text-teal underline">{e.run_no}</Link></dd></>) : null}
          <dt className="text-muted">Recorded</dt><dd>{e.recorded_by_name}, {formatDateTime(e.created_at)}</dd>
        </dl>
      </Section>

      <Section title={`Receipts (${files.length})`}>
        {files.length ? (
          <ul className="mb-4 divide-y divide-rule text-sm">
            {files.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <a href={`/expenses/${e.id}/receipts/${f.id}`} className="font-semibold text-teal underline" target="_blank" rel="noopener">{f.file_name}</a>
                <span className="text-muted">{kb(f.size_bytes)} · {f.uploaded_by_name}, {formatDateTime(f.created_at)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="mb-3 text-sm text-muted">No receipt attached yet.</p>}
        {e.status === "valid" ? (
          <ActionForm action={uploadReceipt} submit="Attach" className="grid max-w-xl gap-3 sm:grid-cols-[1fr_auto]">
            <input type="hidden" name="id" value={e.id} />
            <div>
              <label htmlFor="f-file" className="label">Receipt or invoice</label>
              <input id="f-file" name="file" type="file" required accept="application/pdf,image/jpeg,image/png,image/webp" className="input py-2" />
              <p className="mt-1 text-xs text-muted">PDF, JPEG, PNG or WebP, up to 2 MB. Files cannot be removed once attached.</p>
            </div>
          </ActionForm>
        ) : null}
      </Section>

      {e.status === "valid" && e.payment_status === "unpaid" ? (
        <Section title="Record the payment">
          <ActionForm action={markExpensePaid} submit="Record as paid">
            <input type="hidden" name="id" value={e.id} />
            <Field label="Date paid" name="paid_on" type="date" required defaultValue={lagosToday()} />
            <SelectField label="How" name="method" options={Object.entries(METHOD_LABELS).map(([value, label]) => ({ value, label }))} />
            <Field label="Reference" name="reference" hint="Required except for cash" />
          </ActionForm>
        </Section>
      ) : null}

      {e.status === "valid" && e.source === "manual" ? (
        canVoid ? (
          <Section title="Void">
            <p className="mb-3 text-sm text-muted">Void an expense entered wrongly (for example twice, or with the wrong amount). It stays on record, no longer counts, and can be recorded again correctly.</p>
            <ActionForm action={voidExpense} submit="Void expense" buttonClass="btn btn-danger" className="grid max-w-xl gap-3 sm:grid-cols-[1fr_auto]" confirm="Void this expense?">
              <input type="hidden" name="id" value={e.id} />
              <Field label="Reason" name="reason" required placeholder="e.g. Entered twice; see GMS/EXP/2026/000011" />
            </ActionForm>
          </Section>
        ) : <p className="text-sm text-muted">If this expense is wrong, ask an administrator to void it.</p>
      ) : null}
    </>
  );
}
