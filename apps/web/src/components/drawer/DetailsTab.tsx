import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { GAME_TYPES, PRIORITIES, type GameType } from "@gt/core";
import { api } from "../../lib/api.ts";
import { invalidateData } from "../../lib/optimistic.ts";
import { toast } from "../../lib/undo.ts";
import type { Game } from "../../lib/types.ts";
import { actions, useEnrichAction, useRunAction } from "../../lib/actions.ts";
import { artLookingUp, parseSteamApp } from "../../lib/art.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import { useEnrich, useSettings } from "../../lib/queries.ts";
import { DurationField } from "../DurationField.tsx";
import { TagEditor } from "../tags/TagEditor.tsx";
import { Combobox } from "../Combobox.tsx";
import { CoverDialog, reportItems, useArtReport } from "./CoverDialog.tsx";
import { emptyToNull, useDraft, type DrawerData } from "./shared.tsx";
import { Select } from "../Select.tsx";
import { OngoingSwitch } from "./OngoingField.tsx";

/** Every game field, edited in place and saved per field on blur or Enter. */
export function DetailsTab({ d }: { d: DrawerData }) {
  const { run } = useRunAction();
  const settings = useSettings();
  const g = d.game;
  const save = (patch: Record<string, unknown>, label: string) => run(() => actions.updateGame(g.id, patch), `${label} of ${g.title} updated.`);
  return (
    <div className="dw-sec">
      <div className="form-grid dw-form">
        <TextField id="title" label="Title" span value={g.title} required onSave={(v) => v && save({ title: v }, "Title")} />
        <TextField id="year" label="Release year" value={g.releaseYear == null ? "" : String(g.releaseYear)} numeric validate={(v) => (v === "" || (Number.isInteger(Number(v)) && Number(v) >= 1950 && Number(v) <= 2100) ? null : "Use a year from 1950 to 2100.")} onSave={(v) => save({ releaseYear: v === "" ? null : Number(v) }, "Release year")} />
        <TextField id="platform" label="Platform" value={g.platform ?? ""} list={settings.data?.platforms} onSave={(v) => save({ platform: emptyToNull(v) }, "Platform")} />
        <SelectField id="type" label="Type" value={g.type} options={[...GAME_TYPES]} onSave={(v) => save({ type: v as GameType }, "Type")} />
        <SelectField id="priority" label="Priority" value={g.priority ?? ""} options={["", ...PRIORITIES]} labels={{ "": "Not set" }} onSave={(v) => save({ priority: v || null }, "Priority")} />
        <TextField id="genre" label="Genre" value={g.genre ?? ""} onSave={(v) => save({ genre: emptyToNull(v) }, "Genre")} />
        <TextField id="added" label="Added on" type="date" value={g.addedOn ?? ""} onSave={(v) => save({ addedOn: v || null }, "Added date")} />
        <div className="field">
          <span className="lbl">Ownership</span>
          <label className="check">
            <input type="checkbox" checked={g.owned} onChange={(e) => void save({ owned: e.target.checked }, "Ownership")} /> Owned (untick for wishlist)
          </label>
          <label className="check">
            <input type="checkbox" checked={g.playedBefore} onChange={(e) => void save({ playedBefore: e.target.checked }, "Played before")} /> Played before
          </label>
        </div>
        <OngoingSwitch game={g} />
        <DurationEdit label="HLTB main story" minutes={g.hltbMainMin} onSave={(m) => save({ hltbMain: m }, "Main story time")} />
        <DurationEdit label="HLTB main + extra" minutes={g.hltbExtraMin} onSave={(m) => save({ hltbExtra: m }, "Main + extra time")} />
        <DurationEdit label="HLTB 100%" minutes={g.hltb100Min} onSave={(m) => save({ hltb100: m }, "100% time")} />
        <TextField id="bl" label="Backloggd URL" span type="url" value={g.backloggdUrl ?? ""} onSave={(v) => save({ backloggdUrl: emptyToNull(v) }, "Backloggd link")} />
        <TextField id="hl" label="HowLongToBeat URL" span type="url" value={g.hltbUrl ?? ""} onSave={(v) => save({ hltbUrl: emptyToNull(v) }, "HowLongToBeat link")} />
        <TagEditor gameId={g.id} title={g.title} tags={g.tags ?? []} />
        <TextField id="notes" label="Notes" span multiline value={g.notes ?? ""} onSave={(v) => save({ notes: emptyToNull(v) }, "Notes")} />
      </div>
      <ArtGroup d={d} />
      <p className="dw-note">Each field saves when you leave it or press Enter. Status ({g.status}) changes with Start playing, Mark complete and Move to backlog.</p>
    </div>
  );
}

function TextField({
  id,
  label,
  value,
  onSave,
  span,
  numeric,
  multiline,
  type = "text",
  list,
  required,
  validate,
}: {
  id: string;
  label: string;
  value: string;
  onSave: (v: string) => unknown;
  span?: boolean;
  numeric?: boolean;
  multiline?: boolean;
  type?: string;
  list?: string[];
  required?: boolean;
  validate?: (v: string) => string | null;
}) {
  const [draft, setDraft] = useDraft(value);
  const err = validate ? validate(draft.trim()) : required && !draft.trim() ? "Required." : null;
  const commit = () => {
    const v = draft.trim();
    if (err) return setDraft(value);
    if (v !== value) void onSave(v);
  };
  const common = {
    id: `df-${id}`,
    value: draft,
    onChange: (e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => setDraft(e.target.value),
    onBlur: commit,
    "aria-invalid": err ? true : undefined,
    "aria-describedby": `df-${id}-h`,
  } as const;
  return (
    <div className={`field${span ? " span2" : ""}`}>
      <label htmlFor={`df-${id}`}>{label}</label>
      {multiline ? (
        <textarea className="txa" rows={4} {...common} />
      ) : list ? (
        <Combobox
          id={`df-${id}`}
          value={draft}
          onChange={setDraft}
          options={list}
          onBlur={commit}
          blurOnPick
          describedBy={`df-${id}-h`}
          invalid={!!err}
          onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur(), e.preventDefault())}
        />
      ) : (
        <input
          className={`inp${numeric ? " num" : ""}`}
          type={type}
          inputMode={numeric ? "numeric" : undefined}
          autoComplete="off"
          {...common}
          onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur(), e.preventDefault())}
        />
      )}
      <span id={`df-${id}-h`} className="hint bad">
        {err}
      </span>
    </div>
  );
}

function SelectField({ id, label, value, options, labels, onSave }: { id: string; label: string; value: string; options: string[]; labels?: Record<string, string>; onSave: (v: string) => unknown }) {
  return (
    <div className="field">
      <label htmlFor={`df-${id}`}>{label}</label>
      <Select id={`df-${id}`} value={value} onChange={(v) => void onSave(v)} options={options.map((o) => ({ value: o, label: labels?.[o] ?? o }))} />
      <span className="hint" />
    </div>
  );
}

function DurationEdit({ label, minutes, onSave }: { label: string; minutes: number | null; onSave: (m: number | null) => unknown }) {
  const field = useDurationField(minutes);
  useEffect(() => field.reset(minutes), [minutes]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div
      onBlur={() => {
        if (field.minutes === undefined) return field.reset(minutes);
        if (field.minutes !== minutes) void onSave(field.minutes);
      }}
      onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), (e.target as HTMLElement).blur())}
    >
      <DurationField label={label} field={field} />
    </div>
  );
}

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
function ArtGroup({ d }: { d: DrawerData }) {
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
