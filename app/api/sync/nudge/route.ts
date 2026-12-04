import { NextResponse } from "next/server";
import { databaseConfigured } from "@/db/binding";
import { assertSameOrigin, handler, HttpError } from "@/lib/http";
import { currentUserId } from "@/lib/session";
import { syncDue } from "@/lib/sync";

export const dynamic = "force-dynamic";

/**
 * Pulls fresh data for every connection that is due, and nothing else.
 *
 * The problem this solves: the daily cron runs early, and a member who wakes
 * at 09:00 has no sleep data in Fitbit yet when it looks. The 15-minute cron
 * (worker.ts) is the scheduler for that; the signed-in screens add to it, so
 * a board or TV somebody is looking at is fresh without waiting for the next
 * tick.
 *
 * Each connection has its own cadence (lib/sync.ts CADENCE_MINUTES); WHOOP
 * strain polling is left to the 15-minute cron, so a screen left open adds
 * no WHOOP calls on top of it. Runs
 * claim a connection before touching the provider so overlapping nudges
 * never refresh the same token twice. The response carries counts only.
 * The session check refuses anonymous callers; the origin check also
 * protects signed-in browsers against cross-site requests.
 */
/**
 * One isolate starts at most one nudge in this window. Authentication happens
 * before this shortcut, so a revoked session cannot reuse a cached success.
 */
const NUDGE_INTERVAL_MS = 15_000;
let lastNudgeAt = 0;

export const POST = handler(async (req) => {
  assertSameOrigin(req);
  if (!(await currentUserId())) throw new HttpError(401, "unauthorized");
  if (!databaseConfigured()) return NextResponse.json({ skipped: "not configured" });
  const now = Date.now();
  if (now - lastNudgeAt < NUDGE_INTERVAL_MS) return NextResponse.json({ skipped: "recent" });
  lastNudgeAt = now;

  const results = await syncDue();
  for (const r of results) {
    if (r.errors.length) console.error(`Nudge sync ${r.source} for ${r.userId}: ${r.errors.join("; ")}`);
  }
  return NextResponse.json({
    attempted: results.length,
    errors: results.filter((r) => r.errors.length > 0).length,
  });
});
