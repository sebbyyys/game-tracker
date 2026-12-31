# What's new

What has changed in Game Tracker, newest first. The app shows this list on its What's new page.

## 2026-12-31

### A tidier Achievements page (round 70)
- Steam games get their full achievement list, locked ones too, straight after an import. One game Steam won't answer about no longer holds up the others, and **Sync all** also reads backlog games that were never read.
- Until a game's locked achievements are loaded it no longer looks complete: it says so instead.
- **By game** is split into sections: playing, completed, backlog you've started, and not started. Every view can be filtered by where a game stands.
- **Grid** now shows one card for each game, with its cover, progress and latest unlocks.
- **Timeline** is a real timeline: a line with a dot for each day, marks for months and years, and buttons to jump to a year.

## 2026-12-30

### Artwork comes back by itself (round 69)
- A picture that fails to load is asked for again, so it comes back without **Refresh art** or reloading the page.
- A download that fails is no longer taken to mean a game has no picture. It is tried again later, and a picture file that has gone missing is fetched again.
- **Refresh art** now keeps the old pictures until the new ones have arrived.

### Hours from before a run (round 68)
- Starting a game you have **Played before** now gives the run only what you play from then on. The hours Steam had already counted stay in the game's total. The start window asks, so you can still make them part of the run.
- To put right a run that shows your whole Steam total, open the game's **Runs** tab and press **Leave it out**. The same button is in **Story finished** and **Mark complete**, and there is Undo.
- No run changes by itself. A game you were halfway through when you set the tracker up keeps its hours.

## 2026-12-29

### Looks that fit you (round 67)
- In **Settings**, **Appearance**, each style is now shown with a small picture of your own dashboard: the game you last played and your week, in your theme and colours.
- **Change with the time of day** switches style and theme at two times you set, for example light by day and dark in the evening. It is off until you turn it on and is kept on that device. A pick by hand holds until the next change, and it waits while a window or a text field is open.
- **Classic** can have an accent colour, for the main button, the current page, Now playing and the calendar. **Original** is Classic as it was.
- In a game's window, the **Tab** key no longer slips out of it while the game is loading.

## 2026-12-28

### Simpler Midnight, Lamplight and Handheld (round 66)
- The **Dashboard** in these three looks is much shorter. Hours this week, your goal for the year and what's up next are each said once.
- **Midnight**: this week and your goal sit together beside the big card, Play rhythm is beside Up next, and the charts are in one **Stats** card at the bottom.
- **Lamplight**: your goals are two slim lines and Recently finished sits beside Stats. On **Now playing**, each game has a wide picture that fades into the page.
- **Handheld**: one screen holds the numbers. Pick a tab, or press **L** and **R**. On **Now playing** your games look like cartridges, and on the **Backlog** the shelf starts higher up.
- Nothing is gone. Every panel that left is under **Edit dashboard**, **Add chart**.
- If you changed your dashboard before, it stays as you made it. To get the new one, press **Edit dashboard**, then **Reset to default**.
- Text is easier to read, with stronger contrast for the faint parts.
- On a phone, **View**, **Add game** and **Pick for tonight** fit on one row on Now playing.
- A goal for hours a week or a month now shows the same time as your total, not a rounded one.

## 2026-12-27

### Simpler main pages (round 65)
- The **Dashboard** is much shorter in Classic and Midnight. The charts share one **Stats** card with tabs: Time played, Finished, Backlog, Genres and Timeline. Every old card is still under Edit dashboard, **Add chart**.
- If you changed your dashboard before, it stays as you made it. **Reset to default** gives you the new one.
- **Now playing** shows each game once: the big card on top, the others below it. Layout, sort and Select are in one **View** menu, and the rarer buttons are under **More**.
- **Backlog** has one bar: search, **Filters** and **View**. Sort, columns, density, saved views, export and Select are in View. The forecast opens from the line beside the title.
- One **Next** order everywhere. It weighs a game's priority, how short it is and how long it has waited, and each game says why it is where it is. Ongoing games come last. Up next and **Pick for tonight** follow the same order.
- The **Pick rank** and **Pick score** columns are off to start with. Turn them on again under View, Columns.
- The Backlog's "Wishlist only" filter is gone, as the **Wishlist** has its own page.
- On a phone, more games fit on the screen, and Sync Steam and Edit dashboard are under **More** on the Dashboard.

### Fixes and tidy-up (round 64)
- **Pace per week** counts only what you've played since you started the run, over at least a week. Old Steam hours no longer make it huge, and the estimated finish follows.
- When a game you're waiting for is moved to another day, its **release date** now moves too, and Activity shows the old and new dates. A game that leaves early access is noticed as well.
- A saved view on the Backlog turns on and off with a click. Deleting one is in the **View** menu, under Manage views, and you can undo it.
- **Mark complete** ticks Mastered for you only when every achievement is unlocked.
- A finished game shows your **review** on its Overview.
- Search opens empty every time.
- Clearer names for backups and exports: **Back up data**, **Back up everything** and **Export CSV**.

