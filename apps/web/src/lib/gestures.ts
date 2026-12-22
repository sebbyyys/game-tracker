/** The numbers and decisions behind the phone's touch gestures (sheet drag, swipe rows), kept apart from the DOM so they can be tested. */

export const EDGE_PX = 24;
const SLOP_PX = 10;
/** A sideways drag has to be this much wider than it is tall. */
const CLEAR = 1.5;
/** px per millisecond past which letting go counts as a flick. */
const FLICK = 0.5;
/** A flick also has to have gone this far. */
const FLICK_MIN_PX = 24;

/** A touch that starts this close to the side of the screen belongs to the phone's Back gesture. */
export const nearEdge = (x: number, width: number) => x < EDGE_PX || x > width - EDGE_PX;

/** "x" once a drag is clearly sideways, "y" once it isn't, null while the finger has barely moved. */
export function dragAxis(dx: number, dy: number): "x" | "y" | null {
  if (Math.hypot(dx, dy) < SLOP_PX) return null;
  return Math.abs(dx) > Math.abs(dy) * CLEAR ? "x" : "y";
}

/** A finger's position at a time: [milliseconds, px]. */
export type Sample = [t: number, p: number];

/** Speed over the last 100 ms, so a finger that stopped before lifting is not a flick. */
export function speedOf(samples: readonly Sample[], now: number): number {
  const recent = samples.filter(([t]) => now - t <= 100);
  const a = recent[0];
  const b = recent[recent.length - 1];
  return a && b && b[0] > a[0] ? (b[1] - a[1]) / (b[0] - a[0]) : 0;
}

/* The sheet. */

export type Detent = "full" | "half";
/** The half height as a share of the window. drawer.css has the same figure. */
export const HALF = 0.58;
/** How far a slow pull has to go before the sheet moves to the other height. */
const PULL = 72;
/** This far under the half height, the sheet closes. */
const CLOSE = 96;

/** Where a released sheet goes. `visible` is its height on screen now; `speed` is px per ms, downwards positive. */
export function settleSheet(from: Detent, visible: number, speed: number, full: number, half: number): Detent | "close" {
  const moved = (from === "full" ? full : half) - visible;
  if (visible < half - CLOSE) return "close";
  if (Math.abs(moved) > FLICK_MIN_PX && speed > FLICK) return visible > half ? "half" : "close";
  if (Math.abs(moved) > FLICK_MIN_PX && speed < -FLICK) return visible > half ? "full" : "half";
  if (from === "full") return moved > PULL ? "half" : "full";
  return moved < -PULL ? "full" : "half";
}

/* Swipe rows. "start" is the action uncovered by swiping right, "end" by swiping left. */

export const ACTION_W = 96;
export type SwipeSide = "start" | "end";

/** How far the row sits from its place for a drag of `px`: nowhere on a side with no action, and stiff past the action's width. */
export function swipeOffset(px: number, has: Record<SwipeSide, boolean>): number {
  if (!(px > 0 ? has.start : has.end)) return 0;
  const a = Math.abs(px);
  return Math.sign(px) * (a <= ACTION_W ? a : ACTION_W + (a - ACTION_W) * 0.2);
}

/** Which action stays uncovered when the finger lifts. */
export function swipeRest(offset: number, speed: number): SwipeSide | null {
  if (!offset) return null;
  const opening = Math.sign(offset) * speed;
  const stays = opening < -FLICK ? false : (opening > FLICK && Math.abs(offset) > FLICK_MIN_PX) || Math.abs(offset) > ACTION_W / 2;
  return stays ? (offset > 0 ? "start" : "end") : null;
}
