import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-lg px-6 py-20">
      <h1 className="text-3xl">Page not found</h1>
      <p className="mt-3 text-muted">This page does not exist, or you do not have access to it.</p>
      <p className="mt-6"><Link href="/dashboard" className="btn">Go to your dashboard</Link></p>
    </main>
  );
}
