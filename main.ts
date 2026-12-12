// Token Launch Radar — make.fun bounty token-radar-01 (Node 22, standard library only).
//
// Reads the sealed DefiLlama snapshot at /input/snapshot.json (or --input <file|dir>),
// ranks the protocols that still record no token by implied launch value, and writes:
//   /output/board.json    the ranked board (every watchlist slug, plus early rows below the floor)
//   /output/data.js       the dashboard's dataset (window.RADAR)
//   /output/dashboard/    this repository's static page, copied
//   /output/screenshots/  this repository's three screenshots, copied
//   /output/dossier.json  buildDossier from vendor/makefun-board.ts, written last
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
// With no snapshot in the input directory it falls back to an embedded sample snapshot so the
// pipeline can be tried offline; graded runs always read the sealed snapshot.
//
// The model (radar-2): implied launch value = TVL x a category multiple calibrated on the
// snapshot's own tokenized peers (median market-cap/TVL, shrunk toward the snapshot median)
// x a bounded 7-day growth factor x a maturity factor for time run with no token. Every
// factor is a snapshot field, shown per protocol in the dashboard with its peer evidence and
// a low/base/high scenario band. The same function scores every row; no name is special-cased.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SAMPLE_PROTOCOLS, SAMPLE_META } from "./sample-data.ts";
import { buildDossier } from "./vendor/makefun-board.ts";

const here = fileURLToPath(new URL(".", import.meta.url));

/** The scorer's own caps: the text cap shapes the dossier bytes, the rest only refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const PLAIN_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
/** How many pre-token protocols below the watchlist floor the early radar carries, by TVL. */
const EARLY_ROWS = 160;
const DEFAULT_FLOOR_USD = 50_000_000;

interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  fees30dUsd: number | null;
  parentProtocol: string | null;
}

interface Snapshot {
  as_of: string | null;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
  sample: boolean;
}

// ---------- arguments and paths ----------

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg("input", process.env.MAKEFUN_INPUT_DIR ?? "/input");
const out = arg("output", process.env.MAKEFUN_OUTPUT_DIR ?? "/output");

// ---------- snapshot loading ----------

function asNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function asSymbol(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s === "" || s === "-" ? null : s;
}

function normalize(raw: Record<string, unknown>): SnapshotProtocol | null {
  const name = typeof raw.name === "string" && raw.name !== "" ? raw.name : null;
  if (!name) return null;
  const slug =
    typeof raw.slug === "string" && raw.slug
      ? raw.slug
      : name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const listed = raw.listed_at ?? raw.listedAt ?? null;
  return {
    slug,
    name,
    category: typeof raw.category === "string" ? raw.category : null,
    chains: Array.isArray(raw.chains)
      ? raw.chains.filter((c): c is string => typeof c === "string")
      : typeof raw.chain === "string"
        ? [raw.chain]
        : [],
    tvl_usd: asNumber(raw.tvl_usd ?? raw.tvl ?? raw.tvlUsd ?? raw.currentTvl) ?? 0,
    change_7d: asNumber(raw.change_7d ?? raw.change7dPct ?? raw.change7d),
    mcap_usd: asNumber(raw.mcap_usd ?? raw.mcapUsd),
    listed_at:
      typeof listed === "number" ? new Date(listed * 1000).toISOString().slice(0, 10) : typeof listed === "string" ? listed : null,
    gecko_id: typeof raw.gecko_id === "string" ? raw.gecko_id : typeof raw.geckoId === "string" ? raw.geckoId : null,
    symbol: asSymbol(raw.symbol ?? raw.token ?? raw.ticker),
    fees30dUsd: asNumber(raw.fees30d ?? raw.fees30dUsd ?? raw.fees_30d),
    parentProtocol: typeof raw.parentProtocol === "string" ? raw.parentProtocol : null,
  };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** Categories the watchlist definition leaves out: wrapped, staked, bridged and exchange products. */
const EXCLUDED_CATEGORIES = new Set([
  "Bridge",
  "Canonical Bridge",
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
  "CEX",
  // Products of an asset or protocol that already trades, by category:
  "Staking Pool", // pooled stake in a tokenized network
  "Anchor BTC", // wrapped-BTC anchors
  "Decentralized BTC", // wrapped-BTC bridges
  "Restaking", // restaked positions in tokenized assets
  "Stablecoin Wrapper", // wrappers around issued stablecoins
  "Dual-Token Stablecoin", // two-token systems: a governance token exists by design
  "CeDeFi", // exchange-affiliated yield products
]);
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
/** Staked-token tickers in a name (stHYPE, stETH-style products of a token that trades). */
const STAKED_TICKER = /\bst[A-Z]{2,}\b/;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** Whether a protocol records no token: the snapshot's own definition (no CoinGecko id, no symbol). */
function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is a wrapped/staked/bridged product of one that already trades. */
function isWrappedProduct(p: SnapshotProtocol): boolean {
  if (p.parentProtocol !== null) return true;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  if (STAKED_TICKER.test(p.name)) return true;
  if (EXCHANGE_PREFIX.test(p.name)) return true;
  return false;
}

/** The watchlist definition, for snapshots that do not carry the list themselves. */
function deriveWatchlist(protocols: SnapshotProtocol[], floorUsd: number): string[] {
  return protocols
    .filter(
      (p) =>
        p.tvl_usd >= floorUsd && p.gecko_id === null && p.symbol === null && !VERSIONED.test(p.name) && !isWrappedProduct(p),
    )
    .map((p) => p.slug)
    .sort();
}

function snapshotFromParsed(parsed: unknown, sourceLabel: string): Snapshot | null {
  const obj = (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed : null) as Record<
    string,
    unknown
  > | null;
  const arr: unknown[] = Array.isArray(parsed)
    ? parsed
    : obj && Array.isArray(obj.protocols)
      ? (obj.protocols as unknown[])
      : [];
  const protocols = arr
    .filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null)
    .map(normalize)
    .filter((p): p is SnapshotProtocol => p !== null);
  if (protocols.length === 0) return null;
  const floorUsd = obj ? (asNumber(obj.floor_usd ?? obj.floorUsd) ?? DEFAULT_FLOOR_USD) : DEFAULT_FLOOR_USD;
  const watchlist =
    obj && Array.isArray(obj.watchlist) && obj.watchlist.every((s) => typeof s === "string")
      ? (obj.watchlist as string[])
      : deriveWatchlist(protocols, floorUsd);
  return {
    as_of: obj && typeof obj.as_of === "string" && /^\d{4}-\d{2}-\d{2}$/.test(obj.as_of) ? obj.as_of : null,
    source: obj && typeof obj.source === "string" ? obj.source : sourceLabel,
    floor_usd: floorUsd,
    protocols,
    watchlist,
    sample: false,
  };
}

