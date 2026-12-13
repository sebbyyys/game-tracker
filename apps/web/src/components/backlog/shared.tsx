import type { CSSProperties } from "react";
import type { Settings } from "@gt/core";
import { DotLabel } from "../ui.tsx";

export const PRIORITY_OPTIONS = ["High", "Medium", "Low", "Not set"] as const;
export type PriorityOption = (typeof PRIORITY_OPTIONS)[number];

/** Colour token for a priority word (null = not set, drawn as a ring). */
export const priorityColor = (p: string | null | undefined) =>
  p === "High" ? "var(--pri-high)" : p === "Medium" ? "var(--pri-med)" : p === "Low" ? "var(--pri-low)" : undefined;

/** Coloured dot + word for a priority. */
export function PriorityLabel({ priority }: { priority: string | null | undefined }) {
  const c = priorityColor(priority);
  return (
    <span className="prio-l">
      <span className={`dot${c ? "" : " ring"}`} style={c ? ({ "--c": c } as CSSProperties) : undefined} />
      {c ? priority : "Not set"}
    </span>
  );
}

export const priorityValue = (v: PriorityOption) => (v === "Not set" ? null : v);

/** "Long (25 to 50h)" → "Long". */
export const shortBucket = (label: string) => label.replace(/\s*\(.*\)\s*$/, "");

/** Colour for a length bucket label, by its position in the settings' bucket order. */
export const bucketColor = (settings: Settings | undefined, label: string | null) => {
  const i = settings?.lengthBuckets.findIndex((b) => b.label === label) ?? -1;
  return i < 0 ? undefined : `var(--len-${Math.min(i + 1, 4)})`;
};

export function LengthLabel({ settings, bucket }: { settings: Settings | undefined; bucket: string | null }) {
  if (!bucket) return <span className="dash">—</span>;
  return (
    <span title={bucket}>
      <DotLabel color={bucketColor(settings, bucket)}>{shortBucket(bucket)}</DotLabel>
    </span>
  );
}

/** Search URLs used when a game has no stored link. */
/** A stored link, only if it's a web link (imported sheets can hold anything; never render e.g. javascript:). */
const webLink = (stored: string | null | undefined) => (stored && /^https?:\/\//i.test(stored.trim()) ? stored.trim() : null);
export const backloggdUrl = (title: string, stored: string | null | undefined) =>
  webLink(stored) ?? `https://backloggd.com/search/games/${encodeURIComponent(title)}`;
export const hltbUrl = (title: string, stored: string | null | undefined) =>
  webLink(stored) ?? `https://howlongtobeat.com/?q=${encodeURIComponent(title)}`;
