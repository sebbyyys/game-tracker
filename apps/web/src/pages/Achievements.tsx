import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronsDownUp, ChevronsUpDown, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { formatPercent, isRare, pluralize } from "@gt/core";
import { AchievementDialog, today } from "../components/achievements/AchievementDialog.tsx";
import { ImportListDialog } from "../components/achievements/ImportListDialog.tsx";
import { RecentlyUnlocked } from "../components/achievements/RecentlyUnlocked.tsx";
import { SyncLine } from "../components/achievements/sync.tsx";
import { AchievementList, type AchGroup } from "../components/achievements/AchievementList.tsx";
import { AchFilterBar } from "../components/achievements/AchFilters.tsx";
import { AchGrid, AchTimeline, type ItemHandlers } from "../components/achievements/AchViews.tsx";
import { DEFAULT_FILTERS, FILTERS_KEY, ORDER_KEY, SORT_KEY, VIEW_KEY, achChoiceCounts, matchesAch, type AchView, moveInOrder, rankOrder, readFilters, readOrder, readSort, readView, useStored, type AchFilters } from "../components/achievements/achViews.ts";
import { useOpenGroups } from "../components/achievements/useOpenGroups.ts";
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
import { useAchievements, useAchievementSummary, useGameIndex } from "../lib/queries.ts";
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
  const go = useCallback((patch: AchSearch) => void navigate({ to: ".", search: (prev: Record<string, unknown>) => ({ ...prev, ...patch }) } as never), [navigate]);
  const pinned = usePinned();
  // The pinned Now playing game, else the most recently played one that has achievements (picks are sorted that way).
  const gameId = search.gameId ?? (pinned != null && picks.some((p) => p.id === pinned) ? pinned : picks[0]?.id) ?? null;
  const tabs = (
    <div className="seg-ctl lg ao-tabs" role="tablist" aria-label="Achievements view">
      <button type="button" role="tab" id="ach-tab-one" aria-selected={tab === "one"} aria-controls="ach-panel" onClick={() => go({ tab: "one", gameId: gameId ?? undefined })}>One game</button>
      <button type="button" role="tab" id="ach-tab-all" aria-selected={tab === "all"} aria-controls="ach-panel" onClick={() => go({ tab: "all" })}>All games</button>
    </div>
  );
  return tab === "one" ? <OnePage tabs={tabs} gameId={gameId} picks={picks} onSwitch={(id) => go({ tab: "one", gameId: id })} /> : <AllGames tabs={tabs} />;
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

