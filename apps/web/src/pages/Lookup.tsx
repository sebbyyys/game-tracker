import { ExternalLink, MoreHorizontal, X } from "lucide-react";
import { useMemo, useState } from "react";
import { formatDuration, LOOKUP_STATUSES } from "@gt/core";
import { AddTitles } from "../components/lookup/AddTitles.tsx";
import { LookupDialog } from "../components/lookup/LookupDialog.tsx";
import { DataTable, type Column } from "../components/DataTable.tsx";
import { Menu, MenuOpt } from "../components/Menu.tsx";
import { DotLabel, EmptyState, ErrorState, Icon, PageHead, Skeleton } from "../components/ui.tsx";
import { api, type Mutation } from "../lib/api.ts";
import { useRunAction } from "../lib/actions.ts";
import { useLookup } from "../lib/queries.ts";
import type { Game, LookupItem } from "../lib/types.ts";
import { useGameDrawer } from "../router.tsx";
import { usePhone } from "../lib/use-media.ts";
import "../styles/lookup.css";

type Filter = (typeof LOOKUP_STATUSES)[number] | "All";
const STATUS_COLOR: Record<string, string> = {
  Pending: "var(--text3)",
  Filled: "var(--h-lookup)",
  "Not Found": "var(--warn)",
  Added: "var(--h-done)",
  Duplicate: "var(--text3)",
};
const mins = (m: number | null) => (m == null ? <span className="dash">—</span> : formatDuration(m));


