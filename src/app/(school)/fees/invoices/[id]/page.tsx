import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { contextOf } from "@/lib/auth/session";
import { one, withContext } from "@/lib/db";
import { sql } from "drizzle-orm";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";
import { earlierArrears, invoiceAllocations, invoiceById, invoiceLines } from "@/lib/finance";
import { METHOD_LABELS } from "@/lib/money";
import { ActionForm } from "@/components/action-form";
import { Field, Notice, PageHeader, Section, formatDate, formatDateTime } from "@/components/ui";
import { addInvoiceLine, applyCredit, cancelInvoice } from "@/app/actions/finance";
import { BackLink, InvoiceChip, Money, PaymentChip, feesOrParentUser } from "../../ui";

export const metadata: Metadata = { title: "Bill" };

const DONE: Record<string, string> = {
  issued: "Bill issued.",
  cancelled: "Bill cancelled. It stays on record, marked cancelled, and no longer counts towards the balance.",
};

export default async function InvoicePage({ params, searchParams }: PageProps<"/fees/invoices/[id]">) {
  const me = await feesOrParentUser();
  const id = parseId((await params).id);
  if (!id) notFound();
  const sp = await searchParams;
  const staff = roleCan(me.membership.role, "finance.view");
  const isAdmin = roleCan(me.membership.role, "finance.approve");

  const data = await withContext(contextOf(me), async (tx) => {
    const inv = await invoiceById(tx, id);
    if (!inv) return null;
    // One connection per request: queries run one after another.
    const lines = await invoiceLines(tx, id);
    const allocs = await invoiceAllocations(tx, id);
    const credit = staff ? await one<{ n: number }>(tx, sql`select app.account_credit(${inv.student_id}) as n`) : undefined;
    const arrears = inv.status === "issued" ? await earlierArrears(tx, inv) : { owing: 0, bills: [] };
    return { inv, lines, allocs, credit: Number(credit?.n ?? 0), arrears };
  });
  if (!data) notFound();
  const { inv, lines, allocs, credit, arrears } = data;
  const balance = Number(inv.total_kobo) - Number(inv.paid_kobo);
  const open = inv.status === "issued";
  const done = typeof sp.done === "string" ? DONE[sp.done] : null;

  return (
    <>
      <BackLink href={staff ? `/fees/accounts/${inv.student_id}` : "/dashboard#children"}>{staff ? `${inv.family ?? inv.student} account` : "My children"}</BackLink>
      <PageHeader title={`Bill ${inv.invoice_no}`}
        intro={<>{inv.title} · {inv.student} ({inv.admission_no}){inv.class_label ? `, ${inv.class_label}` : ""}</>}
        actions={<a className="btn btn-ghost" href={`/fees/invoices/${inv.id}/pdf`}>Download PDF</a>} />
      {done ? <Notice tone="ok">{done}</Notice> : null}
      {inv.status === "cancelled" ? (
        <Notice tone="error">Cancelled by {inv.cancelled_by_name} on {formatDateTime(inv.cancelled_at)}: {inv.cancel_reason}</Notice>
      ) : null}

      <div className="mb-6 grid gap-3 text-sm sm:grid-cols-4">
        <div><div className="text-muted">Status</div><InvoiceChip i={inv} /></div>
        <div><div className="text-muted">Issued</div>{formatDate(inv.issued_on)} by {inv.issued_by_name || "—"}</div>
        <div><div className="text-muted">Due</div>{formatDate(inv.due_on)}</div>
        <div><div className="text-muted">Term</div>{inv.term_name}, {inv.session}</div>
      </div>

      <Section title="What the bill is for">
        <div className="tbl-wrap">
          <table className="tbl">
            <tbody>
              {lines.map((l) => (
                <tr key={l.id}>
                  <td>{l.description}{l.kind === "charge" || l.kind === "credit" ? <span className="block text-xs text-muted">Added by {l.added_by_name}, {formatDateTime(l.created_at)}</span> : null}</td>
                  <td className="text-right"><Money k={l.amount_kobo} muted={Number(l.amount_kobo) < 0} /></td>
                </tr>
              ))}
              <tr><td className="font-semibold">Total</td><td className="text-right"><Money k={inv.total_kobo} strong /></td></tr>
              <tr><td>Paid</td><td className="text-right"><Money k={inv.paid_kobo} /></td></tr>
              <tr><td className="font-semibold">Balance</td><td className="text-right text-lg"><Money k={open ? balance : 0} strong /></td></tr>
              {arrears.owing > 0 ? (
                <>
                  <tr><td>Arrears: earlier bills still owing<span className="block text-xs text-muted">{arrears.bills.join(", ")} (they stay on those bills)</span></td>
                    <td className="text-right"><Money k={arrears.owing} /></td></tr>
                  <tr><td className="font-semibold">Total owed now</td><td className="text-right"><Money k={balance + arrears.owing} strong /></td></tr>
                </>
              ) : null}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Payments against this bill">
        {allocs.length ? (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>Receipt</th><th>Received</th><th>Method</th><th className="text-right">Amount</th><th></th></tr></thead>
              <tbody>
                {allocs.map((a) => (
                  <tr key={a.id} className={a.payment_status === "reversed" ? "text-muted line-through" : ""}>
                    <td><Link className="underline" href={`/fees/payments/${a.payment_id}`}>{a.receipt_no}</Link>{a.from_credit ? <span className="block text-xs text-muted no-underline">from credit, {formatDate(a.created_at)}</span> : null}</td>
                    <td>{formatDate(a.received_on)}</td>
                    <td>{METHOD_LABELS[a.method]}</td>
                    <td className="text-right"><Money k={a.amount_kobo} /></td>
                    <td>{a.payment_status === "reversed" ? <PaymentChip status="reversed" /> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="text-muted">Nothing paid yet.</p>}
      </Section>

      {staff && open ? (
        <Section title="Actions">
          <div className="grid gap-6 lg:grid-cols-2">
            {balance > 0 ? (
              <div>
                <h3 className="mb-2 font-semibold">Receive money</h3>
                <p className="mb-3 text-sm text-muted">Record a payment for the {inv.family ?? inv.student} account; you can put it against this bill.</p>
                <Link className="btn" href={`/fees/payments/new?student=${inv.student_id}`}>Record a payment</Link>
                {credit > 0 ? (
                  <div className="mt-5">
                    <h3 className="mb-1 font-semibold">Use credit</h3>
                    <p className="mb-2 text-sm text-muted">The account has <Money k={credit} strong /> of credit (money paid but not yet put against a bill).</p>
                    <ActionForm action={applyCredit} submit="Use credit" className="flex flex-wrap items-end gap-3">
                      <input type="hidden" name="invoice_id" value={inv.id} />
                      <Field label="Amount (leave empty for as much as needed)" name="credit_amount" inputMode="numeric" />
                    </ActionForm>
                  </div>
                ) : null}
              </div>
            ) : null}
            <div>
              <h3 className="mb-2 font-semibold">Add a charge{isAdmin ? " or a credit" : ""}</h3>
              <p className="mb-3 text-sm text-muted">For example a replacement uniform. {isAdmin ? "A credit reduces the bill (for example an agreed correction); it cannot take the bill below what is already paid." : "Only an administrator can reduce a bill."}</p>
              <ActionForm action={addInvoiceLine} submit="Add" className="grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="invoice_id" value={inv.id} />
                <Field label="Description" name="description" required />
                <Field label="Amount (₦)" name="amount" required inputMode="numeric" />
                {isAdmin ? (
                  <div>
                    <label htmlFor="f-kind" className="label">Type</label>
                    <select id="f-kind" name="kind" className="input"><option value="charge">Charge (adds to the bill)</option><option value="credit">Credit (reduces the bill)</option></select>
                  </div>
                ) : null}
              </ActionForm>
            </div>
            {isAdmin && Number(inv.paid_kobo) === 0 ? (
              <div>
                <h3 className="mb-2 font-semibold">Cancel the bill</h3>
                <p className="mb-3 text-sm text-muted">The bill stays on record, marked cancelled. A cancelled term bill can be issued again.</p>
                <ActionForm action={cancelInvoice} submit="Cancel bill" buttonClass="btn btn-danger" className="grid gap-3"
                  confirm={`Cancel bill ${inv.invoice_no}? This cannot be undone.`}>
                  <input type="hidden" name="invoice_id" value={inv.id} />
                  <Field label="Reason" name="reason" required />
                </ActionForm>
              </div>
            ) : null}
          </div>
        </Section>
      ) : null}
    </>
  );
}
