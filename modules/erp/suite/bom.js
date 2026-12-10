/* ============================================================================
   BOM — Bill of Materials (DEPL Admin key "bom")
   The item master and BOMs of the IMS_ERP sheet, now edited inside MAX ERP:
   change quantities, add / remove items, make a new BOM (blank or copied
   from another fan), add or rename items. Every save is a revision with
   who / when / what changed. The database does the checks
   (maxerp_bom_save / maxerp_bom_delete / maxerp_item_save / maxerp_bom_revs).
   ========================================================================== */
(function () {
  "use strict";
  var A = window.MAXERP_API, S = window.MAXSUITE;
  if (!A || !S) return;
  var esc = A.esc, num = A.num, $ = A.$, $$ = A.$$, MOD = "bom";
  var KINDS = ["Wall", "Pedestal", "Ceiling", "Exhaust", "Table", "Other"], STATUS = ["Ready", "Development", "Obsolete"];
  var UOMS = ["Nos", "Kg", "Gm", "Mtr", "Ltr", "Ml", "Set", "Pcs"];
  var CATS = ["Metal Items", "Raw Metal", "Plastic Items", "Wires & Capacitor", "Hardware Items", "Chemical Items", "Corrugated Items", "WIP", "Other"];

  S.module({ key: MOD, group: "Setup & Masters", collections: [], nav: [
    ["bom", "🧩 BOM — Edit & New"], ["bom_items", "🔩 BOM Items"], ["bom_hist", "🕘 BOM Change History"]] });

  function db() { return window.MAXDB && MAXDB.mode === "database"; }
  function can(a) {
    if (!db()) return false;
    var me = MAXDB.me() || {}; if (me.role === "DIRECTOR" || me.role === "ADMIN") return true;
    return !!(me.perms && me.perms[MOD] && me.perms[MOD][a]);
  }
  async function rpc(fn, args) { var r = await MAXDB.sb.rpc(fn, args || {}); if (r.error) throw new Error(r.error.message); return r.data; }
  var HDR = null;
  function headers(force) { if (!HDR || force) HDR = rpc("maxerp_bom_fans").catch(function (e) { HDR = null; throw e; }); return HDR; }
  S.bomHeaders = headers;
  function needDb() {
    if (db()) return false;
    A.view().innerHTML = '<div class="note">BOM editing works on the shared database only. Sign in to MAX ERP online to change BOMs.</div>'; return true;
  }
  function linesOf(code) { var m = A.K.modelMap[code]; return m ? m.bom.map(function (b) { return { item: b.sku, qty: num(b.qty) }; }) : []; }
  function reloadTo(hash) { location.hash = hash; setTimeout(function () { location.reload(); }, 50); }
  var IMPORT_NOTE = '<div class="note">⚠️ Changes here are the master now. Re-importing the IMS_ERP sheet (Kitting 360 → Data) replaces <b>all</b> BOMs with the sheet — update the sheet too, or do not re-import.</div>';

  /* -------------------------------------------------------------- list */
  S.page("bom", MOD, async function () {
    A.setTitle("BOM — Bill of Materials");
    if (needDb()) return;
    A.view().innerHTML = '<div class="card">Reading BOMs…</div>';
    var H; try { H = await headers(true); } catch (e) { A.view().innerHTML = A.errBox(e.message); return; }
    var fans = H.fans || [];
    A.view().innerHTML = IMPORT_NOTE +
      '<div class="card"><div class="row" style="margin-bottom:10px"><div class="fld"><label>Search FG code / name / brand</label><input id="bq" placeholder="e.g. 1611180101402 or Almonard"></div>' +
      '<div class="fld" style="max-width:160px"><label>Type</label><select id="bk"><option value="">All</option>' + KINDS.map(function (k) { return "<option>" + k + "</option>"; }).join("") + "</select></div>" +
      '<div class="actions">' + (can("add") ? '<a class="btn" id="bNew" href="#/s/bom_edit/new">＋ New BOM</a>' : "") +
      '<button class="btn ghost" id="bCsv">⬇ CSV (all lines)</button></div></div><div id="blist"></div></div>';
    function draw() {
      var q = $("#bq").value.trim().toLowerCase(), k = $("#bk").value;
      var rows = fans.filter(function (f) { return (!k || f.kind === k) && (!q || [f.code, f.name, f.fg_name, f.brand, f.config].join(" ").toLowerCase().indexOf(q) >= 0); });
      $("#blist").innerHTML = '<p class="hint">' + rows.length + " of " + fans.length + " BOMs</p>" + S.table([
        { label: "FG code", get: function (f) { return f.code; } }, { label: "Fan", get: function (f) { return f.name; } },
        { label: "FG name", get: function (f) { return f.fg_name || ""; } }, { label: "Size", get: function (f) { return f.size || ""; } },
        { label: "Type", get: function (f) { return f.kind || ""; } }, { label: "Brand", get: function (f) { return f.brand || ""; } },
        { label: "Items", num: true, get: function (f) { return f.lines; } }, { label: "Status", html: function (f) { return S.pill(f.status === "Ready" ? "Active" : f.status || "Active"); } }],
        rows, { href: function (f) { return "#/s/bom_edit/" + f.code; }, empty: "No BOM matches." });
      S.wireRows($("#blist"));
    }
    $("#bq").oninput = draw; $("#bk").onchange = draw; draw();
    $("#bCsv").onclick = function () {
      var out = [["FG code", "Fan", "FG name", "Type", "Item code", "Item", "UOM", "Qty per fan"]];
      fans.forEach(function (f) { (A.K.modelMap[f.code] || { bom: [] }).bom.forEach(function (b) { out.push([f.code, f.name, f.fg_name || "", f.kind || "", b.sku, b.item, b.unit, b.qty]); }); });
      S.csv("bom-all.csv", out);
    };
  }, "BOM");

  /* ---------------------------------------------------- view / edit / new */
  S.page("bom_edit", MOD, async function (p) {
    if (needDb()) return;
    var isNew = p[0] === "new", code = isNew ? "" : decodeURIComponent(p[0] || ""), from = isNew ? decodeURIComponent(p[1] || "") : "";
    A.setTitle(isNew ? "New BOM" : "BOM " + code);
    A.view().innerHTML = '<div class="card">Reading BOM…</div>';
    var H; try { H = await headers(); } catch (e) { A.view().innerHTML = A.errBox(e.message); return; }
    var items = {}; (H.items || []).forEach(function (i) { items[i.code] = i; });
    var fan = (H.fans || []).filter(function (f) { return f.code === (isNew ? from : code); })[0];
    if (!isNew && !fan) { A.view().innerHTML = A.errBox("No BOM for FG code " + code + "."); return; }
    var hdr = fan ? { code: isNew ? "" : fan.code, name: isNew ? fan.name + " (copy)" : fan.name, fg_name: isNew ? "" : fan.fg_name || "", size: fan.size || "", kind: fan.kind || "Wall",
      brand: fan.brand || "", config: fan.config || "", status: isNew ? "Development" : fan.status || "Ready" } : { code: "", name: "", fg_name: "", size: "", kind: "Wall", brand: "", config: "", status: "Development" };
    var orig = fan ? linesOf(fan.code) : [], lines = orig.map(function (l) { return { item: l.item, qty: l.qty }; });
    var editable = isNew ? can("add") : can("edit");
    S.state.editing = editable;   // live updates must not repaint over a BOM being edited
    if (isNew && !editable) { A.view().innerHTML = A.errBox('Making a BOM needs "BOM → add". Ask an Admin to tick it in DEPL Admin.'); return; }
    function fld(k, label, type, opts) {
      var v = hdr[k] == null ? "" : hdr[k], dis = editable && !(k === "code" && !isNew) ? "" : " disabled";
      if (opts) return '<div class="fld"><label>' + label + '</label><select data-h="' + k + '"' + dis + ">" + opts.map(function (o) { return "<option" + (o === v ? " selected" : "") + ">" + esc(o) + "</option>"; }).join("") + "</select></div>";
      return '<div class="fld"><label>' + label + '</label><input data-h="' + k + '" value="' + esc(v) + '"' + (type ? ' inputmode="numeric" maxlength="13"' : "") + dis + "></div>";
    }
    A.view().innerHTML = IMPORT_NOTE + '<div id="sErr"></div>' +
      '<div class="card"><div class="docbar"><h2>' + esc(isNew ? (from ? "New BOM — copied from " + from : "New BOM") : code + " · " + hdr.name) + '</h2><div class="actions" style="margin-left:auto">' +
      (editable ? '<button class="btn" id="bSave">💾 ' + (isNew ? "Create BOM" : "Save changes") + "</button>" : '<span class="pill muted">view only</span>') +
      (!isNew && can("add") ? '<a class="btn ghost" href="#/s/bom_edit/new/' + encodeURIComponent(code) + '">⧉ Copy to new BOM</a>' : "") +
      (!isNew && A.canView("bomcost") ? '<a class="btn ghost" href="#/s/bomcost_fg/' + encodeURIComponent(code) + '">💰 Cost</a>' : "") +
      (!isNew && can("admin") ? '<button class="btn bad" id="bDel">🗑 Delete BOM</button>' : "") + "</div></div>" +
      '<div class="row">' + fld("code", "FG code (13-digit IMS)", "num") + fld("name", "Fan name (as in IMS)") + fld("fg_name", "FG name") + "</div>" +
      '<div class="row" style="margin-top:8px">' + fld("size", "Size") + fld("kind", "Type", null, KINDS) + fld("brand", "Brand") + fld("config", "Config") + fld("status", "Status", null, STATUS) + "</div></div>" +
      '<div class="card"><h2>Items in this BOM <span class="mutedc" id="bCount"></span></h2>' +
      '<div class="row" style="margin-bottom:8px"><div class="fld"><label>Find a line</label><input id="lq" placeholder="code or name"></div>' +
      (editable ? '<div class="fld" style="flex:2"><label>Add item (type code or name)</label><input id="addIt" list="bomItems" placeholder="e.g. 12244001601 or CRCA Core"></div>' +
        '<div class="fld" style="max-width:120px"><label>Qty per fan</label><input id="addQty" type="number" step="any" min="0"></div><div class="actions"><button class="btn ghost" id="bAdd">＋ Add</button></div>' : "") + "</div>" +
      '<datalist id="bomItems">' + Object.keys(items).map(function (c) { return '<option value="' + esc(c + " — " + items[c].name) + '">'; }).join("") + "</datalist>" +
      '<div id="lines"></div>' +
      (editable ? '<div class="fld" style="margin-top:10px"><label>Reason for the change (kept in history)</label><input id="bNote" placeholder="e.g. ECN-12: copper 35 SWG 0.127 → 0.120 kg"></div>' : "") + "</div>" +
      (isNew ? "" : '<div class="card"><h2>Revisions of this BOM</h2><div id="revs" class="hint">Reading…</div></div>');
    $$("[data-h]").forEach(function (el) { el.oninput = el.onchange = function () { hdr[el.getAttribute("data-h")] = el.value.trim(); S.state.dirty = true; }; });
    function draw() {
      var q = ($("#lq").value || "").trim().toLowerCase(), was = {}; orig.forEach(function (l) { was[l.item] = l.qty; });
      $("#bCount").textContent = "(" + lines.length + " items)";
      var shown = lines.map(function (l, i) { return { l: l, i: i }; }).filter(function (x) { var it = items[x.l.item] || {}; return !q || (x.l.item + " " + (it.name || "")).toLowerCase().indexOf(q) >= 0; });
      $("#lines").innerHTML = '<div class="tbl-wrap"><table><tr><th>#</th><th>Item code</th><th>Item</th><th>UOM</th><th>Category</th><th class="num">Qty per fan</th><th></th></tr>' +
        shown.map(function (x) {
          var l = x.l, it = items[l.item] || {}, ch = !(l.item in was) ? ' style="background:#eafaf0"' : was[l.item] !== num(l.qty) ? ' style="background:#fff7e0"' : "";
          return "<tr" + ch + "><td>" + (x.i + 1) + "</td><td>" + esc(l.item) + "</td><td>" + esc(it.name || "?") + "</td><td>" + esc(it.uom || "") + "</td><td>" + esc(it.category || "") + '</td><td class="num">' +
            (editable ? '<input data-q="' + x.i + '" type="number" step="any" min="0" value="' + esc(l.qty) + '" style="width:110px;text-align:right">' : esc(A.qf(l.qty))) + "</td><td>" +
            (editable ? '<button class="btn sm ghost" data-rm="' + x.i + '" title="Remove from this BOM">✕</button>' : "") + "</td></tr>";
        }).join("") +
        orig.filter(function (o) { return !lines.some(function (l) { return l.item === o.item; }); }).map(function (o) {
          return '<tr style="background:#fdeaea;text-decoration:line-through"><td></td><td>' + esc(o.item) + "</td><td>" + esc((items[o.item] || {}).name || "") + '</td><td></td><td>removed</td><td class="num">' + esc(A.qf(o.qty)) + "</td><td></td></tr>";
        }).join("") + "</table></div>";
      $$("[data-q]").forEach(function (el) { el.oninput = function () { lines[+el.getAttribute("data-q")].qty = el.value === "" ? "" : num(el.value); S.state.dirty = true; }; el.onchange = function () { setTimeout(draw, 0); }; });
      $$("[data-rm]").forEach(function (b) { b.onclick = function () { lines.splice(+b.getAttribute("data-rm"), 1); S.state.dirty = true; draw(); }; });
    }
    $("#lq").oninput = draw; draw();
    if ($("#bAdd")) $("#bAdd").onclick = function () {
      var t = $("#addIt").value.trim(), c = t.split(/\s+—\s+|\s+/)[0];
      if (!items[c]) { var hit = Object.keys(items).filter(function (k) { return items[k].name.toLowerCase() === t.toLowerCase(); }); if (hit.length === 1) c = hit[0]; }
      if (!items[c]) { S.err("“" + t + "” is not in the item master. Add it first in 🔩 BOM Items."); return; }
      var q = num($("#addQty").value); if (!(q > 0)) { S.err("Give the quantity per fan (above 0)."); return; }
      var ex = lines.filter(function (l) { return l.item === c; })[0];
      if (ex) ex.qty = num(ex.qty) + q; else lines.push({ item: c, qty: q });
      $("#addIt").value = ""; $("#addQty").value = ""; $("#sErr").innerHTML = ""; S.state.dirty = true; draw();
    };
    if ($("#bSave")) $("#bSave").onclick = async function () {
      var btn = this; if (btn.disabled) return;
      if (!/^\d{13}$/.test(hdr.code)) { S.err("FG code must be the 13-digit IMS FG code."); return; }
      if (!hdr.name) { S.err("Give the fan a name."); return; }
      var bad = lines.filter(function (l) { return !(num(l.qty) > 0); }); if (bad.length) { S.err("Quantity must be above 0 for " + bad.map(function (l) { return l.item; }).join(", ") + " (use ✕ to remove an item)."); return; }
      if (!lines.length) { S.err("A BOM needs at least one item."); return; }
      var was = {}, now = {}; orig.forEach(function (l) { was[l.item] = l.qty; }); lines.forEach(function (l) { now[l.item] = (now[l.item] || 0) + num(l.qty); });
      var add = Object.keys(now).filter(function (k) { return !(k in was); }), rem = Object.keys(was).filter(function (k) { return !(k in now); }), qch = Object.keys(now).filter(function (k) { return k in was && was[k] !== now[k]; });
      var msg = isNew ? "Create BOM " + hdr.code + " “" + hdr.name + "” with " + Object.keys(now).length + " items?"
        : "Save BOM " + hdr.code + "?\n" + (add.length ? "\nAdded: " + add.join(", ") : "") + (rem.length ? "\nRemoved: " + rem.join(", ") : "") +
          (qch.length ? "\nQty changed: " + qch.map(function (k) { return k + " " + was[k] + " → " + now[k]; }).join(", ") : "") + (!add.length && !rem.length && !qch.length ? "\n(header only)" : "") +
          "\n\nKitting, Week Plan, TOC and dispatch consumption use the new BOM from now on. Past dispatches are not changed.";
      if (!(await A.ask(msg, { ok: isNew ? "Create" : "Save" }))) return;
      btn.disabled = true;
      try {
        var r = await rpc("maxerp_bom_save", { p: Object.assign({}, hdr, { is_new: isNew, note: ($("#bNote") || {}).value || "", lines: lines.map(function (l) { return { item: l.item, qty: num(l.qty) }; }) }) });
        S.clean(); A.toast("BOM " + r.code + " saved — revision " + r.rev); reloadTo("#/s/bom_edit/" + r.code);
      } catch (e) { btn.disabled = false; S.err(e.message); }
    };
    if ($("#bDel")) $("#bDel").onclick = async function () {
      var why = await A.ask("Delete BOM " + code + " “" + hdr.name + "”? It goes out of Kitting, Week Plan and TOC. A copy stays in the history.\nReason:", { input: true, ok: "Delete BOM", danger: true });
      if (why == null) return;
      try { await rpc("maxerp_bom_delete", { p_code: code, p_note: why }); S.clean(); A.toast("BOM " + code + " deleted"); reloadTo("#/s/bom"); } catch (e) { S.err(e.message); }
    };
    if (!isNew) rpc("maxerp_bom_revs", { p_code: code }).then(function (rv) { var el = $("#revs"); if (el) el.outerHTML = revTable(rv, false); }).catch(function (e) { var el = $("#revs"); if (el) el.textContent = e.message; });
  }, "BOM");

  function chText(c) {
    if (!c || !c.length) return "";
    return c.map(function (a) { return a.what === "added" ? "+ " + a.item + " × " + a.to : a.what === "removed" ? "− " + a.item + " (was " + a.from + ")" : a.item + ": " + a.from + " → " + a.to; }).join("; ");
  }
  function revTable(rv, withFan) {
    return S.table([{ label: "When", get: function (r) { return r.at; } }].concat(withFan ? [{ label: "FG code", html: function (r) { return '<a href="#/s/bom_edit/' + esc(r.fan) + '">' + esc(r.fan) + "</a>"; } }, { label: "Fan", get: function (r) { return (r.header || {}).name || ""; } }] : [])
      .concat([{ label: "Rev", num: true, get: function (r) { return r.rev; } }, { label: "What", html: function (r) { return S.pill(r.action === "create" ? "Issued" : r.action === "delete" ? "Cancelled" : "Submitted").replace(/>(Issued|Cancelled|Submitted)</, ">" + r.action + "<"); } },
        { label: "Changes", get: function (r) { return chText(r.changes); } }, { label: "Reason", get: function (r) { return r.note || ""; } }, { label: "By", get: function (r) { return r.by || ""; } }]),
      rv || [], { empty: "No changes made in MAX ERP yet — the BOM is as imported from the IMS_ERP sheet." });
  }

  /* -------------------------------------------------------------- items */
  S.page("bom_items", MOD, async function () {
    A.setTitle("BOM Items");
    if (needDb()) return;
    A.view().innerHTML = '<div class="card">Reading items…</div>';
    var H; try { H = await headers(true); } catch (e) { A.view().innerHTML = A.errBox(e.message); return; }
    var list = H.items || [], cur = null;
    A.view().innerHTML = '<div id="sErr"></div>' +
      ((can("add") || can("edit")) ? '<div class="card"><h2 id="iTtl">Add an item</h2><div class="row">' +
        '<div class="fld" style="max-width:170px"><label>Item code (11-digit IMS)</label><input id="iCode" maxlength="11" inputmode="numeric"></div>' +
        '<div class="fld" style="flex:2"><label>Item name (max 80)</label><input id="iName" maxlength="80"></div>' +
        '<div class="fld" style="max-width:110px"><label>UOM</label><select id="iUom">' + UOMS.map(function (u) { return "<option>" + u + "</option>"; }).join("") + "</select></div>" +
        '<div class="fld"><label>Category</label><select id="iCat">' + CATS.map(function (u) { return "<option>" + u + "</option>"; }).join("") + "</select></div>" +
        '<div class="actions"><button class="btn" id="iSave">💾 Save item</button><button class="btn ghost" id="iClear">Clear</button></div></div>' +
        '<p class="hint">One code = one name everywhere: the name saved here is the name in Kitting, GRN, dispatch, SRM and the Masters. Click an item below to rename it.</p></div>' : "") +
      '<div class="card"><div class="row" style="margin-bottom:8px"><div class="fld"><label>Search</label><input id="iq" placeholder="code or name"></div><div class="actions"><button class="btn ghost" id="iCsv">⬇ CSV</button></div></div><div id="ilist"></div></div>';
    function draw() {
      var q = $("#iq").value.trim().toLowerCase(), rows = list.filter(function (i) { return !q || (i.code + " " + i.name + " " + (i.category || "")).toLowerCase().indexOf(q) >= 0; });
      $("#ilist").innerHTML = '<p class="hint">' + rows.length + " of " + list.length + " items</p>" + S.table([
        { label: "Code", get: function (i) { return i.code; } }, { label: "Name", get: function (i) { return i.name; } }, { label: "UOM", get: function (i) { return i.uom || ""; } },
        { label: "Category", get: function (i) { return i.category || ""; } }, { label: "Used in BOMs", num: true, get: function (i) { return i.used_in || 0; } }], rows.slice(0, 400),
        { href: function (i) { return "#/s/bom_items"; }, empty: "No item matches." }) + (rows.length > 400 ? '<p class="hint">First 400 shown — search to narrow.</p>' : "");
      $$("#ilist tr.click").forEach(function (tr, n) { tr.onclick = function () { pick(rows[n]); }; });
    }
    function pick(i) {
      if (!$("#iCode")) return;
      cur = i; $("#iTtl").textContent = "Change item " + i.code; $("#iCode").value = i.code; $("#iCode").disabled = true; $("#iName").value = i.name;
      $("#iUom").value = i.uom || "Nos"; $("#iCat").value = i.category || "Other"; $("#iName").focus(); window.scrollTo(0, 0);
    }
    $("#iq").oninput = draw; draw();
    $("#iCsv").onclick = function () { S.csv("bom-items.csv", [["Code", "Name", "UOM", "Category", "Used in BOMs"]].concat(list.map(function (i) { return [i.code, i.name, i.uom, i.category, i.used_in]; }))); };
    if (!$("#iSave")) return;
    $("#iClear").onclick = function () { cur = null; $("#iTtl").textContent = "Add an item"; $("#iCode").disabled = false; $("#iCode").value = ""; $("#iName").value = ""; };
    $("#iSave").onclick = async function () {
      var btn = this; if (btn.disabled) return;
      var p = { code: $("#iCode").value.trim(), name: $("#iName").value.trim(), uom: $("#iUom").value, category: $("#iCat").value, is_new: !cur };
      if (!/^1[1-6]\d{9}$/.test(p.code)) { S.err("Item code must be the 11-digit IMS code (starts 11–16)."); return; }
      if (p.name.length < 2) { S.err("Give the item a name."); return; }
      btn.disabled = true;
      try { await rpc("maxerp_item_save", { p: p }); A.toast("Item " + p.code + " saved"); reloadTo("#/s/bom_items"); }
      catch (e) { btn.disabled = false; S.err(e.message); }
    };
  }, "BOM Items");

  /* ------------------------------------------------------------ history */
  S.page("bom_hist", MOD, async function () {
    A.setTitle("BOM Change History");
    if (needDb()) return;
    A.view().innerHTML = '<div class="card">Reading history…</div>';
    try { var rv = await rpc("maxerp_bom_revs", { p_code: null }); A.view().innerHTML = '<div class="card"><h2>Last 300 BOM changes</h2>' + revTable(rv, true) + "</div>"; }
    catch (e) { A.view().innerHTML = A.errBox(e.message); }
  }, "BOM History");
})();
