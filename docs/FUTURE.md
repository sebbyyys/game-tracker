# Possible future work

## Achievements for every Steam game

Sync the full achievement list for every tracked game with a Steam app id, backlog included. Right now only playing and completed games get their list automatically, plus any game you switch on by hand in its Achievements tab.

Ideas parked for later. Sizes: S (under an hour), M (a few hours), L (a day or more).

## Everyday use
- Quick log from the phone home screen: PWA shortcuts such as "+30m to pinned game" and "Start session" (M)
- Session timer for non-Steam games: Start/Stop that survives closing the tab and logs into the current run (M)
- Bulk actions on Now Playing and Completed: shelve, drop, edit several at once (S)
- Desktop keyboard shortcuts: n new game, l log time, / search, g b go to Backlog, ? help (S)
- Command palette also finds achievements and run names (S)
- Bigger, tappable heatmap cells in the game drawer's Calendar tab (S)

## Insights
- Wrapped per run: replays this year, longest run, most-shelved game, fastest vs HowLongToBeat (M)
- Backlog forecast: clear date at current pace, and what fits this month (M)
- Stale nudge: "still playing X?" via ntfy/Discord after N idle days, with Shelve/Drop links (S)

## Achievements
- Monthly achievement goals with a progress ring on the Dashboard (S)
- RetroAchievements sync (official API, free key) (M)

## Data and safety
- Nightly restore test of the latest backup into a temporary database, warning on failure (S)
- Merge duplicate games, combining runs, achievements and time, with undo (M)
- Export runs and reviews as a Backloggd-style CSV (S)

## Runs
- Run header card: cover background, name, result badge, dates, "21h over 18 days" and a progress ring to the run's target (S)
- Run stats: days played, sessions, average and longest session, hours per week, longest streak, gap since last played, pace vs HowLongToBeat (M)
- Run timeline: a bar per played day, shelve/resume marks, achievement unlocks as dots; click a day to see and edit its sessions and achievements (M)
- Pace chart: cumulative hours against the HowLongToBeat line, with a likely finish date (M)
- Activity patterns: favourite weekdays, and time of day for timed sessions (S)
- Run vs run comparison: hours, days taken, score, achievements side by side; score and review history across runs (M)
- Achievements earned in a run, the rarest one, and milestones such as "50% on day 6" (S)
- Dated notes on the run timeline (journal) and "where you're up to" history (M)
- Split or merge runs, with undo (M)
- Share card: an image summing up a finished run (M)

## Dashboard and Wrapped
- Dashboard with more impact: a hero for the pinned game (full cover, run progress, last session), this week vs last week, streaks, a small heatmap of the year, recent achievements and the next likely finish, in a clearer layout for both styles (M–L)
- Wrapped / year at a glance rework: a story-style sequence of full-screen cards (total hours, top games by hours, busiest month and day, runs finished, replays, rarest achievement, longest session, best-scored game, genres and platforms), month-by-month strip, comparison with last year, and a shareable summary image (L)

## Backlog
- "What next" ranking from priority, length, time waiting and price/ownership (M)
- Saved filter views such as "Short and owned", "Switch only", "Under 10h" (S)
- Mood tags (chill, story, co-op) used by Pick for tonight (S)

## Completed
- Gallery view: cover wall by year with score and 100%/Mastered badge, run summary on hover (M)
- Score distribution and best-of lists per year and genre (S)

## Wishlist
- Price history chart in the drawer, lowest ever and "good deal now" (M)
- Release calendar of upcoming launches by month (M)

## Calendar
- Cleaner, better-looking calendar page: fix layouts that look off in some views (month/week/day, phone, both styles) (M)
- Week summary card on click: hours, games, achievements (S)
- Play goals (hours a week, a game a month) with progress on the calendar (M)

## Game drawer
- One combined timeline: added, started, runs, sessions, achievements, completions, price changes (M)
- Related games: same series or developer, what's in the backlog or wishlist (M)

## Phone
- Bottom-sheet quick actions: log time, end run, pin (M)
- Swipe gestures on rows: shelve, complete (M)

## Notifications and integrations
- Weekly digest via ntfy/Discord: hours, achievements, wishlist deals, stale games (M)
- Discord status: "Playing X — run 2, 14h in" (M)
- More Hermes API commands: "log 2h to Enshrouded", "what should I play tonight?" (S)

## Settings and data
- One-click full export (CSV/JSON per section) and a "check my data" page for missing lengths, duplicates, odd hours (M)
- Two-step sign-in (TOTP) before the app is reachable from outside the home network (M)

## Third-party time tracking (next up)
Works like the Steam sync: one token-protected endpoint where a source reports either a running total (only new time counts) or start/stop sessions; time is split by day, goes into the open run, and closed runs get the Continue / New run / Ignore prompt. Each outside name (Prism instance, Playnite game, server player) is linked to a game once under Settings → Time sources → Unlinked; the page shows each source, its last report, pause and remove. One migration: sources table + game links; play-time rows record their source.
- Prism Launcher: copy-paste pre-launch / post-exit commands per instance, exact sessions (M)
- Playnite: copy-paste "on game stopped" script reporting totals; covers Xbox PC, Epic, GOG, emulators (M)
- Minecraft server: hourly read of world/stats play time (read-only mount; compose change needs approval) (M)
- In-app session timer: Start/Stop for consoles and anything without a source (M)
