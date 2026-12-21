import type { Metadata } from "next";
import Link from "next/link";
import { sql } from "drizzle-orm";
import { contextOf } from "@/lib/auth/session";
import { rows, withContext } from "@/lib/db";
import { parseId } from "@/lib/ids";
import { roleCan } from "@/lib/permissions";
import { adjustments, adjustmentValue, feeItems } from "@/lib/finance";
import { ADJ_KIND_LABELS, naira } from "@/lib/money";
import { ActionForm } from "@/components/action-form";
import { Empty, Field, Notice, PageHeader, Section, formatDateTime } from "@/components/ui";
import { decideAdjustment, requestAdjustment, revokeAdjustment } from "@/app/actions/finance";
import { FeesTabs, feesUser } from "../ui";

export const metadata: Metadata = { title: "Discounts" };

const STATUS_CHIP: Record<string, string> = { pending: "chip-wait", approved: "chip-ok", rejected: "", revoked: "" };

export default async function DiscountsPage({ searchParams }: PageProps<"/fees/discounts">) {
  const me = await feesUser();
  const sp = await searchParams;
  const canApprove = roleCan(me.membership.role, "finance.approve");
  const preset = parseId(sp.student);
  const applied = Number(sp.applied) || 0;
  const done = ({
    approved: `Approved.${applied ? ` Applied to ${applied} unpaid bill${applied === 1 ? "" : "s"}.` : " It applies to bills issued from now on (bills already paid in full are not reduced)."}`,
    rejected: "Rejected. The request stays on record.",
    revoked: "Revoked. Bills already issued keep their discount; new bills will not get it.",
  } as Record<string, string>)[String(sp.done)];

  const { list, items, students, terms } = await withContext(contextOf(me), async (tx) => ({
    list: await adjustments(tx, {}),
    items: (await feeItems(tx)).filter((i) => i.status === "active"),
    students: await rows<{ id: number; label: string }>(tx, sql`
      select id, last_name || ', ' || first_name || ' (' || admission_no || ')' as label from students where status = 'active' order by last_name, first_name`),
    terms: await rows<{ id: number; label: string }>(tx, sql`
      select t.id, t.name || ' ' || s.name as label from terms t join academic_sessions s on s.id = t.session_id
      where t.status <> 'closed' order by t.starts_on`),
  }));
  const pending = list.filter((a) => a.status === "pending");
  const rest = list.filter((a) => a.status !== "pending");

  return (
    <>
      <PageHeader title="Discounts, scholarships and exemptions"
        intro="A discount takes a percentage or an amount off one fee or the whole term bill. Each one is requested, then approved or rejected by an administrator, and only approved ones reach bills." />
      <FeesTabs current="/fees/discounts" role={me.membership.role} />
      {done ? <Notice tone="ok">{done}</Notice> : null}

      <Section title={`Waiting for approval (${pending.length})`}>
        {pending.length ? (
          <ul className="divide-y divide-rule">
            {pending.map((a) => (
              <li key={a.id} className="grid gap-3 py-3 lg:grid-cols-[1fr_auto]">
                <div className="text-sm">
                  <Link className="font-semibold underline" href={`/fees/accounts/${a.student_id}`}>{a.student}</Link> <span className="text-muted">{a.admission_no}</span>
                  <span className="block">{ADJ_KIND_LABELS[a.kind]}: {adjustmentValue(a, naira)}{a.term ? `, ${a.term} only` : ", every term"}</span>
                  <span className="block text-muted">“{a.reason}” · asked by {a.requested_by_name}, {formatDateTime(a.requested_at)}</span>
                </div>
                {canApprove ? (
                  <div className="flex flex-wrap items-start gap-2">
                    <ActionForm action={decideAdjustment} submit="Approve" inline buttonClass="btn btn-sm">
                      <input type="hidden" name="id" value={a.id} /><input type="hidden" name="decision" value="approve" />
                    </ActionForm>
                    <ActionForm action={decideAdjustment} submit="Reject" className="flex flex-wrap items-end gap-2" buttonClass="btn btn-sm btn-ghost">
                      <input type="hidden" name="id" value={a.id} /><input type="hidden" name="decision" value="reject" />
                      <input name="note" aria-label="Reason for rejecting" placeholder="Reason for rejecting" className="input" required />
                    </ActionForm>
                  </div>
                ) : <span className="chip chip-wait self-start">Waiting for an administrator</span>}
              </li>
            ))}
          </ul>
        ) : <Empty>Nothing is waiting.</Empty>}
      </Section>

      <Section title="Request a discount">
        <ActionForm action={requestAdjustment} submit="Send request" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label htmlFor="f-student_id" className="label">Student</label>
            <select id="f-student_id" name="student_id" className="input" defaultValue={preset ?? ""} required>
              <option value="">Choose…</option>
              {students.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="f-kind" className="label">Type</label>
            <select id="f-kind" name="kind" className="input">
              {Object.entries(ADJ_KIND_LABELS).map(([k, l]) => <option key={k} value={k}>{l}{k === "exemption" ? " (100% off)" : ""}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="f-fee_item_id" className="label">Off</label>
            <select id="f-fee_item_id" name="fee_item_id" className="input">
              <option value="">The whole term bill</option>
              {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="f-mode" className="label">How much</label>
            <div className="flex gap-2">
              <select id="f-mode" name="mode" className="input" aria-label="Percentage or amount">
                <option value="percent">Percent</option><option value="amount">Amount (₦)</option>
              </select>
              <input name="value" aria-label="Value" className="input" inputMode="numeric" placeholder="e.g. 10" />
            </div>
            <p className="mt-1 text-xs text-muted">Not needed for an exemption.</p>
          </div>
          <div>
            <label htmlFor="f-term_id" className="label">For</label>
            <select id="f-term_id" name="term_id" className="input">
              <option value="">Every term until revoked</option>
              {terms.map((t) => <option key={t.id} value={t.id}>{t.label} only</option>)}
            </select>
          </div>
          <Field label="Reason" name="reason" required placeholder="e.g. Sibling discount: third child" />
        </ActionForm>
      </Section>

      <Section title="Decided">
        {rest.length ? (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>Student</th><th>What</th><th>Reason</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {rest.map((a) => (
                  <tr key={a.id}>
                    <td><Link className="underline" href={`/fees/accounts/${a.student_id}`}>{a.student}</Link></td>
                    <td className="text-sm">{ADJ_KIND_LABELS[a.kind]}: {adjustmentValue(a, naira)}<span className="block text-xs text-muted">{a.term ? `${a.term} only` : "Every term"}</span></td>
                    <td className="text-sm">{a.reason}<span className="block text-xs text-muted">Asked by {a.requested_by_name}</span></td>
                    <td className="text-sm"><span className={`chip ${STATUS_CHIP[a.status]}`}>{a.status.charAt(0).toUpperCase() + a.status.slice(1)}</span>
                      <span className="block text-xs text-muted">{a.decided_by_name}{a.decided_at ? `, ${formatDateTime(a.decided_at)}` : ""}{a.decision_note && a.decision_note !== "Approved" ? `. ${a.decision_note}` : ""}</span></td>
                    <td>
                      {a.status === "approved" && canApprove ? (
                        <ActionForm action={revokeAdjustment} submit="Revoke" className="flex flex-wrap items-end gap-2" buttonClass="btn btn-sm btn-ghost"
                          confirm="Revoke this? Bills already issued keep the discount; new bills will not get it.">
                          <input type="hidden" name="id" value={a.id} />
                          <input name="reason" aria-label="Reason for revoking" placeholder="Reason" className="input" required />
                        </ActionForm>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>None yet.</Empty>}
      </Section>
    </>
  );
}
