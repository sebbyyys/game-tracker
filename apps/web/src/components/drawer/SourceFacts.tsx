import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { formatDuration } from "@gt/core";
import { api } from "../../lib/api.ts";
import { keys } from "../../lib/queries.ts";
import { filledText, LOOKUPS_OFF_TEXT, lookupsOff, type DetailsFill, type GameExtra } from "../../lib/sources.ts";
import { toast } from "../../lib/undo.ts";
import type { Game, GameDetail } from "../../lib/types.ts";
import { Fact, niceDate, type DrawerData } from "./shared.tsx";

/** "Out 19 Nov 2026" for a date still ahead, "Released 3 Mar 2021" otherwise. */
export function releaseText(date: string, today: string) {
  return `${date > today ? "Out" : "Released"} ${niceDate(date)}`;
}

/** Steam play time and release date (only when known), plus the two lookups: fill in details, refresh art. */
export function SourceFacts({ d }: { d: DrawerData }) {
  const qc = useQueryClient();
  const g = d.game as GameExtra;
  const [busy, setBusy] = useState<"details" | "art" | null>(null);
  const hasSteam = g.steamPlaytimeMin != null;
  const refresh = () => qc.invalidateQueries({ queryKey: ["data"] });

  const fill = async () => {
    setBusy("details");
    try {
      const r = await api<DetailsFill>(`/api/games/${g.id}/details`, { method: "POST" });
      await refresh();
      if (r.filled.length === 0) toast("Nothing to fill.");
      else toast(`Filled ${filledText(r.filled)}.`, r.activityId != null ? { activityId: r.activityId } : {});
    } catch (e) {
      toast(lookupsOff(e) ? LOOKUPS_OFF_TEXT : (e as Error).message, { tone: "error" });
    } finally {
      setBusy(null);
    }
  };
  const art = async () => {
    setBusy("art");
    try {
      toast("Looking for art…");
      const r = await api<Game>(`/api/games/${g.id}/enrich`, { method: "POST", json: {} });
      qc.setQueryData<GameDetail>(keys.game(g.id), (old) => (old ? { ...old, game: r } : old));
      await refresh();
    } catch (e) {
      toast(lookupsOff(e) ? LOOKUPS_OFF_TEXT : (e as Error).message, { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="dw-src">
      <h3 id="dw-src" className="dw-h3">
        Details
      </h3>
      {hasSteam || g.releaseDate ? (
        <dl className="dw-facts dw-srcfacts">
          {hasSteam ? (
            <Fact label="Played on Steam" sub={g.steamLastPlayedOn ? `Last played ${niceDate(g.steamLastPlayedOn)}` : undefined}>
              {formatDuration(g.steamPlaytimeMin!)}
            </Fact>
          ) : null}
          {g.releaseDate ? <Fact label="Release date">{releaseText(g.releaseDate, d.today)}</Fact> : null}
        </dl>
      ) : null}
      <div className="dw-links dw-srcbtns">
        <button type="button" className="btn" disabled={busy != null} onClick={() => void fill()}>
          Fill in details
        </button>
        <button type="button" className="btn" disabled={busy != null} onClick={() => void art()}>
          Refresh art
        </button>
      </div>
      <p className="dw-note">Fill in details adds a missing year, genre and lengths from outside sources. It never changes what you have entered.</p>
    </section>
  );
}
