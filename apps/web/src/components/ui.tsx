import type { LucideIcon } from "lucide-react";
import { AlertTriangle, Star } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { formatDuration } from "@gt/core";
import { hueVars, type Section } from "../lib/nav.ts";

/** Lucide icon with the design system's sizing (svg.i) and stroke. */
export function Icon({ icon: I, size, className = "", style, label }: { icon: LucideIcon; size?: number; className?: string; style?: CSSProperties; label?: string }) {
  return (
    <I
      className={`i ${className}`}
      strokeWidth={1.75}
      style={size ? { width: size, height: size, ...style } : style}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? "img" : undefined}
    />
  );
}

/** Page title row: <h1> plus a one-line description, optional actions on the right. */
export function PageHead({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-head">
      <h1>{title}</h1>
      {sub ? <p>{sub}</p> : null}
      {children ? <div className="ml-auto flex items-center gap-2 flex-wrap">{children}</div> : null}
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
}: {
  title?: ReactNode;
  aside?: ReactNode;
  hue?: Section["hue"];
  children: ReactNode;
  className?: string;
  actions?: ReactNode;
}) {
  return (
    <section className={`pn ${className}`}>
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

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="state">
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

/** Placeholder blocks while a query loads (no spinners). */
export function Skeleton({ rows = 6, height = 18 }: { rows?: number; height?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col gap-3 py-2">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skel" style={{ height, width: `${92 - ((i * 13) % 30)}%` }} />
      ))}
    </div>
  );
}
