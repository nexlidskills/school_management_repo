import type { Metadata } from "next";
import Link from "next/link";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { listPayments, reversals } from "@/lib/finance";
import { METHOD_LABELS } from "@/lib/money";
import { todayLagos } from "@/lib/school";
import { pageFrom, pageInfo } from "@/lib/paging";
import { Pager } from "@/components/pager";
import { Empty, PageHeader, Section, formatDate, formatDateTime } from "@/components/ui";
import { FeesTabs, Money, PaymentChip, feesUser } from "../ui";

export const metadata: Metadata = { title: "Payments" };

const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

export default async function PaymentsPage({ searchParams }: PageProps<"/fees/payments">) {
  const me = await feesUser();
  const sp = await searchParams;
  const today = todayLagos();
  const to = isDay(sp.to) ? sp.to : today;
  const from = isDay(sp.from) ? sp.from : `${Number(today.slice(0, 4)) - (today.slice(5, 7) < "09" ? 1 : 0)}-09-01`;
  const method = typeof sp.method === "string" && sp.method in METHOD_LABELS ? sp.method : null;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 60) : "";

  const page = pageFrom(sp.page);
  const { list, revs } = await withContext(contextOf(me), async (tx) => ({
    list: await listPayments(tx, { from, to, method, q }, page),
    revs: await reversals(tx, {}),
  }));
  const info = pageInfo(list, page);
  const validN = Number(list[0]?.valid_n ?? 0);
  const sum = Number(list[0]?.valid_sum ?? 0);
  const pendingRevs = revs.filter((r) => r.status === "pending");

  return (
    <>
      <PageHeader title="Payments" intro="Money received, with its receipt number. Payments are never edited or deleted; a mistake is put right by a reversal that an administrator approves."
        actions={<Link href="/fees/payments/new" className="btn">Record a payment</Link>} />
      <FeesTabs current="/fees/payments" role={me.membership.role} />

      <form method="get" className="mb-4 flex flex-wrap items-end gap-3">
        <div><label htmlFor="from" className="label">From</label><input id="from" name="from" type="date" defaultValue={from} className="input" /></div>
        <div><label htmlFor="to" className="label">To</label><input id="to" name="to" type="date" defaultValue={to} className="input" /></div>
        <div>
          <label htmlFor="method" className="label">Method</label>
          <select id="method" name="method" defaultValue={method ?? ""} className="input">
            <option value="">All</option>
            {Object.entries(METHOD_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div><label htmlFor="q" className="label">Search</label><input id="q" name="q" defaultValue={q} placeholder="Name, receipt, reference, payer" className="input" /></div>
        <button className="btn btn-ghost">Show</button>
      </form>

      {list.length ? (
        <>
          <p className="mb-2 text-sm text-muted">{validN} valid payment{validN === 1 ? "" : "s"} totalling <Money k={sum} strong />{info.total > validN ? `, plus ${info.total - validN} reversed` : ""}.</p>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>Receipt</th><th>Received</th><th>Account</th><th>Paid by</th><th>Method</th><th className="text-right">Amount</th><th className="text-right">Credit left</th><th></th></tr></thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.id} className={p.status === "reversed" ? "text-muted" : ""}>
                    <td className="whitespace-nowrap"><Link className="font-semibold underline" href={`/fees/payments/${p.id}`}>{p.receipt_no}</Link></td>
                    <td className="whitespace-nowrap">{formatDate(p.received_on)}</td>
                    <td><Link className="underline" href={`/fees/accounts/${p.student_id}`}>{p.family ?? p.student}</Link></td>
                    <td>{p.payer_name}</td>
                    <td className="whitespace-nowrap">{METHOD_LABELS[p.method]}{p.reference ? <span className="block text-xs text-muted">{p.reference}</span> : null}</td>
                    <td className="text-right"><Money k={p.amount_kobo} strong={p.status === "valid"} /></td>
                    <td className="text-right">{p.status === "valid" && Number(p.amount_kobo) > Number(p.allocated) ? <Money k={Number(p.amount_kobo) - Number(p.allocated)} /> : <span className="text-muted">—</span>}</td>
                    <td>{p.status !== "valid" || p.pending_reversal ? <PaymentChip status={p.status} pending={p.pending_reversal} /> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager info={info} path="/fees/payments" params={sp} />
        </>
      ) : <Empty>{page > 1 ? <>Nothing on this page. <Link href="/fees/payments" className="underline">Back to the first page</Link></> : "No payments in this period."}</Empty>}

      <Section title={`Reversals${pendingRevs.length ? ` (${pendingRevs.length} waiting)` : ""}`}>
        <div id="reversals" />
        {revs.length ? (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>Receipt</th><th className="text-right">Amount</th><th>Reason</th><th>Asked by</th><th>Decision</th></tr></thead>
              <tbody>
                {revs.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap"><Link className="underline" href={`/fees/payments/${r.payment_id}`}>{r.receipt_no}</Link><span className="block text-xs text-muted">{r.student}</span></td>
                    <td className="text-right"><Money k={r.amount_kobo} /></td>
                    <td className="text-sm">{r.reason}</td>
                    <td className="text-sm">{r.requested_by_name}<span className="block text-xs text-muted">{formatDateTime(r.requested_at)}</span></td>
                    <td className="text-sm">
                      {r.status === "pending" ? <span className="chip chip-wait">Waiting</span>
                        : <><span className={`chip ${r.status === "approved" ? "chip-bad" : ""}`}>{r.status === "approved" ? "Reversed" : "Rejected"}</span>
                          <span className="block text-xs text-muted">{r.decided_by_name}, {formatDateTime(r.decided_at)}{r.decision_note ? `: ${r.decision_note}` : ""}</span></>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No reversals have been requested.</Empty>}
      </Section>
    </>
  );
}
