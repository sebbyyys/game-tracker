import { ChevronDown, ExternalLink, Plus, Search } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { GameArt } from "../GameArt.tsx";
import { Dialog } from "../Dialog.tsx";
import { PlatformLabel } from "../platforms/PlatformIcon.tsx";
import { Button, EmptyState, Icon, IconButton, Panel, Skeleton } from "../ui.tsx";
import { useGames, useAchievements } from "../../lib/queries.ts";
import { STATUS_LABEL } from "../../lib/nav.ts";
import { shortDate } from "../../lib/dates.ts";
import type { Achievement } from "../../lib/types.ts";
import { AchDetail } from "./AchDetail.tsx";
import { NoMatches } from "../NoMatches.tsx";
import { today } from "./AchievementDialog.tsx";
import { BANDS, BAND_LABEL, FILTERS, SORTS, bandCounts, filterOne, oneCounts, oneFacts, oneProgress, pctText, readOne, saveOne, sortOne, type Band, type OneFilter, type OneSort, type OneState, isUnlocked } from "./achOne.ts";
import { OneRow } from "./OneRow.tsx";
import { SyncGameButton } from "./sync.tsx";
import { useShowHidden } from "./hidden.ts";
import { SECTIONS, gameProgress, listNotLoaded, rowsByGame, type SectionId } from "./achSections.ts";
import { useTargetActions } from "./targetActions.ts";
import { AchievementsIcon } from "../icons/OwnIcon.tsx";
import "../../styles/ach-one.css";

/** A game that has achievements, as the picker lists it. */
export interface PickGame {
  id: number;
  title: string;
  unlocked: number;
  total: number;
  section: SectionId;
  /** Only the unlocked ones are known. */
  notLoaded: boolean;
  /** Most recently played first: Steam's last-played date, else the latest unlock. */
  recent: string;
}

/** Games that have achievements, most recently played first. */
export function usePickGames(): PickGame[] {
  const list = useAchievements();
  const games = useGames();
  return useMemo(() => {
    const info = new Map((games.data ?? []).map((g) => [g.id, g]));
    const picks = [...rowsByGame(list.data ?? [])].map(([id, rows]): PickGame => {
      const g = info.get(id);
      const p = gameProgress(id, rows, g);
      return { id, title: g?.title ?? `Game ${id}`, unlocked: p.unlocked, total: p.total, section: p.section, notLoaded: p.notLoaded, recent: g?.steamLastPlayedOn ?? p.lastUnlocked ?? "" };
    });
    return picks.sort((a, b) => (a.recent === b.recent ? a.title.localeCompare(b.title) : a.recent < b.recent ? 1 : -1));
  }, [list.data, games.data]);
}

