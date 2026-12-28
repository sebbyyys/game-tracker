import { Link } from "@tanstack/react-router";
import { ChevronDown, Eye, Monitor } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { playingSummary } from "@gt/core";
import { Switch } from "../components/playing/fields.tsx";
import { LayoutSwitcher, useOpenParam, usePlayLayout, type PlayLayout } from "../components/playing/layoutBits.tsx";
import { useFirstVisit } from "../components/playing/motion.tsx";
import { readHint, withSteamPlayed, sortOptions, sortPlaying, usePlaySort, writeHint, type PlaySort } from "../components/playing/order.ts";
import { ContinueHero, useHero } from "../components/playing/ContinueHero.tsx";
import { CardsLayout, ListLayout, PanesLayout, SoloEditor } from "../components/playing/PlayLayouts.tsx";
import { ViewMenu } from "../components/playing/ViewMenu.tsx";
import { PlayingBar } from "../components/playing/PlayingBar.tsx";
import { usePlaySelect } from "../components/playing/select.tsx";
import { type PlayingItem, useShowProgress } from "../components/playing/parts.tsx";
import { PickButton, PickRoute } from "../components/pick/PickRoute.tsx";
import { KindSeg } from "../components/backlog/OngoingBits.tsx";
import { usePinCleanup, usePinned } from "../lib/pin.ts";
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
 * List shows one game big at the top and the others under it, so each game appears once. The pinned game comes first.
 * The open editor is kept in the URL (`?open=<playthroughId>`). Games on hold sit last, dimmed, and stay out of the time-left total.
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
  const pinned = usePinned();
  const all = useMemo(() => [...active, ...held], [active, held]);
  const top = useHero(all, openId);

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

  const list = !screens && layout === "list";
  // Picking several shows every game in the list, so none is left out.
  const hero = list && !sel.select.on ? top.hero : undefined;
  const pinFirst = (items: PlayingItem[]) => [...items.filter((i) => i.row.gameId === pinned), ...items.filter((i) => i.row.gameId !== pinned)];
  const below = (items: PlayingItem[]) => items.filter((i) => i.row.gameId !== hero?.row.gameId);
  const soloOpen = !!hero && openId === hero.row.playthroughId;
  // The top card stays put while its editor is open. Closing hands focus back to its More button.
  const closeSolo = () => {
    setOpen(null);
    document.querySelector<HTMLElement>(".hero .pl-actmore")?.focus();
  };
  const toggleSolo = () => {
    if (!hero) return;
    top.keep();
    setOpen(soloOpen ? null : hero.row.playthroughId);
  };
  // Moving a game to the top closes its editor in the list below.
  const toTop = (gameId: number, move: (id: number) => void) => {
    if (soloOpen || all.some((i) => i.row.gameId === gameId && i.row.playthroughId === openId)) setOpen(null);
    move(gameId);
  };
  const props = {
    active: list ? (hero ? below(active) : active) : pinFirst(active),
    held: list ? (hero ? below(held) : held) : pinFirst(held),
    today,
    openId,
    setOpen,
    showProgress,
    enter: first,
    select: sel.select,
    pinned,
    onShow: hero ? (id: number) => toTop(id, top.show) : undefined,
    onKeep: hero ? top.keep : undefined,
  };
  const chosen = sorted.filter((i) => sel.ids.has(i.row.gameId));
  const picked = chosen.map((i) => ({ id: i.row.gameId, title: i.row.title }));
  const some = !!rows && rows.length > 0;
  const toggleSelect = () => {
    if (!sel.select.on) setOpen(null);
    sel.select.on ? sel.clear() : sel.setOn(true);
    setViewOpen(false);
  };
  const kindSeg = <KindSeg kind={kind} setKind={setKind} label="Show finishable or ongoing games" />;
  const pickLayout = (v: PlayLayout) => {
    if (handheld) setScreens(false);
    setLayout(v);
  };
  const own = handheld ? { label: "Screens", icon: Monitor, on: screens, onPick: () => setScreens(true) } : undefined;
  const sorts = rows && rows.length > 1 ? sortOptions(showProgress) : [];
  const selectButton = (
    <button type="button" className="btn" aria-pressed={sel.select.on} onClick={toggleSelect}>
      {sel.select.on ? "Done selecting" : "Select"}
    </button>
  );
  return (
    <>
      <PageHead title="Now playing" sub={sub} aside={small ? <SyncAllButton /> : undefined}>
        {!some ? null : small ? (
          // On a phone the view controls fold into one button, so the first game is at the top.
          <button type="button" className="btn pl-viewbtn" aria-haspopup="dialog" title="View" onClick={() => setViewOpen(true)}>
            <Icon icon={Eye} />
            <span className="pl-viewword">View <Icon icon={ChevronDown} /></span>
          </button>
        ) : (
          <>
            {kindSeg}
            <ViewMenu layout={layout} onLayout={pickLayout} own={own} sort={sort} sorts={sorts} onSort={(v) => setSort(v as PlaySort)} timeLeft={showProgress} onHideTimeLeft={() => setShowProgress(false)} selecting={sel.select.on} onSelect={toggleSelect} />
            {sel.select.on ? selectButton : null}
          </>
        )}
        {small ? null : <SyncAllButton />}
        <AddGameButton status="playing" />
        <PickButton primary />
        {/* On a phone "Done selecting" takes a row of its own, under the three. */}
        {small && some && sel.select.on ? selectButton : null}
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
            <LayoutSwitcher value={layout} onChange={pickLayout} own={own} />
            {sorts.length ? (
              <label className="play-sort">
                <span>Sort</span>
                <Select className="sm" fit="min" aria-label="Sort" value={sort} onChange={(v) => setSort(v as PlaySort)} options={sorts.map((s) => ({ value: s.value, label: s.label }))} />
              </label>
            ) : null}
            {showProgress ? <Switch label="Show time left" checked onChange={setShowProgress} /> : null}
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
          {hero ? <ContinueHero items={all} item={hero} today={today} showProgress={showProgress} focusReq={top.focusReq} onGo={(id) => toTop(id, top.set)} quick={{ open: soloOpen, toggle: toggleSolo }} /> : null}
          {/* The game on top has no row, so its quick editor (More, or ?open= in the address) goes under the card. */}
          {soloOpen ? <SoloEditor key={openId} item={hero} today={today} onClose={closeSolo} /> : null}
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
