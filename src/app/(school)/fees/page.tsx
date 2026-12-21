import type { Metadata } from "next";
import Link from "next/link";
import { contextOf, getSchoolFeatures } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { roleCan } from "@/lib/permissions";
import { adjustments, chosenFinanceTerm, classTotals, collections, listPayments, reversals, termTotals } from "@/lib/finance";
import { METHOD_LABELS, nairaWhole } from "@/lib/money";
import { Empty, Notice, PageHeader, Section, Stat, StatRow, formatDate } from "@/components/ui";
import { TermPicker } from "../results/tabs";
import { FeesTabs, Money, PaymentChip, feesUser } from "./ui";

export const metadata: Metadata = { title: "Fees and payments" };

export default async function FeesPage({ searchParams }: PageProps<"/fees">) {
  const me = await feesUser();
  const sp = await searchParams;
  const canApprove = roleCan(me.membership.role, "finance.approve");
  const reports = (await getSchoolFeatures(me.membership.schoolId)).has("reports") && roleCan(me.membership.role, "reports.financial");

  const data = await withContext(contextOf(me), async (tx) => {
    const { terms, term } = await chosenFinanceTerm(tx, sp.term);
    if (!term) return null;
    const totals = await termTotals(tx, term.id);
    const byClass = await classTotals(tx, term.id);
    const methods = await collections(tx, term.starts_on, term.ends_on);
    const recent = await listPayments(tx, { from: "2000-01-01", to: "2999-12-31" }, 1, 8);
    const pendingAdj = await adjustments(tx, { status: "pending" });
    const pendingRev = await reversals(tx, { pendingOnly: true });
    return { terms, term, totals, byClass, methods, recent: recent.slice(0, 8), pendingAdj, pendingRev };
  });

  if (!data) {
    return (
      <>
        <PageHeader title="Fees and payments" />
        <FeesTabs current="/fees" role={me.membership.role} />
        <Notice tone="warn">There are no terms yet. An administrator sets up sessions and terms under Classes and subjects.</Notice>
      </>
    );
  }
  const { terms, term, totals, byClass, methods, recent, pendingAdj, pendingRev } = data;
  const rate = Number(totals.billed) ? Math.round((Number(totals.paid) / Number(totals.billed)) * 100) : null;
  const waiting = pendingAdj.length + pendingRev.length;

  return (
    <>
      <PageHeader title="Fees and payments"
        intro={`${term.name}, ${term.session}. Figures count bills issued for this term and what has been paid against them.`}
        actions={<Link href="/fees/payments/new" className="btn">Record a payment</Link>} />
      <FeesTabs current="/fees" role={me.membership.role} />
      <TermPicker terms={terms} current={term.id} path="/fees" />

      {waiting ? (
        <Notice tone="warn">
          {canApprove ? "Waiting for your approval: " : "Waiting for an administrator: "}
          {pendingAdj.length ? <Link className="underline" href="/fees/discounts">{pendingAdj.length} discount request{pendingAdj.length === 1 ? "" : "s"}</Link> : null}
          {pendingAdj.length && pendingRev.length ? " and " : null}
          {pendingRev.length ? <Link className="underline" href="/fees/payments#reversals">{pendingRev.length} payment reversal{pendingRev.length === 1 ? "" : "s"}</Link> : null}.
        </Notice>
      ) : null}

      <StatRow>
        <Stat value={<span className="text-xl">{nairaWhole(totals.billed)}</span>} label="Billed" note={`${totals.invoices} bill${totals.invoices === 1 ? "" : "s"}`} />
        <Stat value={<span className="text-xl">{nairaWhole(totals.paid)}</span>} label="Paid" note={rate != null ? `${rate}% collected` : undefined} />
        <Stat value={<span className="text-xl">{nairaWhole(totals.outstanding)}</span>} label="Outstanding" />
        <Stat value={totals.settled} label="Bills fully paid" />
        <Stat value={<Link className="underline" href={`/fees/invoices?term=${term.id}&state=part`}>{totals.part}</Link>} label="Part paid" />
        <Stat value={<Link className="underline" href={`/fees/invoices?term=${term.id}&state=unpaid`}>{totals.unpaid}</Link>} label="Nothing paid" />
      </StatRow>

      {reports ? (
        <p className="mb-6 text-sm text-muted">More in Reports:{" "}
          <Link className="text-teal underline" href={`/reports/fees-collected?term=${term.id}`}>collection by class</Link> ·{" "}
          <Link className="text-teal underline" href={`/reports/outstanding?term=${term.id}`}>debtors</Link> ·{" "}
          <Link className="text-teal underline" href={`/reports/payment-history?term=${term.id}`}>payments by date range</Link> ·{" "}
          <Link className="text-teal underline" href={`/reports/fees-billed?term=${term.id}`}>fees billed</Link>
        </p>
      ) : null}

      <Section title="By class">
        {byClass.length ? (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>Class</th><th className="text-right">Bills</th><th className="text-right">Billed</th><th className="text-right">Paid</th><th className="text-right">Outstanding</th><th className="text-right">Collected</th></tr></thead>
              <tbody>
                {byClass.map((c) => (
                  <tr key={c.class_label}>
                    <td className="whitespace-nowrap"><Link className="font-semibold underline" href={`/fees/invoices?term=${term.id}&class=${encodeURIComponent(c.class_label)}`}>{c.class_label || "No class"}</Link></td>
                    <td className="text-right tabular-nums">{c.invoices}</td>
                    <td className="text-right"><Money k={c.billed} /></td>
                    <td className="text-right"><Money k={c.paid} /></td>
                    <td className="text-right">{Number(c.outstanding) ? <Money k={c.outstanding} strong /> : <span className="text-muted">—</span>}</td>
                    <td className="text-right tabular-nums">{Number(c.billed) ? `${Math.round((Number(c.paid) / Number(c.billed)) * 100)}%` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>No bills have been issued for this term yet. <Link className="underline" href={`/fees/setup?term=${term.id}`}>Set the fees and issue bills</Link>.</Empty>
        )}
      </Section>

      <div className="grid gap-8 lg:grid-cols-2">
        <Section title="Money received during the term">
          {methods.length ? (
            <table className="tbl">
              <thead><tr><th>Method</th><th className="text-right">Payments</th><th className="text-right">Amount</th></tr></thead>
              <tbody>
                {methods.map((m) => (
                  <tr key={m.method}><td>{METHOD_LABELS[m.method]}</td><td className="text-right tabular-nums">{m.payments}</td><td className="text-right"><Money k={m.amount} /></td></tr>
                ))}
              </tbody>
            </table>
          ) : <Empty>No payments received between {formatDate(term.starts_on)} and {formatDate(term.ends_on)}.</Empty>}
          <p className="mt-2 text-xs text-muted">Valid payments received from {formatDate(term.starts_on)} to {formatDate(term.ends_on)}, whatever they paid for. Reversed payments are left out.</p>
        </Section>

        <Section title="Latest payments" aside={<Link className="text-sm text-teal underline" href="/fees/payments">All payments</Link>}>
          {recent.length ? (
            <ul className="divide-y divide-rule">
              {recent.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <Link className="font-semibold underline" href={`/fees/payments/${p.id}`}>{p.receipt_no}</Link>
                    <span className="block text-sm text-muted">{formatDate(p.received_on)} · {p.family ?? p.student} · {METHOD_LABELS[p.method]}</span>
                  </span>
                  <span className="text-right"><Money k={p.amount_kobo} strong /> {p.status !== "valid" || p.pending_reversal ? <PaymentChip status={p.status} pending={p.pending_reversal} /> : null}</span>
                </li>
              ))}
            </ul>
          ) : <Empty>No payments yet.</Empty>}
        </Section>
      </div>
    </>
  );
}
