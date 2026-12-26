import { useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { normalizeTags, type Recommend, type Target } from "@gt/core";
import { actions } from "../../lib/actions.ts";
import { futureDay } from "../../lib/dates.ts";
import { defaultGotDate } from "../../lib/gotDate.ts";
import { invalidateData } from "../../lib/optimistic.ts";
import { undoActivity, useSettings } from "../../lib/queries.ts";
import { storyProblem } from "../../lib/story.ts";
import { toast } from "../../lib/undo.ts";
import { DrawerShell } from "../GameDrawer.tsx";
import { GamePicker, PickedSummary, prefillFrom, type Candidate } from "../gamepicker/index.ts";
import { DurationCommit, TextCommit } from "../playing/fields.tsx";
import { Icon } from "../ui.tsx";
import { wishlistKey } from "../wishlist/queries.ts";
import { CompletionFields, type CompletionValues } from "./CompletionSection.tsx";
import { TargetPicker } from "./controls.tsx";
import { TextField } from "./fields.tsx";
import { NamesField } from "../people/NamesField.tsx";
import { GameSection, type GameValues } from "./GameSection.tsx";
import type { AddRequest, AddStatus } from "./store.ts";
import { useShowProgress } from "../playing/parts.tsx";
import "../../styles/drawer.css";
import "../../styles/drawer-body.css";
import "../../styles/editor.css";

const STATUSES: { id: AddStatus; label: string; to: string; done: string }[] = [
  { id: "backlog", label: "Backlog", to: "your backlog", done: "your backlog" },
  { id: "playing", label: "Now playing", to: "now playing", done: "Now playing" },
  { id: "completed", label: "Completed", to: "completed", done: "Completed" },
  { id: "wishlist", label: "Wishlist", to: "your wishlist", done: "your wishlist" },
];

const BLANK: GameValues = {
  title: "",
  releaseYear: null,
  platform: null,
  type: "Game",
  genre: null,
  owned: true,
  playedBefore: false,
  priority: null,
  addedOn: null,
  paidMinor: null,
  paidCurrency: null,
  notes: null,
  backloggdUrl: null,
  hltbUrl: null,
  hltbMainMin: null,
  hltbExtraMin: null,
  hltb100Min: null,
  ongoing: false,
};

const todayIso = () => new Date().toLocaleDateString("sv");

/**
 * Add game: the editor in "new" mode. Pick the status, search for the game (or enter it by hand), fill in what you know, add.
 * The sections are the editor's own (Game, then Play or Completion for those statuses); nothing is saved until you press Add game.
 */
export default function AddGameSheet({ request, onClose }: { request: AddRequest; onClose: () => void }) {
  return <DrawerShell onClose={onClose}>{(titleId) => <Body request={request} onClose={onClose} titleId={titleId} />}</DrawerShell>;
}

function Body({ request, onClose, titleId }: { request: AddRequest; onClose: () => void; titleId: string }) {
  const qc = useQueryClient();
  const settings = useSettings();
  const today = todayIso();
  const [status, setStatus] = useState<AddStatus>(request.status);
  const where = STATUSES.find((s) => s.id === status)!;
  const [step, setStep] = useState<"search" | "form">("search");
  const [picked, setPicked] = useState<Candidate | null>(null);
  const [ids, setIds] = useState<{ igdbId: number | null; steamAppId: number | null }>({ igdbId: null, steamAppId: null });
  const [vals, setVals] = useState<GameValues>(BLANK);
  // Your default platform is preselected. Once you choose or clear the platform yourself, nothing else changes it.
  const preferred = settings.data?.defaultPlatform ?? null;
  const ownPlatform = useRef(false);
  useEffect(() => {
    if (preferred && !ownPlatform.current) setVals((v) => ({ ...v, platform: preferred }));
  }, [preferred]);
  const [tagsText, setTagsText] = useState("");
  const [busy, setBusy] = useState(false);
  // The day you got it (wishlist: wanted it). `undefined` until you edit or clear the field.
  const [ownDate, setOwnDate] = useState<string | null>();
  // Play (Now playing)
  const [target, setTarget] = useState<Target>("Main");
  const progress = useShowProgress();
  const [startedOn, setStartedOn] = useState(today);
  const [clockMin, setClockMin] = useState<number | null>(null);
  const [area, setArea] = useState<string | null>(null);
  const [ptNotes, setPtNotes] = useState<string | null>(null);
  const [ptWith, setPtWith] = useState<string[]>([]);
  const [priceBad, setPriceBad] = useState(false);
  // Completion
  const [comp, setComp] = useState<CompletionValues>({ startedOn: null, completedOn: today, playedMin: null, score: null, hundredPercent: false, recommend: null as Recommend | null, notes: null, storyOn: null, storyMin: null, playedWith: [] });
  const bodyRef = useRef<HTMLDivElement>(null);

  // Until then the date follows the form's own start and finish dates.
  const played = status === "playing" ? [startedOn] : status === "completed" ? [comp.startedOn, comp.completedOn] : [];
  const addedOn = ownDate !== undefined ? ownDate : defaultGotDate(today, ...played);

  const set = (patch: Partial<GameValues>) => {
    if ("platform" in patch) ownPlatform.current = true;
    if (patch.addedOn !== undefined) setOwnDate(patch.addedOn);
    setVals((v) => ({ ...v, ...patch }));
  };
  const focusTitle = () => requestAnimationFrame(() => bodyRef.current?.querySelector<HTMLInputElement>("#df-title")?.focus());
  const pick = (c: Candidate) => {
    const f = prefillFrom(c, settings.data?.platforms ?? []);
    setPicked(c);
    setIds({ igdbId: f.igdbId, steamAppId: f.steamAppId });
    setVals((v) => ({ ...v, title: f.title, releaseYear: f.year ? Number(f.year) : null, platform: ownPlatform.current ? v.platform : (preferred ?? (f.platform || null)), genre: f.genre || null, type: f.type, hltbMainMin: f.mainMin, hltbExtraMin: f.extraMin, hltb100Min: f.fullMin }));
    setStep("form");
    focusTitle();
  };
  const byHand = () => {
    setPicked(null);
    setIds({ igdbId: null, steamAppId: null });
    setStep("form");
    focusTitle();
  };
  // The status choice comes first, so the dialog's own focus would stop on it: put the cursor in the search box.
  useEffect(() => {
    if (step === "search") requestAnimationFrame(() => bodyRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus());
  }, [step]);

  let tagsErr: string | null = null;
  let tags: string[] = [];
  try {
    tags = normalizeTags(tagsText.split(","));
  } catch (e) {
    tagsErr = (e as Error).message;
  }
  const compBad = status === "completed" && (!comp.completedOn || comp.completedOn > today || (!!comp.startedOn && comp.startedOn > comp.completedOn) || !!storyProblem(comp));
  const startBad = status === "playing" ? futureDay(startedOn, today) : null;
  const canSave = step === "form" && vals.title.trim() !== "" && !tagsErr && !compBad && !startBad && !(addedOn && addedOn > today) && !priceBad && !busy;

  const submit = async () => {
    if (!canSave) return;
    setBusy(true);
    const title = vals.title.trim();
    const done: number[] = [];
    // Cleared by you: empty. Never chosen: left out, so the server can apply the default.
    const platform = vals.platform?.trim() || (ownPlatform.current ? null : undefined);
    try {
      const m = await actions.createGame({
        title,
        releaseYear: vals.releaseYear,
        platform,
        type: vals.type,
        owned: status !== "wishlist",
        addedOn,
        ...(vals.paidMinor !== null ? { paidMinor: vals.paidMinor, paidCurrency: vals.paidCurrency ?? undefined } : null),
        playedBefore: vals.playedBefore,
        priority: vals.priority,
        genre: vals.genre?.trim() || null,
        notes: vals.notes?.trim() || null,
        backloggdUrl: vals.backloggdUrl?.trim() || null,
        hltbUrl: vals.hltbUrl?.trim() || null,
        hltbMain: vals.hltbMainMin,
        hltbExtra: vals.hltbExtraMin,
        hltb100: vals.hltb100Min,
        ongoing: vals.ongoing,
        ...(tags.length ? { tags } : null),
        ...(ids.igdbId != null ? { igdbId: ids.igdbId } : null),
        ...(ids.steamAppId != null ? { steamAppId: ids.steamAppId } : null),
      });
      done.push(m.activityId);
      const game = m.result;
      let problem: string | null = null;
      try {
        if (status === "playing") {
          const s = await actions.start(game.id, { target, platform, startedOn: startedOn || today, clockStart: clockMin ?? undefined });
          done.push(s.activityId);
          if (area || ptNotes || ptWith.length) done.push((await actions.updatePlaythrough(s.result.playthrough.id, { currentArea: area, notes: ptNotes, ...(ptWith.length ? { playedWith: ptWith } : null) })).activityId);
        } else if (status === "completed") {
          const c = await actions.complete(game.id, {
            startedOn: comp.startedOn,
            completedOn: comp.completedOn,
            played: comp.playedMin ?? undefined,
            score: comp.score,
            hundredPercent: comp.hundredPercent,
            recommend: comp.recommend,
            notes: comp.notes,
            storyOn: comp.storyOn,
            story: comp.storyMin,
            ...(comp.playedWith.length ? { playedWith: comp.playedWith } : null),
          });
          done.push(c.activityId);
        }
      } catch (e) {
        problem = (e as Error).message;
      }
      await invalidateData(qc);
      const undoAll = () => {
        void (async () => {
          try {
            for (const id of [...done].reverse()) await undoActivity(id);
            await invalidateData(qc);
            toast("Undone.");
          } catch (e) {
            toast((e as Error).message, { tone: "error" });
          }
        })();
      };
      const msg = problem ? `${title} was added to your backlog, but it couldn't be moved to ${where.done}: ${problem}` : `${title} added to ${where.done}.`;
      toast(msg, { tone: problem ? "error" : "info", ...(done.length === 1 ? { activityId: done[0] } : { action: { label: "Undo", run: undoAll } }) });
      if (status === "wishlist") setTimeout(() => void qc.invalidateQueries({ queryKey: wishlistKey }), 6000);
      onClose();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="dw-panel ag-sheet"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="dw-scroll">
        <div className="dw-hero">
          <div className="dw-hd">
            <h2 id={titleId} className="dw-title">
              Add game
            </h2>
            <p className="dw-note ag-sub">
              {step === "search" ? `Search for the game and pick it to fill in the details. It goes to ${where.to}.` : `It goes to ${where.to}. Only the title is required.`}
            </p>
          </div>
        </div>
        <div ref={bodyRef} className="dw-pane ag-pane">
          <div className="field ag-dest">
            <span className="lbl" id="ag-dest">
              Add to
            </span>
            <div className="seg-ctl lg act-seg" role="group" aria-labelledby="ag-dest">
              {STATUSES.map((s) => (
                <button type="button" key={s.id} aria-pressed={status === s.id} onClick={() => setStatus(s.id)}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          {step === "search" ? <GamePicker initialQuery={request.query} onPick={pick} onManual={byHand} /> : null}

          {step === "form" ? (
            <div className="dw-sec">
              {picked ? (
                <PickedSummary
                  c={picked}
                  action={
                    <>
                      {picked.alreadyInTracker ? <p className="gp-warn">This looks like a game you already track. Adding it again makes a second entry.</p> : null}
                      <button type="button" className="btn gp-change" onClick={() => setStep("search")}>
                        Choose a different game
                      </button>
                    </>
                  }
                />
              ) : (
                <button type="button" className="btn ghost gp-change" onClick={() => setStep("search")}>
                  Search for the game instead
                </button>
              )}
              <section className="ed-sec" aria-labelledby="ed-h-game">
                <h3 id="ed-h-game" className="dw-h3 ed-h3">
                  Game
                </h3>
                <GameSection
                  isNew
                  values={{ ...vals, addedOn }}
                  wishlist={status === "wishlist"}
                  latest={today}
                  save={set}
                  onPriceInvalid={setPriceBad}
                  tags={<TextField id="tags" label="Tags" span value={tagsText} live validate={() => tagsErr} onSave={setTagsText} />}
                  art={<p className="dw-note">Art and prices are looked up once the game is added.</p>}
                />
              </section>

              {status === "playing" ? (
                <section className="ed-sec" aria-labelledby="ed-h-play">
                  <h3 id="ed-h-play" className="dw-h3 ed-h3">
                    Play
                  </h3>
                  <div className="form-grid dw-form">
                    <div className="field span2">
                      <TargetPicker value={target} onChange={setTarget} labelId="ag-target" hint={progress ? "How far you plan to go. It sets the time-left and progress figures." : "How far you plan to go."} />
                    </div>
                    <div className="field">
                      <label htmlFor="ag-started">Started on</label>
                      <input id="ag-started" type="date" className="inp num" value={startedOn} max={today} aria-invalid={startBad ? true : undefined} onChange={(e) => setStartedOn(e.target.value)} />
                      <span className="hint bad" role="alert">
                        {startBad}
                      </span>
                    </div>
                    <DurationCommit label="Already played (optional)" minutes={clockMin} allowEmpty placeholder="0h 00m" onSave={async (m) => (setClockMin(m), null)} />
                    <div className="span2">
                      <TextCommit label="Area" value={area ?? ""} placeholder="Where are you?" onSave={async (v) => (setArea(v), null)} />
                    </div>
                    <div className="span2">
                      <TextCommit label="Playthrough notes" value={ptNotes ?? ""} multiline placeholder="Where you are, what's next" onSave={async (v) => (setPtNotes(v), null)} />
                    </div>
                    <NamesField names={ptWith} onChange={setPtWith} />
                  </div>
                </section>
              ) : null}

              {status === "completed" ? (
                <section className="ed-sec" aria-labelledby="ed-h-completion">
                  <h3 id="ed-h-completion" className="dw-h3 ed-h3">
                    Completion
                  </h3>
                  <CompletionFields title={vals.title.trim() || "this game"} today={today} values={comp} save={(p) => setComp((c) => ({ ...c, ...p }))} />
                </section>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      <div className="ag-foot">
        {step === "search" ? (
          <button type="button" className="btn left" onClick={byHand}>
            Enter details by hand
          </button>
        ) : null}
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        {step === "form" ? (
          <button className="btn primary" disabled={!canSave}>
            Add game
          </button>
        ) : null}
      </div>
      <button type="button" className="ibtn2 dw-close" aria-label="Close" onClick={onClose}>
        <Icon icon={X} />
      </button>
    </form>
  );
}
