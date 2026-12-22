import { ChevronDown, ChevronRight } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { GameArt, type ArtGame } from "../GameArt.tsx";
import { Icon } from "../ui.tsx";
import { SteamPicker } from "./SteamPicker.tsx";
import { useGameIndex } from "../../lib/queries.ts";
import type { SteamApplyBody, SteamPreview } from "../../lib/types.ts";

type Ach = SteamPreview["achievements"][number];
export interface AchChoice { updates: boolean; addUnlocked: boolean }

export interface ReviewState {
  add: Set<number>;
  link: Set<number>;
  ach: Map<number, AchChoice>;
  platform: string;
}

export const initialReview = (p: SteamPreview, platforms: string[], preferred: string | null = null): ReviewState => ({
  add: new Set(),
  link: new Set(p.link.map((l) => l.gameId)),
  ach: new Map(p.achievements.map((a) => [a.gameId, { updates: a.updates.length > 0, addUnlocked: a.unlocked.length > 0 && a.tracked > 0 }])),
  platform: preferred ?? (platforms.includes("PC") ? "PC" : ""),
});

export const achCounts = (p: SteamPreview, s: ReviewState) => {
  let upd = 0;
  let added = 0;
  for (const a of p.achievements) {
    const c = s.ach.get(a.gameId);
    if (c?.updates) upd += a.updates.length;
    if (c?.addUnlocked) added += a.unlocked.length;
  }
  return { upd, added, total: upd + added };
};

export const toApplyBody = (previewId: string, p: SteamPreview, s: ReviewState): SteamApplyBody => ({
  previewId,
  add: [...s.add],
  platform: s.add.size > 0 && s.platform ? s.platform : null,
  link: [...s.link],
  achievements: p.achievements.flatMap((a) => {
    const c = s.ach.get(a.gameId);
    return c && (c.updates || c.addUnlocked) ? [{ gameId: a.gameId, updates: c.updates, addUnlocked: c.addUnlocked }] : [];
  }),
});

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const summaryText = (p: SteamPreview, s: ReviewState) => {
  const parts: string[] = [];
  if (s.add.size) parts.push(`add ${plural(s.add.size, "game")}`);
  if (s.link.size) parts.push(`link ${s.link.size}`);
  const a = achCounts(p, s);
  if (a.total) parts.push(`sync ${plural(a.total, "achievement")}`);
  return parts.length ? parts.join(", ").replace(/^./, (c) => c.toUpperCase()) : "Nothing selected";
};

/** What else Apply does besides adding games, for the action bar. */
export const extras = (p: SteamPreview, s: ReviewState) => {
  const parts: string[] = [];
  if (s.link.size) parts.push(`link ${s.link.size}`);
  const a = achCounts(p, s);
  if (a.total) parts.push(`sync ${plural(a.total, "achievement")}`);
  return parts.length ? `Also ${parts.join(" and ")}` : "";
};

function Group({ id, title, count, total, help, onAll, onNone, children }: { id: string; title: string; count: number; total: number; help: string; onAll?: () => void; onNone?: () => void; children: ReactNode }) {
  return (
    <section className="sv-group" aria-labelledby={`${id}-t`}>
      <div className="sv-ghead">
        <h3 id={`${id}-t`} className="st-sub">{title}</h3>
        <span className="sv-count">{count} of {total} selected</span>
        {onAll && onNone ? (
          <span className="sv-all">
            <button type="button" className="btn ghost" onClick={onAll}>Select all</button>
            <button type="button" className="btn ghost" onClick={onNone}>Select none</button>
          </span>
        ) : null}
      </div>
      <p className="muted sv-help">{help}</p>
      {children}
    </section>
  );
}

const toggle = <T,>(set: Set<T>, v: T) => {
  const n = new Set(set);
  if (n.has(v)) n.delete(v);
  else n.add(v);
  return n;
};

function AddGroup({ p, s, set, platforms }: { p: SteamPreview; s: ReviewState; set: (s: ReviewState) => void; platforms: string[] }) {
  return (
    <Group id="sv-add" title="Add to backlog" count={s.add.size} total={p.add.length} help="Games you own on Steam that you don't track yet. None are ticked, so pick the ones you want. They are added as owned games in your backlog.">
      <SteamPicker p={p} selected={s.add} onSelect={(add) => set({ ...s, add })} platform={s.platform} onPlatform={(platform) => set({ ...s, platform })} platforms={platforms} />
    </Group>
  );
}

