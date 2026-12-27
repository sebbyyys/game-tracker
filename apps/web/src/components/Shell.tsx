import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { Megaphone, MoreHorizontal, Moon, PanelLeftClose, PanelLeftOpen, Search, Sparkles, Sun } from "lucide-react";
import { pluralize } from "@gt/core";
import { Avatar } from "./Avatar.tsx";
import { BrandMark } from "./BrandMark.tsx";
import { Fragment, useEffect, useState, type CSSProperties } from "react";
import { useGameDrawer } from "../router.tsx";
import { SECTIONS, hueVars, type Section } from "../lib/nav.ts";
import { useCounts, useCurrentUser } from "../lib/queries.ts";
import { setRail, toggleTheme, useRail, useStyle, useTheme } from "../lib/theme.ts";
import { CommandPalette, prefetchPaletteGames } from "./CommandPalette.tsx";
import { ContextMenuHost } from "./contextmenu/ContextMenu.tsx";
import { AddGameHost } from "./editor/AddGameHost.tsx";
import { GameDrawer } from "./GameDrawer.tsx";
import { GlobalShortcuts } from "./GlobalShortcuts.tsx";
import { Menu } from "./Menu.tsx";
import { NotificationBell } from "./NotificationBell.tsx";
import { PlayHintCard } from "./PlayHint.tsx";
import { usePlayHints } from "../lib/play-hints.ts";
import { useWhatsNewUnread } from "../lib/whatsNew.ts";
import { TimerChip } from "./time/TimerButton.tsx";
import { LogLaunch, PhoneAdd } from "./PhoneAdd.tsx";
import { RoomLight } from "./RoomLight.tsx";
import { ShortcutsOverlay } from "./ShortcutsOverlay.tsx";
import { ShareHost } from "./share/ShareHost.tsx";
import { SoundHost } from "./SoundHost.tsx";
import { Toaster } from "./Toaster.tsx";
import "../styles/profile.css";
import "../styles/contrast.css";
import { Icon } from "./ui.tsx";
import { ActivityIcon } from "./icons/OwnIcon.tsx";

/** Is the user typing somewhere (so global single-key shortcuts must not fire)? */
export const isTyping = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  return !!t?.closest("input, textarea, select, [contenteditable=true], dialog[open]");
};

/** Sidebar numbers from the tiny /api/counts endpoint. */
function useNavCounts(): Partial<Record<Section["to"], number>> {
  const c = useCounts().data;
  return { "/playing": c?.playing, "/backlog": c ? c.backlog - c.wishlist : undefined, "/wishlist": c?.wishlist, "/completed": c?.completed };
}

/**
 * Text cut off with an ellipsis (a long title in a narrow column, or anything at a larger zoom) gets its full text as a
 * tooltip the first time the pointer is over it, so no truncated text is ever unreadable. Elements with their own title keep it.
 */
function useEllipsisTitles() {
  useEffect(() => {
    const over = (e: MouseEvent) => {
      for (let el = e.target as HTMLElement | null, i = 0; el && el !== document.body && i < 4; el = el.parentElement, i++) {
        if (el.hasAttribute("title") || el.querySelector("[title]")) return;
        if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow === "ellipsis") {
          const t = el.textContent?.trim();
          if (t) el.setAttribute("title", t);
          return;
        }
      }
    };
    document.addEventListener("mouseover", over, { passive: true });
    return () => document.removeEventListener("mouseover", over);
  }, []);
}

