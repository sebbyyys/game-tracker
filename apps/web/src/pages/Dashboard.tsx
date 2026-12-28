import { Link } from "@tanstack/react-router";
import { AlertCircle, ChevronDown, ChevronUp, EyeOff, GripVertical, Play, Plus, RotateCcw, SlidersHorizontal } from "lucide-react";
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { formatDuration, formatNumber, formatPercent, pluralize, yearOf } from "@gt/core";
import type { Dashboard } from "../lib/types.ts";
import { GoalBar, HBarList, MonthBars, type HBarRow } from "../components/charts/index.ts";
import { PickButton, PickRoute } from "../components/pick/PickRoute.tsx";
import { Count, useFirstVisit } from "../components/playing/motion.tsx";
import { DashHero } from "../components/dashboard/DashHero.tsx";
import { GameSwitch } from "../components/dashboard/GameSwitch.tsx";
import { HeadMore } from "../components/dashboard/HeadMore.tsx";
import { SyncAllButton } from "../components/steam/SyncSteam.tsx";
import { LeftOff } from "../components/dashboard/LeftOff.tsx";
import { GetStarted } from "../components/setup/GetStarted.tsx";
import type { LampId } from "../components/looks/lamplight/LampPanel.tsx";
import { Suggestions } from "../components/dashboard/Suggestions.tsx";
import { NowPlayingBand } from "../components/playing/NowPlayingBand.tsx";
import { ComingSoon } from "../components/dashboard/ComingSoon.tsx";
import { AchievementsPanel, ContinuePanel, DealPanel, KpiPanel, RhythmPanel } from "../components/dashboard/Hub.tsx";
import { CHART_PANELS } from "../components/dashboard/ChartPanels.tsx";
import { WeekLine } from "../components/dashboard/WeekLine.tsx";
import { StatsPanel, type StatsTab } from "../components/dashboard/StatsPanel.tsx";
import { SIZES, SIZE_LABEL, isVisible, lampSpans, moveTarget, sizeOf, useDashboardLayout, type PanelSize } from "../components/dashboard/layout.ts";
import { PANEL_BY_ID } from "../components/dashboard/panels.ts";
import { Menu, MenuOpt } from "../components/Menu.tsx";
import { SessionsPanel } from "../components/sessions/SessionsPanel.tsx";
import { BigDuration, DotLabel, ErrorState, GameArt, Icon, PageHead, Panel, Skel, Skeleton, Stars } from "../components/ui.tsx";
import { StartPlayingDialog } from "../components/actions/StartPlayingDialog.tsx";
import type { DialogGame } from "../components/actions/shared.tsx";
import { idlePanels } from "../lib/firstDay.ts";
import { useCounts, useGameIndex, useInsights, usePlaying, useSettings, useStats, useSetup } from "../lib/queries.ts";
import { usePhone } from "../lib/use-media.ts";
import { dashboardClear, sentence } from "../lib/forecast.ts";
import { BehindPace, ExtraGoalRows, GoalEditor, goalSegments } from "../components/dashboard/ExtraGoals.tsx";
import { useStyle } from "../lib/theme.ts";
import { lookOf } from "../lib/looks.ts";
import { useGameDrawer } from "../router.tsx";
import { useShowProgress } from "../components/playing/parts.tsx";
import "../styles/dashboard.css";
import "../styles/dashboard-edit.css";
import "../styles/dash-lists.css";

/** Loaded only for the Midnight look. */
const MidnightHero = lazy(() => import("../components/looks/midnight/MidnightHero.tsx"));
const MidnightHeadline = lazy(() => import("../components/looks/midnight/MidnightHero.tsx").then((m) => ({ default: m.Headline })));
/** The Handheld look draws the dashboard its own way; other looks never load it. */
const HandheldDashboard = lazy(() => import("../components/looks/handheld/HandheldDashboard.tsx"));

const MONTH_LONG = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2000, i, 1)).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }));
const MONTH_SHORT = MONTH_LONG.map((m) => m.slice(0, 3));
const dayMonth = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dayLong = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const localToday = () => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
/** Wrap "." and "," in .pp so proportional digits don't leave gaps (the mockup's tn()). */
const tn = (str: string): ReactNode => str.split(/([.,])/).map((part, i) => (i % 2 ? <span key={i} className="pp">{part}</span> : part));
const dur = (m: number | null | undefined) => formatDuration(m);
const durT = (m: number | null | undefined) => tn(formatDuration(m));
const bucketWord = (b: string) => b.split(" (")[0] ?? b;
const LEN_WORDS = ["Short", "Medium", "Long", "Epic"];
/** Backlog length and release era are ordered scales, so they share one violet ramp (the backlog hue) instead of four unrelated colours. */
const RAMP = ["var(--bk-1)", "var(--bk-2)", "var(--bk-3)", "var(--bk-4)"];
const lenVar = (bucket: string | null) => {
  const i = LEN_WORDS.indexOf(bucket ?? "");
  return i < 0 ? "var(--text3)" : (RAMP[i] ?? "var(--text3)");
};
const PRI_VAR: Record<string, string> = { High: "var(--pri-high)", Medium: "var(--pri-med)", Low: "var(--pri-low)" };

/** What the edit controls need to know about a panel's place on the page. */
interface EditCtx {
  editing: boolean;
  shown: string[];
  move: (id: string, dir: -1 | 1) => void;
  canMove: (id: string, dir: -1 | 1) => boolean;
  hide: (id: string) => void;
  sizeOf: (id: string) => PanelSize;
  resize: (id: string, size: PanelSize) => void;
  grab: (id: string, e: ReactPointerEvent) => void;
  drag: { id: string; target: string | null; after: boolean } | null;
}

// Lamplight's own pieces (components/looks/lamplight), loaded only in that look.
const LampPanel = lazy(() => import("../components/looks/lamplight/LampPanel.tsx"));
const lampPiece = (id: LampId, props: Omit<ComponentProps<typeof LampPanel>, "id">) => (
  <Suspense fallback={<div className="ll-wait" aria-hidden="true" />}>
    <LampPanel id={id} {...props} />
  </Suspense>
);

/** In edit mode every panel gets a strip above it with its name and the move up, move down and hide buttons. */
function Frame({ id, ctx, children }: { id: string; ctx: EditCtx; children: ReactNode }) {
  if (!ctx.editing) return <>{children}</>;
  const title = PANEL_BY_ID.get(id)?.title ?? id;
  return (
    <div
      className={`dp-edit${ctx.drag?.id === id ? " dragging" : ""}`}
      id={`dp-${id}`}
      data-pid={id}
      data-drop={ctx.drag?.target === id ? (ctx.drag.after ? "after" : "before") : undefined}
    >
      <div className="dp-bar" role="group" aria-label={`${title} panel`}>
        <span className="dp-grip" title="Drag to move" aria-hidden="true" onPointerDown={(e) => ctx.grab(id, e)}><Icon icon={GripVertical} /></span>
        <span className="dp-name">{title}</span>
        {PANEL_BY_ID.get(id)?.kind === "card" ? (
          <span className="dp-size" role="group" aria-label={`${title} size`}>
            {SIZES.map((z) => (
              <button key={z} type="button" aria-pressed={ctx.sizeOf(id) === z} aria-label={`Make ${title} ${SIZE_LABEL[z].toLowerCase()}`} title={SIZE_LABEL[z]} onClick={() => ctx.resize(id, z)}>{SIZE_LABEL[z]}</button>
            ))}
          </span>
        ) : null}
        <button type="button" data-act="up" aria-label={`Move ${title} up`} title="Move up" disabled={!ctx.canMove(id, -1)} onClick={() => ctx.move(id, -1)}><Icon icon={ChevronUp} /></button>
        <button type="button" data-act="down" aria-label={`Move ${title} down`} title="Move down" disabled={!ctx.canMove(id, 1)} onClick={() => ctx.move(id, 1)}><Icon icon={ChevronDown} /></button>
        <button type="button" data-act="hide" aria-label={`Hide ${title}`} title="Hide" onClick={() => ctx.hide(id)}><Icon icon={EyeOff} /></button>
      </div>
      {children}
    </div>
  );
}

