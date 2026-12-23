/**
 * The Pick score the app ships with, for the "Default" or "Changed" shown on the folded section. A copy, because core's
 * DEFAULT_SETTINGS comes with the settings validator, which the browser doesn't load. shipped.test.ts keeps them equal.
 */
export const SHIPPED_PICK = {
  priorityPoints: { High: 30, Medium: 20, Low: 10, Unset: 15 },
  lengthBuckets: [
    { label: "Short (under 10h)", fromHours: 0, pickBonus: 10 },
    { label: "Medium (10 to 25h)", fromHours: 10, pickBonus: 6 },
    { label: "Long (25 to 50h)", fromHours: 25, pickBonus: 3 },
    { label: "Epic (50h+)", fromHours: 50, pickBonus: 0 },
  ],
};

/** Field by field, so it doesn't matter in which order the server sends an object's keys. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const keys = Object.keys(b);
  return keys.length === Object.keys(a).length && keys.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
