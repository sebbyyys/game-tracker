/** The search index against what Settings really shows, and the addresses the one long page had. Reads the sources. */
import { describe, expect, it } from "vitest";
import page from "../../pages/Settings.tsx?raw";
import { SETTINGS_INDEX, searchSettings } from "./searchIndex.ts";
import { TOPICS, resolveHash, topicOfSection } from "./topics.ts";

const files = import.meta.glob<string>(["./*.tsx", "../merge/DuplicatesSection.tsx", "../platforms/PlatformsSection.tsx", "../playnite/PlayniteImport.tsx"], { query: "?raw", import: "default", eager: true });
const source = Object.values(files).join("\n");
const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Headings and labels that are not rows anyone would search for: an import's review and result, and the art counts. */
const NOT_ROWS = new Set([
  "Possible duplicates (kept separate)", "Warnings", "Skipped rows and unreadable values", "Ignored columns", "Search the file", "Library", "Platform for added games",
  "With art", "Not on Steam", "No match", "Failed", "The copied page", "Steam's log file", "Or paste the console's text",
]);

/** Every row title written out in the sources: title and label props, headings, field labels, About's terms. */
function titles(): string[] {
  const found = new Set<string>();
  const patterns = [
    /<(?:SRow|Section|Fold|NumField|NameRow|ImportCard|SourceRow)\b[\s\S]{0,200}?\b(?:title|label)="([^"]+)"/g,
    /<h[234][^>]*>([^<>{}]+)<\/h[234]>/g,
    /<label htmlFor[^>]*>([^<>{}]+)<\/label>/g,
    /className="lbl"[^>]*>([^<>{}]+)</g,
    /<dt>([^<>{}]+)<\/dt>/g,
  ];
  for (const p of patterns) for (const m of source.matchAll(p)) found.add(m[1]!.trim());
  return [...found].filter((t) => t && !NOT_ROWS.has(t));
}

const known = new Set(SETTINGS_INDEX.flatMap((e) => [e.title, ...(e.also ?? [])]));

describe("the Settings search index", () => {
  it("has every row title the app shows", () => {
    const all = titles();
    expect(all.length).toBeGreaterThan(60);
    expect(all.filter((t) => !known.has(t))).toEqual([]);
  });

  it("can search every fixed sentence of help", () => {
    const helps = [...source.matchAll(/<(?:SRow|Section|NameRow|ImportCard)\b[\s\S]{0,400}?\bhelp="([^"]+)"/g), ...source.matchAll(/const help = "([^"]+)"/g)].map((m) => m[1]!);
    expect(helps.length).toBeGreaterThan(30);
    expect(helps.filter((h) => !SETTINGS_INDEX.some((e) => e.help?.includes(h)))).toEqual([]);
  });

  it("reads every file the page takes its sections from", () => {
    const scanned = new Set(Object.keys(files).map(fileName));
    const imported = [...page.matchAll(/import \{[^}]*Section[^}]*\} from "\.\.\/components\/[^"]*\/([^/"]+\.tsx)"/g)].map((m) => m[1]!);
    expect(imported.length).toBeGreaterThan(10);
    expect(imported.filter((f) => !scanned.has(f))).toEqual([]);
  });

  it("has no line for a row that is gone", () => {
    expect(SETTINGS_INDEX.filter((e) => !source.includes(e.title)).map((e) => e.title)).toEqual([]);
  });

  it("covers every section", () => {
    const covered = new Set(SETTINGS_INDEX.map((e) => e.section));
    expect(TOPICS.flatMap((t) => t.sections).filter((s) => !covered.has(s))).toEqual([]);
    for (const e of SETTINGS_INDEX) expect(topicOfSection(e.section)).toBeDefined();
  });

  const first = (q: string) => searchSettings(q).map((h) => h.title);

  it("finds rows by everyday words, in either spelling", () => {
    expect(first("color")).toEqual(first("colour"));
    expect(first("colour")).toContain("Accent colour");
    expect(first("theme")[0]).toBe("Theme");
    expect(first("minecraft")).toContain("Minecraft server");
    expect(first("import")).toEqual(expect.arrayContaining(["Import", "Import a game library", "Restore from file"]));
    expect(first("  ")).toEqual([]);
    expect(first("zzzz")).toEqual([]);
  });

  it("leaves sign-in rows out when there is no sign-in", () => {
    expect(searchSettings("password", { password: false }).map((h) => h.title)).not.toContain("Password");
    expect(searchSettings("password", { password: true }).map((h) => h.title)).toContain("Password");
  });
});

describe("Settings addresses", () => {
  it("opens the right topic at the right section for every address the one long page had", () => {
    const old: Record<string, string> = {
      profile: "account", appearance: "looks", goals: "playing", pick: "playing", "what-next": "playing", bands: "playing", platforms: "library",
      "platform-icons": "library", tags: "library", achievements: "playing", art: "lookups", sources: "lookups", prices: "lookups",
      notifications: "notifications", backup: "backup", import: "backup", duplicates: "library", steam: "steam", time: "steam", activity: "backup", api: "account",
    };
    for (const [hash, topic] of Object.entries(old)) expect(resolveHash(hash)).toEqual({ topic, section: hash });
  });

  it("takes a topic's own address, and nothing else", () => {
    expect(resolveHash("library")).toEqual({ topic: "library", section: null });
    expect(resolveHash("")).toBeNull();
    expect(resolveHash("nowhere")).toBeNull();
  });
});
