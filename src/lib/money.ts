/** Money helpers shared by server and client code. Amounts are kept in kobo (₦1 = 100 kobo). */

const fmt = new Intl.NumberFormat("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 4550000 → "₦45,500.00"; negatives as "−₦8,500.00". */
export function naira(kobo: number | string | null | undefined): string {
  const k = Number(kobo ?? 0);
  return `${k < 0 ? "−" : ""}₦${fmt.format(Math.abs(k) / 100)}`;
}

/** Whole naira for summary figures: 4550050 → "₦45,501". */
export function nairaWhole(kobo: number | string | null | undefined): string {
  const k = Math.round(Number(kobo ?? 0) / 100);
  return `${k < 0 ? "−" : ""}₦${new Intl.NumberFormat("en-NG").format(Math.abs(k))}`;
}

/** For PDFs, whose built-in fonts have no ₦ sign: "NGN 45,500.00". */
export function nairaPlain(kobo: number | string | null | undefined): string {
  const k = Number(kobo ?? 0);
  return `${k < 0 ? "-" : ""}NGN ${fmt.format(Math.abs(k) / 100)}`;
}

/**
 * "45,500", "₦45,500.50", "45500" → kobo. Returns null for anything that is
 * not a plain amount with at most two decimal places.
 */
export function parseNaira(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const t = raw.replace(/[₦,\s]/g, "").replace(/^NGN/i, "");
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(t)) return null;
  const [w, f = ""] = t.split(".");
  const k = Number(w) * 100 + Number((f + "00").slice(0, 2));
  return Number.isSafeInteger(k) ? k : null;
}

export const METHOD_LABELS: Record<string, string> = {
  cash: "Cash", bank_transfer: "Bank transfer", pos: "POS", cheque: "Cheque", online: "Online", other: "Other",
};

export const CATEGORY_LABELS: Record<string, string> = {
  tuition: "Tuition", levy: "Levy", books: "Books", uniform: "Uniform", transport: "Transport", feeding: "Feeding",
  exam: "Examination", boarding: "Boarding", other: "Other",
};

export const ADJ_KIND_LABELS: Record<string, string> = { discount: "Discount", scholarship: "Scholarship", exemption: "Exemption" };

/** Paid, part paid, unpaid or cancelled, with a chip style. */
export function invoiceState(i: { status: string; total_kobo: number | string; paid_kobo: number | string }) {
  const total = Number(i.total_kobo), paid = Number(i.paid_kobo);
  if (i.status === "cancelled") return { key: "cancelled", label: "Cancelled", chip: "chip-bad" };
  if (paid >= total) return { key: "paid", label: "Paid", chip: "chip-ok" };
  if (paid > 0) return { key: "part", label: "Part paid", chip: "chip-wait" };
  return { key: "unpaid", label: "Unpaid", chip: "chip-bad" };
}
