import { Check } from "lucide-react";
import { useEffect, useRef, type CSSProperties } from "react";
import { LOOKS, type Style } from "../../lib/looks.ts";
import { lookVars, type LookPrefs } from "../../lib/lookColours.ts";
import { CALM_HUE, readRoom, roomVars } from "../../lib/room.ts";
import { setStyle, useContrast, useLookPrefs, type Theme } from "../../lib/theme.ts";
import { Icon } from "../ui.tsx";
import { LookPreview, useMine } from "./LookPreview.tsx";

type Preview = Record<"page" | "side" | "panel" | "text" | "muted" | "key" | "bar" | "edge", string>;

/** The handful of colours a preview card needs: the look's own stylesheet values, with your picks on top. */
function preview(look: Style, theme: Theme, prefs: LookPrefs): Preview {
  const dark = theme === "dark";
  if (look === "classic")
    return dark
      ? { page: "#0B0B0B", side: "#0B0B0B", panel: "#171717", text: "#FFFFFF", muted: "#9E9E9E", key: "#FFFFFF", bar: "#53B1FD", edge: "#2E2E2E" }
      : { page: "#F4F2EE", side: "#EFECE7", panel: "#FEFCFA", text: "#1D1A17", muted: "#5F5A54", key: "#1D1A17", bar: "#0C5ECD", edge: "#D9D5CE" };
  if (look === "midnight") {
    const v = lookVars(look, prefs, theme);
    const page = v["--page"] ?? (dark ? "#050507" : "#F2F2F8");
    return {
      page,
      side: v["--side"] ?? (dark ? "#0B0B0E" : "#F9F9FD"),
      panel: v["--panel"] ?? (dark ? "#0F0F13" : "#FCFCFE"),
      text: dark ? "#ECECF1" : "#15151C",
      muted: dark ? "#8E8E9B" : "#5E5E6C",
      key: v["--acc-fill"] ?? "#6D5EF0",
      bar: v["--acc"] ?? (dark ? "#8B7CF6" : "#6D5EF0"),
      edge: dark ? "#2A2A33" : "#D3D3DF",
    };
  }
  if (look === "lamplight") {
    const v = prefs.mode === "own" ? lookVars(look, prefs, theme) : (readRoom()?.v[theme] ?? roomVars(CALM_HUE, theme));
    return { page: v["--room"]!, side: v["--room"]!, panel: v["--sleeve"]!, text: v["--room-ink"]!, muted: v["--room-ink3"]!, key: v["--solid"]!, bar: v["--lamp"]!, edge: v["--room-line"]! };
  }
  const v = lookVars(look, prefs, theme);
  return {
    page: v["--shell"] ?? (dark ? "#11292D" : "#D7DED7"),
    side: v["--shell-2"] ?? (dark ? "#0D2125" : "#CDD6CE"),
    panel: v["--plate"] ?? (dark ? "#163338" : "#E5EAE3"),
    text: v["--ink"] ?? (dark ? "#F0F5EA" : "#10282C"),
    muted: v["--ink-3"] ?? (dark ? "#9DBAB5" : "#3C5659"),
    key: v["--coral"] ?? "#FF7D5C",
    bar: dark ? "#79C9F5" : "#126A94",
    edge: v["--key-side"] ?? (dark ? "#061518" : "#98A89D"),
  };
}

/**
 * On a phone the cards are one row you swipe: keep the chosen one in the middle of it. Only the row is scrolled, never
 * the page.
 */
function useChosenInView(style: Style) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = row.current;
    if (!box) return;
    const show = () => {
      const card = box.querySelector<HTMLElement>("input:checked")?.parentElement;
      if (card) box.scrollLeft = card.offsetLeft - (box.clientWidth - card.offsetWidth) / 2;
    };
    show();
    // The row has no width while its Settings topic is hidden, and changes it when the phone turns.
    const watch = typeof ResizeObserver === "function" ? new ResizeObserver(show) : null;
    watch?.observe(box);
    return () => watch?.disconnect();
  }, [style]);
  return row;
}

/**
 * Four cards, each with a small picture of your own dashboard in that look (plain shapes until the games have loaded).
 * Native radios, so the arrow keys move between them.
 */
export function LookPicker({ style, theme }: { style: Style; theme: Theme }) {
  const prefs: Record<Style, LookPrefs> = { classic: useLookPrefs("classic"), midnight: useLookPrefs("midnight"), lamplight: useLookPrefs("lamplight"), handheld: useLookPrefs("handheld") };
  const mine = useMine();
  useContrast(); // drawn again when the contrast changes
  const high = document.documentElement.dataset.contrast === "more";
  const row = useChosenInView(style);
  return (
    <div ref={row} className="lp" role="radiogroup" aria-label="Style">
      {LOOKS.map((l) => (
        <label key={l.id} className="lp-card">
          <input type="radio" name="gt-look" value={l.id} checked={style === l.id} onChange={() => setStyle(l.id)} aria-labelledby={`lp-${l.id}-n`} aria-describedby={`lp-${l.id}-d`} />
          {mine ? (
            <span className="lv-shot" aria-hidden="true">
              <LookPreview look={l.id} theme={theme} high={high} prefs={prefs[l.id]} mine={mine} />
            </span>
          ) : (
            <span className={`lp-pv lp-${l.id}`} style={Object.fromEntries(Object.entries(preview(l.id, theme, prefs[l.id])).map(([k, v]) => [`--pv-${k}`, v])) as CSSProperties} aria-hidden="true">
              <span className="lp-side">
                <i />
                <i />
                <i />
              </span>
              <span className="lp-main">
                <i className="lp-h" />
                <span className="lp-panel">
                  <i className="lp-line" />
                  <i className="lp-bar" />
                  <i className="lp-key" />
                </span>
              </span>
            </span>
          )}
          <span className="lp-t">
            <b id={`lp-${l.id}-n`}>{l.label}</b>
            <span id={`lp-${l.id}-d`}>{l.description}</span>
          </span>
          <span className="lp-on" aria-hidden="true">
            <Icon icon={Check} />
          </span>
        </label>
      ))}
    </div>
  );
}
