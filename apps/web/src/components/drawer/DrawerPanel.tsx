import { AppWindow, Banknote, BookOpen, MoreHorizontal, PanelRight, Pencil, Plus, Target, Trash2, Undo2 } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type KeyboardEvent } from "react";
import { ApiError } from "../../lib/api.ts";
import { actions, continuedText, useRunAction } from "../../lib/actions.ts";
import { artLookingUp, artUrl } from "../../lib/art.ts";
import { useArtRetry } from "../../lib/artRetry.ts";
import { lookOf } from "../../lib/looks.ts";
import { STATUS_HUE, STATUS_LABEL } from "../../lib/nav.ts";
import { storyAction } from "../../lib/story.ts";
import { setOpenIn } from "../../lib/openGames.ts";
import { useBacklog, useCompleted, useEnrich, useGame, usePlaying } from "../../lib/queries.ts";
import { useSteamReady } from "../../lib/steam-sync.ts";
import { useStyle } from "../../lib/theme.ts";
import { useTimer, useTimerActions } from "../../lib/time.ts";
import { usePhone } from "../../lib/use-media.ts";
import "../../styles/drawer-body.css";
import { AddTime } from "../actions/AddTime.tsx";
import { LogTimeDialog } from "../actions/LogTimeDialog.tsx";
import { MarkCompleteDialog } from "../actions/MarkCompleteDialog.tsx";
import { StoryDialog } from "../actions/StoryDialog.tsx";
import { PriceDialog } from "../price/PriceDialog.tsx";
import { AddToListDialog } from "../lists/AddToList.tsx";
import { StartAndLogDialog } from "../actions/StartAndLogDialog.tsx";
import { StartPlayingDialog } from "../actions/StartPlayingDialog.tsx";
import { clearEditIntent, useEditIntent, type EditorSection } from "../editor/store.ts";
import { GameArt } from "../GameArt.tsx";
import { Menu, MenuOpt } from "../Menu.tsx";
import { Icon, Pill, Skeleton } from "../ui.tsx";
import { useArtAccent } from "./accent.ts";
import { GamePlayHint } from "../PlayHint.tsx";
import { OverviewTab } from "./OverviewTab.tsx";
import type { DrawerData } from "./shared.tsx";
import { CloseBtn, DrawerSkeleton } from "./Skeleton.tsx";
import { PlatformLabel } from "../platforms/PlatformIcon.tsx";
import { TimerButton } from "../time/TimerButton.tsx";
import { ago } from "../achievements/sync.tsx";
import { SyncGameButton } from "../steam/SyncSteam.tsx";
import { AgainIcon, CompletedIcon, DropIcon, ListsIcon, PauseIcon, StartIcon, TimeIcon } from "../icons/OwnIcon.tsx";

type TabProps = { d: DrawerData };
type RunsProps = TabProps & { addNote: boolean; onNoteOpened: () => void };
type HistoryProps = TabProps & { playTime: boolean; onPlayTimeOpened: () => void };
// Everything but Overview loads on demand, so opening a game only pays for the tab you look at.
const loaders = {
  edit: () => import("../editor/GameEditor.tsx").then((m) => ({ default: m.GameEditor as ComponentType<EditProps> })),
  runs: () => import("./RunsTab.tsx").then((m) => ({ default: m.RunsTab as ComponentType<RunsProps> })),
  history: () => import("./HistoryTab.tsx").then((m) => ({ default: m.HistoryTab as ComponentType<HistoryProps> })),
  calendar: () => import("../calendar/GameCalendar.tsx").then((m) => ({ default: m.GameCalendar as ComponentType<TabProps> })),
  achievements: () => import("./AchievementsTab.tsx").then((m) => ({ default: m.AchievementsTab as ComponentType<TabProps> })),
};
const LazyTabs = { runs: lazy(loaders.runs), history: lazy(loaders.history), calendar: lazy(loaders.calendar), achievements: lazy(loaders.achievements) };
const LazyEdit = lazy(loaders.edit);
type EditProps = { d: DrawerData; section: EditorSection | null; nonce?: number; onOpenAchievements: () => void };

const TABS = [
  ["overview", "Overview"],
  ["edit", "Edit"],
  ["runs", "Runs"],
  ["history", "Play history"],
  ["calendar", "Calendar"],
  ["achievements", "Achievements"],
] as const;
type TabId = (typeof TABS)[number][0];
/** Shorter labels for phones, where all the tabs share one screen width. The full label stays the tab's accessible name. */
const SHORT: Partial<Record<TabId, string>> = { history: "History" };

