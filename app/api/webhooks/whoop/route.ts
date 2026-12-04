import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db, schema } from "@/db";
import { databaseConfigured } from "@/db/binding";
import { afterResponse, fail, readTextBounded, toResponse } from "@/lib/http";
import { syncNow } from "@/lib/sync";
import { isConfigured, verifyWebhookSignature, type WhoopWebhookEvent } from "@/lib/whoop";

export const dynamic = "force-dynamic";

/** A WHOOP event is a few hundred bytes; anything near this is not one. */
const MAX_WEBHOOK_BYTES = 64 * 1024;

/**
 * WHOOP tells us the moment a member's night is scored.
 *
 * This is why a WHOOP member's sleep and recovery do not wait for a poll: the
 * daily cron would leave them reading yesterday, and a push costs one request,
 * only when there is something new. Polling covers what a push cannot: the
 * day's strain, for which WHOOP sends nothing, and a night whose webhook never
 * came (lib/sync.ts CADENCE_MINUTES and whoopStrainMinutes).
 *
 * WHOOP wants a 2XX within about a second, which is less than a sync takes
 * (token refresh plus three reads), and the event carries no data, only an
 * id. So this verifies, flags the member, answers, and pulls them straight
 * after the answer has gone out. The flag is the fallback: if another run
 * holds the connection when that pull tries to claim it, the flag stays
 * raised and the next run sees it. A pull cut short after claiming has
 * already cleared the flag, so that member waits for the lease to expire and
 * the next due poll, webhook or daily full sync (lib/sync.ts).
 */
export async function POST(req: NextRequest) {
  // Unsigned requests are refused before a byte of the body is read: they
  // reach this route without the API limiter (lib/worker-rate-limit.ts).
  const signature = req.headers.get("x-whoop-signature");
  const timestamp = req.headers.get("x-whoop-signature-timestamp");
  if (!signature || !timestamp) return NextResponse.json({ error: "bad signature" }, { status: 401 });

  // Limit the stream before signature verification and preserve the original JSON.
  let rawBody: string;
  try {
    rawBody = await readTextBounded(req, MAX_WEBHOOK_BYTES);
  } catch (error) {
    const response = toResponse(error);
    if (response) return response;
    throw error;
  }

  if (!isConfigured() || !databaseConfigured()) {
    // Nothing we can verify against. Refuse rather than accept blindly.
    return fail(503, "not configured");
  }

  const ok = verifyWebhookSignature(rawBody, signature, timestamp);
  if (!ok) {
    return NextResponse.json({ error: "bad signature" }, { status: 401 });
  }

  let event: WhoopWebhookEvent;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "malformed body" }, { status: 400 });
  }
  // A signed `null` or a bare string is still not an event.
  if (!event || typeof event !== "object") return NextResponse.json({ error: "malformed body" }, { status: 400 });

  // Sleep and recovery obviously matter. Workouts matter too, since the TV
  // shows a live day strain: the workout itself is not stored, but a scored
  // workout means the day's cycle strain just moved, so it is the exact
  // moment a re-pull is worth it. Without this, a WHOOP member's strain
  // froze at its wake-up value until the next morning's cron.
  const interesting =
    event.type?.startsWith("sleep.") ||
    event.type?.startsWith("recovery.") ||
    event.type?.startsWith("workout.");
  if (!interesting) {
    return NextResponse.json({ received: event.type, action: "none" });
  }

  const [identity] = await db()
    .select()
    .from(schema.identities)
    .where(
      and(
        eq(schema.identities.provider, "whoop"),
        eq(schema.identities.providerUserId, String(event.user_id)),
      ),
    );

  // A member who disconnected is not an error on WHOOP's side. Acknowledge, or
  // they will keep retrying something we will never act on.
  if (!identity) {
    return NextResponse.json({ received: event.type, action: "unknown member" });
  }

  await db()
    .update(schema.oauthTokens)
    .set({ syncRequestedAt: new Date() })
    .where(
      and(
        eq(schema.oauthTokens.userId, identity.userId),
        eq(schema.oauthTokens.provider, "whoop"),
      ),
    );

  afterResponse(() => syncNow(identity.userId, "whoop"));
  return NextResponse.json({ received: event.type, action: "sync started" });
}
