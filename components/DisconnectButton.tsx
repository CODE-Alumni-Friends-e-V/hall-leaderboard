"use client";

import { useState } from "react";

/** The destructive row: one tap arms it, a second confirms. */
export default function DisconnectButton() {
  const [arming, setArming] = useState(false);

  if (!arming) {
    return (
      <button onClick={() => setArming(true)} className="flex h-[52px] w-full items-center px-5 text-left text-[17px] text-down">
        Disconnect and delete my data
      </button>
    );
  }
  return (
    <div className="flex flex-col gap-3 bg-down-wash px-5 py-4">
      <p className="text-[15px] leading-relaxed">
        This revokes our access to your device and permanently deletes your account and every synced day. It cannot be undone.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <form method="post" action="/api/me/disconnect">
          <button className="rounded-xl bg-[var(--down-text)] px-4 py-2.5 text-[15px] font-semibold text-white hover:opacity-90">Yes, delete everything</button>
        </form>
        <button onClick={() => setArming(false)} className="rounded-xl px-3 py-2.5 text-[15px] font-medium text-label-2 hover:text-label">
          Cancel
        </button>
      </div>
    </div>
  );
}