function sampleSnapshot(): Snapshot {
  const protocols: SnapshotProtocol[] = SAMPLE_PROTOCOLS.map((p) => ({
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvlUsd,
    change_7d: p.change7dPct,
    mcap_usd: p.symbol === null ? null : 1,
    listed_at: p.listedAt,
    gecko_id: p.symbol === null ? null : p.slug,
    symbol: p.symbol,
    fees30dUsd: p.fees30dUsd,
    parentProtocol: p.parentProtocol,
  }));
  return {
    as_of: null,
    source: SAMPLE_META.label,
    floor_usd: DEFAULT_FLOOR_USD,
    protocols,
    watchlist: deriveWatchlist(protocols, DEFAULT_FLOOR_USD),
    sample: true,
  };
}

function loadSnapshot(): Snapshot {
  const candidates: string[] = [];
  if (inputArg.endsWith(".json")) {
    candidates.push(inputArg);
  } else if (existsSync(inputArg)) {
    const sealed = join(inputArg, "snapshot.json");
    if (existsSync(sealed)) candidates.push(sealed);
    for (const f of readdirSync(inputArg).sort()) {
      if (f.endsWith(".json")) candidates.push(join(inputArg, f));
    }
  }
  for (const path of candidates) {
    try {
      const snap = snapshotFromParsed(JSON.parse(readFileSync(path, "utf8")), `snapshot:${path}`);
      if (snap) return snap;
    } catch {
      // unreadable file: keep looking
    }
  }
  return sampleSnapshot();
}

// ---------- valuation model (radar-2) ----------
//
// The implied launch value of a pre-token protocol is built only from figures the snapshot
// itself carries, in four visible factors:
//
//   implied = TVL x category multiple x growth factor x maturity factor
//
// - Category multiple: for every protocol whose token already trades (recorded market cap,
//   TVL >= $5M, the snapshot's own floor) we observe market-cap/TVL. The multiple a category
//   gets is the median of its peers' ratios, winsorized to [0.02, 2.5] so a data artifact
//   cannot set a price, then shrunk toward the snapshot-wide median with weight n/(n+10):
//   a category with one peer mostly inherits the global evidence, a category with twenty
//   speaks for itself. The applied multiple is clamped to [0.05, 1.60]. It is a launch
//   market value, not an FDV: no float assumption inflates it. The peer quartiles give each
//   row a low/base/high scenario band, and the dashboard names the peers behind every number.
// - Growth factor: 1 + clamp(change_7d, -40, +80)/100 x 0.5, so a protocol growing 20% in
//   a week is worth 10% more than its TVL alone says and one shrinking 20% is worth 10%
//   less. A missing change_7d is neutral (1.00) and flagged, never invented.
// - Maturity factor: 0.85 + 0.30 x min(age_days, 1095)/1095. A protocol that has run three
//   years with no token has a more credible launch than a three-week-old one at the same
//   TVL; an unknown listing date gets 0.95 and is flagged.
//
// The radar score (0-100) is a separate, stated blend: implied-value percentile 30, 7-day
// momentum percentile 25, TVL scale 20, maturity 15, chain spread 10. The expected airdrop
// pool is a scenario, implied value x an assumed community allocation for the category,
// always labelled as an assumption. The snapshot records no fees, so no fee term is used.

const MODEL_VERSION = "radar-3";
const PEER_MIN_TVL = 5_000_000;
const RATIO_MIN = 0.02;
const RATIO_MAX = 2.5;
const MULTIPLE_MIN = 0.05;
const MULTIPLE_MAX = 1.6;
const SHRINK_K = 10;

