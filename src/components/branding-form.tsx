"use client";

import { startTransition, useActionState, useState } from "react";
import { saveBranding } from "@/app/actions/branding";
import type { FormState } from "@/app/actions/auth";
import { BRAND_PRESETS, DEFAULT_BRAND, brandPalette, isHex } from "@/lib/branding-colors";
import { Notice } from "./ui";

/** Logos are shown small: shrink large images to at most 600 px, keeping PNG transparency when it fits. */
async function shrinkLogo(file: File): Promise<File> {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return file;
  if (file.size <= 512 * 1024 && Math.max(bmp.width, bmp.height) <= 1000) return file;
  const scale = Math.min(1, 600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  const as = (type: string) => new Promise<Blob | null>((res) => c.toBlob(res, type, 0.9));
  let blob = await as("image/png");
  if (!blob || blob.size > 512 * 1024) blob = await as("image/jpeg");
  return blob ? new File([blob], "logo" + (blob.type === "image/png" ? ".png" : ".jpg"), { type: blob.type }) : file;
}

export function BrandingForm({ schoolId, schoolName, color, logoUrl }: {
  /** Set when the platform administrator edits a school. */
  schoolId?: number; schoolName: string; color: string | null; logoUrl: string | null;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveBranding, undefined);
  const [pick, setPick] = useState(color ?? DEFAULT_BRAND);
  const [preview, setPreview] = useState<string | null>(logoUrl);
  const [file, setFile] = useState<File | null>(null);
  const [remove, setRemove] = useState(false);
  const p = brandPalette(isHex(pick) ? pick : DEFAULT_BRAND);
  const shown = remove ? null : preview;

  return (
    <form
      className="grid gap-5"
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData();
        if (schoolId) fd.set("school_id", String(schoolId));
        fd.set("color", pick === DEFAULT_BRAND ? "" : pick);
        if (file && !remove) fd.set("logo", await shrinkLogo(file));
        if (remove) fd.set("remove_logo", "on");
        startTransition(() => action(fd));
      }}
    >
      {state?.error ? <Notice tone="error">{state.error}</Notice> : null}
      {state?.ok ? <Notice tone="ok">{state.ok}</Notice> : null}

      <fieldset>
        <legend className="mb-2 font-semibold">School colour</legend>
        <div className="flex flex-wrap gap-2">
          {BRAND_PRESETS.map((c) => (
            <button key={c.hex} type="button" title={c.name} aria-label={c.name} aria-pressed={pick === c.hex}
              onClick={() => setPick(c.hex)}
              className={`h-9 w-9 rounded-full border-2 ${pick === c.hex ? "border-ink ring-2 ring-offset-2" : "border-transparent"}`}
              style={{ background: c.hex }} />
          ))}
          <label className="flex items-center gap-2 text-sm">
            <input type="color" value={isHex(pick) ? pick : DEFAULT_BRAND} onChange={(e) => setPick(e.target.value.toLowerCase())}
              className="h-9 w-12 cursor-pointer rounded border border-rule bg-transparent" aria-label="Any colour" />
            Any colour
          </label>
        </div>
        <p className="mt-2 text-xs text-muted">Termly adjusts the shade where needed so text stays easy to read, in light and dark mode.</p>
      </fieldset>

      <fieldset>
        <legend className="mb-2 font-semibold">Logo</legend>
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex h-20 w-20 items-center justify-center rounded-lg border border-rule bg-white">
            {shown ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={shown} alt="Logo preview" className="max-h-[72px] max-w-[72px] object-contain" />
            ) : <span className="text-xs text-[#5a636b]">No logo</span>}
          </div>
          <div className="grid gap-2 text-sm">
            <input type="file" accept="image/png,image/jpeg" className="input py-2"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                setFile(f); setRemove(false);
                if (f) setPreview(URL.createObjectURL(f));
              }} />
            <span className="text-xs text-muted">PNG (best, with a transparent background) or JPEG. Large images are made smaller automatically.</span>
            {logoUrl ? (
              <label className="flex items-center gap-2"><input type="checkbox" checked={remove} onChange={(e) => setRemove(e.target.checked)} /> Remove the logo</label>
            ) : null}
          </div>
        </div>
      </fieldset>

      <div>
        <p className="mb-2 font-semibold">Preview</p>
        <div className="flex max-w-md overflow-hidden rounded-lg border border-rule">
          <div className="w-40 p-3 text-white" style={{ background: p.side }}>
            {shown ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={shown} alt="" className="mb-2 h-10 w-10 rounded bg-white object-contain p-0.5" />
            ) : null}
            <div className="font-serif text-sm leading-tight font-bold">{schoolName}</div>
            <div className="mt-2 rounded bg-white px-2 py-1 text-xs font-bold" style={{ color: p.side }}>Dashboard</div>
            <div className="px-2 py-1 text-xs opacity-90">Students</div>
          </div>
          <div className="flex-1 bg-white p-3 text-[#14161a]">
            <div className="mb-2 border-b-2 pb-1 text-sm font-bold" style={{ borderColor: p.accent, color: p.accent }}>{schoolName}</div>
            <div className="mb-2 text-xs text-[#5a636b]">Report cards and receipts use this colour.</div>
            <span className="inline-block rounded px-2 py-1 text-xs font-bold text-white" style={{ background: p.accent }}>Button</span>
          </div>
        </div>
      </div>

      <div><button className="btn" disabled={pending}>{pending ? "Saving…" : "Save logo and colour"}</button></div>
    </form>
  );
}
