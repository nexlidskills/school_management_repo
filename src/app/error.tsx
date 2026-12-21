"use client";

import Link from "next/link";

/** Shown when a page fails unexpectedly. No details are shown; the reference helps the Termly team find the server log. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto max-w-lg px-6 py-20">
      <h1 className="text-3xl">Something went wrong</h1>
      <p className="mt-3 text-muted">
        The page could not be loaded. If you were saving something, check whether it was saved before entering it again. If it
        keeps happening, contact the Termly team{error.digest ? <> and quote reference <b className="text-ink">{error.digest}</b></> : null}.
      </p>
      <p className="mt-6 flex gap-3">
        <button type="button" className="btn" onClick={() => reset()}>Try again</button>
        <Link href="/dashboard" className="btn btn-ghost">Go to your dashboard</Link>
      </p>
    </main>
  );
}
