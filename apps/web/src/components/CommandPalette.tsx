import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronRight, Plus, Route as RunIcon, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatDuration, formatNumber } from "@gt/core";
import { actions, addedText, useRunAction } from "../lib/actions.ts";
import { SECTIONS, STATUS_HUE, STATUS_LABEL, hueVars } from "../lib/nav.ts";
import { api } from "../lib/api.ts";
import { logOffers } from "../lib/logCommand.ts";
import { didYouMean, startsFirst } from "../lib/search.ts";
import { usePinned } from "../lib/pin.ts";
import { prefetchGameIndex, useGameIndex, usePlaying, useSettings } from "../lib/queries.ts";
import { useEnrichSources } from "../lib/sources.ts";
import { toggleTheme } from "../lib/theme.ts";
import type { GameIndexItem } from "../lib/types.ts";
import { useGameDrawer } from "../router.tsx";
import { steamSynced } from "./dashboard/leftOff.ts";
import { openAddGame, useEditGame } from "./editor/store.ts";
import "../styles/log-time.css";
import "../styles/search-phone.css";
import { GameArt } from "./GameArt.tsx";
import { pickHero, sortPlaying } from "./playing/order.ts";
import { useShowProgress } from "./playing/parts.tsx";
import type { PlayingItem } from "./playing/parts.tsx";
import { Icon, Kbd } from "./ui.tsx";
import { AchievementsIcon } from "./icons/OwnIcon.tsx";
import { useSteamReady, useSteamSyncAll, useSteamSyncGame } from "../lib/steam-sync.ts";

/** Warm the games list when the search button is hovered or focused, so the palette opens with results ready. */
export const prefetchPaletteGames = () => void prefetchGameIndex();

interface Item {
  key: string;
  group: string;
  label: string;
  hint?: string;
  /** Other words that find a command, besides its label. */
  words?: string;
  hue?: Parameters<typeof hueVars>[0];
  icon?: (typeof SECTIONS)[number]["icon"];
  game?: GameIndexItem;
  /** Changes what the list shows ("View all", "Back to all results"), so the dialog stays open. */
  more?: boolean;
  run: () => void;
}

/** Rows of one kind shown before "View all". */
const PER_GROUP = 6;
/** The most achievements or runs the server sends at once. */
const EXTRAS_ALL = 200;
/** What "View all N …" counts, by group heading. */
const NOUN: Record<string, string> = { "Go to": "pages", Commands: "commands", Games: "games", Runs: "runs", Achievements: "achievements" };

interface Extras {
  achievements: { id: number; gameId: number; gameTitle: string; name: string }[];
  runs: { playthroughId: number; gameId: number; gameTitle: string; name: string }[];
  achievementsTotal: number;
  runsTotal: number;
}

/** Ctrl/⌘K: jump to a section, open any game, or run a command. The dialog is always mounted; its body (and the games fetch) only while open. */
export function CommandPalette({ open, onClose, onShortcuts }: { open: boolean; onClose: () => void; onShortcuts?: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [mounted, setMounted] = useState(false);
  if (open && !mounted) setMounted(true);
  // A new body each time it opens, so the box starts empty (Esc closes the dialog before the old one is dropped).
  const [opening, setOpening] = useState(0);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOpening((n) => n + 1);
  }

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) {
      d.close();
      const t = setTimeout(() => setMounted(false), 160);
      return () => clearTimeout(t);
    }
  }, [open, mounted]);

  // Phones dock the palette above the on-screen keyboard, which only the visual viewport knows about (iOS keeps the layout one).
  useEffect(() => {
    const d = ref.current;
    const vv = window.visualViewport;
    if (!open || !d || !vv) return;
    const fit = () => {
      d.style.setProperty("--kb", `${Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))}px`);
      d.style.setProperty("--vvh", `${Math.round(vv.height)}px`);
    };
    fit();
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    return () => {
      vv.removeEventListener("resize", fit);
      vv.removeEventListener("scroll", fit);
    };
  }, [open]);

  return (
    <dialog ref={ref} className="pal pal-dock" aria-label="Search" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      {mounted ? <PaletteBody key={opening} onClose={onClose} onShortcuts={onShortcuts} /> : null}
    </dialog>
  );
}

