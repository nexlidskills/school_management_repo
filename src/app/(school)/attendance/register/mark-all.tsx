"use client";

/** Sets every student on the register to the same mark (most days, everyone is present). */
export function MarkAll({ mark = "present", label = "Mark everyone present" }: { mark?: string; label?: string }) {
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      onClick={(e) => {
        const form = e.currentTarget.closest("form");
        form?.querySelectorAll<HTMLInputElement>(`input[type=radio][value=${mark}]`).forEach((r) => { r.checked = true; });
      }}
    >
      {label}
    </button>
  );
}
