import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { Gamepad2, MoreHorizontal, Moon, PanelLeftClose, PanelLeftOpen, Search, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { useGameDrawer } from "../router.tsx";
import { SECTIONS, hueVars, type Section } from "../lib/nav.ts";
import { useLookup, useStats } from "../lib/queries.ts";
import { setRail, toggleTheme, useRail, useTheme } from "../lib/theme.ts";
import { CommandPalette } from "./CommandPalette.tsx";
import { GameDrawer } from "./GameDrawer.tsx";
import { Toaster } from "./Toaster.tsx";
import { Icon } from "./ui.tsx";

/** Is the user typing somewhere (so global single-key shortcuts must not fire)? */
export const isTyping = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  return !!t?.closest("input, textarea, select, [contenteditable=true], dialog[open]");
};

function useCounts(): Partial<Record<Section["to"], number>> {
  const stats = useStats();
  const lookup = useLookup("Pending");
  const t = stats.data?.tiles;
  return {
    "/playing": t?.nowPlaying.value,
    "/backlog": t?.backlog.value,
    "/completed": t?.completedAllTime.value,
    "/lookup": lookup.data?.length || undefined,
  };
}

export function Shell() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const theme = useTheme();
  const rail = useRail();
  const counts = useCounts();
  const [palette, setPalette] = useState(false);
  const { gameId, close } = useGameDrawer();

  // Global keys: Ctrl/⌘K search, "/" search, "[" toggles the sidebar, 1–7 jump to sections (g-less, like the sheet tabs).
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
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const current = SECTIONS.find((s) => (s.to === "/" ? path === "/" || path === "" : path.startsWith(s.to)));
  useEffect(() => {
    const extra = path.startsWith("/wrapped") ? "Wrapped" : path.startsWith("/activity") ? "Activity log" : null;
    document.title = extra ? `${extra} · Game Tracker` : current && current.to !== "/" ? `${current.label} · Game Tracker` : "Game Tracker";
  }, [current, path]);

  return (
    <div className="app">
      <a href="#main" className="vh focus:not-sr-only">
        Skip to content
      </a>
      <div className="side-col">
        <aside className="side" aria-label="Sections">
          <Link to="/" className="brand" title="Game Tracker">
            <span className="logo">
              <Icon icon={Gamepad2} />
            </span>
            <span className="bt">Game Tracker</span>
          </Link>
          <button className="nv side-search" onClick={() => setPalette(true)} title={rail ? "Search (Ctrl K)" : undefined}>
            <Icon icon={Search} />
            <span className="lb">Search</span>
            <kbd>Ctrl K</kbd>
          </button>
          <nav>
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
                {counts[s.to] != null ? <span className="cnt">{counts[s.to]}</span> : null}
              </Link>
            ))}
          </nav>
          <div className="side-gap" />
          <div className="side-foot">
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
          <span className="logo">
            <Icon icon={Gamepad2} />
          </span>
          <span className="bt">Game Tracker</span>
        </Link>
        <button className="ibtn" aria-label="Search" onClick={() => setPalette(true)}>
          <Icon icon={Search} />
        </button>
        <button className="ibtn" aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"} onClick={toggleTheme}>
          <Icon icon={theme === "dark" ? Sun : Moon} />
        </button>
      </header>

      <main id="main" tabIndex={-1}>
        <Outlet />
      </main>

      <PhoneTabs current={current?.to} />
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
      {gameId != null ? <GameDrawer gameId={gameId} onClose={close} /> : null}
      <Toaster />
    </div>
  );
}

const PHONE_TABS: Section["to"][] = ["/", "/playing", "/backlog", "/completed"];

function PhoneTabs({ current }: { current?: Section["to"] }) {
  const [more, setMore] = useState(false);
  const extra = SECTIONS.filter((s) => !PHONE_TABS.includes(s.to));
  const inMore = current != null && !PHONE_TABS.includes(current);
  return (
    <nav className="tabbar" aria-label="Sections">
      {SECTIONS.filter((s) => PHONE_TABS.includes(s.to)).map((s) => (
        <Link key={s.to} to={s.to} className="tb" style={hueVars(s.hue)} aria-current={current === s.to ? "page" : undefined}>
          <Icon icon={s.icon} />
          {s.short}
        </Link>
      ))}
      <button className="tb" style={{ ...hueVars("neutral"), border: 0, background: "none" }} aria-current={inMore ? "page" : undefined} aria-expanded={more} onClick={() => setMore((m) => !m)}>
        <Icon icon={MoreHorizontal} />
        More
      </button>
      {more ? (
        <div className="menu" style={{ bottom: 68, right: 8, top: "auto", left: "auto", position: "fixed" }} role="menu">
          {extra.map((s) => (
            <Link key={s.to} to={s.to} className="opt" role="menuitem" style={hueVars(s.hue)} onClick={() => setMore(false)}>
              <Icon icon={s.icon} style={{ color: "var(--h)" }} />
              {s.label}
            </Link>
          ))}
        </div>
      ) : null}
    </nav>
  );
}
