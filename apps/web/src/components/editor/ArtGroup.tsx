import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../lib/api.ts";
import { invalidateData } from "../../lib/optimistic.ts";
import { toast } from "../../lib/undo.ts";
import type { Game } from "../../lib/types.ts";
import { useEnrichAction } from "../../lib/actions.ts";
import { artLookingUp, parseSteamApp } from "../../lib/art.ts";
import { useEnrich } from "../../lib/queries.ts";
import { CoverDialog, reportItems, useArtReport } from "../drawer/CoverDialog.tsx";
import { useDraft, type DrawerData } from "../drawer/shared.tsx";

function artStatusText(g: DrawerData["game"], lookupOn: boolean): string {
  switch (g.artStatus) {
    case "found":
      return g.steamAppId != null ? `Art from Steam (app ${g.steamAppId})` : "Art found";
    case "not_found":
      return "No Steam match for this title";
    case "skipped":
      return "Marked as not on Steam";
    case "error":
      return "Lookup failed. Try again.";
    default:
      return lookupOn ? "Looking up art…" : "Art lookup is off. Set ENRICH=on in the server's .env.";
  }
}

/** Where a game's art comes from: a Steam app, pinned by number or store link. */
export function ArtGroup({ d }: { d: DrawerData }) {
  const g = d.game;
  const status = useEnrich();
  const { enrich, busy } = useEnrichAction();
  const [draft, setDraft] = useDraft(g.steamAppId == null ? "" : String(g.steamAppId));
  const [touched, setTouched] = useState(false);
  const off = status.data?.enabled === false;
  const lookingUp = !off && artLookingUp(g);
  const trimmed = draft.trim();
  const parsed = parseSteamApp(trimmed);
  const err = trimmed !== "" && parsed == null ? "Use the app number or a store link like store.steampowered.com/app/367520." : null;
  const unchanged = parsed != null && parsed === g.steamAppId;
  const skipped = g.artStatus === "skipped";
  const report = useArtReport(g);
  const items = report.data?.report ? reportItems(report.data.report) : [];
  const custom = report.data?.custom === true;
  const [coverOpen, setCoverOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const qc = useQueryClient();
  const removeCover = async () => {
    setRemoving(true);
    try {
      await api<Game>(`/api/games/${g.id}/art/custom`, { method: "DELETE" });
      await invalidateData(qc);
      toast(`Cover for ${g.title} removed. Looking for art again.`);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setRemoving(false);
    }
  };
  const pin = () => {
    setTouched(true);
    if (parsed == null || unchanged) return;
    void enrich(g.id, { steamAppId: parsed }, `Looking up art for ${g.title}.`).then((ok) => ok && setTouched(false));
  };
  return (
    <div className="dw-art" role="group" aria-labelledby="dw-art-h">
      <h3 id="dw-art-h" className="dw-h3">
        Art
      </h3>
      <p className="dw-art-status" role="status">
        {custom ? "Your own cover" : artStatusText(g, !off)}
      </p>
      {items.length > 0 && !custom ? (
        <p className="dw-art-report">
          <span className="dw-art-report-h">Where the art came from: </span>
          {items.map(([k, v]) => `${k}: ${v}`).join(", ")}
        </p>
      ) : null}
      <form
        className="dw-art-form"
        onSubmit={(e) => {
          e.preventDefault();
          pin();
        }}
      >
        <div className="field grow">
          <label htmlFor="df-steam">Steam app</label>
          <input id="df-steam" className="inp" autoComplete="off" inputMode="url" placeholder="367520 or a store link" value={draft} disabled={off} aria-invalid={touched && (err || trimmed === "") ? true : undefined} aria-describedby="df-steam-h" onChange={(e) => (setDraft(e.target.value), setTouched(false))} />
          <span id="df-steam-h" className="hint bad">
            {err ?? (touched && trimmed === "" ? "Enter an app number or a store link." : null)}
          </span>
        </div>
        <button type="submit" className="btn" disabled={busy || off || lookingUp || !!err || trimmed === "" || unchanged}>
          Use this app
        </button>
      </form>
      <div className="dw-art-btns">
        <button type="button" className="btn" onClick={() => setCoverOpen(true)}>
          Set cover…
        </button>
        {custom ? (
          <button type="button" className="btn ghost" disabled={removing} onClick={() => void removeCover()}>
            Remove custom cover
          </button>
        ) : null}
        {skipped ? (
          <button type="button" className="btn" disabled={busy || off} onClick={() => void enrich(g.id, { steamAppId: null }, `Looking up ${g.title} on Steam.`)}>
            Look up on Steam
          </button>
        ) : (
          <>
            <button type="button" className="btn" disabled={busy || off || lookingUp} onClick={() => void enrich(g.id, {}, `Fetching art for ${g.title} again.`)}>
              Fetch art again
            </button>
            {g.steamAppId != null ? (
              <button type="button" className="btn" disabled={busy || off || lookingUp} onClick={() => void enrich(g.id, { steamAppId: null }, `Searching Steam for ${g.title}.`)}>
                Search Steam again
              </button>
            ) : null}
            <button type="button" className="btn ghost" disabled={busy || off || lookingUp} onClick={() => void enrich(g.id, { notOnSteam: true }, `${g.title} marked as not on Steam.`)}>
              Not on Steam
            </button>
          </>
        )}
      </div>
      <CoverDialog game={g} open={coverOpen} onClose={() => setCoverOpen(false)} />
    </div>
  );
}
