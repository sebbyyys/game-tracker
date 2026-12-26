import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { MarkCompleteDialog } from "../actions/MarkCompleteDialog.tsx";
import { GameArt } from "../GameArt.tsx";
import { HintActions } from "../PlayHint.tsx";
import { hintText, usePlayHints, useShownOnPage } from "../../lib/play-hints.ts";
import { acceptSuggestion, dismissSuggestion, useSuggestions, type Suggestion, type SuggestionKind } from "../../lib/suggestions.ts";
import { useGameIndex } from "../../lib/queries.ts";
import { playCue } from "../../lib/sound/cue.ts";
import { toast } from "../../lib/undo.ts";
import { useGameDrawer } from "../../router.tsx";
import "../../styles/suggestions.css";

/**
 * Things Steam noticed: start a game you've been playing (or add one that isn't tracked), or finish one you've cleared.
 * Renders nothing when there are none.
 * `only` keeps one kind (Now playing shows the games to start).
 */
export function Suggestions({ today, only }: { today: string; only?: SuggestionKind }) {
  const q = useSuggestions();
  const index = useGameIndex();
  const qc = useQueryClient();
  const drawer = useGameDrawer();
  const [completing, setCompleting] = useState<Suggestion | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const items = (q.data ?? []).filter((s) => !only || s.kind === only);
  const hints = usePlayHints();
  const untracked = only === "mark_complete" ? [] : hints.filter((h) => h.appId !== undefined);
  useShownOnPage(untracked.length > 0 || items.some((s) => s.kind === "start_playing"));
  if (items.length === 0 && untracked.length === 0 && !completing) return null;
  const refresh = () => qc.invalidateQueries({ queryKey: ["data"] });
  const artOf = (s: Suggestion) => index.data?.find((g) => g.id === s.gameId) ?? { id: s.gameId, title: s.title };

  const act = async (s: Suggestion, fn: () => Promise<void>) => {
    setBusy(s.id);
    try {
      await fn();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(null);
    }
  };
  const dismiss = (s: Suggestion) => act(s, async () => { await dismissSuggestion(s.id); await refresh(); });
  const start = (s: Suggestion, mode?: "continue" | "new") =>
    act(s, async () => {
      const m = await acceptSuggestion(s.id, mode);
      await refresh();
      toast(`Started ${s.title}`, { activityId: m.activityId ?? undefined });
      playCue({ moments: ["start"] });
    });
  const afterComplete = async (s: Suggestion) => {
    try {
      await acceptSuggestion(s.id);
    } finally {
      await refresh();
    }
  };

  return (
    <>
      {items.length > 0 || untracked.length > 0 ? (
        <section className="sug" aria-labelledby="h-sug">
          <div className="sug-head">
            <span className="mark" aria-hidden="true" />
            <h2 id="h-sug">From Steam</h2>
          </div>
          <ul className="sug-list">
            {items.map((s) => (
              <li key={s.id} className="sug-row">
                <GameArt game={artOf(s)} w={64} />
                <div className="sug-text">
                  <button type="button" className="sug-title" onClick={() => drawer.open(s.gameId)}>{s.title}</button>
                  <p>{s.reason}</p>
                </div>
                <div className="sug-actions">
                  {s.kind === "start_playing" && s.payload.hasRuns ? (
                    <>
                      {s.payload.runLabel ? (
                        <button type="button" className={s.payload.runMode === "continue" ? "btn primary" : "btn"} disabled={busy === s.id} onClick={() => void start(s, "continue")}>Continue {s.payload.runLabel}</button>
                      ) : null}
                      <button type="button" className={s.payload.runMode === "continue" && s.payload.runLabel ? "btn" : "btn primary"} disabled={busy === s.id} onClick={() => void start(s, "new")}>Start a new run</button>
                    </>
                  ) : s.kind === "start_playing" ? (
                    <button type="button" className="btn primary" disabled={busy === s.id} onClick={() => void start(s)}>Start playing</button>
                  ) : (
                    <button type="button" className="btn primary" disabled={busy === s.id} onClick={() => setCompleting(s)}>Mark complete</button>
                  )}
                  <button type="button" className="btn ghost" disabled={busy === s.id} onClick={() => void dismiss(s)}>{s.kind === "start_playing" ? (s.payload.hasRuns ? "Ignore" : "Not now") : "Not yet"}</button>
                </div>
              </li>
            ))}
            {untracked.map((h) => (
              <li key={h.key} className="sug-row">
                <GameArt game={{ id: 0, title: h.title }} w={64} />
                <div className="sug-text">
                  <strong>{h.title}</strong>
                  <p>{hintText(h, today, false)}</p>
                </div>
                <HintActions hint={h} className="sug-actions" />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {completing ? (
        <MarkCompleteDialog
          game={{ ...artOf(completing), id: completing.gameId, title: completing.title }}
          playedMin={completing.payload.playedMin}
          today={today}
          onCompleted={() => void afterComplete(completing)}
          onClose={() => setCompleting(null)}
        />
      ) : null}
    </>
  );
}
