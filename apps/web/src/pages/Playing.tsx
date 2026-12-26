import { Link } from "@tanstack/react-router";
import { Monitor, SlidersHorizontal } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { playingSummary } from "@gt/core";
import { Switch } from "../components/playing/fields.tsx";
import { LayoutSwitcher, useOpenParam, usePlayLayout } from "../components/playing/layoutBits.tsx";
import { useFirstVisit } from "../components/playing/motion.tsx";
import { readHint, withSteamPlayed, sortOptions, sortPlaying, usePlaySort, writeHint, type PlaySort } from "../components/playing/order.ts";
import { ContinueHero } from "../components/playing/ContinueHero.tsx";
import { CardsLayout, ListLayout, PanesLayout } from "../components/playing/PlayLayouts.tsx";
import { PlayingBar } from "../components/playing/PlayingBar.tsx";
import { usePlaySelect } from "../components/playing/select.tsx";
import { type PlayingItem, useShowProgress } from "../components/playing/parts.tsx";
import { PickButton, PickRoute } from "../components/pick/PickRoute.tsx";
import { KindSeg } from "../components/backlog/OngoingBits.tsx";
import { usePinCleanup } from "../lib/pin.ts";
import { useStyle } from "../lib/theme.ts";
import { useOwnView } from "../components/looks/handheld/useOwnView.ts";
import { matchesKind, useKindPref } from "../lib/ongoing.ts";
import { Select } from "../components/Select.tsx";
import { AddGameButton } from "../components/editor/AddGameButton.tsx";
import { Dialog } from "../components/Dialog.tsx";
import { EmptyState, ErrorState, Icon, PageHead, Skel } from "../components/ui.tsx";
import { useRunAction } from "../lib/actions.ts";
import { api, type Mutation } from "../lib/api.ts";
import { usePlaying, useSettings } from "../lib/queries.ts";
import { useSmallScreen } from "../lib/use-media.ts";
import type { Settings } from "../lib/types.ts";
import { useNothingToPick } from "../components/playing/NothingOn.tsx";
import { openAddGame } from "../components/editor/store.ts";
import { EmptyArt } from "../components/icons/EmptyArt.tsx";
import { SyncAllButton } from "../components/steam/SyncSteam.tsx";
import { Suggestions } from "../components/dashboard/Suggestions.tsx";
import { usePlayHints } from "../lib/play-hints.ts";
import "../styles/backlog.css";
import "../styles/playing.css";
import "../styles/playing-page.css";
import "../styles/playing-select.css";

// The Handheld look's own layout, loaded only when it is on.
const PlayScreens = lazy(() => import("../components/looks/handheld/PlayScreens.tsx"));
/**
 * Now playing: the games on the go in one of three layouts (list, two panes, cards), all sharing one editor.
 * The open game is kept in the URL (`?open=<playthroughId>`). Games on hold sit last, dimmed, and stay out of the time-left total.
 */