/** The drawer's body: hero, actions, tabs. Loaded on demand by GameDrawer. */
export default function DrawerPanel({ gameId, onClose, titleId, mid }: { gameId: number; onClose: () => void; titleId: string; mid: boolean }) {
  const [tab, setTab] = useState<TabId>("overview");
  const phone = usePhone();
  const enrich = useEnrich();
  const game = useGame(gameId, enrich.data?.enabled === true && !enrich.data.paused);
  const backlog = useBacklog();
  const playing = usePlaying();
  const completed = useCompleted();

  // "Add note" (a row menu, or Overview) opens the Runs tab with the form ready, once.
  const [noteAsked, setNoteAsked] = useState(false);
  const noteOpened = useCallback(() => setNoteAsked(false), []);
  const addNote = () => {
    setNoteAsked(true);
    setTab("runs");
  };

  // Overview's "All play history" opens the Play history tab on Play time, once, whichever view is remembered.
  const [playTimeAsked, setPlayTimeAsked] = useState(false);
  const playTimeOpened = useCallback(() => setPlayTimeAsked(false), []);
  const openTab = (to: "history" | "achievements") => {
    if (to === "history") setPlayTimeAsked(true);
    setTab(to);
  };

  // Reset to Overview when another game is opened.
  useEffect(() => {
    setTab("overview");
    setNoteAsked(false);
    setPlayTimeAsked(false);
  }, [gameId]);

  // An "Edit" button elsewhere (Now playing, the editor links) asks for the Edit tab at a section.
  const intent = useEditIntent(gameId);
  const [editAt, setEditAt] = useState<{ section: EditorSection | null; n: number }>({ section: null, n: 0 });
  useEffect(() => {
    if (!intent) return;
    if (intent.section === "achievements") setTab("achievements");
    else if (intent.section === "runs") setTab("runs");
    else if (intent.section === "note") addNote();
    else {
      setEditAt({ section: intent.section, n: intent.n });
      setTab("edit");
    }
    clearEditIntent();
  }, [intent]);
  const editSection = (section: EditorSection) => {
    setEditAt((a) => ({ section, n: a.n + 1 }));
    setTab("edit");
  };

  const data: DrawerData | null = useMemo(() => {
    const detail = game.data;
    if (!detail) return null;
    const id = detail.game.id;
    const p = playing.data?.rows.find((r) => r.game.id === id) ?? null;
    const compRows = (completed.data?.rows ?? []).filter((r) => r.game.id === id);
    const latest = [...detail.completions].sort((a, b) => b.completedOn.localeCompare(a.completedOn) || b.id - a.id)[0] ?? null;
    const c = compRows.find((r) => r.completion?.id === latest?.id) ?? compRows[0] ?? null;
    const bRow = backlog.data?.rows.find((r) => r.game.id === id)?.row ?? null;
    return {
      detail,
      game: detail.game,
      today: backlog.data?.today ?? playing.data?.today ?? completed.data?.today ?? new Date().toISOString().slice(0, 10),
      backlog: bRow,
      pickTies: bRow?.pickRank == null ? 1 : (backlog.data?.rows.filter((r) => r.row.pickRank === bRow.pickRank).length ?? 1),
      playing: p ? { playthrough: p.playthrough, row: p.row } : null,
      completed: c ? { completion: c.completion, row: c.row } : null,
      active: detail.playthroughs.find((x) => x.active) ?? null,
      latest,
      achievements: detail.achievements,
    };
  }, [game.data, backlog.data, playing.data, completed.data]);

  const gone = game.error instanceof ApiError && game.error.status === 404;
  const viewsLoading = backlog.isLoading || playing.isLoading || completed.isLoading;

  const onTabKey = (e: KeyboardEvent) => {
    const i = TABS.findIndex(([id]) => id === tab);
    const n = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : null;
    if (n == null) return;
    e.preventDefault();
    const next = TABS[(n + TABS.length) % TABS.length]![0];
    setTab(next);
    document.getElementById(`dwt-${next}`)?.focus();
  };
  // If the strip is ever wider than the drawer (large text), keep the chosen tab in view. Phones fit all the tabs.
  useEffect(() => {
    document.getElementById(`dwt-${tab}`)?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [tab]);

  if (gone)
    return (
      <div className="dw-gone">
        <h2 id={titleId}>This game was deleted.</h2>
        <p>It may have been removed in another tab or by an undo. Nothing else is affected.</p>
        <button className="btn primary" onClick={onClose}>
          Close
        </button>
      </div>
    );
  if (!data)
    return game.isError ? (
      <div className="dw-gone">
        <h2 id={titleId}>Couldn't load this game.</h2>
        <p role="alert">{(game.error as Error).message}</p>
        <button className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    ) : (
      <DrawerSkeleton titleId={titleId} onClose={onClose} />
    );

  const g = data.game;
  const hasArt = g.artKinds.length > 0;
  // Under the hero; on phones it is a bar at the foot of the sheet, in thumb reach.
  const actionRow = <Actions d={data} onClose={onClose} onEdit={editSection} />;
  // Overview, Edit, Runs and Play history take more than the data, so they are written out below.
  const Tab = tab === "overview" || tab === "edit" || tab === "runs" || tab === "history" ? null : LazyTabs[tab];
  return (
    <ArtScope game={g}>
      <div className="dw-scroll">
        <div className={`dw-hero${hasArt ? " has-art" : ""}`}>
          <GameArt game={g} variant="hero" fadeTo="var(--panel)" alt={`${g.title} cover art`} />
          <div className="dw-hd">
            <h2 id={titleId} className={g.title.length > 48 ? "dw-title long" : "dw-title"}>
              {g.title}
            </h2>
            <Meta d={data} />
          </div>
          <LayoutSwitch mid={mid} />
          <SyncGameButton game={g} syncedAt={g.achievementsSyncedAt} />
        </div>
        <GamePlayHint gameId={g.id} />
        {phone ? null : actionRow}
        <div className="dw-roof" aria-hidden="true" />
        <div className="dw-tabs" role="tablist" aria-label="Game details" onKeyDown={onTabKey}>
          {TABS.map(([id, label]) => (
            <button
              key={id}
              id={`dwt-${id}`}
              role="tab"
              type="button"
              aria-selected={tab === id}
              aria-controls={`dwp-${id}`}
              aria-label={SHORT[id] ? label : undefined}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => setTab(id)}
              onPointerEnter={id === "overview" ? undefined : () => void loaders[id]()}
            >
              {SHORT[id] ? (
                <>
                  <span className="dw-long">{label}</span>
                  <span className="dw-short">{SHORT[id]}</span>
                </>
              ) : (
                label
              )}
              {id === "achievements" && data.achievements.length ? <span className="ct2">{data.achievements.length}</span> : null}
            </button>
          ))}
        </div>
        <div className="dw-body">
          <Backdrop game={g} />
          <div className="dw-pane" role="tabpanel" id={`dwp-${tab}`} aria-labelledby={`dwt-${tab}`} tabIndex={0} aria-busy={viewsLoading} key={tab}>
            {tab === "edit" ? (
              <Suspense fallback={<Skeleton rows={5} height={40} />}>
                <LazyEdit d={data} section={editAt.section} nonce={editAt.n} onOpenAchievements={() => setTab("achievements")} />
              </Suspense>
            ) : tab === "runs" ? (
              <Suspense fallback={<Skeleton rows={5} height={40} />}>
                <LazyTabs.runs d={data} addNote={noteAsked} onNoteOpened={noteOpened} />
              </Suspense>
            ) : tab === "history" ? (
              <Suspense fallback={<Skeleton rows={5} height={40} />}>
                <LazyTabs.history d={data} playTime={playTimeAsked} onPlayTimeOpened={playTimeOpened} />
              </Suspense>
            ) : Tab ? (
              <Suspense fallback={<Skeleton rows={5} height={40} />}>
                <Tab d={data} />
              </Suspense>
            ) : (
              <OverviewTab d={data} mid={mid} onTab={openTab} onAddNote={addNote} />
            )}
          </div>
        </div>
      </div>
      {phone ? actionRow : null}
      <CloseBtn onClose={onClose} />
    </ArtScope>
  );
}

