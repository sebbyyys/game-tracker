/**
 * Everything the Settings search can find, one entry per row title the app shows. searchIndex.test.ts reads the section
 * components and fails when a title is missing here, so add a line when you add a row.
 * `also`: other wordings of the same row. `help`: the sentence under it. `words`: what people might type instead.
 */
import { topicOfSection, type SectionId, type Topic } from "./topics.ts";

export interface SettingEntry {
  title: string;
  section: SectionId;
  also?: string[];
  help?: string;
  words?: string;
  /** Only there when sign-in is on. */
  password?: true;
  /** Rows to show instead when this one isn't on the page (another style, another system, Steam not set up). */
  or?: string[];
}

export const SETTINGS_INDEX: SettingEntry[] = [
  // Looks
  { title: "Appearance", section: "appearance", words: "theme colour look skin" },
  { title: "Style", section: "appearance", help: "How the app looks. Each style keeps its own colours, and your games and settings stay the same.", words: "theme skin design classic midnight lamplight handheld" },
  { title: "Theme", section: "appearance", help: "Dark or light. It stays the same whichever style you pick.", words: "dark mode light mode night colour" },
  { title: "Change with the time of day", section: "appearance", help: "Switches style and theme at the two times you set. This is for this device only.", words: "automatic auto look schedule day evening night dark light", or: ["Theme", "Style"] },
  { title: "Contrast", section: "appearance", help: "High gives stronger text, borders round things and no washes of colour. Automatic follows your device's contrast setting.", words: "high contrast accessibility readable low vision borders" },
  { title: "Tint Now playing with each game's art", section: "appearance", help: "A soft wash of each picture's colour behind its game, in Classic and Midnight. This is for this device only.", words: "tint wash colour art cover now playing classic midnight", or: ["Style"] },
  { title: "Open games", section: "appearance", help: "Where a game's details appear. Each style remembers its own choice. On phones they always open from the bottom.", words: "drawer panel window side middle" },
  { title: "Sounds", section: "appearance", help: "Short sounds when you finish a game, log time and the like. This is for this device only, and each style has its own sounds.", words: "sound audio volume mute noise" },
  { title: "Accent colour", section: "appearance", help: "The main colour of buttons, selections, links and the calendar. Text colours adjust themselves to stay readable. A highlight on the main button, the current page, selected rows, Now playing and the calendar. Status colours stay as they are.", words: "theme classic midnight original advanced colours background tint surface warnings errors", or: ["Style"] },
  { title: "Room colour", section: "appearance", help: "The room takes its colour from the cover of the game you are playing, or from one you choose.", words: "theme lamplight lamp colour", or: ["Style"] },
  { title: "Room light", section: "appearance", help: "The soft glow behind the page.", words: "lamplight glow brightness", or: ["Style"] },
  { title: "Shell colour", section: "appearance", help: "The colour of the plastic. Only the colour changes: dark and light keep their own brightness.", words: "theme handheld plastic", or: ["Style"] },
  { title: "Button colour", section: "appearance", help: "The keys that log and confirm. Their labels adjust to stay readable.", words: "theme handheld keys", or: ["Style"] },

  // Playing
  { title: "Goals and pace", section: "goals", help: "The yearly goal and weekly hours drive the dashboard's pace and forecasts." },
  { title: "Yearly goal (games)", section: "goals", words: "target games to finish this year" },
  { title: "Hours per week", section: "goals", help: "How much you expect to play. Time to clear uses your recent play once two weeks are logged.", words: "weekly goal target" },
  { title: "Stats year", section: "goals", help: "Follow the current year", words: "statistics" },
  { title: "Quick win under (hours)", section: "goals", help: "Backlog games shorter than this count as quick wins.", words: "short games" },
  { title: "Stale after (days)", section: "goals", help: "Playing games untouched this long get flagged.", words: "abandoned not played" },
  { title: "Progress towards game length", also: ["Now playing", "Game length", "Show time left"], section: "goals", help: "Shows % done, time left and an estimated finish, worked out from How Long to Beat.", words: "percent remaining hltb hide" },
  { title: "Pick score", section: "pick", help: "Pick rank and Pick score (in a game's details and as Backlog columns) are priority points plus a bonus for how long it is.", words: "suggestions ranking tuning" },
  { title: "Priority points", section: "pick", words: "high medium low score tuning" },
  { title: "Length buckets", section: "pick", words: "short long pick bonus score tuning" },
  { title: "What next", section: "what-next", help: "The Next order (the Backlog, Up next and picks) ranks games by these. 0 ignores a factor, 1 is the usual weight, 3 counts triple.", words: "suggestions weights priority short length time waiting owned price tuning" },
  { title: "Score bands and release eras", section: "bands", help: "Bands name your ratings on the Completed page. Eras group games by release year in charts." },
  { title: "Score bands", section: "bands", words: "rating names masterpiece" },
  { title: "Release eras (start years)", section: "bands", words: "decades charts year" },
  { title: "Achievements", section: "achievements" },
  { title: "Show hidden achievement descriptions", section: "achievements", help: "Steam hides what some achievements ask for until you unlock them. When off, a description we have is blurred until you press Reveal.", words: "spoilers secret" },

  // Library
  { title: "Platforms", section: "platforms", help: "The choices offered when you add a game or start playing one. Star one to use it for new games.", words: "default platform for new games console add rename reorder remove linux windows" },
  { title: "Platform icons", section: "platform-icons", help: "A small icon beside each platform name. Known platforms get one automatically; upload your own to replace it.", words: "logo picture" },
  { title: "Show platform icons", section: "platform-icons", help: "Turn this off to show names only. It applies to this browser.", words: "logo hide" },
  { title: "Tags", section: "tags", help: "Labels you put on games, like co-op or comfort. Renaming a tag to the name of another one merges them.", words: "labels rename merge delete mood" },
  { title: "People", section: "people", help: "Who you played with, as named on your runs. Renaming someone to another name on the list merges them.", words: "played with friends co-op names rename merge delete" },
  { title: "Possible duplicates", section: "duplicates", help: "Games with the same title, or titles that differ only in accents or punctuation. Merging moves the history of one onto the other.", words: "duplicates merge same game twice" },
  { title: "Check my data", section: "data-check", help: "Lists games with something missing or wrong, such as no length, a likely duplicate or a date in the future.", words: "errors problems missing tidy" },

  // Steam and launchers
  { title: "Steam", section: "steam", help: "Bring your Steam library in: add games to the backlog, link tracked games and sync unlocked achievements.", words: "import" },
  { title: "Set up Steam first", section: "steam", help: "Get a Steam Web API key and add STEAM_API_KEY and STEAM_ID to the server's .env file.", words: "api key steamid connect", or: ["Play time from Steam"] },
  { title: "Play time from Steam", section: "steam", help: "Every few hours, new Steam play time is added to games you're playing. When a backlog game gets played, this decides what happens.", words: "hours sync automatic ask", or: ["Set up Steam first"] },
  { title: "New games on my Steam wishlist", section: "steam", help: "Every few hours the server looks at your Steam wishlist. Ask: new games wait in a list on the Wishlist page until you add or ignore them. Add automatically: they go straight onto your Wishlist, marked From Steam. Nothing is ever removed.", words: "sync automatic", or: ["Set up Steam first"] },
  { title: "Sync status", section: "steam", help: "When Steam play time and the wishlist were last synced.", words: "sync now", or: ["Set up Steam first"] },
  { title: "Library check", section: "steam", help: "Checking only reads your Steam library. Nothing in your tracker changes until you select Apply.", words: "import check my steam library owned games", or: ["Set up Steam first"] },
  { title: "Purchase dates from Steam", section: "steam", help: "Set \"Got it on\" for the games you track to the day you got them on Steam. A game you don't track is added only if you choose it.", words: "added on bought owned licenses licences page import paste add game console licences_print app id log file" },
  { title: "Time sources", section: "time", help: "Play time from launchers and servers other than Steam: Prism, Heroic, Lutris, a Minecraft server, or anything that can send a web request. It is added to your runs the way Steam's play time is.", words: "minecraft playnite launcher" },
  { title: "Your sources", section: "time", words: "launchers on off remove minecraft" },
  { title: "Set up a source", section: "time", words: "commands script api token launcher minecraft" },
  { title: "This computer runs", section: "time", help: "Shows only the steps you need.", words: "linux windows mac" },
  { title: "Prism, Heroic and Lutris", section: "time", help: "A small script reads the play time Prism, Heroic and Lutris keep and sends it here. Live mode sends it as games close.", words: "minecraft gt-launchers epic gog amazon timer without the script install-live watch fill-hours time of day steam log", or: ["Prism Launcher"] },
  { title: "Prism Launcher", section: "time", help: "Paste two commands into Prism's custom commands. The instance name is the key.", words: "minecraft powershell instance", or: ["Prism, Heroic and Lutris"] },
  { title: "Minecraft server", section: "time", help: "Counts time from the server's player stats.", words: "stats MC_STATS_DIR" },
  { title: "Anything else", section: "time", help: "Send a total or a start and stop from any script.", words: "custom curl api import minecraft" },
  { title: "Keys waiting for a game", section: "time", help: "Time from a launcher that isn't linked to a game yet.", words: "names link minecraft instance player" },
  { title: "Linked keys", section: "time", words: "unlink ignore minecraft" },
  { title: "Time comes from", section: "time", help: "Choose which source counts when a game has more than one.", words: "counted twice priority" },

  // Lookups and prices
  { title: "Integrations", section: "sources", help: "Your browser only talks to this app. The server only uses services that are set up, and looks games up by title only.", words: "services api keys IGDB SteamGridDB IsThereAnyDeal GG.deals Wikipedia ntfy Discord webhook env enrich" },
  { title: "Fill in missing details automatically", section: "sources", help: "Adds missing release dates, genres and lengths from IGDB and Steam. It never changes what you've entered." },
  { title: "Services", section: "sources", help: "What each service adds, and the key it needs on your server.", words: "IGDB SteamGridDB IsThereAnyDeal GG.deals Wikipedia ntfy Discord webhook Steam api keys env" },
  { title: "Art and links", section: "art", help: "The server looks up each new game by title: art from Steam, and its page on Backloggd. Your browser only talks to this app.", words: "covers pictures images" },
  { title: "Missing links", section: "art", help: "Games without a HowLongToBeat or Backloggd link.", words: "hltb backloggd" },
  { title: "HowLongToBeat", section: "art", help: "Games without a HowLongToBeat link.", words: "missing links hltb hermes" },
  { title: "Backloggd", section: "art", help: "Games without a Backloggd link.", words: "missing links" },
  { title: "Look up missing art", section: "art", help: "Try again for games with no match or a failed lookup.", words: "covers pictures retry" },
  { title: "Prices", section: "prices", help: "Where wishlist prices are looked up. Your browser only talks to this app; the server makes the requests and sends only game titles.", words: "wishlist deals IsThereAnyDeal Steam" },
  { title: "Region", section: "prices", help: "Two-letter country code. Sets the currency and the stores.", words: "country currency" },
  { title: "Stores to show side by side", section: "prices", help: "The wishlist shows each one's price next to the best price, and the price history graph draws a line for each.", words: "shops compare" },
  { title: "Show key shop prices", section: "prices", help: "Key shops sell activation keys, so check the seller before you buy.", words: "GG.deals CDKeys Loaded Kinguin" },
  { title: "Stores to leave out", section: "prices", words: "exclude hide shops" },
  { title: "Price services", section: "prices", words: "game search IGDB GG.deals IsThereAnyDeal" },
  { title: "Game search", section: "prices", help: "Searching for games to add uses IGDB, through the server." },
  { title: "Key shop prices", section: "prices", help: "Where the key shop prices come from.", words: "GG.deals" },

  // Notifications
  { title: "Notifications", section: "notifications", help: "Price drops, release days, stale games and the weekly digest are always listed under the bell; these also send them to your phone or Discord.", words: "alerts" },
  { title: "Phone and Discord", section: "notifications", help: "Set these up under Integrations.", words: "ntfy push alerts webhook" },
  { title: "Send a test", section: "notifications", help: "Sends a test notification to the bell and to each channel that is on." },
  { title: "Count key shops for price alerts", section: "notifications", help: "When on, a key shop price at or below your target can set off an alert too. Key shops sell activation keys, so check the seller.", words: "price drops" },
  { title: "Stale game nudges", section: "notifications", help: "A message like “Still playing Hades? Last played 12 days ago.” once a game in Now playing has had no session for the stale-after days set under Goals and pace. It isn't repeated until you play it again or twice that time passes.", words: "reminder haven't played" },
  { title: "Discord posts", section: "notifications", help: "A message in your Discord channel when you start, finish, drop or shelve a game, or finish its story. It waits two minutes, so an Undo stops it. Only things from the last 7 days.", also: ["Post starts and finishes to Discord"], words: "announce share story completed" },
  { title: "Weekly digest", section: "notifications", help: "Hours this week against last, your top game, sessions, achievements, finished games, wishlist deals and stale games. Sent once, on the day and hour below, in the server's time zone.", words: "summary weekly day hour" },
  { title: "Send a test digest now", section: "notifications", help: "Sends this week's digest so far to the bell and to each channel that is on.", words: "summary" },

  // Backup and import
  { title: "Backup and restore", section: "backup", help: "Your whole tracker in one file. Keep a copy somewhere safe.", words: "export save copy" },
  { title: "Back up data", section: "backup", help: "Games, history, achievements, lookup list and settings in one file. Not your own pictures.", words: "export save copy download backup json" },
  { title: "Back up everything", section: "backup", help: "A ZIP with spreadsheet files (CSV), a full backup and your own pictures. It can be restored as it is. Accounts, passwords and keys are never in it.", words: "export backup csv zip excel sheets download games runs sessions completions achievements wishlist notes lists" },
  { title: "Restore from file", section: "backup", help: "A .zip from Back up everything, a .json from Back up data, or a daily .json.gz. You confirm before anything is replaced.", words: "import upload" },
  { title: "Daily backups", section: "backup", also: ["Automatic backups"], help: "A backup is written every day and the last 14 are kept. Your own pictures aren't in them.", words: "automatic back up now" },
  { title: "Restore test", section: "backup", help: "After each daily backup the file is unpacked and restored in a trial run that is always undone, to prove it works. Failures send a notification.", words: "test latest backup verify" },
  { title: "Import", section: "import", help: "Bring in data from the old spreadsheet or a list of your games. You see a plan first and nothing changes until you confirm." },
  { title: "seed-data.json", section: "import", help: "The JSON export of the spreadsheet.", words: "import old spreadsheet" },
  { title: "Sheet export", section: "import", help: "One .xlsx file, or one .csv per tab (named after the tab).", words: "import excel csv google sheets template" },
  { title: "Import a game library", section: "import", help: "Any CSV or JSON list of games: a Heroic and Lutris export, a Playnite export, or a file you made yourself.", words: "playnite list csv json" },
  { title: "Activity log", section: "activity", help: "Your latest changes from you, the API and imports. Most can be undone.", words: "history undo recent changes" },
  { title: "Start fresh", section: "start-fresh", help: "Deletes every game, completion, achievement and lookup item. Your settings stay. A backup is saved first, so you can restore it from Restore from file.", words: "delete everything reset wipe" },

  // Account
  { title: "Profile", section: "profile", help: "Who you are in the app, and how you sign in.", words: "account" },
  { title: "Picture", section: "profile", help: "Any image. It's shrunk to a small square before it's saved on your server.", words: "avatar photo" },
  { title: "Display name", section: "profile", help: "Shown in the sidebar and the activity log." },
  { title: "Username", section: "profile", help: "3 to 32 letters, numbers, dots, dashes or underscores. Capital letters don't matter when you sign in.", words: "login" },
  { title: "Password", section: "profile", help: "At least 8 characters. Needs your current password, and signs out every other device.", words: "login change", password: true },
  { title: "Single sign-on", section: "profile", help: "Signing in through your identity provider.", words: "sso oidc", password: true, or: ["Password"] },
  { title: "Two-step sign-in", section: "profile", help: "A 6-digit code from an authenticator app after your password.", words: "2fa totp authenticator recovery codes security", password: true },
  { title: "Signed-in devices", section: "profile", also: ["Other devices"], help: "Sign out devices you don't use any more.", words: "sessions log out", password: true },
  { title: "API and about", section: "api" },
  { title: "Version", section: "api", words: "about release update" },
  { title: "What's new", section: "api", words: "whats new changelog change log updates features release notes" },
  { title: "Sign-in", section: "api", help: "Whether this app asks for a password.", words: "login authentication" },
  { title: "API docs", section: "api", help: "Open the API reference, for your own scripts.", words: "swagger reference" },
  { title: "Hermes", section: "api", help: "Set API_TOKEN in the server's .env, then send it with each request.", words: "api token bearer automation" },
  { title: "Read-only tokens", section: "api", help: "For a dashboard or script that shows your games. A token can read your games, notes, prices, stats and who you played with, but can't change anything.", words: "api token key dashboard homepage home assistant script" },
];

/** "colour" and "color" are one word to the search. */
const norm = (s: string) => s.toLowerCase().replace(/colour/g, "color");

export interface Hit extends SettingEntry {
  topic: Topic;
}

/** Every word must appear somewhere in the row's title, help, synonyms or topic. Rows whose title matches come first. */
export function searchSettings(query: string, { password = true }: { password?: boolean } = {}): Hit[] {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const found: { hit: Hit; rank: number }[] = [];
  for (const e of SETTINGS_INDEX) {
    if (e.password && !password) continue;
    const topic = topicOfSection(e.section)!;
    const title = norm([e.title, ...(e.also ?? [])].join(" "));
    const rest = norm(`${e.help ?? ""} ${e.words ?? ""} ${topic.name}`);
    if (!words.every((w) => title.includes(w) || rest.includes(w))) continue;
    found.push({ hit: { ...e, topic }, rank: words.every((w) => title.includes(w)) ? 0 : 1 });
  }
  return found.sort((a, b) => a.rank - b.rank).map((f) => f.hit);
}
