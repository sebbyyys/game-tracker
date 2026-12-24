/**
 * The app's own icons as components that go wherever a lucide icon goes (`<Icon icon={StartIcon} />`, nav.ts, menus).
 * Each look draws them its own way (lib/looks.ts `icons`; the drawings are in art.ts) and changing look redraws them at once.
 * Colours and sizes are in styles/own-icons.css. They ignore strokeWidth.
 */
import { forwardRef } from "react";
import type { LucideIcon, LucideProps } from "lucide-react";
import { lookOf } from "../../lib/looks.ts";
import { useStyle } from "../../lib/theme.ts";
import { DUO, LINE, SOLID, TILES, type IconName, type Part } from "./art.ts";
import { tileFit, tilePaths } from "./fit.ts";
import "../../styles/own-icons.css";

const DRAWINGS = { line: LINE, duo: DUO, solid: SOLID };
/** Outlined body first, so fills and accents paint over it. */
const ORDER: readonly Part[] = ["c", "a", "b", "d"];
const tiles = new Map<IconName, ReturnType<typeof tilePaths>>();

function tilesOf(name: IconName) {
  let t = tiles.get(name);
  if (!t) tiles.set(name, (t = tilePaths(TILES[name])));
  return t;
}

/** `data-small` is what `<Icon small />` sends: a stylesheet shows this one under 16px. */
type Props = LucideProps & { "data-small"?: boolean };

function ownIcon(name: IconName): LucideIcon {
  return forwardRef<SVGSVGElement, Props>(function OwnIcon({ size, className = "", style, strokeWidth: _w, absoluteStrokeWidth: _a, children, "data-small": small, ...rest }, ref) {
    const look = lookOf(useStyle()).icons;
    const px = typeof style?.width === "number" ? style.width : typeof size === "number" ? size : undefined;
    const fit = look === "tiles" ? tileFit(px, small) : null;
    const draw = fit === "solid" ? "solid" : look;
    const blocks = draw === "tiles";
    const d = blocks ? tilesOf(name) : DRAWINGS[draw][name];
    const parts: readonly string[] = blocks ? ["a", "b", "e"] : ORDER;
    return (
      <svg
        ref={ref}
        width={size ?? 24}
        height={size ?? 24}
        viewBox={blocks ? "0 0 9 9" : "0 0 24 24"}
        className={`${className} own own-${draw}`}
        style={fit && fit !== "solid" && px != null ? { ...style, width: fit.size, height: fit.size, margin: fit.margin } : style}
        focusable="false"
        aria-hidden={rest["aria-label"] ? undefined : true}
        {...rest}
      >
        {parts.map((p) => {
          const path = (d as Record<string, string | undefined>)[p];
          return path ? <path key={p} className={p} d={path} /> : null;
        })}
        {children}
      </svg>
    );
  });
}

export const DashboardIcon = ownIcon("dashboard");
export const PlayingIcon = ownIcon("playing");
export const CalendarIcon = ownIcon("calendar");
export const BacklogIcon = ownIcon("backlog");
export const WishlistIcon = ownIcon("wishlist");
export const CompletedIcon = ownIcon("completed");
export const ListsIcon = ownIcon("lists");
export const AchievementsIcon = ownIcon("achievements");
export const SettingsIcon = ownIcon("settings");
export const TimeIcon = ownIcon("time");
export const StartIcon = ownIcon("start");
export const PauseIcon = ownIcon("pause");
export const DropIcon = ownIcon("drop");
export const AgainIcon = ownIcon("again");
export const PickIcon = ownIcon("pick");
export const RareIcon = ownIcon("rare");
export const PinIcon = ownIcon("pin");
export const AlertIcon = ownIcon("alert");
export const ActivityIcon = ownIcon("activity");