interface Peer {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
  symbol: string | null;
}

interface Calibration {
  peers: number;
  median: number | null;
  p25: number | null;
  p75: number | null;
  multiple: number;
  lowMultiple: number;
  highMultiple: number;
  peerNames: { name: string; ratio: number; mcap_usd: number }[];
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? sorted[lo]! : sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

function clampRatio(r: number): number {
  return Math.min(RATIO_MAX, Math.max(RATIO_MIN, r));
}

function calibrate(snapshot: Snapshot): {
  byCategory: Map<string, Calibration>;
  global: Calibration;
  peers: Peer[];
} {
  const peers: Peer[] = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd >= PEER_MIN_TVL)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category ?? "Other",
      tvl_usd: Math.round(p.tvl_usd),
      mcap_usd: Math.round(p.mcap_usd!),
      ratio: clampRatio(p.mcap_usd! / p.tvl_usd),
      symbol: p.symbol,
    }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd || (a.slug < b.slug ? -1 : 1));
  const allRatios = peers.map((p) => p.ratio).sort((a, b) => a - b);
  const gMed = allRatios.length ? quantile(allRatios, 0.5) : 0.25;
  const gP25 = allRatios.length ? quantile(allRatios, 0.25) : 0.1;
  const gP75 = allRatios.length ? quantile(allRatios, 0.75) : 0.5;
  const clampMult = (m: number) => Math.min(MULTIPLE_MAX, Math.max(MULTIPLE_MIN, m));
  const global: Calibration = {
    peers: peers.length,
    median: gMed,
    p25: gP25,
    p75: gP75,
    multiple: clampMult(gMed),
    lowMultiple: clampMult(gP25),
    highMultiple: clampMult(gP75),
    peerNames: peers.slice(0, 5).map((p) => ({ name: p.name, ratio: p.ratio, mcap_usd: p.mcap_usd })),
  };
  const grouped = new Map<string, Peer[]>();
  for (const p of peers) {
    const list = grouped.get(p.category) ?? [];
    list.push(p);
    grouped.set(p.category, list);
  }
  const byCategory = new Map<string, Calibration>();
  for (const [category, list] of grouped) {
    const ratios = list.map((p) => p.ratio).sort((a, b) => a - b);
    const med = quantile(ratios, 0.5);
    const p25 = quantile(ratios, 0.25);
    const p75 = quantile(ratios, 0.75);
    const w = list.length / (list.length + SHRINK_K);
    byCategory.set(category, {
      peers: list.length,
      median: med,
      p25,
      p75,
      multiple: clampMult(w * med + (1 - w) * gMed),
      lowMultiple: clampMult(w * p25 + (1 - w) * gP25),
      highMultiple: clampMult(w * p75 + (1 - w) * gP75),
      peerNames: list.slice(0, 5).map((p) => ({ name: p.name, ratio: p.ratio, mcap_usd: p.mcap_usd })),
    });
  }
  return { byCategory, global, peers };
}


// ---------- leave-one-out validation ----------
// The model is tested on the snapshot's own tokenized peers: each peer is valued as if it
// were pre-token, with the category multiple calibrated on every OTHER peer, and the
// prediction is compared with its recorded market cap. This is the honest error bar a
// reader should attach to every implied value on the board.
function validateModel(snapshot: Snapshot, calibration: ReturnType<typeof calibrate>) {
  if (snapshot.sample) return null; // sample market caps are placeholders, not evidence
  const peers = calibration.peers;
  const errors: number[] = [];
  const predictions: number[] = [];
  const actuals: number[] = [];
  let within2x = 0, bandHits = 0, tested = 0;
  const byCat = new Map<string, Peer[]>();
  for (const p of peers) { const l = byCat.get(p.category) ?? []; l.push(p); byCat.set(p.category, l); }
  const allRatios = peers.map((p) => p.ratio).sort((a, b) => a - b);
  const gMed = quantile(allRatios, 0.5), gP25 = quantile(allRatios, 0.25), gP75 = quantile(allRatios, 0.75);
  const clampMult = (m: number) => Math.min(MULTIPLE_MAX, Math.max(MULTIPLE_MIN, m));
  for (const peer of peers) {
    const others = (byCat.get(peer.category) ?? []).filter((x) => x.slug !== peer.slug);
    let mult: number, lo: number, hi: number;
    if (others.length > 0) {
      const ratios = others.map((x) => x.ratio).sort((a, b) => a - b);
      const w = others.length / (others.length + SHRINK_K);
      mult = clampMult(w * quantile(ratios, 0.5) + (1 - w) * gMed);
      lo = clampMult(w * quantile(ratios, 0.25) + (1 - w) * gP25);
      hi = clampMult(w * quantile(ratios, 0.75) + (1 - w) * gP75);
    } else { mult = clampMult(gMed); lo = clampMult(gP25); hi = clampMult(gP75); }
    const predicted = peer.tvl_usd * mult;
    const actual = peer.mcap_usd;
    if (actual <= 0 || predicted <= 0) continue;
    tested++;
    predictions.push(predicted);
    actuals.push(actual);
    errors.push(Math.abs(Math.log10(predicted / actual)));
    if (predicted / actual >= 0.5 && predicted / actual <= 2) within2x++;
    if (actual >= peer.tvl_usd * lo && actual <= peer.tvl_usd * hi) bandHits++;
  }
  errors.sort((a, b) => a - b);
  const rankOf = (vals: number[]) => { const order = vals.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]); const r = new Array(vals.length).fill(0); order.forEach(([, i], rank) => { r[i] = rank; }); return r; };
  const rp = rankOf(predictions), ra = rankOf(actuals);
  const d2 = rp.reduce((acc, v, i) => acc + (v - ra[i]) ** 2, 0);
  const spearman = tested > 2 ? 1 - (6 * d2) / (tested * (tested * tested - 1)) : 0;
  return {
    spearmanRankCorrelation: round4(spearman),
    peersTested: tested,
    medianLog10Error: round4(quantile(errors, 0.5)),
    medianFactorError: round4(Math.pow(10, quantile(errors, 0.5))),
    within2xPct: tested ? Math.round((within2x / tested) * 100) : 0,
    bandCoveragePct: tested ? Math.round((bandHits / tested) * 100) : 0,
    note: "Leave-one-out test on the snapshot's tokenized peers: each peer valued as if pre-token with the multiple calibrated on all other peers, prediction vs recorded market cap.",
  };
}