function AllGames({ tabs }: { tabs: React.ReactNode }) {
  const list = useAchievements();
  const summary = useAchievementSummary();
  const games = useGameIndex();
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
  const title = useCallback((id: number) => byId.get(id)?.title ?? summary.data?.find((s) => s.gameId === id)?.title ?? `Game ${id}`, [byId, summary.data]);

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

  const all = list.data ?? [];
  // Never picked a view: open on Hunting when there are targets.
  const view: AchView = viewPick ?? (all.some((a) => a.target) ? "hunting" : "game");
  // Only rows that still exist count (a delete or an undo elsewhere can change the list under the selection).
  const picked = useMemo(() => all.filter((a) => selected.has(a.id)).map((a) => ({ id: a.id, title: a.name })), [all, selected]);
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all.filter((a) => matchesAch(a, filters, needle, title));
  }, [all, filters, q, title]);
  // Each view lists different things (targets, unlocked ones or all of them), so the choices count what this one would show.
  const counts = useMemo(() => {
    const pool = view === "hunting" ? all.filter((a) => a.target) : view === "timeline" ? all.filter((a) => a.status === "Unlocked") : all;
    return achChoiceCounts(pool, filters, q.trim().toLowerCase(), title);
  }, [all, view, filters, q, title]);

  const allIds = useMemo(() => [...new Set(all.map((a) => a.gameId))], [all]);
  const fullOrder = useMemo(() => rankOrder(allIds, order, title), [allIds, order, title]);

  const groups = useMemo<AchGroup[]>(() => {
    const m = new Map<number, Achievement[]>();
    for (const a of filtered) (m.get(a.gameId) ?? m.set(a.gameId, []).get(a.gameId)!).push(a);
    const rank = new Map(fullOrder.map((id, i) => [id, i]));
    const built = [...m.entries()].map(([gameId, items]) => {
      const full = all.filter((a) => a.gameId === gameId);
      const unlockedFull = full.filter((a) => a.status === "Unlocked");
      return {
        gameId,
        game: byId.get(gameId) ?? { id: gameId, title: title(gameId) },
        items: items.sort((a, b) => Number(b.status === "Unlocked") - Number(a.status === "Unlocked") || a.name.localeCompare(b.name)),
        unlocked: items.filter((a) => a.status === "Unlocked").length,
        rare: full.filter(isRare).length,
        total: full.length,
        lastUnlocked: unlockedFull.reduce<string | null>((m2, a) => (a.unlockedOn && (!m2 || a.unlockedOn > m2) ? a.unlockedOn : m2), null),
        done: unlockedFull.length / Math.max(1, full.length),
      };
    });
    const byTitle = (a: AchGroup, b: AchGroup) => title(a.gameId).localeCompare(title(b.gameId));
    built.sort(
      sort === "order"
        ? (a, b) => (rank.get(a.gameId) ?? 0) - (rank.get(b.gameId) ?? 0)
        : sort === "recent"
          ? (a, b) => (a.lastUnlocked === b.lastUnlocked ? byTitle(a, b) : !a.lastUnlocked ? 1 : !b.lastUnlocked ? -1 : a.lastUnlocked < b.lastUnlocked ? 1 : -1)
          : sort === "complete"
            ? (a, b) => b.done - a.done || byTitle(a, b)
            : byTitle,
    );
    return built;
  }, [all, filtered, byId, title, sort, fullOrder]);

  const visibleIds = useMemo(() => groups.map((g) => g.gameId), [groups]);
  const open = useOpenGroups(allIds, visibleIds, q.trim());
  const gameList = useMemo(() => fullOrder.map((id) => ({ id, title: title(id) })).sort((a, b) => a.title.localeCompare(b.title)), [fullOrder, title]);
  const artGame = useCallback((id: number) => byId.get(id) ?? { id, title: title(id) }, [byId, title]);

  const canReorder = view === "game" && sort === "order" && groups.length > 1;
  const reorder = useMemo(
    () =>
      canReorder
        ? {
            onMove: (id: number, to: number) => {
              const from = visibleIds.indexOf(id);
              if (from < 0 || from === to) return;
              setOrder(moveInOrder(fullOrder, visibleIds, from, to));
              setAnnounce(`Moved ${title(id)} to position ${to + 1} of ${visibleIds.length}.`);
            },
          }
        : undefined,
    [canReorder, visibleIds, fullOrder, setOrder, title],
  );

  const handlers: ItemHandlers = { selected, title, onSelect: select, onOpenGame: openGame, onToggle: toggle, onEdit: edit, onMenu: openMenu };
  const clearFilters = () => {
    setFilters(DEFAULT_FILTERS);
    setQ("");
  };
  const hunt = useMemo(() => huntGroups(filtered, title), [filtered, title]);
  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);

  const addBtn = (
    <Button variant="primary" icon={Plus} onClick={() => setDlg({ item: null })}>
      Add achievement
    </Button>
  );

  const totals = summary.data?.reduce((s, r) => ({ t: s.t + r.total, u: s.u + r.unlocked }), { t: 0, u: 0 });
  const sub =
    totals && totals.t > 0
      ? `${totals.u} of ${totals.t} unlocked across ${summary.data!.length} ${summary.data!.length === 1 ? "game" : "games"} (${formatPercent(totals.u / totals.t)})`
      : "Track what you've unlocked, game by game.";

  return (
    <>
      <PageHead title="Achievements" sub={sub}>
        {addBtn}
      </PageHead>
      <SyncLine />
      {tabs}
      {list.isError ? (
        <ErrorState error={list.error} retry={() => void list.refetch()} />
      ) : list.isLoading ? (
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
          <AchFilterBar filters={filters} onChange={setFilters} counts={counts} q={q} onQ={setQ} games={gameList} sort={sort} onSort={setSort} showSort={view === "game"} onClear={clearFilters} view={view} onView={setView} />
          <div className="ach-tools">
            <span className="muted" aria-live="polite">
              {view === "hunting" ? `${pluralize(hunt.reduce((n, g) => n + g.total, 0), "target")} in ${hunt.length} ${hunt.length === 1 ? "game" : "games"}` : view === "game" ? `${groups.length} ${groups.length === 1 ? "game" : "games"}` : `${view === "timeline" ? filtered.filter((a) => a.status === "Unlocked").length : filtered.length} ${(view === "timeline" ? filtered.filter((a) => a.status === "Unlocked").length : filtered.length) === 1 ? "achievement" : "achievements"}`}
            </span>
            {view === "game" && groups.length > 0 ? (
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
          ) : (view === "timeline" ? filtered.every((a) => a.status !== "Unlocked") : groups.length === 0) ? (
            <Panel>
              <NoMatches onClear={clearFilters}>{view === "timeline" && filtered.length > 0 ? "The timeline shows unlocked achievements." : null}</NoMatches>
            </Panel>
          ) : view === "grid" ? (
            <AchGrid items={flat} h={handlers} />
          ) : view === "timeline" ? (
            <AchTimeline items={filtered} h={handlers} />
          ) : (
            <AchievementList isOpen={open.isOpen} onToggleGroup={open.toggle} groups={groups} title={title} selected={selected} onSelect={select} onOpenGame={openGame} onToggle={toggle} onEdit={edit} onMenu={openMenu} reorder={reorder} />
          )}
        </>
      )}
      {picked.length ? <DeleteBar kind="achievement" className="ach-bbar" games={picked} onClear={clearSelection} /> : null}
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
