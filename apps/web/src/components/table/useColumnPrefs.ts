import { useCallback, useMemo, useState } from "react";
import { applyPrefs, EMPTY_PREFS, parsePrefs, prefsKey, type ColumnPrefs } from "./columnPrefs.ts";

function read(tableId: string | undefined, defaultHidden: readonly string[] | undefined): ColumnPrefs {
  if (!tableId) return EMPTY_PREFS;
  try {
    const raw = localStorage.getItem(prefsKey(tableId));
    if (raw === null && defaultHidden) return { hidden: [...defaultHidden], order: [] };
    return parsePrefs(raw);
  } catch {
    return EMPTY_PREFS;
  }
}

/**
 * The chosen columns for one table, remembered as `gt.<tableId>.columns`. Without a `tableId` nothing changes.
 * `defaultHidden` is what starts hidden until the user chooses (a look with less room; the Columns menu brings it back).
 */
export function useColumnPrefs<C extends { id: string; header: string; frozen?: boolean }>(tableId: string | undefined, columns: C[], defaultHidden?: readonly string[]) {
  const [prefs, setState] = useState<ColumnPrefs>(() => read(tableId, defaultHidden));
  const setPrefs = useCallback(
    (p: ColumnPrefs) => {
      setState(p);
      if (!tableId) return;
      try {
        localStorage.setItem(prefsKey(tableId), JSON.stringify(p));
      } catch {
        /* private mode: the choice lasts for this visit */
      }
    },
    [tableId],
  );
  const applied = useMemo(() => (tableId ? applyPrefs(columns, prefs) : columns), [tableId, columns, prefs]);
  return { prefs, setPrefs, applied };
}
