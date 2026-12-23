import type { LucideIcon } from "lucide-react";
import { AlertTriangle, Star } from "lucide-react";
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from "react";
import { formatDuration } from "@gt/core";
import { hueVars, type Section } from "../lib/nav.ts";

export { GameArt } from "./GameArt.tsx";

/** A lucide or own icon with the design system's sizing (svg.i) and stroke. `small`: a stylesheet shows it under 16px (own icons care). */
export function Icon({ icon: I, size, small, className = "", style, label }: { icon: LucideIcon; size?: number; small?: boolean; className?: string; style?: CSSProperties; label?: string }) {
  return (
    <I
      className={`i ${className}`}
      strokeWidth={1.75}
      style={size ? { width: size, height: size, ...style } : style}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? "img" : undefined}
      data-small={small || undefined}
    />
  );
}

/** Page title row: <h1> plus a one-line description, optional actions on the right. */
export function PageHead({ title, sub, aside, below, children }: { title: string; sub?: ReactNode; /** Sits on the title's line, apart from the actions, so it never pushes them onto another row. */ aside?: ReactNode; /** A row of its own under the title and actions. */ below?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-head">
      <h1>{title}</h1>
      {sub ? <p>{sub}</p> : null}
      {aside}
      {children ? <div className="ml-auto flex items-center gap-2 flex-wrap">{children}</div> : null}
      {below}
    </header>
  );
}