/** Moves the open game between the side and the middle, and remembers it for this look. Phones keep the bottom sheet. */
function LayoutSwitch({ mid }: { mid: boolean }) {
  const style = useStyle();
  if (usePhone()) return null;
  const label = mid ? "Open at the side" : "Open in the middle";
  return (
    <button type="button" className="ibtn2 dw-swap" aria-label={label} title={label} onClick={() => setOpenIn(style, mid ? "side" : "middle")}>
      <Icon icon={mid ? PanelRight : AppWindow} />
    </button>
  );
}

/** Sets the art-derived accent for everything inside. */
function ArtScope({ game, children }: { game: DrawerData["game"]; children: React.ReactNode }) {
  const accent = useArtAccent(game);
  return (
    <div className="dw-panel" style={accent}>
      {children}
    </div>
  );
}

/** Atmosphere: one faint, blurred copy of the art that fades in under the tabs. It is painted once and does not animate. */
function Backdrop({ game }: { game: DrawerData["game"] }) {
  const kind = game.artKinds.includes("hero") ? "hero" : game.artKinds.includes("header") ? "header" : null;
  const src = kind ? artUrl(game, kind) : null;
  const retry = useArtRetry(src ? [src] : []);
  const failed = src != null && retry.failed(src);
  // A background has no error event of its own, so a picture of the same address says whether it arrived.
  useEffect(() => {
    if (!src || failed) return;
    const img = new Image();
    img.onerror = () => retry.fail(src);
    img.src = src;
    return () => {
      img.onerror = null;
    };
  }, [src, failed, retry]);
  return src && !failed ? <div className="dw-bg" aria-hidden="true" style={{ backgroundImage: `url(${src})` }} /> : null;
}

