/** What each phone notification says. Pure, so it can be tested. */
export type PushKind =
  | "announcement" | "absent" | "payment" | "report_cards"
  | "class_list_pending" | "class_list_decided" | "results_submitted" | "results_returned" | "sheet_returned";

export type PushMessage = { title: string; body: string; url: string; tag?: string };

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Joins children's names: "Ada", "Ada and Obi", "Ada, Obi and Chi". */
export function names(detail: string): string {
  const list = detail.split(",").map((x) => x.trim()).filter(Boolean);
  if (list.length <= 1) return list[0] ?? "";
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

/** Only paths inside Termly may be opened from a notification. */
export function safePath(url: string): string {
  return /^\/(?!\/)[\w\-./?=&%]*$/.test(url) ? url : "/dashboard";
}

export function pushMessage(kind: PushKind, x: Record<string, string>, detail = ""): PushMessage {
  const kids = names(detail);
  switch (kind) {
    case "announcement":
      return { title: clip(x.title ?? "New announcement", 60), body: clip(x.body ?? "", 140), url: `/announcements/${x.id}`, tag: `ann-${x.id}` };
    case "absent":
      return {
        title: "Absent from school",
        body: `${kids || "Your child"} ${kids.includes(" and ") ? "were" : "was"} marked absent on ${x.date}. Please contact the school if this is unexpected.`,
        url: "/children", tag: `absent-${x.date}`,
      };
    case "payment":
      return { title: "Payment received", body: `${x.amount} received. Receipt ${x.receipt}. Thank you.`, url: "/children", tag: `pay-${x.receipt}` };
    case "report_cards":
      return {
        title: "Report card ready",
        body: `${kids ? `${kids}'s` : "Your child's"} ${x.term} report card is ready to view.`,
        url: "/children", tag: `rc-${x.id}`,
      };
    case "class_list_pending":
      return { title: "Class list waiting", body: `${x.teacher} sent a list of ${x.count} for ${x.arm}. Check it and approve it.`, url: `/students/import/lists/${x.id}`, tag: `cl-${x.id}` };
    case "class_list_decided":
      return {
        title: x.approved === "1" ? "Class list approved" : "Class list not approved",
        body: x.approved === "1" ? `Your list for ${x.arm} was approved: ${x.count} students added.` : `Your list for ${x.arm} was sent back: ${clip(x.note ?? "", 100)}`,
        url: "/students/import", tag: `cl-${x.id}`,
      };
    case "results_submitted":
      return { title: "Results to approve", body: `${x.arm} results for ${x.term} were submitted for approval.`, url: `/results/class/${x.id}`, tag: `res-${x.id}` };
    case "results_returned":
      return { title: "Results sent back", body: `${x.arm} results were sent back to you: ${clip(x.note ?? "", 100)}`, url: `/results/class/${x.id}`, tag: `res-${x.id}` };
    case "sheet_returned":
      return { title: "Scores sent back", body: `Your ${x.subject} scores for ${x.arm} were returned: ${clip(x.note ?? "", 100)}`, url: `/results/sheet/${x.id}`, tag: `sheet-${x.id}` };
  }
}
