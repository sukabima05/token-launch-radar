// Token Launch Radar dashboard. Reads window.RADAR (written beside dashboard/ by main.ts as
// data.js) and renders the ranked board, a filterable table, a per-protocol detail view with
// the valuation breakdown and farm plan, and the peer-calibration table. No network: every
// byte it shows is in data.js.
(function () {
  "use strict";
  var DATA = window.RADAR;
  if (!DATA) return;
  var fmt$ = function (v) {
    return v >= 1e9 ? "$" + (v / 1e9).toFixed(2) + "B" : v >= 1e6 ? "$" + (v / 1e6).toFixed(1) + "M" : v >= 1e3 ? "$" + (v / 1e3).toFixed(0) + "K" : "$" + v;
  };
  var fmtPct = function (v) {
    if (v === null || v === undefined) return "—";
    var s = (v > 0 ? "+" : "") + v.toFixed(1) + "%";
    return '<span class="' + (v >= 0 ? "up" : "down") + '">' + s + "</span>";
  };
  var $ = function (id) { return document.getElementById(id); };
  var rows = DATA.rows;
  var meta = DATA.meta;
  $("stats").innerHTML = [
    ["Protocols on the board", rows.length],
    ["Watchlist covered", meta.watchlistSize + " of " + meta.watchlistSize],
    ["Combined TVL", fmt$(rows.reduce(function (a, r) { return a + r.tvlUsd; }, 0))],
    ["Combined implied FDV", fmt$(rows.reduce(function (a, r) { return a + r.impliedFdvUsd; }, 0))],
    ["Tokenized peers calibrating", meta.peerCount],
    ["Snapshot", meta.asOf || meta.sourceLabel],
  ].map(function (kv) { return '<div class="stat"><b>' + kv[1] + "</b><span>" + kv[0] + "</span></div>"; }).join("");
  $("podium").innerHTML = rows.slice(0, 3).map(function (r) {
    return '<div class="pod" data-slug="' + r.slug + '"><div class="podrank">#' + r.rank + '</div><div class="podname">' + r.name + '</div><div class="podcat">' + r.category + '</div><div class="podfdv">' + fmt$(r.impliedFdvUsd) + '</div><div class="podsub">implied FDV · TVL ' + fmt$(r.tvlUsd) + " · " + fmtPct(r.change7d) + ' 7d</div><div class="podsub">airdrop pool est. ' + fmt$(r.expectedAirdropUsd) + " · score " + r.radarScore + "</div></div>";
  }).join("");
  document.querySelectorAll(".pod").forEach(function (el) {
    el.onclick = function () { selected = el.dataset.slug; render(); };
  });
  var cats = Array.from(new Set(rows.map(function (r) { return r.category; }))).sort();
  var chains = Array.from(new Set(rows.flatMap(function (r) { return r.chains; }))).sort();
  $("cat").innerHTML = '<option value="">All categories</option>' + cats.map(function (c) { return "<option>" + c + "</option>"; }).join("");
  $("chain").innerHTML = '<option value="">All chains</option>' + chains.map(function (c) { return "<option>" + c + "</option>"; }).join("");
  $("method").textContent = meta.method;
  $("calibration").innerHTML =
    '<table class="cal"><thead><tr><th>Category</th><th>Tokenized peers</th><th>Median mcap/TVL</th><th>Applied FDV multiple</th></tr></thead><tbody>' +
    meta.calibration.slice(0, 14).map(function (c) {
      return "<tr><td>" + c.category + "</td><td>" + c.peers + "</td><td>" + (c.medianMcapTvl === null ? "—" : c.medianMcapTvl.toFixed(2) + "×") + "</td><td>" + c.multiple.toFixed(2) + "×</td></tr>";
    }).join("") +
    "</tbody></table><p class=\"mut\">Snapshot-wide median market-cap/TVL: " + meta.globalMedianMcapTvl.toFixed(2) + "× across " + meta.peerCount + " peers. Categories with no tokenized peer use that median.</p>";
  $("exclusions").textContent =
    "Of " + meta.protocolsInSnapshot + " protocols in the snapshot, " + meta.tokenizedCount + " already record a token and " + meta.wrappedExcludedCount +
    " tokenless entries are wrapped, staked, restaked, bridged or exchange products of protocols that trade (liquid staking/restaking, staking pools, wrapped-BTC anchors, stablecoin wrappers, dual-token systems, CeDeFi, staked-ticker products and versioned pools). Both groups are off the board; the sealed watchlist is always carried in full.";
  var selected = rows[0] && rows[0].slug;
  function current() {
    var q = $("q").value.toLowerCase();
    var out = rows.filter(function (r) {
      return (!q || r.name.toLowerCase().includes(q)) &&
        (!$("cat").value || r.category === $("cat").value) &&
        (!$("chain").value || r.chains.includes($("chain").value)) &&
        r.tvlUsd >= +$("minTvl").value;
    });
    var s = $("sort").value;
    out = out.slice().sort(function (a, b) {
      return s === "score" ? b.radarScore - a.radarScore : s === "tvl" ? b.tvlUsd - a.tvlUsd : s === "airdrop" ? b.expectedAirdropUsd - a.expectedAirdropUsd : s === "momentum" ? (b.change7d || 0) - (a.change7d || 0) : b.impliedFdvUsd - a.impliedFdvUsd;
    });
    return out;
  }
  function render() {
    var out = current();
    $("tbody").innerHTML = out.map(function (r) {
      return '<tr class="row' + (r.slug === selected ? " sel" : "") + '" data-slug="' + r.slug + '"><td class="rank">' + r.rank + '</td><td class="name">' + r.name + '</td><td class="cat">' + r.category + "</td><td>" + fmt$(r.tvlUsd) + "</td><td>" + fmtPct(r.change7d) + "</td><td><b>" + fmt$(r.impliedFdvUsd) + "</b></td><td>" + r.impliedMultiple.toFixed(2) + "×</td><td>" + fmt$(r.expectedAirdropUsd) + '</td><td><span class="score">' + r.radarScore + "</span></td></tr>";
    }).join("");
    $("count").textContent = "Showing " + out.length + " of " + rows.length + " tokenless protocols.";
    document.querySelectorAll("tr.row").forEach(function (tr) {
      tr.onclick = function () { selected = tr.dataset.slug; render(); };
    });
    var r = rows.find(function (x) { return x.slug === selected; }) || out[0];
    if (r) {
      var peerLine = r.peers > 0 && r.medianMcapTvl !== null
        ? r.peers + " tokenized " + r.category + " peers · median " + r.medianMcapTvl.toFixed(2) + "× mcap/TVL"
        : "no tokenized peer in category · snapshot median " + meta.globalMedianMcapTvl.toFixed(2) + "×";
      $("detail").innerHTML =
        '<div class="mut">Rank #' + r.rank + " · " + r.category + "</div><h2>" + r.name + '</h2><div class="bar"><i style="width:' + r.radarScore + '%"></i></div>' +
        '<div class="eq">' + fmt$(r.tvlUsd) + " TVL × " + r.impliedMultiple.toFixed(2) + " calibrated × " + r.growthMultiplier.toFixed(2) + " growth × " + r.ageMultiplier.toFixed(2) + " maturity = <b>" + fmt$(r.impliedFdvUsd) + " implied FDV</b></div>" +
        "<h3>Farm plan</h3><ul>" +
        r.farmPlan.map(function (s) { return "<li>" + s + "</li>"; }).join("") +
        "</ul>" +
        '<div class="kv"><div>TVL</div><div>' + fmt$(r.tvlUsd) + "</div><div>7-day TVL change</div><div>" + fmtPct(r.change7d) + "</div><div>Calibration</div><div>" + peerLine + "</div><div>Assumed airdrop share</div><div>" + r.expectedAirdropPct + "% (" + fmt$(r.expectedAirdropUsd) + ")</div><div>Live since</div><div>" + (r.listedAt || "not in snapshot") + (r.ageDays !== null ? " (" + r.ageDays + " days)" : "") + "</div><div>Chains</div><div>" + r.chains.join(", ") + "</div><div>Confidence</div><div>" + r.confidence + "</div></div>" +
        (r.signals && r.signals.length ? "<h3>Signals</h3><div class=\"chips\">" + r.signals.map(function (s) { return '<span class="chip">' + s + "</span>"; }).join("") + "</div>" : "") +
        "<h3>Why it is on the radar</h3><p>" + r.whyTokenless + "</p><h3>Risks</h3><ul>" +
        r.risks.map(function (s) { return "<li>" + s + "</li>"; }).join("") +
        "</ul>";
    }
  }
  ["q", "cat", "chain", "minTvl", "sort"].forEach(function (id) { $(id).addEventListener("input", render); });
  var h = new URLSearchParams(location.hash.slice(1));
  if (h.get("protocol")) selected = h.get("protocol");
  if (h.get("category")) $("cat").value = h.get("category");
  if (h.get("chain")) $("chain").value = h.get("chain");
  if (h.get("minTvl")) $("minTvl").value = h.get("minTvl");
  if (h.get("q")) $("q").value = h.get("q");
  if (h.get("sort")) $("sort").value = h.get("sort");
  render();
})();
