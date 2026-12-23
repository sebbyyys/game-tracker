import { ExternalLink, MoreHorizontal, Search, Sparkles } from "lucide-react";
import { useMemo, useState, type CSSProperties } from "react";
import { formatDuration, LOOKUP_STATUSES } from "@gt/core";
import { AddTitles } from "../components/lookup/AddTitles.tsx";
import { Cover } from "../components/gamepicker/index.ts";
import { FindMatchesDialog } from "../components/lookup/FindMatchesDialog.tsx";
import { usePicks } from "../components/lookup/picks.ts";
import { LookupDialog } from "../components/lookup/LookupDialog.tsx";
import { Menu, MenuOpt } from "../components/Menu.tsx";
import { Button, EmptyState, ErrorState, Icon, PageHead, Panel, Skeleton } from "../components/ui.tsx";
import { api, type Mutation } from "../lib/api.ts";
import { useRunAction } from "../lib/actions.ts";
import { useLookup } from "../lib/queries.ts";
import type { Game, LookupItem } from "../lib/types.ts";
import { useGameDrawer } from "../router.tsx";
import "../styles/lookup.css";

type Filter = (typeof LOOKUP_STATUSES)[number] | "All";
/** Status to hue: cyan is the lookup colour (times are in), orange needs attention, green is done, grey is waiting or set aside. */
const STATUS_HUE: Record<string, CSSProperties> = {
  Pending: { "--h": "var(--text2)", "--t": "var(--t-neutral)", "--c": "var(--text3)" } as CSSProperties,
  Filled: { "--h": "var(--h-lookup)", "--t": "var(--t-lookup)", "--c": "var(--h-lookup)" } as CSSProperties,
  "Not Found": { "--h": "var(--warn)", "--t": "color-mix(in srgb, var(--warn) 14%, transparent)", "--c": "var(--warn)" } as CSSProperties,
  Added: { "--h": "var(--h-done)", "--t": "var(--t-done)", "--c": "var(--h-done)" } as CSSProperties,
  Duplicate: { "--h": "var(--text3)", "--t": "var(--t-neutral)", "--c": "var(--text3)" } as CSSProperties,
};
function StatusChip({ status, className = "" }: { status: string; className?: string }) {
  return (
    <span className={`lk-st ${className}`} style={STATUS_HUE[status]}>
      <span className={`dot${status === "Pending" ? " ring" : ""}`} />
      {status}
    </span>
  );
}
const mins = (m: number | null) => (m == null ? <span className="dash">—</span> : formatDuration(m));
const TIME_LABELS = { main: "Main story", extra: "Main + extras", full: "Completionist" } as const;


