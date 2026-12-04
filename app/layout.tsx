import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { Inter, Inter_Tight, M_PLUS_Rounded_1c } from "next/font/google";
import { headers } from "next/headers";
import Link from "next/link";
import CodeLogo from "@/components/CodeLogo";
import SiteNav from "@/components/SiteNav";
import TabBar from "@/components/TabBar";
import ThemeToggle from "@/components/ThemeToggle";
import { db, schema } from "@/db";
import { SITE_TITLE } from "@/lib/copy";
import { THEME_STORAGE_KEY } from "@/lib/theme";
import { currentUserId } from "@/lib/session";
import "./globals.css";

// Apple devices render SF Pro and SF Pro Rounded (the first names in the
// stacks in globals.css). Everywhere else, the TV included, these stand in:
// Inter for words, Inter Tight for large titles, M PLUS Rounded 1c for scores.
const inter = Inter({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-inter" });
const interTight = Inter_Tight({ subsets: ["latin"], weight: ["700"], variable: "--font-inter-tight" });
// A CJK family split into many unicode-range files: preloading would fetch
// them all, so the browser is left to download only the Latin one it uses.
const rounded = M_PLUS_Rounded_1c({ subsets: ["latin"], weight: ["700", "800"], variable: "--font-rounded", preload: false, display: "swap" });

export const metadata: Metadata = {
  title: SITE_TITLE,
  description: "The hall leaderboard: scores and ranks from members' wearables, never raw data.",
  robots: { index: false, follow: false },
  // A static file in public/, not app/icon.svg: the asset layer serves it
  // without invoking the Worker, so it is free and never counted as a render.
  icons: { icon: { url: "/icon.svg", type: "image/svg+xml" } },
};

/**
 * Applied before paint so a light-mode member never sees a dark flash.
 * Dark needs no attribute — it is the default theme. This is a static
 * constant — nothing user-controlled ever reaches the inline script — and it
 * carries the request's CSP nonce (middleware.ts), the only way an inline
 * script may run.
 */
const themeInit = `try{if(localStorage.getItem("${THEME_STORAGE_KEY}")==="light")document.documentElement.dataset.theme="light"}catch(e){}`;

/**
 * The first letter of the signed-in member's name, for the avatar in the
 * header. Only the letter is sent to the browser: every page carries the
 * header, /tv included, and a screen left signed in would otherwise carry
 * the member's full name in its page data.
 */
async function viewerInitial(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  try {
    const [user] = await db().select({ displayName: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, userId));
    return Array.from(user?.displayName.trim() ?? "")[0]?.toUpperCase() ?? null;
  } catch {
    return null;
  }
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const userId = await currentUserId();
  const initial = await viewerInitial(userId);
  // Sync in Next 14, async in 15; awaiting either works.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    // suppressHydrationWarning: the inline script sets data-theme before React hydrates.
    <html lang="en" className={`${inter.variable} ${interTight.variable} ${rounded.variable}`} suppressHydrationWarning>
      <body className="flex min-h-screen flex-col">
        {/* Browsers hide nonce attributes from DOM reads; the nonce property remains intact. */}
        <script suppressHydrationWarning nonce={nonce} dangerouslySetInnerHTML={{ __html: themeInit }} />
        <a href="#main-content" className="skip-link">Skip to content</a>
        <header className="site-header">
          <div className="site-header-inner">
            <Link prefetch={false} href="/" className="site-brand" aria-label="Leaderboard home">
              <CodeLogo height={16} />
              <span className="text-[17px] font-medium text-label-2">{SITE_TITLE}</span>
            </Link>
            <SiteNav loggedIn={Boolean(userId)} initial={initial} />
          </div>
        </header>
        <main id="main-content" tabIndex={-1} className="site-main">{children}</main>
        <footer className="site-footer">
          <p>Other members see scores and ranks. Your raw health numbers stay on your own page.</p>
          <nav aria-label="Footer" className="flex items-center gap-6">
            <Link prefetch={false} href="/about" className="font-medium hover:text-label">How it works</Link>
            <Link prefetch={false} href="/privacy" className="font-medium hover:text-label">Privacy</Link>
            <ThemeToggle />
          </nav>
        </footer>
        <TabBar loggedIn={Boolean(userId)} />
      </body>
    </html>
  );
}
