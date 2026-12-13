import { useCallback, useState, type CSSProperties } from "react";
import { artUrl, hasArt, initials, titleHue } from "../../lib/art.ts";
import { hueVars } from "../../lib/nav.ts";
import type { Game } from "../../lib/types.ts";

/** An <img> that fades in once loaded and reports a failure instead of showing a broken icon. */
function ArtImg({ src, alt, className, onError }: { src: string; alt: string; className: string; onError: () => void }) {
  const [on, setOn] = useState(false);
  // An image that finished before React attached the handler never fires onLoad.
  const ref = useCallback((el: HTMLImageElement | null) => {
    if (el?.complete && el.naturalWidth > 0) setOn(true);
  }, []);
  return <img ref={ref} className={`${className}${on ? " on" : ""}`} src={src} alt={alt} loading="eager" decoding="async" onLoad={() => setOn(true)} onError={onError} />;
}

const hueStyle = (title: string): CSSProperties => hueVars(titleHue(title));

/** The wide banner at the top of the drawer. Decorative, so the image has an empty alt. */
export function ArtBanner({ game, lookingUp }: { game: Game; lookingUp: boolean }) {
  const [failed, setFailed] = useState<string | null>(null);
  const kind = hasArt(game, "hero") ? "hero" : hasArt(game, "header") ? "header" : null;
  const src = kind ? artUrl(game, kind) : null;
  const showImg = src != null && failed !== src;
  return (
    <div className={`dwa-banner${showImg ? "" : lookingUp ? " dwa-shim" : " dwa-none"}`} style={showImg || lookingUp ? undefined : hueStyle(game.title)} data-art={showImg ? kind : lookingUp ? "loading" : "none"}>
      {showImg ? <ArtImg key={src} src={src} alt="" className={`dwa-img${kind === "header" ? " blur" : ""}`} onError={() => setFailed(src)} /> : null}
      <div className="dwa-fade" />
    </div>
  );
}

/** The 460:215 store capsule, or initials on the title's colour when there is none. */
export function ArtCapsule({ game, lookingUp }: { game: Game; lookingUp: boolean }) {
  const [failed, setFailed] = useState<string | null>(null);
  const src = hasArt(game, "header") ? artUrl(game, "header") : null;
  const showImg = src != null && failed !== src;
  if (showImg)
    return (
      <div className="dwa-cap">
        <ArtImg key={src} src={src} alt={`${game.title} cover art`} className="dwa-img" onError={() => setFailed(src)} />
      </div>
    );
  if (lookingUp) return <div className="dwa-cap dwa-shim" aria-hidden="true" />;
  return (
    <div className="dwa-cap dwa-none" style={hueStyle(game.title)} aria-hidden="true">
      <span>{initials(game.title)}</span>
    </div>
  );
}
