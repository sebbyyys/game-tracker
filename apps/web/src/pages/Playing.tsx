import { Link } from "@tanstack/react-router";
import { useEffect, useMemo } from "react";
import { playingSummary } from "@gt/core";
import { Switch } from "../components/playing/fields.tsx";
import { LayoutSwitcher, useOpenParam, usePlayLayout } from "../components/playing/layoutBits.tsx";
import { useFirstVisit } from "../components/playing/motion.tsx";
import { readHint, SORTS, sortPlaying, usePlaySort, writeHint, type PlaySort } from "../components/playing/order.ts";
import { ContinueHero } from "../components/playing/ContinueHero.tsx";
import { continuePick } from "../components/playing/week.ts";
import { useWeeks } from "../components/playing/WeekStrip.tsx";
import { CardsLayout, ListLayout, PanesLayout } from "../components/playing/PlayLayouts.tsx";
import { type PlayingItem, useShowTimeLeft } from "../components/playing/parts.tsx";
import { PickButton, PickRoute } from "../components/pick/PickRoute.tsx";
import { Select } from "../components/Select.tsx";
import { EmptyState, ErrorState, PageHead, Skel } from "../components/ui.tsx";
import { useRunAction } from "../lib/actions.ts";
import { api, type Mutation } from "../lib/api.ts";
import { usePlaying, useSettings } from "../lib/queries.ts";
import type { Settings } from "../lib/types.ts";
import "../styles/playing.css";
import "../styles/playing-page.css";


/**
 * Now playing: the games on the go in one of three layouts (list, two panes, cards), all sharing one editor.
 * The open game is kept in the URL (`?open=<playthroughId>`). Games on hold sit last, dimmed, and stay out of the time-left total.
 */
export function PlayingPage() {
  const q = usePlaying();
  const settings = useSettings();
  const showLeft = useShowTimeLeft();
  const { run } = useRunAction();
  const [sort, setSort] = usePlaySort();
  const [layout, setLayout] = usePlayLayout();
  const [openId, setOpen] = useOpenParam();
  const first = useFirstVisit("playing");
  const rows = q.data?.rows;
  const hint = useMemo(readHint, []).playing;
  useEffect(() => {
    if (rows) writeHint({ playing: rows.length });
  }, [rows?.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const sorted = useMemo(() => (rows ? sortPlaying(rows as PlayingItem[], sort) : []), [rows, sort]);
  const active = useMemo(() => sorted.filter((i) => !i.row.onHold), [sorted]);
  const held = useMemo(() => sorted.filter((i) => i.row.onHold), [sorted]);
  const today = q.data?.today ?? "";
  const weeks = useWeeks(today);
  const ready = !!rows && !settings.isPending;

  // While loading, an invisible line of the usual length keeps the header wrapping as it will once loaded.
  const sub = !ready ? <span aria-hidden="true" style={{ visibility: "hidden" }}>{`${Math.max(hint, 1)} games, 00h 00m left between them`}</span> : playingSummary(rows.map((r) => r.row), showLeft);

  if (q.isError)
    return (
      <>
        <PageHead title="Now playing" />
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      </>
    );

  const setShowLeft = (v: boolean) =>
    void run(() => api<Mutation<Settings>>("/api/settings", { method: "PUT", json: { playing: { showTimeLeft: v } } }), v ? "Time left is showing again." : "Time left is hidden.");

  const props = { active, held, today, openId, setOpen, showLeft, enter: first, weeks };
  const pick = active.length > 1 ? continuePick(active) : undefined;
  return (
    <>
      <PageHead title="Now playing" sub={sub}>
        {rows && rows.length > 0 ? (
          <>
            <LayoutSwitcher value={layout} onChange={setLayout} />
            {rows.length > 1 ? (
              <label className="play-sort">
                <span>Sort</span>
                <Select className="sm" fit="min" aria-label="Sort" value={sort} onChange={(v) => setSort(v as PlaySort)} options={SORTS.map((s) => ({ value: s.value, label: s.label }))} />
              </label>
            ) : null}
            <Switch label="Show time left" checked={showLeft} onChange={setShowLeft} />
          </>
        ) : null}
        <PickButton primary />
      </PageHead>
      <PickRoute />
      {rows && rows.length === 0 ? (
        <div className="pn">
          <EmptyState
            title="Nothing on the go."
            action={
              <Link to="/backlog" className="btn primary">
                Open the backlog
              </Link>
            }
          >
            Start a game from the backlog and it will show up here.
          </EmptyState>
        </div>
      ) : !ready ? (
        <div className="pl-list sk" aria-busy="true" aria-label="Loading the games on the go">
          {Array.from({ length: Math.min(Math.max(hint, 1), 8) }, (_, i) => (
            <div className="pl-item" key={i}>
              <div className="pl-row">
                <div className="pl-head">
                  <Skel w={96} h={45} r={4} />
                  <span className="pl-main">
                    <Skel w="45%" h={20} />
                    <Skel w="30%" h={14} style={{ marginTop: 6 }} />
                    <Skel h={6} r={3} style={{ marginTop: 10 }} />
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <>
          {pick ? <ContinueHero item={pick} today={today} showLeft={showLeft} days={weeks.get(pick.row.playthroughId)} onEdit={() => setOpen(pick.row.playthroughId)} /> : null}
          {layout === "panes" ? <PanesLayout {...props} /> : layout === "cards" ? <CardsLayout {...props} /> : <ListLayout {...props} />}
        </>
      )}
    </>
  );
}
