/* ============================================================================
   MAX ERP suite engine — the DEPL modules that live inside MAX ERP
   (Sampark, Jobber, LabQC, Doc, ISO, Badlav, Tally).

   A module declares its document types; this file gives each one a list,
   a form, numbering in the company series, Draft → Submitted → Cancelled,
   permission checks against its own DEPL Admin key, printing and
   "Assign in DomeBox". Records live in the same database as everything
   else (maxerp.docs), so modules can read each other's records.

   Routes:  #/s/<doctype>            list
            #/s/<doctype>/new        new record
            #/s/<doctype>/<id>       one record
            #/s/<page>               a report page
   ========================================================================== */
(function () {
  "use strict";
  var A = window.MAXERP_API;
  if (!A) { console.error("suite: MAXERP_API missing"); return; }
  var $ = A.$, $$ = A.$$, esc = A.esc, num = A.num;

  var S = window.MAXSUITE = {
    types: {}, pages: {}, colls: [], navAdded: false,
    state: { dirty: false, editing: false, form: null }
  };

  /* ------------------------------------------------------------ registry */
  S.module = function (def) {
    // def: { key, group, nav: [[route, label]], collections: [] }
    A.addNav(def.nav.map(function (n) { return [def.group, "s/" + n[0], n[1], def.key]; }));
    (def.collections || []).forEach(function (c) { if (S.colls.indexOf(c) < 0) S.colls.push(c); });
  };
  S.doctype = function (t) {
    t.mod = t.mod || "maxerp";
    S.types[t.key] = t;
    if (S.colls.indexOf(t.coll) < 0) S.colls.push(t.coll);
  };
  S.page = function (key, mod, fn, title) { S.pages[key] = { mod: mod, fn: fn, title: title }; };
  S.collections = function () { return S.colls.slice(); };
  S.isDirty = function () { return !!S.state.dirty; };
  S.isEditing = function () { return !!S.state.editing; };
  S.clean = function () { S.state.dirty = false; S.state.editing = false; };
  S.navKey = function (p) { return "s/" + p[1]; };
  S.route = function (p) {
    S.state.dirty = false; S.state.editing = false; S.state.form = null;
    var key = p[1], t = S.types[key], pg = S.pages[key];
    var mod = t ? t.mod : pg ? pg.mod : null;
    if (!mod) return false;
    if (!A.canView(mod)) { A.view().innerHTML = A.errBox(/^rep:/.test(mod) ? "You do not have access to these reports: none of them is in the modules an Admin gave you." : "You do not have permission for this. Ask an Admin to give you “" + mod + "” in DEPL Admin."); A.setTitle("No access"); return true; }
    if (t) { if (!p[2]) listView(t); else formView(t, p[2] === "new" ? null : p[2], p.slice(3)); }
    else pg.fn(p.slice(2));
    return true;
  };

  /* ------------------------------------------------------------- helpers */
  S.all = function (coll) { return MAXDB.all(coll); };
  S.get = function (coll, id) { return MAXDB.getSync(coll + "/" + id); };
  S.recs = function (key) { var t = S.types[key]; return MAXDB.all(t ? t.coll : key).sort(function (a, b) { return String(b.date || b.updated || "").localeCompare(String(a.date || a.updated || "")) || String(b._id).localeCompare(String(a._id)); }); };
  S.link = function (key, id) { return "#/s/" + key + "/" + encodeURIComponent(id); };
  S.pill = function (s) {
    var c = { Draft: "muted", Cancelled: "bad", Submitted: "info", Open: "info", Closed: "ok", Completed: "ok", Returned: "ok", Accepted: "ok", Pass: "ok",
      Approved: "ok", Implemented: "ok", Issued: "ok", Active: "ok", OK: "ok", Rejected: "bad", Fail: "bad", Overdue: "bad", Expired: "bad",
      "Due soon": "warn", "Partly returned": "warn", "Out": "warn", "Accepted with deviation": "warn", Submitted_: "info", Obsolete: "muted", "Out of service": "muted", "In transit": "warn", Received: "ok", Blocked: "bad", Conditional: "warn", "Under evaluation": "info" }[s] || "info";
    return '<span class="pill ' + c + '">' + esc(s) + "</span>";
  };
  S.statusOf = function (t, d) {
    if (d.docstatus === 2) return "Cancelled";
    if (t.status) return t.status(d);
    if (t.register) return d.status || "Active";
    return d.docstatus === 1 ? "Submitted" : "Draft";
  };
  S.csv = function (name, rows) {
    var text = rows.map(function (r) { return r.map(function (v) { v = v == null ? "" : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(","); }).join("\n");
    var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" })); a.download = name; a.click();
  };
  S.save = async function (ops) { await MAXDB.batch(ops); A.reset(); };
  S.err = function (msg) { var b = $("#sErr"); if (b) { b.innerHTML = A.errBox(msg); b.scrollIntoView({ block: "nearest" }); } else A.toast(msg); };
  S.dueState = function (dateStr, warnDays) {
    if (!dateStr) return "—";
    var d = A.daysBetween(A.today(), dateStr);
    return d < 0 ? "Overdue" : d <= (warnDays == null ? 30 : warnDays) ? "Due soon" : "OK";
  };
  S.table = function (cols, rows, opts) {
    opts = opts || {};
    if (!rows.length) return '<p class="hint">' + esc(opts.empty || "Nothing here yet.") + "</p>";
    return '<div class="tbl-wrap"><table><tr>' + cols.map(function (c) { return "<th" + (c.num ? ' class="num"' : "") + ">" + esc(c.label) + "</th>"; }).join("") + "</tr>" +
      rows.map(function (r) {
        return "<tr" + (opts.href ? ' class="click" data-href="' + esc(opts.href(r)) + '"' : "") + ">" + cols.map(function (c) {
          var v = c.html ? c.html(r) : esc(c.get(r)); return "<td" + (c.num ? ' class="num"' : "") + ">" + (v == null ? "" : v) + "</td>"; }).join("") + "</tr>";
      }).join("") + (opts.foot || "") + "</table></div>";
  };
  S.wireRows = function (root) { $$("tr.click[data-href]", root).forEach(function (tr) { tr.onclick = function (e) { if (e.target.closest("a,button,input,select")) return; location.hash = tr.getAttribute("data-href"); }; }); };

  /* ---------------------------------------------------------------- list */
  function listView(t) {
    A.setTitle(t.plural);
    var all = S.recs(t.key);
    var sts = {}; all.forEach(function (d) { sts[S.statusOf(t, d)] = 1; });
    A.view().innerHTML = '<div class="card"><div class="docbar"><h2>' + esc(t.plural) + '</h2><span class="mutedc">' + all.length + '</span><div style="flex:1"></div>' +
      (t.listTools ? t.listTools() : "") + (A.canAdd(t.mod) && !t.noNew ? '<a class="btn" href="#/s/' + t.key + '/new">+ New ' + esc(t.label) + "</a>" : "") + "</div>" +
      (t.intro ? '<p class="hint">' + t.intro + "</p>" : "") +
      '<div class="row" style="margin-bottom:10px"><div class="fld"><label for="sq">Search</label><input id="sq" placeholder="Search"></div><div class="fld" style="max-width:220px"><label for="ss">Status</label><select id="ss"><option value="">All</option>' +
      Object.keys(sts).map(function (s) { return "<option>" + esc(s) + "</option>"; }).join("") + '</select></div></div><div id="slist"></div></div>';
    function draw() {
      var q = $("#sq").value.trim().toLowerCase(), st = $("#ss").value;
      var rows = all.filter(function (d) { return (!st || S.statusOf(t, d) === st) && (!q || JSON.stringify(d).toLowerCase().indexOf(q) >= 0); });
      $("#slist").innerHTML = S.table(t.listCols.concat([{ label: "Status", html: function (d) { return S.pill(S.statusOf(t, d)); } }]), rows,
        { href: function (d) { return S.link(t.key, d._id); }, empty: all.length ? "Nothing matches." : "None yet." });
      S.wireRows($("#slist"));
    }
    $("#sq").oninput = draw; $("#ss").onchange = draw; draw();
    if (t.afterList) t.afterList();
  }

  /* ---------------------------------------------------------------- form */
  function blank(t) {
    var d = { docstatus: 0, date: A.today() };
    (t.fields || []).forEach(function (f) { if (f.def !== undefined) d[f.k] = typeof f.def === "function" ? f.def() : f.def; });
    if (t.lines) d.lines = [];
    return t.init ? t.init(d) : d;
  }
  function inputFor(f, v, ro, prefix) {
    var id = (prefix || "f_") + f.k, dis = ro || f.ro ? " disabled" : "", val = v == null ? "" : v;
    switch (f.type) {
      case "textarea": return '<textarea id="' + id + '" rows="' + (f.rows || 2) + '"' + dis + ">" + esc(val) + "</textarea>";
      case "date": return '<input type="date" id="' + id + '" value="' + esc(val) + '"' + dis + ">";
      case "month": return '<input type="month" id="' + id + '" value="' + esc(val) + '"' + dis + ">";
      case "number": return '<input type="number" step="any" id="' + id + '" value="' + esc(val) + '"' + dis + (f.inline ? ' style="width:' + (f.w || 100) + 'px;text-align:right"' : "") + ">";
      case "check": return '<input type="checkbox" id="' + id + '" style="width:auto"' + (val ? " checked" : "") + dis + ">";
      case "select": return '<select id="' + id + '"' + dis + ">" + (f.blank ? '<option value=""></option>' : "") + (typeof f.opts === "function" ? f.opts() : f.opts).map(function (o) { var ov = Array.isArray(o) ? o[0] : o, ol = Array.isArray(o) ? o[1] : o; return '<option value="' + esc(ov) + '"' + (String(ov) === String(val) ? " selected" : "") + ">" + esc(ol) + "</option>"; }).join("") + "</select>";
      case "supplier": case "customer": return '<input id="' + id + '" list="dl-' + f.type + '" value="' + esc(val) + '"' + dis + ' placeholder="Type to search">';
      case "sku": return '<input id="' + id + '" list="dl-item" value="' + esc(val) + '"' + dis + (f.inline ? ' style="min-width:140px"' : "") + ">";
      case "model": return '<input id="' + id + '" list="dl-fg" value="' + esc(val) + '"' + dis + (f.inline ? ' style="min-width:150px"' : "") + ">";
      case "show": return '<div style="padding:7px 0">' + (f.html ? f.html(S.state.form) : esc(val)) + "</div>";
      default: return '<input id="' + id + '" value="' + esc(val) + '"' + dis + (f.inline ? ' style="width:' + (f.w || 140) + 'px"' : "") + ">";
    }
  }
  function readField(f, el) {
    if (!el) return undefined;
    if (f.type === "check") return el.checked;
    if (f.type === "number") return el.value === "" ? "" : num(el.value);
    if (f.type === "sku") { var v = el.value.trim(), up = v.toUpperCase(); if (!A.K.comps[v]) Object.keys(A.K.comps).some(function (s) { if (s.toUpperCase() === up || A.K.comps[s].name.toUpperCase() === up) { v = s; return true; } }); return v; }
    if (f.type === "model") { var m = el.value.trim(), mu = m.toUpperCase(); if (!A.K.modelMap[m]) A.K.models.some(function (x) { if (x.id.toUpperCase() === mu || x.name.toUpperCase() === mu) { m = x.id; return true; } }); return m; }
    return el.value;
  }
  S.partyField = function (type, d, fieldKey) {           // name typed → key + gstin on the record
    var p = A.findParty(type, d[fieldKey]);
    d[fieldKey + "Key"] = p ? p.key : ""; d[fieldKey + "Gstin"] = p ? (p.gstin || "") : "";
    if (p) d[fieldKey] = p.name;
    return p;
  };

  function formView(t, id, extra, keep) {
    var d, isNew = !id;
    if (keep) d = keep;                                   // a redraw keeps what has been typed
    else if (isNew) { d = (S._pending && S._pending.key === t.key) ? S._pending.doc : blank(t); S._pending = null; }
    else { d = S.get(t.coll, id); if (!d) { A.view().innerHTML = A.errBox(t.label + " " + id + " was not found."); return; } d._id = id; }
    S.state.form = d;
    var ro = !A.canAdd(t.mod) || (!t.register && d.docstatus !== 0);
    S.state.editing = !ro;
    S.state.dirty = isNew && !!(d.lines && d.lines.length);
    A.setTitle(isNew ? "New " + t.label : (d.name || id));
    var st = S.statusOf(t, d);
    var acts = (t.actions ? t.actions(d) : []).filter(function (a) { return a.show !== false; });
    var canAct = A.canAdd(t.mod);
    var bar = '<div class="docbar"><a class="btn sm ghost" href="#/s/' + t.key + '">←</a><h2>' + esc(isNew ? "New " + t.label : (d.name || id)) + "</h2>" + (isNew ? "" : S.pill(st)) + '<div style="flex:1"></div><div class="actions">' +
      (!ro ? '<button class="btn' + (t.register ? "" : " ghost") + '" id="sSave">Save</button>' : "") +
      (!ro && !t.register ? '<button class="btn" id="sSubmit">' + esc(t.submitLabel || "Submit") + "</button>" : "") +
      (canAct ? acts.map(function (a, i) { return '<button class="btn ' + (a.cls || "ghost") + '" data-act="' + i + '">' + esc(a.label) + "</button>"; }).join("") : "") +
      (!isNew && canAct && !t.register && d.docstatus === 1 && !t.noCancel ? '<button class="btn ghost" style="color:var(--bad);border-color:var(--bad)" id="sCancel">Cancel</button>' : "") +
      (!isNew && canAct && (t.register || d.docstatus === 0) ? '<button class="btn ghost" id="sDel">Delete</button>' : "") +
      (!isNew && t.print && !A.SANDBOX ? '<button class="btn ghost" id="sPrint">Print</button>' : "") +
      (!isNew && A.domeboxReady() && !A.SANDBOX ? '<button class="btn ghost" id="sTask">Assign in DomeBox</button>' : "") +
      '</div></div><div id="sErr"></div>';
    var fields = '<div class="row" style="flex-wrap:wrap">' + (t.fields || []).filter(function (f) { return !f.when || f.when(d); }).map(function (f) {
      return '<div class="fld" style="' + (f.wide ? "flex-basis:100%;" : "") + (f.max ? "max-width:" + f.max + "px" : "") + '"><label for="f_' + f.k + '">' + esc(f.label) + (f.req ? " *" : "") + "</label>" + inputFor(f, d[f.k], ro) + (f.hint ? '<span class="mutedc" style="font-size:11px">' + esc(f.hint) + "</span>" : "") + "</div>";
    }).join("") + "</div>";
    var lines = t.lines ? '<div class="card"><h2>' + esc(t.lines.title || "Lines") + '</h2><div class="tbl-wrap"><table id="sLines"></table></div>' +
      (!ro && t.lines.add !== false ? '<div class="actions" style="margin-top:8px"><button class="btn sm ghost" id="sAdd">+ Add row</button>' + (t.lines.tools ? t.lines.tools(d) : "") + "</div>" : "") + "</div>" : "";
    A.view().innerHTML = A.datalists() + '<div class="card">' + bar + (t.note && !ro ? '<div class="note">' + t.note + "</div>" : "") + fields + "</div>" + lines +
      '<div id="sBelow">' + (t.below ? t.below(d) : "") + "</div>" + (!isNew && window.MAXFLOW ? MAXFLOW.card("s:" + t.key + ":" + id) : "") + tasksCard(d, id);
    if (t.lines) drawLines(t, d, ro);
    var mark = function () { S.state.dirty = true; };
    (t.fields || []).forEach(function (f) {
      var el = $("#f_" + f.k); if (!el || ro) return;
      el.addEventListener(f.type === "number" || f.type === "text" || !f.type || f.type === "textarea" ? "input" : "change", function () {
        d[f.k] = readField(f, el); mark();
        if (f.onChange) { f.onChange(d, el); }
        if (f.redraw) setTimeout(redraw, 0);          // after the browser has finished moving focus
      });
    });
    function redraw() { var dirty = S.state.dirty; formView(t, id, extra, d); S.state.dirty = dirty; }
    S.redraw = redraw;
    var x;
    if ((x = $("#sAdd"))) x.onclick = function () { d.lines.push(t.lines.blank ? t.lines.blank(d) : {}); mark(); drawLines(t, d, ro); };
    if ((x = $("#sSave"))) x.onclick = function () { commit(t, d, isNew, false); };
    if ((x = $("#sSubmit"))) x.onclick = function () { A.ask("Submit " + (d.name || "this " + t.label) + "? A submitted record cannot be edited, only cancelled.", { ok: t.submitLabel || "Submit" }).then(function (y) { if (y) commit(t, d, isNew, true); }); };
    if ((x = $("#sCancel"))) x.onclick = function () { cancel(t, d); };
    if ((x = $("#sDel"))) x.onclick = async function () { if (!(await A.ask("Delete " + (d.name || id) + "?", { ok: "Delete", danger: true }))) return; try { await S.save([{ path: t.coll + "/" + id, data: undefined }]); S.clean(); A.toast("Deleted"); A.go("#/s/" + t.key); } catch (e) { S.err(e.message); } };
    if ((x = $("#sPrint"))) x.onclick = function () { A.printHTML(t.printTitle ? t.printTitle(d) : t.label + " " + (d.name || id), t.print(d)); };
    if ((x = $("#sTask"))) x.onclick = function () {
      var tpl = t.task ? t.task(d) : { title: t.label + " " + (d.name || id), due: A.addDays(A.today(), 3), desc: "From MAX ERP — " + t.label + " " + (d.name || id) };
      tpl.desc = tpl.desc || ""; A.assignInDomeBox(t.key, Object.assign({}, d, { name: d.name || id }), tpl, S.link(t.key, id));
    };
    $$("[data-act]").forEach(function (b) { b.onclick = async function () { var a = acts[+b.getAttribute("data-act")]; try { await a.run(d, id); } catch (e) { S.err(e.message || String(e)); } }; });
    if (t.afterForm) t.afterForm(d, ro, redraw);
  }
  function tasksCard(d, id) {
    var name = d.name || id; if (!name) return "";
    var tk = A.tasksFor(name); if (!tk.length) return "";
    return '<div class="card"><h2>DomeBox tasks</h2><div class="flow">' + tk.map(function (x) { return "<span>✅ " + esc(x.title) + " → <b>" + esc(x.assigneeName) + "</b>" + (x.due ? " · due " + esc(x.due) : "") + "</span>"; }).join("") + "</div></div>";
  }
  function drawLines(t, d, ro) {
    var L = t.lines, cols = L.cols.filter(function (c) { return !c.when || c.when(d); });
    $("#sLines").innerHTML = "<tr><th>#</th>" + cols.map(function (c) { return "<th" + (c.num ? ' class="num"' : "") + ">" + esc(c.label) + "</th>"; }).join("") + (ro || L.add === false ? "" : "<th></th>") + "</tr>" +
      (d.lines.length ? d.lines.map(function (l, i) {
        return "<tr><td>" + (i + 1) + "</td>" + cols.map(function (c) {
          var cell = c.type === "show" ? (c.html ? c.html(l, d) : esc(l[c.k] == null ? "" : l[c.k])) : inputFor(Object.assign({ inline: true }, c), l[c.k], ro || (c.ro && (typeof c.ro !== "function" || c.ro(l, d))), "l" + i + "_");
          return "<td" + (c.num ? ' class="num"' : "") + ">" + cell + "</td>";
        }).join("") + (ro || L.add === false ? "" : '<td><button class="btn sm ghost" data-ldel="' + i + '">×</button></td>') + "</tr>";
      }).join("") : '<tr><td colspan="' + (cols.length + 2) + '" class="mutedc">' + esc(L.empty || "No lines yet.") + "</td></tr>");
    if (ro) return;
    d.lines.forEach(function (l, i) {
      cols.forEach(function (c) {
        var el = $("#l" + i + "_" + c.k); if (!el) return;
        el.addEventListener(c.type === "number" || !c.type || c.type === "text" ? "input" : "change", function () {
          l[c.k] = readField(c, el); S.state.dirty = true;
          if (c.onChange) c.onChange(l, d);
          if (c.redraw) setTimeout(function () { drawLines(t, d, ro); }, 0);
          if (L.onChange) { var below = $("#sBelow"); L.onChange(d); if (below && t.below) below.innerHTML = t.below(d); }
        });
      });
    });
    $$("[data-ldel]").forEach(function (b) { b.onclick = function () { d.lines.splice(+b.getAttribute("data-ldel"), 1); S.state.dirty = true; drawLines(t, d, ro); }; });
  }

  var BUSY = false;   // one save at a time: a double click must not create two records / two numbers
  async function commit(t, d, isNew, submit) {
    if (BUSY) return;
    BUSY = true; try { await commit0(t, d, isNew, submit); } finally { BUSY = false; }
  }
  async function commit0(t, d, isNew, submit) {
    try {
      // read every visible field once more (an input still focused has not fired "change")
      (t.fields || []).forEach(function (f) { var el = $("#f_" + f.k); if (el && !f.ro && f.type !== "show") d[f.k] = readField(f, el); });
      var errs = [];
      (t.fields || []).forEach(function (f) { if (f.req && (!f.when || f.when(d)) && (d[f.k] === "" || d[f.k] == null)) errs.push(f.label + " is required."); });
      if (t.lines && t.lines.min && submit && !d.lines.length) errs.push("Add at least one line.");
      if (t.validate) errs = errs.concat(t.validate(d, submit) || []);
      if (errs.length) throw new Error(errs.join("\n"));
      var ops = [], id = d._id;
      if (!id) {
        if (t.series) { d.name = await A.nextName(t.series, t.prefix, ops); id = d.name; }
        else { id = A.keyId(t.idOf ? t.idOf(d) : A.uid()); if (!id) throw new Error("This record needs a code."); if (S.get(t.coll, id)) throw new Error("A " + t.label + " with this code already exists."); d.name = d.name || (t.idOf ? t.idOf(d) : id); }
        d.created = Date.now(); d.owner = A.operator();
      }
      d.updated = Date.now(); d.updatedBy = A.operator();
      if (submit) { d.docstatus = 1; d.submittedBy = A.operator(); d.submittedAt = Date.now(); if (t.onSubmit) await t.onSubmit(d, ops); }
      else if (t.onSave) await t.onSave(d, ops, isNew);
      var rec = Object.assign({}, d); delete rec._id;
      ops.push({ path: t.coll + "/" + id, data: rec });
      await S.save(ops);
      S.clean();
      A.toast((submit ? "Submitted " : "Saved ") + (d.name || id));
      var target = S.link(t.key, id);
      if (location.hash === target) A.rerender(); else A.go(target);
    } catch (e) {
      if (submit) d.docstatus = 0;
      if (!d._id) { delete d.name; }
      S.err(e.message || String(e));
    }
  }
  async function cancel(t, d) {
    if (!(await A.ask("Cancel " + d.name + "?" + (t.cancelNote ? " " + t.cancelNote : ""), { ok: "Cancel it", cancel: "Keep it", danger: true }))) return;
    try {
      var cur = S.get(t.coll, d._id); cur.docstatus = 2; cur.cancelledBy = A.operator(); cur.cancelledAt = Date.now();
      var ops = [];
      if (t.onCancel) await t.onCancel(cur, ops);
      ops.push({ path: t.coll + "/" + d._id, data: cur });
      await S.save(ops); S.clean(); A.toast(d.name + " cancelled"); A.rerender();
    } catch (e) { S.err(e.message || String(e)); }
  }
  /* open a new record with fields already filled in (e.g. a test certificate from a lab test) */
  S.openNew = function (key, doc) { S._pending = { key: key, doc: Object.assign(blank(S.types[key]), doc) }; A.go("#/s/" + key + "/new"); };
})();
