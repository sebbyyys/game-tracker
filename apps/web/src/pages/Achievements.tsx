import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronsDownUp, ChevronsUpDown, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { pluralize } from "@gt/core";
import { AchievementDialog, today } from "../components/achievements/AchievementDialog.tsx";
import { ImportListDialog } from "../components/achievements/ImportListDialog.tsx";
import { RecentlyUnlocked } from "../components/achievements/RecentlyUnlocked.tsx";
import { SyncLine } from "../components/achievements/sync.tsx";
import { AchievementList, type AchGroup } from "../components/achievements/AchievementList.tsx";
import { AchFilterBar } from "../components/achievements/AchFilters.tsx";
import { AchGameGrid, type AchCard } from "../components/achievements/AchGameGrid.tsx";
import { AchSections } from "../components/achievements/AchSections.tsx";
import { AchTimeline, type ItemHandlers } from "../components/achievements/AchTimeline.tsx";
import { gameProgress, inSections, latestOf, needsHeadings, rowsByGame, sortGames, totalsLine } from "../components/achievements/achSections.ts";
import { milestones } from "../components/achievements/achTimeline.ts";
import { DEFAULT_FILTERS, FILTERS_KEY, ORDER_KEY, SORT_KEY, VIEW_KEY, achChoiceCounts, gridFilters, matchesAch, type AchView, moveInOrder, rankOrder, readFilters, readOrder, readSort, readView, useStored, type AchFilters, type GameLookup } from "../components/achievements/achViews.ts";
import { useOpenGroups, useSectionFolds } from "../components/achievements/useOpenGroups.ts";
import { OneGame, usePickGames } from "../components/achievements/OneGame.tsx";
import { saveLastGame } from "../components/achievements/achOne.ts";
import { usePinned } from "../lib/pin.ts";
import { HuntingView } from "../components/achievements/HuntingView.tsx";
import { NoMatches } from "../components/NoMatches.tsx";
import { huntGroups } from "../components/achievements/targets.ts";
import { DeleteBar } from "../components/backlog/DeleteSelected.tsx";
import { Menu, MenuOpt } from "../components/Menu.tsx";
import { Button, EmptyState, ErrorState, PageHead, Panel, Skeleton } from "../components/ui.tsx";
import { api, type Mutation } from "../lib/api.ts";
import { useRunAction } from "../lib/actions.ts";
import { useAchievements, useEnrich, useGameIndex, useGames } from "../lib/queries.ts";
import { playCue } from "../lib/sound/cue.ts";
import type { Achievement } from "../lib/types.ts";
import { useGameDrawer } from "../router.tsx";
import { AchievementsIcon } from "../components/icons/OwnIcon.tsx";
import "../styles/backlog.css";
import "../styles/achievements.css";

type Tab = "one" | "all";
interface AchSearch {
  tab?: Tab;
  gameId?: number;
}

/** Two tabs: "One game" (focus on one game's list) and "All games" (By game, Grid, Timeline, Hunting). The URL keeps the tab and the game. */
export function AchievementsPage() {
  const search = useSearch({ strict: false }) as AchSearch;
  const navigate = useNavigate();
  const picks = usePickGames();
  const tab: Tab = search.tab ?? "one";
  const go = useCallback((patch: AchSearch) => navigate({ to: ".", search: (prev: Record<string, unknown>) => ({ ...prev, ...patch }) } as never), [navigate]);
  // From a Grid card. The card is gone once the tab changes, so focus moves to the tab that is now shown.
  const openOne = useCallback((id: number) => void go({ tab: "one", gameId: id }).then(() => requestAnimationFrame(() => document.getElementById("ach-tab-one")?.focus({ preventScroll: true }))), [go]);
  const pinned = usePinned();
  // The pinned Now playing game, else the most recently played one that has achievements (picks are sorted that way).
  const gameId = search.gameId ?? (pinned != null && picks.some((p) => p.id === pinned) ? pinned : picks[0]?.id) ?? null;
  const tabs = (
    <div className="seg-ctl lg ao-tabs" role="tablist" aria-label="Achievements view">
      <button type="button" role="tab" id="ach-tab-one" aria-selected={tab === "one"} aria-controls="ach-panel" onClick={() => go({ tab: "one", gameId: gameId ?? undefined })}>One game</button>
      <button type="button" role="tab" id="ach-tab-all" aria-selected={tab === "all"} aria-controls="ach-panel" onClick={() => go({ tab: "all" })}>All games</button>
    </div>
  );
  return tab === "one" ? <OnePage tabs={tabs} gameId={gameId} picks={picks} onSwitch={(id) => void go({ tab: "one", gameId: id })} /> : <AllGames tabs={tabs} onOpenOne={openOne} />;
}

