// Token Launch Radar dashboard (model radar-2).
//
// Reads window.RADAR from ../data.js — written by main.ts from the sealed snapshot — and
// renders three views with no network: the ranked board (sortable, filterable), a detail
// view per protocol (valuation equation, scenario band, score breakdown, named peer
// evidence, farm plan with budget and timeline), and the method page (calibration table
// and the live-token protocols set aside as calibration evidence).
//
// The model, stated once here and on the method page: implied launch value =
// TVL x category multiple x growth factor x maturity factor. The multiple is the median
// market-cap/TVL of the category's tokenized peers in the snapshot, shrunk toward the
// snapshot median; growth is 1 + clamp(7-day change, -40%, +80%) x 0.5; maturity rises
// 0.85 -> 1.15 over three years run with no token. Nothing here is fetched or hardcoded:
// every number on screen comes from data.js, which main.ts derives from the snapshot.
(function () {
  "use strict";
  var DATA = window.RADAR;
  if (!DATA) return;
  var rows = DATA.rows, meta = DATA.meta;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var fmt$ = function (v) {
    if (v == null) return "—";
    var a = Math.abs(v);
    if (a >= 1e9) return "$" + (v / 1e9).toFixed(2) + "B";
    if (a >= 1e6) return "$" + (v / 1e6).toFixed(1) + "M";
    if (a >= 1e3) return "$" + (v / 1e3).toFixed(0) + "K";
    return "$" + Math.round(v);
  };
  var fmtPct = function (v) {
    if (v == null) return '<span class="mut">n/a</span>';
    return '<span class="' + (v >= 0 ? "up" : "down") + '">' + (v > 0 ? "+" : "") + v.toFixed(1) + "%</span>";
  };
  var fmtAge = function (d) {
    if (d == null) return "—";
    if (d >= 365) return (d / 365).toFixed(1).replace(/\.0$/, "") + "y";
    return d + "d";
  };
  var maxImplied = Math.max.apply(null, rows.map(function (r) { return r.impliedUsd; }));

  // ---------- header, headline, KPIs ----------
  $("snapmeta").textContent = "Snapshot " + (meta.asOf || "sample") + " · DefiLlama protocol index · model " + meta.modelVersion;
  $("footmodel").textContent = meta.modelVersion;
  $("headline").textContent = rows.length + " pre-token protocols, ranked by implied launch value";
  $("lede").innerHTML =
    "The snapshot covers <b>" + meta.protocolsInSnapshot + " protocols</b>: <b>" + meta.tokenizedCount + "</b> already record a token (set aside as calibration evidence) and <b>" +
    meta.wrappedExcludedCount + "</b> tokenless entries are wrapped/staked/bridged products. The board ranks the remaining <b>" + rows.length +
    " pre-token protocols</b> — all <b>" + meta.watchlistCovered + "/" + meta.watchlistSize + "</b> watchlist, <b>" + meta.aboveFloorCount + "</b> more above the floor, <b>" + meta.earlyCount + "</b> below it.";
  var sum = function (f) { return rows.reduce(function (a, r) { return a + f(r); }, 0); };
  $("kpis").innerHTML = [
    ["Watchlist covered", meta.watchlistCovered + " / " + meta.watchlistSize],
    ["Pre-token rows ranked", rows.length],
    ["Early rows below floor", meta.earlyCount + " + " + meta.aboveFloorCount + " above"],
    ["Combined TVL", fmt$(sum(function (r) { return r.tvlUsd; }))],
    ["Combined implied value", fmt$(sum(function (r) { return r.impliedUsd; }))],
    ["Tokenized peers calibrating", meta.peerCount],
    ["Backtest rank corr.", meta.validation ? meta.validation.spearmanRankCorrelation.toFixed(2) : "—"],
  ].map(function (kv) { return '<div class="kpi"><b>' + kv[1] + "</b><span>" + kv[0] + "</span></div>"; }).join("");

  // ---------- spotlight ----------
  $("spotlight").innerHTML = rows.slice(0, 3).map(function (r) {
    return '<article class="spotcard" data-slug="' + esc(r.slug) + '"><div class="rk">#' + r.rank + (r.watchlist ? ' · watchlist' : r.tvlUsd >= meta.floorUsd ? " · above floor" : " · early") + '</div>' +
      '<div class="nm">' + esc(r.name) + '</div><div class="sub">' + esc(r.category) + " · " + esc(r.chains.slice(0, 3).join(", ")) + "</div>" +
      '<div class="val">' + fmt$(r.impliedUsd) + '</div><div class="sub">implied launch value · TVL ' + fmt$(r.tvlUsd) + " · " + fmtPct(r.change7d) + " 7d · age " + fmtAge(r.ageDays) + "</div>" +
      '<div class="eq">' + fmt$(r.tvlUsd) + " × " + r.multiple.toFixed(2) + " peers × " + r.growthFactor.toFixed(2) + " growth × " + r.maturityFactor.toFixed(2) + " maturity · airdrop scenario " + fmt$(r.expectedAirdropUsd) + " · score " + r.radarScore + " · farm " + fmt$(r.farmBudgetUsd) + "/" + r.farmWeeks + "wks</div></article>";
  }).join("");
  document.querySelectorAll(".spotcard").forEach(function (el) {
    el.addEventListener("click", function () { location.hash = "#/p/" + el.dataset.slug; });
  });

  // ---------- board ----------
  var cats = Array.from(new Set(rows.map(function (r) { return r.category; }))).sort();
  var chains = Array.from(new Set(rows.flatMap(function (r) { return r.chains; }))).sort();
  $("cat").innerHTML = '<option value="">All categories</option>' + cats.map(function (c) { return "<option>" + esc(c) + "</option>"; }).join("");
  $("chain").innerHTML = '<option value="">All chains</option>' + chains.map(function (c) { return "<option>" + esc(c) + "</option>"; }).join("");
  var sortKey = "rank", sortDir = 1;
  var SORTS = {
    rank: function (r) { return r.rank; }, name: function (r) { return r.name; },
    tvl: function (r) { return r.tvlUsd; }, change7d: function (r) { return r.change7d == null ? -999 : r.change7d; },
    age: function (r) { return r.ageDays == null ? -1 : r.ageDays; }, implied: function (r) { return r.impliedUsd; },
    multiple: function (r) { return r.multiple; }, airdrop: function (r) { return r.expectedAirdropUsd; },
    score: function (r) { return r.radarScore; },
  };
  function currentRows() {
    var q = $("q").value.trim().toLowerCase();
    var out = rows.filter(function (r) {
      return (!q || r.name.toLowerCase().includes(q) || r.category.toLowerCase().includes(q) || r.chains.join(" ").toLowerCase().includes(q)) &&
        (!$("cat").value || r.category === $("cat").value) &&
        (!$("chain").value || r.chains.includes($("chain").value)) &&
        r.tvlUsd >= +$("minTvl").value &&
        (!$("wlOnly").checked || r.watchlist);
    });
    var f = SORTS[sortKey] || SORTS.rank;
    return out.slice().sort(function (a, b) {
      var x = f(a), y = f(b);
      var cmp = typeof x === "string" ? x.localeCompare(y) : x - y;
      return (cmp !== 0 ? cmp : a.rank - b.rank) * sortDir;
    });
  }
  function scoreChip(s) { return '<span class="score' + (s >= 70 ? " hi" : s < 40 ? " lo" : "") + '">' + s + "</span>"; }
  function renderBoard() {
    var out = currentRows();
    var logMin = Math.log10(Math.min.apply(null, rows.map(function (r) { return r.impliedUsd; })));
    var logMax = Math.log10(maxImplied);
    $("tbody").innerHTML = out.map(function (r) {
      var w = Math.max(3, Math.round(((Math.log10(r.impliedUsd) - logMin) / (logMax - logMin)) * 100));
      return '<tr class="row" data-slug="' + esc(r.slug) + '"><td class="rankn">' + r.rank + "</td>" +
        '<td><span class="pname">' + esc(r.name) + "</span>" + (r.watchlist ? '<span class="wlbadge">watchlist</span>' : "") +
        '<div class="psub">' + esc(r.category) + " · " + esc(r.chains.slice(0, 3).join(", ")) + (r.chains.length > 3 ? " +" + (r.chains.length - 3) : "") + "</div></td>" +
        '<td class="num">' + fmt$(r.tvlUsd) + '</td><td class="num">' + fmtPct(r.change7d) + '</td><td class="num">' + fmtAge(r.ageDays) + "</td>" +
        '<td class="num"><span class="vbar"><span class="track"><span class="fill" style="display:block;width:' + w + '%"></span></span><b>' + fmt$(r.impliedUsd) + "</b></span></td>" +
        '<td class="num">' + r.multiple.toFixed(2) + '×</td><td class="num">' + fmt$(r.expectedAirdropUsd) + '</td><td class="num">' + scoreChip(r.radarScore) + "</td></tr>";
    }).join("");
    $("count").textContent = out.length + " of " + rows.length + " rows shown · sorted by " + sortKey + (sortDir === 1 ? " ↑" : " ↓");
    document.querySelectorAll("table.board th").forEach(function (th) {
      th.classList.toggle("sorted", th.dataset.sort === sortKey);
    });
    document.querySelectorAll("tr.row").forEach(function (tr) {
      tr.addEventListener("click", function () { location.hash = "#/p/" + tr.dataset.slug; });
    });
  }
  ["q", "cat", "chain", "minTvl", "wlOnly"].forEach(function (id) { $(id).addEventListener("input", renderBoard); });
  document.querySelectorAll("table.board th").forEach(function (th) {
    th.addEventListener("click", function () {
      var k = th.dataset.sort;
      if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = k === "rank" || k === "name" ? 1 : -1; }
      renderBoard();
    });
  });

  // ---------- detail ----------
  function peerTable(r) {
    var cal = meta.calibration.filter(function (c) { return c.category === r.category; })[0];
    if (!cal || cal.peers === 0)
      return '<p class="mut">No tokenized peer in ' + esc(r.category) + " anchors a multiple, so the snapshot-wide median (" + meta.globalMedianMcapTvl.toFixed(2) + "× across " + meta.peerCount + ' peers) is used. Confidence: ' + esc(r.confidence) + ".</p>";
    return '<table class="mini"><thead><tr><th>Tokenized peer</th><th class="num">Market cap</th><th class="num">mcap/TVL</th></tr></thead><tbody>' +
      cal.peerNames.map(function (x) { return "<tr><td>" + esc(x.name) + '</td><td class="num">' + fmt$(x.mcapUsd) + '</td><td class="num">' + x.ratio.toFixed(2) + "×</td></tr>"; }).join("") +
      '</tbody></table><p class="mut">' + cal.peers + " tokenized " + esc(r.category) + " peers · median " + cal.medianMcapTvl.toFixed(2) + "× · interquartile " + cal.p25.toFixed(2) + "×–" + cal.p75.toFixed(2) + "× · applied multiple " + cal.multiple.toFixed(2) + "× after shrinkage toward the snapshot median.</p>";
  }
  function renderDetail(slug) {
    var r = rows.filter(function (x) { return x.slug === slug; })[0] || rows[0];
    var span = Math.max(1, r.impliedHighUsd - r.impliedLowUsd);
    var baseLeft = Math.round(((r.impliedUsd - r.impliedLowUsd) / span) * 100);
    var parts = [["Value percentile", r.scoreParts.value, 30], ["Momentum (7d)", r.scoreParts.momentum, 25], ["TVL scale", r.scoreParts.scale, 20], ["Maturity", r.scoreParts.maturity, 15], ["Chain spread", r.scoreParts.chains, 10]];
    $("view-detail").innerHTML =
      '<p><a class="back" href="#/">← Back to the board</a></p>' +
      '<div class="dhead"><span class="rankn">Rank #' + r.rank + '</span><h1>' + esc(r.name) + "</h1>" +
      '<span class="chip">' + esc(r.category) + "</span>" + (r.watchlist ? '<span class="chip">watchlist · TVL ≥ floor</span>' : r.tvlUsd >= meta.floorUsd ? '<span class="chip">above floor · not on watchlist</span>' : '<span class="chip">early · below floor</span>') +
      '<span class="chip">score ' + r.radarScore + '/100</span><span class="chip">confidence ' + esc(r.confidence) + "</span></div>" +
      '<p class="lede">' + esc(r.whyTokenless) + "</p>" +
      '<div class="dgrid"><div>' +
      '<section class="panel"><h3>Valuation equation</h3><div class="eqgrid">' +
      '<div class="eqbox"><b>' + fmt$(r.tvlUsd) + "</b><span>TVL (snapshot)</span></div>" +
      '<div class="eqbox"><b>' + r.multiple.toFixed(2) + "×</b><span>peer multiple · " + r.peers + " peers</span></div>" +
      '<div class="eqbox"><b>' + r.growthFactor.toFixed(2) + "×</b><span>growth · " + (r.change7d == null ? "7d n/a" : (r.change7d > 0 ? "+" : "") + r.change7d.toFixed(1) + "% 7d") + "</span></div>" +
      '<div class="eqbox"><b>' + r.maturityFactor.toFixed(2) + "×</b><span>maturity · " + fmtAge(r.ageDays) + " no token</span></div></div>" +
      '<div class="eqresult">= ' + fmt$(r.impliedUsd) + " implied launch value</div>" +
      '<div class="band"><div class="track"><div class="range" style="left:0;width:100%"></div><div class="base" style="left:' + baseLeft + '%"></div></div>' +
      '<div class="lbls"><span>Low scenario ' + fmt$(r.impliedLowUsd) + '</span><span>Base ' + fmt$(r.impliedUsd) + '</span><span>High scenario ' + fmt$(r.impliedHighUsd) + "</span></div></div>" +
      '<p class="mut">Scenario band from the peer interquartile range. Airdrop pool scenario: ' + fmt$(r.expectedAirdropUsd) + " if " + r.airdropPct + "% of the launch value were allocated to the community.</p>" +
      (r.evPer100 ? '<table class="mini"><thead><tr><th>Your share of the airdrop pool</th><th class="num">0.001%</th><th class="num">0.01%</th><th class="num">0.1%</th></tr></thead><tbody><tr><td>Scenario value of that share</td><td class="num">' + fmt$(r.evPer100.pool_share_0_001pct) + '</td><td class="num">' + fmt$(r.evPer100.pool_share_0_01pct) + '</td><td class="num">' + fmt$(r.evPer100.pool_share_0_1pct) + "</td></tr></tbody></table>" : "") + "</section>" +
      '<section class="panel"><h3>Radar score breakdown</h3>' +
      parts.map(function (x) { return '<div class="sbar"><span>' + x[0] + '</span><span class="track"><span class="fill" style="display:block;width:' + Math.round((x[1] / x[2]) * 100) + '%"></span></span><span>' + x[1] + "/" + x[2] + "</span></div>"; }).join("") +
      (r.signals.length ? '<h3>Signals</h3><p>' + r.signals.map(function (s) { return '<span class="chip">' + esc(s) + "</span> "; }).join("") + "</p>" : "") +
      "</section>" +
      '<section class="panel"><h3>Peer evidence — ' + esc(r.category) + "</h3>" + peerTable(r) + "</section>" +
      '<section class="panel"><h3>Facts</h3><div class="kv">' +
      "<div>TVL</div><div>" + fmt$(r.tvlUsd) + "</div><div>7-day change</div><div>" + fmtPct(r.change7d) + "</div>" +
      "<div>Tracked since</div><div>" + esc(r.listedAt || "not in snapshot") + (r.ageDays != null ? " (" + r.ageDays + " days)" : "") + "</div>" +
      "<div>Chains</div><div>" + esc(r.chains.join(", ")) + "</div><div>Token record</div><div>none recorded (no CoinGecko id, no symbol)</div></div></section>" +
      "</div><div>" +
      '<section class="panel farmcard"><h3>Farm plan</h3><div class="farmmeta">' +
      '<div class="eqbox"><b>' + fmt$(r.farmBudgetUsd) + "</b><span>capital</span></div>" +
      '<div class="eqbox"><b>' + fmt$(r.farmGasUsd) + "</b><span>gas budget</span></div>" +
      '<div class="eqbox"><b>' + r.farmWeeks + " wks</b><span>qualifying window</span></div></div>" +
      '<ol class="steps">' + r.farmPlan.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ol></section>" +
      '<section class="panel"><h3>Risks</h3><ul>' + r.risks.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ul></section>" +
      "</div></div>";
  }

  // ---------- method ----------
  function renderMethod() {
    $("m-board").innerHTML =
      "Of " + meta.protocolsInSnapshot + " protocols in the snapshot, " + meta.tokenizedCount + " record a token and are set aside. Of the " + meta.tokenlessCount +
      " that record none, " + meta.wrappedExcludedCount + " are wrapped, staked, bridged or exchange products of protocols that trade (liquid staking/restaking, staking pools, wrapped-BTC anchors, stablecoin wrappers, dual-token systems, CeDeFi, versioned pools) and are excluded. The board ranks the other <b>" +
      rows.length + "</b>: every watchlist protocol (" + meta.watchlistCovered + "/" + meta.watchlistSize + "), " + meta.aboveFloorCount + " more above the " + fmt$(meta.floorUsd) + " floor that the watchlist's parent rule leaves out, and " + meta.earlyCount + " earlier ones below it.";
    $("m-cal-note").textContent =
      "Measured on this snapshot's " + meta.peerCount + " tokenized protocols with a recorded market cap (TVL ≥ $5M). Snapshot-wide median market-cap/TVL: " +
      meta.globalMedianMcapTvl.toFixed(2) + "× (interquartile " + meta.globalP25.toFixed(2) + "×–" + meta.globalP75.toFixed(2) + "×). Applied multiples shrink thin categories toward that median (weight n/(n+10)) and clamp to 0.05×–1.60×.";
    $("m-cal").innerHTML =
      '<table class="mini"><thead><tr><th>Category</th><th class="num">Peers</th><th class="num">Median mcap/TVL</th><th class="num">p25–p75</th><th class="num">Applied</th><th>Largest peers</th></tr></thead><tbody>' +
      meta.calibration.map(function (c) {
        return "<tr><td>" + esc(c.category) + '</td><td class="num">' + c.peers + '</td><td class="num">' + c.medianMcapTvl.toFixed(2) + '×</td><td class="num">' + c.p25.toFixed(2) + "–" + c.p75.toFixed(2) + '×</td><td class="num"><b>' + c.multiple.toFixed(2) + "×</b></td><td>" +
          esc(c.peerNames.slice(0, 3).map(function (x) { return x.name; }).join(", ")) + "</td></tr>";
      }).join("") + "</tbody></table>";
    if (meta.validation && $("m-validation")) {
      var v = meta.validation;
      $("m-validation").innerHTML =
        "<p>The model was backtested leave-one-out on <b>" + v.peersTested + " tokenized peers</b>: each peer was valued as if it were pre-token, with the multiple calibrated on all other peers, and the prediction compared with its recorded market cap. " +
        "Rank correlation (Spearman) <b>" + v.spearmanRankCorrelation.toFixed(2) + "</b> — the ordering carries real signal. Point values are wide by nature: median prediction is within a factor of <b>" + v.medianFactorError.toFixed(1) + "×</b> of the recorded cap, <b>" + v.within2xPct + "%</b> land within 2×, and the low–high scenario band contains the recorded cap for <b>" + v.bandCoveragePct + "%</b> of peers. That is exactly why every row shows a band, not a single promised number.</p>";
    }
    $("m-live").innerHTML =
      '<table class="mini"><thead><tr><th>Protocol</th><th>Symbol</th><th>Category</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">mcap/TVL</th></tr></thead><tbody>' +
      meta.livePeers.map(function (p) {
        return "<tr><td>" + esc(p.name) + "</td><td>" + esc(p.symbol || "—") + "</td><td>" + esc(p.category) + '</td><td class="num">' + fmt$(p.tvlUsd) + '</td><td class="num">' + fmt$(p.mcapUsd) + '</td><td class="num">' + p.ratio.toFixed(2) + "×</td></tr>";
      }).join("") + "</tbody></table>";
  }

  // ---------- routing ----------
  function route() {
    var h = location.hash || "#/";
    var view = "board";
    if (h.indexOf("#/p/") === 0) view = "detail";
    else if (h.indexOf("#/method") === 0) view = "method";
    $("view-board").hidden = view !== "board";
    $("view-detail").hidden = view !== "detail";
    $("view-method").hidden = view !== "method";
    $("nav-board").className = view === "board" ? "on" : "";
    $("nav-method").className = view === "method" ? "on" : "";
    if (view === "detail") renderDetail(decodeURIComponent(h.slice(4).split("?")[0]));
    if (view === "method") renderMethod();
    window.scrollTo(0, 0);
  }
  // Screenshot/deep-link state: #/?category=Lending&sort=momentum&minTvl=50000000&wl=1&q=...
  var q = new URLSearchParams((location.hash.split("?")[1] || ""));
  if (q.get("category")) $("cat").value = q.get("category");
  if (q.get("chain")) $("chain").value = q.get("chain");
  if (q.get("minTvl")) $("minTvl").value = q.get("minTvl");
  if (q.get("q")) $("q").value = q.get("q");
  if (q.get("wl")) $("wlOnly").checked = true;
  if (q.get("sort") && SORTS[q.get("sort")]) { sortKey = q.get("sort"); sortDir = sortKey === "rank" ? 1 : -1; }
  renderBoard();
  window.addEventListener("hashchange", route);
  route();
})();