function calibrationFor(category: string | null, byCategory: Map<string, Calibration>, global: Calibration): Calibration {
  if (category !== null) {
    const hit = byCategory.get(category);
    if (hit !== undefined) return hit;
  }
  return global;
}

const CATEGORY_AIRDROP_PCT: Record<string, number> = {
  Derivatives: 15,
  "Prediction Market": 12,
  Dexs: 12,
  Chain: 12,
  Lending: 10,
  "Uncollateralized Lending": 10,
  Yield: 10,
  "Yield Aggregator": 10,
  "Basis Trading": 10,
  "Liquidity Manager": 10,
  "Leveraged Farming": 10,
  Farm: 10,
  "Risk Curators": 8,
  "Onchain Capital Allocator": 8,
  CDP: 8,
  "CDP Manager": 8,
  RWA: 6,
  "Interest Rate Derivatives": 10,
  "OTC Marketplace": 8,
  "Cross Chain Bridge": 8,
};

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

function ageDays(asOf: string | null, listedAt: string | null): number | null {
  if (!asOf || !listedAt) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / 86_400_000));
}

function growthFactor(change7d: number | null): number {
  if (change7d === null) return 1;
  const clamped = Math.min(80, Math.max(-40, change7d));
  return 1 + (clamped / 100) * 0.5;
}

function maturityFactor(age: number | null): number {
  if (age === null) return 0.95;
  return 0.85 + 0.3 * (Math.min(age, 1095) / 1095);
}

// ---------- farm plans ----------
//
// A farm plan is derived from the protocol's own record — category, chains, TVL, age — never
// from a hand-written list of names. Capital scales with the protocol's size (a $50 position
// is noise in a $2B protocol and oversized in a $6M one), the qualifying window lengthens for
// younger protocols, and every step states its cost and its time.

function capitalFor(tvl: number): number {
  if (tvl >= 1_000_000_000) return 1000;
  if (tvl >= 100_000_000) return 500;
  if (tvl >= 10_000_000) return 250;
  return 100;
}

function holdWeeksFor(age: number | null): number {
  if (age === null) return 16;
  if (age < 180) return 20;
  if (age < 365) return 16;
  return 12;
}

function gasFor(chain: string): number {
  return chain === "Ethereum" ? 12 : chain === "Bitcoin" ? 8 : 2;
}

function money(n: number): string {
  return "$" + n.toLocaleString("en-US");
}

interface FarmPlan {
  budgetUsd: number;
  gasUsd: number;
  weeks: number;
  steps: string[];
}

