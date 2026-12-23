import { useCallback } from "react";
import { api, type Mutation } from "../../lib/api.ts";
import { useRunAction } from "../../lib/actions.ts";
import { playCue } from "../../lib/sound/cue.ts";
import type { Achievement } from "../../lib/types.ts";
import { router } from "../../router.tsx";
import { today } from "./AchievementDialog.tsx";

/** Writes for achievement targets. Every one goes through `run`, so it shows a toast with Undo. */
export function useTargetActions() {
  const { run, busy } = useRunAction();

  const setTarget = useCallback(
    (a: Pick<Achievement, "id" | "name">, on: boolean) =>
      run(() => api<Mutation<Achievement>>(`/api/achievements/${a.id}`, { method: "PATCH", json: { target: on } }), on ? `Going for ${a.name}.` : `${a.name} is no longer a target.`),
    [run],
  );

  /** Manual lock/unlock (for achievements Steam doesn't track, or to correct one). */
  const setUnlocked = useCallback(
    async (a: Pick<Achievement, "id" | "name">, unlocked: boolean, on: string = today()) => {
      const r = await run(
        () => api<Mutation<Achievement>>(`/api/achievements/${a.id}`, { method: "PATCH", json: { status: unlocked ? "Unlocked" : "Locked", unlockedOn: unlocked ? on : null } }),
        unlocked ? `${a.name} unlocked.` : `${a.name} locked again.`,
      );
      if (r && unlocked) playCue({ unlocked: [r.rarityPct] });
      return r;
    },
    [run],
  );

  const setGameTargets = useCallback(
    (gameId: number, body: { target: boolean; ids?: number[]; onlyLocked?: boolean }, message: string) =>
      run(() => api<Mutation<{ count: number }>>(`/api/games/${gameId}/achievements/targets`, { method: "POST", json: body }), (r) => (r.count === 0 ? "Nothing to change." : message.replace("{n}", String(r.count)))),
    [run],
  );

  return { setTarget, setUnlocked, setGameTargets, busy };
}

/** Open the Achievements page on its "One game" tab with this game chosen (the drawer's link, Hunting titles, right-click, Now playing "See all"). */
export function openAchievementsView(gameId: number) {
  void router.navigate({ to: "/achievements", search: { tab: "one", gameId } as never });
}