function AchRow({ a, c, game, onChange }: { a: Ach; c: AchChoice; game: ArtGame; onChange: (c: AchChoice) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="sv-ach">
      <div className="sv-achhead">
        <GameArt game={game} w={46} />
        <span className="sv-name">{a.title}</span>
        <button type="button" className="btn ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon icon={open ? ChevronDown : ChevronRight} />{open ? "Hide names" : "Show names"}
        </button>
      </div>
      <div className="sv-achopts">
        {a.updates.length > 0 ? (
          <label className="check"><input type="checkbox" checked={c.updates} onChange={(e) => onChange({ ...c, updates: e.target.checked })} />Mark {a.updates.length} as unlocked</label>
        ) : null}
        {a.unlocked.length > 0 ? (
          <label className="check"><input type="checkbox" checked={c.addUnlocked} onChange={(e) => onChange({ ...c, addUnlocked: e.target.checked })} />Add {a.unlocked.length} unlocked on Steam</label>
        ) : null}
      </div>
      {a.tracked === 0 && a.unlocked.length > 0 ? <p className="muted sv-help">This game has no achievements tracked yet, so adding is off by default.</p> : null}
      {open ? (
        <div className="sv-names">
          {a.updates.length > 0 ? (
            <>
              <h4>Will be marked as unlocked</h4>
              <ul>{a.updates.map((u) => <li key={u.achievementId}><span>{u.name}</span><span className="muted">{u.unlockedOn}</span></li>)}</ul>
            </>
          ) : null}
          {a.unlocked.length > 0 ? (
            <>
              <h4>Will be added as unlocked</h4>
              <ul>{a.unlocked.map((u) => <li key={u.apiName}><span>{u.name}</span><span className="muted">{u.unlockedOn}</span></li>)}</ul>
            </>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** The review step: three groups of proposed changes plus skipped games. Nothing is saved until Apply. */
export function SteamReview({ p, s, set, platforms }: { p: SteamPreview; s: ReviewState; set: (s: ReviewState) => void; platforms: string[] }) {
  // Tracked games carry their stored art; games not yet in the tracker show the initials tile.
  const idx = useGameIndex();
  const byId = useMemo(() => new Map((idx.data ?? []).map((g) => [g.id, g])), [idx.data]);
  const artOf = (id: number, title: string): ArtGame => byId.get(id) ?? { id, title };
  const achOn = (a: Ach) => {
    const c = s.ach.get(a.gameId);
    return Boolean(c && (c.updates || c.addUnlocked));
  };
  const setAllAch = (on: boolean) => {
    const m = new Map<number, AchChoice>();
    for (const a of p.achievements) m.set(a.gameId, { updates: on && a.updates.length > 0, addUnlocked: on && a.unlocked.length > 0 });
    set({ ...s, ach: m });
  };
  return (
    <div className="sv-review">
      <AddGroup p={p} s={s} set={set} platforms={platforms} />

      <Group id="sv-link" title="Link to Steam" count={s.link.size} total={p.link.length} help="Games you already track that match a Steam title. Linking lets the tracker open the Steam page and sync achievements." onAll={() => set({ ...s, link: new Set(p.link.map((l) => l.gameId)) })} onNone={() => set({ ...s, link: new Set() })}>
        {p.link.length === 0 ? <p className="muted">No tracked games to link.</p> : (
          <ul className="sv-list">
            {p.link.map((l) => (
              <li key={l.gameId}>
                <label className="sv-item">
                  <input type="checkbox" checked={s.link.has(l.gameId)} onChange={() => set({ ...s, link: toggle(s.link, l.gameId) })} />
                  <GameArt game={artOf(l.gameId, l.title)} w={46} />
                  <span className="sv-name">{l.title}</span>
                  {l.steamName !== l.title ? <span className="sv-meta">On Steam: {l.steamName}</span> : null}
                </label>
              </li>
            ))}
          </ul>
        )}
      </Group>

      <Group id="sv-ach" title="Sync achievements" count={p.achievements.filter(achOn).length} total={p.achievements.length} help="Unlocks Steam has recorded for your tracked games." onAll={() => setAllAch(true)} onNone={() => setAllAch(false)}>
        {p.achievements.length === 0 ? <p className="muted">No achievement changes found.</p> : (
          <ul className="sv-achlist">
            {p.achievements.map((a) => (
              <AchRow key={a.gameId} a={a} game={artOf(a.gameId, a.title)} c={s.ach.get(a.gameId) ?? { updates: false, addUnlocked: false }} onChange={(c) => set({ ...s, ach: new Map(s.ach).set(a.gameId, c) })} />
            ))}
          </ul>
        )}
      </Group>

      {p.skipped.length > 0 ? (
        <details className="sv-skipped">
          <summary>{plural(p.skipped.length, "game")} skipped</summary>
          <ul>{p.skipped.map((k, i) => <li key={i}><span>{k.title}</span><span className="muted">{k.reason}</span></li>)}</ul>
        </details>
      ) : null}
    </div>
  );
}