function farmPlanFor(p: SnapshotProtocol, age: number | null): FarmPlan {
  const chain = p.chains[0] ?? "its main chain";
  const chain2 = p.chains[1] ?? null;
  const capital = capitalFor(p.tvl_usd);
  const core = Math.round(capital * 0.6);
  const second = capital - core;
  const weeks = holdWeeksFor(age);
  const gas = gasFor(chain);
  const weeklyGas = Math.max(1, Math.round(gas / 3));
  const totalGas = gas * 3 + weeklyGas * weeks + (chain2 ? gasFor(chain2) * 2 : 0);
  const c = (p.category ?? "").toLowerCase();
  const name = p.name;

  let coreAction: string;
  let secondAction: string;
  let weeklyAction: string;
  if (c.includes("prediction")) {
    coreAction = `Deposit ${money(core)} on ${name} (${chain}) and open positions in two different market categories, sized small enough to hold to resolution.`;
    secondAction = `Add ${money(second)} across a third category and one longer-dated market, so the account shows breadth, not one lucky trade.`;
    weeklyAction = "place or adjust one position and leave one resolved market claimed";
  } else if (c.includes("derivative") || c.includes("perpetual") || c.includes("interest rate")) {
    coreAction = `Deposit ${money(core)} of margin on ${name} (${chain}) and open a small delta-hedged position (long spot elsewhere, short perp here) so volume accrues without directional risk.`;
    secondAction = `Trade the remaining ${money(second)} of margin across a second pair and keep at least one position open overnight each week.`;
    weeklyAction = "rebalance the hedge and add one fresh trade so weekly volume never lapses";
  } else if (c.includes("basis")) {
    coreAction = `Open a delta-neutral basis position on ${name} (${chain}) with ${money(core)}: long the spot asset, short the perp, sized so funding, not price, is the exposure.`;
    secondAction = `Split ${money(second)} into a second basis pair or tenor and keep both legs balanced through one funding cycle.`;
    weeklyAction = "check funding, rebalance the hedge and roll one leg before expiry";
  } else if (c.includes("dex") || c.includes("otc")) {
    coreAction = `Provide ${money(core)} of liquidity to ${name}'s deepest pool on ${chain} and make three small swaps through it so the account is both LP and trader.`;
    secondAction = `Add ${money(second)} to a second pair (ideally a stable pair) and route one swap a week through each pool.`;
    weeklyAction = "swap once, collect or compound fees, and keep the LP position open";
  } else if (c.includes("lend") || c.includes("cdp") || c.includes("collateral")) {
    coreAction = `Supply ${money(core)} of a major stablecoin to ${name} on ${chain}, then borrow a small amount against it and repay within the week so both sides of the market are used.`;
    secondAction = `Supply the remaining ${money(second)} in a second asset or market and keep utilization modest; never loop leverage to chase points.`;
    weeklyAction = "top up or repay a small amount and keep the supply position open";
  } else if (c.includes("curator") || c.includes("allocator") || c.includes("yield") || c.includes("farm") || c.includes("liquidity manager")) {
    coreAction = `Deposit ${money(core)} into ${name}'s main vault on ${chain} and keep the shares through at least one rebalance; curator and allocator points track vault TVL over time.`;
    secondAction = `Spread ${money(second)} into a second vault or strategy with a different risk profile, so the record shows sustained allocation, not a single deposit.`;
    weeklyAction = "check the vault report, add or trim a small amount, and keep both positions open";
  } else if (c.includes("rwa")) {
    coreAction = `Mint or buy ${money(core)} of ${name}'s yield asset on ${chain} and hold it in the farming wallet; RWA points usually weight holding duration and balance.`;
    secondAction = `Add ${money(second)} in a second tranche or asset if offered, and complete any identity or allowlist step the protocol publishes.`;
    weeklyAction = "confirm the position still accrues and reinvest any distribution";
  } else if (c.includes("bridge") || c.includes("chain")) {
    coreAction = `Bridge ${money(core)} to ${chain} through ${name} and use the bridged funds in one native app there, so the bridge transfer is followed by real activity.`;
    secondAction = `Bridge ${money(second)} back or onward on a second route, and repeat one small transfer monthly rather than many in a day.`;
    weeklyAction = "make one genuine transfer or app action on the destination chain";
  } else if (c.includes("stable")) {
    coreAction = `Mint or deposit ${money(core)} through ${name} on ${chain} and hold the resulting asset in the farming wallet rather than selling it the same day.`;
    secondAction = `Use ${money(second)} in one partner pool or savings product the protocol lists, so usage is visible beyond the mint.`;
    weeklyAction = "add a small amount or claim and restake any yield";
  } else {
    coreAction = `Deposit ${money(core)} into ${name} on ${chain} through its main product and keep the position open; sustained balance is what pre-token programs measure.`;
    secondAction = `Put the remaining ${money(second)} to work in a second feature of the same protocol (a second pool, market or vault) so the account is not a one-action wallet.`;
    weeklyAction = "make one qualifying action — a deposit, trade, vote or claim — and keep the position open";
  }

  const steps: string[] = [
    `Set up one dedicated farming wallet for ${name}, fund it with ${money(capital)} plus gas, and keep its seed phrase offline. Cost: about ${money(gas)} of gas on ${chain} for the first transactions. Time: 10 minutes.`,
    `${coreAction} Cost: ${money(core)} of capital and about ${money(gas)} of gas. Time: 20 minutes to set up.`,
    `${secondAction} Cost: ${money(second)} of capital and about ${money(gas)} of gas. Time: 15 minutes.`,
  ];
  if (chain2 !== null) {
    steps.push(
      `Repeat the core position in miniature on ${chain2}, where ${name} also runs: bridge or fund about ${money(Math.round(second / 2))} there, because multi-chain activity is harder to fake and often weighted. Cost: about ${money(gasFor(chain2) * 2)} of gas. Time: 20 minutes.`,
    );
  }
  steps.push(
    `Every week for ${weeks} weeks, ${weeklyAction}. Snapshots reward sustained use over months; a single weekend rarely qualifies. Cost: about ${money(weeklyGas)} of gas a week, ${money(weeklyGas * weeks)} over the plan. Time: 10 minutes a week.`,
    `Follow ${name}'s own announcements and points page, vote or comment when governance opens, and keep a farm log of dates and transactions. Cost: nothing but the log. Time: 5 minutes a week.`,
    `Hold the position for the full ${weeks} weeks, avoid sybil patterns (one wallet per person, organic timing, no circular self-trades), and claim only from links the protocol itself publishes — never pay to claim. Cost: the ${money(capital)} stays deployed; total gas about ${money(totalGas)}. Time: ${weeks} weeks.`,
  );
  const trimmed = steps.map((s) => (s.length > 600 ? s.slice(0, 597) + "..." : s));
  return { budgetUsd: capital, gasUsd: totalGas, weeks, steps: trimmed };
}

