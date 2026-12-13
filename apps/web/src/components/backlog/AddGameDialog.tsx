import { useState } from "react";
import { GAME_TYPES, PRIORITIES, type GameType } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import { useSettings } from "../../lib/queries.ts";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";

/** "Add game": title is required, everything else optional. Saves with an Undo toast. */
export function AddGameDialog({ onClose }: { onClose: () => void }) {
  const settings = useSettings();
  const { run, busy } = useRunAction();
  const [title, setTitle] = useState("");
  const [year, setYear] = useState("");
  const [platform, setPlatform] = useState("");
  const [type, setType] = useState<GameType>("Game");
  const [owned, setOwned] = useState(true);
  const [playedBefore, setPlayedBefore] = useState(false);
  const [priority, setPriority] = useState("");
  const [genre, setGenre] = useState("");
  const [notes, setNotes] = useState("");
  const [bUrl, setBUrl] = useState("");
  const [hUrl, setHUrl] = useState("");
  const main = useDurationField(null);
  const extra = useDurationField(null);
  const full = useDurationField(null);
  const yearNum = year.trim() === "" ? null : Number(year);
  const yearBad = yearNum !== null && (!Number.isInteger(yearNum) || yearNum < 1950 || yearNum > 2100);
  const durationsBad = main.minutes === undefined || extra.minutes === undefined || full.minutes === undefined;
  const canSave = title.trim() !== "" && !yearBad && !durationsBad;

  return (
    <Dialog
      open
      onClose={onClose}
      title="Add game"
      sub="Goes to your backlog. Only the title is required."
      width={600}
      onSubmit={async () => {
        if (!canSave) return;
        const r = await run(
          () =>
            actions.createGame({
              title: title.trim(),
              releaseYear: yearNum,
              platform: platform.trim() || null,
              type,
              owned,
              playedBefore,
              priority: priority || null,
              genre: genre.trim() || null,
              notes: notes.trim() || null,
              backloggdUrl: bUrl.trim() || null,
              hltbUrl: hUrl.trim() || null,
              hltbMain: main.minutes,
              hltbExtra: extra.minutes,
              hltb100: full.minutes,
            }),
          (g) => `${g.title} added to your backlog.`,
        );
        if (r) onClose();
      }}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !canSave}>
            Add game
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field span2">
          <label htmlFor="ag-title">Title</label>
          <input id="ag-title" className="inp" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus required autoComplete="off" />
        </div>
        <div className="field">
          <label htmlFor="ag-year">Release year</label>
          <input id="ag-year" className="inp num" inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value)} placeholder="e.g. 2017" aria-invalid={yearBad || undefined} />
          <span className="hint bad">{yearBad ? "Use a year between 1950 and 2100." : ""}</span>
        </div>
        <div className="field">
          <label htmlFor="ag-plat">Platform</label>
          <input id="ag-plat" className="inp" list="ag-plat-list" value={platform} onChange={(e) => setPlatform(e.target.value)} placeholder="e.g. Linux" />
          <datalist id="ag-plat-list">
            {(settings.data?.platforms ?? []).map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </div>
        <div className="field">
          <label htmlFor="ag-type">Type</label>
          <select id="ag-type" className="sel" value={type} onChange={(e) => setType(e.target.value as GameType)}>
            {GAME_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ag-pri">Priority</label>
          <select id="ag-pri" className="sel" value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="">Not set</option>
            {PRIORITIES.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={owned} onChange={(e) => setOwned(e.target.checked)} /> Owned (untick for wishlist)
          </label>
        </div>
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={playedBefore} onChange={(e) => setPlayedBefore(e.target.checked)} /> Played before
          </label>
        </div>
        <DurationField label="HLTB main story" field={main} />
        <DurationField label="HLTB main + extra" field={extra} />
        <DurationField label="HLTB 100%" field={full} />
        <div className="field">
          <label htmlFor="ag-genre">Genre</label>
          <input id="ag-genre" className="inp" value={genre} onChange={(e) => setGenre(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="ag-bl">Backloggd URL</label>
          <input id="ag-bl" className="inp" type="url" value={bUrl} onChange={(e) => setBUrl(e.target.value)} placeholder="https://backloggd.com/games/…" />
        </div>
        <div className="field">
          <label htmlFor="ag-hl">HowLongToBeat URL</label>
          <input id="ag-hl" className="inp" type="url" value={hUrl} onChange={(e) => setHUrl(e.target.value)} placeholder="https://howlongtobeat.com/game/…" />
        </div>
        <div className="field span2">
          <label htmlFor="ag-notes">Notes</label>
          <textarea id="ag-notes" className="txa" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>
    </Dialog>
  );
}
