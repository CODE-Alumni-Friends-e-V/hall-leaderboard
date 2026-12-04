/**
 * The scoring model, one module per pillar. Everything here is pure: rows in,
 * numbers out. `lib/baselines.ts` supplies the member's own normal, and
 * `lib/leaderboards.ts` turns these numbers into ranked boards.
 */
export { ADULT_SLEEP_NEED } from "../baselines";
export { nightlyNeeds, nightNeed, sleepScore } from "./sleep";
export { dailyRecovery, recoveryScore } from "./recovery";
export {
  DAY_LOAD_K,
  dayStrain,
  dayStrainOf,
  loadOf,
  medianDayStrainBySource,
  strainScale,
  ZONE_WEIGHTS,
  zoneLoad,
} from "./strain";
export { engineTrends, healthScores } from "./fitness";
export { rankPercentile, windowStats, type UserWindowStats } from "./window";
