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
// The model: implied FDV = TVL x category multiple (approximating observed FDV/TVL of comparable
// tokenized protocols) x a bounded 7-day growth adjustment. Radar score (0-100) blends log-scaled
// TVL, category multiple, chain spread and annualized fee yield. Expected airdrop pool = implied
// FDV x an assumed community allocation for the category. The same function scores every row;
// no protocol name is special-cased.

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
const EXCLUDED_CATEGORIES = new Set(["Bridge", "Canonical Bridge", "Liquid Staking", "Liquid Restaking", "Restaked BTC", "CEX"]);
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** Whether a protocol records no token at all. */
function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is a wrapped/staked/bridged product of one that already trades. */
function isWrappedProduct(p: SnapshotProtocol): boolean {
  if (p.parentProtocol !== null) return true;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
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

// ---------- valuation model ----------

const CATEGORY_MULTIPLE: Record<string, number> = {
  "Prediction Market": 2.2,
  Wallet: 1.8,
  Perpetuals: 1.4,
  Privacy: 1.3,
  Options: 1.2,
  Derivatives: 1.2,
  Lending: 1.1,
  Payments: 1.1,
  RWA: 1.0,
  Oracle: 1.0,
  Dexs: 0.9,
  DEX: 0.9,
  CDP: 0.8,
  Aggregator: 0.8,
  "Yield Aggregator": 0.7,
  Restaking: 0.7,
  "Liquidity Manager": 0.6,
  Launchpad: 0.6,
  "NFT Marketplace": 0.6,
  Staking: 0.6,
  "Basis Trading": 0.6,
  Bridge: 0.5,
  "Cross Chain": 0.5,
  Insurance: 0.5,
  "Leveraged Farming": 0.5,
  Indexes: 0.5,
  Social: 0.5,
  Services: 0.5,
  Farm: 0.4,
  Gaming: 0.4,
  "Algo-Stables": 0.3,
};

const CATEGORY_AIRDROP_PCT: Record<string, number> = {
  Perpetuals: 15,
  Dexs: 12,
  DEX: 12,
  "Prediction Market": 10,
  Wallet: 8,
  Lending: 10,
  Aggregator: 10,
  "NFT Marketplace": 8,
  Bridge: 8,
};

function multipleFor(category: string | null): number {
  return (category !== null ? CATEGORY_MULTIPLE[category] : undefined) ?? 0.7;
}

function logNorm(value: number, min: number, max: number): number {
  if (max <= min) return 0.5;
  const t =
    (Math.log10(Math.max(value, 1)) - Math.log10(Math.max(min, 1))) /
    (Math.log10(Math.max(max, 1)) - Math.log10(Math.max(min, 1)));
  return Math.min(1, Math.max(0, t));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

function ageDays(asOf: string | null, listedAt: string | null): number | null {
  if (asOf === null || listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / 86_400_000));
}

function farmPlanFor(p: SnapshotProtocol): string[] {
  const byCategory: Record<string, string[]> = {
    Perpetuals: [
      "Trade real size weekly (points programs usually weight volume and open interest, not one-off trades)",
      "Keep margin deposited between sessions; avoid wash trading patterns that sybil filters flag",
      "Use limit orders and provide liquidity if a maker program exists",
    ],
    Dexs: [
      "Swap through the protocol's own UI weekly and provide liquidity in core pools",
      "Hold LP positions across snapshot windows instead of farming in bursts",
      "Vote or post in governance forums once they open",
    ],
    DEX: [
      "Swap through the protocol's own UI weekly and provide liquidity in core pools",
      "Hold LP positions across snapshot windows instead of farming in bursts",
      "Vote or post in governance forums once they open",
    ],
    Lending: [
      "Supply and borrow against blue-chip collateral; keep a healthy position open over time",
      "Use multiple markets and chains if the protocol is multichain",
      "Join governance discussions and test new market proposals",
    ],
    "Prediction Market": [
      "Trade markets regularly with varied sizes; consistency beats one large bet",
      "Provide liquidity in popular markets if the venue rewards makers",
      "Create or resolve markets where the platform allows it",
    ],
    Wallet: [
      "Use the wallet as your daily driver: swaps, bridges and dApp connections through it",
      "Hold balances and use built-in earn/swap features rather than external routers",
      "Join beta programs and give product feedback in official channels",
    ],
    Bridge: [
      "Bridge meaningful volume in both directions, not only the cheapest route",
      "Use the bridge's own UI and keep records of large transfers",
      "Provide liquidity to bridge pools if a provider program exists",
    ],
    "NFT Marketplace": [
      "List, bid and trade collections through the marketplace UI",
      "Use creator tools (drops, royalties) if you mint",
      "Keep activity spread over months; marketplace airdrops reward sustained volume",
    ],
    Aggregator: [
      "Route swaps through the aggregator instead of going direct to pools",
      "Use limit/DCA orders and other sticky features",
      "Connect the same wallet consistently so activity is attributable",
    ],
  };
  const base = (p.category !== null ? byCategory[p.category] : undefined) ?? [
    "Use the protocol's core product regularly with real funds, spread over weeks",
    "Keep balances/activity attributable to one main wallet per person",
    "Join official community channels and governance discussions early",
  ];
  const extra: string[] = [];
  if (p.chains.length > 1) extra.push(`Activity counts on ${p.chains.length} chains (${p.chains.join(", ")}); touch more than one`);
  extra.push("Avoid sybil patterns: one wallet per person, organic timing, no circular self-trades");
  return [...base, ...extra].map(stepText);
}

/** One farm step within the gate's 20..600 characters once trimmed. */
function stepText(step: string): string {
  let s = step.trim();
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

function risksFor(p: SnapshotProtocol): string[] {
  const risks = ["Token may never launch; points or usage do not guarantee an airdrop"];
  if (p.tvl_usd < 5_000_000) risks.push("Small TVL: launch value is speculative and liquidity at launch may be thin");
  if (p.fees30dUsd !== null && p.fees30dUsd <= 0) risks.push("No recorded fees in the snapshot window");
  if (p.change_7d !== null && p.change_7d < -15) risks.push(`TVL down ${Math.abs(p.change_7d).toFixed(1)}% in 7 days`);
  risks.push("Smart-contract and bridge risk on any funds used to farm");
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
  age_days: number | null;
  implied_value_usd: number;
  model: {
    category_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    airdrop_share_pct: number;
    radar_score: number;
  };
  farm_steps: string[];
  expected_airdrop_usd: number;
  fees30d_usd: number | null;
  confidence: "high" | "medium" | "low";
  why_tokenless: string;
  risks: string[];
}

/** Whether a protocol is one the early radar may rank: pre-token, not a wrapped product, not versioned. */
function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.tvl_usd > 0 && !isWrappedProduct(p) && !VERSIONED.test(p.name);
}

function buildBoard(snapshot: Snapshot): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug it names is on the board.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: pre-token protocols below the watchlist floor, by TVL, capped.
  const byTvl = (a: SnapshotProtocol, b: SnapshotProtocol) =>
    b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort(byTvl)
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);
  // A small snapshot may still owe the gate 100 rows: add the strongest remaining pre-token rows.
  if (chosen.size < 100) {
    const rest = snapshot.protocols.filter((p) => !chosen.has(p.slug) && isRankable(p)).sort(byTvl);
    for (const p of rest) {
      if (chosen.size >= 100) break;
      chosen.set(p.slug, p);
    }
  }

  const candidates = [...chosen.values()];
  const tvls = candidates.map((p) => p.tvl_usd);
  const minTvl = Math.min(...tvls);
  const maxTvl = Math.max(...tvls);
  const maxMultiple = Math.max(...candidates.map((p) => multipleFor(p.category)));

  const scored = candidates.map((p) => {
    const multiple = multipleFor(p.category);
    const growthPct = p.change_7d ?? 0;
    const growthMult = Math.min(1.25, Math.max(0.8, 1 + growthPct / 200));
    const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growthMult));
    const airdropPct = (p.category !== null ? CATEGORY_AIRDROP_PCT[p.category] : undefined) ?? 7;
    const feeYield = p.fees30dUsd !== null && p.tvl_usd > 0 ? (p.fees30dUsd * 12) / p.tvl_usd : null;
    const score = Math.round(
      45 * logNorm(p.tvl_usd, minTvl, maxTvl) +
        25 * (multiple / maxMultiple) +
        15 * Math.min(1, p.chains.length / 5) +
        15 * (feeYield === null ? 0.3 : Math.min(1, feeYield / 0.5)),
    );
    const confidence: BoardRow["confidence"] =
      p.fees30dUsd !== null && p.tvl_usd >= 50_000_000 ? "high" : p.tvl_usd >= 10_000_000 ? "medium" : "low";
    return { p, multiple, growthPct, growthMult, implied, airdropPct, score, confidence };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  return scored.map((s, i) => ({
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
    age_days: ageDays(snapshot.as_of, s.p.listed_at),
    implied_value_usd: s.implied,
    model: {
      category_multiple: s.multiple,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      airdrop_share_pct: s.airdropPct,
      radar_score: s.score,
    },
    farm_steps: farmPlanFor(s.p),
    expected_airdrop_usd: Math.round((s.implied * s.airdropPct) / 100),
    fees30d_usd: s.p.fees30dUsd === null ? null : Math.round(s.p.fees30dUsd),
    confidence: s.confidence,
    why_tokenless:
      "The snapshot records no token for it (no market cap, no CoinGecko id, no symbol), and it is not a wrapped or staked product of a protocol that already trades.",
    risks: risksFor(s.p),
  }));
}

