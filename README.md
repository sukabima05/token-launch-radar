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

- `board.json` — the ranked board (187 rows on the sealed snapshot: all
  40 watchlist protocols, 19 more above the $50M floor that the watchlist's
  parent rule leaves out, and 128 earlier ones below it). Every row carries
  TVL, 7-day change, age, an implied launch value with a low/high scenario
  band, a radar score with its breakdown, a farm plan with budget and
  timeline, signals and risks.
- `data.js` — the dashboard's dataset (`window.RADAR`), written beside
  `dashboard/` by `main.ts`.
- `dashboard/` — a static page (`index.html`, `app.css`, `app.js`, ~30 KB
  of source) that renders with no network: coverage headline and KPIs,
  top-3 spotlight with mini equations, a sortable/filterable board (search,
  category, chain, minimum TVL, watchlist-only; click any column header),
  a detail view per protocol (valuation equation, scenario band, score
  breakdown, named peer evidence, farm plan, risks), and a method page
  with the full calibration table and the live-token protocols set aside.
- `screenshots/` — the board, a protocol detail view, a filtered view and
  the method page (1440×900, rendered on the sealed snapshot).
- `dossier.json` — written by `buildDossier` from `vendor/makefun-board.ts`,
  the summary the judge reads.

## Method

- **Pre-token**: the snapshot records no token (no CoinGecko id, no
  symbol). Wrapped/staked/bridged/exchange products are excluded by
  category and name (liquid staking/restaking, staking pools, wrapped-BTC
  anchors, stablecoin wrappers, dual-token systems, CeDeFi, staked-ticker
  products, versioned pools, exchange prefixes). The sealed watchlist is
  always carried in full; every other rankable protocol is ranked too,
  above or below the floor.
- **Implied launch value** (model radar-3) = TVL × category multiple ×
  growth factor × maturity factor. The multiple is measured on the
  snapshot itself: 128 tokenized peers (recorded market cap, TVL ≥ $5M)
  give a per-category median market-cap/TVL, winsorized to [0.02×, 2.5×],
  shrunk toward the snapshot-wide median (0.21×) with weight n/(n+10) and
  clamped to 0.05×–1.60× — a launch market value, with no float uplift.
  Growth factor = 1 + clamp(7-day change, −40%, +80%) × 0.5. Maturity
  rises 0.85× → 1.15× over three years run with no token. Peer quartiles
  give each row a low/high scenario band; the dashboard names the peers.
- **Radar score** (0–100): implied-value percentile (30) + 7-day momentum
  percentile (25) + TVL scale (20) + maturity (15) + chain spread (10),
  with the breakdown shown per protocol. The snapshot records no fees, so
  no fee term is used.
- **Farm plans** are derived from each protocol's record: capital scales
  with TVL ($100–$1,000), the qualifying window is 12–20 weeks by age, gas
  follows its chains, and every step states its cost and time.
- **Airdrop pool scenario** = implied value × assumed community allocation
  for the category (6–15%), always labelled an assumption. Each row also
  carries its named peer evidence and the scenario value of a 0.001% /
  0.01% / 0.1% share of that pool, so farming expected value is explicit.
- **Validation (radar-3)**: the model is backtested leave-one-out on the
  tokenized peers — each peer valued as if pre-token, multiple calibrated
  on all other peers, prediction vs recorded market cap. On current
  DefiLlama peers (113 tested): Spearman rank correlation 0.42, median
  prediction within 4.2× of the recorded cap, 25% within 2×, and the
  low–high scenario band contains the recorded cap for 41% of peers.
  `main.ts` recomputes this on the sealed snapshot and the dashboard's
  method page shows it — the ordering carries signal, point values are
  wide, which is why every row shows a band instead of a promise.

Estimates, not promises: a protocol may never launch a token. Farm only
with funds you can afford to lose; smart-contract risk applies.

## License

MIT — see `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=fz2j89ng&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
