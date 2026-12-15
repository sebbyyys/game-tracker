# Demo seed

`demo-seed.json` is invented demo data: real, well-known game titles with made-up personal
progress, scores, notes, prices and dates (fixed, anchored to 2026-12-15). Nothing in it comes from
a real user's data.

Contents: 14 owned backlog games, 8 wishlist games (`owned: false`, 2 with 2027 release dates),
3 now playing, 10 completed (2025-10 to 2026-11), 12 achievements over 3 games, 4 lookup items.
It validates against `seedFileSchema` (`packages/core/src/import/seed.ts`); the plan gives
backlog 22 (incl. wishlist), playing 3, completed 10, achievements 12, lookup 4, no warnings.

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
  "steamPlaytimeMin": 1290
}
```

Bump `DEMO_SEED_VERSION` in `apps/demo/src/seed.ts` whenever this file, `demoExtras` handling or the covers
change; visitors with an older demo in their browser then get it wiped and re-seeded on their next visit.

## Covers

`apps/demo/public/covers/` holds the games' Steam header and library hero images plus `manifest.json`
(title to Steam app id and folder). They are fetched once by hand with `node apps/demo/scripts/fetch-covers.mjs`
(not part of CI) and committed, so the demo never contacts Steam. Games Steam doesn't list under their title keep an
initials tile. The seed loader marks each covered game's art as found and stores its manifest position in `artVersion`;
the demo's art-URL resolver (`apps/demo/src/covers.ts`) turns that into `covers/<folder>/<kind>.jpg`.

Game cover images are the property of their respective publishers, shown via Steam.
