import { ChevronsDownUp, ChevronsUpDown, Plus, Search, Trophy } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { formatPercent, isRare } from "@gt/core";
import { AchievementDialog, today } from "../components/achievements/AchievementDialog.tsx";
import { RecentlyUnlocked } from "../components/achievements/RecentlyUnlocked.tsx";
import { SyncLine } from "../components/achievements/sync.tsx";
import { AchievementList, type AchGroup } from "../components/achievements/AchievementList.tsx";
import { useOpenGroups } from "../components/achievements/useOpenGroups.ts";
import { DeleteBar } from "../components/backlog/DeleteSelected.tsx";
import { Menu, MenuOpt } from "../components/Menu.tsx";
import { Button, EmptyState, ErrorState, PageHead, Panel, Skeleton } from "../components/ui.tsx";
import { api, type Mutation } from "../lib/api.ts";
import { useRunAction } from "../lib/actions.ts";
import { useAchievements, useAchievementSummary, useGameIndex } from "../lib/queries.ts";
import type { Achievement } from "../lib/types.ts";
import { useGameDrawer } from "../router.tsx";
import "../styles/backlog.css";
import "../styles/achievements.css";

type Show = "all" | "unlocked" | "locked" | "rare";
const SHOWS: [Show, string][] = [["all", "All"], ["unlocked", "Unlocked"], ["locked", "Locked"], ["rare", "Rare"]];

export function AchievementsPage() {
  const list = useAchievements();
  const summary = useAchievementSummary();
  const games = useGameIndex();
  const drawer = useGameDrawer();
  const { run } = useRunAction();
  const [dlg, setDlg] = useState<{ item: Achievement | null } | null>(null);
  const [menu, setMenu] = useState<{ item: Achievement; anchor: HTMLElement } | null>(null);
  const [show, setShow] = useState<Show>("all");
  const [q, setQ] = useState("");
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
      );
    },
    [run],
  );
  const edit = useCallback((item: Achievement) => setDlg({ item }), []);
  const openMenu = useCallback((item: Achievement, anchor: HTMLElement) => setMenu({ item, anchor }), []);
  const openGame = useCallback((id: number) => drawer.open(id), [drawer]);

  const all = list.data ?? [];
  // Only rows that still exist count (a delete or an undo elsewhere can change the list under the selection).
  const picked = useMemo(() => all.filter((a) => selected.has(a.id)).map((a) => ({ id: a.id, title: a.name })), [all, selected]);
  const counts = useMemo(() => ({ all: all.length, unlocked: all.filter((a) => a.status === "Unlocked").length, locked: all.filter((a) => a.status !== "Unlocked").length, rare: all.filter(isRare).length }), [all]);

  const groups = useMemo<AchGroup[]>(() => {
    const needle = q.trim().toLowerCase();
    const m = new Map<number, Achievement[]>();
    for (const a of all) {
      if (show === "unlocked" && a.status !== "Unlocked") continue;
      if (show === "locked" && a.status === "Unlocked") continue;
      if (show === "rare" && !isRare(a)) continue;
      if (needle && !`${a.name} ${a.description ?? ""} ${title(a.gameId)}`.toLowerCase().includes(needle)) continue;
      (m.get(a.gameId) ?? m.set(a.gameId, []).get(a.gameId)!).push(a);
    }
    return [...m.entries()]
      .map(([gameId, items]) => {
        const full = all.filter((a) => a.gameId === gameId);
        const g = byId.get(gameId);
        return {
          gameId,
          game: g ?? { id: gameId, title: title(gameId) },
          items: items.sort((a, b) => Number(b.status === "Unlocked") - Number(a.status === "Unlocked") || a.name.localeCompare(b.name)),
          unlocked: full.filter((a) => a.status === "Unlocked").length,
          rare: full.filter(isRare).length,
          total: full.length,
        };
      })
      .sort((a, b) => title(a.gameId).localeCompare(title(b.gameId)));
  }, [all, show, q, byId, title]);

  const allIds = useMemo(() => [...new Set(all.map((a) => a.gameId))], [all]);
  const visibleIds = useMemo(() => groups.map((g) => g.gameId), [groups]);
  const open = useOpenGroups(allIds, visibleIds, q.trim());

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
      {list.isError ? (
        <ErrorState error={list.error} retry={() => void list.refetch()} />
      ) : list.isLoading ? (
        <Panel><Skeleton heights={[46, 40, 40, 40]} gap={8} /></Panel>
      ) : all.length === 0 ? (
        <Panel>
          <EmptyState icon={Trophy} title="No achievements yet" action={addBtn}>
            Add the achievements you're chasing in a game, and tick them off as you unlock them.
          </EmptyState>
        </Panel>
      ) : (
        <>
          <RecentlyUnlocked items={all} title={title} onOpenGame={openGame} />
          <div className="ach-bar-row" role="search">
            <div className="seg-ctl lg ach-seg" role="group" aria-label="Show achievements">
              {SHOWS.map(([k, label]) => (
                <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)}>
                  {label} <span className="num muted">{counts[k]}</span>
                </button>
              ))}
            </div>
            <label className="ach-q">
              <Search aria-hidden="true" className="i" />
              <input type="search" className="inp" aria-label="Search achievements" placeholder="Search achievements" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
          </div>
          <div className="ach-tools">
            <span className="muted" aria-live="polite">{groups.length} {groups.length === 1 ? "game" : "games"}</span>
            {groups.length > 0 ? (
              <Button variant="ghost" size="sm" icon={open.anyOpen ? ChevronsDownUp : ChevronsUpDown} onClick={() => open.setAll(!open.anyOpen)}>
                {open.anyOpen ? "Collapse all" : "Expand all"}
              </Button>
            ) : null}
          </div>
          {groups.length === 0 ? (
            <Panel>
              <EmptyState row title="Nothing matches">
                Try another filter or search.
              </EmptyState>
            </Panel>
          ) : (
            <AchievementList isOpen={open.isOpen} onToggleGroup={open.toggle} groups={groups} title={title} selected={selected} onSelect={select} onOpenGame={openGame} onToggle={toggle} onEdit={edit} onMenu={openMenu} />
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