export function LookupPage() {
  const q = useLookup();
  const drawer = useGameDrawer();
  const { run } = useRunAction();
  const [filter, setFilter] = useState<Filter | null>(null);
  const [dlg, setDlg] = useState<{ item: LookupItem; mode: "fill" | "edit" } | null>(null);
  const [finding, setFinding] = useState<LookupItem | null>(null);
  const { picks, remember } = usePicks();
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

  const tabs: Filter[] = ["Pending", "Filled", "Not Found", "Added", "Duplicate", "All"];
  const seg = (
    <div className="seg-ctl lg lk-seg" role="group" aria-label="Filter by status">
      {tabs.map((t) => (
        <button key={t} type="button" className={counts[t] ? undefined : "is-zero"} aria-pressed={active === t} onClick={() => setFilter(t)}>
          {t} <span className="num muted">{counts[t] ?? 0}</span>
        </button>
      ))}
    </div>
  );

  const emptyText: Record<Filter, [string, string]> = {
    Pending: ["Nothing waiting for times", "Add titles above, then find a match for each one to fill in how long it takes."],
    Filled: ["Nothing filled in yet", "Once Hermes has filled a title, you can add it to the backlog here."],
    "Not Found": ["No titles were missing", "Titles HowLongToBeat couldn't match show up here so you can fix the name."],
    Added: ["Nothing added to the backlog yet", "Filled titles you add to the backlog are listed here."],
    Duplicate: ["No duplicates", "Titles already in your tracker are listed here."],
    All: ["The lookup list is empty", "Add a few titles above to get started."],
  };

  return (
    <>
      <PageHead title="Lookup" sub="Add titles here, find the matching game to fill in how long it takes, then add it to the backlog." />
      <div className="lk-stack">
        <AddTitles />
        {q.isError ? (
          <ErrorState error={q.error} retry={() => void q.refetch()} />
        ) : q.isLoading ? (
          <Panel><Skeleton heights={[32, 44, 44]} gap={8} /></Panel>
        ) : items.length === 0 ? (
          <Panel>
            <EmptyState row icon={Search} title="The lookup list is empty">Add a few titles above to get started.</EmptyState>
          </Panel>
        ) : (
          <Panel flush className="lk-queue">
            <div className="lk-bar">{seg}</div>
            {shown.length === 0 ? (
              <EmptyState row title={emptyText[active][0]}>{emptyText[active][1]}</EmptyState>
            ) : (
              <table className="lk-table" role="table" aria-label="Lookup items">
                <thead role="rowgroup" className="sr-only">
                  <tr role="row">
                    <th role="columnheader">Name</th>
                    <th role="columnheader">Status</th>
                    <th role="columnheader">Main</th>
                    <th role="columnheader">Extra</th>
                    <th role="columnheader">100%</th>
                    <th role="columnheader">Actions</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {shown.map((i) => {
                    const pick = picks[String(i.id)];
                    const findable = i.status === "Pending" || i.status === "Not Found";
                    return (
                      <tr key={i.id} role="row" className="lk-row" style={STATUS_HUE[i.status]} data-status={i.status}>
                        <td role="cell" className="lk-art">
                          <Cover title={pick?.title ?? i.matchedAs ?? i.name} coverImageId={pick?.coverImageId ?? null} steamAppId={pick?.steamAppId ?? null} wikiPageId={pick?.wikiPageId ?? null} size="lg" />
                        </td>
                        <td role="cell" className="lk-name">
                          <span className="lk-nm">
                            <span className="t">{i.name}</span>
                            <StatusChip status={i.status} />
                          </span>
                          {i.matchedAs ? (
                            <span className="lk-sub" title={i.matchedAs}>
                              Matched as {i.matchedAs}
                              {pick?.year != null ? ` (${pick.year})` : ""}
                              {i.matchPct != null ? `, ${Math.round(i.matchPct)}% match` : ""}
                            </span>
                          ) : null}
                          {pick && (pick.platforms.length > 0 || pick.genres.length > 0) ? (
                            <span className="gp-tags">
                              {pick.platforms.slice(0, 3).map((p) => (
                                <span key={p} className="gp-chip">{p}</span>
                              ))}
                              {pick.genres.slice(0, 2).map((g) => (
                                <span key={g} className="gp-chip genre">{g}</span>
                              ))}
                            </span>
                          ) : null}
                          {pick?.summary ? <span className="gp-sum" style={{ WebkitLineClamp: 2 }}>{pick.summary}</span> : null}
                          {i.notes ? <span className="lk-sub" title={i.notes}>{i.notes}</span> : null}
                        </td>
                        <td role="cell" className="lk-time" data-label={TIME_LABELS.main}>{mins(i.hltbMainMin)}</td>
                        <td role="cell" className="lk-time" data-label={TIME_LABELS.extra}>{mins(i.hltbExtraMin)}</td>
                        <td role="cell" className="lk-time" data-label={TIME_LABELS.full}>{mins(i.hltb100Min)}</td>
                        <td role="cell" className="lk-actcell">
                          <div className="lk-acts">
                            {i.gameId != null ? (
                              <Button variant="ghost" className="hide-sm" icon={ExternalLink} onClick={() => drawer.open(i.gameId!)}>
                                Open game
                              </Button>
                            ) : null}
                            {findable ? (
                              <Button variant="primary" icon={Sparkles} onClick={() => setFinding(i)}>
                                Find matches
                              </Button>
                            ) : null}
                            {findable ? <Button onClick={() => setDlg({ item: i, mode: "fill" })}>Fill</Button> : null}
                            {i.status === "Filled" ? (
                              <Button variant="primary" onClick={() => void promote(i)}>
                                Add to backlog
                              </Button>
                            ) : null}
                            <button type="button" className="ibtn2" aria-label={`More actions for ${i.name}`} aria-haspopup="menu" onClick={(e) => setMenu({ item: i, anchor: e.currentTarget })}>
                              <Icon icon={MoreHorizontal} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Panel>
        )}
      </div>
      <FindMatchesDialog item={finding} onClose={() => setFinding(null)} onFilled={remember} />
      <LookupDialog item={dlg?.item ?? null} mode={dlg?.mode ?? "fill"} onClose={() => setDlg(null)} />
      <Menu anchor={menu?.anchor ?? null} open={menu !== null} onClose={() => setMenu(null)} label="Lookup actions" align="end">
        {menu?.item.gameId != null ? <MenuOpt onSelect={() => { const id = menu.item.gameId!; setMenu(null); drawer.open(id); }}>Open game</MenuOpt> : null}
        {menu && menu.item.status !== "Added" && menu.item.status !== "Duplicate" ? <MenuOpt onSelect={() => { const item = menu.item; setMenu(null); setFinding(item); }}>Find matches</MenuOpt> : null}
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
