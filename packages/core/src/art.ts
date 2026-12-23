/**
 * A game's pictures sit in two slots: a cover (tall) and a banner (wide). This is the one place that says which picture
 * a spot uses; the server's art route and the web app both follow it.
 */

export type ArtSlot = "cover" | "banner";
export type ArtSpot = "tall" | "wide";
export type ArtShape = "tall" | "wide";
/** Your own picture in a slot, or a fetched one (Steam, IGDB, ...) of that shape. */
export type ArtSource = "cover" | "banner" | "fetched-tall" | "fetched-wide";

/** Wider than this (width / height) is a banner. */
export const BANNER_RATIO = 1.2;
export const shapeOf = (width: number, height: number): ArtShape => (height > 0 && width / height > BANNER_RATIO ? "wide" : "tall");
export const slotForShape = (shape: ArtShape): ArtSlot => (shape === "wide" ? "banner" : "cover");

/** Where a picture is held when a spot crops it: a point in percent, an extra zoom, and fill the spot or show it all. */
export interface ArtFocus {
  x: number;
  y: number;
  zoom: number;
  fit: "fill" | "whole";
}
export const DEFAULT_FOCUS: ArtFocus = { x: 50, y: 50, zoom: 1, fit: "fill" };
export const isDefaultFocus = (f: ArtFocus) => f.x === 50 && f.y === 50 && f.zoom === 1 && f.fit === "fill";

/** A stored or received focus, or null (= the default framing) when it is missing or not valid. */
export function parseFocus(v: unknown): ArtFocus | null {
  if (!v || typeof v !== "object") return null;
  const { x, y, zoom, fit } = v as Partial<Record<keyof ArtFocus, unknown>>;
  const within = (n: unknown, lo: number, hi: number): n is number => typeof n === "number" && Number.isFinite(n) && n >= lo && n <= hi;
  if (!within(x, 0, 100) || !within(y, 0, 100) || !within(zoom, 1, 2) || (fit !== "fill" && fit !== "whole")) return null;
  return { x, y, zoom, fit };
}

/** What a game carries about its pictures when there is an own picture or a focus to apply. */
export interface ArtPrefs {
  /** You have your own picture in the slot. */
  cover: boolean;
  banner: boolean;
  coverFocus: ArtFocus | null;
  bannerFocus: ArtFocus | null;
  /** Shapes of the fetched art still on file. Only filled when there is an own picture (else see artKinds). */
  fetched: ArtShape[];
}

export interface ArtHave {
  cover: boolean;
  banner: boolean;
  fetchedTall: boolean;
  fetchedWide: boolean;
}

const ORDER: Record<ArtSpot, readonly ArtSource[]> = {
  tall: ["cover", "fetched-tall", "banner", "fetched-wide"],
  wide: ["banner", "fetched-wide", "cover", "fetched-tall"],
};

/** The pictures to try in a spot, best first: your own of that shape, fetched art of that shape, then the other shape. */
export function artOrder(spot: ArtSpot, have: ArtHave): ArtSource[] {
  const ok: Record<ArtSource, boolean> = { cover: have.cover, banner: have.banner, "fetched-tall": have.fetchedTall, "fetched-wide": have.fetchedWide };
  return ORDER[spot].filter((s) => ok[s]);
}