/** Panel with an optional title row. `hue` adds the small coloured mark before the title. */
export function Panel({
  title,
  aside,
  hue,
  children,
  className = "",
  actions,
  flush,
}: {
  /** No padding: for tables and lists that run edge to edge (give the header row its own padding). */
  flush?: boolean;
  title?: ReactNode;
  aside?: ReactNode;
  hue?: Section["hue"];
  children: ReactNode;
  className?: string;
  actions?: ReactNode;
}) {
  return (
    <section className={`pn${flush ? " flush" : ""} ${className}`}>
      {title ? (
        <div className="ph" style={hue ? hueVars(hue) : undefined}>
          {hue ? <span className="mark" /> : null}
          <h2>{title}</h2>
          {aside ? <span className="aside">{aside}</span> : null}
          {actions}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** Coloured dot + word: identity never rests on colour alone. */
export function DotLabel({ color, children, ring }: { color?: string; children: ReactNode; ring?: boolean }) {
  return (
    <span className="lenw">
      <span className={`dot${ring ? " ring" : ""}`} style={color ? ({ "--c": color } as CSSProperties) : undefined} />
      {children}
    </span>
  );
}

export function Pill({ hue, children }: { hue: Section["hue"]; children: ReactNode }) {
  return (
    <span className="pill" style={hueVars(hue)}>
      <span className="dot" />
      {children}
    </span>
  );
}

/** 0–5 stars (score/2, rounded). */
export function Stars({ value, label }: { value: number | null | undefined; label?: string }) {
  if (value == null) return null;
  return (
    <span className="stars" role="img" aria-label={label ?? `${value} of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={n <= value ? "" : "off"} aria-hidden />
      ))}
    </span>
  );
}

/** Large duration with small unit letters: 50h 48m → 50<small>h</small> 48<small>m</small>. */
export function BigDuration({ minutes }: { minutes: number | null | undefined }) {
  if (minutes == null) return <>—</>;
  const text = formatDuration(minutes);
  const m = /^([\d,]+)h (\d\d)m$/.exec(text);
  if (!m) return <>{text}</>;
  return (
    <>
      {m[1]}
      <small>h</small> {m[2]}
      <small>m</small>
    </>
  );
}

export function Warn({ children }: { children: ReactNode }) {
  return (
    <span className="flag">
      <Icon icon={AlertTriangle} />
      {children}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd>{children}</kbd>;
}

/** Compact empty panel: optional icon, one title, one line of help, one action. `row` makes it a single 64px inline row. */
export function EmptyState({ title, children, action, icon, art, row }: { title: string; children?: ReactNode; action?: ReactNode; icon?: LucideIcon; art?: ReactNode; row?: boolean }) {
  return (
    <div className={`state${row ? " row" : ""}`}>
      {art}
      {icon ? (
        <span className="st-ico">
          <Icon icon={icon} size={18} />
        </span>
      ) : null}
      <h3>{title}</h3>
      {children ? <p>{children}</p> : null}
      {action}
    </div>
  );
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div className="state" role="alert">
      <h3>Couldn't load this</h3>
      <p>{(error as Error)?.message ?? "Something went wrong."}</p>
      {retry ? (
        <button className="btn" onClick={retry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

/** One placeholder block. Always give it the size of the content it stands in for, so the swap shifts nothing. */
export function Skel({ w = "100%", h = 18, r, className = "", style }: { w?: number | string; h?: number | string; r?: number | string; className?: string; style?: CSSProperties }) {
  return <div className={`skel ${className}`} aria-hidden="true" style={{ width: w, height: h, borderRadius: r, ...style }} />;
}

/**
 * Placeholder rows while a query loads (no spinners). `height` is each row's height; pass `heights` for explicit per-row heights.
 * The container reserves its full height, so wrap it in a box of the same size as the real content.
 */
export function Skeleton({ rows = 6, height = 18, heights, gap = 12 }: { rows?: number; height?: number; heights?: number[]; gap?: number }) {
  const hs = heights ?? Array.from({ length: rows }, () => height);
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col" style={{ gap, minHeight: hs.reduce((a, b) => a + b, 0) + gap * (hs.length - 1) }}>
      {hs.map((h, i) => (
        <Skel key={i} h={h} w={`${92 - ((i * 13) % 30)}%`} />
      ))}
    </div>
  );
}

type ButtonVariant = "secondary" | "primary" | "ghost" | "danger";

/** Button: secondary (default), primary (neutral white), ghost, danger. `size="sm"` is 28px (36 on phone). */
export function Button({ variant = "secondary", size, icon, className = "", children, type = "button", ...rest }: { variant?: ButtonVariant; size?: "sm" | "md" | "lg"; icon?: LucideIcon } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const cls = ["btn", variant === "secondary" ? "" : variant, size && size !== "md" ? size : "", className].filter(Boolean).join(" ");
  return (
    <button type={type} className={cls} {...rest}>
      {icon ? <Icon icon={icon} small /> : null}
      {children}
    </button>
  );
}

/** Icon-only button. `label` becomes the accessible name (and the tooltip). 30px on desktop, 40px visual and 44px hit area on phone. */
export function IconButton({ icon, label, className = "", type = "button", ...rest }: { icon: LucideIcon; label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type={type} className={`ibtn2 ${className}`} aria-label={label} title={label} {...rest}>
      <Icon icon={icon} />
    </button>
  );
}

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * A number that counts up from 0 once, when it first scrolls into view after mount. Later changes set the new value at once.
 * The final value is laid out invisibly under the animating one, so width never changes; screen readers read the final value.
 * `format` defaults to toLocaleString; pass your own for decimals or units. `end` right-aligns the animating digits.
 */
export function CountUp({ to, ms = 500, format = (n: number) => Math.round(n).toLocaleString(), end }: { to: number; ms?: number; format?: (n: number) => string; end?: boolean }) {
  const [v, setV] = useState(() => (reducedMotion() ? to : 0));
  const done = useRef(reducedMotion());
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (done.current) {
      setV(to);
      return;
    }
    const el = host.current;
    let raf = 0;
    let timer: number | undefined;
    let io: IntersectionObserver | undefined;
    const run = () => {
      clearTimeout(timer);
      io?.disconnect();
      done.current = true;
      const t0 = performance.now();
      const tick = (t: number) => {
        const p = Math.min(1, (t - t0) / ms);
        setV(to * (1 - (1 - p) ** 3));
        if (p < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };
    if (!el || typeof IntersectionObserver === "undefined") {
      run();
      return () => cancelAnimationFrame(raf);
    }
    const r = el.getBoundingClientRect();
    if (r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth) {
      run();
      return () => cancelAnimationFrame(raf);
    }
    // Fallback: if the element never scrolls into view (or the observer is late), show the final value.
    timer = window.setTimeout(() => {
      io?.disconnect();
      cancelAnimationFrame(raf);
      done.current = true;
      setV(to);
    }, 1200);
    io = new IntersectionObserver((e) => {
      if (e.some((x) => x.isIntersecting)) run();
    });
    io.observe(el);
    return () => {
      clearTimeout(timer);
      io?.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [to, ms]);
  return (
    <span ref={host} className={`cu${end ? " end" : ""}`}>
      <span className="cu-ghost">{format(to)}</span>
      <span className="cu-live" aria-hidden="true">
        {format(v)}
      </span>
    </span>
  );
}