function Meta({ d }: { d: DrawerData }) {
  const g = d.game;
  const meta = [g.type, g.platform, g.releaseYear].filter((x) => x != null && x !== "");
  const { ready: steam } = useSteamReady();
  return (
    <div className="dw-meta">
      <Pill hue={STATUS_HUE[g.status]}>{STATUS_LABEL[g.status]}</Pill>
      {meta.map((m, i) => (
        <span key={i}>{m === g.platform ? <PlatformLabel name={g.platform} /> : m}</span>
      ))}
      {!g.owned ? <span className="mk">Wishlist</span> : null}
      {artLookingUp(g) && g.artKinds.length === 0 ? <span className="dw-note">Looking for art…</span> : null}
      {steam && g.steamAppId != null && g.achievementsSyncedAt ? <span className="dw-note">Steam synced {ago(g.achievementsSyncedAt)}</span> : null}
    </div>
  );
}

/** The primary action for the game's status, then the secondary ones. */
function Actions({ d, onClose, onEdit }: { d: DrawerData; onClose: () => void; onEdit: (s: EditorSection) => void }) {
  const g = d.game;
  const { run } = useRunAction();
  const [dlg, setDlg] = useState<"start" | "complete" | "story" | "log" | "startlog" | "lists" | "price" | null>(null);
  const phone = usePhone();
  const [more, setMore] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const play = d.playing?.playthrough ?? d.active;
  // Looks without quick-add buttons keep the timer in the More menu; a running one stays in view so it can be stopped.
  const { quickAdd } = lookOf(useStyle());
  const timer = useTimer();
  const { start } = useTimerActions();
  const timeable = g.status !== "completed" && g.owned;
  const timerHere = timeable && (quickAdd || timer?.gameId === g.id);
  const logButton = (what: "log" | "startlog") => (
    <button type="button" className="btn dw-log" onClick={() => setDlg(what)}>
      <Icon icon={Plus} />
      Log time
    </button>
  );
  return (
    <div className={phone ? "dw-actions dw-bar" : "dw-actions"}>
      {g.status === "backlog" ? (
        <button className="btn primary" onClick={() => setDlg("start")}>
          <Icon icon={StartIcon} small />
          Start playing
        </button>
      ) : null}
      {g.status === "backlog" && g.owned ? logButton("startlog") : null}
      {timerHere ? <TimerButton gameId={g.id} title={g.title} className="btn dw-timer" /> : null}
      {g.status === "playing" && play ? (
        <>
          <button className="btn primary" onClick={() => setDlg("complete")}>
            <Icon icon={CompletedIcon} small />
            Mark complete
          </button>
          {phone ? null : (
            <button className="btn" onClick={() => setDlg("story")}>
              <Icon icon={BookOpen} />
              {storyAction(play)}
            </button>
          )}
          {phone ? logButton("log") : <AddTime playthroughId={play.id} title={g.title} compact />}
        </>
      ) : null}
      {g.status === "completed" ? (
        <button className="btn primary" onClick={() => setDlg("start")}>
          <Icon icon={AgainIcon} small />
          Play again
        </button>
      ) : null}
      {g.status === "completed" && d.latest && !d.latest.hundredPercent ? (
        <button type="button" className="btn" onClick={() => void run(() => actions.continue100(g.id), continuedText(g.title, d.detail.waitingTime))}>
          <Icon icon={Target} />
          Continue for 100%
        </button>
      ) : null}
      <button ref={moreRef} type="button" className="btn ml-auto" aria-haspopup="menu" aria-expanded={more} onClick={() => setMore((m) => !m)}>
        <Icon icon={MoreHorizontal} />
        More
      </button>
      <Menu anchor={moreRef.current} open={more} onClose={() => setMore(false)} label="More actions" align="end">
        <MenuOpt
          onSelect={() => {
            setMore(false);
            onEdit(g.status === "playing" ? "play" : "game");
          }}
        >
          <Icon icon={Pencil} /> {g.status === "playing" ? "Edit play details" : "Edit game"}
        </MenuOpt>
        <MenuOpt
          onSelect={() => {
            setMore(false);
            setDlg("lists");
          }}
        >
          <Icon icon={ListsIcon} /> Add to list
        </MenuOpt>
        {g.owned || g.paidMinor !== null ? (
          <MenuOpt
            onSelect={() => {
              setMore(false);
              setDlg("price");
            }}
          >
            <Icon icon={Banknote} /> Price paid…
          </MenuOpt>
        ) : null}
        {timeable && !timerHere ? (
          <MenuOpt
            onSelect={() => {
              setMore(false);
              void start(g.id, g.title);
            }}
          >
            <Icon icon={TimeIcon} /> Start timer
          </MenuOpt>
        ) : null}
        {g.status === "playing" && play ? (
          <>
            {phone ? (
              <MenuOpt
                onSelect={() => {
                  setMore(false);
                  setDlg("story");
                }}
              >
                <Icon icon={BookOpen} /> {storyAction(play)}
              </MenuOpt>
            ) : null}
            <MenuOpt
              onSelect={() => {
                setMore(false);
                void run(() => actions.toBacklog(g.id), `${g.title} moved back to the backlog.`);
              }}
            >
              <Icon icon={Undo2} /> Move to backlog
            </MenuOpt>
            <MenuOpt
              onSelect={() => {
                setMore(false);
                void run(() => actions.endRun(g.id, "shelved"), `${g.title} shelved. Start it again to continue the run.`);
              }}
            >
              <Icon icon={PauseIcon} /> Shelve run
            </MenuOpt>
            <MenuOpt
              onSelect={() => {
                setMore(false);
                void run(() => actions.endRun(g.id, "dropped"), `${g.title} dropped. Start it again to continue the run.`);
              }}
            >
              <Icon icon={DropIcon} /> Drop run
            </MenuOpt>
          </>
        ) : null}
        <MenuOpt
          onSelect={() => {
            setMore(false);
            void run(() => actions.deleteGame(g.id), `${g.title} deleted.`).then((r) => r && onClose());
          }}
        >
          <Icon icon={Trash2} /> Delete game
        </MenuOpt>
      </Menu>
      {dlg === "start" ? <StartPlayingDialog game={g} onClose={() => setDlg(null)} /> : null}
      {dlg === "log" && play ? <LogTimeDialog playthroughId={play.id} title={g.title} onClose={() => setDlg(null)} /> : null}
      {dlg === "startlog" ? <StartAndLogDialog game={g} onClose={() => setDlg(null)} /> : null}
      {dlg === "lists" ? <AddToListDialog games={[g]} onClose={() => setDlg(null)} /> : null}
      {dlg === "price" ? <PriceDialog game={g} onClose={() => setDlg(null)} /> : null}
      {dlg === "complete" ? <MarkCompleteDialog game={g} playthrough={play} playedMin={d.playing?.row.playedMin} today={d.today} onClose={() => setDlg(null)} /> : null}
      {dlg === "story" && play ? <StoryDialog game={g} playthrough={play} today={d.today} onClose={() => setDlg(null)} /> : null}
    </div>
  );
}