function OnePage({ tabs, gameId, picks, onSwitch }: { tabs: React.ReactNode; gameId: number | null; picks: ReturnType<typeof usePickGames>; onSwitch: (id: number) => void }) {
  const drawer = useGameDrawer();
  const [adding, setAdding] = useState(false);
  const list = useAchievements();
  const games = useGameIndex();
  useEffect(() => {
    if (gameId != null) saveLastGame(gameId);
  }, [gameId]);
  const [importing, setImporting] = useState(false);
  const gameTitle = picks.find((p) => p.id === gameId)?.title ?? games.data?.find((g) => g.id === gameId)?.title ?? "this game";
  const addBtn = (
    <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>
      Add achievement
    </Button>
  );
  return (
    <>
      <PageHead title="Achievements" sub="Everything about one game's achievements.">
        {gameId != null ? <Button onClick={() => setImporting(true)}>Import list…</Button> : null}
        {addBtn}
      </PageHead>
      <SyncLine />
      {tabs}
      <div id="ach-panel" role="tabpanel" aria-labelledby="ach-tab-one">
        {list.isError ? (
          <ErrorState error={list.error} retry={() => void list.refetch()} />
        ) : gameId == null ? (
          list.isLoading ? (
            <Panel><Skeleton heights={[96, 40, 40, 40]} gap={8} /></Panel>
          ) : (
            <Panel>
              <EmptyState icon={AchievementsIcon} title="No achievements yet" action={addBtn}>
                Add the achievements you're chasing in a game, or let Steam sync them.
              </EmptyState>
            </Panel>
          )
        ) : (
          <OneGame key={gameId} gameId={gameId} games={picks} onSwitch={onSwitch} onOpenGame={drawer.open} onAdd={() => setAdding(true)} />
        )}
      </div>
      <AchievementDialog open={adding} item={null} defaultGameId={gameId} onClose={() => setAdding(false)} />
      {gameId != null ? <ImportListDialog open={importing} gameId={gameId} gameTitle={gameTitle} onClose={() => setImporting(false)} /> : null}
    </>
  );
}