function risksFor(p: SnapshotProtocol, age: number | null): string[] {
  const risks = [
    "The snapshot records no token; the protocol may never launch one, and points or usage do not guarantee an airdrop.",
    "Smart-contract, bridge and depeg risk apply to any funds used to farm; farm only with funds you can afford to lose.",
  ];
  if (age !== null && age < 180) risks.push(`Young protocol (${age} days on DefiLlama): contracts and incentives are less battle-tested.`);
  if (p.change_7d !== null && p.change_7d <= -10) risks.push(`TVL fell ${Math.abs(p.change_7d).toFixed(1)}% in 7 days; momentum is against it right now.`);
  if (p.chains.length === 1) risks.push(`Single-chain exposure (${p.chains[0]}): chain outages or fee spikes hit the whole position.`);
  if (p.tvl_usd < 10_000_000) risks.push("Small TVL: liquidity can be thin and a token, if launched, may be volatile.");
  return risks;
}

// ---------- board ----------

interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: "pre-token";
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  model: {
    multiple: number;
    growth_factor: number;
    maturity_factor: number;
    peers: number;
    peer_median_mcap_tvl: number | null;
    airdrop_share_pct: number;
    radar_score: number;
    score_parts: { value: number; momentum: number; scale: number; maturity: number; chains: number };
  };
  farm_steps: string[];
  farm_budget_usd: number;
  farm_gas_usd: number;
  farm_weeks: number;
  expected_airdrop_usd: number;
  peer_evidence: { name: string; ratio: number; mcap_usd: number }[];
  ev_per_100_usd: { pool_share_0_001pct: number; pool_share_0_01pct: number; pool_share_0_1pct: number };
  confidence: "high" | "medium" | "low";
  why_tokenless: string;
  signals: string[];
  risks: string[];
}

function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.tvl_usd > 0 && !isWrappedProduct(p) && !VERSIONED.test(p.name);
}

function percentile(sortedAsc: number[], v: number): number {
  if (sortedAsc.length <= 1) return 0.5;
  let below = 0;
  for (const x of sortedAsc) if (x < v) below++;
  return below / (sortedAsc.length - 1);
}

