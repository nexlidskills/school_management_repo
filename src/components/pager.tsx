import Link from "next/link";
import type { PageInfo } from "@/lib/paging";

type Params = Record<string, string | string[] | undefined>;

/** "Showing 51–100 of 230" with previous and next links that keep the page's filters. */
export function Pager({ info, path, params }: { info: PageInfo; path: string; params: Params }) {
  if (info.total <= info.size && info.page === 1) return null;
  const href = (page: number) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (k === "page" || v === undefined) continue;
      for (const x of Array.isArray(v) ? v : [v]) q.append(k, x);
    }
    if (page > 1) q.set("page", String(page));
    const s = q.toString();
    return s ? `${path}?${s}` : path;
  };
  if (info.page > info.pages) {
    return (
      <nav aria-label="Pages" className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
        <span className="text-muted">This page is past the end of the list.</span>
        <Link href={href(1)} className="btn btn-ghost btn-sm">Back to page 1</Link>
      </nav>
    );
  }
  const first = Math.min(info.total, (info.page - 1) * info.size + 1);
  const last = Math.min(info.total, info.page * info.size);
  return (
    <nav aria-label="Pages" className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
      <span className="text-muted">{info.total ? `Showing ${first}–${last} of ${info.total}` : "Nothing on this page"}</span>
      <span className="flex gap-2">
        {info.page > 1 ? <Link href={href(info.page - 1)} className="btn btn-ghost btn-sm" rel="prev">← Previous</Link> : null}
        <span className="self-center text-muted">Page {info.page} of {info.pages}</span>
        {info.page < info.pages ? <Link href={href(info.page + 1)} className="btn btn-ghost btn-sm" rel="next">Next →</Link> : null}
      </span>
    </nav>
  );
}
