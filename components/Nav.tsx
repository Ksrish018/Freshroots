"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { UserChip } from "./UserChip";

const LINKS = [
  { href: "/", label: "Overview" },
  { href: "/pipeline", label: "Pipeline" },
  { href: "/review", label: "Review" },
  { href: "/orders", label: "Orders" },
  { href: "/losses", label: "Losses & kill switch" },
  { href: "/data", label: "Data health" },
];

export function Nav() {
  const path = usePathname();
  return (
    <header className="sticky top-0 z-30 border-b border-white/10 bg-hero/95 text-stone-100 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3 sm:px-6">
        <Link href="/" className="flex shrink-0 items-center gap-2">
          <svg viewBox="0 0 32 32" className="size-7" aria-hidden><rect width="32" height="32" rx="6" fill="#241a13" /><path d="M9 22c0-7 5-12 14-12-1 8-6 13-14 12z" fill="#fe4b1e" /></svg>
          <span className="tight text-[17px] font-semibold">freshroots<span className="text-stone-400 font-normal"> · planner</span></span>
        </Link>
        <nav className="no-scrollbar -mx-1 flex flex-1 gap-1 overflow-x-auto px-1 text-sm">
          {LINKS.map((l) => {
            const active = l.href === "/" ? path === "/" : path.startsWith(l.href) || (l.href === "/review" && path.startsWith("/sku"));
            return (
              <Link key={l.href} href={l.href}
                className={`whitespace-nowrap rounded-sm px-3 py-1.5 transition ${active ? "bg-white/10 text-white" : "text-stone-400 hover:text-white"}`}>
                {l.label}
              </Link>
            );
          })}
        </nav>
        <UserChip />
      </div>
    </header>
  );
}
