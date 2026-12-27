import { useVirtualizer, useWindowVirtualizer } from "@tanstack/react-virtual";
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { usePhone } from "../../lib/use-media.ts";
import { GameArt, type ArtGame } from "../GameArt.tsx";
import { preloadGameDrawer } from "../GameDrawer.tsx";
import "../../styles/views.css";

/** What a card shows. The page supplies this; the grid, selection, keyboard and virtualization are shared. */
export interface GalleryConfig<T> {
  /** The art for the card (a game row works as is). */
  art: (item: T) => ArtGame;
  title: (item: T) => string;
  /** Small marks after the title (DLC, wishlist, 100%). Keep them short; the title truncates first. */
  badges?: (item: T) => ReactNode;
  /** One line under the title: one or two key facts. Plain content only (the whole card is a button). */
  facts?: (item: T) => ReactNode;
  /** A short mark over the bottom of the art. Plain content only (the whole card is a button). */
  overlay?: (item: T) => ReactNode;
  /** A CSS colour for the 3px stripe along the bottom of the art (e.g. a length bucket colour). */
  accent?: (item: T) => string | undefined;
  /** Words for the stripe, for hover and screen readers. */
  accentLabel?: (item: T) => string | undefined;
  /** Interactive extras over the art's top right corner (a menu button). Shown on hover and focus, always on touch screens. */
  actions?: (item: T) => ReactNode;
  /** Extra class on the card, e.g. "wish" for the wishlist rule. */
  className?: (item: T) => string | undefined;
  /** Narrowest a card gets on desktop, in px. Default 200. Phones always use 2 columns. */
  minCardWidth?: number;
  /** The game a card is about (data-game-id, for the right-click menu). */
  gameId?: (item: T) => number | undefined;
  /**
   * Draws the whole card instead of the art and text block, for a wall of portrait covers: tighter gaps, three columns on
   * phones and never windowed. `peek` is true while the card is hovered or focused. Plain content only, as above.
   */
  cover?: (item: T, peek: boolean) => ReactNode;
  /** Accessible name of a card, when its content does not read well as one. */
  name?: (item: T) => string;
  /** Id of an element with more about the card, read after its name. */
  describedBy?: (item: T) => string | undefined;
}

export interface GalleryProps<T> extends GalleryConfig<T> {
  items: T[];
  getId: (item: T) => number | string;
  /** Accessible name of the list. */
  label: string;
  onOpen?: (item: T) => void;
  /** Show a checkbox on each card; Space or x on a focused card toggles it. */
  selectable?: boolean;
  /** False keeps the checkboxes away while the keys still toggle (the table's select mode). */
  boxes?: boolean;
  selectedIds?: ReadonlySet<number | string>;
  onToggle?: (id: number | string) => void;
  /** Show skeleton cards of the final card size instead of the items (nothing shifts when data arrives). */
  loading?: boolean;
  skeletonCount?: number;
  /** Shown instead of the grid when there are no items. */
  empty?: ReactNode;
  /**
   * Who scrolls: "self" (a scroll box that fills the remaining height of a flex parent, like the table) or
   * "page" (the window scrolls). Only matters once the list is long enough to be windowed.
   */
  scroll?: "self" | "page";
}

/** The art is the Steam header, 460 x 215. */
const ART_RATIO = 215 / 460;
/** Fixed height of the text under the art, so every card is the same height and rows can be windowed. */
const META_H = 56;
/** Above this many items only the rows in view are mounted. */
const WINDOW_ABOVE = 60;

interface CardProps<T> {
  item: T;
  id: number | string;
  index: number;
  size: number;
  isSel: boolean;
  isActive: boolean;
  cfg: GalleryConfig<T>;
  selectable: boolean;
  warm: boolean;
  onToggle: (id: number | string) => void;
  onOpen: (item: T) => void;
  onActive: (index: number) => void;
}