export function PlayingPage() {
  const q = usePlaying();
  const settings = useSettings();
  const showProgress = useShowProgress();
  const { run } = useRunAction();
  const [sort, setSort] = usePlaySort(showProgress);
  const [layout, setLayout] = usePlayLayout();
  const handheld = useStyle() === "handheld";
  // Screens are Handheld's own layout, and what it starts on until you have picked any layout here.
  const [screensPref, setScreens] = useOwnView("gt.playing.screens", () => localStorage.getItem("gt.playing.view") == null);
  const screens = handheld && screensPref;
  const [kind, setKind] = useKindPref("gt.playing.kind");
  const [openId, setOpen] = useOpenParam();
  const first = useFirstVisit("playing");
  const sel = usePlaySelect();
  const small = useSmallScreen();
  const [viewOpen, setViewOpen] = useState(false);
  const nothingToPick = useNothingToPick();
  // Games you've been playing that aren't here yet (play-hints.ts).
  const waiting = usePlayHints();
  const rows = q.data?.rows;
  const hint = useMemo(readHint, []).playing;
  useEffect(() => {
    if (rows) writeHint({ playing: rows.length });
  }, [rows?.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (rows ? (rows as PlayingItem[]).filter((i) => matchesKind(kind, i.game.ongoing)) : []), [rows, kind]);
  const sorted = useMemo(() => sortPlaying(shown.map((i) => withSteamPlayed(i, q.data?.today ?? "")), sort, showProgress), [shown, sort, showProgress, q.data?.today]);
  const active = useMemo(() => sorted.filter((i) => !i.row.onHold), [sorted]);
  const held = useMemo(() => sorted.filter((i) => i.row.onHold), [sorted]);
  const today = q.data?.today ?? "";
  const ready = !!rows && !settings.isPending;
  usePinCleanup(rows?.map((r) => r.game.id));

  // While loading, an invisible line of the usual length keeps the header wrapping as it will once loaded.
  const sub = !ready ? <span aria-hidden="true" style={{ visibility: "hidden" }}>{`${Math.max(hint, 1)} games${showProgress ? ", 00h 00m left between them" : ""}`}</span> : playingSummary(shown.map((r) => r.row), showProgress && shown.some((i) => !i.game.ongoing && !i.row.onHold));

  if (q.isError)
    return (
      <>
        <PageHead title="Now playing" />
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      </>
    );

  // Only offered while progress is on; once off, it is switched back on in Settings.
  const setShowProgress = (v: boolean) =>
    void run(() => api<Mutation<Settings>>("/api/settings", { method: "PUT", json: { playing: { showProgress: v } } }), v ? "Progress is showing again." : "Progress is hidden. Turn it back on in Settings.");

  const props = { active, held, today, openId, setOpen, showProgress, enter: first, select: sel.select };
  const chosen = sorted.filter((i) => sel.ids.has(i.row.gameId));
  const picked = chosen.map((i) => ({ id: i.row.gameId, title: i.row.title }));
  const some = !!rows && rows.length > 0;
  const toggleSelect = () => {
    if (!sel.select.on) setOpen(null);
    sel.select.on ? sel.clear() : sel.setOn(true);
    setViewOpen(false);
  };
  const kindSeg = <KindSeg kind={kind} setKind={setKind} label="Show finishable or ongoing games" />;
  const layouts = (
    <LayoutSwitcher
      value={layout}
      onChange={(v) => {
        if (handheld) setScreens(false);
        setLayout(v);
      }}
      own={handheld ? { label: "Screens", icon: Monitor, on: screens, onPick: () => setScreens(true) } : undefined}
    />
  );
  const sorter = rows && rows.length > 1 ? (
    <label className="play-sort">
      <span>Sort</span>
      <Select className="sm" fit="min" aria-label="Sort" value={sort} onChange={(v) => setSort(v as PlaySort)} options={sortOptions(showProgress).map((s) => ({ value: s.value, label: s.label }))} />
    </label>
  ) : null;
  const selectButton = (
    <button type="button" className="btn" aria-pressed={sel.select.on} onClick={toggleSelect}>
      {sel.select.on ? "Done selecting" : "Select"}
    </button>
  );
  const timeLeft = showProgress ? <Switch label="Show time left" checked onChange={setShowProgress} /> : null;
  return (
    <>
      <PageHead title="Now playing" sub={sub} aside={<SyncAllButton />}>
        {!some ? null : small ? (
          // On a phone the view controls fold into one button, so the first game is at the top.
          <>
            <button type="button" className="btn" aria-haspopup="dialog" onClick={() => setViewOpen(true)}>
              <Icon icon={SlidersHorizontal} /> View
            </button>
            {sel.select.on ? selectButton : null}
          </>
        ) : (
          <>
            {kindSeg}
            {layouts}
            {sorter}
            {selectButton}
            {timeLeft}
          </>
        )}
        <AddGameButton status="playing" />
        <PickButton primary />
      </PageHead>
      {small && some ? (
        <Dialog
          open={viewOpen}
          onClose={() => setViewOpen(false)}
          title="View"
          footer={
            <button type="button" className="btn primary" onClick={() => setViewOpen(false)}>
              Done
            </button>
          }
        >
          <div className="pl-view">
            {kindSeg}
            {layouts}
            {sorter}
            {timeLeft}
            {selectButton}
          </div>
        </Dialog>
      ) : null}
      <PickRoute />
      {waiting.length ? (
        <div className="ph-list">
          <Suggestions today={today} only="start_playing" />
        </div>
      ) : null}
      {rows && rows.length === 0 ? (
        <div className="pn">
          <EmptyState
            art={<EmptyArt name="playing" />}
            title="Nothing on the go."
            action={
              nothingToPick ? (
                <button type="button" className="btn primary" onClick={() => openAddGame({ status: "playing" })}>
                  Add a game
                </button>
              ) : (
                <Link to="/backlog" className="btn primary">
                  Open the backlog
                </Link>
              )
            }
          >
            {nothingToPick ? "Add the game you're playing and it will show up here." : "Start a game from the backlog and it will show up here."}
          </EmptyState>
        </div>
      ) : ready && sorted.length === 0 ? (
        <div className="pn">
          <EmptyState
            title={kind === "ongoing" ? "No ongoing games on the go." : "No finishable games on the go."}
            action={
              <button type="button" className="btn" onClick={() => setKind("all")}>
                Show all games
              </button>
            }
          >
            Mark a game as ongoing in its details, or change the filter above.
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
          {!screens && active.length > 1 ? <ContinueHero items={active} today={today} showProgress={showProgress} /> : null}
          {screens ? (
            <Suspense fallback={<Skel h={360} r={18} />}>
              <PlayScreens {...props} />
            </Suspense>
          ) : layout === "panes" ? <PanesLayout {...props} /> : layout === "cards" ? <CardsLayout {...props} /> : <ListLayout {...props} />}
          {picked.length ? <PlayingBar games={picked} steamIds={chosen.filter((i) => i.game.steamAppId != null).map((i) => i.row.gameId)} onClear={sel.clear} onDone={sel.clear} /> : null}
        </>
      )}
    </>
  );
}
