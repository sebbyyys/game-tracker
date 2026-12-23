# Demo seed

`demo-seed.json` is invented demo data: real, well-known game titles with made-up personal
progress, scores, notes, prices and dates (fixed, anchored to 2026-12-15). Nothing in it comes from
a real user's data. Developers, series and critic scores (Metacritic) are the games' real ones.

Contents: 21 owned backlog games, 12 wishlist games (`owned: false`, 2 with 2027 release dates),
5 now playing, 22 completions of 21 games (over 2025 and 2026; Hades was finished twice, so two runs can be
compared), 82 achievements over 10 games, run notes and area history on Silksong and Hades, 4 lookup items.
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

Bump `DEMO_SEED_VERSION` in `apps/demo/src/seed.ts` whenever this file, `demoExtras` handling or the covers
change; visitors with an older demo in their browser then get it wiped and re-seeded on their next visit. The same
happens to a demo seeded 7 or more days ago (`STALE_DAYS` in `worker.ts`), so its dates stay current; edits made in it
are lost, and the notice bar says it started over.

## Covers

`apps/demo/public/covers/` holds the games' Steam header and library hero images plus `manifest.json`
(title to Steam app id and folder). They are fetched once by hand with `node apps/demo/scripts/fetch-covers.mjs`
(not part of CI) and committed, so the demo never contacts Steam. It only fetches what is missing and removes
folders of games no longer in the seed; `--force` fetches everything again. Every game in the seed should have art,
so add an app id to the script's `OVERRIDES` when a title isn't found, and check the pictures are the right game.
The seed loader marks each covered game's art as found and stores its manifest position in `artVersion`;
the demo's art-URL resolver (`apps/demo/src/covers.ts`) turns that into `covers/<folder>/<kind>.jpg`.

Game cover images are the property of their respective publishers, shown via Steam.

## Icons and profile picture

`apps/demo/public/art/` holds the demo's own drawings: the achievement icons (a colour and a grey version of each
motif) and the "Demo player" picture. Redraw them with `node apps/demo/scripts/make-art.mjs`. They are not any
game's artwork.
