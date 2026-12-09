# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Which protocols still have no token — and what would their launch be worth?

Token Launch Radar reads a sealed snapshot of every protocol DefiLlama
tracks, works out which ones still record no token and are not a wrapped or
staked product of one that trades, and ranks them by implied launch value.
The result is a static web dashboard: the board, a detail view for every
protocol, a filter, and the steps to farm each one.

## Run it

Requires Node.js 22.18 or later. No dependencies, no network, no API keys.

```sh
node main.ts
```

By default this reads the protocol snapshot from `$MAKEFUN_INPUT_DIR`
(or `/input`) and writes to `$MAKEFUN_OUTPUT_DIR` (or `./out`). With no
snapshot present it falls back to an embedded sample snapshot so the whole
pipeline can be tried offline:

```sh
MAKEFUN_OUTPUT_DIR=. node main.ts   # writes board.json, dossier.json, dashboard/index.html here
open dashboard/index.html           # or any static file server
```

## Outputs

- `board.json` — the ranked watchlist (361 rows on the sample snapshot).
  Every row carries TVL, an implied FDV, an assumed airdrop share, a radar
  score, a farm plan and risks.
- `dossier.json` — methodology, assumptions, exclusions and the top 10.
- `dashboard/index.html` — a single static page (data embedded, renders
  with no network): sortable/filterable board, per-protocol detail view
  with farm steps, and the valuation method in plain words.
- `screenshots/` — the board, a protocol detail view, and a filtered view
  (1600×1000, sample mode).

## Method

- **Tokenless**: the snapshot records no token symbol. Wrapped/staked
  products (liquid staking/restaking categories, wrapped/staked-named
  products, and child products of tokenized parents) are excluded.
- **Implied FDV** = TVL × category multiple (approximating observed
  FDV/TVL of comparable tokenized protocols) × a bounded 7-day growth
  adjustment.
- **Radar score** (0–100): log-scaled TVL (45) + category multiple (25) +
  chain spread (15) + annualized fee yield (15).
- **Expected airdrop pool** = implied FDV × assumed community allocation
  for the category (7–15%).

Estimates, not promises: a protocol may never launch a token. Farm only
with funds you can afford to lose; smart-contract risk applies.

## License

MIT — see `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
