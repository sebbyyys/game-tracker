/** The What's new list: reading, searching, the unread mark, and the real file. */
import { afterEach, describe, expect, it, vi } from "vitest";
import real from "../whats-new.md?raw";
import { LATEST_ROUND, SEEN_KEY, filterWhatsNew, markWhatsNewSeen, parseWhatsNew, roundsLabel, splitInline, subscribeWhatsNew, whatsNewUnread } from "./whatsNew.ts";

const SAMPLE = `# What's new

An intro with - a dash.

## 2026-12-27

### A page (round 62)
- **What's new** lists \`things\`.
- Another.

### Sounds (rounds 36 to 38)
- Beeps.

## 2026-12-17

### Calendar (rounds 14 and 15)
- A month view.

### No number (yet)
- Old.
`;

describe("parseWhatsNew", () => {
  const days = parseWhatsNew(SAMPLE);

  it("reads days, updates and changes", () => {
    expect(days.map((d) => d.date)).toEqual(["2026-12-27", "2026-12-17"]);
    expect(days[0]!.updates[0]).toEqual({ title: "A page", rounds: { from: 62, to: 62 }, changes: ["**What's new** lists `things`.", "Another."] });
  });

  it("takes several rounds off a title, in either form", () => {
    expect(days[0]!.updates[1]).toMatchObject({ title: "Sounds", rounds: { from: 36, to: 38 } });
    expect(days[1]!.updates[0]).toMatchObject({ title: "Calendar", rounds: { from: 14, to: 15 } });
  });

  it("leaves a title without a round as it is", () => {
    expect(days[1]!.updates[1]).toMatchObject({ title: "No number (yet)", rounds: null });
  });

  it("copes with Windows line endings", () => {
    expect(parseWhatsNew(SAMPLE.replace(/\n/g, "\r\n"))).toEqual(days);
  });

  it("names the rounds", () => {
    expect(roundsLabel({ from: 62, to: 62 })).toBe("Round 62");
    expect(roundsLabel({ from: 36, to: 38 })).toBe("Rounds 36 to 38");
    expect(roundsLabel({ from: 14, to: 15 })).toBe("Rounds 14 and 15");
  });
});

describe("splitInline", () => {
  it("splits bold and code from the rest", () => {
    expect(splitInline("Press **Log time** or run `gt.py` now")).toEqual([
      { kind: "text", text: "Press " },
      { kind: "bold", text: "Log time" },
      { kind: "text", text: " or run " },
      { kind: "code", text: "gt.py" },
      { kind: "text", text: " now" },
    ]);
  });

  it("keeps markup and lone marks as text", () => {
    expect(splitInline("<b>2 ** 3 `x")).toEqual([{ kind: "text", text: "<b>2 ** 3 `x" }]);
    expect(splitInline("")).toEqual([]);
  });
});

describe("filterWhatsNew", () => {
  const days = parseWhatsNew(SAMPLE);
  const found = (q: string) => filterWhatsNew(days, q).flatMap((d) => d.updates.map((u) => [u.title, u.changes.length]));

  it("keeps the changes that match, whatever the case, and drops the rest", () => {
    expect(found("ANOTHER")).toEqual([["A page", 1]]);
    expect(filterWhatsNew(days, "month").map((d) => d.date)).toEqual(["2026-12-17"]);
  });

  it("keeps every change of a matching title or round", () => {
    expect(found("a page")).toEqual([["A page", 2]]);
    expect(found("rounds 36")).toEqual([["Sounds", 1]]);
    expect(found("round 62")).toEqual([["A page", 2]]);
  });

  it("looks through the marks and takes a curly apostrophe", () => {
    expect(found("new lists things")).toEqual([["A page", 1]]);
    expect(found("what’s")).toEqual([["A page", 1]]);
  });

  it("returns everything for blank text and nothing for no match", () => {
    expect(filterWhatsNew(days, "  ")).toBe(days);
    expect(filterWhatsNew(days, "zzz")).toEqual([]);
  });
});

describe("unread", () => {
  function fakeStorage(start?: string) {
    const data = new Map<string, string>(start === undefined ? [] : [[SEEN_KEY, start]]);
    vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
    const win = new EventTarget();
    vi.stubGlobal("window", win);
    return { data, win };
  }
  afterEach(() => vi.unstubAllGlobals());

  it("has nothing unread on a new device, and notes the round only once subscribed", () => {
    const { data } = fakeStorage();
    expect(whatsNewUnread()).toBe(false);
    expect(data.size).toBe(0);
    subscribeWhatsNew(() => {})();
    expect(data.get(SEEN_KEY)).toBe(String(LATEST_ROUND));
  });

  it("is unread after a later round until marked seen", () => {
    const { data } = fakeStorage(String(LATEST_ROUND - 1));
    const listener = vi.fn();
    const off = subscribeWhatsNew(listener);
    expect(whatsNewUnread()).toBe(true);
    expect(data.get(SEEN_KEY)).toBe(String(LATEST_ROUND - 1));
    markWhatsNewSeen();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(whatsNewUnread()).toBe(false);
    off();
    markWhatsNewSeen();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("hears another tab, about this key only", () => {
    const { win } = fakeStorage(String(LATEST_ROUND));
    const listener = vi.fn();
    const off = subscribeWhatsNew(listener);
    const send = (key: string) => win.dispatchEvent(Object.assign(new Event("storage"), { key }));
    send("something else");
    send(SEEN_KEY);
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    send(SEEN_KEY);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("stays quiet when storage is blocked", () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
    vi.stubGlobal("window", new EventTarget());
    expect(() => {
      subscribeWhatsNew(() => {})();
      markWhatsNewSeen();
    }).not.toThrow();
    expect(whatsNewUnread()).toBe(false);
  });
});

describe("whats-new.md", () => {
  const days = parseWhatsNew(real);
  const updates = days.flatMap((d) => d.updates);
  const lines = real.split("\n").map((l) => l.trimEnd());
  const count = (start: string) => lines.filter((l) => l.startsWith(start)).length;

  it("starts with the latest round, and none is higher", () => {
    expect(updates[0]!.rounds?.to).toBe(LATEST_ROUND);
    expect(Math.max(...updates.map((u) => u.rounds?.to ?? 0))).toBe(LATEST_ROUND);
  });

  it("has real days, newest first", () => {
    const dates = days.map((d) => d.date);
    for (const d of dates) expect(new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10)).toBe(d);
    expect(dates).toEqual([...new Set(dates)].sort().reverse());
  });

  it("has a change under every update, and an update under every day", () => {
    expect(days.filter((d) => !d.updates.length).map((d) => d.date)).toEqual([]);
    expect(updates.filter((u) => !u.changes.length).map((u) => u.title)).toEqual([]);
  });

  it("has no line the page would leave out", () => {
    const body = lines.slice(lines.findIndex((l) => l.startsWith("## ")));
    expect(body.filter((l) => l && !/^(## |### |- )/.test(l))).toEqual([]);
    expect(days).toHaveLength(count("## "));
    expect(updates).toHaveLength(count("### "));
    expect(updates.flatMap((u) => u.changes)).toHaveLength(count("- "));
  });

  it("closes every bold and code mark, and leaves no round in a title", () => {
    const left = updates.flatMap((u) => u.changes).flatMap(splitInline).filter((p) => p.kind === "text" && /\*\*|`/.test(p.text));
    expect(left).toEqual([]);
    expect(updates.filter((u) => /\brounds? \d|\*\*|`/.test(u.title)).map((u) => u.title)).toEqual([]);
  });
});
