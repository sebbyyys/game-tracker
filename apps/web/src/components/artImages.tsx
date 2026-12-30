import { useCallback, useState } from "react";
import type { ArtFocus } from "@gt/core";
import { focusOf, focusStyle, type ArtCandidate, type PickableArt } from "../lib/art.ts";
import { artRetry, useArtRetry } from "../lib/artRetry.ts";

export interface ArtImagesOptions {
  alt?: string;
  lazy?: boolean;
  /** Class of the picture; "on" is added once it has loaded. */
  className?: string;
  /** Class of an uncertain picture (Steam's tall cover) instead. */
  softClass?: string;
  /** With "Show whole image", the class of the blurred copy behind it; without one, there is no copy. */
  backdrop?: string;
  width?: number;
  height?: number;
  focusAs?: ArtFocus;
}

/**
 * The picture of one box, from the candidates of `pickArt`: one that fails gives way to the next (and is asked for again,
 * lib/artRetry.ts), an uncertain one arrives over the one below it, and your framing for it is applied. `images` is null
 * when none of them works.
 * `focusAs` shows one given framing instead of the saved one (the Adjust previews).
 */
export function useArtImages(game: PickableArt, list: ArtCandidate[], { alt = "", lazy = true, className = "", softClass, backdrop, width, height, focusAs }: ArtImagesOptions = {}) {
  const retry = useArtRetry(list.map((c) => c.src));
  const [sizes, setSizes] = useState<Record<string, { w: number; h: number }>>({});
  const note = useCallback((src: string, img: HTMLImageElement) => {
    artRetry.loaded(src);
    setSizes((s) => (s[src] ? s : { ...s, [src]: { w: img.naturalWidth, h: img.naturalHeight } }));
  }, []);

  const live = list.filter((c) => !retry.failed(c.src));
  const pic = live[0] ?? null;
  const under = pic?.soft && !sizes[pic.src] ? (live.find((c) => !c.soft) ?? null) : null;
  const top = under ?? pic;
  const focusFor = (c: ArtCandidate) => {
    if (focusAs) return focusAs;
    const size = sizes[c.src];
    const slot = c.slot ?? (size ? (size.w > size.h * 1.2 ? "banner" : "cover") : null);
    return slot ? focusOf(game, slot) : null;
  };

  const images = pic ? (
    <>
      {backdrop && top && focusFor(top)?.fit === "whole" ? <img className={backdrop} src={top.src} alt="" decoding="async" /> : null}
      {[under, pic].map((c) =>
        c ? (
          <img
            key={c.src}
            // An image that finished before React attached onLoad never fires it.
            ref={(el) => {
              if (el?.complete && el.naturalWidth > 0) note(c.src, el);
            }}
            className={`${(c.soft && softClass) || className}${sizes[c.src] ? " on" : ""}`.trim() || undefined}
            src={c.src}
            style={focusStyle(focusFor(c))}
            alt={c === top ? alt : ""}
            width={width}
            height={height}
            loading={lazy ? "lazy" : undefined}
            decoding="async"
            onLoad={(e) => note(c.src, e.currentTarget)}
            onError={() => retry.fail(c.src)}
          />
        ) : null,
      )}
    </>
  ) : null;

  /** `top` is the picture on screen right now (under an uncertain one that hasn't arrived yet). */
  return { images, pic, size: pic ? (sizes[pic.src] ?? null) : null, top, topSize: top ? (sizes[top.src] ?? null) : null };
}
