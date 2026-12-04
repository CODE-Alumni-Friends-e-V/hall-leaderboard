import LeaderboardCard from "./LeaderboardCard";
import type { LeaderboardData } from "@/lib/leaderboards";

const PROGRESS = {
  health: {
    scale: "100 is average",
    empty: "Nobody has a fitness reading yet. It needs a resting heart rate or a VO₂ max estimate.",
    explain: "Your engine and heart: VO₂ max compared with people on the same kind of device, your resting heart rate, and whether both are improving over 90 days. 100 is the group average.",
    missing: (n: number) => `${n} without a fitness reading`,
  },
} as const;

/** Fitness: its card, with the one paragraph that explains it, capped so it does not span the page. */
export default function ProgressBoards({ data, viewerId, expand }: { data: LeaderboardData; viewerId: string | null; expand: string | null }) {
  const memberCount = data.daily.today.memberCount;
  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:max-w-[760px]">
      {data.boards.filter((board) => board.key === "health").map((board) => {
        const copy = PROGRESS[board.key as keyof typeof PROGRESS];
        const missing = Math.max(0, memberCount - board.entries.length);
        return (
          <div key={board.key} className="flex min-w-0 flex-col gap-3.5">
            <LeaderboardCard
              board={board}
              scale={copy.scale}
              viewerId={viewerId}
              showAllHref={`/?view=progress&all=${board.key}`}
              expanded={expand === board.key}
              movement
              emptyText={copy.empty}
            />
            {missing > 0 && board.entries.length > 0 && <p className="px-1 text-[13px] text-label-2">{copy.missing(missing)}</p>}
            <p className="px-1 text-[15px] leading-relaxed text-label-2">{copy.explain}</p>
          </div>
        );
      })}
    </div>
  );
}
