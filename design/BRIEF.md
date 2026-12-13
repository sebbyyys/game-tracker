# Mockup brief (shared by directions B and C)

You are building one static HTML mockup of a self-hosted **Game Tracker** web app: Dashboard plus one table view (Backlog). It replaces a personal Google Sheet: one user, on desktop at 1440px+ and on a phone. The user saw direction A (`design/mockup.html`, dark petrol + marigold, Hubot/Mona Sans, left rail, a goal bar of slots, a grouped stat panel and two columns of panels). They asked to **change palette, typography, dashboard layout and table density, and see a clearly different direction.** Your result must not look like A or like a reskin of it.

## Data and content (use it all, real values only)
- Load `design/mockup-data.js` (`window.SEED`: backlog rows with bucket/score/rank/age, nowPlaying, completed sorted newest first, months, byLength, byEra, scores, platforms, noPlatform). Read `design/mockup.html` to see how A computes the tile values from it, and copy those computations; the numbers must match A.
- Quick-facts values (precomputed, already correct):
  - Longest unplayed: Black Desert, 93h 04m. Shortest: Metal Gear Solid V: Ground Zeroes, 1h 53m.
  - Oldest: Half-Life (1998). Newest: 007 First Light (2026).
  - Latest 10/10: Grand Theft Auto VI, 25 Nov.
  - Replays waiting: 36. Wishlist: 14.
  - Average pace vs HLTB: 129% (6 games).
  - Achievements: 4 of 7 (57%). Finished this month: 2 (December).
- Dashboard must show:
  - 12 summary values:
    - Backlog 111 (97 owned, 14 wishlist)
    - Now playing 4 (hours left)
    - Completed all time 32 (1 at 100%, 4 from backlog)
    - Done in 2026: 32 (goal 40, 80%)
    - Avg score 8.9 (7 rated, 5 at 9+)
    - Hours logged 150h 18m (21h 28m per finished game)
    - Backlog hours 2,118h 53m (9,129h 32m for 100%)
    - Time to clear 4.1 yrs (at 10 hrs a week)
    - Avg backlog game 19h 05m
    - Quick wins 28
    - Days since last finish 1 (game name)
    - On pace for 34 (2.8 a month)
  - The goal progress (32 of 40).
  - Now playing: game, target, progress bar, hours left, last played, and a way to add time.
  - Up next: top 8 by pick score, with HLTB main, length, score and weeks at 10 h/wk.
  - Recent completions: 10, with date, score, stars, hours and platform.
  - Quick facts.
  - Completions by month: chart plus a way to see the table (games, hours, avg score, total row).
  - Backlog breakdowns by length, priority and release era, each with games, hours and share.
  - Score distribution 10→1 with count and share.
  - Completed by platform (games, hours, avg score, plus "3 with no platform set").
- Backlog view, a dense table:
  - Columns: select, pick rank, title (DLC / wishlist / played-before markers), release year + age, platform, priority (click to edit), HLTB main, 100%, 100%÷main as `2.5x`, length bucket, pick score.
  - Toolbar: title filter, owned/wishlist toggle, platform, priority, length and type filters, and a shown count.
  - Sticky header, sortable headers, row hover, keyboard row navigation (↑/↓/j/k, space to select).
  - A bulk-edit bar when rows are selected (set priority, set platform, owned, clear).
- Navigation for 7 sections, in this order: Dashboard, Now Playing, Backlog, Completed, Achievements, Lookup, Settings. Other sections may be placeholders. Include a Ctrl/⌘K search affordance.

## Formats
- Durations always `Xh MMm` with zero-padded minutes and thousands separators (`2,118h 53m`, `4h 05m`).
- Missing values show "—".
- Tabular numerals in table columns and axes. Proportional numerals for big standalone figures.
- British English, sentence case, plain words. No marketing copy, and none of "Unlock", "Supercharge" or "Seamless".

## Must
- Dark mode by default plus a real light mode (a toggle, and `?theme=light` in the URL), both designed separately.
- **Compute WCAG contrast for every text/background pair in both themes and keep every one ≥ 4.5:1**, or ≥ 3:1 for large text and for chart marks. Put the token table with the ratios in a comment at the top of the CSS.
- Self-hosted fonts only. Get the woff2 with `npm pack @fontsource-variable/<name>` (or `@fontsource/<name>`) into the scratchpad, copy the needed latin woff2 into `design/fonts/`, and use local `@font-face`. **No requests to outside domains, no CDNs.** Icons are inline SVG (Lucide paths are fine).
- Phone layout at 390px:
  - Nothing overflows the page horizontally.
  - Navigation fits a phone.
  - Now Playing on a phone is a list of rows where logging time takes two taps (e.g. tap "+ time", tap "1h"). No sideways-scrolling table for it.
  - The Backlog table may hide columns on a phone.
- Charts follow the dataviz rules:
  - Bars ≤ 24px thick, 4px rounded data end, square at the baseline.
  - 1px solid recessive gridlines, a value label at the bar tip (selective), zero draws nothing.
  - Text in text colours, never series colours. Hover tooltips. No dual axis, no rainbow.
- `prefers-reduced-motion` respected. Motion is short and purposeful: at most one orchestrated moment on load.
- Visible keyboard focus.

## Avoid (the user's explicit list plus the design skill's "AI default" tells)
- Purple/indigo/violet anywhere, gradients, gradient text, glassmorphism, blurred blobs, glows, neon on near-black.
- A grid of identical rounded cards, each with an icon in a tinted circle and a big number. Emoji. Default Inter/system-ui. Everything at one weight.
- Over-rounded corners, heavy shadows, nested boxes. Badges and pills on everything. Rainbow status colours.
- Warm cream background with a serif display and terracotta accent. Near-black with an acid-green or vermilion accent. Broadsheet hairline newspaper layout. The SaaS card kit.
- Tracked-out ALL-CAPS eyebrow labels. Meta strings joined with middle dots ("A · B · C"). "WORD — fragment" labels. A monospace face for small data labels. "→" appended to links.
- Numbered markers (01/02/03) on things that aren't a sequence.
- Anything from direction A: the petrol + marigold palette, Hubot Sans or Mona Sans, the left rail with counts, the 40-slot goal bar, the grouped stat band.

## Process
1. Write a short token plan in a comment at the top of your HTML: 4–6 named hex colours per theme, type roles, and the layout concept with an ASCII wireframe. Then review it against this brief and A, and revise anything generic.
2. Build `design/<your-file>.html`, self-contained except for `mockup-data.js` and `fonts/`. A dev server already serves `design/` at http://localhost:4173. Views are switched by hash: `#dash` and `#backlog`.
3. Screenshot with Playwright (already installed at the project root): `@playwright/test`'s `chromium`, with the script in the scratchpad. Copy it into the project root to run it (so the module resolves), then delete the copy.
   - Shoot: dash and backlog × dark and light × 1440x1000 and 390x844 (deviceScaleFactor 2). Dash full page.
   - Save into `screenshots/<your-direction>/`.
   - Log console errors and any request not to localhost:4173. Both must be empty.
4. **Look at every screenshot yourself.** Fix clipping, overflow, collisions, cramped or wrapped numbers, contrast and misalignment. Iterate until clean. Take one last look as a demanding design lead and remove one unnecessary decoration.
5. Reply with: the file path, the token plan (palette with contrast ratios, fonts and why), the layout concept in 3–4 sentences, and the screenshot paths.