export function Shell() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const theme = useTheme();
  const style = useStyle();
  const rail = useRail();
  const counts = useNavCounts();
  const me = useCurrentUser();
  useEllipsisTitles();
  const [palette, setPalette] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const { gameId, close } = useGameDrawer();
  // A dot on Now playing: something you've been playing isn't there yet.
  const waiting = usePlayHints().length > 0;
  // The latest update hasn't been read on this device.
  const unread = useWhatsNewUnread();

  // Global keys: Ctrl/⌘K search, "/" search, "[" toggles the sidebar, "?" lists the shortcuts. n, l, t and g-then-a-letter are in GlobalShortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
        return;
      }
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "/") {
        e.preventDefault();
        setPalette(true);
      } else if (e.key === "[") {
        setRail(!document.documentElement.classList.contains("rail"));
      } else if (e.key === "?") {
        e.preventDefault();
        setShortcuts(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const current = SECTIONS.find((s) => (s.to === "/" ? path === "/" || path === "" : path.startsWith(s.to)));
  useEffect(() => {
    const extra = path.startsWith("/wrapped") ? "Wrapped" : path.startsWith("/activity") ? "Activity log" : path.startsWith("/lookup") ? "Lookup" : path.startsWith("/data-check") ? "Check my data" : path.startsWith("/whats-new") ? "What's new" : null;
    document.title = extra ? `${extra} · Game Tracker` : current && current.to !== "/" ? `${current.label} · Game Tracker` : "Game Tracker";
  }, [current, path]);

  // The indicator slides to the active item; on pages outside the nav (Wrapped, Activity) it fades out where it was.
  const [navIndex, setNavIndex] = useState(() => Math.max(0, SECTIONS.findIndex((s) => s === current)));
  const activeIndex = current ? SECTIONS.indexOf(current) : -1;
  if (activeIndex >= 0 && activeIndex !== navIndex) setNavIndex(activeIndex);

  return (
    <div className="app">
      <a href="#main" className="vh focus:not-sr-only">
        Skip to content
      </a>
      <div className="side-col">
        <aside className="side" aria-label="Sections">
          <Link to="/" className="brand" title="Game Tracker">
            <BrandMark size={28} className="brand-mark" />
            <span className="bt">Game Tracker</span>
          </Link>
          <button className="nv side-search" onClick={() => setPalette(true)} onPointerEnter={prefetchPaletteGames} onFocus={prefetchPaletteGames} title={rail ? "Search (Ctrl K)" : undefined}>
            <Icon icon={Search} />
            <span className="lb">Search</span>
            <kbd>Ctrl K</kbd>
          </button>
          <nav>
            <span className="nv-ind" aria-hidden="true" data-off={current ? undefined : ""} style={{ "--ni": navIndex, "--ih": `var(--h-${SECTIONS[navIndex]!.hue})` } as CSSProperties} />
            {SECTIONS.map((s) => (
              <Link
                key={s.to}
                to={s.to}
                className="nv"
                style={hueVars(s.hue)}
                title={rail ? s.label : undefined}
                aria-current={current?.to === s.to ? "page" : undefined}
                activeOptions={{ exact: s.to === "/" }}
              >
                <Icon icon={s.icon} />
                <span className="lb">{s.label}</span>
                {counts[s.to] != null ? <span className="cnt" aria-label={pluralize(counts[s.to]!, "game")}>{counts[s.to]}</span> : null}
                {waiting && s.to === "/playing" ? <PlayDot /> : null}
              </Link>
            ))}
          </nav>
          <div className="side-gap" />
          <div className="side-foot">
            {unread ? (
              <Link to="/whats-new" className="nv" title={rail ? "What's new" : undefined}>
                <Icon icon={Megaphone} />
                <span className="lb">What's new</span>
                <NewDot />
              </Link>
            ) : null}
            {me ? (
              <Link to="/settings" hash="profile" className="nv side-user" title={rail ? `${me.displayName}: your profile` : "Your profile"} aria-label={`${me.displayName}, your profile`}>
                <Avatar user={me} size={24} />
                <span className="lb">{me.displayName}</span>
              </Link>
            ) : null}
            <TimerChip variant="side" />
            <NotificationBell variant="side" />
            <button className="nv" onClick={toggleTheme} title={rail ? "Switch theme" : undefined}>
              <Icon icon={theme === "dark" ? Sun : Moon} />
              <span className="lb">{theme === "dark" ? "Light mode" : "Dark mode"}</span>
            </button>
            <button className="nv" onClick={() => setRail(!rail)} aria-expanded={!rail} title={rail ? "Expand sidebar ([)" : undefined}>
              <Icon icon={rail ? PanelLeftOpen : PanelLeftClose} />
              <span className="lb">Collapse</span>
              <kbd>[</kbd>
            </button>
          </div>
        </aside>
      </div>

      {/* Phone: top bar + bottom tab bar */}
      <header className="mtop">
        <Link to="/" className="brand">
          <BrandMark size={26} className="brand-mark" />
          <span className="bt">Game Tracker</span>
        </Link>
        <TimerChip variant="top" />
        <NotificationBell variant="top" />
        {me ? (
          <Link to="/settings" hash="profile" className="ibtn me" aria-label={`${me.displayName}, your profile`}>
            <Avatar user={me} size={26} />
          </Link>
        ) : null}
        <button className="ibtn" aria-label="Search" onClick={() => setPalette(true)} onPointerDown={prefetchPaletteGames}>
          <Icon icon={Search} />
        </button>
        <button className="ibtn" aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"} onClick={toggleTheme}>
          <Icon icon={theme === "dark" ? Sun : Moon} />
        </button>
      </header>

      <main id="main" tabIndex={-1}>
        <Outlet />
      </main>

      <PlayHintCard path={path} gameOpen={gameId != null} />

      <PhoneTabs current={current?.to} waiting={waiting} unread={unread} />
      <CommandPalette open={palette} onClose={() => setPalette(false)} onShortcuts={() => setShortcuts(true)} />
      <ShortcutsOverlay open={shortcuts} onClose={() => setShortcuts(false)} />
      {gameId != null ? <GameDrawer gameId={gameId} onClose={close} /> : null}
      <AddGameHost />
      <GlobalShortcuts />
      <LogLaunch />
      <ContextMenuHost />
      <ShareHost />
      <SoundHost />
      {style === "lamplight" ? <RoomLight /> : null}
      <Toaster />
    </div>
  );
}

// With "Add" after Playing and "More" at the end these make five equal columns, so Add sits in the middle of the screen.
const PHONE_TABS: Section["to"][] = ["/", "/playing", "/backlog"];

const PlayDot = () => <span className="nv-dot" role="img" aria-label="Play time to add" />;
const NewDot = () => <span className="nv-dot" role="img" aria-label="New since your last visit" />;

function PhoneTabs({ current, waiting, unread }: { current?: Section["to"]; waiting: boolean; unread: boolean }) {
  const [more, setMore] = useState(false);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  // Everything else, with Completed first: it is the one used most.
  const extra = SECTIONS.filter((s) => !PHONE_TABS.includes(s.to)).sort((a, b) => Number(b.to === "/completed") - Number(a.to === "/completed"));
  const inMore = current != null && !PHONE_TABS.includes(current);
  return (
    <nav className="tabbar" aria-label="Sections">
      {SECTIONS.filter((s) => PHONE_TABS.includes(s.to)).map((s) => (
        <Fragment key={s.to}>
          <Link to={s.to} className="tb" style={hueVars(s.hue)} aria-current={current === s.to ? "page" : undefined}>
            <Icon icon={s.icon} />
            {s.short}
            {waiting && s.to === "/playing" ? <PlayDot /> : null}
          </Link>
          {s.to === "/playing" ? <PhoneAdd /> : null}
        </Fragment>
      ))}
      <button ref={setAnchor} className="tb" style={hueVars("neutral")} aria-current={inMore ? "page" : undefined} aria-expanded={more} aria-haspopup="menu" onClick={() => setMore((m) => !m)}>
        <Icon icon={MoreHorizontal} />
        More
        {unread ? <NewDot /> : null}
      </button>
      <Menu anchor={anchor} open={more} onClose={() => setMore(false)} label="More sections" align="end">
        {extra.map((s) => (
          <Link key={s.to} to={s.to} className="opt opt-sec" role="menuitem" style={hueVars(s.hue)} onClick={() => setMore(false)}>
            <Icon icon={s.icon} />
            {s.label}
          </Link>
        ))}
        <Link to="/wrapped" className="opt" role="menuitem" onClick={() => setMore(false)}>
          <Icon icon={Sparkles} />
          Wrapped
        </Link>
        <Link to="/activity" className="opt" role="menuitem" onClick={() => setMore(false)}>
          <Icon icon={ActivityIcon} />
          Activity log
        </Link>
        <Link to="/whats-new" className="opt" role="menuitem" onClick={() => setMore(false)}>
          <Icon icon={Megaphone} />
          What's new
          {unread ? <NewDot /> : null}
        </Link>
      </Menu>
    </nav>
  );
}
