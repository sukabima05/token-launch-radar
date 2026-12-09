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

## Submission-preparation session — 2026-12-09 (after explicit owner approval)

The owner approved processing the repository and the official kit
("Setuju, proses kit dan repo-nya sekarang", 2026-12-09 16:00 WITA). This
session then:

1. Downloaded the official kit from https://make.fun/c/token-radar-01/kit
   (gzip tarball) and read `kit.json`, `competition.yaml`, `RULES.txt`,
   `input/README.md`, `starter/main.ts`, `starter/lib/model.ts` and
   `starter/vendor/makefun-board.ts`. The kit's gate: board.json of
   100–4000 rows with `slug`, `name`, `rank`, `implied_value_usd` and
   `farm_steps` (3–12 strings of 20–600 characters), ranks exactly 1..N,
   implied value non-rising by rank, every watchlist slug covered,
   dashboard files naming no network address, 3–4 screenshots within
   limits, and `dossier.json` byte-equal to `buildDossier` output.
2. Copied `starter/vendor/makefun-board.ts` to `vendor/makefun-board.ts`
   unchanged (sha256 verified identical) and wrote
   `.makefun/owner.json` naming the owner's linked Solana wallet.
3. Rewrote `main.ts` to the gate's shape while keeping the entry's own
   model (category multiples, bounded growth adjustment, radar score,
   farm plans): it now parses the sealed snapshot format
   (`tvl_usd`, `watchlist`, `floor_usd`), covers every watchlist slug,
   adds early pre-token rows below the floor (cap 160), emits
   `implied_value_usd`/`farm_steps` rows, writes `data.js`, copies
   `dashboard/` and `screenshots/` to the output, and writes
   `dossier.json` with `buildDossier` last. The dashboard was split into
   static `dashboard/index.html`, `app.css` and `app.js` reading
   `window.RADAR` from `data.js`, with no network references.
4. Tested grader-style on the kit snapshot: 758 protocols, 40 watchlist,
   178 rows; independent gate validation passed (coverage, ranks, order,
   farm steps, implied values, board size); two runs byte-identical;
   dossier rebuild byte-equal; empty-input run falls back to the embedded
   sample (209 rows); a run from cwd `/` matched.
5. Retook the three screenshots (1600×1000, headless Chromium) from the
   dashboard rendered on the sealed snapshot: board, Gauntlet detail,
   and a Risk Curators + TVL ≥ $50M filtered view sorted by radar score.
6. Regenerated the repository-root `board.json`, `data.js` and
   `dossier.json` from the sealed snapshot, and rewrote `README.md` to
   the official template (three live badges; `{owner}`, `{repo}` and
   `{referral_code}` to be filled with the GitHub repository's own values
   before submission, since the entered commit may hold no placeholder).
7. Ran the kit CLI `bundle` and `check` and committed the result
   locally. No account was registered, no wallet was connected by the
   agent, nothing was pushed and no entry was submitted in this session.
