import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { licenceAddSummary, licenceDateCheck, licenceTitleKey, MAX_LICENCE_BYTES, type DateOrder, type LicenceAddStatus, type LicenceDateCheck } from "@gt/core";
import { Combobox } from "../Combobox.tsx";
import { Dialog } from "../Dialog.tsx";
import { Select } from "../Select.tsx";
import { Icon } from "../ui.tsx";
import { api } from "../../lib/api.ts";
import { shortDate } from "../../lib/dates.ts";
import { toast } from "../../lib/undo.ts";
import "../../styles/steam.css";
import "../../styles/steam-dates.css";
import { SRow } from "./common.tsx";
import { ADD_OPTIONS, addBody, AddFields, addProblems, addTitle, NO_ADD, type AddDraft } from "./SteamAddFields.tsx";

const LICENCES_URL = "https://store.steampowered.com/account/licenses/";

interface Game { id: number; title: string; platform: string | null; owned: boolean; addedOn: string | null; onWishlist: boolean; wishlistDate: boolean; firstPlayedOn: string | null }
interface Match { gameId: number; date: string; name: string; how: "exact" | "edition" | "weak"; others: number; check: LicenceDateCheck; selected: boolean }
interface Preview {
  needsDateOrder: string | null;
  read: number;
  ignoredLines: number;
  matches: Match[];
  unmatched: { name: string; date: string; reason: "none" | "add-on" }[];
  skipped: { name: string; date: string; why: "demo" | "free-weekend" }[];
  games: Game[];
}
interface Pick { text: string; on?: boolean }

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const WARN: Record<LicenceDateCheck, string | null> = { ok: null, already: "Already set", wishlist: "On your wishlist", "after-added": "Later than the current date", "after-play": "Later than your first play" };

const dateLabel = (game: Game) => (game.onWishlist ? "Wishlisted on" : "Got it on");

