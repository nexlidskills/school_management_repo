import "server-only";
import { Document, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { PdfBrand } from "@/lib/branding";
import { METHOD_LABELS, nairaPlain as m } from "@/lib/money";
import type { AllocationRow, Arrears, InvoiceDetail, LineRow, PaymentRow, StatementLine, Account } from "@/lib/finance";
import type { PayslipDetail, PayslipLine } from "@/lib/payroll";

// The built-in PDF fonts have no naira sign, so amounts read "NGN 45,000.00".

const TEAL = "#0b5d63";
const MUTED = "#5b6670";
const RULE = "#d9dee2";
const RED = "#a3261b";

const st = StyleSheet.create({
  page: { padding: 32, fontSize: 9.5, fontFamily: "Helvetica", color: "#1b2329" },
  head: { borderBottomWidth: 2, borderBottomColor: TEAL, paddingBottom: 6, marginBottom: 10, flexDirection: "row", justifyContent: "space-between" },
  school: { fontSize: 15, fontFamily: "Helvetica-Bold" },
  muted: { color: MUTED },
  doc: { fontSize: 13, fontFamily: "Helvetica-Bold", textAlign: "right", color: TEAL },
  grid: { flexDirection: "row", flexWrap: "wrap", marginBottom: 10 },
  cell: { width: "33.3%", marginBottom: 5 },
  label: { color: MUTED, fontSize: 7.5 },
  bold: { fontFamily: "Helvetica-Bold" },
  table: { borderTopWidth: 1, borderTopColor: RULE, marginBottom: 10 },
  tr: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: RULE, paddingVertical: 3.5 },
  th: { color: MUTED, fontFamily: "Helvetica-Bold", fontSize: 7.5 },
  num: { textAlign: "right" },
  big: { fontSize: 18, fontFamily: "Helvetica-Bold" },
  stamp: { borderWidth: 2, borderColor: RED, color: RED, padding: 6, marginBottom: 10, fontFamily: "Helvetica-Bold", textAlign: "center" },
  foot: { position: "absolute", bottom: 24, left: 32, right: 32, fontSize: 7, color: MUTED, borderTopWidth: 1, borderTopColor: RULE, paddingTop: 4 },
});

export type SchoolHeader = { name: string; address: string; phone: string; email: string; motto: string; brand?: PdfBrand };

const date = (d: string | null | undefined) =>
  d ? new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" }).format(new Date(d)) : "—";
const now = () => new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(new Date());

function Head({ s, title, no }: { s: SchoolHeader; title: string; no: string }) {
  return (
    <View style={[st.head, s.brand ? { borderBottomColor: s.brand.accent } : {}]}>
      {/* eslint-disable-next-line jsx-a11y/alt-text */}
      {s.brand?.logo ? <Image src={s.brand.logo} style={{ width: 46, height: 46, objectFit: "contain", marginRight: 8 }} /> : null}
      <View style={{ flex: 1 }}>
        <Text style={[st.school, s.brand ? { color: s.brand.accent } : {}]}>{s.name}</Text>
        <Text style={st.muted}>{s.address}</Text>
        <Text style={st.muted}>{[s.phone, s.email].filter(Boolean).join(" · ")}</Text>
      </View>
      <View>
        <Text style={[st.doc, s.brand ? { color: s.brand.accent } : {}]}>{title}</Text>
        <Text style={[st.bold, { textAlign: "right" }]}>{no}</Text>
      </View>
    </View>
  );
}

function Row({ cells, widths, header = false, bold = false, left = [0] }: { cells: string[]; widths: number[]; header?: boolean; bold?: boolean; left?: number[] }) {
  return (
    <View style={st.tr} wrap={false}>
      {cells.map((c, i) => (
        <Text key={i} style={[{ width: `${widths[i]}%`, paddingHorizontal: 2 }, header ? st.th : {}, bold ? st.bold : {}, left.includes(i) ? {} : st.num]}>{c}</Text>
      ))}
    </View>
  );
}

function Info({ items }: { items: [string, string][] }) {
  return (
    <View style={st.grid}>
      {items.map(([l, v]) => <View key={l} style={st.cell}><Text style={st.label}>{l}</Text><Text>{v}</Text></View>)}
    </View>
  );
}

function Foot({ text }: { text: string }) {
  return <Text style={st.foot} fixed>{text} Printed {now()}.</Text>;
}