function SwitchGame({ open, onClose, games, current, onPick }: { open: boolean; onClose: () => void; games: PickGame[]; current: number; onPick: (id: number) => void }) {
  const [q, setQ] = useState("");
  const list = useMemo(() => games.filter((g) => !q.trim() || g.title.toLowerCase().includes(q.trim().toLowerCase())), [games, q]);
  return (
    <Dialog open={open} onClose={() => { setQ(""); onClose(); }} title="Switch game" sub="Games that have achievements, most recently played first in each group." width={460}>
      <div className="ao-pick">
        <label className="ach-q ao-pick-q">
          <Search aria-hidden="true" className="i" />
          <input type="search" className="inp" aria-label="Search games with achievements" placeholder="Search games" value={q} onChange={(e) => setQ(e.target.value)} data-autofocus />
        </label>
        <ul className="ao-pick-list" role="listbox" aria-label="Games with achievements">
          {list.length === 0 ? <li className="muted ao-pick-none">No game matches "{q}".</li> : null}
          {SECTIONS.map((sec) => {
            const inSec = list.filter((g) => g.section === sec.id);
            if (!inSec.length) return null;
            return (
              <li key={sec.id} role="group" aria-labelledby={`ao-pick-${sec.id}`}>
                <span className="ao-pick-h" id={`ao-pick-${sec.id}`}>{sec.label}</span>
                <ul role="presentation">
                  {inSec.map((g) => (
                    <li key={g.id} role="option" aria-selected={g.id === current}>
                      <button type="button" onClick={() => { setQ(""); onPick(g.id); }}>
                        <b>{g.title}</b>
                        <span className="muted num">{g.notLoaded ? `${g.unlocked} unlocked` : `${g.unlocked} of ${g.total}`}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      </div>
    </Dialog>
  );
}

function Fact({ label, a, none = "None yet" }: { label: string; a: Achievement | null; none?: string }) {
  return (
    <div className="ao-fact">
      <span className="ao-fact-l">{label}</span>
      <b className="ao-fact-v">{a ? a.name : none}</b>
      <span className="ao-fact-s muted">{a?.rarityPct != null ? `${pctText(a.rarityPct)} of players` : " "}</span>
    </div>
  );
}

/** Everything about one game's achievements: header, progress, facts, filters, the list and the side panel. */
export function OneGame({ gameId, games, onSwitch, onOpenGame, onAdd }: { gameId: number; games: PickGame[]; onSwitch: (id: number) => void; onOpenGame: (id: number) => void; onAdd?: () => void }) {
  const q = useAchievements(gameId);
  const all = useGames();
  const g = all.data?.find((x) => x.id === gameId);
  const tg = useTargetActions();
  const showHidden = useShowHidden();
  const [st, setSt] = useState<OneState>(() => readOne(gameId));
  const [search, setSearch] = useState("");
  const [picking, setPicking] = useState(false);
  const [nav, setNav] = useState<{ ids: number[]; id: number | null }>({ ids: [], id: null });
  const set = useCallback(
    (patch: Partial<OneState>) =>
      setSt((s) => {
        const n = { ...s, ...patch };
        saveOne(gameId, n);
        return n;
      }),
    [gameId],
  );

  const list = useMemo(() => q.data ?? [], [q.data]);
  const counts = useMemo(() => oneCounts(list, st.band, search), [list, st.band, search]);
  const bands = useMemo(() => bandCounts(list), [list]);
  const facts = useMemo(() => oneFacts(list), [list]);
  const notLoaded = listNotLoaded(g, list);
  const prog = useMemo(() => oneProgress(list, notLoaded), [list, notLoaded]);
  const shown = useMemo(() => sortOne(filterOne(list, st, search), st.sort), [list, st, search]);
  const going = useMemo(() => sortOne(list.filter((a) => a.target), "going").sort((a, b) => Number(isUnlocked(a)) - Number(isUnlocked(b))), [list]);
  const title = g?.title ?? games.find((x) => x.id === gameId)?.title ?? `Game ${gameId}`;
  const lastUnlock = useMemo(() => list.reduce<string | null>((m, a) => (a.unlockedOn && (!m || a.unlockedOn > m) ? a.unlockedOn : m), null), [list]);
  const t = today();
  const openOne = useCallback((a: Achievement) => setNav({ ids: shown.map((x) => x.id), id: a.id }), [shown]);
  const openFromGoing = useCallback((a: Achievement) => setNav({ ids: going.map((x) => x.id), id: a.id }), [going]);
  const toggleTarget = useCallback((a: Achievement) => void tg.setTarget(a, !a.target), [tg]);

  if (q.isLoading) return <Panel><Skeleton heights={[96, 40, 40, 40]} gap={8} /></Panel>;

  const meta = [g ? STATUS_LABEL[g.status] : null, lastUnlock ? `last unlock ${shortDate(lastUnlock, t)}` : null].filter(Boolean).join(", ");
  return (
    <div className="ao" data-testid="one-game">
      <section className="pn ao-head" data-game-id={gameId} aria-label={`${title} achievements`}>
        <button type="button" className="ao-art ao-art-btn" tabIndex={-1} aria-hidden="true" onClick={() => onOpenGame(gameId)}>
          <GameArt game={g ?? { id: gameId, title }} variant="thumb" w={168} />
        </button>
        <div className="ao-hmain">
          <div className="ao-title">
            <h2><button type="button" className="rowlink ao-title-link" onClick={() => onOpenGame(gameId)}>{title}</button></h2>
            <IconButton icon={ExternalLink} label={`Open game: ${title}`} onClick={() => onOpenGame(gameId)} />
            <Button onClick={() => setPicking(true)}>
              Switch game
              <Icon icon={ChevronDown} />
            </Button>
            <SyncGameButton gameId={gameId} steamAppId={g?.steamAppId} syncedAt={g?.achievementsSyncedAt} />
          </div>
          <p className="muted ao-meta">
            {g?.platform ? <PlatformLabel name={g.platform} /> : null}
            {g?.platform && meta ? <span aria-hidden="true"> </span> : null}
            {meta}
          </p>
          {notLoaded ? null : <div className="ach-bar ao-prog" role="img" aria-label={`${prog.pct}% unlocked`}><i style={{ width: `${prog.pct}%` }} /></div>}
          <p className="ao-prog-l" data-testid="one-progress">{prog.line}</p>
        </div>
        <div className="ao-facts">
          <Fact label="Rarest you have" a={facts.rarestHave} />
          <Fact label="Easiest left" a={facts.easiestLeft} none={notLoaded ? "Not loaded yet" : undefined} />
          <div className="ao-fact">
            <span className="ao-fact-l">You have under 5%</span>
            <b className="ao-fact-v num">{facts.ultraHave}</b>
            <span className="ao-fact-s muted">{facts.ultraHave === 1 ? "ultra rare achievement" : "ultra rare achievements"}</span>
          </div>
        </div>
      </section>

      {list.length === 0 ? (
        <Panel>
          <EmptyState icon={AchievementsIcon} title="No achievements for this game" action={onAdd ? <Button variant="primary" icon={Plus} onClick={onAdd}>Add achievement</Button> : undefined}>
            Steam adds them when it syncs, or you can add them by hand.
          </EmptyState>
        </Panel>
      ) : (
        <div className="ao-cols">
          <div className="ao-main">
            <div className="ao-bar">
              <div className="seg-ctl lg" role="group" aria-label="Show">
                {FILTERS.map((f) => (
                  <button key={f.id} type="button" className={counts[f.id] === 0 ? "is-zero" : undefined} aria-pressed={st.filter === f.id} onClick={() => set({ filter: f.id as OneFilter })}>
                    {f.label} <span className="num muted">{notLoaded && f.id === "locked" ? "?" : counts[f.id]}</span>
                  </button>
                ))}
              </div>
              <label className="ach-q ao-q">
                <Search aria-hidden="true" className="i" />
                <input type="search" className="inp" aria-label="Search achievements" placeholder="Search name or description" value={search} onChange={(e) => setSearch(e.target.value)} data-filter-search />
              </label>
            </div>
            <div className="ao-sortrow">
              <span className="ao-sort-l" id="ao-sort-l">Sort</span>
              <div className="seg-ctl" role="group" aria-labelledby="ao-sort-l">
                {SORTS.map((s) => (
                  <button key={s.id} type="button" aria-pressed={st.sort === s.id} onClick={() => set({ sort: s.id as OneSort })}>
                    {s.label}
                  </button>
                ))}
              </div>
              {st.band ? (
                <span className="fchip">
                  <b>{BAND_LABEL[st.band]}</b>
                  <button type="button" aria-label={`Remove filter ${BAND_LABEL[st.band]}`} onClick={() => set({ band: null })}>×</button>
                </span>
              ) : null}
            </div>
            <p className="muted ao-count" aria-live="polite">{shown.length} {shown.length === 1 ? "achievement" : "achievements"} shown</p>
            {shown.length === 0 ? (
              <Panel>
                <NoMatches onClear={() => { setSearch(""); set({ filter: "all", band: null }); }} />
              </Panel>
            ) : (
              <ul className="pn flush ao-list" aria-label="Achievements">
                {shown.map((a) => (
                  <OneRow key={a.id} a={a} today={t} showHidden={showHidden} busy={tg.busy} onOpen={openOne} onTarget={toggleTarget} />
                ))}
              </ul>
            )}
          </div>
          <aside className="ao-side">
            <Panel title="By rarity">
              <ul className="ao-bands">
                {bands.map((b) => {
                  const meta2 = BANDS.find((x) => x.id === b.band);
                  const pct = b.total ? Math.round((b.got / b.total) * 100) : 0;
                  return (
                    <li key={b.band}>
                      <button type="button" className="ao-band" data-band={b.band} aria-pressed={st.band === b.band} disabled={b.total === 0} onClick={() => set({ band: st.band === b.band ? null : (b.band as Band) })}>
                        <span className="ao-band-top">
                          <span>{BAND_LABEL[b.band]} {meta2 ? <span className="muted">{meta2.range}</span> : null}</span>
                          <b className="num">{notLoaded ? b.got : `${b.got} / ${b.total}`}</b>
                        </span>
                        {notLoaded ? null : <span className="ao-rar-bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Panel>
            <Panel title="Going for">
              {going.length === 0 ? (
                <p className="muted ao-note">Star an achievement to add it here. Starred ones show on Now playing too.</p>
              ) : (
                <ul className="ao-going">
                  {going.map((a) => (
                    <li key={a.id}>
                      <button type="button" onClick={() => openFromGoing(a)} data-done={isUnlocked(a) ? "1" : "0"}>
                        <span>{a.name}</span>
                        <span className="muted num">{isUnlocked(a) ? "Unlocked" : a.rarityPct != null ? pctText(a.rarityPct) : ""}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </aside>
        </div>
      )}
      <SwitchGame open={picking} onClose={() => setPicking(false)} games={games} current={gameId} onPick={(id) => { setPicking(false); onSwitch(id); }} />
      <AchDetail items={list} ids={nav.ids} openId={nav.id} onOpenId={(id) => setNav((n) => ({ ...n, id }))} onClose={() => setNav((n) => ({ ...n, id: null }))} gameTitle={title} showHidden={showHidden} onOpenGame={() => onOpenGame(gameId)} />
    </div>
  );
}
