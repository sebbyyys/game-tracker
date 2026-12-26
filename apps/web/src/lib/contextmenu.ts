/**
 * What the right-click menus offer, as plain data (no React), so it can be unit tested.
 * The ContextMenu component turns `id`s into actions and `icon` names into icons.
 */
export type GameStatusKey = "backlog" | "playing" | "completed";

export interface MenuEntry {
  kind: "item";
  /** Action id, e.g. "open", "move:playing". Submenu parents have none that matters. */
  id: string;
  label: string;
  icon?: string;
  /** Hint on the right (a key), shown only when it is real. */
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  checked?: boolean;
  children?: MenuItem[];
}
export type MenuItem = MenuEntry | { kind: "sep" } | { kind: "header"; label: string };

/** What the menu needs to know about one game. */
export interface GameInfo {
  id: number;
  title: string;
  status: GameStatusKey;
  owned: boolean;
  /** A price paid is on record. */
  priced?: boolean;
  steamAppId: number | null;
  backloggdUrl: string | null;
  hltbUrl: string | null;
}

const sep: MenuItem = { kind: "sep" };
const item = (id: string, label: string, o: Partial<Omit<MenuEntry, "kind" | "id" | "label">> = {}): MenuEntry => ({ kind: "item", id, label, ...o });
const isWishlist = (g: Pick<GameInfo, "status" | "owned">) => g.status === "backlog" && !g.owned;
const webLink = (u: string | null) => (u && /^https?:\/\//i.test(u.trim()) ? u.trim() : null);

/** Steam store page for an app id. */
export const steamUrl = (appId: number) => `https://store.steampowered.com/app/${appId}`;
export const externalLinks = (g: GameInfo) => ({
  steam: g.steamAppId != null ? steamUrl(g.steamAppId) : null,
  backloggd: webLink(g.backloggdUrl),
  hltb: webLink(g.hltbUrl),
});

export function moveItems(g: Pick<GameInfo, "status" | "owned">): MenuItem[] {
  const wish = isWishlist(g);
  return [
    item("move:backlog", "Backlog", { icon: "backlog", disabled: g.status === "backlog" && g.owned, checked: g.status === "backlog" && g.owned }),
    item("move:wishlist", "Wishlist", { icon: "wishlist", disabled: wish || g.status !== "backlog", checked: wish }),
    item("move:playing", "Now playing", { icon: "playing", disabled: g.status === "playing", checked: g.status === "playing" }),
    item("move:completed", "Completed", { icon: "completed", disabled: g.status === "completed", checked: g.status === "completed" }),
  ];
}

/**
 * `timer`: the game id the session timer is running for, or null (omit when unknown). `steam`: the server can sync from Steam.
 * `story`: what the run's story action says (games being played). `continue100`: a finished game not yet at 100%.
 */
export function buildGameMenu(g: GameInfo, o: { pinned: number | null; timer?: number | null; steam?: boolean; story?: string; continue100?: boolean }): MenuItem[] {
  const out: MenuItem[] = [item("open", "Open details", { icon: "open", shortcut: "Enter" }), item("edit", "Edit…", { icon: "edit" }), sep];
  if (g.status === "playing") out.push(item("logtime", "Log time…", { icon: "clock" }), item("note", "Add note…", { icon: "note" }), item("complete", "Mark complete", { icon: "completed" }), item("story", o.story ?? "Story finished…", { icon: "story" }), item("shelve", "Shelve run", { icon: "pause" }), item("drop", "Drop run", { icon: "drop" }));
  else out.push(item("start", g.status === "completed" ? "Play again" : "Start playing", { icon: g.status === "completed" ? "again" : "start" }));
  if (g.status === "backlog" && g.owned) out.push(item("logtime", "Log time…", { icon: "clock" }));
  if (g.status === "completed" && o.continue100) out.push(item("continue100", "Continue for 100%", { icon: "hundred" }));
  if (g.status !== "completed" && !isWishlist(g)) {
    if (o.timer === g.id) out.push(item("timer:stop", "Stop timer", { icon: "timer" }));
    else out.push(item("timer:start", "Start timer", { icon: "timer", disabled: o.timer != null }));
  }
  out.push(item("move", "Move to", { icon: "move", children: moveItems(g) }));
  if (g.status === "playing") {
    out.push(o.pinned === g.id ? item("unpin", "Unpin from top of Now playing", { icon: "pin" }) : item("pin", "Pin to top of Now playing", { icon: "pin" }));
  }
  out.push(item("lists", "Add to list…", { icon: "lists" }));
  if (!isWishlist(g) || g.priced) out.push(item("price", "Price paid…", { icon: "price" }));
  out.push(item("achievements", "Go for achievements…", { icon: "trophy" }));
  if (o.steam && g.steamAppId != null) out.push(item("steam-sync", "Sync from Steam", { icon: "sync" }));
  out.push(sep);
  const l = externalLinks(g);
  const links: MenuItem[] = [];
  if (l.steam) links.push(item("link:steam", "Open on Steam", { icon: "external" }));
  if (l.backloggd) links.push(item("link:backloggd", "Open on Backloggd", { icon: "external" }));
  if (l.hltb) links.push(item("link:hltb", "Open on HowLongToBeat", { icon: "external" }));
  if (links.length) out.push(...links);
  out.push(item("copy", "Copy title", { icon: "copy" }), item("merge", "Merge into…", { icon: "merge" }), sep, item("delete", "Delete…", { icon: "trash", danger: true }));
  return out;
}

/** Several selected games: the bulk actions the tables already have. */
export function buildBulkMenu(n: number, { playing = false }: { playing?: boolean } = {}): MenuItem[] {
  const games = `${n} games`;
  const header: MenuItem = { kind: "header", label: games };
  const lists = item("bulk:lists", `Add ${games} to list…`, { icon: "lists" });
  const copy = item("bulk:copy", "Copy titles", { icon: "copy" });
  // Games picked on Now playing are on the go: what you do to them there (shelve, drop, complete) is on its own bar.
  if (playing) return [header, lists, copy];
  return [
    header,
    item("bulk:priority", "Set priority", {
      icon: "flag",
      children: [item("bulk:priority:High", "High"), item("bulk:priority:Medium", "Medium"), item("bulk:priority:Low", "Low"), item("bulk:priority:none", "Not set")],
    }),
    item("bulk:status", "Mark as", { icon: "move", children: [item("bulk:owned:true", "Owned (backlog)", { icon: "backlog" }), item("bulk:owned:false", "Wishlist", { icon: "wishlist" })] }),
    lists,
    copy,
    sep,
    item("bulk:delete", `Delete ${games}…`, { icon: "trash", danger: true }),
  ];
}

export interface AchInfo {
  id: number;
  name: string;
  target: boolean;
  unlocked: boolean;
  manual: boolean;
}

export function buildAchievementMenu(a: AchInfo): MenuItem[] {
  const out: MenuItem[] = [item(a.target ? "ach:untarget" : "ach:target", a.target ? "Stop going for" : "Go for", { icon: "star" })];
  if (a.manual) out.push(item(a.unlocked ? "ach:lock" : "ach:unlock", a.unlocked ? "Mark locked" : "Mark unlocked", { icon: a.unlocked ? "lock" : "check" }));
  out.push(sep, item("ach:copy", "Copy name", { icon: "copy" }));
  return out;
}

export const PAGE_STATUS: Record<string, string> = { "/backlog": "backlog", "/wishlist": "wishlist", "/playing": "playing", "/completed": "completed" };

/** Right-click on the page background of a list page. */
export function buildAreaMenu(): MenuItem[] {
  return [item("area:add", "Add game…", { icon: "plus" })];
}

/** The items that can take focus (not separators, headers or disabled ones). */
export const focusable = (items: MenuItem[]): MenuEntry[] => items.filter((i): i is MenuEntry => i.kind === "item" && !i.disabled);
