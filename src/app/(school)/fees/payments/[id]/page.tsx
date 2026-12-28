import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";
import { accountFor, paymentAllocations, paymentById, reversals } from "@/lib/finance";
import { METHOD_LABELS } from "@/lib/money";
import { ActionForm } from "@/components/action-form";
import { Field, Notice, PageHeader, Section, formatDate, formatDateTime } from "@/components/ui";
import { decideReversal, requestReversal } from "@/app/actions/finance";
import { BackLink, Money, PaymentChip, feesOrParentUser } from "../../ui";

export const metadata: Metadata = { title: "Receipt" };

const DONE: Record<string, string> = {
  recorded: "Payment recorded and receipt issued.",
  requested: "Reversal requested. An administrator other than you must approve it; until then the payment stands.",
  reversed: "Reversal approved. The payment is marked reversed and the bills it paid are owing again.",
  kept: "Reversal rejected. The payment stands.",
};

export default async function PaymentPage({ params, searchParams }: PageProps<"/fees/payments/[id]">) {
  const me = await feesOrParentUser();
  const id = parseId((await params).id);
  if (!id) notFound();
  const sp = await searchParams;
  const staff = roleCan(me.membership.role, "finance.view");
  const canRequest = roleCan(me.membership.role, "payments.reverse.request");
  const canDecide = roleCan(me.membership.role, "payments.reverse.approve");

  const data = await withContext(contextOf(me), async (tx) => {
    const p = await paymentById(tx, id);
    if (!p) return null;
    const allocs = await paymentAllocations(tx, id);
    const revs = staff ? await reversals(tx, { paymentId: id }) : [];
    const account = await accountFor(tx, Number(p.student_id));
    return { p, allocs, revs, account };
  });
  if (!data) notFound();
  const { p, allocs, revs, account } = data;
  const unused = p.status === "valid" ? Number(p.amount_kobo) - Number(p.allocated) : 0;
  const pending = revs.find((r) => r.status === "pending");
  const done = typeof sp.done === "string" ? DONE[sp.done] : null;

  return (
    <>
      <BackLink href={staff ? "/fees/payments" : "/dashboard#children"}>{staff ? "Payments" : "My children"}</BackLink>
      <PageHeader title={`Receipt ${p.receipt_no}`} intro={<>{p.family ?? p.student} account</>}
        actions={<a className="btn btn-ghost" href={`/fees/payments/${p.id}/pdf`}>Download receipt (PDF)</a>} />
      {done ? <Notice tone="ok">{done}</Notice> : null}
      {p.status === "reversed" ? <Notice tone="error">This payment was reversed on {formatDateTime(p.reversed_at)}. It no longer counts towards any bill.</Notice> : null}

      <div className="mb-6 grid gap-3 text-sm sm:grid-cols-3">
        <div><div className="text-muted">Amount</div><div className="text-2xl font-bold"><Money k={p.amount_kobo} /></div></div>
        <div><div className="text-muted">Received</div>{formatDate(p.received_on)}</div>
        <div><div className="text-muted">Status</div><PaymentChip status={p.status} pending={!!pending} /></div>
        <div><div className="text-muted">Method</div>{METHOD_LABELS[p.method]}{p.reference ? ` · ${p.reference}` : ""}</div>
        <div><div className="text-muted">Paid by</div>{p.payer_name}</div>
        <div><div className="text-muted">Recorded by</div>{p.recorded_by_name}, {formatDateTime(p.created_at)}</div>
        {p.note ? <div className="sm:col-span-3"><div className="text-muted">Note</div>{p.note}</div> : null}
      </div>

      <Section title="What it paid for">
        {allocs.length ? (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>Bill</th><th>Student</th><th className="hidden sm:table-cell">For</th><th className="text-right">Amount</th><th className="text-right">Still to pay on the bill</th></tr></thead>
              <tbody>
                {allocs.map((a) => (
                  <tr key={a.id}>
                    <td><Link className="underline" href={`/fees/invoices/${a.invoice_id}`}>{a.invoice_no}</Link><span className="block text-xs text-muted sm:hidden">{a.title}</span>{a.from_credit ? <span className="block text-xs text-muted">credit used {formatDate(a.created_at)}</span> : null}</td>
                    <td>{a.student}{a.class_label ? <span className="block text-xs text-muted">{a.class_label}</span> : null}</td>
                    <td className="hidden sm:table-cell">{a.title}</td>
                    <td className="text-right"><Money k={a.amount_kobo} /></td>
                    <td className="text-right">{a.bill_status === "issued" ? <Money k={Number(a.bill_total) - Number(a.bill_paid)} /> : <span className="text-muted">cancelled</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="text-muted">Not put against any bill.</p>}
        {unused > 0 ? <p className="mt-2 text-sm"><Money k={unused} strong /> is kept on the account as credit for future bills.</p> : null}
      </Section>

      {account ? (
        <Section title="The account today" aside={<Link href={`/fees/accounts/${account.key}`} className="text-sm text-teal underline">Full statement</Link>}>
          <div className="grid gap-3 text-sm sm:grid-cols-4">
            <div><div className="text-muted">Billed</div><Money k={account.billed} /></div>
            <div><div className="text-muted">Paid</div><Money k={account.paid} /></div>
            <div><div className="text-muted">Balance owed</div><Money k={account.balance} strong /></div>
            <div><div className="text-muted">Credit</div><Money k={account.credit} /></div>
          </div>
          <p className="mt-2 text-xs text-muted">For {account.students.map((s) => s.name).join(", ")}. These figures include every bill and payment up to now, not only this receipt.</p>
        </Section>
      ) : null}

      {staff ? (
        <Section title="Reversal">
          {revs.map((r) => (
            <div key={r.id} className="mb-3 rounded-lg bg-soft p-3 text-sm">
              <p><b>{r.requested_by_name}</b> asked for a reversal on {formatDateTime(r.requested_at)}: {r.reason}</p>
              {r.status === "pending" ? <p className="mt-1 text-amber">Waiting for an administrator.</p>
                : <p className="mt-1">{r.status === "approved" ? "Approved" : "Rejected"} by <b>{r.decided_by_name}</b> on {formatDateTime(r.decided_at)}{r.decision_note ? `: ${r.decision_note}` : ""}.</p>}
            </div>
          ))}
          {pending && canDecide ? (
            pending.requested_by === me.userId ? (
              <Notice tone="warn">You asked for this reversal, so another administrator must decide it.</Notice>
            ) : (
              <div className="grid gap-4 lg:grid-cols-2">
                <ActionForm action={decideReversal} submit="Approve reversal" buttonClass="btn btn-danger" className="grid gap-3"
                  confirm={`Reverse ${p.receipt_no}? The bills it paid will be owing again. This cannot be undone.`}>
                  <input type="hidden" name="reversal_id" value={pending.id} /><input type="hidden" name="decision" value="approve" />
                  <Field label="Note" name="note" />
                </ActionForm>
                <ActionForm action={decideReversal} submit="Reject" buttonClass="btn btn-ghost" className="grid gap-3">
                  <input type="hidden" name="reversal_id" value={pending.id} /><input type="hidden" name="decision" value="reject" />
                  <Field label="Why it is rejected" name="note" required />
                </ActionForm>
              </div>
            )
          ) : null}
          {p.status === "valid" && !pending && canRequest ? (
            <>
              <p className="mb-2 text-sm text-muted">If this payment was recorded by mistake or did not reach the bank (for example a dishonoured cheque), ask for it to be reversed. An administrator other than you approves it; the receipt stays on record, marked reversed.</p>
              <ActionForm action={requestReversal} submit="Request reversal" buttonClass="btn btn-ghost" className="grid max-w-xl gap-3">
                <input type="hidden" name="payment_id" value={p.id} />
                <Field label="Reason" name="reason" required />
              </ActionForm>
            </>
          ) : null}
          {!revs.length && p.status === "valid" && !canRequest ? <p className="text-muted">No reversal has been requested.</p> : null}
        </Section>
      ) : null}
    </>
  );
}