function PaletteBody({ onClose, onShortcuts }: { onClose: () => void; onShortcuts?: () => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  /** The one group shown in full after "View all"; null: all of them. */
  const [only, setOnly] = useState<string | null>(null);
  /** A row to highlight once the list has been rebuilt. */
  const wanted = useRef<string | null>(null);
  const navigate = useNavigate();
  const drawer = useGameDrawer();
  const games = useGameIndex();
  const editGame = useEditGame();
  // Achievements and named runs come from the server (they aren't in the games list), once a couple of letters are typed.
  const extraQ = q.trim();
  const limit = only === "Achievements" || only === "Runs" ? EXTRAS_ALL : undefined;
  const extrasQuery = useQuery({
    queryKey: ["data", "search-extras", extraQ.toLowerCase(), limit ?? 0],
    queryFn: () => api<Extras>("/api/search/extras", { query: { q: extraQ, limit } }),
    enabled: extraQ.length >= 2,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });
  const extras = extrasQuery.data;
  // Until the answer for these letters is in, "nothing found" can't be said.
  const extrasPending = extraQ.length >= 2 && (extrasQuery.isPending || extrasQuery.isPlaceholderData);
  // Games being played, for logging time by typing ("silksong 45m"): the dashboard's current game first, then by last played.
  const playing = usePlaying().data;
  const pinned = usePinned();
  const settings = useSettings().data;
  const steam = useEnrichSources().data?.steam;
  const progress = useShowProgress();
  const { run: write } = useRunAction();
  const onTheGo = useMemo(() => {
    const rows = (playing?.rows ?? []) as PlayingItem[];
    const hero = pickHero(rows, pinned, playing?.today ?? "", progress);
    const others = sortPlaying(rows.filter((i) => i.row.gameId !== hero?.row.gameId), "recent", progress).sort((a, b) => Number(a.row.onHold) - Number(b.row.onHold));
    return (hero ? [hero, ...others] : others).map((i) => ({
      ...i,
      title: i.row.title,
      synced: steamSynced({ source: i.row.playedSource, game: i.game, mode: settings?.steam.playtimeSync, configured: !!steam }),
    }));
  }, [playing, pinned, settings, steam]);
  const listRef = useRef<HTMLUListElement>(null);
  const { ready: steamReady } = useSteamReady();
  const syncAll = useSteamSyncAll();
  const syncOne = useSteamSyncGame();

  const { items, nothing, cut } = useMemo<{ items: Item[]; nothing: boolean; cut: { shown: number; total: number } | null }>(() => {
    const needle = q.trim().toLowerCase();
    const sections: Item[] = SECTIONS.map((s) => ({
      key: `s${s.to}`,
      group: "Go to",
      label: s.label,
      hue: s.hue,
      icon: s.icon,
      run: () => void navigate({ to: s.to }),
    }));
    const commands: Item[] = [
      { key: "c-theme", group: "Commands", label: "Switch light / dark mode", run: toggleTheme },
      { key: "c-add", group: "Commands", label: "Add game", run: () => openAddGame() },
      { key: "c-backup", group: "Commands", label: "Backup and export", words: "back up download copy save csv zip", run: () => void navigate({ to: "/settings", hash: "backup" }) },
      { key: "c-pick", group: "Commands", label: "Pick a game for tonight", run: () => void navigate({ to: "/", search: { pick: 1 } as never }) },
      { key: "c-wrapped", group: "Commands", label: "See your year in games (Wrapped)", run: () => void navigate({ to: "/wrapped" }) },
      ...(steamReady ? [{ key: "c-sync", group: "Commands", label: "Sync Steam", hint: "Play time, wishlist, achievements", run: () => void syncAll() }] : []),
      ...(onShortcuts ? [{ key: "c-keys", group: "Commands", label: "Keyboard shortcuts", hint: "?", run: onShortcuts }] : []),
      { key: "c-activity", group: "Commands", label: "Open the activity log", run: () => void navigate({ to: "/activity" }) },
      { key: "c-check", group: "Commands", label: "Check my data", run: () => void navigate({ to: "/data-check" }) },
      { key: "c-new", group: "Commands", label: "What's new", words: "what’s new whats new changelog release notes updates", run: () => void navigate({ to: "/whats-new" }) },
    ];
    if (!needle) return { items: [...sections, ...commands], nothing: false, cut: null };
    const log = logOffers(q, onTheGo, (games.data ?? []).map((g) => g.title));
    // One per game on the go, only once you type: the list would be all of them otherwise.
    const syncItems: Item[] = steamReady
      ? onTheGo.filter((t) => t.game.steamAppId != null).map((t) => ({ key: `y${t.row.gameId}`, group: "Commands", label: `Sync ${t.title} from Steam`, run: () => void syncOne(t.row.gameId) }))
      : [];
    const logItems: Item[] = (log?.targets ?? []).map((t) => ({
      key: `l${t.row.gameId}`,
      group: "Log time",
      label: `Log ${formatDuration(log!.minutes)} to ${t.title}`,
      hint: t.synced ? "Synced from Steam" : t.game.ongoing ? "Ongoing" : !progress ? `${formatDuration(t.row.playedMin)} played` : t.row.hoursLeftMin != null ? `${formatDuration(t.row.hoursLeftMin)} left now` : "Now playing",
      hue: "play",
      game: t.game,
      run: () => void write(() => actions.addSession(t.playthrough.id, log!.minutes), addedText(log!.minutes, t.title)),
    }));
    const gameItem = (g: GameIndexItem, group: string): Item => ({
      key: `g${g.id}`,
      group,
      label: g.title,
      hint: `${STATUS_LABEL[g.status]}${g.hltbMainMin ? `, ${formatDuration(g.hltbMainMin)}` : ""}`,
      hue: STATUS_HUE[g.status],
      game: g,
      run: () => drawer.open(g.id),
    });
    const gameItems = startsFirst(games.data ?? [], (g) => g.title, needle).map((g) => gameItem(g, "Games"));
    const exact = (games.data ?? []).some((g) => g.title.toLowerCase() === needle);
    // Nothing by that exact name: offer to add it, with the title already filled in.
    const addIt: Item[] = exact || (log?.first && !log.bare) ? [] : [{ key: "c-add-q", group: "Commands", label: `Add “${q.trim()}” as a new game`, icon: Plus, run: () => openAddGame({ query: q.trim() }) }];
    const found = extraQ.length >= 2 ? extras : undefined;
    const achItems: Item[] = (found?.achievements ?? []).map((a) => ({ key: `a${a.id}`, group: "Achievements", label: a.name, hint: a.gameTitle, hue: "goal", icon: AchievementsIcon, run: () => editGame(a.gameId, "achievements") }));
    const runItems: Item[] = (found?.runs ?? []).map((r) => ({ key: `r${r.playthroughId}`, group: "Runs", label: r.name, hint: r.gameTitle, hue: "play", icon: RunIcon, run: () => editGame(r.gameId, "runs") }));
    const goTo = startsFirst(sections, (i) => i.label, needle);
    const cmds = startsFirst([...commands, ...syncItems], (i) => (i.words ? `${i.label} ${i.words}` : i.label), needle);
    const totals: Record<string, number> = { "Go to": goTo.length, Commands: cmds.length, Games: gameItems.length, Runs: found?.runsTotal ?? 0, Achievements: found?.achievementsTotal ?? 0 };
    const rows: Record<string, Item[]> = { "Go to": goTo, Commands: cmds, Games: gameItems, Runs: runItems, Achievements: achItems };
    if (only) {
      const all = rows[only] ?? [];
      const back: Item = {
        key: "back",
        group: only,
        label: "Back to all results",
        icon: ArrowLeft,
        more: true,
        run: () => {
          wanted.current = `all-${only}`;
          setOnly(null);
        },
      };
      return { items: [back, ...all], nothing: false, cut: !extrasPending && totals[only]! > all.length ? { shown: all.length, total: totals[only]! } : null };
    }
    /** A group as the full list shows it: a few rows, then "View all N". `extra` stays above that last row. */
    const short = (name: string, extra: Item[] = []): Item[] => {
      const all = rows[name]!;
      const total = totals[name]!;
      if (total <= PER_GROUP) return [...all, ...extra];
      const viewAll: Item = {
        key: `all-${name}`,
        group: name,
        label: `View all ${formatNumber(total)} ${NOUN[name]}`,
        icon: ChevronRight,
        more: true,
        run: () => {
          setOnly(name);
          setSel(1);
        },
      };
      return [...all.slice(0, PER_GROUP), ...extra, viewAll];
    };
    const nothing = !games.isPending && !extrasPending && !logItems.length && !goTo.length && !cmds.length && !gameItems.length && !achItems.length && !runItems.length;
    const close = nothing ? didYouMean(q, games.data ?? [], (g) => g.title).map((g) => gameItem(g, "Did you mean")) : [];
    const above = log?.first ? logItems : [];
    const below = log?.first ? [] : logItems;
    return { items: [...above, ...short("Go to"), ...close, ...short("Games"), ...below, ...short("Runs"), ...short("Achievements"), ...short("Commands", addIt)], nothing, cut: null };
  }, [q, extraQ, extras, extrasPending, only, games.data, games.isPending, navigate, drawer, editGame, onShortcuts, onTheGo, write, progress, steamReady, syncAll, syncOne]);

  useEffect(() => {
    if (!wanted.current) return;
    const at = items.findIndex((i) => i.key === wanted.current);
    wanted.current = null;
    if (at >= 0) setSel(at);
  }, [items]);

  // Keep the highlighted row in view; no animation (keyboard moves must feel instant). A group just opened starts at its top.
  useEffect(() => {
    if (sel === 0 || (only && sel === 1)) listRef.current?.scrollTo({ top: 0 });
    else document.getElementById(`pal-${items[sel]?.key}`)?.scrollIntoView({ block: "nearest" });
  }, [sel, items, only]);

  const run = (i: Item | undefined) => {
    if (!i) return;
    if (!i.more) onClose();
    i.run();
  };

  let lastGroup = "";
  return (
    <>
      <div className="pal-field">
        <Icon icon={Search} />
        <input
          autoFocus
          value={q}
          placeholder="Search games, sections and commands"
          aria-label="Search"
          role="combobox"
          aria-expanded="true"
          aria-controls="pal-list"
          aria-activedescendant={items[sel] ? `pal-${items[sel].key}` : undefined}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            setQ(e.target.value);
            setSel(0);
            setOnly(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSel((s) => Math.min(items.length - 1, s + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSel((s) => Math.max(0, s - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              run(items[sel]);
            }
          }}
        />
        <Kbd>Esc</Kbd>
        <button type="button" className="ibtn2 pal-close" aria-label="Close" onClick={onClose}>
          <Icon icon={X} />
        </button>
      </div>
      <ul id="pal-list" ref={listRef} className="pal-list" role="listbox" aria-label="Results">
        {nothing ? (
          <li className="pal-empty" role="presentation">No matches for “{q.trim()}”.</li>
        ) : items.length === 0 ? (
          <li className="pal-empty" role="presentation">Searching…</li>
        ) : null}
        {items.map((i, idx) => {
          const head = i.group !== lastGroup ? <li className="grp" key={`h${i.group}`} role="presentation">{i.group}</li> : null;
          lastGroup = i.group;
          return [
            head,
            <li key={i.key} role="presentation">
              <button
                id={`pal-${i.key}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={idx === sel}
                className={i.group === "Log time" ? "pal-log" : i.more ? "pal-more" : undefined}
                style={i.hue ? hueVars(i.hue) : undefined}
                onMouseMove={(e) => (e.movementX || e.movementY) && sel !== idx && setSel(idx)}
                // The field keeps the typing position (and a phone's keyboard stays as it is) when the list only changes.
                onMouseDown={i.more ? (e) => e.preventDefault() : undefined}
                onClick={() => run(i)}
              >
                {i.game ? (
                  <span className="pal-ico">
                    <GameArt game={i.game} w={44} />
                  </span>
                ) : i.icon ? (
                  <span className="pal-ico">
                    <Icon icon={i.icon} />
                  </span>
                ) : (
                  <span className="pal-ico">
                    <span className="dot" style={{ background: "var(--text3)" }} />
                  </span>
                )}
                <span className="tl">{i.label}</span>
                {i.hint ? (
                  <span className="muted" style={{ color: "var(--text3)" }}>
                    {i.hint}
                  </span>
                ) : null}
              </button>
            </li>,
          ];
        })}
        {cut ? (
          <li className="pal-empty" role="presentation">
            Showing {formatNumber(cut.shown)} of {formatNumber(cut.total)}. Type more to narrow it down.
          </li>
        ) : null}
      </ul>
      <div className="pal-foot" aria-hidden="true">
        <span>
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> to move
        </span>
        <span>
          <Kbd>Enter</Kbd> {items[sel]?.group === "Log time" ? "to log" : items[sel]?.more ? "to show" : "to open"}
        </span>
        <span>
          <Kbd>Esc</Kbd> to close
        </span>
        {!q && onTheGo.length ? <span>Type “45m” to log time</span> : null}
      </div>
    </>
  );
}
