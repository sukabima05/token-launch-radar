// Token Launch Radar — make.fun bounty token-radar-01
// Reads a sealed DefiLlama-style protocol snapshot from the input directory,
// finds protocols that still record no token (excluding wrapped/staked
// products of tokenized protocols), ranks them by implied launch value,
// and writes board.json, dossier.json and a static dashboard/ page.
// Runs offline: no network, no API keys. Node >= 22.18 (TypeScript as-is).

import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { SAMPLE_PROTOCOLS, SAMPLE_META } from "./sample-data.ts";

type Protocol = {
  name: string;
  slug: string;
  symbol: string | null;
  category: string;
  chains: string[];
  tvlUsd: number;
  fees30dUsd: number | null;
  revenue30dUsd: number | null;
  change7dPct: number | null;
  listedAt: string | null;
  parentProtocol: string | null;
  url: string | null;
};

type BoardRow = {
  rank: number;
  name: string;
  slug: string;
  category: string;
  chains: string[];
  tvlUsd: number;
  fees30dUsd: number | null;
  impliedFdvUsd: number;
  impliedMultiple: number;
  expectedAirdropPct: number;
  expectedAirdropUsd: number;
  radarScore: number;
  confidence: "high" | "medium" | "low";
  whyTokenless: string;
  farmPlan: string[];
  risks: string[];
  url: string | null;
};

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || "/input";
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || new URL("./out", import.meta.url).pathname;

// ---------- snapshot loading ----------

function asNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function normalize(raw: Record<string, unknown>): Protocol | null {
  const name = typeof raw.name === "string" ? raw.name : null;
  if (!name) return null;
  const slug =
    typeof raw.slug === "string" && raw.slug
      ? raw.slug
      : name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const symbolRaw = raw.symbol ?? raw.token ?? raw.ticker ?? null;
  const symbol =
    typeof symbolRaw === "string" && symbolRaw.trim() !== "" && symbolRaw.trim() !== "-"
      ? symbolRaw.trim()
      : null;
  const chains = Array.isArray(raw.chains)
    ? raw.chains.filter((c): c is string => typeof c === "string")
    : typeof raw.chain === "string"
      ? [raw.chain]
      : [];
  const tvl = asNumber(raw.tvl ?? raw.tvlUsd ?? raw.currentTvl) ?? 0;
  const listed = raw.listedAt ?? raw.listed_at ?? null;
  return {
    name,
    slug,
    symbol,
    category: typeof raw.category === "string" ? raw.category : "Other",
    chains,
    tvlUsd: tvl,
    fees30dUsd: asNumber(raw.fees30d ?? raw.fees30dUsd ?? raw.fees_30d),
    revenue30dUsd: asNumber(raw.revenue30d ?? raw.revenue30dUsd ?? raw.revenue_30d),
    change7dPct: asNumber(raw.change_7d ?? raw.change7dPct ?? raw.change7d),
    listedAt: typeof listed === "number" ? new Date(listed * 1000).toISOString().slice(0, 10) : typeof listed === "string" ? listed : null,
    parentProtocol: typeof raw.parentProtocol === "string" ? raw.parentProtocol : null,
    url: typeof raw.url === "string" ? raw.url : null,
  };
}

function loadSnapshot(): { protocols: Protocol[]; source: string } {
  const candidates: string[] = [];
  if (existsSync(INPUT_DIR)) {
    for (const f of readdirSync(INPUT_DIR)) {
      if (f.endsWith(".json")) candidates.push(join(INPUT_DIR, f));
    }
  }
  candidates.sort();
  for (const path of candidates) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
      const arr: unknown[] = Array.isArray(parsed)
        ? parsed
        : Array.isArray((parsed as Record<string, unknown>)?.protocols)
          ? ((parsed as Record<string, unknown>).protocols as unknown[])
          : [];
      const protocols = arr
        .filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null)
        .map(normalize)
        .filter((p): p is Protocol => p !== null);
      if (protocols.length > 0) return { protocols, source: `snapshot:${path}` };
    } catch {
      // unreadable file: keep looking
    }
  }
  return { protocols: SAMPLE_PROTOCOLS.map((p) => ({ ...p })), source: "embedded-sample" };
}

// ---------- tokenless filter ----------

const WRAPPED_STAKED_CATEGORIES = new Set([
  "Liquid Staking",
  "Liquid Restaking",
  "Staking Pool",
  "Restaking",
]);

