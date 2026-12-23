import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { DEFAULT_FOCUS, isDefaultFocus, shapeOf, slotForShape, type ArtFocus, type ArtSlot } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { focusOf, type ArtCandidate } from "../../lib/art.ts";
import type { Game } from "../../lib/types.ts";
import { useArtImages } from "../artImages.tsx";
import { Dialog } from "../Dialog.tsx";
import "../../styles/artslots.css";

const clamp = (n: number) => Math.min(100, Math.max(0, Math.round(n)));
const ARROWS: Record<string, readonly [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** How one picture sits in a tall and a wide frame. */
function Frame({ game, list, focus, shape }: { game: Game; list: ArtCandidate[]; focus: ArtFocus; shape: "tall" | "wide" }) {
  const art = useArtImages(game, list, { backdrop: "art-bg", focusAs: focus, lazy: false });
  return (
    <figure className={`adj-frame ${shape}`}>
      <span className="art-box">{art.images}</span>
      <figcaption>{shape === "tall" ? "In tall spots" : "In wide spots"}</figcaption>
    </figure>
  );
}

/**
 * Where a picture is held when a spot crops it: tap or drag on the whole picture (or use the arrow keys), zoom up to 2x,
 * or show all of it. Saved to the slot the picture belongs to; `list` are the candidates of the card it was opened from.
 */
function Body({ open, game, slot, list, onClose }: { open: boolean; game: Game; slot: ArtSlot; list: ArtCandidate[]; onClose: () => void }) {
  const { run, busy } = useRunAction();
  const found = useArtImages(game, list, { lazy: false });
  const [draft, setDraft] = useState<ArtFocus | null>(null);
  const [size, setSize] = useState<{ src: string; w: number; h: number } | null>(null);
  const src = found.top?.src ?? null;
  const shown = size && size.src === src ? size : null;
  const saveSlot: ArtSlot = found.top?.slot ?? (shown ? slotForShape(shapeOf(shown.w, shown.h)) : slot);
  const saved = focusOf(game, saveSlot) ?? DEFAULT_FOCUS;
  const value = draft ?? saved;
  const set = (patch: Partial<ArtFocus>) => setDraft({ ...value, ...patch });
  const whole = value.fit === "whole";

  const point = (e: PointerEvent<HTMLButtonElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    set({ x: clamp(((e.clientX - box.left) / box.width) * 100), y: clamp(((e.clientY - box.top) / box.height) * 100) });
  };
  const keys = (e: KeyboardEvent) => {
    const move = ARROWS[e.key];
    if (!move) return;
    e.preventDefault();
    const step = e.shiftKey ? 10 : 2;
    set({ x: clamp(value.x + move[0] * step), y: clamp(value.y + move[1] * step) });
  };
  const save = async () => {
    if (busy) return;
    if (draft) {
      const done = await run(() => actions.updateGame(game.id, { [`${saveSlot}Focus`]: isDefaultFocus(draft) ? null : draft }), `Picture position for ${game.title} saved.`);
      if (!done) return;
    }
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={slot === "cover" ? "Adjust cover" : "Adjust banner"}
      sub="Tap or drag to choose the part that must stay in view."
      width={520}
      onSubmit={() => void save()}
      footer={
        <>
          <button type="button" className="btn ghost adj-reset" onClick={() => setDraft(DEFAULT_FOCUS)}>
            Reset
          </button>
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            Save position
          </button>
        </>
      }
    >
      <div hidden>{found.images}</div>
      {src ? (
        <div className="adj-pick-row">
          <button
            type="button"
            className="adj-pick"
            data-autofocus
            disabled={whole}
            aria-label={`Focus point, ${value.x}% across and ${value.y}% down. Arrow keys move it.`}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              point(e);
            }}
            onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && point(e)}
            onKeyDown={keys}
          >
            <img src={src} alt="" draggable={false} onLoad={(e) => setSize({ src, w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
            {whole ? null : <span className="adj-dot" style={{ left: `${value.x}%`, top: `${value.y}%` }} aria-hidden="true" />}
          </button>
        </div>
      ) : (
        <p className="hint">This picture could not be loaded.</p>
      )}
      <div className="adj-frames">
        <Frame game={game} list={list} focus={value} shape="tall" />
        <Frame game={game} list={list} focus={value} shape="wide" />
      </div>
      <label className="adj-zoom">
        <span>Zoom</span>
        <input type="range" min={1} max={2} step={0.05} value={value.zoom} disabled={whole} aria-valuetext={`${value.zoom} times`} onChange={(e) => set({ zoom: Number(e.target.value) })} />
        <output>{value.zoom.toFixed(2).replace(/\.?0+$/, "")}x</output>
      </label>
      <label className="adj-whole">
        <input type="checkbox" checked={whole} onChange={(e) => set({ fit: e.target.checked ? "whole" : "fill" })} />
        <span>Show whole image (a blurred copy fills the rest)</span>
      </label>
    </Dialog>
  );
}

/** Each opening is a fresh one, starting from what is saved; closing keeps it mounted so the dialog can leave properly. */
export function AdjustArtDialog(props: { open: boolean; game: Game; slot: ArtSlot; list: ArtCandidate[]; onClose: () => void }) {
  const [opening, setOpening] = useState({ open: false, n: 0 });
  if (props.open !== opening.open) setOpening({ open: props.open, n: opening.n + (props.open ? 1 : 0) });
  return opening.n ? <Body key={opening.n} {...props} /> : null;
}
