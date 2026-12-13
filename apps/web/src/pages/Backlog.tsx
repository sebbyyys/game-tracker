import { Bookmark, Plus, RotateCcw, Search, SlidersHorizontal, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { usePhone } from "../lib/use-media.ts";
import { formatDuration, formatRatio } from "@gt/core";
import { Dialog } from "../components/Dialog.tsx";
import { DataTable, type Column, type TableContext } from "../components/DataTable.tsx";
import { MenuOpt } from "../components/Menu.tsx";
import { StartPlayingDialog } from "../components/actions/StartPlayingDialog.tsx";
import { AddGameDialog } from "../components/backlog/AddGameDialog.tsx";
import { MenuButton, PriorityCell, PriorityOptions, RowMenu, type Row } from "../components/backlog/cells.tsx";
import { BulkTags } from "../components/tags/BulkTags.tsx";
import { TagChips } from "../components/tags/TagChips.tsx";
import { TagFilter, TagFilterGroup } from "../components/tags/TagFilter.tsx";
import { hasAnyTag, tagOptions } from "../components/tags/helpers.ts";
import { LengthLabel, priorityValue, shortBucket } from "../components/backlog/shared.tsx";
import { EmptyState, ErrorState, Icon, Kbd, Skeleton } from "../components/ui.tsx";
import { actions, useRunAction } from "../lib/actions.ts";
import { useBacklog, useSettings } from "../lib/queries.ts";
import type { Game } from "../lib/types.ts";
import { useGameDrawer, type RootSearch } from "../router.tsx";
import "../styles/backlog.css";

type Own = "all" | "owned" | "wishlist";
const PRI_ORDER = ["High", "Medium", "Low", "Not set"];


const dash = <span className="dash">—</span>;
const fmt = (m: number | null | undefined) => (m == null ? dash : formatDuration(m));

export function BacklogPage() {
  const backlog = useBacklog();
  const settings = useSettings();
  const drawer = useGameDrawer();
  const navigate = useNavigate();
  const phone = usePhone();
  const [q, setQ] = useState("");
  const [own, setOwn] = useState<Own>("all");
  const [tagSel, setTagSel] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [starting, setStarting] = useState<Game | null>(null);
  const [sheet, setSheet] = useState(false);

  // `?add=1` (command palette) opens the Add game dialog, then tidies the URL.
  const addParam = (useSearch({ strict: false }) as RootSearch).add;
  useEffect(() => {
    if (addParam === 1) {
      setAdding(true);
      void navigate({ to: ".", replace: true, search: (prev: Record<string, unknown>) => ({ ...prev, add: undefined }) } as never);
    }
  }, [addParam, navigate]);

  // `?tag=` (Settings → Tags "Show in backlog") starts the list filtered by that tag, then tidies the URL.
  const tagParam = (useSearch({ strict: false }) as RootSearch).tag;
  useEffect(() => {
    if (tagParam) {
      setTagSel([tagParam]);
      void navigate({ to: ".", replace: true, search: (prev: Record<string, unknown>) => ({ ...prev, tag: undefined }) } as never);
    }
  }, [tagParam, navigate]);

  const rows: Row[] = useMemo(() => backlog.data?.rows ?? [], [backlog.data]);
  const ownedCount = rows.filter((r) => r.row.owned).length;

  // Ties share a rank, shown as "=1".
  const tied = useMemo(() => {
    const n = new Map<number, number>();
    for (const r of rows) if (r.row.pickRank != null) n.set(r.row.pickRank, (n.get(r.row.pickRank) ?? 0) + 1);
    return new Set([...n].filter(([, c]) => c > 1).map(([k]) => k));
  }, [rows]);

  const search = useCallback(
    (r: Row) => {
      if (own === "owned" && !r.row.owned) return false;
      if (own === "wishlist" && r.row.owned) return false;
      if (!hasAnyTag(r.game, tagSel)) return false;
      return !q.trim() || r.game.title.toLowerCase().includes(q.trim().toLowerCase());
    },
    [q, own, tagSel],
  );
  const tagOpts = useMemo(() => tagOptions(rows.map((r) => r.game)), [rows]);
  // The Tags column only appears once some game has a tag.
  const anyTags = tagOpts.length > 0;

  const buckets = settings.data?.lengthBuckets.map((b) => b.label);
  const columns: Column<Row>[] = useMemo(
    () => [
      {
        id: "pick",
        header: "Pick",
        align: "right",
        frozen: true,
        width: 60,
        sort: (r) => r.row.pickRank,
        cell: (r) =>
          r.row.pickRank == null ? dash : (
            <span title={r.row.pickScore != null ? `Pick score ${r.row.pickScore}` : undefined}>
              {tied.has(r.row.pickRank) ? "=" : ""}
              {r.row.pickRank}
            </span>
          ),
      },
      {
        id: "title",
        header: "Title",
        frozen: true,
        sort: (r) => r.game.title.toLowerCase(),
        filter: { value: (r) => r.game.type, name: "Type", label: (v) => `${v === "DLC" ? "DLC" : "Games"}` },
        cell: (r) => (
          <div className="ttl">
            <span className="t" title={r.game.title}>
              {r.game.title}
            </span>
            {r.game.type === "DLC" ? <span className="mk tag">DLC</span> : null}
            {r.row.wishlist ? (
              <span className="mk" title="On the wishlist, not owned" role="img" aria-label="Wishlist">
                <Icon icon={Bookmark} />
              </span>
            ) : null}
            {r.game.playedBefore ? (
              <span className="mk" title="Played before, this would be a replay" role="img" aria-label="Played before">
                <Icon icon={RotateCcw} />
              </span>
            ) : null}
          </div>
        ),
      },
      {
        id: "year",
        header: "Released",
        align: "right",
        width: 92,
        hideOnPhone: true,
        sort: (r) => r.game.releaseYear,
        cell: (r) =>
          r.game.releaseYear == null ? dash : (
            <>
              {r.game.releaseYear} <span className="muted">{r.row.releaseAge != null ? `${r.row.releaseAge}y` : ""}</span>
            </>
          ),
      },
      {
        id: "platform",
        header: "Platform",
        width: 98,
        hideOnPhone: true,
        sort: (r) => r.game.platform ?? "",
        filter: { value: (r) => r.game.platform ?? "—" },
        cell: (r) => r.game.platform ?? dash,
      },
      {
        id: "priority",
        header: "Priority",
        width: 108,
        sort: (r) => PRI_ORDER.indexOf(r.game.priority ?? "Not set"),
        filter: { value: (r) => r.game.priority ?? "Not set", order: PRI_ORDER },
        cell: (r) => <PriorityCell game={r.game} />,
      },
      { id: "main", header: "Main", align: "right", width: 76, sort: (r) => r.game.hltbMainMin, cell: (r) => fmt(r.game.hltbMainMin) },
      { id: "full", header: "100%", align: "right", width: 84, sort: (r) => r.game.hltb100Min, cell: (r) => fmt(r.game.hltb100Min) },
      {
        id: "ratio",
        header: "100% ÷ main",
        align: "right",
        width: 104,
        sort: (r) => r.row.completionistRatio,
        cell: (r) => (r.row.completionistRatio == null ? dash : <span className="sub2">{formatRatio(r.row.completionistRatio)}</span>),
      },
      {
        id: "length",
        header: "Length",
        width: 92,
        sort: (r) => (r.row.lengthBucket ? (buckets?.indexOf(r.row.lengthBucket) ?? 0) : null),
        filter: { value: (r) => r.row.lengthBucket ?? "Unknown", order: buckets, label: (v) => shortBucket(v) },
        cell: (r) => <LengthLabel settings={settings.data} bucket={r.row.lengthBucket} />,
      },
      ...(anyTags ? [{ id: "tags", header: "Tags", width: 190, hideOnPhone: true, cell: (r: Row) => <TagChips tags={r.game.tags} /> } satisfies Column<Row>] : []),
      { id: "score", header: "Pick score", align: "right", width: 86, sort: (r) => r.row.pickScore, cell: (r) => (r.row.pickScore == null ? dash : r.row.pickScore) },
      {
        id: "actions",
        header: "",
        width: 40,
        cell: (r) => <RowMenu game={r.game} onStart={() => setStarting(r.game)} onEdit={() => drawer.open(r.game.id)} />,
      },
    ],
    [tied, buckets, settings.data, drawer, anyTags],
  );

  if (backlog.isError) return <ErrorState error={backlog.error} retry={() => void backlog.refetch()} />;

  const unplayed = rows.length;
  return (
    <>
      <div className="bl-table">
        <DataTable<Row>
          rows={rows}
          columns={columns}
          getId={(r) => r.game.id}
          label="Backlog table"
          selectable
          roomy
          fill
          minWidth={phone ? 900 : 1000}
          initialSort={{ id: "pick", desc: false }}
          onOpen={(r) => drawer.open(r.game.id)}
          search={search}
          empty={
            backlog.isLoading ? (
              <Skeleton rows={8} />
            ) : rows.length === 0 ? (
              <EmptyState title="Your backlog is empty" action={<button className="btn primary" onClick={() => setAdding(true)}>Add your first game</button>}>
                Add the games you want to play. They get a pick rank once you've set a priority.
              </EmptyState>
            ) : (
              <>
                No games match these filters.{" "}
                <button
                  className="btn"
                  style={{ marginLeft: 8 }}
                  onClick={() => {
                    setQ("");
                    setOwn("all");
                    setTagSel([]);
                  }}
                >
                  Clear search
                </button>
              </>
            )
          }
          toolbar={(ctx) => (
            <Toolbar
              ctx={ctx}
              unplayed={unplayed}
              owned={ownedCount}
              q={q}
              setQ={setQ}
              own={own}
              setOwn={setOwn}
              tagOpts={tagOpts}
              tagSel={tagSel}
              setTagSel={setTagSel}
              onAdd={() => setAdding(true)}
              onStart={setStarting}
              onSheet={() => setSheet(true)}
              loading={backlog.isLoading}
            />
          )}
          after={(ctx) => (
            <FilterSheet
              open={sheet}
              onClose={() => setSheet(false)}
              ctx={ctx}
              q={q}
              setQ={setQ}
              own={own}
              setOwn={setOwn}
              tagOpts={tagOpts}
              tagSel={tagSel}
              setTagSel={setTagSel}
            />
          )}
          status={(ctx) => <Status ctx={ctx} total={rows.length} />}
        />
      </div>
      {adding ? <AddGameDialog onClose={() => setAdding(false)} /> : null}
      {starting ? <StartPlayingDialog game={starting} onClose={() => setStarting(null)} /> : null}
    </>
  );
}

function SearchBox({ q, setQ, className = "" }: { q: string; setQ: (v: string) => void; className?: string }) {
  return (
    <div className={`bl-search field ${className}`}>
      <Icon icon={Search} />
      <input className="inp" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search titles" aria-label="Search backlog titles" autoComplete="off" />
    </div>
  );
}

function OwnSeg({ own, setOwn, className = "" }: { own: Own; setOwn: (o: Own) => void; className?: string }) {
  const opts: [Own, string][] = [
    ["all", "All"],
    ["owned", "Owned"],
    ["wishlist", "Wishlist"],
  ];
  return (
    <div className={`seg-ctl lg own-seg ${className}`} role="group" aria-label="Show owned or wishlist games">
      {opts.map(([k, l]) => (
        <button key={k} type="button" aria-pressed={own === k} onClick={() => setOwn(k)}>
          {l}
        </button>
      ))}
    </div>
  );
}

function Toolbar({
  ctx,
  unplayed,
  owned,
  q,
  setQ,
  own,
  setOwn,
  tagOpts,
  tagSel,
  setTagSel,
  onAdd,
  onStart,
  onSheet,
  loading,
}: {
  ctx: TableContext<Row>;
  unplayed: number;
  owned: number;
  q: string;
  setQ: (v: string) => void;
  own: Own;
  setOwn: (o: Own) => void;
  tagOpts: { name: string; count: number }[];
  tagSel: string[];
  setTagSel: (v: string[]) => void;
  onAdd: () => void;
  onStart: (g: Game) => void;
  onSheet: () => void;
  loading: boolean;
}) {
  const { run } = useRunAction();
  const sel = ctx.selected;
  const ids = sel.map((r) => r.game.id);
  const settings = useSettings();
  const [platform, setPlatform] = useState("");
  const bulk = (patch: Record<string, unknown>, what: string) =>
    run(() => actions.bulkUpdate(ids, patch), `${what} for ${ids.length} ${ids.length === 1 ? "game" : "games"}.`);
  const filterCount = (ctx.chips ? 1 : 0) + (q.trim() ? 1 : 0) + (own !== "all" ? 1 : 0) + (tagSel.length ? 1 : 0);

  return (
    <div className={`bl-head${sel.length ? " selecting" : ""}`}>
      <h1>Backlog</h1>
      <p className="bl-idle">
        {loading ? "Loading your games…" : `${unplayed} games you haven't started, ${owned} owned and ${unplayed - owned} on the wishlist. Click a priority to change it.`}
      </p>
      <div className="bl-right bl-idle">
        <SearchBox q={q} setQ={setQ} className="bl-desk" />
        <OwnSeg own={own} setOwn={setOwn} className="bl-desk" />
        <TagFilter className="bl-desk" options={tagOpts} selected={tagSel} onChange={setTagSel} />
        {ctx.chips}
        <button type="button" className="btn filters-btn" onClick={onSheet}>
          <Icon icon={SlidersHorizontal} />
          Filters{filterCount ? ` (${filterCount})` : ""}
        </button>
        <button type="button" className="btn primary" onClick={onAdd}>
          <Icon icon={Plus} />
          Add game
        </button>
      </div>
      <div className="bulk" role="region" aria-label="Edit selected rows">
        <span className="count" aria-live="polite">
          <i aria-hidden="true" />
          {sel.length} selected
        </span>
        <MenuButton label="Set priority" menuLabel="Set priority">
          {(close) => (
            <>
              <div className="mh">Priority for {ids.length} {ids.length === 1 ? "game" : "games"}</div>
              <PriorityOptions
                onPick={(v) => {
                  close();
                  void bulk({ priority: priorityValue(v) }, `Priority set to ${v.toLowerCase()}`);
                }}
              />
            </>
          )}
        </MenuButton>
        <MenuButton label="Set platform" menuLabel="Set platform">
          {(close) => (
            <>
              <div className="mh">Platform for {ids.length} {ids.length === 1 ? "game" : "games"}</div>
              {(settings.data?.platforms ?? []).map((p) => (
                <MenuOpt
                  key={p}
                  onSelect={() => {
                    close();
                    void bulk({ platform: p }, `Platform set to ${p}`);
                  }}
                >
                  {p}
                </MenuOpt>
              ))}
              <form
                className="plat-free"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!platform.trim()) return;
                  const p = platform.trim();
                  close();
                  setPlatform("");
                  void bulk({ platform: p }, `Platform set to ${p}`);
                }}
              >
                <input className="inp" value={platform} onChange={(e) => setPlatform(e.target.value)} placeholder="Another platform" aria-label="Another platform" />
                <button className="btn" disabled={!platform.trim()}>
                  Set
                </button>
              </form>
            </>
          )}
        </MenuButton>
        <MenuButton label="Owned" menuLabel="Owned or wishlist">
          {(close) => (
            <>
              <div className="mh">Mark {ids.length} as</div>
              {(["Owned", "Wishlist"] as const).map((v) => (
                <MenuOpt
                  key={v}
                  onSelect={() => {
                    close();
                    void bulk({ owned: v === "Owned" }, `Marked ${v.toLowerCase()}`);
                  }}
                >
                  {v}
                </MenuOpt>
              ))}
            </>
          )}
        </MenuButton>
        <BulkTags games={sel.map((r) => r.game)} />
        {sel.length === 1 && sel[0] ? (
          <button type="button" className="btn" onClick={() => onStart(sel[0]!.game)}>
            Start playing
          </button>
        ) : null}
        <button type="button" className="btn ghost" onClick={ctx.clearSelection}>
          <Icon icon={X} />
          Clear
        </button>
      </div>
    </div>
  );
}

