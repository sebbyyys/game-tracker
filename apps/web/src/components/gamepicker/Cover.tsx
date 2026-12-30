import { useCallback, useState, type CSSProperties } from "react";
import { initials, steamPicUrl, titleHue } from "../../lib/art.ts";
import { BASE } from "../../lib/api.ts";
import { artRetry, useArtRetry } from "../../lib/artRetry.ts";
import { hueVars } from "../../lib/nav.ts";

type Pic = { src: string; kind: "cover" | "header" };

/**
 * Same-origin pictures for a candidate, best first, all fetched by the server: an IGDB cover; for a Steam game the
 * portrait capsule, then the landscape header (the Cover moves down the list when one fails to load).
 */
export function coverSources(c: { coverImageId: string | null; steamAppId: number | null; wikiPageId?: number | null }): Pic[] {
  const out: Pic[] = [];
  if (c.coverImageId) out.push({ src: `${BASE}/api/igdb/cover/${encodeURIComponent(c.coverImageId)}`, kind: "cover" });
  for (const kind of c.steamAppId ? (["cover", "header"] as const) : []) {
    const src = steamPicUrl(c.steamAppId!, kind);
    if (src) out.push({ src, kind });
  }
  if (c.wikiPageId) out.push({ src: `${BASE}/api/gameinfo/wiki-cover/${c.wikiPageId}`, kind: "cover" });
  return out;
}

/** The first picture to try. */
export function coverSrc(c: { coverImageId: string | null; steamAppId: number | null; wikiPageId?: number | null }): Pic | null {
  return coverSources(c)[0] ?? null;
}

/**
 * A game picture that keeps its box while loading; falls back to initials on a tint from the title. A landscape picture
 * in the portrait box sits centred on a blurred, dimmed copy of itself, so there are no empty bars.
 */
export function Cover({ title, coverImageId, steamAppId, wikiPageId = null, size = "md", className = "" }: { title: string; coverImageId: string | null; steamAppId: number | null; wikiPageId?: number | null; size?: "sm" | "md" | "lg"; className?: string }) {
  const pics = coverSources({ coverImageId, steamAppId, wikiPageId });
  const retry = useArtRetry(pics.map((p) => p.src));
  const [loaded, setLoaded] = useState<string | null>(null);
  const [wide, setWide] = useState<string | null>(null);
  const pic = pics.find((p) => !retry.failed(p.src)) ?? null;
  const done = useCallback(
    (img: HTMLImageElement, src: string) => {
      artRetry.loaded(src);
      if (img.naturalWidth > img.naturalHeight) setWide(src);
      setLoaded(src);
    },
    [],
  );
  const ref = useCallback(
    (el: HTMLImageElement | null) => {
      if (el?.complete && el.naturalWidth > 0 && pic) done(el, pic.src);
    },
    [pic, done],
  );
  const isWide = pic != null && (wide === pic.src || pic.kind === "header");
  return (
    <span className={`gp-cover ${size} ${className}`} style={hueVars(titleHue(title)) as CSSProperties} data-kind={pic ? pic.kind : "none"} data-wide={isWide ? "" : undefined}>
      {pic ? (
        <>
          {isWide ? <img key={`b-${pic.src}`} className={`bg${loaded === pic.src ? " on" : ""}`} src={pic.src} alt="" aria-hidden="true" decoding="async" /> : null}
          <img
            ref={ref}
            key={pic.src}
            className={loaded === pic.src ? "on" : undefined}
            src={pic.src}
            alt=""
            loading="lazy"
            decoding="async"
            onLoad={(e) => done(e.currentTarget, pic.src)}
            onError={() => retry.fail(pic.src)}
          />
        </>
      ) : (
        <span className="gi" aria-hidden="true">
          {initials(title)}
        </span>
      )}
    </span>
  );
}
