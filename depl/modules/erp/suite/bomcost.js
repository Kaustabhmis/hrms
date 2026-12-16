/* ============================================================================
   BOM Costing (DEPL Admin key "bomcost") — a module of its own.
   Material cost of every FG = Σ BOM qty × item rate.
   Rate used, in this order:
     1. Standard cost set here (collection bomc_std, one record per item)
     2. Last GRN rate / valuation rate in MAX ERP
     3. Last submitted Purchase Order rate
   Items with no rate are flagged, so the cost is never silently low.
   ========================================================================== */
(function () {
  "use strict";
  var A = window.MAXERP_API, S = window.MAXSUITE;
  if (!A || !S) return;
  var esc = A.esc, num = A.num, money = A.money, qf = A.qf, $ = A.$, $$ = A.$$, MOD = "bomcost", COLL = "bomc_std";

  S.module({ key: MOD, group: "Accounts", collections: [COLL], nav: [["bomcost", "💰 BOM Costing — per FG"], ["bomcost_rates", "🏷 BOM Costing — Item Rates"]] });

  function db() { return window.MAXDB && MAXDB.mode === "database"; }
  function canSet() { return A.canAdd(MOD); }
  function r2(x) { return Math.round(x * 100) / 100; }

  /* ---- rates */
  function poRates() {
    var m = {};
    A.docs("po").filter(function (d) { return d.docstatus === 1; }).sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); })
      .forEach(function (d) { (d.lines || []).forEach(function (l) { if (l.code && num(l.rate) > 0) m[l.code] = { rate: num(l.rate), ref: d.name + " · " + d.date }; }); });
    return m;
  }
  function rateBook() {
    var std = {}, po = poRates();
    MAXDB.all(COLL).forEach(function (d) { if (d.sku && num(d.rate) > 0) std[d.sku] = d; });
    return {
      std: std, po: po,
      of: function (sku) {
        if (std[sku]) return { rate: num(std[sku].rate), src: "Standard", ref: std[sku].note || "" };
        var v = A.valRate(sku); if (v > 0) return { rate: v, src: "GRN / valuation", ref: "" };
        if (po[sku]) return { rate: po[sku].rate, src: "Last PO", ref: po[sku].ref };
        return { rate: 0, src: "", ref: "" };
      }
    };
  }
  function costOf(m, R) {
    var lines = (m ? m.bom : []).map(function (b) { var r = R.of(b.sku); return { sku: b.sku, item: A.nameOf(b.sku) || b.item, unit: b.unit, qty: num(b.qty), rate: r.rate, src: r.src, ref: r.ref, amt: r2(num(b.qty) * r.rate) }; });
    var total = r2(A.sum(lines, function (l) { return l.amt; })), miss = lines.filter(function (l) { return !(l.rate > 0); });
    return { lines: lines, total: total, miss: miss, std: lines.filter(function (l) { return l.src === "Standard"; }).length };
  }
  S.bomCost = function (code) { return costOf(A.K.modelMap[code], rateBook()); };

  async function fanHeaders() {
    if (!db() || !S.bomHeaders) return {};
    try { var H = await S.bomHeaders(); var m = {}; (H.fans || []).forEach(function (f) { m[f.code] = f; }); return m; } catch (e) { return {}; }
  }

  /* ------------------------------------------------------- cost per FG */
  S.page("bomcost", MOD, async function () {
    A.setTitle("BOM Costing — per FG");
    var hdr = await fanHeaders(), R = rateBook();
    var rows = A.K.models.map(function (m) { var c = costOf(m, R), h = hdr[m.id] || {}; return { id: m.id, name: m.name, kind: h.kind || "", size: m.size || h.size || "", n: c.lines.length, total: c.total, miss: c.miss.length, std: c.std }; });
    var full = rows.filter(function (r) { return r.n && !r.miss; }).length, totMiss = {};
    A.K.models.forEach(function (m) { m.bom.forEach(function (b) { if (!(R.of(b.sku).rate > 0)) totMiss[b.sku] = 1; }); });
    A.view().innerHTML =
      '<div class="grid kpis" style="margin-bottom:14px">' +
      '<div class="kpi"><div class="n">' + rows.length + '</div><div class="k">FGs with a BOM</div></div>' +
      '<div class="kpi ' + (full === rows.length ? "ok" : "warn") + '"><div class="n">' + full + '</div><div class="k">Fully costed</div></div>' +
      '<a class="kpi ' + (Object.keys(totMiss).length ? "bad" : "ok") + '" href="#/s/bomcost_rates/missing" style="text-decoration:none;color:inherit"><div class="n">' + Object.keys(totMiss).length + '</div><div class="k">Items with no rate</div></a></div>' +
      (Object.keys(totMiss).length ? '<div class="note">Costs marked ⚠ are <b>low</b>: some items have no rate yet. Set them in <a href="#/s/bomcost_rates/missing">🏷 Item Rates</a> (type or paste from the price list).</div>' : "") +
      '<div class="card"><div class="row" style="margin-bottom:8px"><div class="fld"><label>Search FG</label><input id="cq" placeholder="code or name"></div>' +
      '<div class="fld" style="max-width:200px"><label>Sort</label><select id="cs"><option value="">Master order</option><option value="hi">Cost high → low</option><option value="lo">Cost low → high</option><option value="miss">Most missing rates</option></select></div>' +
      '<div class="actions"><button class="btn ghost" id="cCsv">⬇ CSV — FG costs</button><button class="btn ghost" id="cCsv2">⬇ CSV — all lines</button></div></div><div id="clist"></div></div>';
    function draw() {
      var q = $("#cq").value.trim().toLowerCase(), s = $("#cs").value;
      var list = rows.filter(function (r) { return !q || (r.id + " " + r.name).toLowerCase().indexOf(q) >= 0; }).slice();
      if (s === "hi") list.sort(function (a, b) { return b.total - a.total; }); if (s === "lo") list.sort(function (a, b) { return a.total - b.total; }); if (s === "miss") list.sort(function (a, b) { return b.miss - a.miss; });
      $("#clist").innerHTML = S.table([
        { label: "FG code", get: function (r) { return r.id; } }, { label: "Fan", get: function (r) { return r.name; } }, { label: "Type", get: function (r) { return r.kind; } },
        { label: "Items", num: true, get: function (r) { return r.n; } }, { label: "At standard", num: true, get: function (r) { return r.std; } },
        { label: "No rate", num: true, html: function (r) { return r.miss ? '<b class="danger">' + r.miss + "</b>" : '<span class="okc">0</span>'; } },
        { label: "Material cost / fan", num: true, html: function (r) { return "<b>" + money(r.total) + "</b>" + (r.miss ? ' <span title="Some items have no rate — cost is low">⚠</span>' : ""); } }],
        list, { href: function (r) { return "#/s/bomcost_fg/" + encodeURIComponent(r.id); }, empty: "No FG matches." });
      S.wireRows($("#clist"));
    }
    $("#cq").oninput = draw; $("#cs").onchange = draw; draw();
    $("#cCsv").onclick = function () { S.csv("bom-cost-per-fg.csv", [["FG code", "Fan", "Type", "Items", "At standard", "Items with no rate", "Material cost per fan"]].concat(rows.map(function (r) { return [r.id, r.name, r.kind, r.n, r.std, r.miss, r.total]; }))); };
    $("#cCsv2").onclick = function () {
      var out = [["FG code", "Fan", "Item code", "Item", "UOM", "Qty per fan", "Rate", "Rate source", "Amount"]];
      A.K.models.forEach(function (m) { costOf(m, R).lines.forEach(function (l) { out.push([m.id, m.name, l.sku, l.item, l.unit, l.qty, l.rate || "", l.src || "NO RATE", l.amt]); }); });
      S.csv("bom-cost-lines.csv", out);
    };
  }, "BOM Costing");

  /* ---------------------------------------------------------- one FG */
  S.page("bomcost_fg", MOD, async function (p) {
    var code = decodeURIComponent(p[0] || ""), m = A.K.modelMap[code];
    A.setTitle("BOM Cost " + code);
    if (!m) { A.view().innerHTML = A.errBox("No BOM for FG code " + code + "."); return; }
    var R = rateBook(), c = costOf(m, R), qty = 1;
    var lines = c.lines.slice().sort(function (a, b) { return b.amt - a.amt; });
    A.view().innerHTML =
      '<div class="card"><div class="docbar"><h2>' + esc(code + " · " + m.name) + '</h2><div class="actions" style="margin-left:auto">' +
      '<a class="btn ghost" href="#/s/bomcost">← All FGs</a>' + (A.canView("bom") ? '<a class="btn ghost" href="#/s/bom_edit/' + encodeURIComponent(code) + '">🧩 Open BOM</a>' : "") +
      '<button class="btn ghost" id="fCsv">⬇ CSV</button></div></div>' +
      '<div class="grid kpis"><div class="kpi"><div class="n">' + money(c.total) + '</div><div class="k">Material cost per fan</div></div>' +
      '<div class="kpi ' + (c.miss.length ? "bad" : "ok") + '"><div class="n">' + c.miss.length + '</div><div class="k">Items with no rate</div></div>' +
      '<div class="kpi"><div class="fld" style="min-width:0"><label>Batch qty</label><input id="fQty" type="number" min="1" value="1"></div><div class="k" id="fBatch">' + money(c.total) + "</div></div></div></div>" +
      (c.miss.length ? '<div class="note">⚠ ' + c.miss.length + " item(s) have no rate, so this cost is low: " + c.miss.map(function (l) { return esc(l.sku); }).join(", ") + '. <a href="#/s/bomcost_rates/missing">Set rates</a>.</div>' : "") +
      '<div class="card"><h2>Lines, biggest cost first</h2>' + S.table([
        { label: "Item code", get: function (l) { return l.sku; } }, { label: "Item", get: function (l) { return l.item; } }, { label: "UOM", get: function (l) { return l.unit; } },
        { label: "Qty / fan", num: true, get: function (l) { return qf(l.qty); } },
        { label: "Rate", num: true, html: function (l) { return l.rate > 0 ? money(l.rate) : '<b class="danger">no rate</b>'; } },
        { label: "Source", html: function (l) { return esc(l.src) + (l.ref ? ' <span class="mutedc">' + esc(l.ref) + "</span>" : ""); } },
        { label: "Amount", num: true, get: function (l) { return money(l.amt); } },
        { label: "Share", num: true, get: function (l) { return c.total ? (l.amt / c.total * 100).toFixed(1) + "%" : ""; } }], lines,
        { foot: '<tr><td colspan="6"><b>Total material cost per fan</b></td><td class="num"><b>' + money(c.total) + "</b></td><td></td></tr>" }) + "</div>";
    $("#fQty").oninput = function () { qty = Math.max(0, num(this.value)); $("#fBatch").textContent = money(r2(c.total * qty)) + " for " + qty; };
    $("#fCsv").onclick = function () { S.csv("bom-cost-" + code + ".csv", [["Item code", "Item", "UOM", "Qty per fan", "Rate", "Source", "Amount"]].concat(lines.map(function (l) { return [l.sku, l.item, l.unit, l.qty, l.rate || "", l.src || "NO RATE", l.amt]; })).concat([["", "TOTAL", "", "", "", "", c.total]])); };
  }, "BOM Cost");

  /* ------------------------------------------------------- item rates */
  S.page("bomcost_rates", MOD, function (p) {
    A.setTitle("BOM Costing — Item Rates");
    var R = rateBook(), used = {};
    A.K.models.forEach(function (m) { m.bom.forEach(function (b) { used[b.sku] = (used[b.sku] || 0) + 1; }); });
    var skus = Object.keys(used).sort(), onlyMiss = p[0] === "missing", edit = canSet();
    S.state.editing = edit;   // live updates must not repaint over rates being typed
    A.view().innerHTML = '<div id="sErr"></div>' +
      (edit ? '<div class="card"><h2>Paste rates</h2><p class="hint">One item per line: <b>item code, rate</b> (comma or tab — straight from Excel). Optional third column: note (e.g. "Price list Dec-26"). This sets the <b>standard cost</b>; it is used before GRN and PO rates.</p>' +
        '<textarea id="rPaste" rows="4" style="width:100%" placeholder="11117003501, 812.50, Price list Dec-26"></textarea><div class="actions" style="margin-top:8px"><button class="btn" id="rImp">Save pasted rates</button></div></div>' : "") +
      '<div class="card"><div class="row" style="margin-bottom:8px"><div class="fld"><label>Search</label><input id="rq" placeholder="code or name"></div>' +
      '<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="rMiss"' + (onlyMiss ? " checked" : "") + "> Only items with no rate</label>" +
      '<div class="actions"><button class="btn ghost" id="rCsv">⬇ CSV</button></div></div><div id="rlist"></div></div>';
    function rowOf(s) { var r = R.of(s), po = R.po[s]; return { sku: s, name: A.nameOf(s), uom: A.uomOf(s), std: R.std[s] ? num(R.std[s].rate) : 0, grn: A.valRate(s), po: po ? po.rate : 0, use: r.rate, src: r.src, fans: used[s] }; }
    function draw() {
      var q = $("#rq").value.trim().toLowerCase(), miss = $("#rMiss").checked;
      var rows = skus.map(rowOf).filter(function (r) { return (!miss || !(r.use > 0)) && (!q || (r.sku + " " + r.name).toLowerCase().indexOf(q) >= 0); });
      $("#rlist").innerHTML = '<p class="hint">' + rows.length + " of " + skus.length + " BOM items</p>" + S.table([
        { label: "Item code", get: function (r) { return r.sku; } }, { label: "Item", get: function (r) { return r.name; } }, { label: "UOM", get: function (r) { return r.uom; } },
        { label: "In FGs", num: true, get: function (r) { return r.fans; } },
        { label: "Standard", num: true, html: function (r) { return edit ? '<input data-std="' + esc(r.sku) + '" type="number" step="any" min="0" value="' + (r.std || "") + '" style="width:100px;text-align:right">' : r.std ? money(r.std) : ""; } },
        { label: "GRN / valuation", num: true, get: function (r) { return r.grn ? money(r.grn) : ""; } }, { label: "Last PO", num: true, get: function (r) { return r.po ? money(r.po) : ""; } },
        { label: "Used", num: true, html: function (r) { return r.use > 0 ? "<b>" + money(r.use) + '</b> <span class="mutedc">' + esc(r.src) + "</span>" : '<b class="danger">no rate</b>'; } }], rows.slice(0, 500),
        { empty: miss ? "Every BOM item has a rate." : "No item matches." }) + (rows.length > 500 ? '<p class="hint">First 500 shown — search to narrow.</p>' : "");
      $$("[data-std]").forEach(function (el) { el.onchange = function () { saveRates([[el.getAttribute("data-std"), el.value, ""]]); }; });
    }
    async function saveRates(list) {
      var ops = [], me = (MAXDB.me && MAXDB.me()) || {}, bad = [];
      list.forEach(function (x) {
        var sku = String(x[0] || "").trim(), v = String(x[1] == null ? "" : x[1]).replace(/[₹,\s]/g, "");
        if (!sku) return; if (!A.K.comps[sku]) { bad.push(sku + " (not an item)"); return; }
        if (v === "") { if (R.std[sku]) ops.push({ path: COLL + "/" + sku, data: null }); return; }
        if (!(num(v) > 0)) { bad.push(sku + " (rate “" + x[1] + "”)"); return; }
        ops.push({ path: COLL + "/" + sku, data: { sku: sku, rate: num(v), note: String(x[2] || "").trim().slice(0, 80), by: me.email || me.name || "", ts: Date.now(), updated: A.today() } });
      });
      if (bad.length) { S.err("Not saved: " + bad.join(", ")); if (!ops.length) return; }
      if (!ops.length) return;
      try { await S.save(ops); A.toast(ops.length + " rate(s) saved"); R = rateBook(); draw(); }
      catch (e) { S.err(e.message || String(e)); }
    }
    $("#rq").oninput = draw; $("#rMiss").onchange = draw; draw();
    $("#rCsv").onclick = function () { S.csv("bom-item-rates.csv", [["Item code", "Item", "UOM", "In FGs", "Standard", "GRN / valuation", "Last PO", "Used", "Source"]].concat(skus.map(rowOf).map(function (r) { return [r.sku, r.name, r.uom, r.fans, r.std || "", r.grn || "", r.po || "", r.use || "", r.src || "NO RATE"]; }))); };
    if ($("#rImp")) $("#rImp").onclick = async function () {
      var btn = this; if (btn.disabled) return;
      var list = $("#rPaste").value.split(/\r?\n/).map(function (l) { return l.split(/\t|,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(function (c) { return c.trim().replace(/^"|"$/g, ""); }); })
        .filter(function (c) { return c[0] && /^\d/.test(c[0]); });
      if (!list.length) { S.err("Nothing to save — paste lines like: 11117003501, 812.50"); return; }
      btn.disabled = true; await saveRates(list); btn.disabled = false; $("#rPaste").value = "";
    };
  }, "BOM Rates");
})();