function Status({ ctx, total }: { ctx: TableContext<Row>; total: number }) {
  const set = ctx.selected.length ? ctx.selected : ctx.rows;
  const sum = (f: (g: Game) => number | null) => set.reduce((a, r) => a + (f(r.game) ?? 0), 0);
  const n = ctx.rows.length;
  return (
    <>
      <span>
        <b>{n === total ? n : `${n} of ${total}`}</b> rows
      </span>
      {ctx.selected.length ? (
        <span>
          <i className="sw" aria-hidden="true" />
          <b>{ctx.selected.length}</b> selected
        </span>
      ) : null}
      <span>
        {ctx.selected.length ? "Sum of main" : "Main of all shown"} <b>{formatDuration(sum((g) => g.hltbMainMin))}</b>
      </span>
      <span>
        {ctx.selected.length ? "Sum of 100%" : "100% of all shown"} <b>{formatDuration(sum((g) => g.hltb100Min))}</b>
      </span>
      {ctx.selected.length ? null : <span className="muted opt-s">Select rows to sum them</span>}
      <span className="keys">
        <Kbd>↑</Kbd>
        <Kbd>↓</Kbd> move <Kbd>x</Kbd> select <Kbd>Enter</Kbd> open <Kbd>Esc</Kbd> clear
      </span>
    </>
  );
}