export async function receiptPdf(
  s: SchoolHeader, p: PaymentRow,
  allocs: (AllocationRow & { title: string; bill_total: number; bill_paid: number; bill_status: string })[],
  account: Account | null,
) {
  const unused = p.status === "valid" ? Number(p.amount_kobo) - Number(p.allocated) : 0;
  return renderToBuffer(
    <Document title={`Receipt ${p.receipt_no}`} author={s.name}>
      <Page size="A5" orientation="landscape" style={st.page}>
        <Head s={s} title="RECEIPT" no={p.receipt_no} />
        {p.status === "reversed" ? <Text style={st.stamp}>REVERSED on {date(p.reversed_at)}. This payment no longer counts towards any bill.</Text> : null}
        <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 8 }}>
          <View><Text style={st.label}>Amount received</Text><Text style={st.big}>{m(p.amount_kobo)}</Text></View>
          <View><Text style={st.label}>Date received</Text><Text style={st.bold}>{date(p.received_on)}</Text></View>
        </View>
        <Info items={[
          ["Received from", p.payer_name], ["For the account of", p.family ?? p.student], ["Method", `${METHOD_LABELS[p.method]}${p.reference ? ` (${p.reference})` : ""}`],
        ]} />
        <View style={st.table}>
          <Row header widths={[20, 20, 28, 16, 16]} left={[0, 1, 2]} cells={["Bill", "Student", "For", "Amount", "Still to pay"]} />
          {allocs.map((a) => <Row key={a.id} widths={[20, 20, 28, 16, 16]} left={[0, 1, 2]}
            cells={[a.invoice_no, a.student, a.title, m(a.amount_kobo), a.bill_status === "issued" ? m(Number(a.bill_total) - Number(a.bill_paid)) : "cancelled"]} />)}
          {unused > 0 ? <Row widths={[20, 20, 28, 16, 16]} left={[0, 1, 2]} cells={["", "", "Kept as credit on the account", m(unused), ""]} /> : null}
        </View>
        {account ? (
          <Text style={[st.bold, { marginBottom: 6 }]}>
            Balance owed on the account as at {now()}: {m(account.balance)}{account.credit ? `; credit ${m(account.credit)}` : ""}.
          </Text>
        ) : null}
        {p.note ? <Text style={[st.muted, { marginBottom: 6 }]}>Note: {p.note}</Text> : null}
        <Text style={st.muted}>Received by {p.recorded_by_name}. Keep this receipt; the school can confirm it by its number.</Text>
        <Foot text={`${s.name} · Receipt ${p.receipt_no}.`} />
      </Page>
    </Document>,
  );
}

export async function invoicePdf(s: SchoolHeader, inv: InvoiceDetail, lines: LineRow[], allocs: AllocationRow[], arrears?: Arrears) {
  const valid = allocs.filter((a) => a.payment_status === "valid");
  const balance = inv.status === "issued" ? Number(inv.total_kobo) - Number(inv.paid_kobo) : 0;
  return renderToBuffer(
    <Document title={`Bill ${inv.invoice_no}`} author={s.name}>
      <Page size="A4" style={st.page}>
        <Head s={s} title="BILL" no={inv.invoice_no} />
        {inv.status === "cancelled" ? <Text style={st.stamp}>CANCELLED on {date(inv.cancelled_at)}: {inv.cancel_reason}</Text> : null}
        <Info items={[
          ["Student", `${inv.student} (${inv.admission_no})`], ["Class", inv.class_label || "—"], ["Term", `${inv.term_name}, ${inv.session}`],
          ["Issued", date(inv.issued_on)], ["Due", date(inv.due_on)], ["For", inv.title],
        ]} />
        <View style={st.table}>
          <Row header widths={[78, 22]} cells={["Description", "Amount"]} />
          {lines.map((l) => <Row key={l.id} widths={[78, 22]} cells={[l.description, m(l.amount_kobo)]} />)}
          <Row bold widths={[78, 22]} cells={["Total", m(inv.total_kobo)]} />
        </View>
        {valid.length ? (
          <View style={st.table}>
            <Row header widths={[30, 25, 25, 20]} left={[0, 1, 2]} cells={["Paid: receipt", "Date", "Method", "Amount"]} />
            {valid.map((a) => <Row key={a.id} widths={[30, 25, 25, 20]} left={[0, 1, 2]} cells={[a.receipt_no, date(a.received_on), a.from_credit ? "From credit" : METHOD_LABELS[a.method], m(a.amount_kobo)]} />)}
          </View>
        ) : null}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", marginBottom: 12 }}>
          <View><Text style={[st.label, { textAlign: "right" }]}>Balance to pay</Text><Text style={st.big}>{m(balance)}</Text></View>
        </View>
        {arrears && arrears.owing > 0 ? (
          <View style={st.table}>
            <Row widths={[78, 22]} cells={[`Arrears: earlier bills still owing (${arrears.bills.join(", ")})`, m(arrears.owing)]} />
            <Row bold widths={[78, 22]} cells={["Total owed now, including arrears", m(balance + arrears.owing)]} />
          </View>
        ) : null}
        <Text style={st.muted}>Please quote {inv.invoice_no} and the student&apos;s name when paying. Ask the bursar for a receipt for every payment.</Text>
        <Foot text={`${s.name} · Bill ${inv.invoice_no}.`} />
      </Page>
    </Document>,
  );
}

