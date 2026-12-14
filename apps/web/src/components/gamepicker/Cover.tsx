import { useCallback, useState, type CSSProperties } from "react";
import { initials, titleHue } from "../../lib/art.ts";
import { BASE } from "../../lib/api.ts";
import { hueVars } from "../../lib/nav.ts";

/** Same-origin picture for a candidate: an IGDB cover, else the Steam header, both fetched by the server. */
export function coverSrc(c: { coverImageId: string | null; steamAppId: number | null }): { src: string; kind: "cover" | "header" } | null {
  if (c.coverImageId) return { src: `${BASE}/api/igdb/cover/${encodeURIComponent(c.coverImageId)}`, kind: "cover" };
  if (c.steamAppId) return { src: `${BASE}/api/gameinfo/steam-header/${c.steamAppId}`, kind: "header" };
  return null;
}

/** A game picture that keeps its box while loading; falls back to initials on a tint from the title. */
export function Cover({ title, coverImageId, steamAppId, size = "md", className = "" }: { title: string; coverImageId: string | null; steamAppId: number | null; size?: "sm" | "md" | "lg"; className?: string }) {
  const pic = coverSrc({ coverImageId, steamAppId });
  const [failed, setFailed] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const ref = useCallback(
    (el: HTMLImageElement | null) => {
      if (el?.complete && el.naturalWidth > 0) setLoaded(pic?.src ?? null);
    },
    [pic?.src],
  );
  const show = pic != null && failed !== pic.src;
  return (
    <span className={`gp-cover ${size} ${className}`} style={hueVars(titleHue(title)) as CSSProperties} data-kind={show ? pic.kind : "none"}>
      {show ? (
        <img ref={ref} key={pic.src} className={loaded === pic.src ? "on" : undefined} src={pic.src} alt="" loading="lazy" decoding="async" onLoad={() => setLoaded(pic.src)} onError={() => setFailed(pic.src)} />
      ) : (
        <span className="gi" aria-hidden="true">
          {initials(title)}
        </span>
      )}
    </span>
  );
}