/** Phone filters: search, ownership and every column facet in one bottom sheet. */
function FilterSheet({
  open,
  onClose,
  ctx,
  q,
  setQ,
  own,
  setOwn,
  tagOpts,
  tagSel,
  setTagSel,
}: {
  open: boolean;
  onClose: () => void;
  ctx: TableContext<Row>;
  q: string;
  setQ: (q: string) => void;
  own: Own;
  setOwn: (o: Own) => void;
  tagOpts: { name: string; count: number }[];
  tagSel: string[];
  setTagSel: (v: string[]) => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Filters"
      footer={
        <>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setQ("");
              setOwn("all");
              setTagSel([]);
              for (const f of ctx.facets) ctx.setFilter(f.id, []);
            }}
          >
            Reset
          </button>
          <button type="button" className="btn primary" onClick={onClose}>
            Show {ctx.rows.length} {ctx.rows.length === 1 ? "game" : "games"}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <SearchBox q={q} setQ={setQ} className="span2" />
        <OwnSeg own={own} setOwn={setOwn} className="span2" />
      </div>
      <TagFilterGroup options={tagOpts} selected={tagSel} onChange={setTagSel} />
      {ctx.facets.map((f) => {
        const on = ctx.filters[f.id] ?? [];
        return (
          <fieldset key={f.id} className="fs-group">
            <legend>{f.name}</legend>
            <div className="fs-opts">
              {f.options.map(([v, n]) => (
                <label key={v} className={`fs-opt${on.includes(v) ? " on" : ""}`}>
                  <input
                    type="checkbox"
                    checked={on.includes(v)}
                    onChange={(e) => ctx.setFilter(f.id, e.target.checked ? [...on, v] : on.filter((x) => x !== v))}
                  />
                  {f.label ? f.label(v) : v}
                  <span className="ct2">{n}</span>
                </label>
              ))}
            </div>
          </fieldset>
        );
      })}
    </Dialog>
  );
}
