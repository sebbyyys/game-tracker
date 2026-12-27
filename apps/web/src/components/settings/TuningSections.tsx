import { ArrowDown, ArrowUp, Plus, Star, Trash2 } from "lucide-react";
import { DEFAULT_WHAT_NEXT } from "@gt/core";
import { useEffect, useMemo, useState } from "react";
import { showsProgress } from "@gt/core";
import { Icon } from "../ui.tsx";
import type { Settings } from "../../lib/types.ts";
import { NumField, Section, num, useSettingsSlice, type Slice } from "./common.tsx";
import { Fold } from "./Fold.tsx";
import { SHIPPED_PICK, sameValue } from "./shipped.ts";

/** Each section edits a draft of its own slice of the settings and saves just that slice. */
function useDraft<T>(source: T) {
  const [draft, setDraft] = useState<T>(source);
  const key = JSON.stringify(source);
  useEffect(() => setDraft(source), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(draft) !== key;
  return { draft, setDraft, dirty, reset: () => setDraft(source) };
}

/** Wire a draft into the page-level unsaved-changes bar. */
function useSlice<T>(id: string, label: string, d: ReturnType<typeof useDraft<T>>, patch: (draft: T) => Partial<Settings> | string) {
  const slice: Slice = { label, dirty: d.dirty, reset: d.reset, patch: () => patch(d.draft) };
  return useSettingsSlice(id, slice);
}

const bad = (what: string) => `Enter a number for ${what}.`;

/** What a folded tuning section says: whether it still matches what the app ships with. */
const asShipped = (a: unknown, b: unknown) => (sameValue(a, b) ? "Default" : "Changed");

export function GoalsSection({ s }: { s: Settings }) {
  const src = { yearlyGoal: String(s.yearlyGoal), hoursPerWeek: String(s.hoursPerWeek), follow: s.statsYear == null, statsYear: String(s.statsYear ?? new Date().getFullYear()), quick: String(s.quickWinUnderHours), stale: String(s.staleAfterDays), progress: showsProgress(s) };
  const draft = useDraft(src);
  const { draft: d, setDraft } = draft;
  const set = (p: Partial<typeof src>) => setDraft({ ...d, ...p });
  const { save } = useSlice("goals", "Goals and pace", draft, (d) => {
    const vals = { yearlyGoal: num(d.yearlyGoal), hoursPerWeek: num(d.hoursPerWeek), quickWinUnderHours: num(d.quick), staleAfterDays: num(d.stale) };
    const year = d.follow ? null : num(d.statsYear);
    const names: Record<string, string> = { yearlyGoal: "the yearly goal", hoursPerWeek: "hours per week", quickWinUnderHours: "the quick-win threshold", staleAfterDays: "the stale limit" };
    for (const [k, v] of Object.entries(vals)) if (Number.isNaN(v)) return bad(names[k]!);
    if (year !== null && Number.isNaN(year)) return bad("the stats year");
    return { ...vals, statsYear: year, playing: { showProgress: d.progress } };
  });
  return (
    <Section id="goals" title="Goals and pace" help="The yearly goal and weekly hours drive the dashboard's pace and forecasts.">
      <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="st-form">
        <div className="form-grid st-grid3">
          <NumField id="st-goal" label="Yearly goal (games)" value={d.yearlyGoal} onChange={(v) => set({ yearlyGoal: v })} />
          <NumField id="st-hpw" label="Hours per week" value={d.hoursPerWeek} onChange={(v) => set({ hoursPerWeek: v })} hint="How much you expect to play. Time to clear uses your recent play once two weeks are logged." />
          <div className="field">
            <label htmlFor="st-year">Stats year</label>
            <input id="st-year" className="inp num" inputMode="numeric" value={d.follow ? String(new Date().getFullYear()) : d.statsYear} disabled={d.follow} onChange={(e) => set({ statsYear: e.target.value })} />
            <label className="check hint">
              <input type="checkbox" checked={d.follow} onChange={(e) => set({ follow: e.target.checked })} />
              Follow the current year
            </label>
          </div>
          <NumField id="st-quick" label="Quick win under (hours)" value={d.quick} onChange={(v) => set({ quick: v })} hint="Backlog games shorter than this count as quick wins." />
          <NumField id="st-stale" label="Stale after (days)" value={d.stale} onChange={(v) => set({ stale: v })} hint="Playing games untouched this long get flagged." />
          <div className="field">
            <span className="lbl">Game length</span>
            <label className="check">
              <input type="checkbox" role="switch" checked={d.progress} onChange={(e) => set({ progress: e.target.checked })} />
              Progress towards game length
            </label>
            <span className="hint">Shows % done, time left and an estimated finish, worked out from How Long to Beat.</span>
          </div>
        </div>
      </form>
    </Section>
  );
}

export function PickScoreSection({ s }: { s: Settings }) {
  const src = { pp: { High: String(s.priorityPoints.High), Medium: String(s.priorityPoints.Medium), Low: String(s.priorityPoints.Low), Unset: String(s.priorityPoints.Unset) }, buckets: s.lengthBuckets.map((b) => ({ label: b.label, from: String(b.fromHours), bonus: String(b.pickBonus) })) };
  const draft = useDraft(src);
  const { draft: d, setDraft } = draft;
  const setB = (i: number, p: Partial<(typeof src.buckets)[number]>) => setDraft({ ...d, buckets: d.buckets.map((b, j) => (j === i ? { ...b, ...p } : b)) });
  const sortB = () => setDraft({ ...d, buckets: [...d.buckets].sort((a, b) => num(a.from) - num(b.from) || 0) });
  const { save } = useSlice("pick", "Pick score", draft, (d) => {
    const pp = { High: num(d.pp.High), Medium: num(d.pp.Medium), Low: num(d.pp.Low), Unset: num(d.pp.Unset) };
    if (Object.values(pp).some(Number.isNaN)) return bad("every priority");
    const lengthBuckets = d.buckets.map((b) => ({ label: b.label, fromHours: num(b.from), pickBonus: num(b.bonus) }));
    if (lengthBuckets.some((b) => Number.isNaN(b.fromHours) || Number.isNaN(b.pickBonus))) return bad("each length bucket's hours and bonus");
    return { priorityPoints: pp, lengthBuckets };
  });
  return (
    <Section id="pick" title="Pick score" help="Pick rank and Pick score (in a game's details and as Backlog columns) are priority points plus a bonus for how long it is." fold={{ status: asShipped({ priorityPoints: s.priorityPoints, lengthBuckets: s.lengthBuckets }, SHIPPED_PICK), dirty: draft.dirty }}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="st-form">
        <h3 className="st-sub">Priority points</h3>
        <div className="form-grid st-grid4">
          {(["High", "Medium", "Low", "Unset"] as const).map((k) => (
            <NumField key={k} id={`st-pp-${k}`} label={k === "Unset" ? "Not set" : k} value={d.pp[k]} onChange={(v) => setDraft({ ...d, pp: { ...d.pp, [k]: v } })} />
          ))}
        </div>
        <h3 className="st-sub">Length buckets</h3>
        <div className="st-rows" role="group" aria-label="Length buckets">
          <div className="st-row st-hd st-b">
            <span>Label</span><span>From (hours)</span><span>Pick bonus</span><span />
          </div>
          {d.buckets.map((b, i) => (
            <div className="st-row st-b" key={i}>
              <input className="inp" aria-label={`Bucket ${i + 1} label`} value={b.label} onChange={(e) => setB(i, { label: e.target.value })} />
              <input className="inp num" aria-label={`Bucket ${i + 1} from hours`} inputMode="decimal" value={b.from} onChange={(e) => setB(i, { from: e.target.value })} onBlur={sortB} />
              <input className="inp num" aria-label={`Bucket ${i + 1} pick bonus`} inputMode="decimal" value={b.bonus} onChange={(e) => setB(i, { bonus: e.target.value })} />
              <button type="button" className="ibtn2" aria-label={`Remove bucket ${b.label || i + 1}`} disabled={d.buckets.length <= 1} onClick={() => setDraft({ ...d, buckets: d.buckets.filter((_, j) => j !== i) })}>
                <Icon icon={Trash2} />
              </button>
            </div>
          ))}
        </div>
        <button type="button" className="btn st-add" onClick={() => setDraft({ ...d, buckets: [...d.buckets, { label: "", from: String((Number(d.buckets.at(-1)?.from) || 0) + 25), bonus: "0" }] })}>
          <Icon icon={Plus} />Add bucket
        </button>
      </form>
    </Section>
  );
}

const NEXT_WEIGHTS = [
  ["priority", "Priority", "High beats Medium beats Low."],
  ["length", "Short length", "Games you could finish in a week of play, using your hours per week."],
  ["waiting", "Time waiting", "Games that have sat in the backlog the longest."],
  ["owned", "Owned", "Games you already own rank above wishlist games."],
  ["price", "Price", "Wishlist games on sale or cheap."],
] as const;

/** How much each thing counts in the "Next" order. 0 ignores it, 1 is the usual weight. */
export function WhatNextSection({ s }: { s: Settings }) {
  const w = s.backlog?.whatNext ?? DEFAULT_WHAT_NEXT;
  const draft = useDraft(w);
  const { draft: d, setDraft } = draft;
  useSlice("whatnext", "What next", draft, (d) => ({ backlog: { whatNext: d } }));
  return (
    <Section id="what-next" title="What next" help="The Next order (the Backlog, Up next and picks) ranks games by these. 0 ignores a factor, 1 is the usual weight, 3 counts triple." fold={{ status: asShipped(w, DEFAULT_WHAT_NEXT), dirty: draft.dirty }}>
      <div className="st-form">
        <div className="st-weights">
          {NEXT_WEIGHTS.map(([k, label, hint]) => (
            <div className="field st-weight" key={k}>
              <label htmlFor={`st-wn-${k}`}>{label}</label>
              <div className="st-weight-in">
                <input id={`st-wn-${k}`} type="range" min={0} max={3} step={0.5} value={d[k]} onChange={(e) => setDraft({ ...d, [k]: Number(e.target.value) })} aria-valuetext={String(d[k])} />
                <output className="num" htmlFor={`st-wn-${k}`}>{d[k]}</output>
              </div>
              <span className="hint">{hint}</span>
            </div>
          ))}
        </div>
        <button type="button" className="btn st-add" onClick={() => setDraft(DEFAULT_WHAT_NEXT)}>
          Reset to defaults
        </button>
      </div>
    </Section>
  );
}

export function BandsSection({ s }: { s: Settings }) {
  const src = { bands: s.scoreBands.map((b) => ({ label: b.label, from: String(b.fromScore) })), eras: s.releaseEras.map(String) };
  const draft = useDraft(src);
  const { draft: d, setDraft } = draft;
  const { save } = useSlice("bands", "Score bands and eras", draft, (d) => {
    const scoreBands = d.bands.map((b) => ({ label: b.label, fromScore: num(b.from) }));
    const releaseEras = d.eras.map(num);
    if (scoreBands.some((b) => Number.isNaN(b.fromScore))) return bad("each score band's starting score");
    if (releaseEras.some(Number.isNaN)) return bad("each era's start year");
    return { scoreBands, releaseEras };
  });
  const sorted = useMemo(() => d.eras.length, [d.eras.length]);
  return (
    <Section id="bands" title="Score bands and release eras" help="Bands name your ratings on the Completed page. Eras group games by release year in charts.">
      <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="st-form">
        <div className="st-two">
          <Fold title="Score bands" status={`${d.bands.length} bands`} dirty={JSON.stringify(d.bands) !== JSON.stringify(src.bands)} openOnLink>
            <div className="st-rows" role="group" aria-label="Score bands">
              <div className="st-row st-hd st-s"><span>Label</span><span>From score</span><span /></div>
              {d.bands.map((b, i) => (
                <div className="st-row st-s" key={i}>
                  <input className="inp" aria-label={`Band ${i + 1} label`} value={b.label} onChange={(e) => setDraft({ ...d, bands: d.bands.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                  <input className="inp num" aria-label={`Band ${i + 1} from score`} inputMode="numeric" value={b.from} onChange={(e) => setDraft({ ...d, bands: d.bands.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)) })} onBlur={() => setDraft({ ...d, bands: [...d.bands].sort((a, b) => num(a.from) - num(b.from) || 0) })} />
                  <button type="button" className="ibtn2" aria-label={`Remove band ${b.label || i + 1}`} disabled={d.bands.length <= 1} onClick={() => setDraft({ ...d, bands: d.bands.filter((_, j) => j !== i) })}>
                    <Icon icon={Trash2} />
                  </button>
                </div>
              ))}
            </div>
            <button type="button" className="btn st-add" onClick={() => setDraft({ ...d, bands: [...d.bands, { label: "", from: "1" }] })}>
              <Icon icon={Plus} />Add band
            </button>
          </Fold>
          <Fold title="Release eras (start years)" status={`${d.eras.length} eras`} dirty={JSON.stringify(d.eras) !== JSON.stringify(src.eras)} openOnLink>
            <div className="st-rows" role="group" aria-label="Release eras">
              {d.eras.map((y, i) => (
                <div className="st-row st-e" key={i}>
                  <input className="inp num" aria-label={`Era ${i + 1} start year`} inputMode="numeric" value={y} onChange={(e) => setDraft({ ...d, eras: d.eras.map((x, j) => (j === i ? e.target.value : x)) })} onBlur={() => setDraft({ ...d, eras: [...d.eras].sort((a, b) => num(a) - num(b) || 0) })} />
                  <button type="button" className="ibtn2" aria-label={`Remove era ${y}`} disabled={sorted <= 1} onClick={() => setDraft({ ...d, eras: d.eras.filter((_, j) => j !== i) })}>
                    <Icon icon={Trash2} />
                  </button>
                </div>
              ))}
            </div>
            <button type="button" className="btn st-add" onClick={() => setDraft({ ...d, eras: [...d.eras, String((Number(d.eras.at(-1)) || 2010) + 10)] })}>
              <Icon icon={Plus} />Add era
            </button>
          </Fold>
        </div>
      </form>
    </Section>
  );
}

export function PlatformsSection({ s }: { s: Settings }) {
  // `def` is the row new games get (-1 = none), so it survives a rename and follows a move.
  const draft = useDraft({ list: s.platforms, def: s.defaultPlatform == null ? -1 : s.platforms.indexOf(s.defaultPlatform) });
  const { list, def } = draft.draft;
  const setList = (list: string[], at = def) => draft.setDraft({ list, def: at });
  const [error, setError] = useState<string | null>(null);
  const { save } = useSlice("platforms", "Platforms", draft, (d) => ({ platforms: d.list.map((p) => p.trim()), defaultPlatform: d.list[d.def]?.trim() || null }));
  const [next, setNext] = useState("");
  const move = (i: number, by: number) => {
    const a = [...list];
    const j = i + by;
    if (j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j]!, a[i]!];
    setList(a, def === i ? j : def === j ? i : def);
  };
  const remove = (i: number) => setList(list.filter((_, j) => j !== i), def === i ? -1 : def > i ? def - 1 : def);
  const add = () => {
    const v = next.trim();
    if (!v) return;
    if (list.some((p) => p.toLowerCase() === v.toLowerCase())) return setError(`${v} is already in the list.`);
    setError(null);
    setList([...list, v]);
    setNext("");
  };
  return (
    <Section id="platforms" title="Platforms" help={`The choices offered when you add a game or start playing one. ${list[def] ? `New games get ${list[def]}.` : "Star one to use it for new games."}`} fold={{ status: list[def] ? `${list.length} platforms, ${list[def]} for new games` : `${list.length} platforms`, dirty: draft.dirty }}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="st-form">
        <ul className="st-rows st-plat" aria-label="Platforms">
          {list.map((p, i) => (
            <li className="st-row st-p" key={i}>
              <input className="inp" aria-label={`Platform ${i + 1}`} value={p} onChange={(e) => setList(list.map((x, j) => (j === i ? e.target.value : x)))} />
              <button type="button" className="ibtn2 st-def" aria-label={`Use ${p} for new games`} title="Use for new games" aria-pressed={def === i} onClick={() => setList(list, def === i ? -1 : i)}><Icon icon={Star} /></button>
              <button type="button" className="ibtn2" aria-label={`Move ${p} up`} disabled={i === 0} onClick={() => move(i, -1)}><Icon icon={ArrowUp} /></button>
              <button type="button" className="ibtn2" aria-label={`Move ${p} down`} disabled={i === list.length - 1} onClick={() => move(i, 1)}><Icon icon={ArrowDown} /></button>
              <button type="button" className="ibtn2" aria-label={`Remove ${p}`} onClick={() => remove(i)}><Icon icon={Trash2} /></button>
            </li>
          ))}
        </ul>
        <div className="st-addrow">
          <input className="inp" aria-label="New platform" placeholder="Add a platform" value={next} onChange={(e) => setNext(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
          <button type="button" className="btn" onClick={add}><Icon icon={Plus} />Add</button>
        </div>
        {error ? <p className="st-err" role="alert">{error}</p> : null}
      </form>
    </Section>
  );
}
