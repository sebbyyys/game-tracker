import { GAME_TYPES, PRIORITIES, type GameType } from "@gt/core";
import type { ReactNode } from "react";
import { useSettings } from "../../lib/queries.ts";
import type { Game } from "../../lib/types.ts";
import { emptyToNull } from "../drawer/shared.tsx";
import { PriceEdit } from "../price/PriceEdit.tsx";
import { DurationEdit, SelectField, TextField } from "./fields.tsx";
import "../../styles/ongoing.css";

/** The game's own fields, the same list in Add game and in the editor. */
export interface GameValues {
  title: string;
  releaseYear: number | null;
  platform: string | null;
  type: GameType;
  genre: string | null;
  owned: boolean;
  playedBefore: boolean;
  priority: Game["priority"];
  addedOn: string | null;
  paidMinor: number | null;
  paidCurrency: string | null;
  notes: string | null;
  backloggdUrl: string | null;
  hltbUrl: string | null;
  hltbMainMin: number | null;
  hltbExtraMin: number | null;
  hltb100Min: number | null;
  ongoing: boolean;
}

export const gameValuesOf = (g: Game): GameValues => ({
  title: g.title,
  releaseYear: g.releaseYear,
  platform: g.platform,
  type: g.type,
  genre: g.genre,
  owned: g.owned,
  playedBefore: g.playedBefore,
  priority: g.priority,
  addedOn: g.addedOn,
  paidMinor: g.paidMinor,
  paidCurrency: g.paidCurrency,
  notes: g.notes,
  backloggdUrl: g.backloggdUrl,
  hltbUrl: g.hltbUrl,
  hltbMainMin: g.hltbMainMin,
  hltbExtraMin: g.hltbExtraMin,
  hltb100Min: g.hltb100Min,
  ongoing: g.ongoing,
});

/** Saves a change. For an existing game it is the API call with its Undo toast; for a new game it just updates the form. */
export type GameSave = (patch: Partial<GameValues>, message: string) => unknown;

const yearError = (v: string) => (v === "" || (Number.isInteger(Number(v)) && Number(v) >= 1950 && Number(v) <= 2100) ? null : "Use a year from 1950 to 2100.");

/**
 * Title, year, platform, type, priority, genre, the date you got it, ownership, ongoing, lengths, links, notes. `tags` and
 * `art` are slots because they need a saved game (tags and art are set after adding one). `wishlist` words the date as the
 * day you wanted the game; `latest` (Add game) is the last day it may be.
 */
export function GameSection({
  values: v,
  save,
  tags,
  art,
  isNew,
  wishlist,
  latest,
  onPriceInvalid,
}: {
  values: GameValues;
  save: GameSave;
  tags: ReactNode;
  art?: ReactNode;
  isNew?: boolean;
  wishlist: boolean;
  latest?: string;
  onPriceInvalid?: (bad: boolean) => void;
}) {
  const settings = useSettings();
  const t = v.title.trim() || "this game";
  // In a new game each keystroke goes into the form untouched; an existing game saves trimmed text when you leave the field.
  const txt = (x: string) => (isNew ? x : emptyToNull(x));
  return (
    <>
      <div className="form-grid dw-form">
        <TextField id="title" label="Title" span value={v.title} required live={isNew} onSave={(x) => (isNew || x) && save({ title: x }, `Title of ${t} updated.`)} />
        <TextField id="year" label="Release year" value={v.releaseYear == null ? "" : String(v.releaseYear)} numeric validate={yearError} onSave={(x) => save({ releaseYear: x === "" ? null : Number(x) }, `Release year of ${t} updated.`)} />
        <TextField id="platform" label="Platform" value={v.platform ?? ""} list={settings.data?.platforms} live={isNew} onSave={(x) => save({ platform: txt(x) }, `Platform of ${t} updated.`)} />
        <SelectField id="type" label="Type" value={v.type} options={[...GAME_TYPES]} onSave={(x) => save({ type: x as GameType }, `Type of ${t} updated.`)} />
        <SelectField id="priority" label="Priority" value={v.priority ?? ""} options={["", ...PRIORITIES]} labels={{ "": "Not set" }} onSave={(x) => save({ priority: (x || null) as Game["priority"] }, `Priority of ${t} updated.`)} />
        <TextField id="genre" label="Genre" value={v.genre ?? ""} live={isNew} onSave={(x) => save({ genre: txt(x) }, `Genre of ${t} updated.`)} />
        <TextField
          id="added"
          label={wishlist ? "Wishlisted on" : "Got it on"}
          type="date"
          max={latest}
          validate={latest ? (x) => (x > latest ? "Pick today or an earlier day." : null) : undefined}
          value={v.addedOn ?? ""}
          live={isNew}
          onSave={(x) => save({ addedOn: x || null }, wishlist ? `Wishlist date of ${t} updated.` : `Date you got ${t} updated.`)}
        />
        {/* Nothing is paid for a game you only want, unless you said so. */}
        {wishlist && v.paidMinor === null ? null : (
          <PriceEdit
            minor={v.paidMinor}
            currency={v.paidCurrency}
            live={isNew}
            onInvalid={onPriceInvalid}
            onSave={(paidMinor, paidCurrency) => save({ paidMinor, paidCurrency: paidCurrency as string | null }, `Price paid for ${t} updated.`)}
          />
        )}
        <div className="field">
          <span className="lbl">{isNew ? "History" : "Ownership"}</span>
          {isNew ? null : (
            <label className="check">
              <input type="checkbox" checked={v.owned} onChange={(e) => void save({ owned: e.target.checked }, `Ownership of ${t} updated.`)} /> Owned (untick for wishlist)
            </label>
          )}
          <label className="check">
            <input type="checkbox" checked={v.playedBefore} onChange={(e) => void save({ playedBefore: e.target.checked }, `Played before of ${t} updated.`)} /> Played before
          </label>
        </div>
        <div className="field span2 dw-ongoing">
          <label className="check">
            <input
              type="checkbox"
              role="switch"
              checked={v.ongoing}
              onChange={(e) => void save({ ongoing: e.target.checked }, e.target.checked ? `${t} is marked as ongoing.` : `${t} is no longer ongoing.`)}
            />
            Ongoing game
          </label>
          <span className="hint">Games you play without an end, like Overwatch. Left out of backlog totals and Pick for tonight.</span>
        </div>
        <DurationEdit label="HLTB main story" minutes={v.hltbMainMin} onSave={(m) => save({ hltbMainMin: m }, `Main story time of ${t} updated.`)} />
        <DurationEdit label="HLTB main + extra" minutes={v.hltbExtraMin} onSave={(m) => save({ hltbExtraMin: m }, `Main + extra time of ${t} updated.`)} />
        <DurationEdit label="HLTB 100%" minutes={v.hltb100Min} onSave={(m) => save({ hltb100Min: m }, `100% time of ${t} updated.`)} />
        <TextField id="bl" label="Backloggd URL" span type="url" value={v.backloggdUrl ?? ""} live={isNew} onSave={(x) => save({ backloggdUrl: txt(x) }, `Backloggd link of ${t} updated.`)} />
        <TextField id="hl" label="HowLongToBeat URL" span type="url" value={v.hltbUrl ?? ""} live={isNew} onSave={(x) => save({ hltbUrl: txt(x) }, `HowLongToBeat link of ${t} updated.`)} />
        {tags}
        <TextField id="notes" label="Notes" span multiline value={v.notes ?? ""} live={isNew} onSave={(x) => save({ notes: txt(x) }, `Notes of ${t} updated.`)} />
      </div>
      {art}
    </>
  );
}
