import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { showsProgress } from "@gt/core";
import { getPinned } from "../lib/pin.ts";
import { queryClient, queryOptions } from "../lib/queries.ts";
import { useTimer, useTimerActions } from "../lib/time.ts";
import { toast } from "../lib/undo.ts";
import { LogTimeDialog } from "./actions/LogTimeDialog.tsx";
import { openAddGame } from "./editor/store.ts";
import { pickHero } from "./playing/order.ts";
import type { PlayingItem } from "./playing/parts.tsx";
import type { Section } from "../lib/nav.ts";

/** `g` then one of these goes to a page. */
export const GO_KEYS: Record<string, Section["to"]> = { d: "/", p: "/playing", b: "/backlog", w: "/wishlist", c: "/completed", a: "/achievements", s: "/settings" };
const GO_WINDOW_MS = 1500;

/** The game the hero shows on the dashboard: the pinned one, else the most recently played. Loads what it needs on demand. */
async function currentGame(): Promise<PlayingItem | undefined> {
  const [view, settings] = await Promise.all([queryClient.fetchQuery({ ...queryOptions.playing(), staleTime: 15_000 }), queryClient.fetchQuery({ ...queryOptions.settings(), staleTime: 60_000 })]);
  return pickHero(view.rows as PlayingItem[], getPinned(), view.today, showsProgress(settings));
}

/**
 * Desktop keyboard shortcuts: n new game, l log time, t start or stop the timer, g then d/p/b/w/c/a/s go to a page.
 * ("/" search, "?" help and "[" sidebar live in Shell.) Ignored while typing, in a dialog, or with Ctrl/Alt/⌘ held, so
 * nothing clashes with the Ctrl K palette or the browser.
 */
export function GlobalShortcuts() {
  const navigate = useNavigate();
  const timer = useTimer();
  const { start, stop } = useTimerActions();
  const [logging, setLogging] = useState<{ ptId: number; title: string } | null>(null);
  const live = useRef({ timer, start, stop });
  live.current = { timer, start, stop };

  useEffect(() => {
    let goUntil = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable=true], dialog[open]") || document.querySelector("dialog[open]")) return;
      const key = e.key.toLowerCase();
      if (Date.now() < goUntil) {
        goUntil = 0;
        const to = GO_KEYS[key];
        if (to) {
          e.preventDefault();
          void navigate({ to });
          return;
        }
      }
      if (key === "g" && !e.shiftKey) {
        goUntil = Date.now() + GO_WINDOW_MS;
      } else if (key === "n" && !e.shiftKey) {
        e.preventDefault();
        openAddGame();
      } else if (key === "l" && !e.shiftKey) {
        e.preventDefault();
        void currentGame().then((it) => void (it ? setLogging({ ptId: it.playthrough.id, title: it.row.title }) : toast("Nothing is being played, so there is no game to log time for.")));
      } else if (key === "t" && !e.shiftKey) {
        e.preventDefault();
        const cur = live.current;
        if (cur.timer) void cur.stop();
        else void currentGame().then((it) => void (it ? cur.start(it.row.gameId, it.row.title) : toast("Nothing is being played, so there is no game to time.")));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);

  return logging ? <LogTimeDialog playthroughId={logging.ptId} title={logging.title} onClose={() => setLogging(null)} /> : null;
}
