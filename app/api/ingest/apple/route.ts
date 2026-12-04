import { and, eq, isNull } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db, schema } from "@/db";
import { appleEnabled } from "@/lib/accounts";
import { hashToken, parseAppleDays, readPayload } from "@/lib/apple";
import { fail, readJsonBounded, toResponse } from "@/lib/http";
import { writeMetrics } from "@/lib/sync";

export const dynamic = "force-dynamic";

/** A Health Auto Export post for a few months is well under this. */
const MAX_INGEST_BYTES = 512 * 1024;

/**
 * Where an iPhone posts its Health data.
 *
 * Apple exposes no server API, so this is the only inbound-write path in the
 * app. It goes through exactly the same merge-and-upsert as the pull providers
 * (writeMetrics), which is what keeps a second device from overwriting a first:
 * rows are keyed by source, and lib/resolve.ts decides which one wins at read
 * time.
 */
export async function POST(req: NextRequest) {
  if (!appleEnabled()) return fail(404, "not found");
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) {
    return NextResponse.json({ error: "missing bearer token" }, { status: 401 });
  }

  const [pairing] = await db()
    .select()
    .from(schema.applePairings)
    .where(
      and(
        eq(schema.applePairings.tokenHash, hashToken(token)),
        isNull(schema.applePairings.revokedAt),
      ),
    );
  if (!pairing) {
    return NextResponse.json({ error: "unknown or revoked token" }, { status: 401 });
  }

  let read;
  try {
    read = readPayload(await readJsonBounded(req, MAX_INGEST_BYTES));
  } catch (e) {
    return toResponse(e) ?? fail(400, e instanceof Error ? e.message : "could not read body");
  }

  const parsed = parseAppleDays(read.days);
  const perDate = parsed.perDate;
  const warnings = [...read.warnings, ...parsed.warnings];
  const updatedDates = await writeMetrics(
    pairing.userId,
    "apple",
    perDate,
    [...perDate.keys()],
  );

  await db()
    .update(schema.applePairings)
    .set({ lastSeenAt: new Date() })
    .where(eq(schema.applePairings.id, pairing.id));

  return NextResponse.json({ accepted: updatedDates.length, dates: updatedDates, warnings });
}
