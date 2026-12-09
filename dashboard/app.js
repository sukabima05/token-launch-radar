// Token Launch Radar dashboard. Reads window.RADAR (written beside dashboard/ by main.ts as
// data.js) and renders the ranked board, a filterable table and a per-protocol detail view with
// the farm plan. No network: every byte it shows is in data.js.
(function () {
  "use strict";
  var DATA = window.RADAR;
  if (!DATA) return;
  var fmt$ = function (v) {
    return v >= 1e9 ? "$" + (v / 1e9).toFixed(2) + "B" : v >= 1e6 ? "$" + (v / 1e6).toFixed(1) + "M" : v >= 1e3 ? "$" + (v / 1e3).toFixed(0) + "K" : "$" + v;
  };
  var $ = function (id) { return document.getElementById(id); };
  var rows = DATA.rows;
  $("stats").innerHTML = [
    ["Protocols on the board", rows.length],
    ["Watchlist covered", DATA.meta.watchlistSize + " of " + DATA.meta.watchlistSize],
    ["Combined TVL", fmt$(rows.reduce(function (a, r) { return a + r.tvlUsd; }, 0))],
    ["Combined implied FDV", fmt$(rows.reduce(function (a, r) { return a + r.impliedFdvUsd; }, 0))],
    ["Top implied FDV", rows.length ? fmt$(rows[0].impliedFdvUsd) : "—"],
    ["Snapshot", DATA.meta.sourceLabel],
  ].map(function (kv) { return '<div class="stat"><b>' + kv[1] + "</b><span>" + kv[0] + "</span></div>"; }).join("");
  var cats = Array.from(new Set(rows.map(function (r) { return r.category; }))).sort();
  var chains = Array.from(new Set(rows.flatMap(function (r) { return r.chains; }))).sort();
  $("cat").innerHTML = '<option value="">All categories</option>' + cats.map(function (c) { return "<option>" + c + "</option>"; }).join("");
  $("chain").innerHTML = '<option value="">All chains</option>' + chains.map(function (c) { return "<option>" + c + "</option>"; }).join("");
  $("method").textContent = DATA.meta.method;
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
      return s === "score" ? b.radarScore - a.radarScore : s === "tvl" ? b.tvlUsd - a.tvlUsd : s === "airdrop" ? b.expectedAirdropUsd - a.expectedAirdropUsd : b.impliedFdvUsd - a.impliedFdvUsd;
    });
    return out;
  }
  function render() {
    var out = current();
    $("tbody").innerHTML = out.map(function (r) {
      return '<tr class="row' + (r.slug === selected ? " sel" : "") + '" data-slug="' + r.slug + '"><td class="rank">' + r.rank + '</td><td class="name">' + r.name + '</td><td class="cat">' + r.category + "</td><td>" + fmt$(r.tvlUsd) + "</td><td><b>" + fmt$(r.impliedFdvUsd) + "</b></td><td>" + r.impliedMultiple.toFixed(1) + "×</td><td>" + fmt$(r.expectedAirdropUsd) + '</td><td><span class="score">' + r.radarScore + "</span></td></tr>";
    }).join("");
    $("count").textContent = "Showing " + out.length + " of " + rows.length + " tokenless protocols.";
    document.querySelectorAll("tr.row").forEach(function (tr) {
      tr.onclick = function () { selected = tr.dataset.slug; render(); };
    });
    var r = rows.find(function (x) { return x.slug === selected; }) || out[0];
    if (r) {
      $("detail").innerHTML =
        '<div class="mut">Rank #' + r.rank + " · " + r.category + "</div><h2>" + r.name + '</h2><div class="bar"><i style="width:' + r.radarScore + '%"></i></div>' +
        '<div class="kv"><div>TVL</div><div>' + fmt$(r.tvlUsd) + "</div><div>Implied FDV at launch</div><div><b>" + fmt$(r.impliedFdvUsd) + "</b></div><div>Category multiple</div><div>" + r.impliedMultiple.toFixed(1) + "× TVL</div><div>Assumed airdrop share</div><div>" + r.expectedAirdropPct + "% (" + fmt$(r.expectedAirdropUsd) + ")</div><div>Fees (30d)</div><div>" + (r.fees30dUsd === null ? "not in snapshot" : fmt$(r.fees30dUsd)) + "</div><div>Chains</div><div>" + r.chains.join(", ") + "</div><div>Confidence</div><div>" + r.confidence + "</div></div>" +
        "<h3>Why it is on the radar</h3><p>" + r.whyTokenless + "</p><h3>Farm plan</h3><ul>" +
        r.farmPlan.map(function (s) { return "<li>" + s + "</li>"; }).join("") +
        "</ul><h3>Risks</h3><ul>" +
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
