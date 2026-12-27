"use client";

import { useEffect, useState } from "react";

/**
 * Print or download report cards for a class: the students ticked in the
 * table below (their boxes belong to this form), or the whole class.
 */
export function ReportCardsBar({ batchId, total }: { batchId: number; total: number }) {
  const formId = `cards-${batchId}`;
  const [ticked, setTicked] = useState(0);
  useEffect(() => {
    const count = () => setTicked(document.querySelectorAll(`input[form="${formId}"][name="s"]:checked`).length);
    document.addEventListener("change", count);
    return () => document.removeEventListener("change", count);
  }, [formId]);
  const what = ticked ? `${ticked} ticked` : `all ${total}`;

  return (
    <form id={formId} method="get" action={`/results/class/${batchId}/report-cards`} target="_blank"
      className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-rule bg-soft p-3">
      <span className="mr-auto text-sm"><b>Report cards:</b> tick students below, or leave all unticked for the whole class.</span>
      <button className="btn btn-sm">Print {what}</button>
      <button className="btn btn-ghost btn-sm" name="download" value="1">Download {what} (PDF)</button>
      {ticked ? (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => {
          document.querySelectorAll<HTMLInputElement>(`input[form="${formId}"][name="s"]`).forEach((i) => { i.checked = false; });
          setTicked(0);
        }}>Untick all</button>
      ) : null}
    </form>
  );
}

/** Ticks or unticks every student in the table. */
export function TickAll({ batchId }: { batchId: number }) {
  const formId = `cards-${batchId}`;
  return (
    <input type="checkbox" aria-label="Tick every student" className="size-4 accent-teal" onChange={(e) => {
      document.querySelectorAll<HTMLInputElement>(`input[form="${formId}"][name="s"]`).forEach((i) => { i.checked = e.target.checked; });
      document.dispatchEvent(new Event("change"));
    }} />
  );
}
