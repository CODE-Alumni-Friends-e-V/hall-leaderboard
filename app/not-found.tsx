import Link from "next/link";

/**
 * The app's own 404. Without this file Next renders its unstyled default
 * page, which drops the header, the theme and the footer — the one page a
 * mistyped QR link or an old bookmark lands on should still look like the
 * board and offer a way in.
 */
export default function NotFound() {
  return (
    <section className="empty-state">
      <h1 className="section-title">There is no page at this address</h1>
      <p>The link may be old, or the address mistyped. The boards are one tap away.</p>
      <div className="mt-8 flex flex-col items-center gap-3">
        <Link prefetch={false} href="/" className="btn-primary">Back to the boards</Link>
        <Link prefetch={false} href="/connect" className="text-[15px] font-medium text-label-2 hover:text-label">Join the leaderboard</Link>
      </div>
    </section>
  );
}