### A page for what's new (round 63)
- **What's new** lists every update, with a search box. Open it from Settings, under API and about, or by searching with Ctrl+K.
- After an update, **What's new** shows in the sidebar until you've opened it. On a phone there is a dot on More.

## 2026-12-26

### Backups that carry your own pictures (round 62)
- **Export everything** now includes the covers, banners, list covers and platform icons you added yourself, and the ZIP can be restored as it is. The other backups still leave pictures out.
- An achievement's unlock date can't be in the future.
- On a phone, the ten score buttons stay on one row.

### Live mode for a Linux gaming PC (round 61)
- Close a game and the tracker usually knows within a minute or two, with the hours you really played it.
- It is part of the launcher script, `gt-launchers.py`. Settings, Time sources has the steps.
- The script can also fill in the hours of the day for games you played before you set it up.

### Forgot to press Start? (round 60)
- When you've been playing a game that isn't in Now playing, a small card offers to add it, with the time on the right days.
- It also spots Steam games that aren't in your tracker yet.
- **Not now** and **Never for this game** keep it quiet.

### Play time from before you pressed Start (round 59)
- Starting a game keeps the Steam time it already had. Games that lost those days are repaired at the next sync.
- **Log time** works for any game you own and any past day. The calendar has **Another game…** for this too.
- **Add a past run** in a game's Runs tab adds one you played before you had the tracker.

### Read-only tokens (round 58)
- Let a dashboard or script read your games without being able to change anything. Make one in Settings, under API and about.

### Story time on any run, and Discord posts (round 57)
- Add or change the day you finished the story, and how long it took, on any run in the Runs tab.
- Post to Discord when you start or finish a game. It is off until you switch it on, and Undo within two minutes stops the post.
- A signed webhook can tell a service of your own the same things.

### What a game cost, and who you played with (round 56)
- Note what you paid and see the cost per hour. Both can be columns in the tables.
- Note who you played with on a run or when you finish a game.
- Two optional Dashboard cards: **What you spent** and **Who you play with**. Turn them on under Edit dashboard.

### Release dates in your own calendar (round 55)
- **Add to my calendar**, in the calendar's Releases view, gives you a private link for your calendar app, or a file to download.

### Story hours beside total hours (round 54)
- **Story finished…** notes when you finished the story while the game stays in Now playing.
- **Continue for 100%** takes a finished game back to Now playing without counting it twice.

## 2026-12-25

### More for lists (round 53)
- See a list as rows, covers or details, sorted and filtered. Each list remembers its own view.
- Give a list a cover from a game's art or a picture of your own.
- Add several games to a list at once.

### Small polish (round 52)
- Right-click on a selected row acts on every selected game.
- Dates that can't be used now say why.
- Calmer motion throughout, and less of it if your device asks for reduced motion.

## 2026-12-24

### The time of day you play (round 51)
- The Dashboard and calendar show when in the day you play, where Steam, a launcher or the timer recorded it.
- Purchase dates find the copy you bought even when an old subscription had the game too.

### Playing habits (round 50)
- An optional Dashboard card: your usual week, how the last 90 days compare and which weekdays you play on.
- Achievements are read within about 10 minutes of playing.

### Split or merge runs (round 49)
- Split a run in two at a day, or merge it with the one before. You see a preview first, and can undo it.

### Purchase dates from Steam (round 48)
- Set when you got your games from Steam's own licence list, by choosing its file or pasting the text.

### A demo that fills in details (round 47)
- Adding a game in the online demo fills in its details, like the real app does.

### Warmer light mode and high contrast (round 46)
- Light mode in Classic and Midnight is softer, more like paper.
- **Contrast**, in Settings under Appearance, has a High setting with stronger text and borders.

### Lists, and Export everything (round 45)
- Make your own lists, numbered or not, and drag to reorder them.
- **Best of** lists by year and genre come from your own scores.
- **Export everything**, in Settings under Backup and import, downloads your data as spreadsheet files with a backup inside.
- Restoring a backup now keeps each run's name, ending, end date and review.

### Add games from your Steam licences (round 44)
- Games in Steam's licence list that you don't track yet can be added from there.

### Got it on (round 43)
- The old "Added on" date is now **Got it on**, the day you got the game. Add game asks for it.

## 2026-12-23

### Everyday use (round 42)
- Search groups its results, has **View all**, and suggests a title when you're close.
- Filter choices show how many games each would give, and **Clear filters** brings an emptied list back.
- Undo says exactly what it brought back.
- Now playing takes a soft wash of each game's art colour.
- New Dashboard card: **New or older games**.

