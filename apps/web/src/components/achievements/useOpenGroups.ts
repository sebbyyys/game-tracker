import { useCallback, useMemo, useState } from "react";
import type { SectionId } from "./achSections.ts";

const KEY = "gt.achievements.open";
/** More games than this start collapsed, until the user makes a choice of their own. */
export const AUTO_COLLAPSE_OVER = 3;

interface Stored { chosen: boolean; open: number[] }

function read(): Stored {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (v && typeof v === "object" && (v as Stored).chosen === true && Array.isArray((v as Stored).open)) {
      return { chosen: true, open: (v as Stored).open.filter((n) => Number.isInteger(n)) };
    }
  } catch { /* bad JSON or no storage: use the defaults */ }
  return { chosen: false, open: [] };
}

function write(s: Stored) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage unavailable: choice lasts for this visit only */ }
}

/**
 * Which game groups are open. Remembered in localStorage; while `searching`, every group starts open and
 * toggles only last until the search text changes (the remembered choice is left alone).
 */
export function useOpenGroups(allIds: number[], visibleIds: number[], searchKey: string) {
  const [stored, setStored] = useState<Stored>(read);
  const [override, setOverride] = useState<{ key: string; closed: ReadonlySet<number> }>({ key: "", closed: new Set() });
  const searching = searchKey !== "";
  const closedNow = override.key === searchKey ? override.closed : new Set<number>();

  const remembered = useMemo(() => {
    const open = stored.chosen ? new Set(stored.open) : allIds.length > AUTO_COLLAPSE_OVER ? new Set<number>() : new Set(allIds);
    return open;
  }, [stored, allIds]);

  const isOpen = useCallback((id: number) => (searching ? !closedNow.has(id) : remembered.has(id)), [searching, closedNow, remembered]);

  const setMany = useCallback(
    (ids: number[], open: boolean) => {
      if (searching) {
        const closed = new Set(closedNow);
        for (const id of ids) open ? closed.delete(id) : closed.add(id);
        setOverride({ key: searchKey, closed });
        return;
      }
      const next = new Set(remembered);
      for (const id of ids) open ? next.add(id) : next.delete(id);
      const s = { chosen: true, open: [...next] };
      write(s);
      setStored(s);
    },
    [searching, closedNow, searchKey, remembered],
  );

  const toggle = useCallback((id: number) => setMany([id], !isOpen(id)), [setMany, isOpen]);
  const anyOpen = visibleIds.some(isOpen);
  const setAll = useCallback((open: boolean) => setMany(visibleIds, open), [setMany, visibleIds]);
  return { isOpen, toggle, anyOpen, setAll };
}

const SECTIONS_KEY = "gt.achievements.sections";

function readSections(): Partial<Record<SectionId, boolean>> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SECTIONS_KEY) ?? "null");
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([, open]) => typeof open === "boolean"));
  } catch { /* bad JSON or no storage: use the defaults */ }
  return {};
}

/**
 * Which sections are open: all but "Not started" until chosen otherwise, remembered in localStorage. While `searching`
 * (a search or a game filter), every section that still has matches is open, and folding one lasts only until that changes.
 */
export function useSectionFolds(searchKey: string, searching: boolean) {
  const [stored, setStored] = useState(readSections);
  const [override, setOverride] = useState<{ key: string; open: Partial<Record<SectionId, boolean>> }>({ key: "", open: {} });
  const now = override.key === searchKey ? override.open : {};
  const isOpen = (id: SectionId) => (searching ? (now[id] ?? true) : (stored[id] ?? id !== "none"));
  const toggle = (id: SectionId) => {
    if (searching) return setOverride({ key: searchKey, open: { ...now, [id]: !isOpen(id) } });
    const next = { ...stored, [id]: !isOpen(id) };
    try { localStorage.setItem(SECTIONS_KEY, JSON.stringify(next)); } catch { /* storage unavailable: choice lasts for this visit only */ }
    setStored(next);
  };
  return { isOpen, toggle };
}
