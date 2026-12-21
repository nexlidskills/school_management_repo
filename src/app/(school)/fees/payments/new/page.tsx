import type { Metadata } from "next";
import Link from "next/link";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { accountFor, accountInvoices, findStudents } from "@/lib/finance";
import { METHOD_LABELS } from "@/lib/money";
import { todayLagos } from "@/lib/school";
import { ActionForm } from "@/components/action-form";
import { Empty, Field, Notice, PageHeader, Section, SelectField, TextArea, formatDate } from "@/components/ui";
import { recordPayment } from "@/app/actions/finance";
import { BackLink, FeesTabs, InvoiceChip, Money, feesUser } from "../../ui";

export const metadata: Metadata = { title: "Record a payment" };

export default async function NewPaymentPage({ searchParams }: PageProps<"/fees/payments/new">) {
  const me = await feesUser();
  const sp = await searchParams;
  const studentId = parseId(sp.student);
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";

  const data = await withContext(contextOf(me), async (tx) => {
    const found = q.length >= 2 ? await findStudents(tx, q) : [];
    if (!studentId) return { found, account: null, open: [] };
    const account = await accountFor(tx, studentId);
    const open = account ? (await accountInvoices(tx, studentId)).filter((i) => i.status === "issued" && Number(i.paid_kobo) < Number(i.total_kobo)) : [];
    return { found, account, open: open.reverse() };
  });
  const { found, account, open } = data;

  return (
    <>
      <BackLink href="/fees/payments">Payments</BackLink>
      <PageHeader title="Record a payment" intro="Find the student, then enter what was received. A receipt number is given when you save." />
      <FeesTabs current="/fees/payments" role={me.membership.role} />

      <form method="get" className="mb-6 flex flex-wrap items-end gap-3">
        <div className="min-w-64 flex-1 sm:flex-none">
          <label htmlFor="q" className="label">Student, family or admission number</label>
          <input id="q" name="q" defaultValue={q} className="input" placeholder="e.g. Eze, GMS/2024/0011" autoFocus={!account} />
        </div>
        <button className="btn btn-ghost">Find</button>
      </form>

      {q && !account ? (
        found.length ? (
          <ul className="mb-6 divide-y divide-rule border-y border-rule">
            {found.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><b>{s.name}</b> <span className="text-sm text-muted">{s.admission_no} · {s.class_label ?? (s.status === "active" ? "no class" : s.status)}{s.family ? ` · ${s.family}` : ""}</span></span>
                <Link className="btn btn-sm" href={`/fees/payments/new?student=${s.id}`}>Choose</Link>
              </li>
            ))}
          </ul>
        ) : <Empty>No student matches “{q}”.</Empty>
      ) : null}

      {studentId && !account ? <Notice tone="error">Student not found.</Notice> : null}

      {account ? (
        <>
          <Section title={`${account.name} account`} aside={<Link className="text-sm text-teal underline" href={`/fees/accounts/${account.key}`}>Statement</Link>}>
            <p className="mb-3 text-sm">
              {account.students.map((s) => `${s.name}${s.class_label ? ` (${s.class_label})` : ""}`).join(", ")}.
              {" "}Balance owed <Money k={account.balance} strong />{account.credit ? <>; credit <Money k={account.credit} strong /></> : null}.
            </p>
          </Section>

          <ActionForm action={recordPayment} submit="Save payment and issue receipt" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" resetOnSuccess={false}>
            <input type="hidden" name="student_id" value={account.key} />
            <Field label="Amount received (₦)" name="amount" required inputMode="numeric" placeholder="e.g. 150,000" />
            <Field label="Date received" name="received_on" type="date" required defaultValue={todayLagos()} />
            <SelectField label="Method" name="method" defaultValue="bank_transfer" options={Object.entries(METHOD_LABELS).map(([value, label]) => ({ value, label }))} />
            <Field label="Reference" name="reference" hint="Bank transfer, POS or cheque reference. Not needed for cash." />
            <Field label="Paid by" name="payer_name" required placeholder="e.g. Mrs. Ada Okoro" />
            <TextArea label="Note" name="note" rows={2} />

            <div className="col-span-full">
              <h3 className="mb-1 font-semibold">Put it against</h3>
              {open.length ? (
                <>
                  <p className="mb-2 text-sm text-muted">Leave every box empty to pay the oldest bills first. Anything not put against a bill stays on the account as credit.</p>
                  <div className="tbl-wrap">
                    <table className="tbl">
                      <thead><tr><th>Bill</th><th>For</th><th>Due</th><th className="text-right">Balance</th><th>Status</th><th className="text-right">Amount (₦)</th></tr></thead>
                      <tbody>
                        {open.map((i) => (
                          <tr key={i.id}>
                            <td className="whitespace-nowrap"><Link className="underline" href={`/fees/invoices/${i.id}`}>{i.invoice_no}</Link></td>
                            <td>{i.student}<span className="block text-xs text-muted">{i.title}</span></td>
                            <td className="whitespace-nowrap">{formatDate(i.due_on)}</td>
                            <td className="text-right"><Money k={Number(i.total_kobo) - Number(i.paid_kobo)} strong /></td>
                            <td><InvoiceChip i={i} /></td>
                            <td className="text-right">
                              <label className="sr-only" htmlFor={`alloc_${i.id}`}>Amount for {i.invoice_no}</label>
                              <input id={`alloc_${i.id}`} name={`alloc_${i.id}`} inputMode="numeric" className="input text-right" style={{ width: "9rem" }} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : <p className="text-sm text-muted">This account has no unpaid bills. The payment will be kept as credit for the next bill.</p>}
            </div>
          </ActionForm>
        </>
      ) : null}
    </>
  );
}
