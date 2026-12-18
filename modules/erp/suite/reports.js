/* ============================================================================
   Reports — one Reports page in every menu section (Plan, Make, Buy, Quality,
   Stores, Sell, Accounts, Documents, Setup).
   Each page lists that section's reports: the report screens that already
   exist, and the reports below (date range, search, totals, CSV, A4 print).
   A person sees a report only with the module right it reads from; money
   columns and money reports only for those who see money (MAX ERP admin,
   Director). Everything is computed from the records already loaded.
   ========================================================================== */
(function () {
  "use strict";
  var A = window.MAXERP_API, S = window.MAXSUITE;
  if (!A || !S) return;
  var esc = A.esc, num = A.num, qf = A.qf, money = A.money;

  /* ---------------------------------------------------------------- sections */
  var SECS = [
    ["plan", "Plan — Assembly Drum", "📊 Planning Reports"],
    ["make", "Make — Assembly & Job Work", "📊 Production Reports"],
    ["buy", "Buy — Suppliers (SRM)", "📊 Buying Reports"],
    ["qc", "Quality — LabQC", "📊 Quality Reports"],
    ["store", "Stores — Stock", "📊 Stores Reports"],
    ["sell", "Sell — Customers & OEM", "📊 Sales Reports"],
    ["acc", "Accounts", "📊 Accounts Reports"],
    ["docs", "Documents & Compliance", "📊 Documents Reports"],
    ["setup", "Setup & Masters", "📊 Master Data Reports"]
  ];
  var SEC = {}; SECS.forEach(function (s) { SEC[s[0]] = { key: s[0], group: s[1], label: s[2] }; });
  var REPS = [];                                    // {sec, id, title, desc, mods, money, date, run}
  var LINKS = [];                                   // existing screens: {sec, title, desc, mods, money, href}
  function rep(sec, id, title, desc, mods, opt, run) { REPS.push(Object.assign({ sec: sec, id: id, title: title, desc: desc, mods: mods, run: run, date: true }, opt || {})); }
  function link(sec, title, desc, mods, href, opt) { LINKS.push(Object.assign({ sec: sec, title: title, desc: desc, mods: mods, href: href }, opt || {})); }
  function allowed(x) { return x.mods.some(function (m) { return A.canView(m); }) && (!x.money || A.seesMoney()); }

  /* ---------------------------------------------------------------- data helpers */
  var sub = function (dt) { return A.docs(dt).filter(function (d) { return d.docstatus === 1; }); };
  var inRange = function (date, f) { var d = String(date || "").slice(0, 10); return (!f.from || d >= f.from) && (!f.to || d <= f.to); };
  var all = function (coll) { return (window.MAXDB && MAXDB.all ? MAXDB.all(coll) : []); };
  var suiteSub = function (k) { return S.types[k] ? S.recs(k).filter(function (d) { return d.docstatus === 1; }) : []; };
  var st = function (k, d) { return S.types[k] ? S.statusOf(S.types[k], d) : ""; };
  var lsum = function (d, f) { return (d.lines || []).reduce(function (a, l) { return a + num(l[f]); }, 0); };
  var pct = function (a, b) { return b ? a / b * 100 : 0; };
  var mon = function (d) { return String(d || "").slice(0, 7); };
  function group(rows, keyOf, init, add) { var m = {}, order = []; rows.forEach(function (r) { var k = keyOf(r); if (!(k in m)) { m[k] = init(k, r); order.push(k); } add(m[k], r); }); return order.map(function (k) { return m[k]; }); }
  var formLink = function (dt, name) { return "#/form/" + dt + "/" + encodeURIComponent(name); };

  /* column helpers: {label, get, t: "qty"|"money"|"pct"|"text"|"date", sum} */
  var C = {
    t: function (label, get) { return { label: label, get: get, t: "text" }; },
    d: function (label, get) { return { label: label, get: get, t: "date" }; },
    q: function (label, get, noSum) { return { label: label, get: get, t: "qty", sum: !noSum }; },
    m: function (label, get, noSum) { return { label: label, get: get, t: "money", sum: !noSum }; },
    p: function (label, get) { return { label: label, get: get, t: "pct" }; }
  };

  /* ======================================================== PLAN */
  link("plan", "Sales Demand vs Kitting", "Fans ordered against what the stock can build.", ["maxerp"], "#/kitting");
  link("plan", "7-Day Forecast", "What the next week's plan can build and what runs short.", ["kit", "maxerp"], "#/k/forecast");
  link("plan", "Week Plan", "This week's assembly plan, MAKE or SHORT per fan.", ["kit", "maxerp"], "#/k/week");
  rep("plan", "demand", "Open demand by fan", "Fans still to deliver on submitted sales orders, with the earliest due date.", ["maxerp"], { date: false }, function () {
    var rows = []; sub("so").forEach(function (d) { (d.lines || []).forEach(function (l) { var p = num(l.qty) - num(l.delivered); if (p > 0) rows.push({ so: d, l: l, p: p }); }); });
    return { cols: [C.t("Fan code", function (r) { return r.code; }), C.t("Fan", function (r) { return r.name; }), C.q("Sales orders", function (r) { return r.n; }), C.q("Ordered", function (r) { return r.ord; }),
      C.q("Delivered", function (r) { return r.del; }), C.q("To deliver", function (r) { return r.pend; }), C.d("Earliest due", function (r) { return r.due; })],
      rows: group(rows, function (r) { return r.l.code; }, function (k, r) { return { code: k, name: r.l.name || A.nameOf(k), n: 0, ord: 0, del: 0, pend: 0, due: "" }; },
        function (g, r) { g.n++; g.ord += num(r.l.qty); g.del += num(r.l.delivered); g.pend += r.p; var due = r.so.schedule || r.so.date; if (due && (!g.due || due < g.due)) g.due = due; })
        .sort(function (a, b) { return b.pend - a.pend; }) };
  });
  rep("plan", "mr", "Material Requests register", "Every material request in the period, what it was raised for and its status.", ["maxerp"], {}, function (f) {
    return { cols: [C.t("Request", function (d) { return d.name; }), C.d("Date", function (d) { return d.date; }), C.t("Raised for", function (d) { return d.fromDoc || ""; }),
      C.q("Items", function (d) { return (d.lines || []).length; }), C.q("Qty", function (d) { return lsum(d, "qty"); }), C.t("Status", function (d) { return A.statusOf("mr", d); })],
      rows: A.docs("mr").filter(function (d) { return d.docstatus !== 2 && inRange(d.date, f); }), href: function (d) { return formLink("mr", d.name); } };
  });

  /* ======================================================== MAKE */
  link("make", "With Jobbers", "Material at jobbers, oldest first.", ["jobber"], "#/s/job_pend");
  rep("make", "wo", "Work Order status", "Planned, produced and still to make on each work order.", ["maxerp"], {}, function (f) {
    return { cols: [C.t("Work Order", function (d) { return d.name; }), C.d("Date", function (d) { return d.date; }), C.t("Sales Order", function (d) { return d.so || ""; }),
      C.t("Fan", function (d) { return d.modelName || d.model || ""; }), C.q("Planned", function (d) { return num(d.qty); }), C.q("Produced", function (d) { return num(d.produced); }),
      C.q("To make", function (d) { return Math.max(0, num(d.qty) - num(d.produced)); }), C.p("Done", function (d) { return pct(num(d.produced), num(d.qty)); }), C.t("Status", function (d) { return A.statusOf("wo", d); })],
      rows: A.docs("wo").filter(function (d) { return d.docstatus !== 2 && inRange(d.date, f); }), href: function (d) { return formLink("wo", d.name); } };
  });
  rep("make", "prod", "Production by fan", "Work orders and fans produced per model in the period.", ["maxerp"], {}, function (f) {
    var rows = sub("wo").filter(function (d) { return inRange(d.date, f); });
    return { cols: [C.t("Fan", function (g) { return g.name; }), C.q("Work orders", function (g) { return g.n; }), C.q("Planned", function (g) { return g.qty; }), C.q("Produced", function (g) { return g.made; }), C.p("Done", function (g) { return pct(g.made, g.qty); })],
      rows: group(rows, function (d) { return d.model || d.modelName; }, function (k, d) { return { name: d.modelName || k, n: 0, qty: 0, made: 0 }; }, function (g, d) { g.n++; g.qty += num(d.qty); g.made += num(d.produced); })
        .sort(function (a, b) { return b.made - a.made; }) };
  });
  rep("make", "jobber", "Job work by jobber", "Challans, quantity sent, returned and still with each jobber.", ["jobber"], {}, function (f) {
    var rows = suiteSub("job_out").filter(function (d) { return inRange(d.date, f); });
    return { cols: [C.t("Jobber", function (g) { return g.name; }), C.q("Challans", function (g) { return g.n; }), C.q("Sent", function (g) { return g.sent; }), C.q("Returned", function (g) { return g.ret; }),
      C.q("Rejected", function (g) { return g.rej; }), C.q("With jobber", function (g) { return g.sent - g.ret - g.rej; })],
      rows: group(rows, function (d) { return d.jobber || "—"; }, function (k) { return { name: k, n: 0, sent: 0, ret: 0, rej: 0 }; },
        function (g, d) { g.n++; g.sent += lsum(d, "qty"); g.ret += lsum(d, "returned"); g.rej += lsum(d, "rejected"); }) };
  });

  /* ======================================================== BUY */
  link("buy", "Vendor Analysis", "Supplier-wise purchase history and rates.", ["kit", "maxerp"], "#/k/vendor");
  link("buy", "Pending orders", "Order lines not yet received, with in-transit ASNs.", ["srm"], "#/s/srm_pending");
  link("buy", "Vendor rating", "Quality, delivery, price and service score per supplier.", ["srm"], "#/s/srm_rating");
  link("buy", "Rejections", "Lots rejected at inspection.", ["srm"], "#/s/srm_reject");
  link("buy", "Supplier payments", "What is due to suppliers and when.", ["srm"], "#/s/srm_pay", { money: true });
  rep("buy", "po_sup", "Purchases by supplier", "Purchase orders per supplier: value and how much is received.", ["maxerp"], { money: true }, function (f) {
    var rows = sub("po").filter(function (d) { return inRange(d.date, f); });
    return { cols: [C.t("Supplier", function (g) { return g.name; }), C.q("POs", function (g) { return g.n; }), C.m("Net", function (g) { return g.net; }), C.m("Tax", function (g) { return g.tax; }),
      C.m("Total", function (g) { return g.grand; }), C.p("Received", function (g) { return pct(g.rec, g.qty); })],
      rows: group(rows, function (d) { return d.party || d.partyName; }, function (k, d) { return { name: d.partyName || k, n: 0, net: 0, tax: 0, grand: 0, qty: 0, rec: 0 }; },
        function (g, d) { g.n++; g.net += num(d.net); g.tax += num(d.tax); g.grand += num(d.grand); g.qty += lsum(d, "qty"); (d.lines || []).forEach(function (l) { g.rec += Math.min(num(l.qty), num(l.received)); }); })
        .sort(function (a, b) { return b.grand - a.grand; }) };
  });
  rep("buy", "po_reg", "Purchase order register", "Every purchase order in the period with its status.", ["maxerp"], {}, function (f) {
    return { cols: [C.t("PO", function (d) { return d.name; }), C.d("Date", function (d) { return d.date; }), C.t("Supplier", function (d) { return d.partyName || ""; }),
      C.q("Items", function (d) { return (d.lines || []).length; }), C.d("Required by", function (d) { return d.schedule || ""; }), C.m("Total", function (d) { return num(d.grand); }), C.t("Status", function (d) { return A.statusOf("po", d); })],
      rows: A.docs("po").filter(function (d) { return d.docstatus !== 2 && inRange(d.date, f); }), href: function (d) { return formLink("po", d.name); } };
  });
  rep("buy", "grn_sup", "Goods received by supplier", "Verified Kitting GRNs per supplier: bills, quantity and value.", ["kit", "maxerp"], {}, function (f) {
    var rows = all("grnbills").filter(function (b) { return (!b.status || b.status === "verified") && inRange(b.date, f); });
    return { cols: [C.t("Supplier", function (g) { return g.name; }), C.q("GRN bills", function (g) { return g.n; }), C.q("Lines", function (g) { return g.lines; }), C.q("Qty", function (g) { return g.qty; }), C.m("Value", function (g) { return g.val; })],
      rows: group(rows, function (b) { return String(b.gst || b.vendor || "—").toUpperCase(); }, function (k, b) { return { name: b.vendor || k, n: 0, lines: 0, qty: 0, val: 0 }; },
        function (g, b) { g.n++; (b.lines || []).forEach(function (l) { g.lines++; g.qty += num(l.qty); g.val += num(l.qty) * num(l.rate); }); })
        .sort(function (a, b) { return b.val - a.val || b.qty - a.qty; }) };
  });
  rep("buy", "rates", "Item purchase rates", "Last, lowest and highest rate per item from POs and GRNs, and from whom.", ["maxerp"], { money: true }, function (f) {
    var obs = [];
    sub("po").forEach(function (d) { if (!inRange(d.date, f)) return; (d.lines || []).forEach(function (l) { if (num(l.rate) > 0) obs.push({ sku: l.code, name: l.name, rate: num(l.rate), date: d.date, who: d.partyName || "" }); }); });
    all("grn").forEach(function (g) { if (num(g.qty) > 0 && num(g.rate) > 0 && inRange(g.date, f)) obs.push({ sku: g.sku, name: g.name, rate: num(g.rate), date: g.date, who: g.vendor || "" }); });
    return { cols: [C.t("Item code", function (g) { return g.sku; }), C.t("Item", function (g) { return g.name; }), C.q("Purchases", function (g) { return g.n; }, true), C.q("Suppliers", function (g) { return Object.keys(g.sups).length; }, true),
      C.m("Last rate", function (g) { return g.last; }, true), C.d("Last on", function (g) { return g.lastDate; }), C.t("Last supplier", function (g) { return g.lastWho; }),
      C.m("Lowest", function (g) { return g.min; }, true), C.m("Highest", function (g) { return g.max; }, true)],
      rows: group(obs, function (o) { return o.sku; }, function (k, o) { return { sku: k, name: o.name || A.nameOf(k), n: 0, sups: {}, last: 0, lastDate: "", lastWho: "", min: Infinity, max: 0 }; },
        function (g, o) { g.n++; g.sups[o.who] = 1; g.min = Math.min(g.min, o.rate); g.max = Math.max(g.max, o.rate); if (String(o.date) >= g.lastDate) { g.lastDate = String(o.date || ""); g.last = o.rate; g.lastWho = o.who; } })
        .sort(function (a, b) { return String(a.sku).localeCompare(String(b.sku)); }) };
  });
  rep("buy", "asn", "Shipping notices (ASN)", "Dispatched ASNs: supplier, PO, invoice, arrival and status.", ["srm"], {}, function (f) {
    return { cols: [C.t("ASN", function (d) { return d.name; }), C.d("Date", function (d) { return d.date || String(d.created ? new Date(d.created).toISOString() : "").slice(0, 10); }), C.t("Supplier", function (d) { return d.supplier || ""; }),
      C.t("PO", function (d) { return String(d.poRef || d.po || "").replace(/^erp:/, ""); }), C.t("Invoice", function (d) { return d.invNo || ""; }), C.d("Arriving", function (d) { return d.eta || ""; }),
      C.q("Qty", function (d) { return lsum(d, "qty"); }), C.t("Status", function (d) { return st("srm_asn", d); })],
      rows: suiteSub("srm_asn").filter(function (d) { return inRange(d.eta || d.invDate, f); }), href: function (d) { return S.link("srm_asn", d._id); } };
  });

  /* ======================================================== QUALITY */
  link("qc", "Awaiting inspection", "Goods received and not yet inspected.", ["qc"], "#/s/qc_pend");
  link("qc", "Vendor quality", "Acceptance and rejection per supplier.", ["qc"], "#/s/qc_vendor");
  rep("qc", "qc_sup", "Inspection summary by supplier", "Lots, quantity received, accepted and rejected, rejection %.", ["qc"], {}, function (f) {
    var rows = suiteSub("qc_lot").filter(function (d) { return inRange(d.date, f); });
    return { cols: [C.t("Supplier", function (g) { return g.name; }), C.q("Lots", function (g) { return g.n; }), C.q("Received", function (g) { return g.recv; }), C.q("Accepted", function (g) { return g.acc; }),
      C.q("Rejected", function (g) { return g.rej; }), C.p("Rejection", function (g) { return pct(g.rej, g.recv); })],
      rows: group(rows, function (d) { return d.vendor || "—"; }, function (k) { return { name: k, n: 0, recv: 0, acc: 0, rej: 0 }; },
        function (g, d) { g.n++; g.recv += num(d.recvQty); g.rej += num(d.rejected); g.acc += d.accepted !== "" && d.accepted != null ? num(d.accepted) : Math.max(0, num(d.recvQty) - num(d.rejected)); })
        .sort(function (a, b) { return pct(b.rej, b.recv) - pct(a.rej, a.recv); }) };
  });
  rep("qc", "qc_reg", "Inspection register", "Every incoming inspection in the period.", ["qc"], {}, function (f) {
    return { cols: [C.t("Inspection", function (d) { return d.name; }), C.d("Date", function (d) { return d.date; }), C.t("Item", function (d) { return (d.sku || "") + " " + A.nameOf(d.sku); }),
      C.t("Supplier", function (d) { return d.vendor || ""; }), C.t("GRN / receipt", function (d) { return d.grnRef || ""; }), C.q("Received", function (d) { return num(d.recvQty); }),
      C.q("Rejected", function (d) { return num(d.rejected); }), C.t("Decision", function (d) { return d.decision || ""; })],
      rows: suiteSub("qc_lot").filter(function (d) { return inRange(d.date, f); }), href: function (d) { return S.link("qc_lot", d._id); } };
  });
  rep("qc", "lab", "Lab tests", "OEM lab tests with their result.", ["qc"], {}, function (f) {
    return { cols: [C.t("Test", function (d) { return d.name; }), C.d("Date", function (d) { return d.date; }), C.t("Customer", function (d) { return d.customer || ""; }), C.t("Fan", function (d) { return d.model || ""; }),
      C.t("Type", function (d) { return d.testType || ""; }), C.t("Delivery", function (d) { return d.dnRef || ""; }), C.t("Result", function (d) { return st("qc_test", d); })],
      rows: suiteSub("qc_test").filter(function (d) { return inRange(d.date, f); }), href: function (d) { return S.link("qc_test", d._id); } };
  });

  /* ======================================================== STORES */
  link("store", "Stock Valuation", "Stock on hand and its value.", ["maxerp"], "#/r/stock-balance", { money: true });
  link("store", "Stock Movements", "Every receipt, issue and correction per item.", ["maxerp"], "#/r/stock-moves");
  link("store", "To book on PO / SO", "Kitting GRNs and dispatches not yet booked.", ["maxerp"], "#/r/to-book");
  link("store", "Stock Corrections Log", "Corrections with their reasons (Badlav).", ["chg"], "#/s/chg_corr");
  rep("store", "grn", "GRN register", "Every Kitting GRN bill in the period with its status.", ["kit", "maxerp"], {}, function (f) {
    return { cols: [C.d("Date", function (b) { return b.date; }), C.t("Bill", function (b) { return b.bill || b.billId; }), C.t("Supplier", function (b) { return b.vendor || ""; }), C.t("ASN", function (b) { return b.asn || ""; }),
      C.q("Lines", function (b) { return (b.lines || []).length; }), C.q("Qty", function (b) { return lsum(b, "qty"); }),
      C.m("Value", function (b) { return (b.lines || []).reduce(function (a, l) { return a + num(l.qty) * num(l.rate); }, 0); }),
      C.t("Status", function (b) { return b.status === "pending" ? "Awaiting verification" : b.status === "rejected" ? "Rejected" : "Verified"; })],
      rows: all("grnbills").filter(function (b) { return inRange(b.date, f); }).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)) || num(b.ts) - num(a.ts); }),
      href: function (b) { return "#/flow/g/" + encodeURIComponent(b.billId || b._id); } };
  });
  rep("store", "disp", "Dispatch register", "Every fan dispatch in the period.", ["kit", "maxerp"], {}, function (f) {
    return { cols: [C.d("Date", function (r) { return r.date; }), C.t("Fan code", function (r) { return r.fg || r.fgId || ""; }), C.t("Fan", function (r) { return r.fgName || ""; }), C.q("Qty", function (r) { return num(r.qty); }),
      C.t("Reference", function (r) { return r.ref || ""; }), C.t("From", function (r) { return /^ERP/.test(r.source || "") ? "Delivery Note" : "Kitting dispatch"; })],
      rows: all("dispatch").filter(function (r) { return num(r.qty) > 0 && inRange(r.date, f); }).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); }) };
  });
  rep("store", "corr", "Stock corrections", "Every stock correction in the period, with who and why.", ["kit", "maxerp"], {}, function (f) {
    return { cols: [C.d("Date", function (r) { return r.date; }), C.t("Item", function (r) { return (r.sku || "") + " " + (r.name || A.nameOf(r.sku)); }), C.q("From", function (r) { return num(r.from); }, true),
      C.q("To", function (r) { return num(r.to); }, true), C.q("Change", function (r) { return num(r.delta); }), C.t("Reason", function (r) { return r.reason || ""; }), C.t("By", function (r) { return r.by || ""; })],
      rows: all("corrections").filter(function (r) { return inRange(r.date, f); }).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); }) };
  });
  rep("store", "out", "Out of stock items", "Items used in BOMs with zero or negative stock.", ["kit", "maxerp"], { date: false }, function () {
    var used = {}; (A.K.models || []).forEach(function (m) { (m.bom || []).forEach(function (b) { used[b.sku] = (used[b.sku] || 0) + 1; }); });
    return { cols: [C.t("Item code", function (r) { return r.sku; }), C.t("Item", function (r) { return r.name; }), C.t("UOM", function (r) { return r.uom; }), C.q("Stock", function (r) { return r.stock; }, true), C.q("Used in fans", function (r) { return r.used; }, true)],
      rows: Object.keys(used).map(function (s) { return { sku: s, name: A.nameOf(s), uom: A.uomOf(s), stock: A.stockOf(s), used: used[s] }; })
        .filter(function (r) { return r.stock <= 0; }).sort(function (a, b) { return a.stock - b.stock || b.used - a.used; }) };
  });
  rep("store", "slow", "Items not moved", "Items in stock with no receipt, issue or correction for 60 days or more.", ["kit", "maxerp"], { date: false }, function () {
    var last = {}; all("inv").forEach(function (r) { if (r.sku != null) last[r.sku] = num(r.ts); });
    var now = Date.now(), seeM = A.seesMoney();
    var cols = [C.t("Item code", function (r) { return r.sku; }), C.t("Item", function (r) { return r.name; }), C.q("Stock", function (r) { return r.stock; }, true),
      C.t("Last movement", function (r) { return r.ts ? new Date(r.ts).toLocaleDateString("en-IN") : "none recorded"; }), C.q("Days", function (r) { return r.days; }, true)];
    if (seeM) cols.push(C.m("Value", function (r) { return r.stock * num(A.valRate(r.sku)); }));
    return { cols: cols, rows: Object.keys(A.K.comps || {}).map(function (s) { var ts = last[s] || 0; return { sku: s, name: A.nameOf(s), stock: A.stockOf(s), ts: ts, days: ts ? Math.floor((now - ts) / 864e5) : null }; })
      .filter(function (r) { return r.stock > 0 && (!r.ts || r.days >= 60); }).sort(function (a, b) { return (b.days == null ? 1e9 : b.days) - (a.days == null ? 1e9 : a.days); }) };
  });

  /* ======================================================== SELL */
  link("sell", "Schedule adherence", "OEM schedule against what was delivered.", ["sampark"], "#/s/smp_adh");
  link("sell", "Customer statement", "Statement of account per customer.", ["sampark"], "#/s/smp_stmt", { money: true });
  rep("sell", "so_cust", "Sales by customer", "Sales orders per customer: value and how much is delivered.", ["maxerp"], { money: true }, function (f) {
    var rows = sub("so").filter(function (d) { return inRange(d.date, f); });
    return { cols: [C.t("Customer", function (g) { return g.name; }), C.q("Sales orders", function (g) { return g.n; }), C.q("Fans", function (g) { return g.qty; }), C.m("Net", function (g) { return g.net; }),
      C.m("Total", function (g) { return g.grand; }), C.p("Delivered", function (g) { return pct(g.del, g.qty); })],
      rows: group(rows, function (d) { return d.party || d.partyName; }, function (k, d) { return { name: d.partyName || k, n: 0, qty: 0, del: 0, net: 0, grand: 0 }; },
        function (g, d) { g.n++; g.net += num(d.net); g.grand += num(d.grand); g.qty += lsum(d, "qty"); (d.lines || []).forEach(function (l) { g.del += Math.min(num(l.qty), num(l.delivered)); }); })
        .sort(function (a, b) { return b.grand - a.grand; }) };
  });
  rep("sell", "so_pend", "Pending sales orders", "Order lines still to deliver, with days late.", ["maxerp"], { date: false }, function () {
    var rows = [], t = A.today();
    sub("so").forEach(function (d) { (d.lines || []).forEach(function (l) { var p = num(l.qty) - num(l.delivered); if (p > 0) rows.push({ d: d, l: l, p: p, late: d.schedule && d.schedule < t ? A.daysBetween(d.schedule, t) : 0 }); }); });
    return { cols: [C.t("Sales Order", function (r) { return r.d.name; }), C.d("Date", function (r) { return r.d.date; }), C.t("Customer", function (r) { return r.d.partyName || ""; }), C.t("Fan", function (r) { return r.l.name || r.l.code; }),
      C.q("Ordered", function (r) { return num(r.l.qty); }), C.q("Delivered", function (r) { return num(r.l.delivered); }), C.q("To deliver", function (r) { return r.p; }),
      C.d("Due", function (r) { return r.d.schedule || ""; }), C.q("Days late", function (r) { return r.late; }, true)],
      rows: rows.sort(function (a, b) { return b.late - a.late; }), href: function (r) { return formLink("so", r.d.name); } };
  });
  rep("sell", "disp_fan", "Dispatches by fan", "Fans dispatched per model in the period, month by month.", ["kit", "maxerp"], {}, function (f) {
    var rows = all("dispatch").filter(function (r) { return num(r.qty) > 0 && inRange(r.date, f); });
    var months = Object.keys(rows.reduce(function (m, r) { m[mon(r.date)] = 1; return m; }, {})).sort().slice(-6);
    var cols = [C.t("Fan", function (g) { return g.name; }), C.q("Dispatches", function (g) { return g.n; })].concat(months.map(function (mo) { return C.q(mo, function (g) { return g.m[mo] || 0; }); })).concat([C.q("Total", function (g) { return g.qty; })]);
    return { cols: cols, note: months.length >= 6 ? "Month columns show the last 6 months of the period; Total is the whole period." : "",
      rows: group(rows, function (r) { return r.fgId || r.fg || r.fgName; }, function (k, r) { return { name: r.fgName || k, n: 0, qty: 0, m: {} }; },
        function (g, r) { g.n++; g.qty += num(r.qty); g.m[mon(r.date)] = (g.m[mon(r.date)] || 0) + num(r.qty); }).sort(function (a, b) { return b.qty - a.qty; }) };
  });
  rep("sell", "sinv", "Sales invoice register", "Sales invoices in the period with what is still to receive.", ["maxerp"], { money: true }, function (f) {
    return { cols: [C.t("Invoice", function (d) { return d.name; }), C.d("Date", function (d) { return d.date; }), C.t("Customer", function (d) { return d.partyName || ""; }), C.m("Net", function (d) { return num(d.net); }),
      C.m("Tax", function (d) { return num(d.tax); }), C.m("Total", function (d) { return num(d.grand); }), C.m("Outstanding", function (d) { return A.outstanding("sinv", d); }), C.d("Due", function (d) { return d.due || ""; })],
      rows: sub("sinv").filter(function (d) { return inRange(d.date, f); }), href: function (d) { return formLink("sinv", d.name); } };
  });

  /* ======================================================== ACCOUNTS */
  link("acc", "Receivables", "What customers owe, by age.", ["maxerp"], "#/r/ar", { money: true });
  link("acc", "Payables", "What is owed to suppliers, by age.", ["maxerp"], "#/r/ap", { money: true });
  link("acc", "General Ledger", "Every posting per account.", ["maxerp"], "#/r/gl", { money: true });
  link("acc", "Trial Balance", "", ["maxerp"], "#/r/tb", { money: true });
  link("acc", "Profit & Loss", "", ["maxerp"], "#/r/pnl", { money: true });
  link("acc", "Balance Sheet", "", ["maxerp"], "#/r/bs", { money: true });
  link("acc", "Sales / Purchase Register", "", ["maxerp"], "#/r/registers", { money: true });
  link("acc", "Tally reconciliation", "MAX ERP against Tally.", ["tally"], "#/s/tly_recon");
  rep("acc", "gst", "GST summary by month", "Taxable value and GST on sales and purchases, and the net GST per month.", ["maxerp"], { money: true }, function (f) {
    var rows = []; ["sinv", "pinv"].forEach(function (dt) { sub(dt).forEach(function (d) { if (inRange(d.date, f)) rows.push({ dt: dt, d: d }); }); });
    return { cols: [C.t("Month", function (g) { return g.mo; }), C.m("Sales taxable", function (g) { return g.st; }), C.m("Output GST", function (g) { return g.so; }), C.m("Purchase taxable", function (g) { return g.pt; }),
      C.m("Input GST", function (g) { return g.pi; }), C.m("Net GST", function (g) { return g.so - g.pi; })],
      rows: group(rows, function (r) { return mon(r.d.date); }, function (k) { return { mo: k, st: 0, so: 0, pt: 0, pi: 0 }; },
        function (g, r) { if (r.dt === "sinv") { g.st += num(r.d.net); g.so += num(r.d.tax); } else { g.pt += num(r.d.net); g.pi += num(r.d.tax); } }).sort(function (a, b) { return a.mo.localeCompare(b.mo); }),
      note: "From submitted MAX ERP invoices only." };
  });
  rep("acc", "pay", "Payments register", "Money received and paid in the period.", ["maxerp"], { money: true }, function (f) {
    return { cols: [C.t("Entry", function (d) { return d.name; }), C.d("Date", function (d) { return d.date; }), C.t("Type", function (d) { return d.ptype === "Receive" ? "Received" : "Paid"; }),
      C.t("Party", function (d) { return d.partyName || A.partyName({ party: d.party, partyType: d.ptype === "Receive" ? "Customer" : "Supplier" }) || ""; }), C.t("Through", function (d) { return d.account || ""; }),
      C.m("Received", function (d) { return d.ptype === "Receive" ? num(d.amount) : 0; }), C.m("Paid", function (d) { return d.ptype === "Receive" ? 0 : num(d.amount); })],
      rows: sub("pay").filter(function (d) { return inRange(d.date, f); }), href: function (d) { return formLink("pay", d.name); } };
  });

  /* ======================================================== DOCUMENTS */
  link("docs", "Documents due for review", "", ["doc"], "#/s/dcm_due");
  link("docs", "Calibration due", "", ["iso"], "#/s/iso_due");
  link("docs", "Certificates & Licences", "", ["iso"], "#/s/iso_lic");
  rep("docs", "cr", "Change requests", "Change requests by status, with how long each has been open.", ["chg"], {}, function (f) {
    var t = A.today();
    return { cols: [C.t("Request", function (d) { return d.name; }), C.d("Raised", function (d) { return d.date || dOf(d.created); }), C.t("Title", function (d) { return d.title || ""; }), C.t("Area", function (d) { return d.area || ""; }),
      C.t("Priority", function (d) { return d.priority || ""; }), C.t("Status", function (d) { return st("chg_req", d); }), C.d("Target", function (d) { return d.target || ""; }),
      C.q("Days open", function (d) { return /Implemented|Rejected|Cancelled/.test(st("chg_req", d)) ? 0 : A.daysBetween(d.date || dOf(d.created) || t, t); }, true)],
      rows: S.types.chg_req ? S.recs("chg_req").filter(function (d) { return d.docstatus !== 2 && inRange(d.date || dOf(d.created), f); }) : [], href: function (d) { return S.link("chg_req", d._id); } };
  });
  rep("docs", "tc", "Test certificates issued", "Test certificates per customer and fan.", ["doc"], {}, function (f) {
    return { cols: [C.t("Certificate", function (d) { return d.name; }), C.d("Date", function (d) { return d.date || dOf(d.created); }), C.t("Customer", function (d) { return d.customer || ""; }),
      C.t("Fan", function (d) { return d.model || ""; }), C.t("Delivery", function (d) { return d.dnRef || ""; }), C.t("Status", function (d) { return st("dcm_tc", d); })],
      rows: S.types.dcm_tc ? S.recs("dcm_tc").filter(function (d) { return d.docstatus !== 2 && inRange(d.date || dOf(d.created), f); }) : [], href: function (d) { return S.link("dcm_tc", d._id); } };
  });
  function dOf(ts) { return ts ? new Date(ts).toISOString().slice(0, 10) : ""; }

  /* ======================================================== SETUP */
  link("setup", "BOM change history", "Every BOM change with who and when.", ["bom"], "#/s/bom_hist");
  link("setup", "Items", "The item master.", ["bom"], "#/s/bom_items");
  rep("setup", "unused", "Items not in any BOM", "Items in the master that no fan uses.", ["bom", "maxerp", "kit"], { date: false }, function () {
    var used = {}; (A.K.models || []).forEach(function (m) { (m.bom || []).forEach(function (b) { used[b.sku] = 1; }); });
    return { cols: [C.t("Item code", function (r) { return r.sku; }), C.t("Item", function (r) { return r.name; }), C.t("UOM", function (r) { return r.uom; }), C.t("Category", function (r) { return r.cat; }), C.q("Stock", function (r) { return r.stock; }, true)],
      rows: Object.keys(A.K.comps || {}).filter(function (s) { return !used[s]; }).map(function (s) { var c = A.K.comps[s] || {}; return { sku: s, name: c.name || "", uom: c.uom || "", cat: c.cat || "", stock: A.stockOf(s) }; })
        .sort(function (a, b) { return String(a.sku).localeCompare(String(b.sku)); }) };
  });
  rep("setup", "bomsize", "BOM size per fan", "How many items each fan's BOM has.", ["bom", "maxerp", "kit"], { date: false }, function () {
    return { cols: [C.t("Fan code", function (m) { return m.id; }), C.t("Fan", function (m) { return m.name; }), C.q("Items", function (m) { return (m.bom || []).length; }, true),
      C.q("Items out of stock", function (m) { return (m.bom || []).filter(function (b) { return A.stockOf(b.sku) <= 0; }).length; }, true)],
      rows: (A.K.models || []).slice().sort(function (a, b) { return (b.bom || []).length - (a.bom || []).length; }) };
  });

  /* ======================================================== rendering */
  function fy() { var t = A.today(), y = +t.slice(0, 4), m = +t.slice(5, 7); var s = m >= 4 ? y : y - 1; return [s + "-04-01", (s + 1) + "-03-31"]; }
  function presets() {
    var t = A.today(), first = t.slice(0, 8) + "01", d = new Date(first + "T00:00:00"); d.setMonth(d.getMonth() - 1);
    var lmFrom = d.toISOString().slice(0, 10), e = new Date(first + "T00:00:00"); e.setDate(0);
    var lm = [lmFrom.slice(0, 8) + "01", e.getFullYear() + "-" + String(e.getMonth() + 1).padStart(2, "0") + "-" + String(e.getDate()).padStart(2, "0")];
    return { month: [first, t], last: lm, q: [A.addDays(t, -90), t], fy: fy(), all: ["", ""] };
  }
  var STATE = {};                                    // per report: {from, to, q}
  function fmt(c, v) {
    if (v == null || v === "") return "";
    if (c.t === "money") return money(v);
    if (c.t === "qty") return qf(v);
    if (c.t === "pct") return (Math.round(num(v) * 10) / 10).toLocaleString("en-IN") + "%";
    if (c.t === "date") { var s = String(v); return /^\d{4}-\d{2}-\d{2}/.test(s) ? new Date(s.slice(0, 10) + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : s; }
    return String(v);
  }
  function visibleCols(cols) { var m = A.seesMoney(); return cols.filter(function (c) { return m || c.t !== "money"; }); }
  function tableHtml(cols, rows, href) {
    if (!rows.length) return '<p class="hint">Nothing in this period.</p>';
    var tot = cols.map(function (c) { return c.sum ? rows.reduce(function (a, r) { var v = c.get(r); return a + (typeof v === "number" && isFinite(v) ? v : 0); }, 0) : null; });
    var hasTot = tot.some(function (t) { return t != null; });
    return '<div class="tbl-wrap"><table class="reptbl"><tr>' + cols.map(function (c) { return "<th" + (c.t !== "text" && c.t !== "date" ? ' class="num"' : "") + ">" + esc(c.label) + "</th>"; }).join("") + "</tr>" +
      rows.map(function (r, i) {
        return "<tr" + (href ? ' class="click" data-href="' + esc(href(r)) + '"' : "") + ">" + cols.map(function (c) { return "<td" + (c.t !== "text" && c.t !== "date" ? ' class="num"' : "") + ">" + esc(fmt(c, c.get(r))) + "</td>"; }).join("") + "</tr>";
      }).join("") +
      (hasTot ? '<tr class="reptot">' + cols.map(function (c, i) { return "<td" + (c.t !== "text" && c.t !== "date" ? ' class="num"' : "") + "><b>" + (i === 0 ? "Total (" + rows.length + ")" : tot[i] != null ? esc(fmt(c, tot[i])) : "") + "</b></td>"; }).join("") + "</tr>" : "") +
      "</table></div>";
  }
  function hub(sec) {
    var s = SEC[sec]; A.setTitle(s.label.replace(/^📊 /, ""));
    var reps = REPS.filter(function (r) { return r.sec === sec && allowed(r); }), links = LINKS.filter(function (l) { return l.sec === sec && allowed(l); });
    var card = function (href, title, desc, tag) { return '<a class="repcard" href="' + esc(href) + '"><b>' + esc(title) + "</b>" + (desc ? "<span>" + esc(desc) + "</span>" : "") + (tag ? '<small>' + tag + "</small>" : "") + "</a>"; };
    A.view().innerHTML = '<div class="card"><h2>' + esc(s.label.replace(/^📊 /, "")) + '</h2><p class="hint">Reports for ' + esc(s.group) + ". Each one has a date range, search, totals, CSV download and A4 print.</p>" +
      (reps.length ? '<div class="repgrid">' + reps.map(function (r) { return card("#/s/rep_" + sec + "/" + r.id, r.title, r.desc, r.money ? "₹ money" : ""); }).join("") + "</div>" : "") +
      (links.length ? '<h2 style="margin-top:18px;font-size:15px">Report screens</h2><div class="repgrid">' + links.map(function (l) { return card(l.href, l.title, l.desc, "opens the screen"); }).join("") + "</div>" : "") +
      (!reps.length && !links.length ? '<p class="hint">No reports here for your access.</p>' : "") + "</div>";
  }
  function view(sec, id) {
    var r = REPS.find(function (x) { return x.sec === sec && x.id === id; });
    if (!r) { hub(sec); return; }
    if (!allowed(r)) { A.setTitle("No access"); A.view().innerHTML = A.errBox("You do not have access to this report."); return; }
    A.setTitle(r.title);
    var P = presets(), stt = STATE[sec + "/" + id] || (STATE[sec + "/" + id] = { from: r.date ? P.fy[0] : "", to: r.date ? P.fy[1] : "", q: "" });
    A.view().innerHTML = '<div class="card"><div class="docbar"><a class="btn sm ghost" href="#/s/rep_' + sec + '">←</a><h2>' + esc(r.title) + '</h2><div style="flex:1"></div>' +
      '<div class="actions"><button class="btn ghost" id="rpCsv">⬇ CSV</button>' + (A.SANDBOX ? "" : '<button class="btn ghost" id="rpPrint">🖨 Print</button>') + "</div></div>" +
      '<p class="hint">' + esc(r.desc) + "</p>" +
      '<div class="row" style="flex-wrap:wrap;align-items:flex-end;margin-bottom:10px">' +
      (r.date ? '<div class="fld" style="max-width:170px"><label for="rpFrom">From</label><input type="date" id="rpFrom" value="' + esc(stt.from) + '"></div>' +
        '<div class="fld" style="max-width:170px"><label for="rpTo">To</label><input type="date" id="rpTo" value="' + esc(stt.to) + '"></div>' +
        '<div class="fld" style="flex:0 0 auto"><label>&nbsp;</label><div class="actions" style="margin:0">' +
        [["month", "This month"], ["last", "Last month"], ["q", "90 days"], ["fy", "This FY"], ["all", "All"]].map(function (p) { return '<button class="btn sm ghost" data-pre="' + p[0] + '">' + p[1] + "</button>"; }).join("") + "</div></div>" : "") +
      '<div class="fld" style="max-width:260px"><label for="rpQ">Search</label><input id="rpQ" placeholder="Filter rows" value="' + esc(stt.q) + '"></div></div><div id="rpOut"></div></div>';
    var last = null;
    function draw() {
      var out; try { out = r.run({ from: stt.from, to: stt.to }); } catch (e) { $("#rpOut").innerHTML = A.errBox("Could not build this report: " + (e.message || e)); return; }
      var cols = visibleCols(out.cols), q = stt.q.trim().toLowerCase();
      var rows = q ? out.rows.filter(function (x) { return cols.some(function (c) { return String(fmt(c, c.get(x))).toLowerCase().indexOf(q) >= 0; }); }) : out.rows;
      last = { cols: cols, rows: rows, href: out.href };
      $("#rpOut").innerHTML = (out.note ? '<p class="hint">' + esc(out.note) + "</p>" : "") + tableHtml(cols, rows, out.href);
      S.wireRows($("#rpOut"));
    }
    function $(s) { return document.querySelector(s); }
    if (r.date) {
      $("#rpFrom").onchange = function () { stt.from = this.value; draw(); };
      $("#rpTo").onchange = function () { stt.to = this.value; draw(); };
      document.querySelectorAll("[data-pre]").forEach(function (b) { b.onclick = function () { var p = P[b.getAttribute("data-pre")]; stt.from = p[0]; stt.to = p[1]; $("#rpFrom").value = p[0]; $("#rpTo").value = p[1]; draw(); }; });
    }
    $("#rpQ").oninput = function () { stt.q = this.value; draw(); };
    $("#rpCsv").onclick = function () {
      if (!last) return;
      S.csv(r.id + (stt.from || stt.to ? "_" + (stt.from || "start") + "_to_" + (stt.to || "today") : "") + ".csv",
        [last.cols.map(function (c) { return c.label; })].concat(last.rows.map(function (x) { return last.cols.map(function (c) { var v = c.get(x); return c.t === "money" && typeof v === "number" ? Math.round(v * 100) / 100 : c.t === "pct" ? Math.round(num(v) * 10) / 10 : v; }); })));
    };
    var pb = $("#rpPrint"); if (pb) pb.onclick = function () {
      if (!last) return;
      var period = r.date ? (stt.from || stt.to ? "Period: " + (stt.from ? fmt({ t: "date" }, stt.from) : "start") + " to " + (stt.to ? fmt({ t: "date" }, stt.to) : "today") : "Period: all") : "As on " + fmt({ t: "date" }, A.today());
      A.printHTML(r.title, '<p style="margin:0 0 8px;color:#555">' + esc(period) + (stt.q ? " · filtered: “" + esc(stt.q) + "”" : "") + "</p>" + tableHtml(last.cols, last.rows, null));
    };
    draw();
  }

  /* ======================================================== register: pages + menu */
  SECS.forEach(function (s) {
    S.page("rep_" + s[0], "rep:" + s[0], function (p) { if (p && p[0]) view(s[0], decodeURIComponent(p[0])); else hub(s[0]); }, s[2]);
  });
  A.addNav(SECS.map(function (s) { return [s[1], "s/rep_" + s[0], s[2], "rep:" + s[0]]; }));

  window.MAXREPORTS = {
    canSee: function (sec) { return REPS.concat(LINKS).some(function (x) { return x.sec === sec && allowed(x); }); },
    list: function (sec) { return REPS.filter(function (r) { return r.sec === sec && allowed(r); }).map(function (r) { return r.id; }); },
    run: function (sec, id, f) { var r = REPS.find(function (x) { return x.sec === sec && x.id === id; }); return r && allowed(r) ? r.run(f || {}) : null; },
    sections: SECS.map(function (s) { return s[0]; })
  };
})();