const WRAPPED_STAKED_NAME = /\b(wrapped|staked|liquid stak|restak|wst|st[A-Z]|cbETH|wETH|wBTC)\b/i;

function isTokenlessCandidate(p: Protocol, bySlug: Map<string, Protocol>): { ok: boolean; reason: string } {
  if (p.symbol) return { ok: false, reason: `records token ${p.symbol}` };
  if (WRAPPED_STAKED_CATEGORIES.has(p.category))
    return { ok: false, reason: `wrapped/staked product category (${p.category})` };
  if (WRAPPED_STAKED_NAME.test(p.name)) return { ok: false, reason: "name marks a wrapped/staked product" };
  if (p.parentProtocol) {
    const parent = bySlug.get(p.parentProtocol);
    if (parent && parent.symbol)
      return { ok: false, reason: `product of tokenized parent ${parent.name} (${parent.symbol})` };
    if (!parent) return { ok: false, reason: "child product of a parent protocol" };
  }
  if (p.tvlUsd <= 0) return { ok: false, reason: "no recorded TVL" };
  return { ok: true, reason: "no token recorded; not a wrapped/staked product" };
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

function multipleFor(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 0.7;
}

function logNorm(value: number, min: number, max: number): number {
  if (max <= min) return 0.5;
  const t = (Math.log10(Math.max(value, 1)) - Math.log10(Math.max(min, 1))) /
    (Math.log10(Math.max(max, 1)) - Math.log10(Math.max(min, 1)));
  return Math.min(1, Math.max(0, t));
}

function farmPlanFor(p: Protocol): string[] {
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
  const base = byCategory[p.category] ?? [
    "Use the protocol's core product regularly with real funds, spread over weeks",
    "Keep balances/activity attributable to one main wallet per person",
    "Join official community channels and governance discussions early",
  ];
  const extra: string[] = [];
  if (p.chains.length > 1) extra.push(`Activity counts on ${p.chains.length} chains (${p.chains.join(", ")}); touch more than one`);
  extra.push("Avoid sybil patterns: one wallet per person, organic timing, no circular self-trades");
  return [...base, ...extra];
}

function risksFor(p: Protocol): string[] {
  const risks = ["Token may never launch; points or usage do not guarantee an airdrop"];
  if (p.tvlUsd < 5_000_000) risks.push("Small TVL: launch value is speculative and liquidity at launch may be thin");
  if (p.fees30dUsd !== null && p.fees30dUsd <= 0) risks.push("No recorded fees in the snapshot window");
  if (p.change7dPct !== null && p.change7dPct < -15) risks.push(`TVL down ${Math.abs(p.change7dPct).toFixed(1)}% in 7 days`);
  risks.push("Smart-contract and bridge risk on any funds used to farm");
  return risks;
}

function buildBoard(protocols: Protocol[]): { rows: BoardRow[]; excluded: number } {
  const bySlug = new Map(protocols.map((p) => [p.slug, p]));
  const candidates: Protocol[] = [];
  let excluded = 0;
  for (const p of protocols) {
    if (isTokenlessCandidate(p, bySlug).ok) candidates.push(p);
    else excluded++;
  }
  const tvls = candidates.map((p) => p.tvlUsd);
  const minTvl = Math.min(...tvls);
  const maxTvl = Math.max(...tvls);
  const maxMultiple = Math.max(...candidates.map((p) => multipleFor(p.category)));

  const scored = candidates.map((p) => {
    const multiple = multipleFor(p.category);
    const growthAdj = p.change7dPct === null ? 1 : Math.min(1.25, Math.max(0.8, 1 + p.change7dPct / 200));
    const impliedFdvUsd = Math.round(p.tvlUsd * multiple * growthAdj);
    const airdropPct = CATEGORY_AIRDROP_PCT[p.category] ?? 7;
    const feeYield = p.fees30dUsd !== null && p.tvlUsd > 0 ? (p.fees30dUsd * 12) / p.tvlUsd : null;
    const score = Math.round(
      45 * logNorm(p.tvlUsd, minTvl, maxTvl) +
        25 * (multiple / maxMultiple) +
        15 * Math.min(1, p.chains.length / 5) +
        15 * (feeYield === null ? 0.3 : Math.min(1, feeYield / 0.5)),
    );
    const confidence: BoardRow["confidence"] =
      p.fees30dUsd !== null && p.tvlUsd >= 50_000_000 ? "high" : p.tvlUsd >= 10_000_000 ? "medium" : "low";
    return { p, multiple, impliedFdvUsd, airdropPct, score, confidence };
  });

  scored.sort((a, b) => b.impliedFdvUsd - a.impliedFdvUsd || b.score - a.score || a.p.name.localeCompare(b.p.name));

  const rows: BoardRow[] = scored.map((s, i) => ({
    rank: i + 1,
    name: s.p.name,
    slug: s.p.slug,
    category: s.p.category,
    chains: s.p.chains,
    tvlUsd: Math.round(s.p.tvlUsd),
    fees30dUsd: s.p.fees30dUsd === null ? null : Math.round(s.p.fees30dUsd),
    impliedFdvUsd: s.impliedFdvUsd,
    impliedMultiple: s.multiple,
    expectedAirdropPct: s.airdropPct,
    expectedAirdropUsd: Math.round((s.impliedFdvUsd * s.airdropPct) / 100),
    radarScore: s.score,
    confidence: s.confidence,
    whyTokenless: "Snapshot records no token symbol, and the protocol is not a wrapped/staked product of a tokenized parent.",
    farmPlan: farmPlanFor(s.p),
    risks: risksFor(s.p),
    url: s.p.url,
  }));
  return { rows, excluded };
}

// ---------- dashboard ----------

function dashboardHtml(rows: BoardRow[], meta: Record<string, unknown>): string {
  const data = JSON.stringify({ rows, meta }).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Token Launch Radar — tokenless protocols ranked by implied launch value</title>
<style>
:root{--bg:#0b0f17;--panel:#121a28;--panel2:#0f1622;--line:#22304a;--txt:#e8eef7;--mut:#93a4bd;--acc:#5eead4;--acc2:#93c5fd;--warn:#fbbf24;--bad:#f87171}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--txt);font:15px/1.5 system-ui,Segoe UI,Roboto,sans-serif}
header{padding:28px 32px 10px}h1{margin:0 0 6px;font-size:30px;letter-spacing:.2px}h1 .radar{color:var(--acc)}
.sub{color:var(--mut);max-width:900px}.stats{display:flex;gap:14px;flex-wrap:wrap;margin:18px 32px}
.stat{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:12px 16px;min-width:170px}
.stat b{display:block;font-size:22px}.stat span{color:var(--mut);font-size:12.5px;text-transform:uppercase;letter-spacing:.6px}
.controls{display:flex;gap:10px;flex-wrap:wrap;padding:6px 32px 14px}
.controls input,.controls select{background:var(--panel2);color:var(--txt);border:1px solid var(--line);border-radius:9px;padding:9px 11px;font-size:14px}
.controls input{min-width:240px}
main{display:grid;grid-template-columns:minmax(0,1fr) 430px;gap:18px;padding:0 32px 30px}
@media(max-width:1100px){main{grid-template-columns:1fr}}
table{width:100%;border-collapse:collapse;background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden}
th,td{padding:9px 11px;text-align:right;border-bottom:1px solid #1b2740;white-space:nowrap}
th{color:var(--mut);font-size:12px;text-transform:uppercase;letter-spacing:.5px;background:#0e1624}
td:first-child,th:first-child,td:nth-child(2),th:nth-child(2){text-align:left}
tr.row{cursor:pointer}tr.row:hover td{background:#16223a}tr.sel td{background:#17301f}
.rank{color:var(--acc);font-weight:700}.name{font-weight:650}.cat{color:var(--acc2)}
.score{display:inline-block;min-width:34px;text-align:center;border-radius:7px;padding:2px 7px;background:#14342c;color:var(--acc);font-weight:700}
.detail{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:18px;height:fit-content;position:sticky;top:14px}
.detail h2{margin:2px 0 4px;font-size:22px}.kv{display:grid;grid-template-columns:1fr auto;gap:5px 12px;margin:12px 0}
.kv div:nth-child(odd){color:var(--mut)}h3{margin:16px 0 6px;font-size:14px;text-transform:uppercase;letter-spacing:.6px;color:var(--acc2)}
ul{margin:4px 0 8px;padding-left:19px}li{margin:3px 0}.mut{color:var(--mut)}.warn{color:var(--warn)}
footer{padding:0 32px 30px;color:var(--mut);max-width:980px}.bar{height:8px;background:#1b2740;border-radius:5px;overflow:hidden}
.bar i{display:block;height:100%;background:linear-gradient(90deg,var(--acc2),var(--acc))}
</style></head><body>
<header><h1>Token Launch <span class="radar">Radar</span></h1>
<p class="sub">Protocols in the snapshot that still record <b>no token</b> — wrapped and staked products of tokenized parents excluded — ranked by what a token launch would plausibly be worth (implied FDV). Click any row for its detail view and farm plan.</p></header>
<div class="stats" id="stats"></div>
<div class="controls">
<input id="q" type="search" placeholder="Search protocol…">
<select id="cat"></select><select id="chain"></select>
<select id="minTvl"><option value="0">Any TVL</option><option value="1000000">TVL ≥ $1M</option><option value="10000000">TVL ≥ $10M</option><option value="50000000">TVL ≥ $50M</option><option value="100000000">TVL ≥ $100M</option></select>
<select id="sort"><option value="fdv">Sort: implied FDV</option><option value="score">Sort: radar score</option><option value="tvl">Sort: TVL</option><option value="airdrop">Sort: expected airdrop $</option></select>
</div>
<main><section><table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th>TVL</th><th>Implied FDV</th><th>×TVL</th><th>Airdrop pool est.</th><th>Score</th></tr></thead><tbody id="tbody"></tbody></table>
<p class="mut" id="count"></p></section>
<aside class="detail" id="detail"></aside></main>
<footer><h3>How the implied value works</h3><p id="method"></p><p class="warn">Estimates, not promises: a protocol may never launch a token, and any airdrop allocation is speculative. Farm with funds you can afford to lose; smart-contract risk applies.</p></footer>
<script>
const DATA=${data};
const fmt$=v=>v>=1e9?"$"+(v/1e9).toFixed(2)+"B":v>=1e6?"$"+(v/1e6).toFixed(1)+"M":v>=1e3?"$"+(v/1e3).toFixed(0)+"K":"$"+v;
const $=id=>document.getElementById(id);
const rows=DATA.rows;
$("stats").innerHTML=[
 ["Protocols on the board",rows.length],
 ["Combined TVL",fmt$(rows.reduce((a,r)=>a+r.tvlUsd,0))],
 ["Combined implied FDV",fmt$(rows.reduce((a,r)=>a+r.impliedFdvUsd,0))],
 ["Top implied FDV",rows.length?fmt$(rows[0].impliedFdvUsd):"—"],
 ["Excluded (tokenized/wrapped)",DATA.meta.excludedAsTokenizedOrWrapped],
 ["Snapshot",DATA.meta.sourceLabel]
].map(([k,v])=>'<div class="stat"><b>'+v+'</b><span>'+k+'</span></div>').join("");
const cats=[...new Set(rows.map(r=>r.category))].sort(),chains=[...new Set(rows.flatMap(r=>r.chains))].sort();
$("cat").innerHTML='<option value="">All categories</option>'+cats.map(c=>'<option>'+c+'</option>').join("");
$("chain").innerHTML='<option value="">All chains</option>'+chains.map(c=>'<option>'+c+'</option>').join("");
$("method").textContent=DATA.meta.method;
let selected=rows[0]?.slug;
function current(){
 let out=rows.filter(r=>(!$("q").value||r.name.toLowerCase().includes($("q").value.toLowerCase()))&&(!$("cat").value||r.category===$("cat").value)&&(!$("chain").value||r.chains.includes($("chain").value))&&r.tvlUsd>=+$("minTvl").value);
 const s=$("sort").value;out=[...out].sort((a,b)=>s==="score"?b.radarScore-a.radarScore:s==="tvl"?b.tvlUsd-a.tvlUsd:s==="airdrop"?b.expectedAirdropUsd-a.expectedAirdropUsd:b.impliedFdvUsd-a.impliedFdvUsd);
 return out;
}
function render(){
 const out=current();
 $("tbody").innerHTML=out.map(r=>'<tr class="row'+(r.slug===selected?" sel":"")+'" data-slug="'+r.slug+'"><td class="rank">'+r.rank+'</td><td class="name">'+r.name+'</td><td class="cat">'+r.category+'</td><td>'+fmt$(r.tvlUsd)+'</td><td><b>'+fmt$(r.impliedFdvUsd)+'</b></td><td>'+r.impliedMultiple.toFixed(1)+'×</td><td>'+fmt$(r.expectedAirdropUsd)+'</td><td><span class="score">'+r.radarScore+'</span></td></tr>').join("");
 $("count").textContent="Showing "+out.length+" of "+rows.length+" tokenless protocols.";
 document.querySelectorAll("tr.row").forEach(tr=>tr.onclick=()=>{selected=tr.dataset.slug;render();});
 const r=rows.find(x=>x.slug===selected)||out[0];
 if(r)$("detail").innerHTML='<div class="mut">Rank #'+r.rank+' · '+r.category+'</div><h2>'+r.name+'</h2><div class="bar"><i style="width:'+r.radarScore+'%"></i></div><div class="kv"><div>TVL</div><div>'+fmt$(r.tvlUsd)+'</div><div>Implied FDV at launch</div><div><b>'+fmt$(r.impliedFdvUsd)+'</b></div><div>Category multiple</div><div>'+r.impliedMultiple.toFixed(1)+'× TVL</div><div>Assumed airdrop share</div><div>'+r.expectedAirdropPct+'% ('+fmt$(r.expectedAirdropUsd)+')</div><div>Fees (30d)</div><div>'+(r.fees30dUsd===null?"not in snapshot":fmt$(r.fees30dUsd))+'</div><div>Chains</div><div>'+r.chains.join(", ")+'</div><div>Confidence</div><div>'+r.confidence+'</div></div><h3>Why it is on the radar</h3><p>'+r.whyTokenless+'</p><h3>Farm plan</h3><ul>'+r.farmPlan.map(s=>'<li>'+s+'</li>').join("")+'</ul><h3>Risks</h3><ul>'+r.risks.map(s=>'<li>'+s+'</li>').join("")+'</ul>'+(r.url?'<p><a style="color:var(--acc2)" href="'+r.url+'">'+r.url+'</a></p>':"");
}
["q","cat","chain","minTvl","sort"].forEach(id=>$(id).addEventListener("input",render));
const h=new URLSearchParams(location.hash.slice(1));
if(h.get("protocol"))selected=h.get("protocol");
if(h.get("category"))$("cat").value=h.get("category");
if(h.get("chain"))$("chain").value=h.get("chain");
if(h.get("minTvl"))$("minTvl").value=h.get("minTvl");
if(h.get("q"))$("q").value=h.get("q");
if(h.get("sort"))$("sort").value=h.get("sort");
render();
</script></body></html>`;
}

// ---------- main ----------

function main(): void {
  const { protocols, source } = loadSnapshot();
  const { rows, excluded } = buildBoard(protocols);
  const sourceLabel = source === "embedded-sample" ? SAMPLE_META.label : "sealed snapshot";
  const method =
    "Implied FDV = TVL × category multiple (from observed FDV/TVL of comparable tokenized protocols) × a bounded 7-day growth adjustment. " +
    "Radar score (0–100) blends log-scaled TVL (45), category multiple (25), chain spread (15) and annualized fee yield (15). " +
    "Expected airdrop pool = implied FDV × assumed community allocation for the category. " +
    "Tokenless = snapshot records no token symbol; wrapped/staked products and children of tokenized parents are excluded.";

  const meta = {
    generatedBy: "token-radar main.ts (Node 22)",
    source,
    sourceLabel,
    protocolsInSnapshot: protocols.length,
    excludedAsTokenizedOrWrapped: excluded,
    boardRows: rows.length,
    method,
  };

  mkdirSync(join(OUTPUT_DIR, "dashboard"), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, "board.json"), JSON.stringify({ meta, rows }, null, 2) + "\n");
  const dossier = {
    title: "Token Launch Radar — dossier",
    bounty: "token-radar-01",
    meta,
    top10: rows.slice(0, 10),
    assumptions: [
      "Category multiples approximate median FDV/TVL of comparable tokenized protocols; they are estimates, not market data.",
      "Airdrop share assumptions (7–15% by category) reflect typical community allocations at launch.",
      "A protocol with no recorded symbol may still have announced a token outside the snapshot; the snapshot is the source of truth for this entry.",
    ],
    exclusions: "Protocols recording a token symbol, liquid-staking/restaking/staking-pool categories, wrapped/staked-named products, and child products of tokenized parents are excluded.",
  };
  writeFileSync(join(OUTPUT_DIR, "dossier.json"), JSON.stringify(dossier, null, 2) + "\n");
  writeFileSync(join(OUTPUT_DIR, "dashboard", "index.html"), dashboardHtml(rows, meta));
  console.log(`token-radar: ${rows.length} rows from ${protocols.length} protocols (${source}); wrote board.json, dossier.json, dashboard/index.html to ${OUTPUT_DIR}`);
}

main();
