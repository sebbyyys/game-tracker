import manifest from "../public/covers/manifest.json";

export interface CoverEntry {
  title: string;
  appId: number;
  slug: string;
  kinds: ("header" | "hero")[];
}

/** The bundled covers in manifest order; a demo game's artVersion is its 1-based position here. */
export const COVER_ENTRIES: CoverEntry[] = Object.entries(manifest as Record<string, Omit<CoverEntry, "title">>).map(([title, e]) => ({ title, ...e }));
