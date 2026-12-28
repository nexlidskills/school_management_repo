import type { ReactNode } from "react";
import Link from "next/link";
import { logout } from "@/app/actions/auth";
import { NavLinks, type NavItem } from "./nav-links";

export function Shell({
  brandSub, nav, userName, userRole, contextLabel, switchHref, school, brandCss, children,
}: {
  brandSub: string; nav: NavItem[]; userName: string; userRole: string; contextLabel?: string;
  switchHref?: string;
  /** A school's own name and logo, shown in place of Termly's name. */
  school?: { name: string; logoUrl: string | null };
  /** The school's colours (see branding-colors). */
  brandCss?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid min-h-screen grid-cols-[minmax(0,1fr)] md:grid-cols-[236px_minmax(0,1fr)]">
      {brandCss ? <style>{brandCss}</style> : null}
      <aside className="sticky top-0 z-10 flex min-w-0 items-center gap-2 bg-side px-3 py-2 text-white md:h-screen md:flex-col md:items-stretch md:overflow-y-auto md:py-5">
        {school ? (
          <Link href="/" className="hidden px-2.5 pb-4 md:block">
            {school.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={school.logoUrl} alt="" className="mb-2 h-16 w-16 rounded-lg bg-white object-contain p-1" />
            ) : null}
            <span className="block font-serif text-xl leading-tight font-bold">{school.name}</span>
            <span className="mt-1 block text-[12px] opacity-70">on Termly</span>
          </Link>
        ) : (
          <Link href="/" className="hidden px-2.5 pb-4 md:block">
            <span className="block font-serif text-2xl font-bold">Termly</span>
            <span className="mt-1 block text-[13px] opacity-80">{brandSub}</span>
          </Link>
        )}
        <NavLinks items={nav} />
      </aside>
      <div className="min-w-0">
        <header className="flex flex-wrap items-center gap-3 border-b border-rule px-[max(3vw,16px)] py-3">
          {school?.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={school.logoUrl} alt="" className="h-8 w-8 rounded bg-white object-contain p-0.5 md:hidden" />
          ) : null}
          {contextLabel ? <span className="chip">{contextLabel}</span> : null}
          <span className="flex-1" />
          <div className="text-right leading-tight">
            <b className="block">{userName}</b>
            <small className="text-[13px] text-muted">{userRole}</small>
          </div>
          {switchHref ? <Link href={switchHref} className="btn btn-ghost btn-sm">Switch</Link> : null}
          {school ? <Link href="/notifications" className="btn btn-ghost btn-sm" aria-label="Phone notifications" title="Phone notifications">🔔</Link> : null}
          <Link href="/account/password" className="btn btn-ghost btn-sm">Password</Link>
          <form action={logout}><button className="btn btn-ghost btn-sm">Sign out</button></form>
        </header>
        <main className="max-w-[1240px] px-[max(3vw,16px)] pt-6 pb-16">{children}</main>
      </div>
    </div>
  );
}