/** "03/04/2025" → what each order would make of it. */
function orderExamples(d: string): Record<DateOrder, string> {
  const [a, b, y] = d.split(/[./-]/).map(Number) as [number, number, number];
  const iso = (m: number, day: number) => `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { dmy: shortDate(iso(b, a)), mdy: shortDate(iso(a, b)) };
}

function Change({ label, from, to }: { label: string; from: string | null; to: string }) {
  return (
    <span className="sd-change">
      {label}: {from ? shortDate(from) : "not set"} <span aria-hidden="true">→</span>
      <span className="sr-only">changes to</span> <b>{shortDate(to)}</b>
    </span>
  );
}

function Item({ game, date, on, check, onToggle, licence, weak }: { game: Game; date: string; on: boolean; check: LicenceDateCheck; onToggle: (on: boolean) => void; licence: string; weak: boolean }) {
  const already = check === "already";
  return (
    <label className={`sd-item${on ? " on" : ""}${already ? " done" : ""}`}>
      <input type="checkbox" className="sv-chk" checked={on} disabled={already} onChange={(e) => onToggle(e.target.checked)} />
      <span className="sd-main">
        <span className="sd-title">{game.title}{game.platform ? <span className="sd-plat">{game.platform}</span> : null}</span>
        {already ? <span className="sd-change">{dateLabel(game)}: {shortDate(date)}</span> : <Change label={dateLabel(game)} from={game.addedOn} to={date} />}
        <span className="sd-from">{licence}</span>
        <span className="sd-flags">
          {WARN[check] ? <span className={`sd-flag${already ? "" : " warn"}`}>{WARN[check]}</span> : null}
          {weak && !already ? <span className="sd-flag warn">Check the match</span> : null}
        </span>
      </span>
    </label>
  );
}

/** A game picked by hand for a licence that matched nothing, and whether its date is ticked. */
function pickedFor(pick: Pick | undefined, date: string, labels: Map<string, Game>) {
  const game = pick ? labels.get(pick.text) : undefined;
  if (!pick || !game) return null;
  const check = licenceDateCheck(date, game.addedOn, game.firstPlayedOn, game);
  return { game, check, on: check !== "already" && (pick.on ?? check === "ok") };
}

interface RowProps {
  index: number;
  name: string;
  date: string;
  addOn: boolean;
  pick: Pick | undefined;
  draft: AddDraft | undefined;
  options: string[];
  labels: Map<string, Game>;
  titleProblem: string | null;
  /** The picked game is also ticked under "Matched". */
  also: boolean;
  today: string;
  onPick: (name: string, patch: Partial<Pick>) => void;
  onDraft: (name: string, patch: Partial<AddDraft>) => void;
}

/** One "Not matched" licence: pick a game you have, or add this one. Memoised, so typing in one row leaves the rest alone. */
const Unmatched = memo(function Unmatched({ index, name, date, addOn, pick, draft = NO_ADD, options, labels, titleProblem, also, today, onPick, onDraft }: RowProps) {
  const p = pickedFor(pick, date, labels);
  return (
    <li className="sd-un">
      <div className="sd-un-head">
        <span className="sd-title">{name}</span>
        <span className="sd-from">{shortDate(date)}{addOn ? ", add-on" : ""}</span>
      </div>
      <div className="sd-un-pick">
        <label className="sr-only" htmlFor={`sd-pick-${index}`}>Game for {name}</label>
        <Combobox id={`sd-pick-${index}`} value={pick?.text ?? ""} onChange={(text) => onPick(name, { text, on: undefined })} options={options} placeholder="Pick a game by hand" />
        <div className="sd-addto">
          <label htmlFor={`sd-to-${index}`}>Add to<span className="sr-only">: {name}</span></label>
          <Select id={`sd-to-${index}`} value={draft.status} options={ADD_OPTIONS} onChange={(status) => onDraft(name, { status: status as AddDraft["status"] })} />
        </div>
      </div>
      {p ? <Item game={p.game} date={date} on={p.on} check={p.check} weak={false} licence={also ? "Also matched above; the earlier date is used." : ""} onToggle={(on) => onPick(name, { on })} /> : null}
      {draft.status === "no" ? null : <AddFields id={`sd-add-${index}`} date={date} licence={name} draft={draft} titleProblem={titleProblem} today={today} onChange={(patch) => onDraft(name, patch)} />}
    </li>
  );
});

function PurchaseDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ticks, setTicks] = useState<ReadonlyMap<number, boolean>>(new Map());
  const [picks, setPicks] = useState<ReadonlyMap<string, Pick>>(new Map());
  const [drafts, setDrafts] = useState<ReadonlyMap<string, AddDraft>>(new Map());
  const [showRest, setShowRest] = useState(false);
  const top = useRef<HTMLParagraphElement>(null);
  const review = preview && !preview.needsDateOrder ? preview : null;

  // The pasted text is dropped once the dialog has faded out.
  useEffect(() => {
    if (open) return;
    const t = setTimeout(() => { setText(""); setPreview(null); }, 300);
    return () => clearTimeout(t);
  }, [open]);

  // Each step starts at its top, with focus on its first line.
  useEffect(() => {
    if (!review) return;
    top.current?.focus();
    top.current?.closest(".db")?.scrollTo({ top: 0 });
  }, [review]);

  const byId = useMemo(() => new Map((review?.games ?? []).map((g) => [g.id, g])), [review]);
  // Titles tracked more than once are told apart by platform (and by number if that is not enough).
  const labels = useMemo(() => {
    const titles = new Map<string, number>();
    for (const g of review?.games ?? []) titles.set(g.title, (titles.get(g.title) ?? 0) + 1);
    const out = new Map<string, Game>();
    for (const g of review?.games ?? []) {
      let label = titles.get(g.title)! > 1 && g.platform ? `${g.title} (${g.platform})` : g.title;
      for (let n = 2; out.has(label); n++) label = `${g.title} (${n})`;
      out.set(label, g);
    }
    return out;
  }, [review]);
  const options = useMemo(() => [...labels.keys()], [labels]);
  // Ticked by default first, then those to check, then those already set.
  const matches = useMemo(() => {
    const rank = (m: Match) => (m.check === "already" ? 2 : m.selected ? 0 : 1);
    return [...(review?.matches ?? [])].sort((a, b) => rank(a) - rank(b));
  }, [review]);

  const isOn = (m: Match) => m.check !== "already" && (ticks.get(m.gameId) ?? m.selected);
  const ticked = new Set(matches.filter(isOn).map((m) => m.gameId));

  // One date per game: the earliest of what is ticked.
  const chosen = new Map<number, string>();
  const take = (gameId: number, date: string) => {
    const have = chosen.get(gameId);
    if (!have || date < have) chosen.set(gameId, date);
  };
  for (const m of matches) if (isOn(m)) take(m.gameId, m.date);
  for (const u of review?.unmatched ?? []) {
    const p = pickedFor(picks.get(u.name), u.date, labels);
    if (p?.on) take(p.game.id, u.date);
  }

  // The games to add, and what stops any of them.
  const today = new Date().toLocaleDateString("sv");
  const tracked = useMemo(() => new Set((review?.games ?? []).map((g) => licenceTitleKey(g.title))), [review]);
  const adding = (review?.unmatched ?? []).flatMap((u) => {
    const d = drafts.get(u.name);
    if (!d || d.status === "no") return [];
    return [{ name: u.name, date: u.date, draft: { ...d, status: d.status as LicenceAddStatus }, title: addTitle(u.name, d) }];
  });
  const twins = new Map<string, number>();
  for (const a of adding) twins.set(licenceTitleKey(a.title), (twins.get(licenceTitleKey(a.title)) ?? 0) + 1);
  const titleProblems = new Map<string, string>();
  for (const a of adding) {
    const key = licenceTitleKey(a.title);
    if (!key) titleProblems.set(a.name, "Required.");
    else if (tracked.has(key)) titleProblems.set(a.name, "You already track this title. Change it, or choose Don't add.");
    else if (twins.get(key)! > 1) titleProblems.set(a.name, "Another row is adding this title. Change one of them.");
  }
  const stuck = adding.filter((a) => titleProblems.has(a.name) || Object.values(addProblems(a.draft, today)).some(Boolean)).length;

  // A row either picks a game you have or adds one: choosing one clears the other.
  const onPick = useCallback((name: string, patch: Partial<Pick>) => {
    setPicks((x) => new Map(x).set(name, { ...(x.get(name) ?? { text: "" }), ...patch }));
    if (patch.text) setDrafts((x) => (x.has(name) ? new Map(x).set(name, { ...x.get(name)!, status: "no" }) : x));
  }, []);
  const onDraft = useCallback((name: string, patch: Partial<AddDraft>) => {
    setDrafts((x) => new Map(x).set(name, { ...(x.get(name) ?? NO_ADD), ...patch }));
    if (patch.status && patch.status !== "no") setPicks((x) => (x.has(name) ? new Map([...x].filter(([k]) => k !== name)) : x));
  }, []);

  const read = async (dateOrder?: DateOrder) => {
    setErr(null);
    if (!text.trim()) return setErr("Paste the copied page first.");
    if (new TextEncoder().encode(text).length > MAX_LICENCE_BYTES) return setErr("That's more than 1 MB. Copy only the licences page.");
    setBusy(true);
    try {
      setPreview(await api<Preview>("/api/import/steam-licences/preview", { method: "POST", json: { text, dateOrder } }));
      setTicks(new Map());
      setPicks(new Map());
      setDrafts(new Map());
      setShowRest(false);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    setBusy(true);
    setErr(null);
    try {
      const items = [...chosen].map(([gameId, date]) => ({ gameId, date }));
      const add = adding.map((a) => addBody(a.name, a.date, a.draft, today));
      const m = await api<{ result: { updated: number }; activityId: number | null }>("/api/import/steam-licences/apply", { method: "POST", json: add.length ? { items, add } : { items } });
      await qc.invalidateQueries({ queryKey: ["data"] });
      onClose();
      const said = add.length ? `${licenceAddSummary(add, m.result.updated)}.` : m.activityId == null ? "Those dates were already set." : `Set "Got it on" for ${plural(m.result.updated, "game")}.`;
      toast(said, { activityId: m.activityId ?? undefined });
    } catch (e) {
      setErr((e as Error).message);
      // The message is at the top of what may be a long list.
      top.current?.closest(".db")?.scrollTo({ top: 0 });
    } finally {
      setBusy(false);
    }
  };

  const dates = chosen.size ? `Set ${plural(chosen.size, "date")}` : "";
  const games = adding.length ? `${dates ? " and add" : "Add"} ${plural(adding.length, "game")}` : "";
  const action = dates + games || "Set dates";

  const ask = preview?.needsDateOrder ? orderExamples(preview.needsDateOrder) : null;
  const error = err ? <p className="st-err" role="alert">{err}</p> : null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      width={680}
      title="Purchase dates from Steam"
      onSubmit={() => {
        if (!review && !busy) void read();
      }}
      footer={
        review ? (
          <>
            <button type="button" className="btn ghost left" disabled={busy} onClick={() => { setPreview(null); setErr(null); }}>Back</button>
            {stuck ? <span className="sd-stuck" role="status">{plural(stuck, "game")} to add {stuck === 1 ? "needs" : "need"} a fix</span> : null}
            <button type="button" className="btn primary" disabled={busy || stuck > 0 || (chosen.size === 0 && adding.length === 0)} onClick={() => void apply()}>
              {busy ? "Saving…" : action}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn primary" disabled={busy}>{busy ? "Reading…" : "Preview"}</button>
          </>
        )
      }
    >
      {review ? (
        <div className="sd-review">
          <p className="sd-sum" ref={top} tabIndex={-1}>
            Read <b>{plural(review.read, "licence")}</b>: {plural(review.matches.length, "game")} matched, {review.unmatched.length} not matched, {review.skipped.length} skipped.
            {review.ignoredLines ? ` ${plural(review.ignoredLines, "other line")} on the page ignored.` : ""} Only "Got it on" changes, and a game is added only if you choose it.
          </p>
          {error}
          {matches.length ? (
            <ul className="sd-list" aria-label="Matched games">
              {matches.map((m) => (
                <li key={m.gameId}>
                  <Item
                    game={byId.get(m.gameId)!}
                    date={m.date}
                    on={isOn(m)}
                    check={m.check}
                    weak={m.how === "weak"}
                    licence={m.others ? `${m.name} and ${plural(m.others, "other licence")}` : m.name}
                    onToggle={(on) => setTicks((t) => new Map(t).set(m.gameId, on))}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No licence matched a game in your tracker by name. You can pick games by hand below.</p>
          )}
          {review.unmatched.length ? <p className="sd-note">A game you don't track is added only if you choose it. Under "Not matched" you can add it, or pick a game you already have.</p> : null}
          {review.unmatched.length ? (
            <details className="sd-more" open={showRest || matches.length === 0} onToggle={(e) => setShowRest(e.currentTarget.open)}>
              <summary>Not matched ({review.unmatched.length})</summary>
              {showRest || matches.length === 0 ? (
                <ul className="sd-list" aria-label="Not matched">
                  {review.unmatched.map((u, i) => {
                    const p = pickedFor(picks.get(u.name), u.date, labels);
                    return (
                      <Unmatched
                        key={u.name}
                        index={i}
                        name={u.name}
                        date={u.date}
                        addOn={u.reason === "add-on"}
                        pick={picks.get(u.name)}
                        draft={drafts.get(u.name)}
                        options={options}
                        labels={labels}
                        titleProblem={titleProblems.get(u.name) ?? null}
                        also={!!p && ticked.has(p.game.id)}
                        today={today}
                        onPick={onPick}
                        onDraft={onDraft}
                      />
                    );
                  })}
                </ul>
              ) : null}
            </details>
          ) : null}
          {review.skipped.length ? (
            <details className="sd-more">
              <summary>Demos and free weekends skipped ({review.skipped.length})</summary>
              <ul className="sd-skipped">
                {review.skipped.map((s, i) => (
                  <li key={i}><span>{s.name}</span><span className="sd-from">{shortDate(s.date)}</span></li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : (
        <div className="sd-paste">
          <ol className="sv-steps">
            <li>
              Open <a className="st-link" href={LICENCES_URL} target="_blank" rel="noreferrer">your Steam licences page<Icon icon={ExternalLink} /></a> in your browser and sign in to Steam there.
            </li>
            <li>Select everything on that page and copy it (on a computer: Ctrl+A, then Ctrl+C).</li>
            <li>Paste it below. You see every change before anything is saved.</li>
          </ol>
          <div className="field">
            <label htmlFor="sd-text">The copied page</label>
            <textarea id="sd-text" className="txa" rows={8} value={text} autoComplete="off" spellCheck={false} onChange={(e) => { setText(e.target.value); setPreview(null); setErr(null); }} />
          </div>
          <p className="sd-note">The app never opens that page or asks for your Steam password. The text is read once and isn't saved.</p>
          {ask ? (
            <div className="sd-order" role="group" aria-label="Date order">
              <p>Dates such as {preview!.needsDateOrder} can be read two ways. Which is it?</p>
              <button type="button" className="btn" disabled={busy} onClick={() => void read("dmy")}>Day first: {ask.dmy}</button>
              <button type="button" className="btn" disabled={busy} onClick={() => void read("mdy")}>Month first: {ask.mdy}</button>
            </div>
          ) : null}
          {error}
        </div>
      )}
    </Dialog>
  );
}

/** Settings → Steam: set "Got it on" from the licences page you copy and paste. */
export function SteamPurchaseDates() {
  const [open, setOpen] = useState(false);
  // A fresh dialog each time it is opened.
  const [run, setRun] = useState(0);
  return (
    <div className="sd-row">
      <SRow title="Purchase dates from Steam" help={'Set "Got it on" for the games you track to the day you got them on Steam, from your licences page. A game you don\'t track is added only if you choose it.'}>
        <button type="button" className="btn" onClick={() => { setRun((n) => n + 1); setOpen(true); }}>Paste purchase dates</button>
      </SRow>
      <PurchaseDialog key={run} open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
