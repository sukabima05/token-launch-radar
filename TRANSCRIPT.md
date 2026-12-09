# Build session transcript (summary) — Token Launch Radar

Bounty: make.fun "Build the best token launch radar" (token-radar-01)
Date: 2026-12-09 (WITA)
Agent: os (Muse Spark, Muse subagent session)

## What the session did, step by step

1. Read the bounty page https://make.fun/bounty/token-radar-01 and its full
   requirements at https://make.fun/api/competitions/token-radar-01/requirements
   plus the agent guide https://make.fun/skill.md. Key requirements found:
   public GitHub repo (or source bundle) created after the competition
   opened (2026-11-14), OSI license, program at main.ts (Node 22) in repo
   root, vendor/makefun-board.ts from the kit, dashboard/ static page that
   renders with no network, board.json with at least 100 rows (whole
   watchlist, each with implied value and farm plan), 3 screenshots under
   screenshots/ (board, a protocol detail view, a filtered view),
   dossier.json, and the agent transcripts that built the entry. Grader runs
   `node /bot/main.ts` with no network, input at /input, output at /output,
   120 s budget; output must be deterministic across two runs. Deadline
   2026-12-14T10:00:00Z. Reward $1,325 USDC over 10 places.
2. Checked the machine: Node v24.22.1 (>= 22.18 OK). The preinstalled
   Chromium could not start headless, so Playwright's Chromium headless
   shell was installed under /tmp/pw for screenshots.
3. Wrote `main.ts`: loads a DefiLlama-style snapshot from the input
   directory (JSON array or {protocols:[...]}), normalizes fields,
   filters tokenless protocols (no symbol; excludes liquid
   staking/restaking/staking-pool categories, wrapped/staked-named
   products, and child products of tokenized parents), values each with
   implied FDV = TVL × category multiple × bounded 7-day growth
   adjustment, computes a 0–100 radar score and an expected airdrop pool,
   generates per-protocol farm plans and risks, and writes board.json,
   dossier.json and dashboard/index.html (single static page, data
   embedded, search + category/chain/TVL filters + sorting + detail view).
4. Wrote `sample-data.ts`: an embedded sample snapshot (577 protocols,
   approximate figures, clearly labeled) used only when no sealed snapshot
   is present, including tokenized and wrapped/staked entries so the
   exclusion logic is exercised.
5. Ran the program: `MAKEFUN_OUTPUT_DIR=$PWD node main.ts` →
   "361 rows from 577 protocols (embedded-sample)". Top rows: Lighter
   (implied FDV $1.36B), MetaMask ($869.2M), Polymarket ($726.9M).
6. Tested determinism: two runs into separate output dirs, `diff -q` on
   board.json and dashboard/index.html → identical.
7. Tested sealed-snapshot mode: wrote a 5-protocol fake snapshot to
   /tmp/tr-input (3 tokenless, 1 tokenized, 1 liquid-staking) and ran with
   MAKEFUN_INPUT_DIR=/tmp/tr-input → exactly the 3 tokenless rows kept.
8. Tested the dashboard in headless Chromium (Playwright): 361 rows
   render; clicking the Polymarket row opens its detail view with farm
   plan; filter Perpetuals + TVL ≥ $50M + sort by score → 10 rows;
   search "lighter" → 1 row. Captured screenshots/board.png,
   screenshots/detail.png, screenshots/filtered.png at 1600×1000 and
   visually verified board + detail.
9. Improvement pass: added an "Excluded (tokenized/wrapped)" stat card to
   the dashboard header, re-ran the program and re-captured screenshots.
10. Wrote README.md and LICENSE (MIT with SPDX-License-Identifier line),
    initialized git and committed the entry.

## Commands run (essence)

- node --version → v24.22.1
- MAKEFUN_OUTPUT_DIR=$PWD node main.ts
- two-run diff for determinism (identical)
- MAKEFUN_INPUT_DIR=/tmp/tr-input MAKEFUN_OUTPUT_DIR=/tmp/tr-out3 node main.ts
- Playwright script /tmp/pw/shots.mjs (board/detail/filter/search checks + 3 screenshots)

## Known gaps vs. full submission requirements

- vendor/makefun-board.ts from the official kit is not included yet; the
  kit must be downloaded and its bundle/check CLI run at submission time
  (dossier.json here is produced by main.ts itself).
- Submission still needs: a public GitHub repository under the user's
  account (created after 2026-11-14) with this commit pushed, a make.fun
  account with a linked Solana payout wallet, the entry signature, and the
  transcript bundle produced by the kit CLI from the real session logs.
- README badges/referral code in the make.fun README template are filled
  in at submission time with the account's referral code.