/** Visible panels in order, folded into runs: single full-width blocks, the goal row, and the column grid of cards. */
type Segment = { kind: "block"; ids: string[] } | { kind: "mid"; ids: string[] } | { kind: "card"; ids: string[] } | { kind: "hub"; ids: string[] } | { kind: "pair"; ids: string[] };
/** Midnight's rows of two: these sit side by side when one follows the other. */
const MIDNIGHT_PAIRS: readonly (readonly [string, string])[] = [["rhythm", "upnext"], ["recent", "comingsoon"]];
/** Lamplight's half-width panels, besides small cards (components/looks/lamplight/dashboard.css). */
const LAMP_HALF = new Set(["goal", "sessions", "latest", "recent", "finished", "backlog"]);
function segments(ids: string[], pairs: readonly (readonly [string, string])[] = []): Segment[] {
  const out: Segment[] = [];
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]!;
    if (pairs.some(([a, b]) => a === id && b === ids[i + 1])) {
      out.push({ kind: "pair", ids: [id, ids[++i]!] });
      continue;
    }
    const kind = PANEL_BY_ID.get(id)?.kind ?? "block";
    const last = out.at(-1);
    if (kind !== "block" && last?.kind === kind) last.ids.push(id);
    else out.push({ kind, ids: [id] });
  }
  return out;
}

/**
 * The page never waits on one request: the head, the Now playing band and the weekly sessions load on their own and
 * every block holds its final size while it waits, so nothing moves when the data lands.
 * Which panels show, and in what order, is the saved layout (see components/dashboard/panels.ts and layout.ts).
 */