const Card = memo(function Card<T>({ item, id, index, size, isSel, isActive, cfg, selectable, warm, onToggle, onOpen, onActive }: CardProps<T>) {
  const title = cfg.title(item);
  const accent = cfg.accent?.(item);
  const accentLabel = accent ? cfg.accentLabel?.(item) : undefined;
  const facts = cfg.facts?.(item);
  const actions = cfg.actions?.(item);
  const extra = cfg.className?.(item);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const peekable = cfg.cover != null;
  return (
    <div role="listitem" aria-setsize={size} aria-posinset={index + 1} data-id={id} data-game-id={cfg.gameId?.(item)} className={`gl-card${isSel ? " is-sel" : ""}${extra ? ` ${extra}` : ""}`}>
      <button
        type="button"
        className="gl-open"
        data-index={index}
        tabIndex={isActive ? 0 : -1}
        aria-label={cfg.name?.(item)}
        aria-describedby={cfg.describedBy?.(item)}
        onClick={() => onOpen(item)}
        onFocus={() => {
          onActive(index);
          if (peekable) setFocus(true);
          if (warm) preloadGameDrawer();
        }}
        onBlur={peekable ? () => setFocus(false) : undefined}
        onPointerEnter={(e) => {
          if (peekable && e.pointerType === "mouse") setHover(true);
          if (warm) preloadGameDrawer();
        }}
        onPointerLeave={peekable ? () => setHover(false) : undefined}
      >
        {cfg.cover ? (
          cfg.cover(item, hover || focus)
        ) : (
          <>
            <span className="gl-art">
              <GameArt game={cfg.art(item)} variant="card" style={{ width: "100%" }} />
              {cfg.overlay ? <span className="gl-over">{cfg.overlay(item)}</span> : null}
              {accent ? (
                <i className="gl-accent" style={{ background: accent }} title={accentLabel}>
                  {accentLabel ? <span className="vh">{accentLabel}</span> : null}
                </i>
              ) : null}
            </span>
            <span className="gl-meta">
              <span className="gl-t">
                <span className="t" title={title}>
                  {title}
                </span>
                {cfg.badges?.(item)}
              </span>
              {facts ? <span className="gl-f">{facts}</span> : null}
            </span>
          </>
        )}
      </button>
      {selectable ? <input type="checkbox" className="cb gl-chk" tabIndex={-1} checked={isSel} onChange={() => onToggle(id)} aria-label={`Select ${title}`} /> : null}
      {actions ? <span className="gl-act">{actions}</span> : null}
    </div>
  );
}) as <T>(p: CardProps<T>) => ReactNode;

function SkeletonCard({ cover }: { cover: boolean }) {
  if (cover)
    return (
      <div className="gl-card skc" aria-hidden="true">
        <span className="skel gl-skcover" />
      </div>
    );
  return (
    <div className="gl-card skc" aria-hidden="true">
      <span className="gl-art">
        <span className="skel gl-skart" />
      </span>
      <span className="gl-meta">
        <span className="skel" style={{ height: 12, width: "70%" }} />
        <span className="skel" style={{ height: 12, width: "40%", marginTop: 8 }} />
      </span>
    </div>
  );
}

/**
 * A responsive grid of art cards. Used by every list page's Gallery view (through `DataTable`'s `gallery` prop, or on its own).
 * Cards are one fixed height; above 60 items only the rows in view are mounted. Arrow keys move between cards,
 * Enter opens, Space or x toggles selection (when `selectable`), Home and End jump to the ends.
 */
