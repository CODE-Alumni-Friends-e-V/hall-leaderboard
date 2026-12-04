import { createHash } from "crypto";
import { headers } from "next/headers";
import CodeLogo from "@/components/CodeLogo";
import QrJoinBadge from "@/components/QrJoinBadge";
import SyncNudge from "@/components/SyncNudge";
import TvRotator, { type Slide } from "@/components/TvRotator";
import { universityStatus } from "@/lib/accounts";
import { appUrl } from "@/lib/http";
import { getLeaderboardData } from "@/lib/leaderboards";
import { currentUserId } from "@/lib/session";
import { Rings } from "@/components/Ring";
import { boardDateLabel } from "@/lib/daily-boards";
import { todayIso } from "@/lib/clock";
import { METRIC } from "@/lib/theme";
import Poster, { TvHeader } from "./Poster";
import { buildPosters, titleOf, type PosterSpec } from "./posters";
import WelcomeSlide from "./WelcomeSlide";
import DailyRecap from "./DailyRecap";

export const dynamic = "force-dynamic";

/** The rotation never goes faster than this; anything quicker is unreadable from the hall. */
const MIN_INTERVAL_SEC = 5;

function seconds(raw: string | undefined, fallback: number, minimum: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.min(3600, Math.max(minimum, value)) : fallback;
}

/** Each poster kind's slide. */
function slideFor(p: PosterSpec): Slide["node"] {
  switch (p.kind) {
    case "welcome":
      return <WelcomeSlide newcomer={p.newcomer} scores={p.scores} />;
    case "recap":
      return <DailyRecap edition={p.edition} pageIndex={p.pageIndex} pageCount={p.pageCount} />;
    case "poster":
      return <Poster spec={p} />;
    default:
      return p satisfies never;
  }
}

/**
 * The hall TV: one question per slide, answered in three seconds from ten
 * metres. The slides are data (app/tv/posters.ts); this page fetches,
 * numbers and renders. Raw health numbers never appear here.
 */
export default async function TvPage({
  searchParams,
}: {
  searchParams: Promise<{ interval?: string; refresh?: string; theme?: string }>;
}) {
  const [data, params, userId] = await Promise.all([getLeaderboardData(), searchParams, currentUserId()]);
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const intervalSec = seconds(params.interval, 20, MIN_INTERVAL_SEC);
  const refreshSec = seconds(params.refresh, 30, 15);
  const theme = params.theme === "light" ? "light" : params.theme === "dark" ? "dark" : null;

  if (!data) {
    return <p className="p-10 text-center text-sub">The boards are not configured: no database is reachable.</p>;
  }

  const posters = buildPosters(data);
  const welcome = posters.find((p) => p.kind === "welcome");
  // The welcome alert is keyed by a hash, not the newcomer's id: the rotator
  // only needs a token that stays the same while the same member is new. Ids
  // still reach the page as React keys on rows, as on the public boards.
  const alertKey = welcome ? createHash("sha256").update(welcome.newcomer.userId).digest("hex").slice(0, 12) : undefined;
  // University mode: the CODE account is the only gate, so the QR is just the join page.
  const joinUrl =
    universityStatus() === "on"
      ? `${appUrl()}/connect`
      : process.env.INVITE_CODE
        ? `${appUrl()}/connect?invite=${encodeURIComponent(process.env.INVITE_CODE)}`
        : null;

  return (
    <>
      {userId ? <SyncNudge /> : null}
      {/* ?theme= sets the wall's theme without the hidden toggle; a static string, nonced like the layout's script. */}
      {theme && (
        <script
          suppressHydrationWarning
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: theme === "light" ? 'document.documentElement.dataset.theme="light"' : "delete document.documentElement.dataset.theme",
          }}
        />
      )}
      <TvRotator
        slides={posters.map((p) => ({ id: p.id, title: titleOf(p), node: slideFor(p) }))}
        intervalSec={intervalSec}
        refreshSec={refreshSec}
        alertKey={alertKey}
        logo={<CodeLogo height={24} />}
        corner={joinUrl && <QrJoinBadge url={joinUrl} />}
        empty={
          <>
            <TvHeader icon="sunrise" label="Good morning" period={{ label: "Today", detail: boardDateLabel(todayIso()) }} />
            <div className="tv-waiting">
              <Rings size={360} stroke={34} gap={8} rings={[{ value: 0, color: METRIC.sleep }, { value: 0, color: METRIC.recovery }, { value: 0, color: METRIC.strain }]} />
              <div className="tv-waiting-text">
                <h1>The boards fill up as watches sync</h1>
                <p>Scan the code to put your name on them.</p>
              </div>
            </div>
          </>
        }
      />
    </>
  );
}
