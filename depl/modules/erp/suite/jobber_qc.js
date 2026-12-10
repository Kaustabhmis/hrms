/* Jobber — job work out and back.  LabQC — incoming inspection and OEM test lab. */
(function () {
  "use strict";
  var S = window.MAXSUITE, A = window.MAXERP_API; if (!S || !A) return;
  var esc = A.esc, num = A.num, qf = A.qf, $ = A.$, r3 = A.r3;
  function skuOk(s) { return !!A.K.comps[s]; }
  function nm(s) { return s ? A.nameOf(s) : ""; }

  /* ================================================================ JOBBER */
  S.module({ key: "jobber", group: "Jobber — Job Work", collections: ["job_out", "job_in"],
    nav: [["job_out", "📤 Job Work Out"], ["job_in", "📥 Job Work Receipts"], ["job_pend", "⏳ With Jobbers / ITC-04"]] });

  function balance(l) { return r3(num(l.qty) - num(l.returned) - num(l.rejected)); }
  S.doctype({
    key: "job_out", coll: "job_out", mod: "jobber", label: "Job Work Challan", plural: "Job Work Out", series: "job_out", prefix: "JWO",
    intro: "Material sent to a jobber for processing (plating, powder coating, machining …). Submitting takes it out of stock; it comes back through a Job Work Receipt.",
    note: "Submitting takes these quantities out of stock. Under GST, inputs sent for job work must come back within one year.",
    fields: [
      { k: "jobber", label: "Jobber", type: "supplier", req: true, onChange: function (d) { S.partyField("supplier", d, "jobber"); } },
      { k: "date", label: "Date", type: "date", req: true, max: 180 },
      { k: "expected", label: "Expected back", type: "date", def: function () { return A.addDays(A.today(), 15); }, max: 180 },
      { k: "process", label: "Process", req: true, max: 260 },
      { k: "gatePass", label: "Gate pass no.", max: 200, hint: "From the Gate module, if one was made" },
      { k: "remarks", label: "Remarks", type: "textarea", wide: true }
    ],
    lines: { title: "Material sent", min: true,
      cols: [
        { k: "sku", label: "Item sent", type: "sku", redraw: true, onChange: function (l) { if (!l.returnSku) l.returnSku = l.sku; } },
        { k: "_n", label: "Description", type: "show", html: function (l) { return esc(nm(l.sku)); } },
        { k: "qty", label: "Qty", type: "number", num: true },
        { k: "returnSku", label: "Comes back as", type: "sku", redraw: true },
        { k: "rate", label: "Job charge / unit", type: "number", num: true },
        { k: "_b", label: "Back / rejected", type: "show", num: true, html: function (l, d) { return d.docstatus ? qf(num(l.returned)) + " / " + qf(num(l.rejected)) : ""; } }
      ],
      blank: function () { return { sku: "", qty: 0, returnSku: "", rate: 0, returned: 0, rejected: 0 }; } },
    listCols: [{ label: "Challan", get: function (d) { return d.name; } }, { label: "Jobber", get: function (d) { return d.jobber; } },
      { label: "Process", get: function (d) { return d.process; } }, { label: "Date", get: function (d) { return d.date; } },
      { label: "Pending", num: true, get: function (d) { return qf(A.sum(d.lines || [], balance)); } }],
    status: function (d) {
      if (!d.docstatus) return "Draft";
      var sent = A.sum(d.lines, function (l) { return l.qty; }), bal = A.sum(d.lines, balance);
      return bal <= 0 ? "Returned" : bal < sent ? "Partly returned" : "Out";
    },
    validate: function (d) {
      var e = [];
      if (!S.partyField("supplier", d, "jobber")) e.push("Choose the jobber from Suppliers.");
      (d.lines || []).forEach(function (l, i) {
        if (!l.returnSku) l.returnSku = l.sku;
        if (!skuOk(l.sku)) e.push("Row " + (i + 1) + ": “" + (l.sku || "") + "” is not a Kitting 360 item.");
        if (!skuOk(l.returnSku)) e.push("Row " + (i + 1) + ": “comes back as” must be a Kitting 360 item.");
        if (!(num(l.qty) > 0)) e.push("Row " + (i + 1) + ": quantity must be more than zero.");
      });
      return e;
    },
    onSubmit: function (d, ops) {
      var dl = {}; d.lines.forEach(function (l) { l.returned = 0; l.rejected = 0; dl[l.sku] = (dl[l.sku] || 0) - num(l.qty); });
      A.stockOps(ops, dl, "Jobber out", d.name);
    },
    cancelNote: "The material goes back into stock.",
    onCancel: function (d, ops) {
      if (d.lines.some(function (l) { return num(l.returned) + num(l.rejected) > 0; })) throw new Error("Material has already come back on this challan. Cancel its receipts first.");
      var dl = {}; d.lines.forEach(function (l) { dl[l.sku] = (dl[l.sku] || 0) + num(l.qty); });
      A.stockOps(ops, dl, "Jobber out cancelled", d.name);
    },
    actions: function (d) {
      return [{ label: "Receive back", cls: "", show: d.docstatus === 1 && A.sum(d.lines, balance) > 0, run: function () {
        S.openNew("job_in", { challan: d.name, jobber: d.jobber, jobberKey: d.jobberKey,
          lines: d.lines.map(function (l, i) { return { idx: i, sku: l.sku, returnSku: l.returnSku, pending: balance(l), received: balance(l), rejected: 0 }; }).filter(function (l) { return l.pending > 0; }) });
      } }];
    },
    below: function (d) {
      var rec = S.recs("job_in").filter(function (r) { return r.challan === d.name && r.docstatus !== 2; });
      return rec.length ? '<div class="card"><h2>Receipts</h2><div class="flow">' + rec.map(function (r) { return '<span><a href="' + S.link("job_in", r._id) + '">' + esc(r.name) + "</a> " + S.pill(S.statusOf(S.types.job_in, r)) + " · " + esc(r.date) + "</span>"; }).join("") + "</div></div>" : "";
    },
    print: function (d) {
      var p = A.suppliers()[d.jobberKey] || {};
      return "<p><b>Job work challan</b> (returnable — material sent for " + esc(d.process) + ")<br>To: <b>" + esc(d.jobber) + "</b>" + (d.jobberGstin ? " · GSTIN " + esc(d.jobberGstin) : "") + (p.address ? "<br>" + esc(p.address) : "") +
        "<br>Date: " + esc(d.date) + " · Expected back: " + esc(d.expected || "") + (d.gatePass ? " · Gate pass " + esc(d.gatePass) : "") + "</p>" +
        '<table data-a4-items border="1" cellpadding="4" style="width:100%;border-collapse:collapse"><tr><th>#</th><th>Item</th><th>Qty</th><th>UOM</th><th>Returns as</th></tr>' +
        d.lines.map(function (l, i) { return "<tr><td>" + (i + 1) + "</td><td>" + esc(l.sku + " " + nm(l.sku)) + '</td><td style="text-align:right">' + qf(l.qty) + "</td><td>" + esc(A.uomOf(l.sku)) + "</td><td>" + esc(l.returnSku === l.sku ? "same" : l.returnSku + " " + nm(l.returnSku)) + "</td></tr>"; }).join("") +
        "</table><p>Goods sent for job work under the CGST Act, to be returned within one year. Not for sale.</p>";
    },
    task: function (d) { return { title: "Get " + d.name + " back from " + d.jobber + " (" + d.process + ")", due: d.expected || A.addDays(A.today(), 7), desc: d.lines.map(function (l) { return "• " + l.sku + " " + nm(l.sku) + " — " + qf(balance(l)) + " pending"; }).join("\n") }; }
  });

  S.doctype({
    key: "job_in", coll: "job_in", mod: "jobber", label: "Job Work Receipt", plural: "Job Work Receipts", series: "job_in", prefix: "JWI", noNew: true,
    intro: "Material coming back from a jobber. Open the challan and press “Receive back”.",
    note: "Submitting adds the received quantity to stock (as the “comes back as” item). Rejected pieces are recorded on the challan but not added to stock.",
    fields: [
      { k: "challan", label: "Challan", type: "show", html: function (d) { return d && d.challan ? '<a href="' + S.link("job_out", d.challan) + '">' + esc(d.challan) + "</a>" : ""; } },
      { k: "jobber", label: "Jobber", type: "show", html: function (d) { return esc(d && d.jobber || ""); } },
      { k: "date", label: "Date", type: "date", req: true, max: 180 },
      { k: "bill", label: "Jobber’s bill / challan no.", max: 220 },
      { k: "remarks", label: "Remarks", type: "textarea", wide: true }
    ],
    lines: { title: "Received", add: false, min: true,
      cols: [
        { k: "_s", label: "Item back", type: "show", html: function (l) { return esc(l.returnSku + " " + nm(l.returnSku)); } },
        { k: "pending", label: "Pending", type: "show", num: true, html: function (l) { return qf(l.pending); } },
        { k: "received", label: "Received good", type: "number", num: true },
        { k: "rejected", label: "Rejected", type: "number", num: true }
      ] },
    listCols: [{ label: "Receipt", get: function (d) { return d.name; } }, { label: "Challan", get: function (d) { return d.challan; } },
      { label: "Jobber", get: function (d) { return d.jobber; } }, { label: "Date", get: function (d) { return d.date; } }],
    validate: function (d) {
      var e = [], ch = S.get("job_out", d.challan);
      if (!ch || ch.docstatus !== 1) e.push("Challan " + d.challan + " is not open.");
      d.lines.forEach(function (l, i) {
        var cl = ch && ch.lines[l.idx], bal = cl ? balance(cl) : 0;
        if (num(l.received) < 0 || num(l.rejected) < 0) e.push("Row " + (i + 1) + ": no negative quantities.");
        if (num(l.received) + num(l.rejected) > bal + 1e-6) e.push("Row " + (i + 1) + ": only " + qf(bal) + " is still with the jobber.");
      });
      if (!d.lines.some(function (l) { return num(l.received) + num(l.rejected) > 0; })) e.push("Enter what came back.");
      return e;
    },
    onSubmit: function (d, ops) {
      var ch = S.get("job_out", d.challan), dl = {};
      d.lines.forEach(function (l) {
        var cl = ch.lines[l.idx]; cl.returned = r3(num(cl.returned) + num(l.received)); cl.rejected = r3(num(cl.rejected) + num(l.rejected));
        if (num(l.received)) dl[l.returnSku] = (dl[l.returnSku] || 0) + num(l.received);
      });
      ch.updated = Date.now();
      ops.push({ path: "job_out/" + d.challan, data: ch });
      A.stockOps(ops, dl, "Jobber return", d.name);
    },
    onCancel: function (d, ops) {
      var ch = S.get("job_out", d.challan), dl = {};
      d.lines.forEach(function (l) {
        var cl = ch.lines[l.idx]; cl.returned = Math.max(0, r3(num(cl.returned) - num(l.received))); cl.rejected = Math.max(0, r3(num(cl.rejected) - num(l.rejected)));
        if (num(l.received)) dl[l.returnSku] = (dl[l.returnSku] || 0) - num(l.received);
      });
      ops.push({ path: "job_out/" + d.challan, data: ch });
      A.stockOps(ops, dl, "Jobber return cancelled", d.name);
    }
  });

  S.page("job_pend", "jobber", function () {
    A.setTitle("With Jobbers");
    var rows = [];
    S.recs("job_out").filter(function (d) { return d.docstatus === 1; }).forEach(function (d) {
      d.lines.forEach(function (l) { var b = balance(l); if (b > 0) rows.push({ d: d, l: l, bal: b, days: A.daysBetween(d.date, A.today()) }); });
    });
    rows.sort(function (a, b) { return b.days - a.days; });
    var over = rows.filter(function (r) { return r.days > 365; }).length, late = rows.filter(function (r) { return r.d.expected && r.d.expected < A.today(); }).length;
    A.view().innerHTML = '<div class="card"><div class="docbar"><h2>Material with jobbers</h2><div style="flex:1"></div>' + (A.SANDBOX ? "" : '<button class="btn ghost" id="jpCsv">⬇ ITC-04 CSV</button>') + "</div>" +
      '<p class="hint">Everything sent out and not yet back. ' + (over ? '<b class="danger">' + over + " line(s) out for more than a year: under GST these inputs are treated as supplied — settle them.</b> " : "") + (late ? late + " past the expected date." : "") + "</p>" +
      S.table([
        { label: "Challan", html: function (r) { return '<a href="' + S.link("job_out", r.d._id) + '">' + esc(r.d.name) + "</a>"; } },
        { label: "Jobber", get: function (r) { return r.d.jobber; } }, { label: "Process", get: function (r) { return r.d.process; } },
        { label: "Item", get: function (r) { return r.l.sku + " " + nm(r.l.sku); } }, { label: "Sent", num: true, get: function (r) { return qf(r.l.qty); } },
        { label: "Pending", num: true, get: function (r) { return qf(r.bal); } },
        { label: "Days out", num: true, html: function (r) { return '<span class="' + (r.days > 365 ? "danger" : r.d.expected && r.d.expected < A.today() ? "danger" : "") + '">' + r.days + "</span>"; } }
      ], rows, { empty: "Nothing is with jobbers." }) + "</div>";
    var b = $("#jpCsv"); if (b) b.onclick = function () {
      S.csv("ITC-04-job-work-" + A.today() + ".csv", [["Challan No", "Challan Date", "Jobber", "Jobber GSTIN", "Process", "Item", "Description", "UOM", "Qty sent", "Qty returned", "Qty rejected", "Qty pending", "Days out"]].concat(
        S.recs("job_out").filter(function (d) { return d.docstatus === 1; }).reduce(function (a, d) { return a.concat(d.lines.map(function (l) { return [d.name, d.date, d.jobber, d.jobberGstin || "", d.process, l.sku, nm(l.sku), A.uomOf(l.sku), l.qty, l.returned || 0, l.rejected || 0, balance(l), A.daysBetween(d.date, A.today())]; })); }, [])));
    };
  }, "With Jobbers");

  /* ================================================================ LABQC */
  S.module({ key: "qc", group: "LabQC — Quality", collections: ["qc_plan", "qc_lot", "qc_test"],
    nav: [["qc_pend", "🔎 Awaiting Inspection"], ["qc_lot", "🧪 Incoming Inspections"], ["qc_plan", "📐 Inspection Plans"], ["qc_test", "⚡ OEM Lab Tests"], ["qc_vendor", "🏷 Supplier Quality"]] });

  function judge(l) {
    if (l.observed === "" || l.observed == null) return "";
    var o = num(l.observed), lo = l.min === "" || l.min == null ? null : num(l.min), hi = l.max === "" || l.max == null ? null : num(l.max);
    return (lo != null && o < lo) || (hi != null && o > hi) ? "Fail" : "Pass";
  }
  var paramCols = [
    { k: "param", label: "Check", w: 180 }, { k: "unit", label: "Unit", w: 70 },
    { k: "min", label: "Min", type: "number", num: true }, { k: "max", label: "Max", type: "number", num: true },
    { k: "observed", label: "Observed", type: "number", num: true, redraw: true },
    { k: "_r", label: "Result", type: "show", html: function (l) { var r = judge(l); return r ? S.pill(r) : ""; } }
  ];

  S.doctype({
    key: "qc_plan", coll: "qc_plan", mod: "qc", label: "Inspection Plan", plural: "Inspection Plans", register: true,
    intro: "What to check when an item arrives, and the limits. An incoming inspection of the item starts from its plan.",
    idOf: function (d) { return d.sku; },
    fields: [
      { k: "sku", label: "Item", type: "sku", req: true },
      { k: "_n", label: "Description", type: "show", html: function (d) { return esc(nm(d && d.sku)); } },
      { k: "sampling", label: "Sampling", def: "5 pieces per lot", max: 260 },
      { k: "aql", label: "Accept if failures ≤", type: "number", def: 0, max: 160 }
    ],
    lines: { title: "Checks", cols: paramCols.filter(function (c) { return c.k !== "observed" && c.k !== "_r"; }), blank: function () { return { param: "", unit: "", min: "", max: "" }; } },
    listCols: [{ label: "Item", get: function (d) { return d.sku; } }, { label: "Description", get: function (d) { return nm(d.sku); } }, { label: "Checks", num: true, get: function (d) { return (d.lines || []).length; } }],
    validate: function (d) { return skuOk(d.sku) ? [] : ["Choose a Kitting 360 item."]; },
    status: function () { return "Active"; }
  });

  S.doctype({
    key: "qc_lot", coll: "qc_lot", mod: "qc", label: "Incoming Inspection", plural: "Incoming Inspections", series: "qc_lot", prefix: "QCI",
    intro: "Goods received are inspected before use. Start from “Awaiting Inspection”. Rejected quantity comes out of usable stock when you submit.",
    note: "Submitting with a rejected quantity takes it out of usable stock (it is to go back to the supplier).",
    fields: [
      { k: "sku", label: "Item", type: "sku", req: true, redraw: true, onChange: function (d) { loadPlan(d); } },
      { k: "_n", label: "Description", type: "show", html: function (d) { return esc(nm(d && d.sku)); } },
      { k: "grnRef", label: "GRN / receipt", max: 220 }, { k: "vendor", label: "Supplier", max: 300 },
      { k: "date", label: "Inspected on", type: "date", req: true, max: 180 },
      { k: "recvQty", label: "Received qty", type: "number", req: true, max: 160 },
      { k: "sample", label: "Sample size", type: "number", max: 140 },
      { k: "decision", label: "Decision", type: "select", req: true, blank: true, opts: ["Accepted", "Accepted with deviation", "Rejected"], max: 240 },
      { k: "accepted", label: "Accepted qty", type: "number", max: 160 },
      { k: "rejected", label: "Rejected qty", type: "number", max: 160 },
      { k: "remarks", label: "Remarks / deviation", type: "textarea", wide: true }
    ],
    lines: { title: "Readings", cols: paramCols, blank: function () { return { param: "", unit: "", min: "", max: "", observed: "" }; },
      tools: function () { return '<span class="hint">Readings outside the limits show as Fail.</span>'; } },
    listCols: [{ label: "Inspection", get: function (d) { return d.name; } }, { label: "Item", get: function (d) { return d.sku + " " + nm(d.sku); } },
      { label: "Supplier", get: function (d) { return d.vendor || ""; } }, { label: "Received", num: true, get: function (d) { return qf(d.recvQty); } },
      { label: "Rejected", num: true, get: function (d) { return d.rejected ? qf(d.rejected) : ""; } }],
    status: function (d) { return !d.docstatus ? "Draft" : d.decision || "Submitted"; },
    validate: function (d, submit) {
      var e = [];
      if (!skuOk(d.sku)) e.push("Choose a Kitting 360 item.");
      if (!(num(d.recvQty) > 0)) e.push("Received quantity must be more than zero.");
      if (submit) {
        if (d.decision === "Rejected" && (d.accepted === "" || d.accepted == null)) { d.accepted = 0; d.rejected = d.recvQty; }
        if (d.decision !== "Rejected" && (d.accepted === "" || d.accepted == null)) d.accepted = r3(num(d.recvQty) - num(d.rejected));
        if (Math.abs(num(d.accepted) + num(d.rejected) - num(d.recvQty)) > 1e-6) e.push("Accepted + rejected must equal the received quantity (" + qf(d.recvQty) + ").");
        if (d.decision === "Accepted" && (d.lines || []).some(function (l) { return judge(l) === "Fail"; })) e.push("A reading failed: choose “Accepted with deviation” (and say why) or reject.");
        if (d.decision === "Accepted with deviation" && !String(d.remarks || "").trim()) e.push("Write down the deviation in Remarks.");
      }
      return e;
    },
    onSubmit: function (d, ops) { if (num(d.rejected) > 0) { var dl = {}; dl[d.sku] = -num(d.rejected); A.stockOps(ops, dl, "LabQC rejected", d.name); } },
    onCancel: function (d, ops) { if (num(d.rejected) > 0) { var dl = {}; dl[d.sku] = num(d.rejected); A.stockOps(ops, dl, "LabQC rejection cancelled", d.name); } },
    print: function (d) {
      return "<p>Item <b>" + esc(d.sku + " " + nm(d.sku)) + "</b> · Supplier " + esc(d.vendor || "") + " · GRN " + esc(d.grnRef || "") + "<br>Received " + qf(d.recvQty) + " · sample " + qf(d.sample || 0) + " · <b>" + esc(d.decision || "") + "</b> (accepted " + qf(d.accepted || 0) + ", rejected " + qf(d.rejected || 0) + ")</p>" +
        '<table data-a4-items border="1" cellpadding="4" style="width:100%;border-collapse:collapse"><tr><th>Check</th><th>Unit</th><th>Min</th><th>Max</th><th>Observed</th><th>Result</th></tr>' +
        (d.lines || []).map(function (l) { return "<tr><td>" + esc(l.param) + "</td><td>" + esc(l.unit) + "</td><td>" + esc(l.min) + "</td><td>" + esc(l.max) + "</td><td>" + esc(l.observed) + "</td><td>" + esc(judge(l)) + "</td></tr>"; }).join("") + "</table>" +
        (d.remarks ? "<p>Remarks: " + esc(d.remarks) + "</p>" : "") + '<p style="margin-top:40px">Inspected by: ' + esc(d.submittedBy || d.owner || "") + "</p>";
    },
    task: function (d) { return { title: "Return " + qf(d.rejected || 0) + " rejected " + nm(d.sku) + " to " + (d.vendor || "supplier") + " (" + d.name + ")", due: A.addDays(A.today(), 3), desc: "From LabQC inspection " + d.name + (d.remarks ? "\n" + d.remarks : "") }; }
  });
  function loadPlan(d) {
    var plan = S.get("qc_plan", A.keyId(d.sku));
    if (plan && (!d.lines || !d.lines.length)) d.lines = (plan.lines || []).map(function (l) { return { param: l.param, unit: l.unit, min: l.min, max: l.max, observed: "" }; });
  }

  S.qcPending = function () {             // goods received in the last 90 days with no inspection yet (also on the dashboard)
    var done = {}; S.recs("qc_lot").forEach(function (q) { if (q.docstatus !== 2) done[(q.grnRef || "") + "|" + q.sku] = 1; });
    var since = A.addDays(A.today(), -90);
    return MAXDB.all("grn").filter(function (g) { return num(g.qty) > 0 && (g.date || "") >= since && !done[(g.billId || "") + "|" + g.sku]; })
      .sort(function (a, b) { return num(b.ts) - num(a.ts); });
  };
  S.page("qc_pend", "qc", function () {
    A.setTitle("Awaiting Inspection");
    var rows = S.qcPending();
    A.view().innerHTML = '<div class="card"><h2>Received, not yet inspected</h2><p class="hint">Every goods receipt of the last 90 days — Kitting 360 GRNs and MAX ERP purchase receipts — without an inspection. Items with an inspection plan start from it.</p>' +
      S.table([
        { label: "Date", get: function (r) { return r.date; } }, { label: "GRN", get: function (r) { return r.billId; } }, { label: "Supplier", get: function (r) { return r.vendor || ""; } },
        { label: "Item", get: function (r) { return r.sku + " " + (r.name || nm(r.sku)); } }, { label: "Qty", num: true, get: function (r) { return qf(r.qty); } },
        { label: "Plan", html: function (r) { return S.get("qc_plan", A.keyId(r.sku)) ? '<span class="pill ok">yes</span>' : '<span class="pill muted">none</span>'; } },
        { label: "", html: function (r, i) { return A.canAdd("qc") ? '<button class="btn sm" data-insp="' + esc(r._id) + '">Inspect</button>' : ""; } }
      ], rows.slice(0, 300), { empty: "Nothing waiting." }) + "</div>";
    A.$$("[data-insp]").forEach(function (b) { b.onclick = function () {
      var g = rows.filter(function (r) { return r._id === b.getAttribute("data-insp"); })[0];
      var d = { sku: g.sku, grnRef: g.billId || "", vendor: g.vendor || "", recvQty: num(g.qty), date: A.today(), lines: [] };
      var plan = S.get("qc_plan", A.keyId(g.sku)); d.sample = plan ? "" : ""; loadPlan(d);
      S.openNew("qc_lot", d);
    }; });
  }, "Awaiting Inspection");

  S.page("qc_vendor", "qc", function () {
    A.setTitle("Supplier Quality");
    var by = {};
    S.recs("qc_lot").filter(function (q) { return q.docstatus === 1; }).forEach(function (q) {
      var v = q.vendor || "—", r = by[v] = by[v] || { v: v, lots: 0, recv: 0, rej: 0, dev: 0, last: "" };
      r.lots++; r.recv += num(q.recvQty); r.rej += num(q.rejected); if (q.decision === "Accepted with deviation") r.dev++; if (q.date > r.last) r.last = q.date;
    });
    var rows = Object.keys(by).map(function (k) { var r = by[k]; r.pct = r.recv ? r.rej / r.recv * 100 : 0; return r; }).sort(function (a, b) { return b.pct - a.pct; });
    A.view().innerHTML = '<div class="card"><h2>Rejection rate by supplier</h2><p class="hint">From submitted incoming inspections. Use it beside Vendor Analysis when choosing who to buy from.</p>' +
      S.table([{ label: "Supplier", get: function (r) { return r.v; } }, { label: "Lots", num: true, get: function (r) { return r.lots; } },
        { label: "Received", num: true, get: function (r) { return qf(r.recv); } }, { label: "Rejected", num: true, get: function (r) { return qf(r.rej); } },
        { label: "Rejection %", num: true, html: function (r) { return '<b class="' + (r.pct > 2 ? "danger" : r.pct > 0.5 ? "" : "okc") + '">' + r.pct.toFixed(2) + "%</b>"; } },
        { label: "Deviations", num: true, get: function (r) { return r.dev; } }, { label: "Last lot", get: function (r) { return r.last; } }], rows, { empty: "No inspections submitted yet." }) + "</div>";
  }, "Supplier Quality");

  /* OEM test lab */
  var TESTS = {
    "Routine test": [["Air delivery", "m³/min", "", ""], ["Speed", "RPM", "", ""], ["Power input", "W", "", ""], ["Insulation resistance", "MΩ", 2, ""], ["Leakage current", "mA", "", 0.25], ["High voltage 1.5 kV / 1 min (1 = withstood)", "", 1, 1]],
    "Type test": [["Air delivery", "m³/min", "", ""], ["Service value", "m³/min/W", "", ""], ["Speed", "RPM", "", ""], ["Power input", "W", "", ""], ["Power factor", "", 0.9, ""], ["Temperature rise", "°C", "", 75], ["Insulation resistance", "MΩ", 2, ""], ["Leakage current", "mA", "", 0.25], ["Noise", "dB(A)", "", ""]],
    "Pre-dispatch inspection": [["Visual & finish (1 = OK)", "", 1, 1], ["Oscillation (1 = OK)", "", 1, 1], ["Speed", "RPM", "", ""], ["Power input", "W", "", ""], ["Insulation resistance", "MΩ", 2, ""]]
  };
  S.doctype({
    key: "qc_test", coll: "qc_test", mod: "qc", label: "OEM Lab Test", plural: "OEM Lab Tests", series: "qc_test", prefix: "QCT",
    intro: "Fan tests in the lab for an OEM customer: routine, type or pre-dispatch. A passed test can issue a test certificate (Doc).",
    fields: [
      { k: "customer", label: "Customer", type: "customer", onChange: function (d) { S.partyField("customer", d, "customer"); } },
      { k: "model", label: "Model", type: "model", req: true, redraw: true },
      { k: "_n", label: "Description", type: "show", html: function (d) { return esc(d && d.model ? A.nameOf(d.model) : ""); } },
      { k: "testType", label: "Test", type: "select", opts: Object.keys(TESTS), def: "Routine test", redraw: true, onChange: function (d) { if (!d.lines.some(function (l) { return l.observed !== "" && l.observed != null; })) d.lines = TESTS[d.testType].map(function (x) { return { param: x[0], unit: x[1], min: x[2], max: x[3], observed: "" }; }); }, max: 240 },
      { k: "date", label: "Tested on", type: "date", req: true, max: 180 },
      { k: "serials", label: "Sample serial numbers", max: 340 },
      { k: "dnRef", label: "For delivery / batch", max: 240 },
      { k: "remarks", label: "Remarks", type: "textarea", wide: true }
    ],
    init: function (d) { d.lines = TESTS["Routine test"].map(function (x) { return { param: x[0], unit: x[1], min: x[2], max: x[3], observed: "" }; }); return d; },
    lines: { title: "Readings", cols: paramCols, blank: function () { return { param: "", unit: "", min: "", max: "", observed: "" }; } },
    listCols: [{ label: "Test", get: function (d) { return d.name; } }, { label: "Model", get: function (d) { return A.nameOf(d.model); } },
      { label: "Customer", get: function (d) { return d.customer || ""; } }, { label: "Type", get: function (d) { return d.testType; } }, { label: "Date", get: function (d) { return d.date; } }],
    status: function (d) { if (!d.docstatus) return "Draft"; return (d.lines || []).some(function (l) { return judge(l) === "Fail"; }) ? "Fail" : "Pass"; },
    validate: function (d, submit) {
      var e = [];
      if (!A.K.modelMap[d.model]) e.push("Choose a fan model.");
      if (d.customer && !S.partyField("customer", d, "customer")) e.push("Choose the customer from the list, or leave it empty.");
      if (submit && (d.lines || []).some(function (l) { return l.observed === "" || l.observed == null; })) e.push("Enter every reading before submitting.");
      return e;
    },
    actions: function (d) {
      return [{ label: "Issue test certificate", cls: "", show: d.docstatus === 1 && S.statusOf(S.types.qc_test, d) === "Pass" && A.canAdd("doc"), run: function () {
        S.openNew("dcm_tc", { customer: d.customer || "", customerKey: d.customerKey || "", model: d.model, testRef: d.name, testType: d.testType, serials: d.serials || "", dnRef: d.dnRef || "",
          lines: d.lines.map(function (l) { return { param: l.param, unit: l.unit, min: l.min, max: l.max, observed: l.observed }; }) });
      } }];
    },
    print: function (d) { return S.types.dcm_tc.print(Object.assign({ name: d.name, testRef: d.name }, d)); }
  });
  S.judge = judge;
})();
