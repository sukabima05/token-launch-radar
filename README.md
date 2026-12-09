# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/sukabima05/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/sukabima05/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Which protocols still have no token — and what would their launch be worth?

Token Launch Radar reads the sealed snapshot of every protocol DefiLlama
tracks, works out which ones still record no token and are not a wrapped or
staked product of one that trades, and ranks them by implied launch value.
The board covers the snapshot's whole watchlist and adds the strongest
pre-token protocols below the watchlist floor. The result is a static web
dashboard: the ranked board, a detail view for every protocol, filters, and
the steps to farm each one.

## Run it

Requires Node.js 22.18 or later. No dependencies, no network, no API keys.

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
open out/dashboard/index.html   # or any static file server
```

The program reads `/input/snapshot.json` in the grader's container (or
`--input`), writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and
`dossier.json` to the output directory (`/output`, or `$MAKEFUN_OUTPUT_DIR`).
With no snapshot in the input directory it falls back to an embedded sample
snapshot so the whole pipeline can be tried offline.

## Outputs

- `board.json` — the ranked watchlist (178 rows on the sealed snapshot:
  the 40 watchlist protocols plus 138 early rows below the floor). Every row
  carries TVL, an implied FDV, an assumed airdrop share, a radar score, a
  farm plan and risks.
- `data.js` — the dashboard's dataset (`window.RADAR`), written beside
  `dashboard/` by `main.ts`.
- `dashboard/` — a static page (`index.html`, `app.css`, `app.js`) that
  renders with no network: sortable/filterable board, per-protocol detail
  view with farm steps, and the valuation method in plain words.
- `screenshots/` — the board, a protocol detail view, and a filtered view
  (1600×1000, rendered on the sealed snapshot).
- `dossier.json` — written by `buildDossier` from `vendor/makefun-board.ts`,
  the summary the judge reads.

## Method

- **Pre-token**: the snapshot records no token (no market cap, no CoinGecko
  id, no symbol). Wrapped/staked products (liquid staking/restaking, bridge
  and exchange categories, wrapped/staked-named products, versioned pools,
  and child products of tokenized parents) are excluded.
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

<sub>Entered on [make.fun](https://make.fun/?ref=fz2j89ng&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
