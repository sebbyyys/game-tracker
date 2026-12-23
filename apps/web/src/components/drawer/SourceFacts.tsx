import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { formatDuration } from "@gt/core";
import { api } from "../../lib/api.ts";
import { keys } from "../../lib/queries.ts";
import { filledText, LOOKUPS_OFF_TEXT, lookupsOff, type DetailsFill, type GameExtra } from "../../lib/sources.ts";
import { CompatBadge } from "../CompatBadge.tsx";
import { GameTimeFrom } from "../time/TimeFrom.tsx";
import { relativeTime } from "../../lib/suggestions.ts";
import { countdown } from "../../lib/notifications.ts";
import { toast } from "../../lib/undo.ts";
import type { Game, GameDetail } from "../../lib/types.ts";
import { CRITIC_LABEL, Fact, niceDate, type DrawerData } from "./shared.tsx";

/** "Out 19 Nov 2026" for a date still ahead, "Released 3 Mar 2021" otherwise. */
export function releaseText(date: string, today: string) {
  if (date <= today) return `Released ${niceDate(date)}`;
  const c = countdown(date, today);
  return `Out ${niceDate(date)}${c ? `, ${c}` : ""}`;
}

/** Steam play time and release date (only when known), plus the two lookups: fill in details, refresh art. */
export function SourceFacts({ d, children }: { d: DrawerData; children?: React.ReactNode }) {
  const qc = useQueryClient();
  const g = d.game as GameExtra;
  const [busy, setBusy] = useState<"details" | "art" | "compat" | null>(null);
  const hasSteam = g.steamPlaytimeMin != null;
  // A completed game you scored shows it beside your score instead (OverviewTab).
  const critics = g.criticScore != null && g.criticSource && !(g.status === "completed" && d.latest?.score != null) ? g.criticScore : null;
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
  const compat = async () => {
    setBusy("compat");
    try {
      const r = await api<{ result: Game }>(`/api/games/${g.id}/compat`, { method: "POST" });
      qc.setQueryData<GameDetail>(keys.game(g.id), (old) => (old ? { ...old, game: r.result } : old));
      await refresh();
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
      {children}
      {hasSteam || g.releaseDate || g.steamAppId != null || critics != null ? (
        <dl className="dw-facts dw-srcfacts">
          {hasSteam ? (
            <Fact label="Played on Steam" sub={g.steamLastPlayedOn ? `Last played ${niceDate(g.steamLastPlayedOn)}` : undefined}>
              {formatDuration(g.steamPlaytimeMin!)}
            </Fact>
          ) : null}
          {g.steamAppId != null ? (
            <Fact label="Linux" sub={g.compatCheckedAt ? `Checked ${relativeTime(g.compatCheckedAt)}` : "Not checked yet"}>
              <span title={g.compatCheckedAt ? `Checked ${relativeTime(g.compatCheckedAt)}` : undefined}>
                <CompatBadge game={g} />
              </span>
            </Fact>
          ) : null}
          {g.releaseDate ? <Fact label="Release date">{releaseText(g.releaseDate, d.today)}</Fact> : null}
          {critics != null ? (
            <Fact label="Critic score" sub={CRITIC_LABEL[g.criticSource!]}>
              {critics}/100
            </Fact>
          ) : null}
        </dl>
      ) : null}
      <GameTimeFrom gameId={g.id} title={g.title} />
      <div className="dw-links dw-srcbtns">
        <button type="button" className="btn" disabled={busy != null} onClick={() => void fill()}>
          Fill in details
        </button>
        {g.steamAppId != null ? (
          <button type="button" className="btn" disabled={busy != null} onClick={() => void compat()}>
            Check Linux again
          </button>
        ) : null}
        <button type="button" className="btn" disabled={busy != null} onClick={() => void art()}>
          Refresh art
        </button>
      </div>
      <p className="dw-note">
        {d.detail.lookingUp ? "Looking up details…" : "Fill in details adds a missing year, genre and lengths from outside sources. It never changes what you have entered."}
      </p>
    </section>
  );
}
