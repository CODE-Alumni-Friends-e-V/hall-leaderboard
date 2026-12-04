import { and, desc, eq, gte } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db, schema } from "@/db";
import { universityStatus } from "@/lib/accounts";
import { isoDaysAgo, todayIso } from "@/lib/clock";
import { getLeaderboardData } from "@/lib/leaderboards";
import { memberView } from "@/lib/me";
import { prioritiesFor, resolveRows } from "@/lib/resolve";
import { currentUserId } from "@/lib/session";
import MeView from "./MeView";

export const dynamic = "force-dynamic";

/** The member's own page: the only place their raw numbers appear. */
export default async function MePage({ searchParams }: { searchParams: Promise<{ welcome?: string; error?: string; trend?: string }> }) {
  const { welcome, error, trend } = await searchParams;
  const userId = await currentUserId();
  if (!userId) redirect("/connect");

  const [user] = await db().select().from(schema.users).where(eq(schema.users.id, userId));
  if (!user) redirect("/connect");

  const [tokens, identities, rawRows, boards] = await Promise.all([
    db().select().from(schema.oauthTokens).where(eq(schema.oauthTokens.userId, userId)),
    db().select().from(schema.identities).where(eq(schema.identities.userId, userId)),
    // Bounded by date, not by row count: with several devices a single day can
    // produce several rows, and a LIMIT would slice one of them off mid-day.
    db()
      .select()
      .from(schema.dailyMetrics)
      .where(and(eq(schema.dailyMetrics.userId, userId), gte(schema.dailyMetrics.date, isoDaysAgo(35))))
      .orderBy(desc(schema.dailyMetrics.date)),
    getLeaderboardData(userId),
  ]);
  const rows = resolveRows(rawRows, prioritiesFor([user], identities).get(userId)!).reverse();

  return (
    <MeView
      user={user}
      tokens={tokens}
      view={memberView(user, rows, boards)}
      boards={boards}
      university={universityStatus() === "on"}
      today={todayIso()}
      welcome={Boolean(welcome)}
      error={error}
      trend={trend}
    />
  );
}
