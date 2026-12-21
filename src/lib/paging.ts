import { sql } from "drizzle-orm";

/** Rows per page on long lists. */
export const PAGE_SIZE = 50;

/** The page asked for in the URL (?page=3), 1 when missing or invalid. */
export function pageFrom(raw: unknown): number {
  const v = Array.isArray(raw) ? raw[0] : raw;
  const n = typeof v === "string" && /^[1-9][0-9]{0,5}$/.test(v) ? Number(v) : 1;
  return n;
}

/** LIMIT/OFFSET for a page. */
export function pageSql(page: number, size = PAGE_SIZE) {
  return sql`limit ${size} offset ${(page - 1) * size}`;
}

export type PageInfo = { page: number; size: number; total: number; pages: number };

/** Page details from the window count every paged query returns as total_rows. */
export function pageInfo(rows: { total_rows?: number | string | null }[], page: number, size = PAGE_SIZE, fallbackTotal = 0): PageInfo {
  const total = rows.length ? Number(rows[0].total_rows ?? 0) : fallbackTotal;
  return { page, size, total, pages: Math.max(1, Math.ceil(total / size)) };
}