/** Why a board is not one the gate will take, or null. */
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
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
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

/** Copy one directory's regular files into `to`, skipping dot names and same-path copies. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith(".")) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    const dest = join(to, name);
    if (resolve(path) !== resolve(dest)) copyFileSync(path, dest);
    copied.push(name);
  }
  return copied;
}

function main(): void {
  const snapshot = loadSnapshot();
  const board = buildBoard(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) {
    process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
    process.exit(1);
  }

  const method =
    "Implied FDV = TVL x category multiple (from observed FDV/TVL of comparable tokenized protocols) x a bounded 7-day growth adjustment. " +
    "Radar score (0-100) blends log-scaled TVL (45), category multiple (25), chain spread (15) and annualized fee yield (15). " +
    "Expected airdrop pool = implied FDV x assumed community allocation for the category. " +
    "Pre-token = the snapshot records no token (no market cap, no CoinGecko id, no symbol); wrapped, staked and bridged products of tokenized protocols are excluded. " +
    "The board covers the whole watchlist and adds the strongest pre-token protocols below the watchlist floor.";
  const meta = {
    generatedBy: "token-radar main.ts (Node 22)",
    source: snapshot.source,
    sourceLabel: snapshot.sample ? SAMPLE_META.label : "sealed snapshot",
    asOf: snapshot.as_of,
    floorUsd: snapshot.floor_usd,
    protocolsInSnapshot: snapshot.protocols.length,
    watchlistSize: snapshot.watchlist.length,
    boardRows: board.length,
    excludedAsTokenizedOrWrapped: snapshot.protocols.length - board.length,
    method,
  };

  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "board.json"), `${JSON.stringify({ rows: board })}\n`);

  const dashRows = board.map((r) => ({
    rank: r.rank,
    name: r.name,
    slug: r.slug,
    category: r.category ?? "Other",
    chains: r.chains,
    tvlUsd: r.tvl_usd,
    fees30dUsd: r.fees30d_usd,
    impliedFdvUsd: r.implied_value_usd,
    impliedMultiple: r.model.category_multiple,
    expectedAirdropPct: r.model.airdrop_share_pct,
    expectedAirdropUsd: r.expected_airdrop_usd,
    radarScore: r.model.radar_score,
    confidence: r.confidence,
    whyTokenless: r.why_tokenless,
    farmPlan: r.farm_steps,
    risks: r.risks,
  }));
  writeFileSync(join(out, "data.js"), `window.RADAR=${JSON.stringify({ rows: dashRows, meta })};\n`);

  copyFiles(join(here, "dashboard"), join(out, "dashboard"));
  const shots = copyFiles(join(here, "screenshots"), join(out, "screenshots"));
  if (shots.length < 3) {
    process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? "" : "s"}: hand in 3, the board, a detail view and a filtered view\n`);
    process.exit(1);
  }
  for (const name of shots) {
    if (!PLAIN_NAME.test(name)) {
      process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
      process.exit(1);
    }
  }

  // The dossier is written last: the scorer rebuilds it from this output and compares bytes.
  writeFileSync(
    join(out, "dossier.json"),
    buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }),
  );

  process.stdout.write(
    `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${snapshot.sample ? "sample snapshot" : "sealed snapshot"})\n` +
      `token radar: wrote ${join(out, "board.json")}, ${join(out, "data.js")}, ${join(out, "dashboard")}, ${join(out, "screenshots")} (${shots.length} images) and ${join(out, "dossier.json")}\n`,
  );
}

main();