export async function statementPdf(s: SchoolHeader, a: Account, lines: StatementLine[]) {
  const bal = lines.length ? lines[lines.length - 1].balance : 0;
  const widths = [13, 21, 36, 10, 10, 10];
  return renderToBuffer(
    <Document title={`Statement ${a.name}`} author={s.name}>
      <Page size="A4" style={st.page}>
        <Head s={s} title="STATEMENT OF ACCOUNT" no={a.name} />
        <Info items={[
          ["Students", a.students.map((x) => `${x.name}${x.class_label ? ` (${x.class_label})` : ""}`).join(", ")],
          ["Balance owed", m(Math.max(bal, 0))], ["Credit", m(Math.max(-bal, 0))],
        ]} />
        <View style={st.table}>
          <Row header widths={widths} left={[0, 1, 2]} cells={["Date", "Reference", "Details", "Billed", "Paid", "Balance"]} />
          {lines.map((l, i) => (
            <Row key={i} widths={widths} left={[0, 1, 2]}
              cells={[date(l.date), l.ref, l.description, l.debit ? m(l.debit).replace("NGN ", "") : "", l.credit ? m(l.credit).replace("NGN ", "") : "", m(l.balance).replace("NGN ", "")]} />
          ))}
        </View>
        <Text style={st.muted}>Amounts in naira (NGN). A negative balance is credit in the family&apos;s favour. {bal > 0 ? `${m(bal)} is owed.` : bal < 0 ? `${m(-bal)} is held as credit.` : "The account is settled."}</Text>
        <Foot text={`${s.name} · Statement for ${a.name}.`} />
      </Page>
    </Document>,
  );
}

export async function payslipPdf(s: SchoolHeader, p: PayslipDetail, lines: PayslipLine[], month: string) {
  const earn = lines.filter((l) => l.kind === "earning");
  const ded = lines.filter((l) => l.kind === "deduction");
  const masked = p.account_number ? `******${p.account_number.slice(-4)}` : "—";
  return renderToBuffer(
    <Document title={`Payslip ${p.staff_no} ${month}`} author={s.name}>
      <Page size="A5" style={st.page}>
        <Head s={s} title="PAYSLIP" no={month} />
        {p.run_status === "draft" ? <Text style={st.stamp}>DRAFT: not yet approved. Amounts may change.</Text> : null}
        <Info items={[
          ["Name", p.staff_name], ["Staff number", p.staff_no], ["Position", p.position || "—"],
          ["Department", p.department || "—"], ["Grade", p.structure || "—"], ["Paid into", p.bank_name ? `${p.bank_name} ${masked}` : "—"],
        ]} />
        <View style={st.table}>
          <Row header widths={[70, 30]} cells={["Earnings", "Amount"]} />
          {earn.map((l) => <Row key={l.id} widths={[70, 30]} cells={[l.name, m(l.amount_kobo)]} />)}
          <Row bold widths={[70, 30]} cells={["Gross pay", m(p.gross_kobo)]} />
        </View>
        {ded.length ? (
          <View style={st.table}>
            <Row header widths={[70, 30]} cells={["Deductions", "Amount"]} />
            {ded.map((l) => <Row key={l.id} widths={[70, 30]} cells={[l.name, m(l.amount_kobo)]} />)}
            <Row bold widths={[70, 30]} cells={["Total deductions", m(p.deductions_kobo)]} />
          </View>
        ) : null}
        <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 10 }}>
          <View><Text style={st.label}>Paid</Text><Text>{p.paid_on ? `${date(p.paid_on)}${p.pay_method ? `, ${METHOD_LABELS[p.pay_method] ?? p.pay_method}` : ""}` : "Not yet paid"}</Text></View>
          <View><Text style={[st.label, { textAlign: "right" }]}>Net pay</Text><Text style={st.big}>{m(p.net_kobo)}</Text></View>
        </View>
        <Text style={st.muted}>Confidential. Questions about this payslip go to the bursar.</Text>
        <Foot text={`${s.name} · Payslip ${p.staff_no}, ${month}.`} />
      </Page>
    </Document>,
  );
}

export function pdfResponse(buf: Buffer, name: string) {
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${name.replace(/[^A-Za-z0-9]+/g, "-")}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