export function Gallery<T>({
  items,
  getId,
  label,
  onOpen,
  selectable = false,
  boxes = true,
  selectedIds,
  onToggle,
  loading = false,
  skeletonCount = 12,
  empty,
  scroll = "self",
  minCardWidth = 200,
  ...cfgParts
}: GalleryProps<T>) {
  const phone = usePhone();
  const wall = cfgParts.cover != null;
  const gap = wall ? (phone ? 8 : 10) : phone ? 12 : 16;
  const self = scroll === "self";
  const hostRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [margin, setMargin] = useState(0);
  const [active, setActive] = useState(0);

  // The same math as `repeat(auto-fill, minmax(min, 1fr))`, so the first measured layout matches the CSS fallback.
  const cols = phone ? (wall ? 3 : 2) : Math.max(1, Math.floor((width + gap) / (minCardWidth + gap)));
  const cardW = width > 0 ? (width - gap * (cols - 1)) / cols : 0;
  const cardH = Math.round(cardW * ART_RATIO) + META_H;
  const rowH = cardH + gap;
  const n = loading ? skeletonCount : items.length;
  const rowCount = Math.ceil(n / cols);
  const windowed = !wall && !loading && width > 0 && items.length > WINDOW_ABOVE;

  useLayoutEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Where the grid starts inside whatever scrolls, so the virtualizer's offsets line up.
  useLayoutEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const m = self ? el.offsetTop : el.getBoundingClientRect().top + window.scrollY;
    setMargin((v) => (Math.abs(v - m) < 1 ? v : m));
  });

  const elVirt = useVirtualizer({
    count: windowed && self ? rowCount : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowH,
    overscan: 3,
    scrollMargin: margin,
    scrollPaddingStart: 8,
  });
  const winVirt = useWindowVirtualizer({
    count: windowed && !self ? rowCount : 0,
    estimateSize: () => rowH,
    overscan: 3,
    scrollMargin: margin,
    scrollPaddingStart: 120,
  });
  const virt = self ? elVirt : winVirt;
  useLayoutEffect(() => {
    virt.measure();
  }, [rowH, virt]);

  const latest = useRef({ onOpen, onToggle, getId, items, cols, selectable });
  latest.current = { onOpen, onToggle, getId, items, cols, selectable };
  const open = useCallback((item: T) => latest.current.onOpen?.(item), []);
  const toggle = useCallback((id: number | string) => latest.current.onToggle?.(id), []);
  const cfg = useMemo<GalleryConfig<T>>(
    () => ({ art: cfgParts.art, title: cfgParts.title, overlay: cfgParts.overlay, badges: cfgParts.badges, facts: cfgParts.facts, accent: cfgParts.accent, accentLabel: cfgParts.accentLabel, actions: cfgParts.actions, className: cfgParts.className, gameId: cfgParts.gameId, cover: cfgParts.cover, name: cfgParts.name, describedBy: cfgParts.describedBy }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cfgParts.art, cfgParts.title, cfgParts.overlay, cfgParts.badges, cfgParts.facts, cfgParts.accent, cfgParts.accentLabel, cfgParts.actions, cfgParts.className, cfgParts.gameId, cfgParts.cover, cfgParts.name, cfgParts.describedBy],
  );

  const focusIndex = (i: number) => {
    setActive(i);
    if (windowed) virt.scrollToIndex(Math.floor(i / cols), { align: "auto" });
    let tries = 0;
    const tick = () => {
      const el = hostRef.current?.querySelector<HTMLElement>(`[data-index="${i}"]`);
      if (el) el.focus({ preventScroll: windowed });
      else if (tries++ < 12) requestAnimationFrame(tick);
    };
    tick();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (!t.classList.contains("gl-open") || e.metaKey || e.ctrlKey || e.altKey) return;
    const i = Number(t.dataset.index);
    const last = latest.current.items.length - 1;
    const go = (to: number) => {
      e.preventDefault();
      focusIndex(Math.max(0, Math.min(last, to)));
    };
    if (e.key === "ArrowRight") go(i + 1);
    else if (e.key === "ArrowLeft") go(i - 1);
    else if (e.key === "ArrowDown") go(i + cols);
    else if (e.key === "ArrowUp") go(i - cols);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(last);
    else if ((e.key === " " || e.key === "x") && selectable) {
      e.preventDefault();
      const it = latest.current.items[i];
      if (it) toggle(latest.current.getId(it));
    }
  };
  // A Space press on a button clicks it on key up; a selectable gallery uses Space to select instead.
  const onKeyUp = (e: KeyboardEvent<HTMLDivElement>) => {
    if (selectable && e.key === " " && (e.target as HTMLElement).classList.contains("gl-open")) e.preventDefault();
  };

  const warm = onOpen != null;
  const size = items.length;
  const activeIdx = Math.min(active, Math.max(0, size - 1));
  const card = (i: number) => {
    const item = items[i]!;
    const id = getId(item);
    return <Card<T> key={id} item={item} id={id} index={i} size={size} isSel={selectedIds?.has(id) ?? false} isActive={i === activeIdx} cfg={cfg} selectable={selectable && boxes} warm={warm} onToggle={toggle} onOpen={open} onActive={setActive} />;
  };

  let body: ReactNode = null;
  if (width > 0) {
    if (loading) {
      body = Array.from({ length: rowCount }, (_, r) => (
        <div role="none" className="gl-row" key={r} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {Array.from({ length: Math.min(cols, n - r * cols) }, (_, c) => (
            <SkeletonCard key={c} cover={wall} />
          ))}
        </div>
      ));
    } else if (windowed) {
      body = virt.getVirtualItems().map((vi) => (
        <div
          role="none"
          className="gl-row gl-vrow"
          key={vi.key}
          style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, height: cardH, transform: `translateY(${vi.start - margin}px)` }}
        >
          {Array.from({ length: Math.min(cols, size - vi.index * cols) }, (_, c) => card(vi.index * cols + c))}
        </div>
      ));
    } else {
      body = Array.from({ length: rowCount }, (_, r) => (
        <div role="none" className="gl-row" key={r} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {Array.from({ length: Math.min(cols, size - r * cols) }, (_, c) => card(r * cols + c))}
        </div>
      ));
    }
  }

  const showEmpty = !loading && size === 0;
  const grid = (
    <div
      ref={hostRef}
      role="list"
      aria-label={label}
      aria-busy={loading || undefined}
      className={`gl${wall ? " gl-wall" : ""}${windowed ? " gl-virt" : ""}${selectedIds && selectedIds.size > 0 ? " any-sel" : ""}`}
      style={{ ["--gl-gap" as string]: `${gap}px`, ...(windowed ? { height: Math.max(0, virt.getTotalSize() - gap) } : null) }}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
    >
      {showEmpty ? null : body}
    </div>
  );
  const emptyEl = showEmpty ? <div className="gl-empty">{empty ?? "Nothing matches these filters."}</div> : null;
  return self ? (
    <div ref={scrollRef} className="gl-scroll">
      {grid}
      {emptyEl}
    </div>
  ) : (
    <div className="gl-page">
      {grid}
      {emptyEl}
    </div>
  );
}