export function DashboardPage() {
  const stats = useStats();
  const today = stats.data?.today ?? localToday();
  const style = useStyle();
  const { layout, custom, show, hide, move, moveTo, resize, reset } = useDashboardLayout(style);
  const [drag, setDrag] = useState<{ id: string; target: string | null; after: boolean } | null>(null);
  const [editing, setEditing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [said, setSaid] = useState("");
  const addRef = useRef<HTMLButtonElement>(null);
  const focusAfter = useRef<{ id: string; act: string } | null>(null);

  // With nothing on the go only one panel says so. Editing shows the layout as saved.
  const playing = usePlaying().data;
  const counts = useCounts().data;
  const idle = !editing && (playing ? playing.rows.length === 0 : counts?.playing === 0);
  const saved = layout.order.filter((id) => isVisible(layout, id));
  // Looking back takes no room until it has something to say; editing shows the layout as saved.
  const insights = useInsights();
  const nothingBack = !editing && !insights.isError && !insights.data?.lookBack.length;
  const shown = (idle ? idlePanels(saved) : saved).filter((id) => !(nothingBack && id === "onthisday"));
  const setup = useSetup().data?.setup;
  const firstSteps = !editing && setup && !setup.hidden ? setup : null;
  const hidden = layout.order.filter((id) => !isVisible(layout, id) && PANEL_BY_ID.has(id));

  // Hub panels move within their own column; everything else moves among the other panels (Handheld has one column, and
  // the simpler Midnight gives Play rhythm a row of its own).
  const handheld = style === "handheld";
  const rhythmInFlow = style === "midnight" && !layout.keepRows;
  const group = useCallback((id: string) => { const d = PANEL_BY_ID.get(id); return d?.kind === "hub" && !handheld && !(rhythmInFlow && id === "rhythm") ? `hub-${d.col}` : "flow"; }, [handheld, rhythmInFlow]);
  const canMove = useCallback((id: string, dir: -1 | 1) => moveTarget(layout, id, dir, group) !== undefined, [layout, group]);
  const doMove = useCallback((id: string, dir: -1 | 1) => {
    focusAfter.current = { id, act: dir < 0 ? "up" : "down" };
    const other = moveTarget(layout, id, dir, group);
    move(id, dir, group);
    const title = PANEL_BY_ID.get(id)?.title ?? id;
    const at = other ? shown.indexOf(other) : shown.indexOf(id);
    setSaid(`${title} moved ${dir < 0 ? "up" : "down"}, position ${at + 1} of ${shown.length}`);
  }, [move, shown, layout, group]);
  const doHide = useCallback((id: string) => {
    hide(id);
    setSaid(`${PANEL_BY_ID.get(id)?.title ?? id} hidden. Use Add chart to bring it back.`);
    queueMicrotask(() => addRef.current?.focus());
  }, [hide]);
  const doShow = useCallback((id: string) => {
    show(id);
    setMenuOpen(false);
    setSaid(`${PANEL_BY_ID.get(id)?.title ?? id} added`);
    focusAfter.current = { id, act: "scroll" };
  }, [show]);

  // After a move the strip may have been rebuilt (the panel changed rows or columns): put focus back on the same button.
  useLayoutEffect(() => {
    const f = focusAfter.current;
    if (!f) return;
    focusAfter.current = null;
    const root = document.getElementById(`dp-${f.id}`);
    if (!root) return;
    if (f.act === "scroll") {
      root.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      return;
    }
    const want = root.querySelector<HTMLButtonElement>(`[data-act="${f.act}"]`);
    (want && !want.disabled ? want : root.querySelector<HTMLButtonElement>(".dp-bar button:not(:disabled)"))?.focus({ preventScroll: true });
  }, [layout]);

  const doResize = useCallback((id: string, size: PanelSize) => {
    resize(id, size);
    setSaid(`${PANEL_BY_ID.get(id)?.title ?? id} set to ${SIZE_LABEL[size].toLowerCase()}`);
  }, [resize]);
  const grab = useCallback((id: string, e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    setDrag({ id, target: null, after: false });
  }, []);

  // Dragging a panel by its grip: follow the pointer, mark where it would land, drop on release, Escape cancels.
  const dragId = drag?.id;
  useEffect(() => {
    if (!dragId) return;
    let y = -1;
    let target: string | null = null;
    let after = false;
    let raf = 0;
    const tick = () => {
      if (y >= 0) {
        if (y < 90) window.scrollBy(0, -Math.ceil((90 - y) / 5));
        else if (y > innerHeight - 90) window.scrollBy(0, Math.ceil((y - (innerHeight - 90)) / 5));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const onMove = (e: PointerEvent) => {
      y = e.clientY;
      const el = document.elementsFromPoint(e.clientX, e.clientY).map((n) => n.closest<HTMLElement>("[data-pid]")).find((n) => n && n.dataset.pid !== dragId);
      if (!el) return;
      const r = el.getBoundingClientRect();
      const kind = PANEL_BY_ID.get(el.dataset.pid!)?.kind;
      target = el.dataset.pid!;
      after = kind === "card" || kind === "mid" ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2;
      setDrag((d) => (d && (d.target !== target || d.after !== after) ? { ...d, target, after } : d));
    };
    const end = () => {
      cancelAnimationFrame(raf);
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerup", onUp);
      removeEventListener("pointercancel", onCancel);
      removeEventListener("keydown", onKey);
    };
    const onUp = () => {
      end();
      if (target) {
        moveTo(dragId, target, after);
        setSaid(`${PANEL_BY_ID.get(dragId)?.title ?? dragId} moved`);
      }
      setDrag(null);
    };
    const onCancel = () => { end(); setDrag(null); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    addEventListener("pointermove", onMove);
    addEventListener("pointerup", onUp);
    addEventListener("pointercancel", onCancel);
    addEventListener("keydown", onKey);
    return end;
  }, [dragId, moveTo]);

  const ctx: EditCtx = { editing, shown, move: doMove, canMove, hide: doHide, sizeOf: (id) => sizeOf(layout, id), resize: doResize, grab, drag };
  const stat = stats.data;
  // In Lamplight "Where you left off" sits inside the hero when it comes straight after it.
  const lamp = style === "lamplight";
  const phone = usePhone();
  const merged = lamp && !editing && shown.includes("hero") && shown[shown.indexOf("hero") + 1] === "leftoff";
  // One fact once: where the look itself says the week (Midnight's "This week", the Lamplight and Handheld sentence),
  // the line under the title goes. Lamplight has no sentence while the stats show an earlier year.
  const lampSays = lamp && (!stat || stat.statsYear === yearOf(today));
  const weekSaid = handheld || (shown.includes("hero") && (style === "midnight" || lampSays));
  // A panel on the page has this week's hours already, so the look's sentence leaves them out.
  const weekBelow = shown.includes("sessions") || (shown.includes("goal") && !!stat?.extraGoals?.some((g) => g.kind === "weekHours"));
  // Side by side and filled-out rows belong to the new arrangement: one saved before it keeps its rows.
  const newRows = !layout.keepRows;
  const pairs = style === "midnight" && newRows ? MIDNIGHT_PAIRS.filter((pair) => pair.every((id) => sizeOf(layout, id) !== "w")) : undefined;
  // Lamplight's goals are two slim lines when the Stats card is there to hold the pace and the months.
  const slimGoals = lamp && newRows && shown.includes("stats");
  const halfInLamp = (id: string) => !(id === "goal" && slimGoals) && (LAMP_HALF.has(id) || (PANEL_BY_ID.get(id)?.kind === "card" && sizeOf(layout, id) === "s"));
  const spans = lamp && newRows ? lampSpans(shown, halfInLamp) : {};
  // The year goal sits in the week card beside the hero, unless the goal panel is on the page to show it.
  const goalInWeek = !shown.includes("goal");
  const chart = (id: string): ReactNode => {
    const C = CHART_PANELS[id];
    return C ? <C /> : null;
  };
  const statsBodies: Record<StatsTab, () => ReactNode> = {
    // Lamplight's own pieces, unless they are panels of the page already.
    time: () => (lamp && !shown.includes("sessions") ? <div className="ll-stats-time">{lampPiece("sessions", { today, inStats: true })}{shown.includes("latest") ? null : lampPiece("latest", { today })}</div> : <SessionsPanel today={stats.data?.today} keep />),
    finished: () => (stats.isError ? <ErrorState error={stats.error} retry={() => void stats.refetch()} /> : <FinishedTab stats={stat} />),
    backlog: () => (stats.isError ? <ErrorState error={stats.error} retry={() => void stats.refetch()} /> : <BacklogTab stats={stat} />),
    genres: () => <div className="stx-grid">{chart("genres")}{chart("releaseage")}</div>,
    timeline: () => chart("timeline"),
  };
  const renderBlock = (id: string): ReactNode => {
    switch (id) {
      case "hero": return lamp ? lampPiece("hero", { today, merged, staged: !editing && !firstSteps && shown[0] === "hero", weekBelow }) : style === "midnight" ? <Suspense fallback={<Skel h={430} r={26} />}><MidnightHero today={today} goal={goalInWeek} /></Suspense> : <DashHero today={today} goal={goalInWeek} />;
      case "headline": return <Suspense fallback={null}><MidnightHeadline today={today} /></Suspense>;
      case "leftoff": return merged ? null : <LeftOff today={today} act={!(lamp && shown.includes("hero"))} />;
      case "picks": case "latest": return lampPiece(id, { today });
      case "suggestions": return <Suggestions today={today} />;
      case "nowplaying": return <NowPlayingBand others={shown.includes("hero")} editing={editing} />;
      case "continue": return <ContinuePanel today={today} />;
      case "rhythm": return <RhythmPanel today={today} />;
      case "kpis": return <KpiPanel />;
      // One fact once: in a new arrangement, the Up next panel says what is next when it is on the page.
      case "achievements": return <AchievementsPanel today={today} upNext={style === "classic" || !newRows || !shown.includes("upnext")} />;
      case "deal": return <DealPanel />;
      case "sessions": return lamp ? lampPiece("sessions", { today }) : <SessionsPanel today={stats.data?.today} />;
      case "comingsoon": return <ComingSoon line={style === "classic"} today={today} />;
      case "stats": return <StatsPanel bodies={statsBodies} />;
      default: return chart(id);
    }
  };

  const renderRun = (seg: Segment) => {
    const key = seg.ids[0]!;
    if (seg.kind === "pair") return <div key={key} className="home-pair" data-pair={key}>{seg.ids.map((id) => <div key={id}>{panel(id, undefined, true)}</div>)}</div>;
    if (seg.kind === "block") return <Fragment key={key}><Frame id={key} ctx={ctx}>{renderBlock(key)}</Frame></Fragment>;
    if (seg.kind === "hub")
      return (
        <HubRun key={key} ids={seg.ids} ctx={ctx} render={renderBlock} />
      );
    if (seg.kind === "mid")
      return stats.isError ? (
        <ErrorState key={key} error={stats.error} retry={() => void stats.refetch()} />
      ) : (
        <MidRun key={key} ids={seg.ids} stats={stat} year={yearOf(today)} ctx={ctx} zones={lamp && stat ? lampPiece("zones", { today, stats: stat }) : undefined} slim={slimGoals} />
      );
    if (lamp && key === "recent") return <Frame key={key} id={key} ctx={ctx}>{lampPiece("recent", { today })}</Frame>;
    return <CardRun key={key} ids={seg.ids} stats={stat} ctx={ctx} fill={!custom} renderExtra={renderBlock} />;
  };

  /** A panel on its own, with its edit strip: `own` is a look's drawing of it (Handheld), else the usual one. */
  const panel = (id: string, own?: ReactNode, fill = !custom): ReactNode => {
    const kind = PANEL_BY_ID.get(id)?.kind;
    if (own === undefined && kind === "mid") return <MidRun ids={[id]} stats={stat} year={yearOf(today)} ctx={ctx} />;
    if (own === undefined && kind === "card") return <CardRun ids={[id]} stats={stat} ctx={ctx} fill={fill} renderExtra={renderBlock} />;
    return <Frame id={id} ctx={ctx}>{own ?? renderBlock(id)}</Frame>;
  };

  return (
    <div className={`home${drag ? " is-dragging" : ""}${lamp ? " ll" : ""}`}>
      <PageHead title="Dashboard" sub={dayLong(today)} aside={phone ? undefined : <SyncAllButton />} below={weekSaid ? undefined : <WeekLine today={today} />}>
        {phone ? (
          <HeadMore year={yearOf(today)} onEdit={editing ? undefined : () => setEditing(true)} />
        ) : (
          <>
            {editing ? null : (
              <button type="button" className="btn ghost" onClick={() => setEditing(true)}>
                <Icon icon={SlidersHorizontal} />
                <span>Edit dashboard</span>
              </button>
            )}
            <Link to="/wrapped" className="btn ghost">
              <span>{yearOf(today)} in games</span>
            </Link>
          </>
        )}
        <PickButton primary />
      </PageHead>
      <PickRoute />
      {firstSteps ? <GetStarted setup={firstSteps} /> : null}
      {/* One switcher at a time. Midnight's sits under its hero, Handheld's cartridges are its switcher, and on a phone
          Lamplight's sits inside its hero. The plain one stands in for Midnight and Handheld when the hero is hidden. */}
      {!lookOf(style).switcher || editing || ((style === "midnight" || handheld || (lamp && phone)) && shown.includes("hero")) ? null : lamp ? lampPiece("switch", { today }) : <GameSwitch today={today} />}
      {editing ? (
        <div className="de-bar" role="region" aria-label="Edit dashboard">
          <p>Drag a panel by its handle or use the arrows to move it, pick a size for the cards, hide what you don't want, and add charts that are hidden. Changes save as you make them.</p>
          <div className="de-acts">
            <button ref={addRef} type="button" className="btn" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
              <Icon icon={Plus} />
              Add chart
            </button>
            <Menu anchor={addRef.current} open={menuOpen} onClose={() => setMenuOpen(false)} label="Add chart" align="end">
              {hidden.length ? (
                hidden.map((id) => <MenuOpt key={id} onSelect={() => doShow(id)}>{PANEL_BY_ID.get(id)?.title}</MenuOpt>)
              ) : (
                <p className="de-empty">Every chart is already on the dashboard.</p>
              )}
            </Menu>
            <button type="button" className="btn ghost" onClick={() => { reset(); setSaid("Dashboard reset to the default layout"); }}>
              <Icon icon={RotateCcw} />
              Reset to default
            </button>
            <button type="button" className="btn primary" onClick={() => { setEditing(false); setMenuOpen(false); }}>Done</button>
          </div>
        </div>
      ) : null}
      <div className="vh" role="status" aria-live="polite">{said}</div>
      {handheld ? (
        <Suspense fallback={null}>
          <HandheldDashboard shown={shown} today={today} editing={editing} wide={(id) => sizeOf(layout, id) === "w"} foldSoon={newRows} weekBelow={weekBelow} panel={panel} stats={statsBodies} />
        </Suspense>
      ) : lamp ? (
        shown.map((id) => (
          // One cell per panel: Lamplight lays them out in its own grid (components/looks/lamplight/dashboard.css).
          <div key={id} className={`ll-cell ll-c-${id}`} data-kind={PANEL_BY_ID.get(id)?.kind} data-size={sizeOf(layout, id)} data-span={spans[id]} data-slim={id === "goal" && slimGoals ? "" : undefined}>{segments([id]).map(renderRun)}</div>
        ))
      ) : (
        segments(shown, pairs).map(renderRun)
      )}
      {editing && shown.length === 0 ? <p className="de-empty">Nothing is on the dashboard. Add a chart to start.</p> : null}
    </div>
  );
}

/** The goal beside the Finished and Backlog stacks. Without the goal the others sit in a row; without them the goal fills the width. */
function MidRun({ ids, stats, year, ctx, zones, slim }: { ids: string[]; stats: Dashboard | undefined; year: number; ctx: EditCtx; zones?: ReactNode; slim?: boolean }) {
  const goal = ids.includes("goal");
  const side = ids.filter((id) => id !== "goal");
  return (
    <div className={`home-mid${goal ? "" : " no-goal"}${side.length ? "" : " no-side"}`}>
      {goal ? <Frame id="goal" ctx={ctx}><GoalPanel stats={stats} year={year} zones={zones} slim={slim} /></Frame> : null}
      {side.length ? (
        <div className="home-side">
          {side.map((id) => (
            <Frame key={id} id={id} ctx={ctx}>
              {id === "finished" ? <FinishedPanel stats={stats} /> : <BacklogPanel stats={stats} />}
            </Frame>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The hub: a wide column and a narrow one side by side (stacked on a narrow screen). */
function HubRun({ ids, ctx, render }: { ids: string[]; ctx: EditCtx; render: (id: string) => ReactNode }) {
  const main = ids.filter((id) => PANEL_BY_ID.get(id)?.col !== "side");
  const side = ids.filter((id) => PANEL_BY_ID.get(id)?.col === "side");
  const col = (name: string, list: string[]) =>
    list.length ? (
      <div className={`hub-col hub-${name}`}>
        {list.map((id) => <Frame key={id} id={id} ctx={ctx}>{render(id)}</Frame>)}
      </div>
    ) : null;
  return <div className={`home-hub${main.length && side.length ? "" : " one"}`}>{col("main", main)}{col("side", side)}</div>;
}

function LowerSkeleton() {
  return (
    <div className="grid3 m2" aria-hidden="true">
      {[0, 1].map((c) => (
        <div key={c} className="col">
          <section className="pn lower-sk"><Skeleton rows={6} /></section>
        </div>
      ))}
    </div>
  );
}

/* ── Goal panel ── */

function GoalPanel({ stats, year, zones, slim }: { stats: Dashboard | undefined; year: number; /** Lamplight's goal bars, drawn instead of the yearly bar and the other goals' rows. */ zones?: ReactNode; /** The Stats card has the pace line and the months, so only the bars are here. */ slim?: boolean }) {
  const first = useFirstVisit("goal");
  const settings = useSettings().data;
  if (!stats)
    return (
      <Panel className="goal goal-panel" hue="goal" title={`${year} goal`}>
        <div aria-hidden="true">
          <Skeleton heights={[64, 26, 18, 24, 190]} gap={20} />
        </div>
      </Panel>
    );
  const { goal, statsYear } = stats;
  const expected = goal.expectedByToday;
  const animate = first;
  return (
    <Panel
      className="goal goal-panel"
      hue="goal"
      title={zones ? "Goals" : `${statsYear} goal`}
      aside={zones ? undefined : goal.goal > goal.done ? `${goal.goal - goal.done} to go` : "Goal reached"}
      actions={<GoalEditor stats={stats} settings={settings} />}
    >
      {zones ?? (
      <>
      <div className="goal-fig">
        <span className="big"><Count id="goal-done" to={goal.done} /></span>
        <span className="of">of {goal.goal} finished</span>
        <span className="pc">{formatPercent(goal.pct)}</span>
      </div>
      <GoalBar
        segments={goalSegments(stats)}
        goal={goal.goal}
        expected={expected}
        animate={animate}
        expectedTip={<><b>Expected by today</b><br />{expected} finished keeps pace for {goal.goal}</>}
        ariaLabel={`${goal.done} of ${pluralize(goal.goal, "game")} finished in ${statsYear}, by month.${expected !== null ? ` ${expected} expected by today.` : ""}`}
      />
      </>
      )}
      {zones && slim ? null : <PaceLine stats={stats} />}
      {zones ? null : <ExtraGoalRows rows={stats.extraGoals ?? []} />}
      {zones && slim ? null : <CompletionsByMonth stats={stats} animate={animate} />}
    </Panel>
  );
}

/** "On pace for N" and, when behind, by how much. */
function PaceLine({ stats }: { stats: Dashboard }) {
  const { tiles } = stats;
  return (
    <div className="pace">
      <span>On pace for <b>{Math.round(tiles.onPaceFor.value)}</b>, about {tiles.onPaceFor.gamesPerMonth.toFixed(1)} a month</span>
      <BehindPace stats={stats} />
    </div>
  );
}

/** Games finished in each month of the stats year, as a chart or a table: in the goal panel and on the Stats card. */
function CompletionsByMonth({ stats, animate }: { stats: Dashboard; animate: boolean }) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const [toggled, setToggled] = useState(false);
  const { completionsByMonth: cbm, today, statsYear } = stats;
  const curMonth = statsYear === yearOf(today) ? Number(today.slice(5, 7)) - 1 : -1;
  const maxGames = Math.max(...cbm.months.map((m) => m.games), 0);
  const maxMonth = cbm.months.find((m) => m.games === maxGames);
  const bars = cbm.months.map((m, i) => {
    const name = `${MONTH_LONG[i]} ${cbm.year}`;
    return {
      label: MONTH_SHORT[i] ?? "",
      fullLabel: name,
      value: m.games,
      current: i === curMonth,
      tip: (
        <>
          <b>{name}: {m.games} finished{m.minutes ? `, ${dur(m.minutes)}` : ""}</b>
          <br />
          {m.avgScore != null ? `Average score ${m.avgScore.toFixed(1)}` : "No scores logged"}
        </>
      ),
    };
  });
  return (
    <>
      <div className="gsub">
        <h3>Completions by month</h3>
        <div className="seg-ctl" role="group" aria-label="Show completions by month as">
          <button type="button" aria-pressed={view === "chart"} onClick={() => { setToggled(true); setView("chart"); }}>Chart</button>
          <button type="button" aria-pressed={view === "table"} onClick={() => { setToggled(true); setView("table"); }}>Table</button>
        </div>
      </div>
      {view === "chart" ? (
        <MonthBars
          bars={bars}
          animate={animate && !toggled}
          className="goal-chart"
          ariaLabel={`Games finished per month in ${cbm.year}.${maxMonth ? ` Highest: ${MONTH_LONG[maxMonth.month - 1]}, ${maxGames}.` : ""}`}
        />
      ) : (
        <div className="months-t">
          <table className="ct">
            <colgroup><col /><col style={{ width: 60 }} /><col style={{ width: 86 }} /><col style={{ width: 76 }} /></colgroup>
            <thead><tr><th>Month</th><th className="n">Games</th><th className="n">Hours</th><th className="n">Avg score</th></tr></thead>
            <tbody>
              {cbm.months.map((m, i) => (
                <tr key={m.month}>
                  <td style={i === curMonth ? { fontWeight: 600 } : undefined}>{MONTH_LONG[i]}</td>
                  <td className="n">{m.games}</td>
                  <td className="n">{m.minutes ? durT(m.minutes) : <span className="dash">—</span>}</td>
                  <td className="n">{m.avgScore != null ? tn(m.avgScore.toFixed(1)) : <span className="dash">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/* ── The Stats card's tabs that are made of more than one panel ── */

function FinishedTab({ stats }: { stats: Dashboard | undefined }) {
  const first = useFirstVisit("stats-months");
  if (!stats) return <Skeleton heights={[14, 190, 120]} gap={12} />;
  return (
    <div className="stx-grid">
      <section className="stx-wide" aria-label="Finished by month">
        <PaceLine stats={stats} />
        <CompletionsByMonth stats={stats} animate={first} />
      </section>
      <FinishedPanel stats={stats} />
      <Scores stats={stats} />
      <Platforms stats={stats} />
    </div>
  );
}

function BacklogTab({ stats }: { stats: Dashboard | undefined }) {
  if (!stats) return <Skeleton heights={[14, 190, 120]} gap={12} />;
  const Age = CHART_PANELS.backlogage!;
  const OverTime = CHART_PANELS.backlogtime!;
  return (
    <div className="stx-grid">
      <BacklogPanel stats={stats} />
      <Breakdown stats={stats} />
      <Age />
      <OverTime />
    </div>
  );
}

/* ── Finished and backlog: the two numbers that matter, with what backs them ── */

function StatRow({ label, sub, children }: { label: string; sub?: ReactNode; children: ReactNode }) {
  return (
    <div className="stat-row">
      <dt>
        {label}
        {sub ? <small>{sub}</small> : null}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

function StatSkeleton({ title, hue }: { title: string; hue: "done" | "backlog" }) {
  return (
    <Panel className="stat stat-panel" hue={hue} title={title}>
      <div aria-hidden="true">
        <Skeleton heights={[48, 30, 30, 30]} gap={14} />
      </div>
    </Panel>
  );
}

function FinishedPanel({ stats }: { stats: Dashboard | undefined }) {
  const first = useFirstVisit("stats-finished");
  const drawer = useGameDrawer();
  if (!stats) return <StatSkeleton title="Finished" hue="done" />;
  const { tiles: t, quickFacts: f } = stats;
  const last = t.daysSinceLastFinish;
  return (
    <Panel className={`stat stat-panel${first ? " reveal" : ""}`} hue="done" title="Finished" aside={`${pluralize(t.completedAllTime.completions, "completion")}, ${pluralize(t.completedAllTime.uniqueGames, "unique game")}`}>
      <div className="stat-hero score">
        <span className="n">{t.avgScore.value != null ? <Count id="avg-score" to={t.avgScore.value} format={(n) => n.toFixed(1)} /> : "—"}</span>
        <span className="lbl">average score</span>
        <span className="sub">{t.avgScore.rated} rated, {t.avgScore.nineOrMore} at 9+</span>
      </div>
      <dl className="stat-list">
        <StatRow label="Hours logged" sub={`${dur(t.hoursLogged.avgPerFinishedMin)} per finished game`}>
          <BigDuration minutes={t.hoursLogged.value} />
        </StatRow>
        <StatRow
          label="Last finished"
          sub={last.gameId != null && last.title ? <button type="button" title={last.title} onClick={() => drawer.open(last.gameId!)}>{last.title}</button> : "Nothing finished yet"}
        >
          {last.value == null ? "—" : last.value === 0 ? "Today" : pluralize(last.value, "day ago", "days ago")}
        </StatRow>
        <StatRow label="Achievements" sub={f.achievements.pct != null ? `${formatPercent(f.achievements.pct)} unlocked` : undefined}>
          {f.achievements.unlocked} <span className="of">of {f.achievements.total}</span>
        </StatRow>
      </dl>
    </Panel>
  );
}

function BacklogPanel({ stats }: { stats: Dashboard | undefined }) {
  const first = useFirstVisit("stats-backlog");
  if (!stats) return <StatSkeleton title="Backlog" hue="backlog" />;
  const t = stats.tiles;
  const clear = dashboardClear(stats);
  return (
    <Panel className={`stat stat-panel${first ? " reveal" : ""}`} hue="backlog" title="Backlog" actions={<Link to="/backlog" className="all">Open</Link>}>
      <div className="stat-hero">
        <span className="n"><Count id="backlog" to={t.ownedBacklog.value} /></span>
        <span className="lbl">{t.ownedBacklog.value === 1 ? "game" : "games"} owned</span>
        <span className="sub">{t.backlog.wishlist > 0 ? `plus ${t.backlog.wishlist} on your wishlist` : "nothing on your wishlist"}</span>
      </div>
      <dl className="stat-list">
        <StatRow label="Main story length" sub={`${dur(t.ownedBacklog.hltb100Min)} for 100%`}>
          <BigDuration minutes={t.ownedBacklog.mainMin} />
        </StatRow>
        <StatRow label="Time to clear" sub={clear.basis}>
          {clear.label ? sentence(clear.label) : "—"}
        </StatRow>
        <StatRow label="Quick wins" sub={`owned, under ${t.quickWins.underHours}h`}>
          {t.quickWins.value}
        </StatRow>
      </dl>
    </Panel>
  );
}

/* ── Lower panels ── */

type PanelKey = "upnext" | "recent" | "breakdown" | "backlogage" | "genres" | "scores" | "platform" | "facts";
/** The default arrangement of the built-in cards, per column count. */
const LAYOUT: Record<1 | 2 | 3, PanelKey[][]> = {
  3: [["upnext", "facts"], ["recent", "scores"], ["breakdown", "platform"]],
  2: [["upnext", "recent", "scores"], ["breakdown", "facts", "platform"]],
  1: [["upnext", "recent", "breakdown", "scores", "platform", "facts"]],
};
const BUILT_IN: PanelKey[] = ["upnext", "recent", "breakdown", "backlogage", "genres", "scores", "platform", "facts"];
/** Built-in cards that load their own numbers. */
const OWN_DATA: PanelKey[] = ["backlogage", "genres"];
/** With Backlog age or Genres in, the cards are read row by row in this order, so any gap is at the end. */
const WITH_INSIGHTS: Record<1 | 2 | 3, PanelKey[]> = {
  3: ["upnext", "recent", "breakdown", "scores", "genres", "backlogage", "platform", "facts"],
  2: ["upnext", "breakdown", "recent", "backlogage", "scores", "genres", "platform", "facts"],
  1: BUILT_IN,
};

/**
 * Which card goes in which column. While the built-in cards are in their default order (some may be hidden) they keep the
 * designed arrangement and any extra charts go under the shortest column; once you reorder them, cards simply deal out
 * across the columns in reading order.
 */
function dealColumns(ids: string[], mode: 1 | 2 | 3, fill?: boolean): string[][] {
  const dealt = () => Array.from({ length: mode }, (_, c) => ids.filter((_, i) => i % mode === c));
  // The default layout reads row by row; the arrangement below is for dashboards with more of these cards.
  if (fill) return dealt();
  const builtIn = ids.filter((id) => BUILT_IN.includes(id as PanelKey));
  const inOrder = builtIn.every((id, i) => i === 0 || BUILT_IN.indexOf(id as PanelKey) > BUILT_IN.indexOf(builtIn[i - 1] as PanelKey));
  const extrasLast = ids.slice(0, builtIn.length).every((id) => builtIn.includes(id));
  if (inOrder && extrasLast) {
    const read = OWN_DATA.some((k) => ids.includes(k)) ? WITH_INSIGHTS[mode].filter((k) => ids.includes(k)) : null;
    const cols = read
      ? Array.from({ length: mode }, (_, c) => read.filter((_, i) => i % mode === c) as string[])
      : LAYOUT[mode].map((c) => c.filter((k) => ids.includes(k)) as string[]);
    for (const id of ids.slice(builtIn.length)) {
      const short = cols.reduce((a, c, i) => (c.length < cols[a]!.length ? i : a), 0);
      cols[short]!.push(id);
    }
    // With few cards showing, the arrangement can leave a column empty beside a stacked one; deal them out instead.
    return cols.some((c) => c.length === 0) && cols.some((c) => c.length > 1) ? dealt() : cols;
  }
  const cols: string[][] = Array.from({ length: mode }, () => []);
  ids.forEach((id, i) => cols[i % mode]!.push(id));
  return cols;
}

/** Cards laid out row by row (empty cells are null), so the cards in a row share one height. */
function rowMajor(cols: string[][]): (string | null)[] {
  const rows = Math.max(...cols.map((c) => c.length), 0);
  const out: (string | null)[] = [];
  for (let r = 0; r < rows; r++) for (const c of cols) out.push(c[r] ?? null);
  return out;
}

/** A run of cards in a column grid that takes 3, 2 or 1 columns from its own width. */
function CardRun({ ids, stats, ctx, fill, renderExtra }: { ids: string[]; stats: Dashboard | undefined; ctx: EditCtx; /** On the default layout a short row of cards takes the whole width. */ fill?: boolean; renderExtra: (id: string) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fits, setMode] = useState<1 | 2 | 3>(2);
  const mode = fill && ids.length < fits ? (Math.max(ids.length, 1) as 1 | 2 | 3) : fits;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const w = el.clientWidth;
      setMode(w >= 1240 ? 3 : w >= 640 ? 2 : 1);
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [stats]);
  const needsStats = ids.some((id) => BUILT_IN.includes(id as PanelKey) && !OWN_DATA.includes(id as PanelKey));
  if (needsStats && !stats) return <LowerSkeleton />;
  const panels: Partial<Record<PanelKey, ReactNode>> | null = stats
    ? {
        upnext: <UpNext stats={stats} />,
        recent: <Recent stats={stats} />,
        breakdown: <Breakdown stats={stats} />,
        scores: <Scores stats={stats} />,
        platform: <Platforms stats={stats} />,
        facts: <Facts stats={stats} />,
      }
    : null;
  const sized = ids.some((id) => ctx.sizeOf(id) !== "s");
  if (sized)
    return (
      <div ref={ref} className={`grid3 m${mode} flow`}>
        {ids.map((k) => {
          const z = ctx.sizeOf(k);
          const span = z === "w" ? mode : z === "m" ? Math.min(2, mode) : 1;
          return (
            <div key={k} className="dc" style={{ gridColumn: `span ${span}` }}>
              <Frame id={k} ctx={ctx}>{panels?.[k as PanelKey] ?? renderExtra(k)}</Frame>
            </div>
          );
        })}
      </div>
    );
  return (
    <div ref={ref} className={`grid3 m${mode}`}>
      {rowMajor(dealColumns(ids, mode, fill)).map((k, i) =>
        k === null ? (
          <div key={`gap-${i}`} aria-hidden="true" />
        ) : (
          <Frame key={k} id={k} ctx={ctx}>{panels?.[k as PanelKey] ?? renderExtra(k)}</Frame>
        ),
      )}
    </div>
  );
}

/** A table row that opens its game on click and with Enter on the focusable cell. */
function GameButton({ id, children, title }: { id: number; children: ReactNode; title?: string }) {
  const drawer = useGameDrawer();
  return (
    <button type="button" className="rowlink" title={title} onClick={() => drawer.open(id)}>
      {children}
    </button>
  );
}

type ListView = "list" | "table";
/** How many rows the short list of each of the two panels shows. */
const LIST_ROWS = 4;

/** List or table, remembered per browser for each panel. */
function useListView(key: string): [ListView, (v: ListView) => void] {
  const [view, setView] = useState<ListView>(() => {
    try {
      return localStorage.getItem(key) === "table" ? "table" : "list";
    } catch {
      return "list";
    }
  });
  const choose = (v: ListView) => {
    setView(v);
    try {
      localStorage.setItem(key, v);
    } catch {
      /* private mode: the choice lasts as long as the page */
    }
  };
  return [view, choose];
}

function ListSwitch({ label, view, onChange }: { label: string; view: ListView; onChange: (v: ListView) => void }) {
  return (
    <div className="seg-ctl dl-switch" role="group" aria-label={label}>
      <button type="button" aria-pressed={view === "list"} onClick={() => onChange("list")}>List</button>
      <button type="button" aria-pressed={view === "table"} onClick={() => onChange("table")}>Table</button>
    </div>
  );
}

function UpNext({ stats }: { stats: Dashboard }) {
  const drawer = useGameDrawer();
  const index = useGameIndex().data;
  const [view, setView] = useListView("gt.dashboard.upnext.view");
  const [starting, setStarting] = useState<DialogGame | null>(null);
  const hpw = stats.tiles.timeToClearYears.hoursPerWeek;
  const owned = stats.tiles.ownedBacklog.value;
  return (
    <Panel title="Up next" className="dl-pn" actions={<><ListSwitch label="Show up next as" view={view} onChange={setView} /><Link to="/backlog" className="all">All {owned}</Link></>}>
      {stats.upNext.length === 0 ? (
        <p className="dl-none">Nothing you own is waiting in the backlog. <Link to="/backlog">Add a game to it.</Link></p>
      ) : view === "list" ? (
        <ol className="dl-rows next">
          {stats.upNext.slice(0, LIST_ROWS).map((g) => (
            <li key={g.gameId} data-game-id={g.gameId}>
              <span className="dl-n" aria-hidden="true">{g.place}</span>
              <button type="button" className="dl-art" tabIndex={-1} aria-hidden="true" onClick={() => drawer.open(g.gameId)}>
                <GameArt game={index?.find((x) => x.id === g.gameId) ?? { id: g.gameId, title: g.title }} />
              </button>
              <span className="dl-text">
                <button type="button" className="dl-title" title={g.title} onClick={() => drawer.open(g.gameId)}>{g.title}</button>
                <span className="dl-sub">{g.reason}</span>
              </span>
              <span className="dl-len">{g.hltbMainMin != null ? durT(g.hltbMainMin) : <span className="dash" title="No length yet">—</span>}</span>
              <button type="button" className="btn sm dl-go" aria-label={`Start playing ${g.title}`} title="Start playing" onClick={() => setStarting({ id: g.gameId, title: g.title, platform: g.platform })}>
                <Icon icon={Play} small />
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <>
          <table className="ct">
            <colgroup><col style={{ width: 40 }} className="hide-sm" /><col /><col style={{ width: 64 }} /><col style={{ width: 74 }} /><col style={{ width: 46 }} /></colgroup>
            <thead><tr><th className="n hide-sm">Next</th><th>Game</th><th className="n">Main</th><th>Length</th><th className="n" title={`Weeks at ${hpw} ${hpw === 1 ? "hour" : "hours"} a week`}>Weeks</th></tr></thead>
            <tbody>
              {stats.upNext.map((g) => (
                <tr key={g.gameId} className="clickable" onClick={() => drawer.open(g.gameId)}>
                  <td className="n hide-sm">{g.place}</td>
                  <td><GameButton id={g.gameId} title={g.title}>{g.title}</GameButton></td>
                  <td className="n">{durT(g.hltbMainMin)}</td>
                  <td>{g.bucket ? <DotLabel color={lenVar(bucketWord(g.bucket))}>{bucketWord(g.bucket)}</DotLabel> : <span className="dash">—</span>}</td>
                  <td className="n sub2">{g.weeksToFinish != null ? tn(g.weeksToFinish.toFixed(1)) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="foot-note">In your Next order. Weeks at {hpw} {hpw === 1 ? "hour" : "hours"} a week.</p>
        </>
      )}
      {starting ? <StartPlayingDialog game={starting} onClose={() => setStarting(null)} /> : null}
    </Panel>
  );
}

function Recent({ stats }: { stats: Dashboard }) {
  const drawer = useGameDrawer();
  const [view, setView] = useListView("gt.dashboard.recent.view");
  return (
    <Panel title="Recently finished" className="dl-pn" actions={<><ListSwitch label="Show recently finished as" view={view} onChange={setView} /><Link to="/completed" className="all">All {stats.tiles.completedAllTime.value}</Link></>}>
      {stats.recentCompletions.length === 0 ? (
        <p className="dl-none">Nothing finished yet.</p>
      ) : view === "list" ? (
        <ul className="dl-rows done">
          {stats.recentCompletions.slice(0, LIST_ROWS).map((c) => (
            <li key={c.completionId} data-game-id={c.gameId}>
              <span className="dl-text">
                <button type="button" className="dl-title" title={c.title} onClick={() => drawer.open(c.gameId)}>{c.title}</button>
              </span>
              <span className="dl-date">{dayMonth(c.completedOn)}</span>
              <span className="dl-score">{c.score != null ? <><span className="sr-only">Score </span>{c.score}</> : <span className="dash" title="No score">—</span>}</span>
            </li>
          ))}
        </ul>
      ) : (
        <table className="ct">
          <colgroup><col /><col style={{ width: 56 }} /><col style={{ width: 98 }} /><col style={{ width: 72 }} /><col style={{ width: 92 }} className="hide-sm" /></colgroup>
          <thead><tr><th>Game</th><th className="n">Date</th><th>Score</th><th className="n">Hours</th><th className="hide-sm">Platform</th></tr></thead>
          <tbody>
            {stats.recentCompletions.map((c) => (
              <tr key={c.completionId} className="clickable" onClick={() => drawer.open(c.gameId)}>
                <td><GameButton id={c.gameId} title={c.title}>{c.title}</GameButton></td>
                <td className="n sub2">{dayMonth(c.completedOn)}</td>
                <td>{c.score != null ? <><span className="num">{c.score}</span><Stars value={c.stars} label={`${c.stars ?? 0} of 5 stars`} /></> : <span className="dash">—</span>}</td>
                <td className="n">{c.playedMin != null ? durT(c.playedMin) : <span className="dash">—</span>}</td>
                <td className="hide-sm sub2" title={c.platform ?? "No platform set"}>{c.platform ?? <span className="dash">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

function Breakdown({ stats }: { stats: Dashboard }) {
  const first = useFirstVisit("chart-breakdown");
  const { byLength: allLength, byPriority: allPriority, byEra: allEra } = stats.ownedBreakdowns;
  const total = stats.tiles.ownedBacklog.value;
  // Rows with no games only add noise, so they stay out.
  const byLength = allLength.filter((r) => r.games > 0);
  const byPriority = allPriority.filter((r) => r.games > 0);
  const byEra = allEra.filter((r) => r.games > 0);
  const mk = (key: string, label: string, r: { games: number; minutes: number; share: number | null }, color: string, full = label): HBarRow => ({
    key,
    label,
    value: r.games,
    color,
    cells: [r.games, durT(r.minutes), formatPercent(r.share)],
    tip: <><b>{full}</b><br />{pluralize(r.games, "game")}, {dur(r.minutes)}<br />{formatPercent(r.share)} of owned games</>,
  });
  const headers = ["Games", "Hours", "Share"];
  // A priority split with one used bucket tells you nothing yet, so it stays out until you set some.
  const prioritised = byPriority.filter((r) => r.games > 0 && PRI_VAR[r.priority]).length > 0;
  return (
    <Panel title="Backlog breakdown" aside={`${pluralize(total, "owned game")}, main story`}>
      <div className="sub-h">By length</div>
      <HBarList animate={first} headers={headers} rows={byLength.map((r) => mk(r.label, r.label.split(" (")[0] ?? r.label, r, lenVar(r.label.split(" (")[0] ?? null), r.label))} />
      {prioritised ? (
        <>
          <div className="sub-h">By priority</div>
          <HBarList animate={first} hideHeader headers={headers} rows={byPriority.map((r) => mk(r.priority, PRI_VAR[r.priority] ? r.label : "Not set", r, PRI_VAR[r.priority] ?? "var(--text3)"))} />
        </>
      ) : null}
      <div className="sub-h">By release era</div>
      <HBarList animate={first} hideHeader headers={headers} rows={byEra.map((r, i) => mk(r.label, r.label, r, RAMP[Math.min(3, i)] ?? "var(--text3)"))} />
      {!prioritised ? <p className="foot-note">No priorities set yet. Set one in the backlog to see that split here.</p> : null}
    </Panel>
  );
}

function Scores({ stats }: { stats: Dashboard }) {
  const first = useFirstVisit("chart-scores");
  const rated = stats.tiles.avgScore.rated;
  // Show the range that has games in it; empty scores at either end only add rows.
  const all = stats.scoreDistribution;
  const used = all.filter((s) => s.count > 0).map((s) => s.score);
  const hi = Math.max(...used, 0), lo = Math.min(...used, 11);
  const shown = used.length ? all.filter((s) => s.score <= hi && s.score >= lo) : all;
  return (
    <Panel title="Scores" hue="goal" aside={`${rated} rated`}>
      <HBarList
        variant="scores"
        animate={first}
        labelHeader="Score"
        headers={["Games", "Share"]}
        rows={shown.map((s) => ({
          key: String(s.score),
          label: String(s.score),
          value: s.count,
          color: "var(--score)",
          cells: [s.count, formatPercent(s.share)],
          tip: <><b>Score {s.score}</b><br />{pluralize(s.count, "game")}, {formatPercent(s.share)} of rated</>,
        }))}
      />
    </Panel>
  );
}

function Platforms({ stats }: { stats: Dashboard }) {
  const { rows, noPlatformCount } = stats.completedByPlatform;
  return (
    <Panel title="Finished by platform">
      <table className="ct">
        <colgroup><col /><col style={{ width: 56 }} /><col style={{ width: 76 }} /><col style={{ width: 72 }} /></colgroup>
        <thead><tr><th>Platform</th><th className="n">Games</th><th className="n">Hours</th><th className="n">Avg score</th></tr></thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.platform}>
              <td>{p.platform}</td>
              <td className="n">{p.games}</td>
              <td className="n">{p.minutes ? durT(p.minutes) : <span className="dash">—</span>}</td>
              <td className="n">{p.avgScore != null ? tn(p.avgScore.toFixed(1)) : <span className="dash">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {noPlatformCount > 0 ? (
        <p className="foot-note warnish"><Icon icon={AlertCircle} />{(noPlatformCount === 1 ? "1 finished game has" : `${noPlatformCount} finished games have`)} no platform set.</p>
      ) : null}
    </Panel>
  );
}

function Facts({ stats }: { stats: Dashboard }) {
  const f = stats.quickFacts;
  const progress = useShowProgress();
  const month = MONTH_LONG[Number(stats.today.slice(5, 7)) - 1];
  const Row = ({ dt, v, small, id }: { dt: string; v: ReactNode; small?: ReactNode; id?: number }) => (
    <>
      <dt>{dt}</dt>
      <dd>
        <span className="v">{id != null ? <GameButton id={id}>{v}</GameButton> : v}</span>
        {small ? <small>{small}</small> : null}
      </dd>
    </>
  );
  return (
    <Panel title="Quick facts">
      <dl className="facts">
        {f.longestUnplayed ? <Row dt="Longest unplayed" v={f.longestUnplayed.title} id={f.longestUnplayed.gameId} small={dur(f.longestUnplayed.minutes)} /> : null}
        {f.shortestUnplayed ? <Row dt="Shortest unplayed" v={f.shortestUnplayed.title} id={f.shortestUnplayed.gameId} small={dur(f.shortestUnplayed.minutes)} /> : null}
        {f.oldestUnplayed ? <Row dt="Oldest unplayed" v={f.oldestUnplayed.title} id={f.oldestUnplayed.gameId} small={f.oldestUnplayed.releaseYear} /> : null}
        {f.newestUnplayed ? <Row dt="Newest unplayed" v={f.newestUnplayed.title} id={f.newestUnplayed.gameId} small={f.newestUnplayed.releaseYear} /> : null}
        {f.mostRecentPerfect ? <Row dt="Latest 10 out of 10" v={f.mostRecentPerfect.title} id={f.mostRecentPerfect.gameId} small={dayMonth(f.mostRecentPerfect.completedOn)} /> : null}
        <Row dt="Replays waiting" v={formatNumber(f.replaysWaiting)} small="played before" />
        <Row dt="Wishlist" v={formatNumber(f.wishlistCount)} small="not owned yet" />
        {progress ? <Row dt="Pace vs HowLongToBeat" v={f.avgPaceVsHltb != null ? formatPercent(f.avgPaceVsHltb) : "—"} small="of main story time" /> : null}
        <Row dt="Achievements" v={`${f.achievements.unlocked} of ${f.achievements.total}`} small={f.achievements.pct != null ? formatPercent(f.achievements.pct) : undefined} />
        <Row dt="Finished this month" v={f.completionsThisMonth} small={month} />
      </dl>
    </Panel>
  );
}
