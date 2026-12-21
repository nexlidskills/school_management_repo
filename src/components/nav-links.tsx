"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export type NavItem = { href: string; label: string; muted?: boolean; badge?: number };

export function NavLinks({ items }: { items: NavItem[] }) {
  const path = usePathname();
  return (
    <nav className="flex gap-1 overflow-x-auto md:flex-col">
      {items.map((i) => {
        const on = path === i.href || (i.href !== "/dashboard" && i.href !== "/platform" && path.startsWith(i.href + "/"));
        return (
          <Link key={i.href} href={i.href} aria-current={on ? "page" : undefined}
            className={`flex min-h-[42px] flex-none items-center whitespace-nowrap rounded-lg px-3 font-medium ${
              on ? "bg-white font-bold text-[#0b5d63]" : "text-white/90 hover:bg-white/10"} ${i.muted && !on ? "opacity-60" : ""}`}>
            {i.label}
            {i.badge ? (
              <span className="ml-2 rounded-full bg-[#f2b134] px-2 text-xs font-bold text-[#14161a]" aria-label={`${i.badge} unread`}>{i.badge}</span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
