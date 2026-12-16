import { useEffect, useRef, useState } from "react";
import { GAME_TYPES, PRIORITIES, type GameType } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import { useSettings } from "../../lib/queries.ts";
import { Combobox } from "../Combobox.tsx";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";
import { GamePicker, PickedSummary, prefillFrom, type Candidate } from "../gamepicker/index.ts";
import { Select, strOptions } from "../Select.tsx";

/**
 * "Add game": search and pick a card to fill the form (title, year, platform, genre, type, Steam and IGDB ids, lengths),
 * or "Enter details by hand" for the plain form. Title is required, everything else optional. Saves with an Undo toast.
 */
type Dest = "backlog" | "playing" | "wishlist";
const DESTS: { id: Dest; label: string; to: string; done: string }[] = [
  { id: "backlog", label: "Backlog", to: "your backlog", done: "your backlog" },
  { id: "playing", label: "Now playing", to: "now playing", done: "Now playing" },
  { id: "wishlist", label: "Wishlist", to: "your wishlist", done: "your wishlist" },
];

export function AddGameDialog({
  onClose,
  initialQuery = "",
  initialDest = "backlog",
}: {
  onClose: () => void;
  /** A title or pasted link to search for straight away (the phone share target). */
  initialQuery?: string;
  /** Where the game goes to begin with. */
  initialDest?: Dest;
}) {
  const settings = useSettings();
  const { run, busy } = useRunAction();
  const [step, setStep] = useState<"search" | "form">("search");
  const [picked, setPicked] = useState<Candidate | null>(null);
  const [igdbId, setIgdbId] = useState<number | null>(null);
  const [steamAppId, setSteamAppId] = useState<number | null>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const [title, setTitle] = useState("");
  const [year, setYear] = useState("");
  const [platform, setPlatform] = useState("");
  const [type, setType] = useState<GameType>("Game");
  const [dest, setDest] = useState<Dest>(initialDest);
  const where = DESTS.find((d) => d.id === dest)!;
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
  const canSave = step === "form" && title.trim() !== "" && !yearBad && !durationsBad;

  const pick = (c: Candidate) => {
    const f = prefillFrom(c, settings.data?.platforms ?? []);
    setPicked(c);
    setTitle(f.title);
    setYear(f.year);
    setPlatform(f.platform);
    setGenre(f.genre);
    setType(f.type);
    setIgdbId(f.igdbId);
    setSteamAppId(f.steamAppId);
    main.reset(f.mainMin);
    extra.reset(f.extraMin);
    full.reset(f.fullMin);
    setStep("form");
    requestAnimationFrame(() => formRef.current?.querySelector<HTMLInputElement>("#ag-title")?.focus());
  };
  const byHand = () => {
    setPicked(null);
    setIgdbId(null);
    setSteamAppId(null);
    setStep("form");
    requestAnimationFrame(() => formRef.current?.querySelector<HTMLInputElement>("#ag-title")?.focus());
  };
  const again = () => setStep("search");
  // The "Add to" choice comes first in the dialog, so the dialog's own focus rule would stop on it: put the cursor in the search box.
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (step === "search") requestAnimationFrame(() => bodyRef.current?.parentElement?.querySelector<HTMLInputElement>('input[type="search"]')?.focus());
  }, [step]);

  return (
    <Dialog
      open
      onClose={onClose}
      title="Add game"
      sub={
        step === "search"
          ? `Search for the game and pick it to fill in the details. It goes to ${where.to}.`
          : `It goes to ${where.to}. Only the title is required.`
      }
      width={step === "search" ? 680 : 640}
      onSubmit={async () => {
        if (!canSave) return;
        const r = await run(
          () =>
            actions.createGame({
              title: title.trim(),
              releaseYear: yearNum,
              platform: platform.trim() || null,
              type,
              owned: dest !== "wishlist",
              // One request makes the game and, for now playing, its playthrough, so a single Undo takes both back.
              ...(dest === "playing" ? { status: "playing" } : null),
              playedBefore,
              priority: priority || null,
              genre: genre.trim() || null,
              notes: notes.trim() || null,
              backloggdUrl: bUrl.trim() || null,
              hltbUrl: hUrl.trim() || null,
              hltbMain: main.minutes,
              hltbExtra: extra.minutes,
              hltb100: full.minutes,
              ...(igdbId != null ? { igdbId } : null),
              ...(steamAppId != null ? { steamAppId } : null),
            }),
          (g) => `${g.title} added to ${where.done}.`,
        );
        if (r) onClose();
      }}
      footer={
        <>
          {step === "search" ? (
            <button type="button" className="btn left" onClick={byHand}>
              Enter details by hand
            </button>
          ) : null}
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          {step === "form" ? (
            <button className="btn primary" disabled={busy || !canSave}>
              Add game
            </button>
          ) : null}
        </>
      }
    >
      <div ref={bodyRef} className="field ag-dest">
        <span className="lbl" id="ag-dest">
          Add to
        </span>
        <div className="seg-ctl lg act-seg" role="group" aria-labelledby="ag-dest">
          {DESTS.map((d) => (
            <button type="button" key={d.id} aria-pressed={dest === d.id} onClick={() => setDest(d.id)}>
              {d.label}
            </button>
          ))}
        </div>
      </div>
      {step === "search" ? <GamePicker initialQuery={initialQuery} onPick={pick} onManual={byHand} /> : null}
      {step === "form" ? (
        <div ref={formRef} className="gp-step">
          {picked ? (
            <PickedSummary
              c={picked}
              action={
                <>
                  {picked.alreadyInTracker ? <p className="gp-warn">This looks like a game you already track. Adding it again makes a second entry.</p> : null}
                  <button type="button" className="btn gp-change" onClick={again}>
                    Choose a different game
                  </button>
                </>
              }
            />
          ) : (
            <button type="button" className="btn ghost gp-change" onClick={again}>
              Search for the game instead
            </button>
          )}
          <div className="form-grid">
            <div className="field span2">
              <label htmlFor="ag-title">Title</label>
              <input id="ag-title" className="inp" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus required autoComplete="off" />
            </div>
            <div className="field">
              <label htmlFor="ag-year">Release year</label>
              <input
                id="ag-year"
                className="inp num"
                inputMode="numeric"
                value={year}
                onChange={(e) => setYear(e.target.value)}
                placeholder="e.g. 2017"
                aria-invalid={yearBad || undefined}
              />
              <span className="hint bad">{yearBad ? "Use a year between 1950 and 2100." : ""}</span>
            </div>
            <div className="field">
              <label htmlFor="ag-plat">Platform</label>
              <Combobox id="ag-plat" value={platform} onChange={setPlatform} options={settings.data?.platforms ?? []} placeholder="e.g. Linux" />
            </div>
            <div className="field">
              <label htmlFor="ag-type">Type</label>
              <Select id="ag-type" value={type} onChange={(v) => setType(v as GameType)} options={strOptions(GAME_TYPES)} />
            </div>
            <div className="field">
              <label htmlFor="ag-pri">Priority</label>
              <Select id="ag-pri" value={priority} onChange={setPriority} options={[{ value: "", label: "Not set" }, ...strOptions(PRIORITIES)]} />
            </div>
            <div className="field">
              <label className="check">
                <input type="checkbox" checked={playedBefore} onChange={(e) => setPlayedBefore(e.target.checked)} /> Played before
              </label>
            </div>
            <DurationField label={picked ? "Main story" : "HLTB main story"} field={main} />
            <DurationField label={picked ? "Main + extras" : "HLTB main + extra"} field={extra} />
            <DurationField label={picked ? "Completionist (100%)" : "HLTB 100%"} field={full} />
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
              <input
                id="ag-hl"
                className="inp"
                type="url"
                value={hUrl}
                onChange={(e) => setHUrl(e.target.value)}
                placeholder="https://howlongtobeat.com/game/…"
              />
            </div>
            <div className="field span2">
              <label htmlFor="ag-notes">Notes</label>
              <textarea id="ag-notes" className="txa" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
        </div>
      ) : null}
    </Dialog>
  );
}
