import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ArtSlot } from "@gt/core";
import { api } from "../../lib/api.ts";
import { invalidateData } from "../../lib/optimistic.ts";
import { toast } from "../../lib/undo.ts";
import type { Game } from "../../lib/types.ts";
import { useEnrichAction } from "../../lib/actions.ts";
import { artLookingUp, parseSteamApp, pickArt, steamTallUrl, type ArtCandidate } from "../../lib/art.ts";
import { useEnrich } from "../../lib/queries.ts";
import { useArtImages } from "../artImages.tsx";
import { AdjustArtDialog } from "../drawer/AdjustArtDialog.tsx";
import { CoverDialog, reportItems, useArtReport } from "../drawer/CoverDialog.tsx";
import { useDraft, type DrawerData } from "../drawer/shared.tsx";
import { wideKind } from "../wrapped/mood.ts";
import "../../styles/artslots.css";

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

/**
 * The pictures one slot card stands for: what tall (cover) or wide (banner) spots show. With lookups on, that is Steam's
 * tall cover for a Steam game without pictures of yours, as on Completed's wall.
 */
function slotList(g: DrawerData["game"], slot: ArtSlot, portraits: boolean): ArtCandidate[] {
  const list = pickArt(g, slot === "cover" ? "tall" : "wide", { portraits, kind: slot === "banner" ? wideKind(g) : undefined });
  const own = g.artPrefs?.cover || g.artPrefs?.banner;
  return slot === "cover" && portraits && !own && g.steamAppId != null ? [{ src: steamTallUrl(g.steamAppId), slot: "cover", soft: true }, ...list] : list;
}

/** One of your two picture slots: what it shows now, and the buttons to set, adjust or remove it. */
function Slot({ g, slot, portraits, mine, busy, onRemove }: { g: DrawerData["game"]; slot: ArtSlot; portraits: boolean; mine: boolean; busy: boolean; onRemove: () => void }) {
  const [dialog, setDialog] = useState<"set" | "adjust" | null>(null);
  const list = slotList(g, slot, portraits);
  const art = useArtImages(g, list, { backdrop: "art-bg", lazy: false });
  const noun = slot === "cover" ? "cover" : "banner";
  return (
    <div className={`dw-slot ${slot === "cover" ? "tall" : "wide"}`} data-slot={slot} role="group" aria-labelledby={`dw-slot-${slot}`}>
      <h4 id={`dw-slot-${slot}`}>{slot === "cover" ? "Cover (tall)" : "Banner (wide)"}</h4>
      <span className="art-box">{art.images ?? <span className="art-none">No picture</span>}</span>
      <div className="dw-slot-btns">
        <button type="button" className="btn sm" onClick={() => setDialog("set")}>
          Set {noun}…
        </button>
        <button type="button" className="btn sm ghost" disabled={!art.images} aria-label={`Adjust ${noun}`} onClick={() => setDialog("adjust")}>
          Adjust
        </button>
        {mine ? (
          <button type="button" className="btn sm ghost" disabled={busy} onClick={onRemove}>
            {slot === "cover" ? "Remove custom cover" : "Remove banner"}
          </button>
        ) : null}
      </div>
      <CoverDialog game={g} slot={slot} open={dialog === "set"} onClose={() => setDialog(null)} />
      <AdjustArtDialog game={g} slot={slot} list={list} open={dialog === "adjust"} onClose={() => setDialog(null)} />
    </div>
  );
}

/** A game's pictures: your own cover and banner, and where fetched art comes from (a Steam app, by number or link). */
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
  // The database can remember pictures whose files are gone (a restore without data/art): they don't count then.
  const lost = report.data?.custom === false;
  const cover = !lost && g.artPrefs?.cover === true;
  const banner = !lost && g.artPrefs?.banner === true;
  // An old single cover whose size the server couldn't read sits in neither slot; it can still be removed here.
  const unsorted = custom && !cover && !banner;
  const portraits = status.data?.enabled === true;
  const [removing, setRemoving] = useState(false);
  const qc = useQueryClient();
  const remove = async (slot: ArtSlot) => {
    setRemoving(true);
    try {
      await api<Game>(`/api/games/${g.id}/art/custom${unsorted ? "" : `?slot=${slot}`}`, { method: "DELETE" });
      await invalidateData(qc);
      toast(`${slot === "cover" ? "Cover" : "Banner"} for ${g.title} removed. Looking for art again.`);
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
        {cover && banner ? "Your own cover and banner" : banner ? "Your own banner" : custom || cover ? "Your own cover" : artStatusText(g, !off)}
      </p>
      {items.length > 0 && !custom ? (
        <p className="dw-art-report">
          <span className="dw-art-report-h">Where the art came from: </span>
          {items.map(([k, v]) => `${k}: ${v}`).join(", ")}
        </p>
      ) : null}
      <div className="dw-slots">
        <Slot g={g} slot="cover" portraits={portraits} mine={cover || unsorted} busy={removing} onRemove={() => void remove("cover")} />
        <Slot g={g} slot="banner" portraits={portraits} mine={banner} busy={removing} onRemove={() => void remove("banner")} />
      </div>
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
    </div>
  );
}