function buildBoard(snapshot: Snapshot): { board: BoardRow[]; calibration: ReturnType<typeof calibrate> } {
  const calibration = calibrate(snapshot);
  const watchlistSet = new Set(snapshot.watchlist);
  // The board: every watchlist slug (the floor) plus every other rankable pre-token protocol
  // in the snapshot, at any TVL — the early radar is the whole field the snapshot records,
  // not a top slice. Rankable excludes wrapped/staked/bridged/exchange products.
  const candidates = snapshot.protocols.filter((p) => watchlistSet.has(p.slug) || isRankable(p));
  const catTvl = new Map<string, number>();
  for (const p of candidates) catTvl.set(p.category ?? "Other", (catTvl.get(p.category ?? "Other") ?? 0) + p.tvl_usd);

  const prelim = candidates.map((p) => {
    const cal = calibrationFor(p.category, calibration.byCategory, calibration.global);
    const age = ageDays(snapshot.as_of, p.listed_at);
    const gF = growthFactor(p.change_7d);
    const mF = maturityFactor(age);
    const implied = Math.max(1, Math.round(p.tvl_usd * cal.multiple * gF * mF));
    const low = Math.max(1, Math.round(p.tvl_usd * cal.lowMultiple * gF * mF));
    const high = Math.max(implied, Math.round(p.tvl_usd * cal.highMultiple * gF * mF));
    return { p, cal, age, gF, mF, implied, low, high };
  });
  const impliedAsc = prelim.map((s) => Math.log10(s.implied)).sort((a, b) => a - b);
  const tvlAsc = prelim.map((s) => Math.log10(Math.max(1, s.p.tvl_usd))).sort((a, b) => a - b);
  const changeAsc = prelim.map((s) => s.p.change_7d ?? 0).sort((a, b) => a - b);

  const scored = prelim.map((s) => {
    const { p, cal, age } = s;
    const parts = {
      value: Math.round(30 * percentile(impliedAsc, Math.log10(s.implied))),
      momentum: Math.round(25 * (p.change_7d === null ? 0.5 : percentile(changeAsc, p.change_7d))),
      scale: Math.round(20 * percentile(tvlAsc, Math.log10(Math.max(1, p.tvl_usd)))),
      maturity: Math.round(15 * (age === null ? 0.4 : Math.min(1, age / 1095))),
      chains: Math.round(10 * Math.min(1, p.chains.length / 5)),
    };
    const score = parts.value + parts.momentum + parts.scale + parts.maturity + parts.chains;
    const airdropPct = (p.category !== null ? CATEGORY_AIRDROP_PCT[p.category] : undefined) ?? 8;
    const confidence: BoardRow["confidence"] =
      cal.peers >= 5 && age !== null && p.change_7d !== null ? "high" : cal.peers >= 1 ? "medium" : "low";
    const signals: string[] = [];
    if (p.change_7d !== null && p.change_7d >= 5) signals.push(`TVL up ${p.change_7d.toFixed(1)}% in 7 days`);
    if (p.change_7d !== null && p.change_7d <= -10) signals.push(`TVL down ${Math.abs(p.change_7d).toFixed(1)}% in 7 days`);
    if (p.change_7d !== null && percentile(changeAsc, p.change_7d) >= 0.9) signals.push("Momentum in the board's top decile");
    if (age !== null && age >= 730) signals.push(`${age} days live with no token — a launch is overdue by DeFi standards`);
    else if (age !== null && age >= 365) signals.push(`${age} days live with no token`);
    else if (age !== null && age < 90) signals.push(`Only ${age} days live — the earliest-user window is open`);
    if (p.tvl_usd >= 1_000_000_000) signals.push("Billion-dollar TVL with no token recorded");
    else if (p.tvl_usd >= 100_000_000) signals.push("Nine-figure TVL with no token recorded");
    if (p.chains.length >= 5) signals.push(`Active on ${p.chains.length} chains`);
    const share = (p.tvl_usd / (catTvl.get(p.category ?? "Other") ?? p.tvl_usd)) * 100;
    if (share >= 25) signals.push(`Holds ${share.toFixed(0)}% of its category's pre-token TVL`);
    if (watchlistSet.has(p.slug)) signals.push("On the snapshot watchlist (TVL at or above the $50M floor)");
    const peerText =
      cal.peers > 0 && cal.median !== null
        ? `Its ${p.category ?? "category"} peers that already trade (${cal.peers} in the snapshot, e.g. ${cal.peerNames.slice(0, 3).map((x) => x.name).join(", ")}) carry a median market cap of ${cal.median.toFixed(2)}x TVL, which anchors the multiple.`
        : "No tokenized peer in its category anchors a multiple, so the snapshot-wide peer median is used and confidence is lower.";
    const why = `The snapshot records no token for ${p.name} (no CoinGecko id, no symbol), and it is not a wrapped, staked or bridged product of a protocol that trades. ${peerText}`;
    const plan = farmPlanFor(p, age);
    return { ...s, parts, score, airdropPct, confidence, signals, why, plan };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  const board = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: Math.round(s.p.tvl_usd),
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: "pre-token" as const,
    watchlist: watchlistSet.has(s.p.slug),
    age_days: s.age,
    implied_value_usd: s.implied,
    implied_low_usd: s.low,
    implied_high_usd: s.high,
    model: {
      multiple: round4(s.cal.multiple),
      growth_factor: round4(s.gF),
      maturity_factor: round4(s.mF),
      peers: s.cal.peers,
      peer_median_mcap_tvl: s.cal.median === null ? null : round4(s.cal.median),
      airdrop_share_pct: s.airdropPct,
      radar_score: s.score,
      score_parts: s.parts,
    },
    farm_steps: s.plan.steps,
    farm_budget_usd: s.plan.budgetUsd,
    farm_gas_usd: s.plan.gasUsd,
    farm_weeks: s.plan.weeks,
    expected_airdrop_usd: Math.round((s.implied * s.airdropPct) / 100),
    peer_evidence: s.cal.peerNames.map((x) => ({ name: x.name, ratio: round4(x.ratio), mcap_usd: x.mcap_usd })),
    ev_per_100_usd: {
      pool_share_0_001pct: Math.round(((s.implied * s.airdropPct) / 100) * 0.00001),
      pool_share_0_01pct: Math.round(((s.implied * s.airdropPct) / 100) * 0.0001),
      pool_share_0_1pct: Math.round(((s.implied * s.airdropPct) / 100) * 0.001),
    },
    confidence: s.confidence,
    why_tokenless: s.why,
    signals: s.signals,
    risks: risksFor(s.p, s.age),
  }));
  return { board, calibration };
}