function AllGames({ tabs, onOpenOne }: { tabs: React.ReactNode; onOpenOne: (gameId: number) => void }) {
  const list = useAchievements();
  const games = useGames();
  const portraits = useEnrich().data?.enabled === true;
  const drawer = useGameDrawer();
  const { run } = useRunAction();
  const [dlg, setDlg] = useState<{ item: Achievement | null } | null>(null);
  const [menu, setMenu] = useState<{ item: Achievement; anchor: HTMLElement } | null>(null);
  const [viewPick, setView] = useStored<AchView | null>(VIEW_KEY, readView);
  const [sort, setSort] = useStored(SORT_KEY, readSort);
  const [order, setOrder] = useStored(ORDER_KEY, readOrder);
  const [filters, setFilters] = useStored<AchFilters>(FILTERS_KEY, readFilters);
  const [q, setQ] = useState("");
  const [announce, setAnnounce] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set());
  const select = useCallback((id: number) => setSelected((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; }), []);
  const clearSelection = useCallback(() => setSelected(new Set()), []);

  const byId = useMemo(() => new Map((games.data ?? []).map((g) => [g.id, g])), [games.data]);
  const title = useCallback((id: number) => byId.get(id)?.title ?? `Game ${id}`, [byId]);
  const lookup = useMemo<GameLookup>(() => ({ title, status: (id) => byId.get(id)?.status ?? "backlog" }), [byId, title]);

  const toggle = useCallback(
    (a: Achievement) => {
      const unlocking = a.status !== "Unlocked";
      void run(
        () => api<Mutation<Achievement>>(`/api/achievements/${a.id}`, { method: "PATCH", json: { status: unlocking ? "Unlocked" : "Locked", unlockedOn: unlocking ? today() : null } }),
        unlocking ? `Unlocked ${a.name}.` : `Locked ${a.name} again.`,
      ).then((r) => {
        if (r && unlocking) playCue({ unlocked: [r.rarityPct] });
      });
    },
    [run],
  );
  const edit = useCallback((item: Achievement) => setDlg({ item }), []);
  const openMenu = useCallback((item: Achievement, anchor: HTMLElement) => setMenu({ item, anchor }), []);
  const openGame = useCallback((id: number) => drawer.open(id), [drawer]);

  const all = useMemo(() => list.data ?? [], [list.data]);
  // Never picked a view: open on Hunting when there are targets.
  const view: AchView = viewPick ?? (all.some((a) => a.target) ? "hunting" : "game");
  const isGrid = view === "grid";
  // Grid cards are whole games, so the filters about single achievements don't apply there.
  const applied = useMemo(() => (isGrid ? gridFilters(filters) : filters), [isGrid, filters]);
  const needle = q.trim().toLowerCase();
  // Only rows that still exist count (a delete or an undo elsewhere can change the list under the selection).
  const picked = useMemo(() => all.filter((a) => selected.has(a.id)).map((a) => ({ id: a.id, title: a.name })), [all, selected]);
  const filtered = useMemo(() => all.filter((a) => matchesAch(a, applied, needle, lookup, undefined, isGrid)), [all, applied, needle, lookup, isGrid]);
  // Each view lists different things (targets, unlocked ones or all of them), so the choices count what this one would show.
  const counts = useMemo(() => {
    const pool = view === "hunting" ? all.filter((a) => a.target) : view === "timeline" ? all.filter((a) => a.status === "Unlocked") : all;
    return achChoiceCounts(pool, applied, needle, lookup, isGrid);
  }, [all, view, applied, needle, lookup, isGrid]);

  const rows = useMemo(() => rowsByGame(all), [all]);
  // Progress counts every achievement of a game, not only the ones the filters leave showing.
  const progress = useMemo(() => new Map([...rows].map(([id, r]) => [id, gameProgress(id, r, byId.get(id))])), [rows, byId]);
  const allIds = useMemo(() => [...rows.keys()], [rows]);
  const fullOrder = useMemo(() => rankOrder(allIds, order, title), [allIds, order, title]);
  const rank = useMemo(() => new Map(fullOrder.map((id, i) => [id, i])), [fullOrder]);
  const artGame = useCallback((id: number) => byId.get(id) ?? { id, title: title(id) }, [byId, title]);

  const groups = useMemo(() => {
    const built: AchGroup[] = [...rowsByGame(filtered)].map(([gameId, items]) => ({
      ...progress.get(gameId)!,
      game: artGame(gameId),
      items: items.sort((a, b) => Number(b.status === "Unlocked") - Number(a.status === "Unlocked") || a.name.localeCompare(b.name)),
    }));
    return sortGames(built, sort, rank, title);
  }, [filtered, progress, artGame, sort, rank, title]);
  const cards = useMemo<AchCard[]>(() => (isGrid ? groups.map((g) => ({ ...g, title: title(g.gameId), latest: latestOf(rows.get(g.gameId)!, 5) })) : []), [isGrid, groups, rows, title]);

  const sections = useMemo(() => inSections(groups), [groups]);
  const folds = useSectionFolds(`${needle}|${filters.games.join(",")}`, needle !== "" || filters.games.length > 0);
  // The games whose section is open: Expand all and Collapse all act on these.
  const visibleIds = (needsHeadings(sections) ? sections.filter((s) => folds.isOpen(s.id)) : sections).flatMap((s) => s.games.map((g) => g.gameId));
  const open = useOpenGroups(allIds, visibleIds, q.trim());
  const gameList = useMemo(() => fullOrder.map((id) => ({ id, title: title(id) })).sort((a, b) => a.title.localeCompare(b.title)), [fullOrder, title]);

  // Drag and arrow keys move a game within its own section; games elsewhere keep their places in the saved order.
  const reorderIn = (ids: number[]) =>
    view === "game" && sort === "order" && ids.length > 1
      ? {
          onMove: (id: number, to: number) => {
            const from = ids.indexOf(id);
            if (from < 0 || from === to) return;
            setOrder(moveInOrder(fullOrder, ids, from, to));
            setAnnounce(`Moved ${title(id)} to position ${to + 1} of ${ids.length}.`);
          },
        }
      : undefined;

  const handlers = useMemo<ItemHandlers>(() => ({ title, game: artGame, onSelect: select, onOpenGame: openGame, onEdit: edit, onMenu: openMenu }), [title, artGame, select, openGame, edit, openMenu]);
  const done = useMemo(() => milestones(all, (id) => progress.get(id)?.notLoaded ?? false), [all, progress]);
  const clearFilters = () => {
    setFilters(DEFAULT_FILTERS);
    setQ("");
  };
  const hunt = useMemo(() => huntGroups(filtered, title), [filtered, title]);
  const unlockedShown = view === "timeline" ? filtered.filter((a) => a.status === "Unlocked").length : 0;
  const nothingShown = view === "timeline" ? unlockedShown === 0 : groups.length === 0;

  const addBtn = (
    <Button variant="primary" icon={Plus} onClick={() => setDlg({ item: null })}>
      Add achievement
    </Button>
  );

  const loading = list.isLoading || games.isLoading;
  const sub = (loading ? null : totalsLine([...progress.values()])) ?? "Track what you've unlocked, game by game.";

  return (
    <>
      <PageHead title="Achievements" sub={sub}>
        {addBtn}
      </PageHead>
      <SyncLine />
      {tabs}
      {list.isError || games.isError ? (
        <ErrorState error={list.error ?? games.error} retry={() => void Promise.all([list.refetch(), games.refetch()])} />
      ) : loading ? (
        <Panel><Skeleton heights={[46, 40, 40, 40]} gap={8} /></Panel>
      ) : all.length === 0 ? (
        <Panel>
          <EmptyState icon={AchievementsIcon} title="No achievements yet" action={addBtn}>
            Add the achievements you're chasing in a game, and tick them off as you unlock them.
          </EmptyState>
        </Panel>
      ) : (
        <>
          {view === "game" || view === "grid" ? <RecentlyUnlocked items={all} game={artGame} title={title} onOpenGame={openGame} onSeeAll={() => setView("timeline")} /> : null}
          <AchFilterBar filters={filters} onChange={setFilters} counts={counts} q={q} onQ={setQ} games={gameList} sort={sort} onSort={setSort} showSort={view === "game" || view === "grid"} onClear={clearFilters} view={view} onView={setView} />
          <div className="ach-tools">
            <span className="muted" aria-live="polite">
              {view === "hunting" ? `${pluralize(hunt.reduce((n, g) => n + g.total, 0), "target")} in ${pluralize(hunt.length, "game")}` : view === "timeline" ? pluralize(unlockedShown, "achievement") : pluralize(groups.length, "game")}
            </span>
            {view === "game" && visibleIds.length > 0 ? (
              <Button variant="ghost" size="sm" icon={open.anyOpen ? ChevronsDownUp : ChevronsUpDown} onClick={() => open.setAll(!open.anyOpen)}>
                {open.anyOpen ? "Collapse all" : "Expand all"}
              </Button>
            ) : null}
          </div>
          <div className="sr-only" role="status" aria-live="polite">{announce}</div>
          {view === "hunting" ? (
            <HuntingView groups={hunt} game={artGame} today={today()} onOpenGame={openGame} noMatches={all.some((a) => a.target) ? <NoMatches onClear={clearFilters} /> : undefined} />
          ) : view === "timeline" && !all.some((a) => a.status === "Unlocked") ? (
            <Panel>
              <EmptyState row title="Nothing unlocked yet">The timeline shows unlocked achievements.</EmptyState>
            </Panel>
          ) : nothingShown ? (
            <Panel>
              <NoMatches onClear={clearFilters}>{view === "timeline" && filtered.length > 0 ? "The timeline shows unlocked achievements." : null}</NoMatches>
            </Panel>
          ) : view === "timeline" ? (
            <AchTimeline items={filtered} done={done} selected={selected} h={handlers} />
          ) : view === "grid" ? (
            <AchSections kind="cards" sections={inSections(cards)} isOpen={folds.isOpen} onToggle={folds.toggle}>
              {(s) => <AchGameGrid cards={s.games} portraits={portraits} onOpen={onOpenOne} onOpenGame={openGame} />}
            </AchSections>
          ) : (
            <AchSections kind="list" sections={sections} isOpen={folds.isOpen} onToggle={folds.toggle}>
              {(s) => <AchievementList isOpen={open.isOpen} onToggleGroup={open.toggle} groups={s.games} title={title} selected={selected} onSelect={select} onOpenGame={openGame} onToggle={toggle} onEdit={edit} onMenu={openMenu} reorder={reorderIn(s.games.map((g) => g.gameId))} />}
            </AchSections>
          )}
        </>
      )}
      {picked.length && !isGrid ? <DeleteBar kind="achievement" className="ach-bbar" games={picked} onClear={clearSelection} /> : null}
      <AchievementDialog open={dlg !== null} item={dlg?.item} onClose={() => setDlg(null)} />
      <Menu anchor={menu?.anchor ?? null} open={menu !== null} onClose={() => setMenu(null)} label="Achievement actions" align="end">
        <MenuOpt
          onSelect={() => {
            const item = menu!.item;
            setMenu(null);
            setDlg({ item });
          }}
        >
          Edit
        </MenuOpt>
        <MenuOpt
          onSelect={() => {
            const item = menu!.item;
            setMenu(null);
            void run(() => api<Mutation<Achievement>>(`/api/achievements/${item.id}`, { method: "DELETE" }), `Deleted ${item.name}.`);
          }}
        >
          Delete
        </MenuOpt>
      </Menu>
    </>
  );
}
