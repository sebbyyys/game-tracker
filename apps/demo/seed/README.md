# Demo seed

`demo-seed.json` is invented demo data: real, well-known game titles with made-up personal
progress, scores, notes, prices and dates (fixed, anchored to 2026-12-15). Nothing in it comes from
a real user's data. Developers, series and critic scores (Metacritic) are the games' real ones.

Contents: 21 owned backlog games, 12 wishlist games (`owned: false`, 2 with 2027 release dates),
5 now playing, 22 completions of 21 games (over 2025 and 2026; Hades was finished twice, so two runs can be
compared), 89 achievements over 12 games (two of them in the backlog, one not started), run notes and area history on Silksong and Hades, 4 lookup items.
Owned games carry what was paid for some of them (`paidMinor`, `paidCurrency`), and a few runs and completions who
they were played with (`playedWith`, made-up first names).
It validates against `seedFileSchema` (`packages/core/src/import/seed.ts`).

Every date is shifted so that 2026-12-15 becomes the day of the visit. Play sessions and two unlocks fall on that
day, so the current week is never empty.

Three top-level keys are read only by the demo (the seed schema ignores unknown keys): `demoExtras` (below),
`demoIcons` (achievement name to icon motif) and `demoPinned` (the title pinned on the dashboard and Now playing).

## `demoExtras`

The seed format cannot express prices, tiers, etc., so a top-level `demoExtras` object holds them,
keyed by exact game title (the seed schema ignores unknown keys). Every field is optional:

```json
"<title>": {
  "price": { "store": "Steam", "priceMinor": 1499, "regularMinor": 2999, "currency": "GBP",
             "history": [{ "at": "2026-10-01", "priceMinor": 2999 }] },
  "priceTargetMinor": 1500,
  "protondbTier": "gold",
  "deckStatus": "verified",
  "releaseDate": "2027-03-12",
  "tags": ["co-op"],
  "genres": ["Action", "Adventure"],
  "developers": ["Supergiant Games"],
  "series": ["Hades"],
  "criticScore": 93,
  "steamPlaytimeMin": 1290,
  "ongoing": true,
  "goingFor": ["Achievement name"],
  "sessions": [["2026-12-15", 90]]
}
```

Bump `DEMO_SEED_VERSION` in `apps/demo/src/seed.ts` whenever this file, `demoExtras` handling or the seed games'
covers change; visitors with an older demo in their browser then get it wiped and re-seeded on their next visit. The same
happens to a demo seeded 7 or more days ago (`STALE_DAYS` in `worker.ts`), so its dates stay current; edits made in it
are lost, and the notice bar says it started over.

## `catalogue.json`: the games the demo can look up

The demo asks no store anything, so adding a game there fills in its details from a short list: the games in
`catalogue.json` (about 40, none of them in the seed) plus the seed's own (`src/lookup.ts`). `title`, `summary`
(our own words, never a store's text) and the lengths are written by hand; the lengths are rounded, **approximate**
typical minutes, left out where a game has no end or none is sure. Everything else is Steam's public store data,
added by `node apps/demo/scripts/fetch-catalogue.mjs` (not part of CI; `--force` asks again); a fact Steam doesn't
give is left out. `seedDates` holds the store's release day of the seed's games, which the seed doesn't carry.

To add a game: write its title, summary and lengths, run `fetch-catalogue.mjs`, then `fetch-covers.mjs`. Keep the
list in the order it is in and add at the end, for the reason below. No `DEMO_SEED_VERSION` bump is needed: the list
is not seeded data.

## Covers

`apps/demo/public/covers/` holds the games' Steam header and library hero images (header only for the catalogue's
games, which come after the seed's in the manifest) plus `manifest.json`
(title to Steam app id and folder). They are fetched once by hand with `node apps/demo/scripts/fetch-covers.mjs`
(not part of CI) and committed, so the demo never contacts Steam. It only fetches what is missing and removes
folders of games no longer listed; `--force` fetches everything again. Every listed game should have art,
so add an app id to the script's `OVERRIDES` when a title isn't found, and check the pictures are the right game.
The seed loader marks each covered game's art as found and stores its manifest position in `artVersion`;
the demo's art-URL resolver (`apps/demo/src/covers.ts`) turns that into `covers/<folder>/<kind>.jpg`.

Game cover images are the property of their respective publishers, shown via Steam.

## Icons and profile picture

`apps/demo/public/art/` holds the demo's own drawings: the achievement icons (a colour and a grey version of each
motif) and the "Demo player" picture. Redraw them with `node apps/demo/scripts/make-art.mjs`. They are not any
game's artwork.
