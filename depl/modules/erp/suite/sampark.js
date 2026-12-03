/* Sampark — OEM sales. Builds on MAX ERP's Selling (orders, deliveries, invoices,
   receivables) with what OEM customers work by: monthly delivery schedules,
   schedule adherence, a dispatch plan checked against kitting, and statements. */
(function () {
  "use strict";
  var S = window.MAXSUITE, A = window.MAXERP_API; if (!S || !A) return;
  var esc = A.esc, num = A.num, qf = A.qf, $ = A.$;
  var MOD = "sampark";

  S.module({ key: MOD, group: "Sampark — OEM Sales", collections: ["smp_sched"],
    nav: [["smp_sched", "🗓 OEM Delivery Schedules"], ["smp_adh", "🎯 Schedule Adherence"], ["smp_plan", "🚚 Dispatch Plan"], ["smp_stmt", "📄 Customer Statement"]] });

  function thisMonth() { return A.today().slice(0, 7); }
  function custKey(d) { var p = A.findParty("customer", d.customer); return p ? p.key : (d.customerKey || ""); }
  /* deliveries (submitted Delivery Notes and stock-updating invoices) per customer + model in a date range */
  function delivered(cKey, from, to) {
    var m = {};
    ["dn", "sinv"].forEach(function (dt) {
      A.docs(dt).forEach(function (x) {
        if (x.docstatus !== 1 || x.party !== cKey || x.date < from || x.date > to) return;
        if (dt === "sinv" && !x.updateStock) return;
        (x.lines || []).forEach(function (l) { m[l.code] = (m[l.code] || 0) + num(l.qty); });
      });
    });
    return m;
  }
  function ordered(schedName) {
    var m = {};
    A.docs("so").forEach(function (o) { if (o.docstatus === 2 || o.against !== schedName) return; (o.lines || []).forEach(function (l) { m[l.code] = (m[l.code] || 0) + num(l.qty); }); });
    return m;
  }
  function monthEnd(mo) { return mo + "-" + String(new Date(+mo.slice(0, 4), +mo.slice(5, 7), 0).getDate()).padStart(2, "0"); }

  S.doctype({
    key: "smp_sched", coll: "smp_sched", mod: MOD, label: "OEM Delivery Schedule", plural: "OEM Delivery Schedules", series: "smp_sched", prefix: "OSC",
    intro: "The month’s delivery schedule an OEM customer sends: which fan, how many, on which date. Submit it, then make the sales order from it; deliveries are measured against it under Schedule Adherence.",
    fields: [
      { k: "customer", label: "Customer", type: "customer", req: true, onChange: function (d) { S.partyField("customer", d, "customer"); } },
      { k: "month", label: "Month", type: "month", req: true, def: thisMonth, max: 200 },
      { k: "ref", label: "Customer’s schedule ref.", max: 260 },
      { k: "remarks", label: "Remarks", type: "textarea", wide: true }
    ],
    lines: { title: "Schedule", min: true,
      cols: [
        { k: "model", label: "Model", type: "model", redraw: true },
        { k: "_n", label: "Description", type: "show", html: function (l) { return esc(l.model ? A.nameOf(l.model) : ""); } },
        { k: "date", label: "Deliver on", type: "date" },
        { k: "qty", label: "Qty", type: "number", num: true }
      ],
      blank: function (d) { return { model: "", date: d.month ? d.month + "-01" : A.today(), qty: 0 }; } },
    listCols: [{ label: "Schedule", get: function (d) { return d.name; } }, { label: "Customer", get: function (d) { return d.customer; } },
      { label: "Month", get: function (d) { return d.month; } }, { label: "Fans", num: true, get: function (d) { return qf(A.sum(d.lines || [], function (l) { return l.qty; })); } }],
    status: function (d) {
      if (d.docstatus === 0) return "Draft";
      var o = ordered(d.name), all = (d.lines || []).reduce(function (m, l) { m[l.model] = (m[l.model] || 0) + num(l.qty); return m; }, {});
      return Object.keys(all).every(function (k) { return (o[k] || 0) >= all[k]; }) ? "Closed" : "Open";
    },
    validate: function (d, submit) {
      var e = [];
      if (!S.partyField("customer", d, "customer")) e.push("Choose a customer from the list (Selling → Customers).");
      (d.lines || []).forEach(function (l, i) {
        if (!A.K.modelMap[l.model]) e.push("Row " + (i + 1) + ": choose a fan model from Kitting 360.");
        if (!(num(l.qty) > 0)) e.push("Row " + (i + 1) + ": quantity must be more than zero.");
        if (d.month && l.date && l.date.slice(0, 7) !== d.month) e.push("Row " + (i + 1) + ": " + l.date + " is not in " + d.month + ".");
      });
      return e;
    },
    actions: function (d) {
      return [{ label: "Make sales order", cls: "", show: d.docstatus === 1 && A.canAdd("maxerp") && S.statusOf(S.types.smp_sched, d) === "Open", run: function () {
        var o = ordered(d.name), want = {}, first = {};
        d.lines.forEach(function (l) { want[l.model] = (want[l.model] || 0) + num(l.qty); if (!first[l.model] || l.date < first[l.model]) first[l.model] = l.date; });
        var so = A.newDoc("so"); A.setParty(so, A.customers()[custKey(d)]);
        so.against = d.name; so.remarks = "From OEM schedule " + d.name + (d.ref ? " (" + d.ref + ")" : "");
        so.schedule = Object.keys(first).map(function (k) { return first[k]; }).sort()[0] || so.schedule;
        Object.keys(want).forEach(function (m) { var left = want[m] - (o[m] || 0); if (left > 0) so.lines.push(A.lineFor("so", m, left)); });
        if (!so.lines.length) { A.toast("Everything on this schedule is already ordered"); return; }
        A.openNew("so", so);
      } }];
    },
    below: function (d) {
      if (d.docstatus !== 1) return "";
      var del = delivered(custKey(d), d.month + "-01", monthEnd(d.month)), o = ordered(d.name), by = {};
      d.lines.forEach(function (l) { by[l.model] = (by[l.model] || 0) + num(l.qty); });
      return '<div class="card"><h2>Against this schedule</h2>' + S.table([
        { label: "Model", get: function (r) { return A.nameOf(r); } }, { label: "Scheduled", num: true, get: function (r) { return qf(by[r]); } },
        { label: "Ordered", num: true, get: function (r) { return qf(o[r] || 0); } }, { label: "Delivered this month", num: true, get: function (r) { return qf(del[r] || 0); } },
        { label: "Adherence", num: true, html: function (r) { var p = by[r] ? Math.min(100, (del[r] || 0) / by[r] * 100) : 0; return '<b class="' + (p >= 95 ? "okc" : p >= 70 ? "" : "danger") + '">' + p.toFixed(0) + "%</b>"; } }
      ], Object.keys(by)) + "</div>";
    },
    task: function (d) { return { title: "Deliver OEM schedule " + d.name + " to " + d.customer + " (" + d.month + ")", due: d.lines && d.lines.length ? d.lines.map(function (l) { return l.date; }).sort()[0] : A.today(),
      desc: "From MAX ERP — Sampark\n" + (d.lines || []).map(function (l) { return "• " + l.date + "  " + A.nameOf(l.model) + " × " + qf(l.qty); }).join("\n") }; }
  });

  /* ------------------------------------------------------- adherence */
  S.page("smp_adh", MOD, function () {
    A.setTitle("Schedule Adherence");
    var V = A.view();
    V.innerHTML = '<div class="card"><h2>Delivered against OEM schedules</h2><p class="hint">For each customer and fan: what the schedules asked for in the month, what was delivered (Delivery Notes and stock-updating invoices), and the position today — scheduled up to today against delivered up to today.</p>' +
      '<div class="row" style="margin-bottom:10px"><div class="fld" style="max-width:200px"><label for="adM">Month</label><input type="month" id="adM" value="' + thisMonth() + '"></div></div><div id="adOut"></div></div>';
    function draw() {
      var mo = $("#adM").value, t = A.today(), end = monthEnd(mo);
      var rows = {}, scheds = S.recs("smp_sched").filter(function (d) { return d.docstatus === 1 && d.month === mo; });
      scheds.forEach(function (d) {
        var ck = custKey(d);
        d.lines.forEach(function (l) {
          var k = ck + "|" + l.model, r = rows[k] = rows[k] || { cust: d.customer, ck: ck, model: l.model, sched: 0, dueToDate: 0 };
          r.sched += num(l.qty); if (l.date <= t) r.dueToDate += num(l.qty);
        });
      });
      var cache = {};
      var list = Object.keys(rows).map(function (k) {
        var r = rows[k];
        var dm = cache[r.ck] || (cache[r.ck] = delivered(r.ck, mo + "-01", end));
        r.del = dm[r.model] || 0; r.pct = r.sched ? Math.min(100, r.del / r.sched * 100) : 0; r.behind = Math.max(0, r.dueToDate - r.del);
        return r;
      }).sort(function (a, b) { return b.behind - a.behind; });
      var tot = { s: A.sum(list, function (r) { return r.sched; }), d: A.sum(list, function (r) { return Math.min(r.del, r.sched); }) };
      $("#adOut").innerHTML = (list.length ? '<p><b>' + (tot.s ? (tot.d / tot.s * 100).toFixed(1) : "0") + "%</b> of the month’s scheduled fans delivered · " + list.filter(function (r) { return r.behind > 0; }).length + " lines behind today</p>" : "") +
        S.table([
          { label: "Customer", get: function (r) { return r.cust; } }, { label: "Model", get: function (r) { return A.nameOf(r.model); } },
          { label: "Scheduled", num: true, get: function (r) { return qf(r.sched); } }, { label: "Due by today", num: true, get: function (r) { return qf(r.dueToDate); } },
          { label: "Delivered", num: true, get: function (r) { return qf(r.del); } },
          { label: "Behind today", num: true, html: function (r) { return r.behind ? '<b class="danger">' + qf(r.behind) + "</b>" : '<span class="okc">on track</span>'; } },
          { label: "Month", num: true, get: function (r) { return r.pct.toFixed(0) + "%"; } }
        ], list, { empty: "No submitted schedules for " + mo + "." });
    }
    $("#adM").onchange = draw; draw();
  }, "Schedule Adherence");

  /* ------------------------------------------------------- dispatch plan */
  S.page("smp_plan", MOD, function () {
    A.setTitle("Dispatch Plan");
    var V = A.view(), t = A.today();
    V.innerHTML = '<div class="card"><h2>What to dispatch, next 14 days</h2><p class="hint">Scheduled lines still to deliver, earliest first, each checked against live Kitting 360 stock: can the fans for this line be built now?</p>' +
      '<div class="row" style="margin-bottom:10px"><div class="fld" style="max-width:120px"><label for="dpD">Days ahead</label><input type="number" id="dpD" value="14" min="1" max="62"></div></div><div id="dpOut"></div></div>';
    function draw() {
      var until = A.addDays(t, Math.max(1, num($("#dpD").value) || 14));
      var out = [], delByCust = {};
      S.recs("smp_sched").filter(function (d) { return d.docstatus === 1; }).forEach(function (d) {
        var ck = custKey(d), key = ck + "|" + d.month;
        var del = delByCust[key] || (delByCust[key] = delivered(ck, d.month + "-01", monthEnd(d.month)));
        var used = {};
        d.lines.slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; }).forEach(function (l) {
          var have = Math.max(0, (del[l.model] || 0) - (used[l.model] || 0)), cover = Math.min(have, num(l.qty));
          used[l.model] = (used[l.model] || 0) + cover;
          var pend = num(l.qty) - cover;
          if (pend > 0 && l.date <= until) out.push({ d: d, l: l, pend: pend, late: l.date < t });
        });
      });
      out.sort(function (a, b) { return a.l.date < b.l.date ? -1 : 1; });
      $("#dpOut").innerHTML = S.table([
        { label: "Date", html: function (r) { return esc(r.l.date) + (r.late ? ' <span class="pill bad">late</span>' : ""); } },
        { label: "Customer", get: function (r) { return r.d.customer; } }, { label: "Model", get: function (r) { return A.nameOf(r.l.model); } },
        { label: "To dispatch", num: true, get: function (r) { return qf(r.pend); } },
        { label: "Can build now", num: true, html: function (r) { var m = A.K.modelMap[r.l.model]; if (!m) return "—"; var k = A.computeKit(m, r.pend); return (k.ok ? '<span class="pill ok">FULL KIT</span> ' : '<span class="pill ' + (k.maxBuild > 0 ? "warn" : "bad") + '">' + k.shortCount + " short</span> ") + qf(k.maxBuild); } },
        { label: "Schedule", html: function (r) { return '<a href="' + S.link("smp_sched", r.d._id) + '">' + esc(r.d.name) + "</a>"; } }
      ], out, { empty: "Nothing scheduled to dispatch in this window." });
    }
    $("#dpD").oninput = draw; draw();
  }, "Dispatch Plan");

  /* ------------------------------------------------------- statement */
  S.page("smp_stmt", MOD, function () {
    A.setTitle("Customer Statement");
    var V = A.view(), y = +A.today().slice(0, 4), m = +A.today().slice(5, 7), fy = (m >= 4 ? y : y - 1) + "-04-01";
    V.innerHTML = A.datalists() + '<div class="card"><h2>Customer statement</h2><p class="hint">Invoices, payments and journal entries on the customer’s account, with the running balance — ready to send.</p>' +
      '<div class="row" style="margin-bottom:10px"><div class="fld"><label for="stC">Customer</label><input id="stC" list="dl-customer"></div><div class="fld" style="max-width:170px"><label for="stF">From</label><input type="date" id="stF" value="' + fy + '"></div><div class="fld" style="max-width:170px"><label for="stT">To</label><input type="date" id="stT" value="' + A.today() + '"></div>' +
      (A.SANDBOX ? "" : '<div style="flex:0"><button class="btn ghost" id="stP">Print</button></div>') + '</div><div id="stOut"></div></div>';
    var last = null;
    function draw() {
      var p = A.findParty("customer", $("#stC").value), f = $("#stF").value, to = $("#stT").value;
      if (!p) { $("#stOut").innerHTML = '<p class="hint">Choose a customer.</p>'; last = null; return; }
      var g = A.glRows().filter(function (x) { return x.account === "Debtors" && x.party === p.key; });
      var open = A.sum(g.filter(function (x) { return x.date < f; }), function (x) { return x.debit - x.credit; }), bal = open;
      var rows = g.filter(function (x) { return x.date >= f && x.date <= to; }).map(function (x) { bal += num(x.debit) - num(x.credit); return Object.assign({ bal: bal }, x); });
      var html = "<p><b>" + esc(p.name) + "</b>" + (p.gstin ? " · GSTIN " + esc(p.gstin) : "") + " · " + esc(f) + " to " + esc(to) + "</p>" +
        S.table([{ label: "Date", get: function (r) { return r.date; } }, { label: "Document", get: function (r) { return r.vtype + " " + r.vno; } },
          { label: "Debit", num: true, get: function (r) { return r.debit ? A.money(r.debit) : ""; } }, { label: "Credit", num: true, get: function (r) { return r.credit ? A.money(r.credit) : ""; } },
          { label: "Balance", num: true, get: function (r) { return A.money(r.bal); } }],
          [{ date: f, vtype: "Opening balance", vno: "", debit: 0, credit: 0, bal: open }].concat(rows), {}) +
        "<p><b>Balance due: " + A.money(bal) + "</b></p>";
      $("#stOut").innerHTML = html; last = { p: p, html: html };
    }
    ["#stC", "#stF", "#stT"].forEach(function (s) { $(s).onchange = draw; }); draw();
    var pb = $("#stP"); if (pb) pb.onclick = function () { if (last) A.printHTML("Statement of account", last.html); };
  }, "Customer Statement");
})();
