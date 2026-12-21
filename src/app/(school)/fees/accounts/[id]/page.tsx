import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "drizzle-orm";
import { contextOf } from "@/lib/auth/session";
import { rows, withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";
import { accountFor, accountInvoices, adjustments, adjustmentValue, chosenFinanceTerm, feeItems, statement } from "@/lib/finance";
import { ADJ_KIND_LABELS, naira } from "@/lib/money";
import { ActionForm } from "@/components/action-form";
import { Empty, Field, PageHeader, Section, formatDate } from "@/components/ui";
import { createOtherBill, issueOneBill, setSubscription } from "@/app/actions/finance";
import { BackLink, InvoiceChip, Money, feesOrParentUser } from "../../ui";

export const metadata: Metadata = { title: "Fee account" };

export default async function AccountPage({ params }: PageProps<"/fees/accounts/[id]">) {
  const me = await feesOrParentUser();
  const id = parseId((await params).id);
  if (!id) notFound();
  const staff = roleCan(me.membership.role, "finance.view");

  const data = await withContext(contextOf(me), async (tx) => {
    const account = await accountFor(tx, id);
    if (!account) return null;
    const lines = await statement(tx, id);
    const invoices = await accountInvoices(tx, id);
    if (!staff) return { account, lines, invoices, items: [], subs: [], adj: [], term: null };
    const { term } = await chosenFinanceTerm(tx, null);
    const items = (await feeItems(tx)).filter((i) => i.is_optional && i.status === "active");
    const subs = await rows<{ student_id: number; fee_item_id: number }>(tx, sql`
      select student_id, fee_item_id from fee_subscriptions where status = 'active' and student_id = any (app.account_students(${id}))`);
    const adj = [];
    for (const s of account.students) adj.push(...(await adjustments(tx, { studentId: s.id })));
    return { account, lines, invoices, items, subs, adj, term };
  });
  if (!data) notFound();
  const { account, lines, invoices, items, subs, adj, term } = data;
  const subscribed = new Set(subs.map((s) => `${s.student_id}:${s.fee_item_id}`));
  const termBilled = new Set(invoices.filter((i) => i.kind === "term" && i.status === "issued" && term && i.term === `${term.name} ${term.session}`).map((i) => i.student_id));
  const finalBal = lines.length ? lines[lines.length - 1].balance : 0;

  return (
    <>
      <BackLink href={staff ? "/fees/invoices" : "/dashboard#children"}>{staff ? "Bills" : "My children"}</BackLink>
      <PageHeader title={`${account.name} account`}
        intro={account.students.map((s) => `${s.name}${s.class_label ? ` (${s.class_label})` : s.status !== "active" ? ` (${s.status})` : ""}`).join(", ")}
        actions={<>
          {staff ? <Link className="btn" href={`/fees/payments/new?student=${account.key}`}>Record a payment</Link> : null}
          <a className="btn btn-ghost" href={`/fees/accounts/${account.key}/pdf`}>Statement (PDF)</a>
        </>} />

      <div className="mb-6 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div><div className="text-muted">Billed</div><Money k={account.billed} strong /></div>
        <div><div className="text-muted">Paid</div><Money k={account.paid} strong /></div>
        <div><div className="text-muted">Balance owed</div><span className="text-xl font-bold"><Money k={account.balance} /></span></div>
        <div><div className="text-muted">Credit</div>{account.credit ? <Money k={account.credit} strong /> : "—"}</div>
      </div>

      <Section title="Statement">
        {lines.length ? (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>Date</th><th>Reference</th><th>Details</th><th className="text-right">Billed</th><th className="text-right">Paid</th><th className="text-right">Balance</th></tr></thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i}>
                    <td className="whitespace-nowrap">{formatDate(l.date)}</td>
                    <td className="whitespace-nowrap"><Link className="underline" href={l.href}>{l.ref}</Link></td>
                    <td className="text-sm">{l.description}</td>
                    <td className="text-right">{l.debit ? <Money k={l.debit} /> : ""}</td>
                    <td className="text-right">{l.credit ? <Money k={l.credit} /> : ""}</td>
                    <td className="text-right"><Money k={l.balance} strong /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No bills or payments yet.</Empty>}
        {lines.length ? <p className="mt-2 text-sm text-muted">{finalBal > 0 ? `${naira(finalBal)} is owed.` : finalBal < 0 ? `${naira(-finalBal)} is held as credit.` : "The account is settled."} A negative balance is credit in the family&apos;s favour.</p> : null}
      </Section>

      <Section title="Bills">
        {invoices.length ? (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>Bill</th><th>Student</th><th>For</th><th className="text-right">Total</th><th className="text-right">Balance</th><th>Status</th></tr></thead>
              <tbody>
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td className="whitespace-nowrap"><Link className="underline" href={`/fees/invoices/${i.id}`}>{i.invoice_no}</Link></td>
                    <td>{i.student}</td>
                    <td className="text-sm">{i.title}</td>
                    <td className="text-right"><Money k={i.total_kobo} /></td>
                    <td className="text-right">{i.status === "issued" ? <Money k={Number(i.total_kobo) - Number(i.paid_kobo)} strong /> : "—"}</td>
                    <td><InvoiceChip i={i} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No bills yet.</Empty>}
      </Section>

      {staff ? (
        <>
          {items.length ? (
            <Section title="Optional fees">
              <p className="mb-3 text-sm text-muted">Students signed up for an optional fee are charged it on each term bill issued from now on.</p>
              <div className="tbl-wrap">
                <table className="tbl">
                  <thead><tr><th>Student</th>{items.map((it) => <th key={it.id}>{it.name}</th>)}</tr></thead>
                  <tbody>
                    {account.students.filter((s) => s.status === "active").map((s) => (
                      <tr key={s.id}>
                        <td>{s.name}</td>
                        {items.map((it) => {
                          const on = subscribed.has(`${s.id}:${it.id}`);
                          return (
                            <td key={it.id}>
                              <ActionForm action={setSubscription} submit={on ? "Stop" : "Sign up"} inline buttonClass={`btn btn-sm ${on ? "btn-ghost" : ""}`}>
                                <input type="hidden" name="student_id" value={s.id} /><input type="hidden" name="fee_item_id" value={it.id} />
                                <input type="hidden" name="on" value={on ? "0" : "1"} />
                                {on ? <span className="chip chip-ok mr-2">Signed up</span> : null}
                              </ActionForm>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          ) : null}

          <Section title="Discounts, scholarships and exemptions" aside={<Link className="text-sm text-teal underline" href={`/fees/discounts?student=${account.key}`}>Request one</Link>}>
            {adj.length ? (
              <ul className="divide-y divide-rule">
                {adj.map((a) => (
                  <li key={a.id} className="py-2 text-sm">
                    <b>{a.student}</b>: {ADJ_KIND_LABELS[a.kind]}, {adjustmentValue(a, naira)}{a.term ? `, ${a.term} only` : ", every term"}.{" "}
                    <span className={`chip ${a.status === "approved" ? "chip-ok" : a.status === "pending" ? "chip-wait" : ""}`}>{a.status.charAt(0).toUpperCase() + a.status.slice(1)}</span>
                    <span className="block text-muted">{a.reason}</span>
                  </li>
                ))}
              </ul>
            ) : <Empty>None.</Empty>}
          </Section>

          {term ? (
            <Section title="Issue a bill">
              <div className="grid gap-6 lg:grid-cols-2">
                <div>
                  <h3 className="mb-2 font-semibold">{term.name} {term.session} term bill</h3>
                  <p className="mb-3 text-sm text-muted">For a student who joined after the term&apos;s bills were issued.</p>
                  {account.students.filter((s) => s.status === "active" && !termBilled.has(s.id)).map((s) => (
                    <ActionForm key={s.id} action={issueOneBill} submit={`Issue to ${s.name}`} inline buttonClass="btn btn-sm btn-ghost mb-2 mr-2">
                      <input type="hidden" name="student_id" value={s.id} /><input type="hidden" name="term_id" value={term.id} />
                    </ActionForm>
                  ))}
                  {account.students.every((s) => s.status !== "active" || termBilled.has(s.id)) ? <p className="text-sm text-muted">Every current student here has this term&apos;s bill.</p> : null}
                </div>
                <div>
                  <h3 className="mb-2 font-semibold">Another bill</h3>
                  <p className="mb-3 text-sm text-muted">A balance brought forward from before Termly, an excursion, a replacement ID card.</p>
                  <ActionForm action={createOtherBill} submit="Issue bill" className="grid gap-3 sm:grid-cols-2">
                    <input type="hidden" name="term_id" value={term.id} />
                    <div>
                      <label htmlFor="f-student_id" className="label">Student</label>
                      <select id="f-student_id" name="student_id" className="input">{account.students.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
                    </div>
                    <Field label="What it is for" name="title" required />
                    <Field label="Amount (₦)" name="amount" required inputMode="numeric" />
                    <Field label="Due" name="due_on" type="date" required />
                  </ActionForm>
                </div>
              </div>
            </Section>
          ) : null}
        </>
      ) : null}
    </>
  );
}
