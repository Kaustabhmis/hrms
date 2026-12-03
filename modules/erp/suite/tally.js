/* Tally — a read-only mirror of the Tally books, from Tally's own XML export.
   Nothing is ever written to Tally. Vouchers are keyed by Tally's GUID, so
   importing the same period again replaces rather than duplicates. */
(function () {
  "use strict";
  var S = window.MAXSUITE, A = window.MAXERP_API; if (!S || !A) return;
  var esc = A.esc, num = A.num, money = A.money, $ = A.$, r2 = A.r2;

  S.module({ key: "tally", group: "Tally — Books (read-only)", collections: ["tly_voucher", "tly_ledger", "tly_group", "tly_import"],
    nav: [["tly_import", "⬆ Import from Tally"], ["tly_day", "📒 Day Book"], ["tly_led", "⚖ Ledger Balances"], ["tly_recon", "🔍 Tally vs MAX ERP"]] });

  /* ------------------------------------------------------------ parsing */
  function decode(buf) {
    var b = new Uint8Array(buf);
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(buf);
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(buf);
    if (b.length > 3 && b[1] === 0 && b[3] === 0) return new TextDecoder("utf-16le").decode(buf);       // UTF-16 without a BOM
    return new TextDecoder("utf-8").decode(buf);
  }
  function kid(s) { return String(s).replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 180) || "x"; }
  function txt(el, tag) { var c = el.getElementsByTagName(tag)[0]; return c ? c.textContent.trim() : ""; }
  function child(el, tag) { for (var i = 0; i < el.children.length; i++) if (el.children[i].tagName === tag) return el.children[i]; return null; }
  function childTxt(el, tag) { var c = child(el, tag); return c ? c.textContent.trim() : ""; }
  function amt(s) { var n = parseFloat(String(s || "").replace(/[^0-9.\-]/g, "")); return isFinite(n) ? n : 0; }     // Tally: negative = debit
  function ymd(t) { return /^\d{8}$/.test(t) ? t.slice(0, 4) + "-" + t.slice(4, 6) + "-" + t.slice(6, 8) : t; }
  S.tallyParse = function (text) {
    // Tally writes control-character references XML does not allow
    text = text.replace(/&#(?:[0-8]|1[1-2]|1[4-9]|2\d|3[01]);/g, " ").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ");
    var doc = new DOMParser().parseFromString(text, "application/xml");
    var bad = doc.getElementsByTagName("parsererror")[0];
    if (bad) throw new Error("This file is not readable XML: " + bad.textContent.slice(0, 160));
    var out = { vouchers: [], ledgers: [], groups: [] };
    Array.prototype.forEach.call(doc.getElementsByTagName("VOUCHER"), function (v) {
      var entries = [];
      ["ALLLEDGERENTRIES.LIST", "LEDGERENTRIES.LIST", "ACCOUNTINGALLOCATIONS.LIST"].forEach(function (tag) {
        Array.prototype.forEach.call(v.getElementsByTagName(tag), function (e) {
          var led = childTxt(e, "LEDGERNAME"), a = amt(childTxt(e, "AMOUNT"));
          if (led && a) entries.push({ ledger: led, dr: a < 0 ? r2(-a) : 0, cr: a > 0 ? r2(a) : 0 });
        });
      });
      var date = ymd(childTxt(v, "DATE")), vtype = childTxt(v, "VOUCHERTYPENAME") || v.getAttribute("VCHTYPE") || "", no = childTxt(v, "VOUCHERNUMBER");
      var party = childTxt(v, "PARTYLEDGERNAME"), guid = childTxt(v, "GUID") || v.getAttribute("REMOTEID") || [vtype, no, date, party].join("|");
      if (childTxt(v, "ISCANCELLED") === "Yes" || childTxt(v, "ISOPTIONAL") === "Yes") return;
      out.vouchers.push({ id: kid(guid), guid: guid, date: date, vtype: vtype, no: no, party: party, narration: childTxt(v, "NARRATION"), entries: entries,
        total: r2(A.sum(entries, function (e) { return e.dr; })) });
    });
    Array.prototype.forEach.call(doc.getElementsByTagName("LEDGER"), function (l) {
      var name = l.getAttribute("NAME") || childTxt(l, "NAME"); if (!name) return;
      out.ledgers.push({ id: kid(name), name: name, parent: childTxt(l, "PARENT"), opening: amt(childTxt(l, "OPENINGBALANCE")), closing: childTxt(l, "CLOSINGBALANCE") === "" ? null : amt(childTxt(l, "CLOSINGBALANCE")), gstin: childTxt(l, "PARTYGSTIN") });
    });
    Array.prototype.forEach.call(doc.getElementsByTagName("GROUP"), function (g) {
      var name = g.getAttribute("NAME") || childTxt(g, "NAME"); if (name) out.groups.push({ id: kid(name), name: name, parent: childTxt(g, "PARENT") });
    });
    return out;
  };

  /* --------------------------------------------------------------- import */
  S.page("tly_import", "tally", function () {
    A.setTitle("Import from Tally");
    var last = S.recs("tly_import")[0] || null;
    A.view().innerHTML = '<div class="card"><h2>Bring the books across from Tally</h2>' +
      '<p class="hint">In Tally: <b>Display More Reports → Day Book</b>, choose the period (Alt+F2), then <b>Export (Alt+E)</b> → Format <b>XML (Data Interchange)</b>. For ledger opening balances and groups also export <b>List of Accounts</b> the same way. Upload either or both here. Nothing is ever sent to Tally; importing the same period again replaces those vouchers.</p>' +
      (A.canAdd("tally") ? '<div class="row"><div class="fld"><label for="tfile">Tally XML file(s)</label><input type="file" id="tfile" accept=".xml,text/xml" multiple></div></div><div id="tprev"></div><div id="sErr"></div>' : '<p class="mutedc">You can view the mirror; importing needs “add” on Tally in DEPL Admin.</p>') +
      (last ? '<p class="hint" style="margin-top:12px">Last import: ' + esc(new Date(last.at).toLocaleString("en-IN")) + " by " + esc(last.by) + " — " + last.vouchers + " vouchers" + (last.from ? " (" + esc(last.from) + " to " + esc(last.to) + ")" : "") + ", " + last.ledgers + " ledgers.</p>" : "") +
      '</div><div class="card"><h2>In the mirror</h2><p>' + MAXDB.all("tly_voucher").length + " vouchers · " + MAXDB.all("tly_ledger").length + " ledgers · " + MAXDB.all("tly_group").length + " groups</p></div>";
    var f = $("#tfile"); if (!f) return;
    f.onchange = async function () {
      var parsed = { vouchers: [], ledgers: [], groups: [] }, names = [];
      try {
        for (var i = 0; i < f.files.length; i++) {
          var p = S.tallyParse(decode(await f.files[i].arrayBuffer())); names.push(f.files[i].name);
          parsed.vouchers = parsed.vouchers.concat(p.vouchers); parsed.ledgers = parsed.ledgers.concat(p.ledgers); parsed.groups = parsed.groups.concat(p.groups);
        }
      } catch (e) { S.err(e.message); return; }
      var dates = parsed.vouchers.map(function (v) { return v.date; }).sort(), types = {};
      parsed.vouchers.forEach(function (v) { types[v.vtype] = (types[v.vtype] || 0) + 1; });
      var unbalanced = parsed.vouchers.filter(function (v) { return Math.abs(A.sum(v.entries, function (e) { return e.dr - e.cr; })) > 0.05; }).length;
      $("#tprev").innerHTML = '<div class="note">' + parsed.vouchers.length + " vouchers" + (dates.length ? " from " + dates[0] + " to " + dates[dates.length - 1] : "") + " · " + parsed.ledgers.length + " ledgers · " + parsed.groups.length + " groups" +
        (Object.keys(types).length ? "<br>" + Object.keys(types).map(function (t) { return esc(t) + " " + types[t]; }).join(" · ") : "") +
        (unbalanced ? '<br><b class="danger">' + unbalanced + " voucher(s) do not balance in the file — they are imported as they are.</b>" : "") + "</div>" +
        (parsed.vouchers.length + parsed.ledgers.length + parsed.groups.length ? '<div class="actions"><button class="btn" id="tgo">Import into the mirror</button></div>' : "<p>Nothing to import in this file.</p>");
      var go = $("#tgo"); if (!go) return;
      go.onclick = async function () {
        go.disabled = true;
        var ops = [];
        parsed.vouchers.forEach(function (v) { ops.push({ path: "tly_voucher/" + v.id, data: v }); });
        parsed.ledgers.forEach(function (l) { ops.push({ path: "tly_ledger/" + l.id, data: l }); });
        parsed.groups.forEach(function (g) { ops.push({ path: "tly_group/" + g.id, data: g }); });
        ops.push({ path: "tly_import/" + A.uid(), data: { at: Date.now(), by: A.operator(), files: names, vouchers: parsed.vouchers.length, ledgers: parsed.ledgers.length, from: dates[0] || "", to: dates[dates.length - 1] || "" } });
        try {
          for (var k = 0; k < ops.length; k += 400) { go.textContent = "Importing " + Math.min(k + 400, ops.length) + " of " + ops.length + "…"; await MAXDB.batch(ops.slice(k, k + 400)); }
          A.reset(); A.toast("Imported from Tally"); A.go("#/s/tly_day");
        } catch (e) { S.err(e.message); go.disabled = false; go.textContent = "Import into the mirror"; }
      };
    };
  }, "Import from Tally");

  /* ------------------------------------------------------------- day book */
  S.page("tly_day", "tally", function () {
    A.setTitle("Tally Day Book");
    var all = MAXDB.all("tly_voucher").sort(function (a, b) { return a.date === b.date ? String(a.no).localeCompare(String(b.no), undefined, { numeric: true }) : a.date < b.date ? -1 : 1; });
    var types = {}; all.forEach(function (v) { types[v.vtype] = 1; });
    var last = all.length ? all[all.length - 1].date : A.today();
    A.view().innerHTML = '<div class="card"><h2>Day Book — as in Tally</h2><div class="row" style="margin-bottom:10px">' +
      '<div class="fld" style="max-width:170px"><label for="dF">From</label><input type="date" id="dF" value="' + A.addDays(last, -30) + '"></div><div class="fld" style="max-width:170px"><label for="dT">To</label><input type="date" id="dT" value="' + last + '"></div>' +
      '<div class="fld" style="max-width:200px"><label for="dV">Voucher type</label><select id="dV"><option value="">All</option>' + Object.keys(types).sort().map(function (t) { return "<option>" + esc(t) + "</option>"; }).join("") + "</select></div>" +
      '<div class="fld"><label for="dQ">Party / ledger / narration</label><input id="dQ"></div></div><div id="dOut"></div></div>';
    function draw() {
      var f = $("#dF").value, t = $("#dT").value, vt = $("#dV").value, q = $("#dQ").value.trim().toLowerCase();
      var rows = all.filter(function (v) { return v.date >= f && v.date <= t && (!vt || v.vtype === vt) && (!q || (v.party + " " + v.narration + " " + v.entries.map(function (e) { return e.ledger; }).join(" ")).toLowerCase().indexOf(q) >= 0); });
      $("#dOut").innerHTML = (all.length ? "" : '<p class="hint">The mirror is empty — <a href="#/s/tly_import">import from Tally</a>.</p>') +
        S.table([{ label: "Date", get: function (v) { return v.date; } }, { label: "Type", get: function (v) { return v.vtype; } }, { label: "No.", get: function (v) { return v.no; } },
          { label: "Party", get: function (v) { return v.party; } },
          { label: "Ledgers", html: function (v) { return v.entries.map(function (e) { return esc(e.ledger) + ' <span class="mutedc">' + (e.dr ? "Dr " + money(e.dr) : "Cr " + money(e.cr)) + "</span>"; }).join("<br>"); } },
          { label: "Amount", num: true, get: function (v) { return money(v.total); } }], rows.slice(0, 1000),
          { empty: "No vouchers in this period.", foot: rows.length ? '<tfoot><tr><td colspan="5">' + rows.length + ' vouchers</td><td class="num">' + money(A.sum(rows, function (v) { return v.total; })) + "</td></tr></tfoot>" : "" });
    }
    ["#dF", "#dT", "#dV"].forEach(function (s) { $(s).onchange = draw; }); $("#dQ").oninput = draw; draw();
  }, "Tally Day Book");

  /* -------------------------------------------------------------- ledgers */
  function balances() {
    var L = {};
    MAXDB.all("tly_ledger").forEach(function (l) { L[l.name] = { name: l.name, parent: l.parent || "", open: -num(l.opening), mov: 0, tallyClose: l.closing == null ? null : -num(l.closing) }; });
    MAXDB.all("tly_voucher").forEach(function (v) { v.entries.forEach(function (e) { var x = L[e.ledger] || (L[e.ledger] = { name: e.ledger, parent: "", open: 0, mov: 0, tallyClose: null }); x.mov += num(e.dr) - num(e.cr); }); });
    Object.keys(L).forEach(function (k) { L[k].close = r2(L[k].open + L[k].mov); });
    return L;                                            // balances: Dr positive
  }
  var GROUP_PARENT = null;
  function underGroup(groupName, target) {
    if (!GROUP_PARENT) { GROUP_PARENT = {}; MAXDB.all("tly_group").forEach(function (g) { GROUP_PARENT[g.name] = g.parent; }); }
    var g = groupName, n = 0;
    while (g && n++ < 20) { if (g.toLowerCase() === target.toLowerCase()) return true; g = GROUP_PARENT[g]; }
    return false;
  }
  function drcr(v) { return v >= 0 ? money(v) + " Dr" : money(-v) + " Cr"; }
  S.page("tly_led", "tally", function () {
    A.setTitle("Tally Ledger Balances"); GROUP_PARENT = null;
    var L = balances(), rows = Object.keys(L).map(function (k) { return L[k]; }).sort(function (a, b) { return a.parent === b.parent ? a.name.localeCompare(b.name) : a.parent.localeCompare(b.parent); });
    A.view().innerHTML = '<div class="card"><h2>Ledger balances</h2><p class="hint">Opening balance from Tally’s masters plus every voucher in the mirror. Where Tally’s own closing balance came with the masters it is shown beside, so a gap means vouchers are missing from the mirror.</p>' +
      '<div class="row" style="margin-bottom:10px"><div class="fld"><label for="lQ">Ledger or group</label><input id="lQ"></div></div><div id="lOut"></div></div>';
    function draw() {
      var q = $("#lQ").value.trim().toLowerCase();
      var r = rows.filter(function (x) { return !q || (x.name + " " + x.parent).toLowerCase().indexOf(q) >= 0; });
      $("#lOut").innerHTML = S.table([{ label: "Ledger", get: function (x) { return x.name; } }, { label: "Group", get: function (x) { return x.parent; } },
        { label: "Opening", num: true, get: function (x) { return drcr(x.open); } }, { label: "Movement", num: true, get: function (x) { return drcr(x.mov); } },
        { label: "Closing", num: true, html: function (x) { return "<b>" + drcr(x.close) + "</b>"; } },
        { label: "Tally says", num: true, html: function (x) { return x.tallyClose == null ? '<span class="mutedc">—</span>' : Math.abs(x.tallyClose - x.close) < 1 ? '<span class="okc">' + drcr(x.tallyClose) + "</span>" : '<span class="danger">' + drcr(x.tallyClose) + "</span>"; } }],
        r, { empty: rows.length ? "No match." : "Nothing imported yet." });
    }
    $("#lQ").oninput = draw; draw();
  }, "Tally Ledger Balances");

  /* -------------------------------------------------------- reconciliation */
  S.page("tly_recon", "tally", function () {
    A.setTitle("Tally vs MAX ERP"); GROUP_PARENT = null;
    if (!A.canView("maxerp")) { A.view().innerHTML = A.errBox("Comparing with MAX ERP’s accounts needs MAX ERP view permission as well."); return; }
    var L = balances(), gl = A.glRows();
    function erpBal(account, partyType) {
      var m = {};
      gl.filter(function (g) { return g.account === account && g.party; }).forEach(function (g) { var n = A.partyName(g).toLowerCase(); m[n] = (m[n] || 0) + num(g.debit) - num(g.credit); });
      return m;
    }
    function section(title, group, account, partyType) {
      var erp = erpBal(account, partyType), seen = {}, rows = [];
      Object.keys(L).forEach(function (k) { var x = L[k]; if (!underGroup(x.parent, group)) return; var n = x.name.toLowerCase(); seen[n] = 1; rows.push({ name: x.name, tally: x.close, erp: erp[n] || 0 }); });
      Object.keys(erp).forEach(function (n) { if (!seen[n] && Math.abs(erp[n]) > 0.5) rows.push({ name: n, tally: null, erp: erp[n] }); });
      rows.forEach(function (r) { r.diff = r2((r.tally || 0) - r.erp); });
      rows.sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff); });
      var off = rows.filter(function (r) { return Math.abs(r.diff) >= 1; });
      return '<div class="card"><h2>' + esc(title) + '</h2><p class="hint">Ledgers under Tally’s “' + esc(group) + "” group against MAX ERP’s " + esc(account) + " by party name. " + off.length + " of " + rows.length + " differ.</p>" +
        S.table([{ label: "Party", get: function (r) { return r.name; } }, { label: "Tally", num: true, html: function (r) { return r.tally == null ? '<span class="mutedc">not in Tally</span>' : drcr(r.tally); } },
          { label: "MAX ERP", num: true, get: function (r) { return drcr(r.erp); } },
          { label: "Difference", num: true, html: function (r) { return Math.abs(r.diff) < 1 ? '<span class="okc">matches</span>' : '<b class="danger">' + drcr(r.diff) + "</b>"; } }], rows,
          { empty: "Nothing to compare yet (import Tally’s List of Accounts so its groups are known)." }) + "</div>";
    }
    A.view().innerHTML = '<div class="note">Read-only comparison. Differences usually mean a document is in one system and not the other, or a party is named differently.</div>' +
      section("Debtors — customers", "Sundry Debtors", "Debtors", "Customer") + section("Creditors — suppliers", "Sundry Creditors", "Creditors", "Supplier");
  }, "Tally vs MAX ERP");
})();