### More about each game (round 41)
- One timeline per game in Play history: added, started, days played, achievements, notes and finishes.
- A game's Overview has its latest Steam news, related games and the critics' score.

### More about each run (round 40)
- Compare two runs side by side, and see which achievements you earned in each.
- Keep dated notes on a run, and a history of the areas you've been in.

### Looking back (round 39)
- The Dashboard sums up your week in one sentence.
- New Dashboard cards: **Looking back**, **Backlog age** and **Genres**.

### Sounds, Sync Steam and wider columns (rounds 36 to 38)
- Optional sounds for finishing a game, logging time, achievements and goals. Turn them on in Settings, under Appearance.
- **Sync Steam** for one game or for everything. Mark complete syncs the game first.
- Drag the edge of a table header to resize its column. Double-click puts it back.

### New icons (round 35)
- The app has its own icons, drawn differently for each style, and pictures on empty pages.

### Share cards (round 34)
- Make a picture of a finished game or of your year. It is made in your browser and nothing is uploaded.
- New installs get a short Get started guide.

### Settings in topics (round 33)
- Settings is split into topics, with a search box.
- The launcher script can read play time from Prism Launcher.

### Better covers, and progress is optional (round 32)
- Each game keeps a tall cover and a wide banner, and you can adjust how each is framed.
- **Progress towards game length** is one setting. When it's off you see time played and the game's length, with no percentages.

## 2026-12-22

### Made for phones (round 31)
- Swipe a row for quick actions, search from the bottom of the screen and log time by typing it.
- New games get their art, details and Linux ratings on their own.
- Choose a default platform for new games in Settings.

### Two new styles and launcher time (round 30)
- **Lamplight** and **Handheld** join Classic and Midnight, and Midnight has a new design. Pick one in Settings, under Appearance.
- Play time from Heroic and Lutris.
- Games can open in the middle of the screen or at the side.
- Log time by typing it in search, such as "silksong 45m".

### Cover wall, releases and Check my data (round 29)
- Completed has a cover wall, grouped by the year you finished.
- The calendar has a **Releases** view.
- **Check my data** finds games with something missing or wrong.

## 2026-12-21

### Pace, forecast and good deals (round 28)
- A pace graph for each run.
- The Backlog can estimate how long it would take to clear.
- The Wishlist marks good deals and draws your target and the lowest price on the graph.
- Hermes can send spoken-style commands.

### What next, digest and more ways to sign in (round 27)
- **What next** ranks your backlog, and **Up next** keeps the top few in view.
- A weekly digest, and a nudge about games you've left for a while.
- Sign in through Pocket ID, Authelia, Authentik or Keycloak.
- More keyboard shortcuts, and actions for several games at once.

### Dashboard and Runs tab (rounds 24 to 26)
- The game you're playing leads the Dashboard, with a strip for this week.
- Edit your goals in place, and add goals for the week or month.
- Wrapped plays as a story.
- The Runs tab has a timeline with a bar for each day, and figures for each run.

### Safer data and sign-in (round 23)
- Backups are tested every night by restoring one.
- Merge two copies of the same game.
- Two-step sign-in with an authenticator app and recovery codes.

### Time from other places (rounds 20 to 22)
- Play time from Prism, Playnite and a Minecraft server, and a session timer of the app's own.
- A cleaner calendar.
- Sync achievements for one game or all of them.

## 2026-12-18

### Runs and replays (rounds 16 to 19)
- Start a new run or continue one, name your runs, and drop or shelve them.
- Achievements can show one game at a time, and hidden ones stay hidden until you choose.
- Accent colours for Midnight.

## 2026-12-17

### Calendar and time per day (rounds 14 and 15)
- Steam play time is kept for each day, with a calendar to see it on.
- Sign in with a username, on several devices.
- Platform icons.
- Right-click menus, one editor for each game, and achievement targets.

## 2026-12-16

### Midnight, saved views and ongoing games
- **Midnight** is a second style beside Classic.
- Save the filters and sorting you use as a view.
- Mark a game as ongoing when it never really ends.
- Move and resize the Dashboard's cards.

## 2026-12-15

### Steam keeps the tracker current
- Play time and the wishlist sync from Steam.
- Add a game from a link, or share one to the app from your phone.
- Price alerts, launch days, Linux ratings and Playnite import.
- An online demo with example data.

## 2026-12-14

### Wishlist, art and achievements
- A Wishlist with prices from several stores and a price history.
- Game art found for you, and achievements synced from Steam.
- **Pick for tonight** suggests something to play.
- Gallery views for Backlog and Completed.

## 2026-12-13

### The first version
- Backlog, Now playing and Completed, in place of the Google Sheet.
