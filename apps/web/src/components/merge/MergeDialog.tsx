import { useQuery } from "@tanstack/react-query";
import { Merge, X } from "lucide-react";
import { useState } from "react";
import { GamePicker } from "../achievements/GamePicker.tsx";
import { Dialog } from "../Dialog.tsx";
import { GameArt, Icon, Warn } from "../ui.tsx";
import { api, type Mutation } from "../../lib/api.ts";
import { useRunAction } from "../../lib/actions.ts";
import { hueVars, STATUS_HUE, STATUS_LABEL } from "../../lib/nav.ts";
import { useGame } from "../../lib/queries.ts";
import type { Game } from "../../lib/types.ts";
import "../../styles/achievements.css"; // the game picker's list
import "../../styles/merge.css";

/** What a game has that a merge moves (GET /api/games/{id}/merge-info). */
export interface MergeInfo {
  runs: number;
  activeRun: boolean;
  sessions: number;
  completions: number;
  achievements: number;
  achievementsUnlocked: number;
  timeKeys: number;
  hasPrice: boolean;
}

export const useMergeInfo = (id: number | null) =>
  useQuery({ queryKey: ["data", "merge-info", id], queryFn: () => api<MergeInfo>(`/api/games/${id}/merge-info`), enabled: id != null });

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The things a game has, as short plain phrases. */
export function infoLines(i: MergeInfo): string[] {
  const out: string[] = [];
  if (i.runs) out.push(`${plural(i.runs, "run")}${i.sessions ? `, ${plural(i.sessions, "session")}` : ""}`);
  if (i.completions) out.push(plural(i.completions, "completion"));
  if (i.achievements) out.push(`${plural(i.achievements, "achievement")}${i.achievementsUnlocked ? `, ${i.achievementsUnlocked} unlocked` : ""}`);
  if (i.timeKeys) out.push(plural(i.timeKeys, "time key"));
  return out;
}

function Side({ game, info, keep, onKeep, name }: { game: Game | undefined; info: MergeInfo | undefined; keep: boolean; onKeep: () => void; name: string }) {
  const lines = info ? infoLines(info) : [];
  return (
    <label className={`mg-side${keep ? " on" : ""}`}>
      <input type="radio" name={name} className="mg-radio" checked={keep} onChange={onKeep} aria-label={game ? `Keep ${game.title}` : "Keep this game"} />
      {game ? <GameArt game={game} w={132} /> : <span className="mg-art-skel" />}
      <span className="mg-title">{game?.title ?? "Loading…"}</span>
      {game ? (
        <span className="mg-status">
          <span className="mg-dot" style={hueVars(STATUS_HUE[game.status])} />
          {STATUS_LABEL[game.status]}
          {game.owned ? "" : ", wishlist"}
        </span>
      ) : null}
      {game && (game.releaseYear || game.platform) ? <span className="mg-sub">{[game.releaseYear, game.platform].filter(Boolean).join(", ")}</span> : null}
      <span className="mg-facts">{info ? (lines.length ? lines.map((l) => <span key={l}>{l}</span>) : <span className="muted">No history yet</span>) : null}</span>
      <span className="mg-keep">{keep ? "Keeping this one" : "Keep this one"}</span>
    </label>
  );
}

/**
 * Merge two games into one. Opened from "Possible duplicates" (both ids known) or from the right-click menu
 * (`bId` null: pick the game to merge into first; `defaultKeep` is then the picked one).
 */
export function MergeDialog({ aId, bId, defaultKeep, onClose }: { aId: number; bId: number | null; defaultKeep?: number; onClose: () => void }) {
  const { run, busy } = useRunAction();
  const [picked, setPicked] = useState<number | null>(bId);
  const [keep, setKeep] = useState<number | null>(null);
  const other = picked;
  const a = useGame(aId);
  const b = useGame(other);
  const ia = useMergeInfo(aId);
  const ib = useMergeInfo(other);

  const choosing = other == null;
  const keepId = keep ?? defaultKeep ?? (bId == null ? other : aId) ?? aId;
  const dropId = other == null ? null : keepId === aId ? other : aId;
  const keepGame = keepId === aId ? a.data?.game : b.data?.game;
  const dropGame = keepId === aId ? b.data?.game : a.data?.game;
  const conflict = !!ia.data?.activeRun && !!ib.data?.activeRun;
  const ready = !choosing && !!a.data && !!b.data && !!ia.data && !!ib.data;
  const dropInfo = keepId === aId ? ib.data : ia.data;

  const merge = async () => {
    if (dropId == null || conflict) return;
    const r = await run(
      () => api<Mutation<{ game: Game; droppedTitle: string }>>("/api/games/merge", { method: "POST", json: { keepId, dropId } }),
      (res) => `Merged ${res.droppedTitle} into ${res.game.title}.`,
    );
    if (r) onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={choosing ? "Merge into another game" : "Merge these games?"}
      sub={choosing ? "Pick the game to keep. Everything from this one moves onto it." : "Choose which one to keep. Everything from the other moves onto it."}
      width={640}
      onSubmit={() => void merge()}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>
            <Icon icon={X} />
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!ready || conflict || busy}>
            <Icon icon={Merge} />
            Merge
          </button>
        </>
      }
    >
      {choosing ? (
        <div className="mg-pick">
          <p className="mg-from">
            Merging <b>{a.data?.game.title ?? "this game"}</b>
          </p>
          <GamePicker value={null} onChange={(id) => id != null && id !== aId && setPicked(id)} label="Merge into" exclude={aId} autoFocus />
        </div>
      ) : (
        <>
          <div className="mg-sides" role="radiogroup" aria-label="Which game to keep">
            <Side game={a.data?.game} info={ia.data} keep={keepId === aId} onKeep={() => setKeep(aId)} name="mg-keep" />
            <Side game={b.data?.game} info={ib.data} keep={keepId === other} onKeep={() => setKeep(other)} name="mg-keep" />
          </div>
          {conflict ? (
            <p className="mg-warn" role="alert">
              <Warn>Both games have a run in progress.</Warn> End one of them first (shelve, drop or complete it), then merge.
            </p>
          ) : ready && keepGame && dropGame ? (
            <ul className="mg-plan" aria-label="What a merge does">
              {dropInfo && infoLines(dropInfo).length ? <li>Moves onto {keepGame.title}: {infoLines(dropInfo).join("; ")}.</li> : <li>{dropGame.title} has no history to move.</li>}
              <li>The same achievement on both is kept once, as unlocked if either is, with the earliest date.</li>
              <li>Empty details on {keepGame.title} are filled in from {dropGame.title}, and the tags are combined.</li>
              <li>{dropGame.title} is deleted. You can undo the merge from the toast or the activity log.</li>
            </ul>
          ) : null}
        </>
      )}
    </Dialog>
  );
}
