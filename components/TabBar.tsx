"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import Icon, { type IconName } from "./Icon";

/**
 * The phone's navigation: a tab bar at the bottom, where a thumb reaches,
 * as on iPhone. Hidden from the small breakpoint up, where the header nav
 * takes over, and on the TV.
 */
export default function TabBar({ loggedIn }: { loggedIn: boolean }) {
  const pathname = usePathname();
  // Joining is a focused flow, like onboarding on iPhone: no tabs to wander off to.
  if (pathname.startsWith("/connect")) return null;
  const tabs: { href: string; label: string; icon: IconName }[] = [
    { href: "/", label: "Boards", icon: "trophy" },
    { href: "/about", label: "How it works", icon: "info" },
    loggedIn ? { href: "/me", label: "Me", icon: "circle-user" } : { href: "/connect", label: "Join", icon: "log-in" },
  ];
  return (
    <nav aria-label="Tabs" className="tab-bar">
      {tabs.map((tab) => {
        const current = pathname === tab.href || (tab.href === "/" && pathname.startsWith("/members/"));
        return (
          <Link prefetch={false} key={tab.href} href={tab.href} aria-current={current ? "page" : undefined} className={`flex w-[100px] flex-col items-center gap-[3px] text-[10px] font-semibold ${current ? "text-label" : "text-label-3"}`}>
            <Icon name={tab.icon} size={26} strokeWidth={1.75} />
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