export function LookupPage() {
  const phone = usePhone();
  const q = useLookup();
  const drawer = useGameDrawer();
  const { run } = useRunAction();
  const [filter, setFilter] = useState<Filter | null>(null);
  const [dlg, setDlg] = useState<{ item: LookupItem; mode: "fill" | "edit" } | null>(null);
  const [menu, setMenu] = useState<{ item: LookupItem; anchor: HTMLElement } | null>(null);

  const items = q.data ?? [];
  const counts = useMemo(() => {
    const c: Record<string, number> = { All: items.length };
    for (const s of LOOKUP_STATUSES) c[s] = items.filter((i) => i.status === s).length;
    return c;
  }, [items]);
  const active: Filter = filter ?? ((counts["Pending"] ?? 0) > 0 ? "Pending" : (counts["Filled"] ?? 0) > 0 ? "Filled" : "All");
  const shown = active === "All" ? items : items.filter((i) => i.status === active);

  const promote = async (item: LookupItem) => {
    const r = await run(
      () => api<Mutation<{ duplicate: boolean; game: Game; item: LookupItem }>>(`/api/lookup/${item.id}/promote`, { method: "POST", json: {} }),
      (res) => (res.duplicate ? `Already in your tracker as ${res.game.title}.` : `Added ${res.game.title} to the backlog.`),
      (res) => ({ label: "Open game", run: () => drawer.open(res.game.id) }),
    );
  };

  const columns: Column<LookupItem>[] = [
    { id: "name", header: "Name", width: phone ? 105 : 220, cell: (i) => <span className="ttl"><span className="t">{i.name}</span></span>, sort: (i) => i.name },
    {
      id: "status",
      header: "Status",
      width: phone ? 90 : 120,
      cell: (i) => (
        <DotLabel color={STATUS_COLOR[i.status]} ring={i.status === "Pending"}>
          {i.status}
        </DotLabel>
      ),
      sort: (i) => i.status,
      filter: { value: (i) => i.status },
    },
    { id: "main", header: "Main", width: 90, align: "right", hideOnPhone: true, cell: (i) => mins(i.hltbMainMin), sort: (i) => i.hltbMainMin },
    { id: "extra", header: "Extra", width: 90, align: "right", cell: (i) => mins(i.hltbExtraMin), sort: (i) => i.hltbExtraMin, hideOnPhone: true },
    { id: "full", header: "100%", width: 90, align: "right", cell: (i) => mins(i.hltb100Min), sort: (i) => i.hltb100Min, hideOnPhone: true },
    {
      id: "match",
      header: "Matched as",
      width: 190,
      cell: (i) =>
        i.matchedAs ? (
          <span title={i.matchedAs}>
            {i.matchedAs}
            {i.matchPct != null ? <span className="muted"> · {Math.round(i.matchPct)}%</span> : null}
          </span>
        ) : (
          <span className="dash">—</span>
        ),
      sort: (i) => i.matchedAs,
      hideOnPhone: true,
    },
    { id: "notes", header: "Notes", cell: (i) => i.notes ?? <span className="dash">—</span>, hideOnPhone: true },
    {
      id: "actions",
      header: "",
      width: phone ? 150 : 240,
      cell: (i) => (
        <div className="lk-acts" onClick={(e) => e.stopPropagation()}>
          {i.gameId != null ? (
            <button type="button" className="btn ghost hide-sm" onClick={() => drawer.open(i.gameId!)}>
              <Icon icon={ExternalLink} />
              Open game
            </button>
          ) : null}
          {i.status === "Pending" || i.status === "Not Found" ? (
            <button type="button" className="btn" onClick={() => setDlg({ item: i, mode: "fill" })}>
              Fill
            </button>
          ) : null}
          {i.status === "Filled" ? (
            <button type="button" className="btn primary" onClick={() => void promote(i)}>
              Add to backlog
            </button>
          ) : null}
          <button type="button" className="ibtn2" aria-label={`More actions for ${i.name}`} aria-haspopup="menu" onClick={(e) => setMenu({ item: i, anchor: e.currentTarget })}>
            <Icon icon={MoreHorizontal} />
          </button>
        </div>
      ),
    },
  ];

  const tabs: Filter[] = ["Pending", "Filled", "Not Found", "Added", "Duplicate", "All"];
  const seg = (
    <div className="seg-ctl lg lk-seg" role="group" aria-label="Filter by status">
      {tabs.map((t) => (
        <button key={t} type="button" aria-pressed={active === t} onClick={() => setFilter(t)}>
          {t} <span className="num muted">{counts[t] ?? 0}</span>
        </button>
      ))}
    </div>
  );

  const emptyText: Record<Filter, [string, string]> = {
    Pending: ["Nothing waiting for times", "Add titles above and Hermes will look up how long they take."],
    Filled: ["Nothing filled in yet", "Once Hermes has filled a title, you can add it to the backlog here."],
    "Not Found": ["No titles were missing", "Titles HowLongToBeat couldn't match show up here so you can fix the name."],
    Added: ["Nothing added to the backlog yet", "Filled titles you add to the backlog are listed here."],
    Duplicate: ["No duplicates", "Titles already in your tracker are listed here."],
    All: ["The lookup list is empty", "Add a few titles above to get started."],
  };

  return (
    <>
      <PageHead title="Lookup" sub="Add titles here. Hermes fills in HowLongToBeat times, then you add them to the backlog." />
      <div className="lk-stack">
        <AddTitles />
        {q.isError ? (
          <ErrorState error={q.error} retry={() => void q.refetch()} />
        ) : q.isLoading ? (
          <Skeleton />
        ) : (
          <DataTable
            rows={shown}
            columns={columns}
            getId={(i) => i.id}
            label="Lookup items"
            fill={false}
            minWidth={phone ? 340 : 1060}
            roomy
            toolbar={() => <div className="lk-bar">{seg}</div>}
            empty={<EmptyState title={emptyText[active][0]}>{emptyText[active][1]}</EmptyState>}
            status={(ctx) => `${ctx.rows.length} ${ctx.rows.length === 1 ? "title" : "titles"}`}
          />
        )}
      </div>
      <LookupDialog item={dlg?.item ?? null} mode={dlg?.mode ?? "fill"} onClose={() => setDlg(null)} />
      <Menu anchor={menu?.anchor ?? null} open={menu !== null} onClose={() => setMenu(null)} label="Lookup actions" align="end">
        {menu?.item.gameId != null ? <MenuOpt onSelect={() => { const id = menu.item.gameId!; setMenu(null); drawer.open(id); }}>Open game</MenuOpt> : null}
        <MenuOpt onSelect={() => { const item = menu!.item; setMenu(null); setDlg({ item, mode: "edit" }); }}>Edit</MenuOpt>
        {menu && (menu.item.status === "Filled" || menu.item.status === "Pending") ? (
          <MenuOpt onSelect={() => { const item = menu.item; setMenu(null); setDlg({ item, mode: "fill" }); }}>Fill in times</MenuOpt>
        ) : null}
        {menu?.item.status === "Pending" ? (
          <MenuOpt
            onSelect={() => {
              const item = menu.item;
              setMenu(null);
              void run(() => api<Mutation<LookupItem>>(`/api/lookup/${item.id}/fill`, { method: "POST", json: { status: "Not Found" } }), `Marked ${item.name} as not found.`);
            }}
          >
            Not found
          </MenuOpt>
        ) : null}
        <MenuOpt onSelect={() => { const item = menu!.item; setMenu(null); void run(() => api<Mutation<LookupItem>>(`/api/lookup/${item.id}`, { method: "DELETE" }), `Deleted ${item.name}.`); }}>Delete</MenuOpt>
      </Menu>
    </>
  );
}
