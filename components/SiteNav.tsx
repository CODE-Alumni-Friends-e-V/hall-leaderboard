"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export default function SiteNav({ loggedIn, initial }: { loggedIn: boolean; initial: string | null }) {
  const pathname = usePathname();
  const current = (href: string) => (pathname === href ? "page" : undefined);
  return (
    <nav aria-label="Main navigation" className="site-nav">
      <Link prefetch={false} href="/" aria-current={current("/")} className="nav-link">Boards</Link>
      <Link prefetch={false} href="/about" aria-current={current("/about")} className="nav-link">How it works</Link>
      <Link prefetch={false} href="/tv" aria-current={current("/tv")} className="nav-link nav-link-wide">TV</Link>
      {loggedIn ? (
        <Link prefetch={false} href="/me" aria-current={current("/me")} className="nav-avatar" aria-label="My dashboard" title="My dashboard">
          {initial ?? "M"}
        </Link>
      ) : (
        <Link prefetch={false} href="/connect" aria-current={current("/connect")} className="join-link">Join</Link>
      )}
    </nav>
  );
}
