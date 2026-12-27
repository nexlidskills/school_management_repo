import "server-only";
import { cache } from "react";
import { sql } from "drizzle-orm";
import { one, withContext, type Tx } from "@/lib/db";
import { brandPalette, DEFAULT_BRAND } from "@/lib/branding-colors";
import type { DbContext } from "@/lib/db";

export type Brand = { color: string | null; logoVersion: string | null };
export type PdfBrand = { accent: string; logo: { data: Buffer; format: "png" | "jpg" } | null };

/** The current school's colour and whether it has a logo (and a version for the logo's URL). */
export async function schoolBrand(tx: Tx): Promise<Brand> {
  const r = await one<{ color: string | null; v: string | null }>(tx, sql`
    select s.brand_color as color, extract(epoch from l.updated_at)::bigint::text as v
    from schools s left join school_logos l on l.school_id = s.id
    where s.id = app.current_school_id()`);
  return { color: r?.color ?? null, logoVersion: r?.v ?? null };
}

/** Once per request, for the page layout. */
export const brandFor = cache((userId: number, schoolId: number) => withContext({ userId, schoolId } satisfies DbContext, schoolBrand));

/** The colour and logo for PDFs of the current school. */
export async function pdfBrand(tx: Tx): Promise<PdfBrand> {
  const r = await one<{ color: string | null; content_type: string | null; data: Buffer | null }>(tx, sql`
    select s.brand_color as color, l.content_type, l.data
    from schools s left join school_logos l on l.school_id = s.id
    where s.id = app.current_school_id()`);
  return {
    accent: brandPalette(r?.color ?? DEFAULT_BRAND).accent,
    logo: r?.data ? { data: r.data, format: r.content_type === "image/png" ? "png" : "jpg" } : null,
  };
}

export const DEFAULT_PDF_BRAND: PdfBrand = { accent: DEFAULT_BRAND, logo: null };

export function logoResponse(logo: { content_type: string; data: Buffer } | null | undefined) {
  if (!logo) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(logo.data), {
    headers: {
      "Content-Type": logo.content_type,
      // The page links to it with ?v=<last change>, so it can be kept for a day.
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline",
    },
  });
}
