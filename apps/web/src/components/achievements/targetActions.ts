import { useCallback } from "react";
import { api, type Mutation } from "../../lib/api.ts";
import { useRunAction } from "../../lib/actions.ts";
import type { Achievement } from "../../lib/types.ts";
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
    (a: Pick<Achievement, "id" | "name">, unlocked: boolean, on: string = today()) =>
      run(
        () => api<Mutation<Achievement>>(`/api/achievements/${a.id}`, { method: "PATCH", json: { status: unlocked ? "Unlocked" : "Locked", unlockedOn: unlocked ? on : null } }),
        unlocked ? `${a.name} unlocked.` : `${a.name} locked again.`,
      ),
    [run],
  );

  const setGameTargets = useCallback(
    (gameId: number, body: { target: boolean; ids?: number[]; onlyLocked?: boolean }, message: string) =>
      run(() => api<Mutation<{ count: number }>>(`/api/games/${gameId}/achievements/targets`, { method: "POST", json: body }), (r) => (r.count === 0 ? "Nothing to change." : message.replace("{n}", String(r.count)))),
    [run],
  );

  return { setTarget, setUnlocked, setGameTargets, busy };
}

/**
 * Open a game's drawer on its Achievements tab. The drawer keeps its tab in local state, so this opens it and then
 * activates the tab once it is on screen (gives up after two seconds).
 */
export function openAchievementsTab(open: (id: number) => void, gameId: number) {
  open(gameId);
  const until = performance.now() + 2000;
  const tick = () => {
    const tab = document.getElementById("dwt-achievements");
    if (tab) {
      if (tab.getAttribute("aria-selected") !== "true") tab.click();
      return;
    }
    if (performance.now() < until) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
