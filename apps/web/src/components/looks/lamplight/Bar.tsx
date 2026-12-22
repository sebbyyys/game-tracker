/**
 * The bar along the bottom of Lamplight: the current game, how far it is, Log time and change game; the clock while a
 * timer runs. It stays away while the hero's own buttons are on screen. On a phone it sits above the five tabs.
 */
import { ArrowLeftRight, Clock, RefreshCw, Square, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { formatDuration } from "@gt/core";
import { clock, useElapsedSec, useTimer, useTimerActions } from "../../../lib/time.ts";
import { usePhone } from "../../../lib/use-media.ts";
import { useGameDrawer } from "../../../router.tsx";
import { LogTimeDialog } from "../../actions/LogTimeDialog.tsx";
import { useGameSwitch } from "../../dashboard/useGameSwitch.ts";
import { GameArt } from "../../GameArt.tsx";
import { Menu, MenuOpt } from "../../Menu.tsx";
import { Icon } from "../../ui.tsx";
import { useHeroActs } from "./heroActs.ts";
import { useSynced } from "./synced.ts";
import "./bar.css";

/** True while the hero's buttons are on screen. */
function useHeroInView(phone: boolean): boolean {
  const el = useHeroActs();
  // Away until known, so the bar doesn't flash up while the dashboard is still loading.
  const [inView, setInView] = useState(true);
  useEffect(() => {
    if (!el) {
      const t = setTimeout(() => setInView(false), 400);
      return () => clearTimeout(t);
    }
    const watch = new IntersectionObserver(([e]) => setInView(e!.isIntersecting), { rootMargin: phone ? "0px 0px -150px 0px" : "0px 0px -40px 0px" });
    watch.observe(el);
    return () => watch.disconnect();
  }, [el, phone]);
  return inView;
}

/** Marks <html> while the bar is there, so the page keeps room under it (bar.css). */
function useRootClass(name: string, on: boolean) {
  useEffect(() => {
    if (!on) return;
    document.documentElement.classList.add(name);
    return () => document.documentElement.classList.remove(name);
  }, [name, on]);
}

export default function Bar() {
  const { day, hero, choices, choose } = useGameSwitch(""); // the day comes with the data
  const timer = useTimer();
  const { stop, discard } = useTimerActions();
  const sec = useElapsedSec(timer?.startedAt ?? null);
  const phone = usePhone();
  const drawer = useGameDrawer();
  const inView = useHeroInView(phone);
  const [logging, setLogging] = useState<{ id: number; title: string } | null>(null);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [picking, setPicking] = useState(false);
  const close = useCallback(() => setPicking(false), []);
  const [sure, setSure] = useState(false);
  useEffect(() => {
    if (!sure) return;
    const t = setTimeout(() => setSure(false), 5000);
    return () => clearTimeout(t);
  }, [sure]);

  // A running timer's game comes first, whether or not it is the dashboard's.
  const item = timer ? choices.find((c) => c.row.gameId === timer.gameId) : hero;
  const synced = useSynced(item);
  const gameId = timer?.gameId ?? item?.row.gameId;
  const title = timer?.title ?? item?.row.title;
  const there = gameId != null && !!day;
  const away = !timer && inView;
  useRootClass("has-lamp-bar", there);
  useRootClass("lamp-bar-timer", there && !!timer);
  if (!there) return null;

  const r = item?.row;
  const open = !item?.game.ongoing && r?.targetMin ? r.targetMin : null;
  const pct = r && open ? Math.min(100, Math.round((r.playedMin / open) * 100)) : null;
  const sub = timer ? "Timer running" : !r ? "" : open && r.playedMin < open ? `${formatDuration(open - r.playedMin)} left` : `${formatDuration(r.playedMin)} played`;

  return (
    <section className={`ll-bar${away ? " is-away" : ""}${timer ? " running" : ""}`} aria-label="Current game">
      <button type="button" className="ll-bar-game" onClick={() => drawer.open(gameId)}>
        {item ? <GameArt game={item.game} variant="card" /> : null}
        <span className="ll-bar-name">
          <b title={title}>{title}</b>
          <small>{sub}</small>
        </span>
      </button>
      {timer ? (
        <p className="ll-bar-mid">
          <span className="ll-pulse" aria-hidden="true" />
          <span className="ll-clock" role="timer" aria-label={`Timer for ${timer.title}`}>{clock(sec)}</span>
        </p>
      ) : pct != null ? (
        <div className="ll-bar-mid">
          <div className="ll-meter" role="progressbar" aria-label={`Progress, ${title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><i style={{ width: `${pct}%` }} /></div>
          <p className="ll-meter-text"><span>{formatDuration(r!.playedMin)} played</span><span>{pct}% of {formatDuration(open!)}</span></p>
        </div>
      ) : (
        <p className="ll-bar-mid" />
      )}
      <div className="ll-bar-acts">
        {timer ? (
          <>
            <button type="button" className="btn ll-discard" aria-label={sure ? "Really discard the timer?" : "Discard the timer"} onClick={() => (sure ? (setSure(false), void discard()) : setSure(true))} onBlur={() => setSure(false)}>
              {phone && !sure ? <Icon icon={X} /> : sure ? "Really discard?" : "Discard"}
            </button>
            <button type="button" className="btn primary" aria-label="Stop and save" onClick={() => void stop()}>
              <Icon icon={Square} /> {phone ? "Save" : "Stop and save"}
            </button>
          </>
        ) : (
          <>
            {synced ? (
              <span className="ll-bar-synced" title="Synced from Steam"><Icon icon={RefreshCw} size={15} /> <span>Synced from Steam</span></span>
            ) : (
              <button type="button" className="btn primary" onClick={() => setLogging({ id: item!.playthrough.id, title: item!.row.title })}>
                <Icon icon={Clock} /> Log time
              </button>
            )}
            {choices.length > 1 ? (
              <button ref={setAnchor} type="button" className="btn ll-bar-switch" aria-label="Change game" title="Change game" aria-haspopup="menu" aria-expanded={picking} onClick={() => setPicking((p) => !p)}>
                <Icon icon={ArrowLeftRight} />
              </button>
            ) : null}
            <Menu anchor={anchor} open={picking} onClose={close} label="Change game" align="end">
              {choices.map((c) => (
                <MenuOpt key={c.row.gameId} checked={c.row.gameId === gameId} onSelect={() => (choose(c.row.gameId), setPicking(false))}>
                  {c.row.title}
                </MenuOpt>
              ))}
            </Menu>
          </>
        )}
      </div>
      {logging ? <LogTimeDialog playthroughId={logging.id} title={logging.title} onClose={() => setLogging(null)} /> : null}
    </section>
  );
}