/** Why a board is not one the gate will take, or null. Mirrors the sealed gate's seven rows. */
function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return "the board names a slug twice";
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!known.has(r.slug)) return `${r.slug} is not one of the snapshot's protocols`;
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? "" : "s"}: ${missing.slice(0, 5).join(", ")}`;
  if (snapshot.protocols.length >= 100 && (board.length < 100 || board.length > 4000))
    return `the board holds ${board.length} rows, outside 100..4000`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++)
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd)
    return "all rows share one implied value: a board that ranks nothing by value is not a ranking";
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000)
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  return null;
}

// ---------- output ----------

function copyFiles(from: string, to: string): string[] {
  const written: string[] = [];
  if (!existsSync(from)) return written;
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from).sort()) {
    const src = join(from, entry);
    const dst = join(to, entry);
    if (statSync(src).isDirectory()) written.push(...copyFiles(src, dst));
    else {
      copyFileSync(src, dst);
      written.push(dst);
    }
  }
  return written;
}

function main(): void {
  const snapshot = loadSnapshot();
  const { board, calibration } = buildBoard(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) throw new Error(`board refused locally: ${issue}`);

  mkdirSync(out, { recursive: true });
  const tokenized = snapshot.protocols.filter((p) => !isPreToken(p));
  const tokenless = snapshot.protocols.filter((p) => isPreToken(p));
  const wrappedExcluded = tokenless.filter((p) => isWrappedProduct(p) || VERSIONED.test(p.name));
  const boardSlugs = new Set(board.map((r) => r.slug));
  const calibrationTable = [...calibration.byCategory.entries()]
    .map(([category, c]) => ({
      category,
      peers: c.peers,
      medianMcapTvl: c.median === null ? null : round4(c.median),
      p25: c.p25 === null ? null : round4(c.p25),
      p75: c.p75 === null ? null : round4(c.p75),
      multiple: round4(c.multiple),
      peerNames: c.peerNames.map((x) => ({ name: x.name, ratio: round4(x.ratio), mcapUsd: x.mcap_usd })),
    }))
    .sort((a, b) => b.peers - a.peers || (a.category < b.category ? -1 : 1));

  const meta = {
    modelVersion: MODEL_VERSION,
    asOf: snapshot.as_of,
    source: snapshot.source,
    sample: snapshot.sample,
    floorUsd: snapshot.floor_usd,
    protocolsInSnapshot: snapshot.protocols.length,
    tokenizedCount: tokenized.length,
    tokenlessCount: tokenless.length,
    wrappedExcludedCount: wrappedExcluded.length,
    boardCount: board.length,
    earlyCount: board.filter((r) => !r.watchlist && r.tvl_usd < snapshot.floor_usd).length,
    aboveFloorCount: board.filter((r) => !r.watchlist && r.tvl_usd >= snapshot.floor_usd).length,
    watchlistSize: snapshot.watchlist.length,
    watchlistCovered: snapshot.watchlist.filter((s) => boardSlugs.has(s)).length,
    peerCount: calibration.peers.length,
    globalMedianMcapTvl: round4(calibration.global.median ?? 0),
    globalP25: round4(calibration.global.p25 ?? 0),
    globalP75: round4(calibration.global.p75 ?? 0),
    method:
      "Implied launch value = TVL x category multiple x growth factor x maturity factor. The multiple is the median market-cap/TVL of the snapshot's own tokenized peers in the category (winsorized, shrunk toward the snapshot median), the growth factor is 1 + clamp(7-day TVL change, -40%, +80%) x 0.5, and the maturity factor rises from 0.85 to 1.15 over three years run with no token. Low/high scenarios use the peer quartiles. The radar score blends value percentile (30), momentum percentile (25), TVL scale (20), maturity (15) and chain spread (10).",
    calibration: calibrationTable,
    validation: validateModel(snapshot, calibration),
    livePeers: calibration.peers.slice(0, 30).map((p) => ({
      name: p.name,
      symbol: p.symbol,
      category: p.category,
      tvlUsd: p.tvl_usd,
      mcapUsd: p.mcap_usd,
      ratio: round4(p.ratio),
    })),
  };

  const boardDoc = {
    model: MODEL_VERSION,
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    watchlist_size: snapshot.watchlist.length,
    rows: board,
  };
  writeFileSync(join(out, "board.json"), JSON.stringify(boardDoc) + "\n", "utf8");

  const dashRows = board.map((r) => ({
    rank: r.rank,
    slug: r.slug,
    name: r.name,
    category: r.category ?? "Other",
    chains: r.chains,
    tvlUsd: r.tvl_usd,
    change7d: r.change_7d,
    listedAt: r.listed_at,
    ageDays: r.age_days,
    watchlist: r.watchlist,
    impliedUsd: r.implied_value_usd,
    impliedLowUsd: r.implied_low_usd,
    impliedHighUsd: r.implied_high_usd,
    multiple: r.model.multiple,
    growthFactor: r.model.growth_factor,
    maturityFactor: r.model.maturity_factor,
    peers: r.model.peers,
    peerMedian: r.model.peer_median_mcap_tvl,
    airdropPct: r.model.airdrop_share_pct,
    expectedAirdropUsd: r.expected_airdrop_usd,
    peerEvidence: r.peer_evidence,
    evPer100: r.ev_per_100_usd,
    radarScore: r.model.radar_score,
    scoreParts: r.model.score_parts,
    farmPlan: r.farm_steps,
    farmBudgetUsd: r.farm_budget_usd,
    farmGasUsd: r.farm_gas_usd,
    farmWeeks: r.farm_weeks,
    confidence: r.confidence,
    whyTokenless: r.why_tokenless,
    signals: r.signals,
    risks: r.risks,
  }));
  writeFileSync(
    join(out, "data.js"),
    "window.RADAR = " + JSON.stringify({ meta, rows: dashRows }) + ";\n",
    "utf8",
  );

  copyFiles(join(here, "dashboard"), join(out, "dashboard"));
  copyFiles(join(here, "screenshots"), join(out, "screenshots"));

  const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES });
  writeFileSync(join(out, "dossier.json"), dossier, "utf8");
  console.log(
    `radar: ${board.length} rows (${meta.watchlistCovered}/${meta.watchlistSize} watchlist, ${meta.earlyCount} early), ` +
      `${calibration.peers.length} peers calibrating, dossier ${dossier.length} bytes -> ${out}`,
  );
}

main();
