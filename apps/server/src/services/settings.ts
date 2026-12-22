import { eq } from "drizzle-orm";
import { DEFAULT_SETTINGS, settingsSchema, type Settings } from "@gt/core/server";
import { record, toJsonRow, type ActivitySource, type Mutation, type UndoOp } from "../activity.ts";
import type { Db, Tx } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import { ValidationError, describeZodIssue } from "./errors.ts";

const SETTINGS_ID = 1;

export const SETTINGS_LABELS: Record<keyof Settings, string> = {
  yearlyGoal: "Yearly goal",
  hoursPerWeek: "Hours per week",
  statsYear: "Stats year",
  quickWinUnderHours: "Quick win threshold",
  staleAfterDays: "Stale after (days)",
  priorityPoints: "Priority points",
  lengthBuckets: "Length buckets",
  scoreBands: "Score bands",
  releaseEras: "Release eras",
  platforms: "Platforms",
  defaultPlatform: "Default platform",
  prices: "Price tracking",
  details: "Automatic details",
  steam: "Steam sync",
  playing: "Now playing display",
  goals: "Goals",
  notify: "Notifications",
  backlog: "Backlog",
  dataCheck: "Check my data",
};

/**
 * Lenient read of a stored settings document: each top-level key that validates is kept,
 * invalid or missing keys fall back to the defaults.
 */
export function coerceSettings(raw: unknown): Settings {
  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (!(key in raw)) continue;
      const candidate = { ...DEFAULT_SETTINGS, [key]: (raw as Record<string, unknown>)[key] };
      if (settingsSchema.safeParse(candidate).success) merged[key] = candidate[key as keyof Settings];
    }
  }
  // A stored document from before the three-way wishlist setting behaved as "auto" (the old default was on).
  const stored = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as { steam?: { wishlistSync?: unknown } }) : null;
  if (stored && Object.keys(stored).length > 0 && stored.steam?.wishlistSync === undefined) {
    merged.steam = { ...DEFAULT_SETTINGS.steam, ...(merged.steam as object), wishlistSync: "auto" };
  }
  return settingsSchema.parse(merged);
}

/** Strict validation of user input; throws ValidationError with a plain message. */
export function validateSettings(input: unknown): Settings {
  const r = settingsSchema.safeParse(input);
  if (!r.success) throw new ValidationError(describeZodIssue(r.error.issues as never, SETTINGS_LABELS));
  return r.data;
}

export async function getSettings(db: Db | Tx): Promise<Settings> {
  const [row] = await db.select().from(schema.settings).where(eq(schema.settings.id, SETTINGS_ID));
  return row ? coerceSettings(row.data) : coerceSettings(null);
}

export type SettingsInput = Partial<Omit<Settings, "prices" | "details" | "steam" | "playing" | "goals" | "backlog" | "notify">> & { notify?: Partial<Settings["notify"]>; backlog?: Omit<Partial<Settings["backlog"]>, "whatNext"> & { whatNext?: Partial<Settings["backlog"]["whatNext"]> }; goals?: Partial<Settings["goals"]>; prices?: Partial<Settings["prices"]>; details?: Partial<Settings["details"]>; steam?: Partial<Settings["steam"]>; playing?: Partial<Settings["playing"]> };

/**
 * Save settings. `input` may be partial; missing keys keep their current values. Pass a function to work from the values
 * stored right now (for adding to a list). `summary` replaces the "Changed settings: ..." line in the activity log.
 */
export async function saveSettings(
  db: Db,
  input: SettingsInput | ((current: Settings) => SettingsInput),
  source: ActivitySource,
  summary?: string,
): Promise<Mutation<Settings>> {
  if (!input || (typeof input !== "object" && typeof input !== "function") || Array.isArray(input)) throw new ValidationError("Settings must be a group of fields.");
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(schema.settings).where(eq(schema.settings.id, SETTINGS_ID)).for("update");
    const current = row ? coerceSettings(row.data) : coerceSettings(null);
    const known = Object.fromEntries(Object.entries(typeof input === "function" ? input(current) : input).filter(([k, v]) => k in DEFAULT_SETTINGS && v !== undefined));
    // Price settings are merged field by field so a client that doesn't know every field doesn't reset the rest.
    if (known.prices && typeof known.prices === "object") known.prices = { ...current.prices, ...(known.prices as object) };
    if (known.details && typeof known.details === "object") known.details = { ...current.details, ...(known.details as object) };
    if (known.steam && typeof known.steam === "object") known.steam = { ...current.steam, ...(known.steam as object) };
    if (known.playing && typeof known.playing === "object") known.playing = { ...current.playing, ...(known.playing as object) };
    if (known.goals && typeof known.goals === "object") known.goals = { ...current.goals, ...(known.goals as object) };
    if (known.notify && typeof known.notify === "object") known.notify = { ...current.notify, ...(known.notify as object) };
    if (known.backlog && typeof known.backlog === "object") {
      const b = known.backlog as NonNullable<SettingsInput["backlog"]>;
      known.backlog = { ...current.backlog, ...b, ...(b.whatNext ? { whatNext: { ...current.backlog.whatNext, ...b.whatNext } } : null) };
    }
    const next = validateSettings({ ...current, ...known });
    const undo: UndoOp[] = row
      ? [{ op: "update", table: "settings", id: SETTINGS_ID, values: toJsonRow({ data: row.data }) }]
      : [{ op: "delete", table: "settings", id: SETTINGS_ID }];
    await tx
      .insert(schema.settings)
      .values({ id: SETTINGS_ID, data: next })
      .onConflictDoUpdate({ target: schema.settings.id, set: { data: next } });
    const changed = Object.keys(known)
      .map((k) => (SETTINGS_LABELS[k as keyof Settings] ?? k).toLowerCase())
      .join(", ");
    const activityId = await record(tx, {
      action: "settings.save",
      summary: summary ?? (changed ? `Changed settings: ${changed}` : "Saved settings"),
      undo,
      source,
    });
    return { result: next, activityId };
  });
}
