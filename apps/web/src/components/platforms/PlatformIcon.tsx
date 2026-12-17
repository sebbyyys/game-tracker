import { Fragment, type CSSProperties, type ReactNode } from "react";
import { autoIconFor, platformMonogram } from "@gt/core";
import { BuiltinGlyph } from "./builtin.tsx";
import { customIconFor, useCustomIcons } from "./usePlatforms.ts";
import "./prefs.ts";
import "../../styles/platforms.css";

/**
 * A small icon for a platform: the one you uploaded, else a built-in one by name, else a monogram.
 * Decorative (the name stays as text beside it), and hidden by the "Show platform icons" setting.
 */
export function PlatformIcon({ name, size = 16, className = "" }: { name: string | null | undefined; size?: number; className?: string }) {
  const custom = useCustomIcons();
  const n = name?.trim();
  if (!n) return null;
  const url = customIconFor(custom, n);
  const auto = autoIconFor(n);
  return (
    <span className={`pi ${url ? "pi-img" : auto ? "pi-auto" : "pi-mono"} ${className}`.trim()} style={{ "--pi": `${size}px` } as CSSProperties} aria-hidden="true">
      {url ? <img src={url} alt="" width={size} height={size} loading="lazy" decoding="async" /> : auto ? <BuiltinGlyph icon={auto} size={size} /> : <span>{platformMonogram(n)}</span>}
    </span>
  );
}

/** Joins the parts of a meta line with commas (skipping empty ones); null when nothing is left. */
export function joinMeta(parts: ReactNode[]): ReactNode {
  const kept = parts.filter((p) => p !== null && p !== undefined && p !== "" && p !== false);
  if (kept.length === 0) return null;
  return (
    <>
      {kept.map((p, i) => (
        <Fragment key={i}>
          {i > 0 ? ", " : null}
          {p}
        </Fragment>
      ))}
    </>
  );
}

/** The icon followed by the platform name (or other text), kept on one line. */
export function PlatformLabel({ name, size, children, className = "" }: { name: string | null | undefined; size?: number; children?: ReactNode; className?: string }) {
  return (
    <span className={`pi-l ${className}`.trim()}>
      <PlatformIcon name={name} size={size} />
      <span className="pi-t">{children ?? name}</span>
    </span>
  );
}

/** For a table's platform filter: the icon beside each platform name (the "none" entries stay plain text). */
export const platformFacet = (v: string): ReactNode => (v === "—" || v === "None" ? v : <PlatformLabel name={v} />);
