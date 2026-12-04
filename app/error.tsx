"use client";

import Link from "next/link";
import { useEffect } from "react";

/** Nobody stands next to the hall TV; a failed refresh retries itself. */
const RETRY_MS = 30_000;

export default function PageError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    const timer = setTimeout(reset, RETRY_MS);
    return () => clearTimeout(timer);
  }, [reset]);
  return (
    <section className="empty-state" role="alert">
      <h1 className="section-title">This page couldn&apos;t load</h1>
      <p>It tries again by itself in 30 seconds, or you can try now.</p>
      <div className="mt-8 flex flex-col items-center gap-3">
        <button onClick={reset} className="btn-primary">Try again</button>
        <Link prefetch={false} href="/" className="text-[15px] font-medium text-label-2 hover:text-label">Back to the boards</Link>
      </div>
    </section>
  );
}
