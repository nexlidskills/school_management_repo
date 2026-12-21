import type { Metadata } from "next";
import Link from "next/link";
import { contextOf } from "@/lib/auth/session";
import { withContext } from "@/lib/db";
import { chosenFinanceTerm, classTotals, listInvoices } from "@/lib/finance";
import { Empty, PageHeader } from "@/components/ui";
import { FeesTabs, InvoiceChip, Money, feesUser } from "../ui";
import { pageFrom, pageInfo } from "@/lib/paging";
import { Pager } from "@/components/pager";

export const metadata: Metadata = { title: "Bills" };

const STATES = [
  ["all", "All"], ["owing", "Owing (unpaid or part paid)"], ["unpaid", "Nothing paid"], ["part", "Part paid"], ["paid", "Paid"], ["cancelled", "Cancelled"],
] as const;

export default async function InvoicesPage({ searchParams }: PageProps<"/fees/invoices">) {
  const me = await feesUser();
  const sp = await searchParams;
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  const state = STATES.some(([k]) => k === sp.state) ? (sp.state as string) : "all";
  const cls = str(sp.class);
  const q = str(sp.q)?.slice(0, 60) ?? "";

  const page = pageFrom(sp.page);
  const data = await withContext(contextOf(me), async (tx) => {
    const { terms, term } = await chosenFinanceTerm(tx, sp.term);
    if (!term) return null;
    const list = await listInvoices(tx, { termId: term.id, cls, state, q }, page);
    const classes = await classTotals(tx, term.id);
    return { terms, term, list, classes };
  });
  if (!data) return <PageHeader title="Bills" intro="There are no terms yet." />;
  const { terms, term, list, classes } = data;
  const info = pageInfo(list, page);
  const total = Number(list[0]?.sum_total ?? 0);
  const paid = Number(list[0]?.sum_paid ?? 0);

  return (
    <>
      <PageHeader title="Bills" intro="Every bill issued, by term. Open a bill to see its lines and payments, add a charge, or download it."
        actions={<Link href={`/fees/setup?term=${term.id}#issue`} className="btn btn-ghost">Issue bills</Link>} />
      <FeesTabs current="/fees/invoices" role={me.membership.role} />

      <form method="get" className="mb-4 flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="term" className="label">Term</label>
          <select id="term" name="term" defaultValue={term.id} className="input">
            {terms.map((t) => <option key={t.id} value={t.id}>{t.name}, {t.session}{t.status === "active" ? " (current)" : ""}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="class" className="label">Class</label>
          <select id="class" name="class" defaultValue={cls ?? ""} className="input">
            <option value="">All classes</option>
            {classes.map((c) => <option key={c.class_label} value={c.class_label}>{c.class_label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="state" className="label">Status</label>
          <select id="state" name="state" defaultValue={state} className="input">
            {STATES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="q" className="label">Search</label>
          <input id="q" name="q" defaultValue={q} placeholder="Name, admission or bill no." className="input" />
        </div>
        <button className="btn btn-ghost">Show</button>
      </form>

      {list.length ? (
        <>
          <p className="mb-2 text-sm text-muted">{info.total} bill{info.total === 1 ? "" : "s"} · billed <Money k={total} /> · paid <Money k={paid} /> · outstanding <Money k={total - paid} strong /></p>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>Bill</th><th>Student</th><th>Class</th><th className="text-right">Total</th><th className="text-right">Paid</th><th className="text-right">Balance</th><th>Status</th></tr></thead>
              <tbody>
                {list.map((i) => (
                  <tr key={i.id}>
                    <td className="whitespace-nowrap"><Link className="font-semibold underline" href={`/fees/invoices/${i.id}`}>{i.invoice_no}</Link>
                      {i.kind === "other" ? <span className="block text-xs text-muted">{i.title}</span> : null}</td>
                    <td><Link className="underline" href={`/fees/accounts/${i.student_id}`}>{i.student}</Link><span className="block text-xs text-muted">{i.admission_no}</span></td>
                    <td className="whitespace-nowrap">{i.class_label || "—"}</td>
                    <td className="text-right"><Money k={i.total_kobo} /></td>
                    <td className="text-right"><Money k={i.paid_kobo} /></td>
                    <td className="text-right">{i.status === "issued" ? <Money k={Number(i.total_kobo) - Number(i.paid_kobo)} strong /> : "—"}</td>
                    <td><InvoiceChip i={i} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager info={info} path="/fees/invoices" params={sp} />
        </>
      ) : <Empty>No bills match. {state === "all" && !cls && !q ? <Link className="underline" href={`/fees/setup?term=${term.id}#issue`}>Issue this term&apos;s bills</Link> : null}</Empty>}
    </>
  );
}
