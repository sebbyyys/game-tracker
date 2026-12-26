import type { TrackerData } from "../types.ts";
import type { ImportPlan } from "./seed.ts";

/** Turn an import plan into in-memory TrackerData with sequential ids (for tests and previews; no DB). */
export function materializePlan(plan: ImportPlan): TrackerData {
  const data: TrackerData = { games: [], playthroughs: [], completions: [], achievements: [] };
  let gameId = 0;
  let ptId = 0;
  let compId = 0;
  let achId = 0;
  for (const p of plan.games) {
    const id = ++gameId;
    data.games.push({ id, ...p.game, steamAppId: null, artStatus: null, artVersion: 0, artKinds: [], tags: [], paidMinor: null, paidCurrency: null, trackAchievements: null, achievementsSyncedAt: null, igdbId: null, detailsSkip: [], releaseDate: null, detailsCheckedAt: null, steamPlaytimeMin: null, steamLastPlayedOn: null, steamPlaytimeSyncedAt: null, priceTargetMinor: null, protondbTier: null, deckStatus: null, compatCheckedAt: null, ongoing: false, ongoingHint: null, ongoingReviewed: false, earlyAccess: null, releaseNote: null, genres: null, developers: null, series: null, criticScore: null, criticSource: null });
    let playthroughId: number | null = null;
    if (p.playthrough) {
      playthroughId = ++ptId;
      data.playthroughs.push({ id: playthroughId, gameId: id, name: null, result: null, endedOn: null, review: null, ...p.playthrough });
    }
    for (const c of p.completions) {
      data.completions.push({ id: ++compId, gameId: id, playthroughId: p.playthrough?.active ? null : playthroughId, ...c });
    }
    for (const a of p.achievements) data.achievements.push({ id: ++achId, gameId: id, steamApiName: null, hidden: false, target: false, targetedAt: null, ...a });
  }
  return data;
}
