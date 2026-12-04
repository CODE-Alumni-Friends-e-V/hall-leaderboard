import { gte } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db, schema } from "@/db";
import { SOURCES, type Source } from "@/db/schema";
import { isoDaysAgo } from "@/lib/clock";
import { fail, timingSafeEqualStrings } from "@/lib/http";
import { medianDayStrainBySource } from "@/lib/scores";
import { syncAllUsers, syncDue } from "@/lib/sync";

export const dynamic = "force-dynamic";

/**
 * The daily sync, called by the scheduler with `Authorization: Bearer
 * <CRON_SECRET>` (the Worker's cron trigger; a curl with the same header works
 * for a manual run). It pulls every connection it can claim. Between runs,
 * open screens keep data fresh through /api/sync/nudge.
 *
 * `?source=google` limits the run to one provider. `?mode=due` is the
 * 15-minute cron: only what is due (lib/sync.ts syncDue), with WHOOP strain
 * polls when `&strain=1`. The Worker decides that from the month's usage
 * (lib/usage-budget.ts) and passes it here, behind the same secret.
 *
 * The response is counts plus a per-connection ok flag; provider error text
 * goes to the server log, not to whoever holds the secret.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const header = req.headers.get("authorization") ?? "";
  if (!secret || !timingSafeEqualStrings(header, `Bearer ${secret}`)) return fail(401, "unauthorized");

  const requested = req.nextUrl.searchParams.get("source");
  if (requested && !SOURCES.includes(requested as Source)) {
    return fail(400, `unknown source; expected one of ${SOURCES.join(", ")}`);
  }

  const due = req.nextUrl.searchParams.get("mode") === "due";
  const results = due
    ? await syncDue(new Date(), { strainPolling: req.nextUrl.searchParams.get("strain") === "1" })
    : await syncAllUsers((requested as Source) ?? undefined);
  for (const r of results) {
    if (r.errors.length) console.error(`Cron sync ${r.source} for ${r.userId}: ${r.errors.join("; ")}`);
  }
  const counts = {
    synced: results.length,
    withErrors: results.filter((r) => r.errors.length > 0).length,
  };
  // Every 15 minutes the counts are enough; the calibration read is for the daily run.
  if (due) return NextResponse.json({ mode: "due", ...counts });

  // Median day strain per source, last 14 days. If one device's median sits
  // well above another's, the zone weights need adjusting — see ZONE_WEIGHTS.
  const recent = await db()
    .select({
      source: schema.dailyMetrics.source,
      dayLoad: schema.dailyMetrics.dayLoad,
      activeZoneMinutes: schema.dailyMetrics.activeZoneMinutes,
    })
    .from(schema.dailyMetrics)
    .where(gte(schema.dailyMetrics.date, isoDaysAgo(14)));

  return NextResponse.json({
    source: requested ?? "all",
    ...counts,
    calibration: medianDayStrainBySource(recent),
    results: results.map((r) => ({ source: r.source, ok: r.errors.length === 0 })),
  });
}
