import { MoreHorizontal, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { formatPercent, isRare } from "@gt/core";
import { AchievementDialog, today } from "../components/achievements/AchievementDialog.tsx";
import { GameSummaryList } from "../components/achievements/GameSummaryList.tsx";
import { DataTable, type Column } from "../components/DataTable.tsx";
import { Menu, MenuOpt } from "../components/Menu.tsx";
import { EmptyState, ErrorState, Icon, PageHead, Skeleton, Warn } from "../components/ui.tsx";
import { api, type Mutation } from "../lib/api.ts";
import { useRunAction } from "../lib/actions.ts";
import { useAchievements, useAchievementSummary, useGames } from "../lib/queries.ts";
import type { Achievement } from "../lib/types.ts";
import { useGameDrawer } from "../router.tsx";
import { usePhone } from "../lib/use-media.ts";
import { shortDate } from "../lib/dates.ts";
import "../styles/achievements.css";


export function AchievementsPage() {
  const phone = usePhone();
  const list = useAchievements();
  const summary = useAchievementSummary();
  const games = useGames();
  const drawer = useGameDrawer();
  const { run } = useRunAction();
  const [dlg, setDlg] = useState<{ item: Achievement | null } | null>(null);
  const [menu, setMenu] = useState<{ item: Achievement; anchor: HTMLElement } | null>(null);

  const titles = useMemo(() => new Map((games.data ?? []).map((g) => [g.id, g.title])), [games.data]);
  const title = (id: number) => titles.get(id) ?? summary.data?.find((s) => s.gameId === id)?.title ?? `Game ${id}`;

  const toggle = (a: Achievement) => {
    const unlocking = a.status !== "Unlocked";
    void run(
      () => api<Mutation<Achievement>>(`/api/achievements/${a.id}`, { method: "PATCH", json: { status: unlocking ? "Unlocked" : "Locked", unlockedOn: unlocking ? today() : null } }),
      unlocking ? `Unlocked ${a.name}.` : `Locked ${a.name} again.`,
    );
  };

  const columns: Column<Achievement>[] = [
    {
      id: "game",
      header: "Game",
      width: phone ? 84 : 190,
      cell: (a) => (
        <button type="button" className="rowlink" onClick={(e) => { e.stopPropagation(); drawer.open(a.gameId); }}>
          {title(a.gameId)}
        </button>
      ),
      sort: (a) => title(a.gameId),
      filter: { value: (a) => title(a.gameId) },
    },
    {
      id: "name",
      header: "Achievement",
      width: phone ? 118 : 340,
      cell: (a) => (
        <div className="ach-name" title={a.description ?? undefined}>
          <span className="t">{a.name}</span>
          {a.description ? <span className="d">{a.description}</span> : null}
        </div>
      ),
      sort: (a) => a.name,
    },
    { id: "type", header: "Type", width: 80, cell: (a) => a.type, sort: (a) => a.type, filter: { value: (a) => a.type }, hideOnPhone: true },
    {
      id: "status",
      header: "Status",
      width: phone ? 106 : 120,
      cell: (a) => (
        <button
          type="button"
          className={`ach-status${a.status === "Unlocked" ? " on" : ""}`}
          aria-pressed={a.status === "Unlocked"}
          aria-label={`${a.name}: ${a.status}. ${a.status === "Unlocked" ? "Lock it again" : "Mark as unlocked"}`}
          onClick={(e) => { e.stopPropagation(); toggle(a); }}
        >
          <span className="dot" />
          {a.status}
        </button>
      ),
      sort: (a) => a.status,
      filter: { value: (a) => a.status, order: ["Unlocked", "Locked"] },
    },
    { id: "on", header: "Unlocked on", width: 120, cell: (a) => (a.unlockedOn ? shortDate(a.unlockedOn, today()) : <span className="dash">—</span>), sort: (a) => a.unlockedOn, hideOnPhone: true },
    {
      id: "rarity",
      header: "Rarity",
      width: 130,
      align: "right",
      hideOnPhone: true,
      cell: (a) =>
        a.rarityPct == null ? (
          <span className="dash">—</span>
        ) : (
          <span className="lenw" style={{ justifyContent: "flex-end" }}>
            {isRare(a) ? <Warn>Rare</Warn> : null}
            {formatPercent(a.rarityPct / 100, 1)}
          </span>
        ),
      sort: (a) => a.rarityPct,
    },
    {
      id: "menu",
      header: "",
      width: phone ? 40 : 44,
      cell: (a) => (
        <button type="button" className="ibtn2" aria-label={`Actions for ${a.name}`} aria-haspopup="menu" onClick={(e) => { e.stopPropagation(); setMenu({ item: a, anchor: e.currentTarget }); }}>
          <Icon icon={MoreHorizontal} />
        </button>
      ),
    },
  ];

  const addBtn = (
    <button type="button" className="btn primary" onClick={() => setDlg({ item: null })}>
      <Icon icon={Plus} />
      Add achievement
    </button>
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
      {list.isError ? (
        <ErrorState error={list.error} retry={() => void list.refetch()} />
      ) : list.isLoading ? (
        <Skeleton />
      ) : list.data && list.data.length === 0 ? (
        <EmptyState title="No achievements yet" action={addBtn}>
          Add the achievements you're chasing in a game, and tick them off as you unlock them.
        </EmptyState>
      ) : (
        <div className="ach-stack">
          <GameSummaryList rows={summary.data ?? []} />
          <DataTable
            roomy
            rows={list.data ?? []}
            columns={columns}
            getId={(a) => a.id}
            label="Achievements"
            fill={false}
            minWidth={phone ? 340 : 820}
            onOpen={(a) => setDlg({ item: a })}
            initialSort={{ id: "game", desc: false }}
            status={(ctx) => `${ctx.rows.length} achievements`}
          />
        </div>
      )}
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

