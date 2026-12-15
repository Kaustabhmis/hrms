/* Suppliers — SRM: supplier management like SAP SRM / Ariba.
   Supplier profiles (approval, block, certificates, audits), advance shipping notices (ASN),
   pending orders with reminders, lot rejections, payables, vendor rating, Supplier 360,
   and an import of the old Google-Sheets VMS (vendors, open PO lines, PO history, ASNs)
   and the IQC register. */
(function () {
  "use strict";
  var S = window.MAXSUITE, A = window.MAXERP_API; if (!S || !A) return;
  var esc = A.esc, num = A.num, qf = A.qf, $ = A.$, r2 = A.r2, r3 = A.r3, money = A.money;
  var MOD = "srm";

  S.module({ key: MOD, group: "Suppliers — SRM", collections: ["srm_sup", "srm_asn", "srm_sync"],
    nav: [["srm_home", "🤝 Supplier Dashboard"], ["srm_sup", "🏭 Supplier Profiles"], ["srm_asn", "🚚 ASN (Shipping Notices)"],
      ["srm_pending", "⏳ Pending Orders"], ["srm_reject", "⛔ Lot Rejections"], ["srm_pay", "💳 Supplier Payments"],
      ["srm_rating", "⭐ Vendor Rating"], ["srm_import", "📥 Import VMS / IQC"]] });

  /* ------------------------------------------------------------ identity */
  // A supplier is its GSTIN when there is one, else "N:" + its name squeezed (so “M/s ABC Pvt. Ltd.” = “ABC PVT LTD”).
  function norm(s) {
    return String(s || "").toUpperCase().replace(/^\s*M\s*\/\s*S\.?\s*/, "").replace(/\b(PVT|PRIVATE|LTD|LIMITED|LLP|CO|COMPANY|THE|AND)\b\.?/g, "")
      .replace(/&/g, "").replace(/[^A-Z0-9]/g, "");
  }
  function cleanGst(g) { g = String(g || "").toUpperCase().replace(/\s/g, ""); return /^[0-9]{2}[A-Z0-9]{13}$/.test(g) ? g : ""; }
  function phone10(p) { var d = String(p || "").split(/[,&/;]| or /i)[0].replace(/\D/g, ""); if (d.length > 10) d = d.slice(-10); return d.length === 10 ? d : ""; }
  function firstEmail(e) { var m = String(e || "").match(/[^\s,;]+@[^\s,;]+/); return m ? m[0] : ""; }

  var CTX = null, CTXV = 0;
  function ctx() {
    var v = [MAXDB.all("srm_sup").length, Object.keys(A.suppliers()).length, (S.get("srm_sync", "vms") || {}).at, Math.floor(Date.now() / 2000)].join(":");
    if (CTX && CTXV === v) return CTX;
    var sup = A.suppliers(), prof = {}, alias = {}, names = {};
    Object.keys(sup).forEach(function (k) { alias[norm(sup[k].name)] = k; names[k] = sup[k].name; });
    MAXDB.all("srm_sup").forEach(function (p) {
      if (!p || !p.key) return; prof[p.key] = p; alias[norm(p.supplier)] = p.key; names[p.key] = p.supplier || names[p.key];
      String(p.aliases || "").split(/[;\n]/).forEach(function (a) { if (norm(a)) alias[norm(a)] = p.key; });
    });
    CTX = {
      sup: sup, prof: prof, alias: alias, names: names,
      id: function (name, gst) { var g = cleanGst(gst); if (g) return g; var n = norm(name); return n ? (alias[n] || "N:" + n) : ""; },
      name: function (k, fallback) { return names[k] || fallback || (String(k).indexOf("N:") === 0 ? k.slice(2) : k); }
    };
    CTXV = v;
    return CTX;
  }
  function profileOf(key) { return ctx().prof[key] || null; }
  function contactOf(key) {
    var p = profileOf(key) || {}, s = ctx().sup[key] || {};
    return { phone: phone10(p.phone) || phone10(s.phone), email: firstEmail(p.email) || firstEmail(s.email) };
  }
  function supLink(key, label) { return '<a href="#/s/srm_360/' + encodeURIComponent(key) + '">' + esc(label || ctx().name(key)) + "</a>"; }

  /* ---------------------------------------------------- imported VMS data */
  function vms() { return S.get("srm_sync", "vms") || { lines: [], asns: [] }; }
  function iqc() { return S.get("srm_sync", "iqc") || { vendors: {}, fails: [] }; }
  function price() { return S.get("srm_sync", "price") || { items: {}, spend: {} }; }
  var VMS_DONE = /complete|close|cancel|received/i;
  function vmsOpen() {
    var c = ctx();
    return (vms().lines || []).filter(function (l) { return num(l.pend) > 0 && !VMS_DONE.test(l.status || ""); }).map(function (l) {
      return { src: "vms", po: l.po, date: l.date, key: c.id(l.v, l.gst), vendor: l.v, item: l.item, code: "", uom: l.unit || "", qty: num(l.qty), recv: num(l.recv), pend: num(l.pend), rate: num(l.rate), due: l.date ? A.addDays(l.date, 15) : "", dueEst: true };
    });
  }

  /* ----------------------------------------------------- MAX ERP orders */
  function asnShipped(poName, idx, exceptAsn) {   // quantity on submitted ASNs not yet received
    return A.sum(MAXDB.all("srm_asn").filter(function (a) { return a.docstatus === 1 && a.po === poName && !asnReceived(a) && a.name !== exceptAsn; }), function (a) {
      return A.sum((a.lines || []).filter(function (l) { return l.idx === idx; }), function (l) { return l.qty; });
    });
  }
  function erpOpen() {
    var out = [];
    A.docs("po").filter(function (d) { return d.docstatus === 1; }).forEach(function (d) {
      (d.lines || []).forEach(function (l, i) {
        var pend = r3(num(l.qty) - num(l.received)); if (pend <= 0) return;
        out.push({ src: "erp", po: d.name, date: d.date, key: d.party, vendor: d.partyName || A.partyName("supplier", d.party), item: l.name || A.nameOf(l.code), code: l.code, uom: l.uom || "",
          qty: num(l.qty), recv: num(l.received), pend: pend, transit: asnShipped(d.name, i), rate: num(l.rate), due: d.schedule || "", idx: i });
      });
    });
    return out;
  }
  function openLines() { return erpOpen().concat(vmsOpen()); }

  /* ------------------------------------------------------------- ratings */
  function monthsBack(n) { var d = new Date(A.today() + "T12:00:00"); d.setMonth(d.getMonth() - n); return d.toISOString().slice(0, 10); }
  function ratings(since) {
    var c = ctx(), R = {};
    function r(k) { return R[k] = R[k] || { key: k, lots: 0, good: 0, dlv: 0, ontime: 0, pItems: 0, pSum: 0, rej: 0 }; }
    // Quality: LabQC inspections + the IQC register (pass 1, under deviation ½, fail 0)
    MAXDB.all("qc_lot").forEach(function (q) {
      if (q.docstatus !== 1 || (q.date || "") < since || !q.vendor) return;
      var x = r(c.id(q.vendor)); x.lots++;
      x.good += q.decision === "Accepted" ? 1 : /deviation/i.test(q.decision || "") ? 0.5 : 0;
      if (q.decision === "Rejected") x.rej++;
    });
    var I = iqc(), sm = since.slice(0, 7);
    Object.keys(I.vendors || {}).forEach(function (n) {
      var v = I.vendors[n], x = r(c.id(v.n)); Object.keys(v.m || {}).forEach(function (m) {
        if (m < sm) return; var a = v.m[m]; x.lots += num(a[0]); x.good += num(a[1]) + 0.5 * num(a[3]); x.rej += num(a[2]);
      });
    });
    // Delivery: MAX ERP receipts against the PO's Required-By date (2 days' grace)
    A.docs("pr").forEach(function (p) {
      if (p.docstatus !== 1 || p.date < since) return;
      var seen = {};
      (p.lines || []).forEach(function (l) {
        var src = l.root || l.src; if (!src || src.dt !== "po" || seen[src.name]) return; seen[src.name] = 1;
        var po = A.getDoc("po", src.name); if (!po || !po.schedule) return;
        var x = r(p.party); x.dlv++; if (A.daysBetween(po.schedule, p.date) <= 2) x.ontime++;
      });
    });
    // Price: the lowest rate anyone gave for the same item ÷ this supplier's rate (items with 2+ suppliers)
    var P = price().items || {}, byItem = {};
    Object.keys(P).forEach(function (it) {
      var vs = P[it].v || {}, rows = Object.keys(vs).map(function (n) { return { k: c.id(vs[n][3] || n), rate: num(vs[n][0]), d: vs[n][1] }; }).filter(function (z) { return z.rate > 0 && (z.d || "") >= since; });
      if (rows.length > 1) byItem["V:" + it] = rows;
    });
    A.docs("po").forEach(function (d) {
      if (d.docstatus !== 1 || d.date < since) return;
      (d.lines || []).forEach(function (l) { if (num(l.rate) > 0) (byItem["E:" + l.code] = byItem["E:" + l.code] || []).push({ k: d.party, rate: num(l.rate) }); });
    });
    Object.keys(byItem).forEach(function (it) {
      var rows = byItem[it], best = {}; rows.forEach(function (z) { if (!best[z.k] || z.rate < best[z.k]) best[z.k] = z.rate; });
      var ks = Object.keys(best); if (ks.length < 2) return;
      var min = Math.min.apply(null, ks.map(function (k) { return best[k]; }));
      ks.forEach(function (k) { var x = r(k); x.pItems++; x.pSum += min / best[k]; });
    });
    Object.keys(c.prof).forEach(function (k) { r(k); });
    Object.keys(R).forEach(function (k) {
      var x = R[k], p = c.prof[k] || {};
      x.quality = x.lots ? x.good / x.lots * 100 : null;
      x.delivery = x.dlv ? x.ontime / x.dlv * 100 : null;
      x.price = x.pItems ? x.pSum / x.pItems * 100 : null;
      x.service = p.service !== undefined && p.service !== "" ? Math.max(0, Math.min(10, num(p.service))) * 10 : null;
      var W = [[x.quality, 40], [x.delivery, 30], [x.price, 20], [x.service, 10]], w = 0, s = 0;
      W.forEach(function (q) { if (q[0] != null) { w += q[1]; s += q[0] * q[1]; } });
      x.score = w >= 40 ? r2(s / w) : null;             // need at least quality (or delivery + something) to rate
      x.grade = x.score == null ? "—" : x.score >= 90 ? "A" : x.score >= 75 ? "B" : x.score >= 60 ? "C" : "D";
      x.name = c.name(k);
    });
    return R;
  }
  function pct(v) { return v == null ? '<span class="mutedc">—</span>' : Math.round(v) + "%"; }
  function gradePill(g) { return g === "—" ? '<span class="mutedc">not rated</span>' : '<span class="pill ' + ({ A: "ok", B: "info", C: "warn", D: "bad" })[g] + '">' + g + "</span>"; }

  /* ------------------------------------------------------------- payables */
  function payables() {
    var P = {};
    A.docs("pinv").filter(function (d) { return d.docstatus === 1; }).forEach(function (d) {
      var x = P[d.party] = P[d.party] || { key: d.party, inv: 0, out: 0, over: 0, next: "", oldest: 0, n: 0 };
      var o = A.outstanding("pinv", d); x.inv += num(d.grand); x.n++;
      if (o > 0.005) {
        x.out += o;
        if (d.due && d.due < A.today()) { x.over += o; x.oldest = Math.max(x.oldest, A.daysBetween(d.due, A.today())); }
        else if (d.due && (!x.next || d.due < x.next)) x.next = d.due;
      }
    });
    return P;
  }

  /* ================================================== SUPPLIER PROFILES */
  var STATUSES = ["Approved", "Conditional", "Under evaluation", "Blocked"];
  S.doctype({
    key: "srm_sup", coll: "srm_sup", mod: MOD, label: "Supplier Profile", plural: "Supplier Profiles", register: true,
    intro: "The supplier master for purchasing: approval status (a Blocked supplier cannot be sent a purchase order), category, contacts, payment terms, ISO certificate and audits. Suppliers from MAX ERP, the Masters screen and the imported VMS sheet all appear here.",
    idOf: function (d) { return d.key; },
    fields: [
      { k: "supplier", label: "Supplier", type: "supplier", req: true, redraw: true, onChange: function (d) {
        var p = S.partyField("supplier", d, "supplier");
        if (p) { d.gstin = d.gstin || p.gstin || ""; d.phone = d.phone || p.phone || ""; d.email = d.email || p.email || ""; d.address = d.address || p.address || ""; if (!d.terms && p.paymentDays) d.terms = p.paymentDays; }
      } },
      { k: "gstin", label: "GSTIN", max: 220 },
      { k: "status", label: "Approval", type: "select", opts: STATUSES, def: "Approved", max: 200, redraw: true },
      { k: "blockReason", label: "Why blocked", when: function (d) { return d && d.status === "Blocked"; }, wide: true },
      { k: "category", label: "Category", type: "select", blank: true, opts: ["Raw material", "Bought-out parts", "Packing", "Job work", "Consumables", "Capital goods", "Service"], max: 220 },
      { k: "contact", label: "Contact person", max: 240 },
      { k: "phone", label: "WhatsApp / mobile", max: 200 },
      { k: "email", label: "Email", max: 300 },
      { k: "terms", label: "Payment terms (days)", type: "number", max: 160 },
      { k: "address", label: "Address", wide: true },
      { k: "cert", label: "ISO / quality certificate no.", max: 260 },
      { k: "certTo", label: "Certificate valid until", type: "date", max: 200 },
      { k: "lastAudit", label: "Last supplier audit", type: "date", max: 200 },
      { k: "nextAudit", label: "Next audit due", type: "date", max: 200 },
      { k: "assess", label: "Audit / assessment score %", type: "number", max: 200 },
      { k: "service", label: "Service score (0–10)", type: "number", max: 180, hint: "Responsiveness, documents, support — counts 10% of the rating" },
      { k: "aliases", label: "Other names this supplier appears under", wide: true, hint: "Separate with ; — e.g. the name used in the IQC register" },
      { k: "notes", label: "Notes", type: "textarea", wide: true }
    ],
    listCols: [{ label: "Supplier", get: function (d) { return d.supplier; } }, { label: "GSTIN", get: function (d) { return d.gstin || ""; } },
      { label: "Category", get: function (d) { return d.category || ""; } }, { label: "Contact", get: function (d) { return [d.contact, d.phone].filter(Boolean).join(" · "); } },
      { label: "Certificate", html: function (d) { if (!d.certTo) return ""; var s = d.certTo < A.today() ? "Expired" : S.dueState(d.certTo, 45); return esc(d.certTo) + (s === "OK" ? "" : " " + S.pill(s)); } }],
    status: function (d) { return d.status || "Approved"; },
    validate: function (d) {
      var e = [];
      d.gstin = String(d.gstin || "").toUpperCase().trim();
      if (d.gstin && !cleanGst(d.gstin)) e.push("GSTIN must be 15 characters (e.g. 19ABCDE1234F1Z5).");
      if (d.status === "Blocked" && !String(d.blockReason || "").trim()) e.push("Say why the supplier is blocked.");
      if (d.service !== "" && d.service != null && (num(d.service) < 0 || num(d.service) > 10)) e.push("Service score is 0 to 10.");
      if (d.email && !/@/.test(d.email)) e.push("Email does not look right.");
      if (!d.key) d.key = d.supplierKey || cleanGst(d.gstin) || ("N:" + norm(d.supplier));
      if (!d._id && S.get("srm_sup", A.keyId(d.key))) e.push("There is already a profile for this supplier.");
      d.name = d.supplier;
      return e;
    },
    onSave: function (d, ops, isNew) {
      var old = isNew ? null : S.get("srm_sup", d._id);
      if (old && old.status !== d.status) d.log = (old.log || []).concat([{ at: A.today(), by: A.operator(), from: old.status || "", to: d.status, why: d.status === "Blocked" ? d.blockReason : "" }]);
      if (d.status !== "Blocked") d.blockReason = "";
      CTX = null;
    },
    actions: function (d) { return [{ label: "Supplier 360", show: !!d._id, run: function () { A.go("#/s/srm_360/" + encodeURIComponent(d.key)); } }]; },
    below: function (d) {
      var l = (d.log || []).slice().reverse();
      return l.length ? '<div class="card"><h2>Approval history</h2>' + S.table([{ label: "Date", get: function (r) { return r.at; } }, { label: "From", get: function (r) { return r.from; } },
        { label: "To", html: function (r) { return S.pill(r.to); } }, { label: "Reason", get: function (r) { return r.why || ""; } }, { label: "By", get: function (r) { return r.by; } }], l) + "</div>" : "";
    },
    task: function (d) { return { title: "Supplier audit — " + d.supplier, due: d.nextAudit && d.nextAudit >= A.today() ? d.nextAudit : A.addDays(A.today(), 7), desc: "Supplier profile in MAX ERP → Suppliers (SRM)" }; }
  });

  /* PO guard used by MAX ERP's purchase order (erp.js) */
  window.MAXSRM = {
    poBlock: function (partyKey, partyName) {
      var c = ctx(), p = c.prof[partyKey] || c.prof[c.id(partyName)];
      return p && p.status === "Blocked" ? (p.supplier || partyName) + " is blocked in Suppliers (SRM)" + (p.blockReason ? ": " + p.blockReason : "") + ". Unblock the supplier profile before ordering from them." : "";
    },
    status: function (partyKey) { var p = ctx().prof[partyKey]; return p ? p.status || "Approved" : ""; },
    norm: norm
  };

  /* ================================================================ ASN */
  function asnReceived(a) {
    if (a.receivedAt) return true;
    if (MAXDB.all("grn").some(function (g) { return g.asn && g.asn === a.name; })) return true;
    if (MAXDB.all("grnbills").some(function (b) { return b.asn && b.asn === a.name && b.status !== "rejected"; })) return true;
    return A.docs("pr").some(function (p) { return p.docstatus === 1 && p.asn === a.name; });
  }
  function poOptions(d) {
    var k = d && d.supplierKey, opts = [];
    if (!k) return [["", "— choose the supplier first —"]];
    A.docs("po").forEach(function (p) {
      if (p.docstatus !== 1 || p.party !== k) return;
      var pend = A.sum(p.lines || [], function (l) { return Math.max(0, num(l.qty) - num(l.received)); });
      if (pend > 0 || (d && d.po === p.name)) opts.push(["erp:" + p.name, p.name + " · " + p.date + (p.schedule ? " · needed " + p.schedule : "")]);
    });
    var seen = {};
    vmsOpen().forEach(function (l) { if (l.key === k && !seen[l.po]) { seen[l.po] = 1; opts.push(["vms:" + l.po, l.po + " · " + l.date + " (VMS)"]); } });
    return [["", opts.length ? "— choose —" : "No open orders for this supplier"]].concat(opts);
  }
  function loadPoLines(d) {
    d.lines = []; var ref = String(d.poRef || ""), src = ref.split(":")[0], po = ref.slice(src.length + 1);
    d.po = po; d.poSrc = src;
    if (src === "erp") {
      var p = A.getDoc("po", po); if (!p) return;
      (p.lines || []).forEach(function (l, i) {
        var pend = r3(num(l.qty) - num(l.received) - asnShipped(po, i, d.name)); if (pend <= 0) return;
        d.lines.push({ idx: i, code: l.code, item: l.name || A.nameOf(l.code), uom: l.uom || "", pending: pend, qty: pend, rate: num(l.rate) });
      });
    } else if (src === "vms") {
      vmsOpen().filter(function (l) { return l.po === po && l.key === d.supplierKey; }).forEach(function (l, i) {
        d.lines.push({ idx: i, code: "", item: l.item, uom: l.uom, pending: l.pend, qty: l.pend, rate: l.rate });
      });
    }
  }
  function asnToken() {
    var b = new Uint8Array(18); (window.crypto || window.msCrypto).getRandomValues(b);
    return btoa(String.fromCharCode.apply(null, b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  async function asnLink(d) {   // printable page; the share token is made the first time (older ASNs)
    var cur = S.get("srm_asn", d._id) || d;
    if (!cur.pubToken) {
      if (!A.canAdd(MOD)) { window.open("asn.html?n=" + encodeURIComponent(d.name), "_blank", "noopener"); return ""; }
      cur = Object.assign({}, cur, { pubToken: asnToken() }); await S.save([{ path: "srm_asn/" + d._id, data: cur }]);
    }
    return location.origin + location.pathname.replace(/[^/]*$/, "") + "asn.html?t=" + encodeURIComponent(cur.pubToken);
  }
  function asnMakePR(d) {
    var po = A.getDoc("po", d.po); if (!po) throw new Error("Purchase order " + d.po + " was not found.");
    var pr = A.newDoc("pr"); A.setParty(pr, A.suppliers()[po.party]); pr.against = po.name; pr.asn = d.name;
    pr.remarks = "ASN " + d.name + " · supplier invoice " + (d.invNo || "") + (d.vehicle ? " · vehicle " + d.vehicle : "");
    d.lines.forEach(function (l) {
      var pl = po.lines[l.idx]; if (!pl || !(num(l.qty) > 0)) return;
      var nl = A.lineFor("pr", pl.code, num(l.qty), pl.rate), me = { dt: "po", name: po.name, idx: l.idx };
      nl.root = me; nl.src = me; pr.lines.push(nl);
    });
    A.openNew("pr", pr);
  }
  S.asnMakePR = asnMakePR;
  /* a purchase order's pending lines, ready to send as a shipping notice */
  S.asnFromPo = function (poName) {
    var po = A.getDoc("po", poName); if (!po) throw new Error("Purchase order " + poName + " was not found.");
    var d = { supplier: po.partyName, supplierKey: po.party, supplierGstin: po.gstin || "", poRef: "erp:" + po.name };
    loadPoLines(d);
    if (!d.lines.length) { A.toast("Everything on " + po.name + " is already received or on a shipping notice."); return; }
    S.openNew("srm_asn", d);
  };
  S.doctype({
    key: "srm_asn", coll: "srm_asn", mod: MOD, label: "Advance Shipping Notice", plural: "ASN (Shipping Notices)", series: "srm_asn", prefix: "ASN", submitLabel: "Dispatched",
    intro: "The supplier's dispatch, before it reaches the gate: against which PO, their invoice, vehicle and when it should arrive. Stores sees what is coming; when it arrives, make the Purchase Receipt (GRN) from the ASN with one click.",
    note: "Pick the supplier, then one of their open purchase orders — the pending lines fill in. Change “Shipping now” to what is on the truck.",
    fields: [
      { k: "supplier", label: "Supplier", type: "supplier", req: true, redraw: true, onChange: function (d) { S.partyField("supplier", d, "supplier"); if (!d.supplierKey) { var k = ctx().id(d.supplier); if (ctx().prof[k]) d.supplierKey = k; } d.poRef = ""; d.po = ""; d.lines = []; } },
      { k: "poRef", label: "Purchase order", type: "select", opts: function () { return poOptions(S.state.form); }, redraw: true, max: 420, onChange: function (d) { loadPoLines(d); } },
      { k: "invNo", label: "Supplier invoice no.", req: true, max: 220 },
      { k: "invDate", label: "Invoice date", type: "date", def: A.today, max: 180 },
      { k: "eta", label: "Expected arrival", type: "date", def: function () { return A.addDays(A.today(), 2); }, max: 180 },
      { k: "vehicle", label: "Vehicle no. (transportation ID)", max: 200 }, { k: "transporter", label: "Means of transport / transporter", max: 260 }, { k: "lr", label: "LR / bill of lading no.", max: 200 },
      { k: "ewb", label: "E-way bill / road permit no.", max: 220 }, { k: "pkgs", label: "No. of packages", max: 160 },
      { k: "invAmt", label: "Vendor invoice amount ₹ (with GST)", type: "number", max: 220 },
      { k: "remarks", label: "Remarks", type: "textarea", wide: true }
    ],
    lines: { title: "On this dispatch", add: false, empty: "Choose a purchase order to see its pending lines.",
      cols: [
        { k: "_i", label: "Item", type: "show", html: function (l) { return esc((l.code ? l.code + " " : "") + (l.item || "")); } },
        { k: "_u", label: "UOM", type: "show", html: function (l) { return esc(l.uom || ""); } },
        { k: "_p", label: "Pending on PO", type: "show", num: true, html: function (l) { return qf(l.pending); } },
        { k: "qty", label: "Shipping now", type: "number", num: true },
        { k: "_v", label: "Value", type: "show", num: true, html: function (l) { return money(num(l.qty) * num(l.rate)); } }
      ] },
    listCols: [{ label: "ASN", get: function (d) { return d.name; } }, { label: "Supplier", get: function (d) { return d.supplier; } }, { label: "PO", get: function (d) { return d.po || ""; } },
      { label: "Invoice", get: function (d) { return d.invNo || ""; } }, { label: "Arrives", get: function (d) { return d.eta || ""; } },
      { label: "Value", num: true, get: function (d) { return money(A.sum(d.lines || [], function (l) { return num(l.qty) * num(l.rate); })); } }],
    status: function (d) {
      if (!d.docstatus) return "Draft";
      if (asnReceived(d)) return "Received";
      return d.eta && d.eta < A.today() ? "Overdue" : "In transit";
    },
    validate: function (d, submit) {
      var e = [];
      if (!S.partyField("supplier", d, "supplier")) { var k = ctx().id(d.supplier); if (ctx().prof[k]) d.supplierKey = k; else e.push("Choose the supplier from the list."); }
      if (!d.po) e.push("Choose the purchase order.");
      var any = false;
      (d.lines || []).forEach(function (l, i) {
        if (num(l.qty) < 0) e.push("Row " + (i + 1) + ": quantity cannot be negative.");
        if (num(l.qty) > num(l.pending) + 1e-9) e.push("Row " + (i + 1) + ": shipping " + qf(l.qty) + " is more than the " + qf(l.pending) + " pending on the PO.");
        if (num(l.qty) > 0) any = true;
      });
      if (submit && !any) e.push("Ship at least one line.");
      if (submit && MAXDB.all("srm_asn").some(function (a) { return a.docstatus === 1 && a.supplierKey === d.supplierKey && String(a.invNo).trim().toUpperCase() === String(d.invNo).trim().toUpperCase() && a.name !== d.name; }))
        e.push("Invoice " + d.invNo + " of this supplier is already on another ASN.");
      if (submit) d.lines = d.lines.filter(function (l) { return num(l.qty) > 0; });
      return e;
    },
    actions: function (d) {
      var open = d.docstatus === 1 && !asnReceived(d);
      return [
        { label: "Make Purchase Receipt (GRN)", cls: "", show: open && d.poSrc === "erp" && A.canAdd("maxerp"), run: function () { asnMakePR(d); } },
        { label: "Mark received", show: open && (d.poSrc !== "erp" || !A.canAdd("maxerp")), run: async function () {
          if (!(await A.ask("Mark " + d.name + " as received? (Receive the material in Kitting 360 GRN as usual.)", { ok: "Mark received" }))) return;
          var cur = S.get("srm_asn", d._id); cur.receivedAt = A.today(); cur.receivedBy = A.operator();
          await S.save([{ path: "srm_asn/" + d._id, data: cur }]); A.toast(d.name + " received"); A.rerender();
        } },
        { label: "🖨 Print / Download ASN", show: d.docstatus === 1, run: async function () { var t = await asnLink(d); if (t) window.open(t, "_blank", "noopener"); } },
        { label: "🔗 Link for supplier", show: d.docstatus === 1, run: async function () {
          var t = await asnLink(d); if (!t) return;
          try { await navigator.clipboard.writeText(t); } catch (e) {}
          var wa = "https://wa.me/?text=" + encodeURIComponent("Dynamic Engineers — ASN " + d.name + " (print it with the QR and send it with the material): " + t);
          await A.ask("Link copied. Send it to the supplier — they open it, print the ASN with its QR code and send it with the material. No login needed.\n\n" + t, { title: "Link for supplier", ok: "Close", noCancel: true });
          if (await A.ask("Open WhatsApp to send the link?", { title: "Send to supplier", ok: "Open WhatsApp" })) window.open(wa, "_blank", "noopener");
        } },
        { label: "📷 Receive in GRN", show: open && (A.canAdd("kit") || A.canAdd("maxerp")), run: function () { A.go("#/s/asn_in/" + encodeURIComponent(d.name)); } },
        { label: "Supplier 360", show: !!d.supplierKey, run: function () { A.go("#/s/srm_360/" + encodeURIComponent(d.supplierKey)); } }
      ];
    },
    onSubmit: function (d) { if (!d.pubToken) d.pubToken = asnToken(); },
    afterList: function () {
      var old = vms().asns || []; if (!old.length) return;
      var box = document.createElement("div"); box.className = "card";
      box.innerHTML = "<h2>From the old VMS form</h2><p class=\"hint\">Shipping notices suppliers sent through the Google form (imported " + esc(String(vms().at || "").slice(0, 10)) + ").</p>" +
        S.table([{ label: "ASN", get: function (r) { return r.asn; } }, { label: "Date", get: function (r) { return r.date; } }, { label: "Supplier", get: function (r) { return r.v; } },
          { label: "PO", get: function (r) { return r.po; } }, { label: "Item", get: function (r) { return r.item; } }, { label: "Qty", num: true, get: function (r) { return qf(r.qty) + " " + (r.unit || ""); } },
          { label: "Invoice", html: function (r) { return r.url ? '<a href="' + esc(r.url) + '" target="_blank" rel="noopener">copy</a>' : ""; } }], old.slice().reverse().slice(0, 100));
      A.view().appendChild(box);
    }
  });

  /* ================================================ RETURN TO SUPPLIER
     After an inspection rejects material: the return note that goes with it, and what the
     supplier owes — a replacement (the quantity is pending on the PO again) or a debit note. */
  function poOfQc(q) {
    var pr = A.getDoc("pr", q.grnRef) || A.docs("pr").filter(function (p) { return p.grnBill && p.grnBill === q.grnRef && p.docstatus === 1; })[0];
    var l = pr && (pr.lines || []).filter(function (x) { return x.code === q.sku && x.root && x.root.dt === "po"; })[0];
    return l ? { po: l.root.name, idx: l.root.idx, rate: num(l.rate) } : null;
  }
  S.returnFromQc = function (q) {
    var p = poOfQc(q), sup = A.findParty("supplier", q.vendor);
    S.openNew("srm_ret", { qcLot: q.name, grnRef: q.grnRef || "", supplier: sup ? sup.name : (q.vendor || ""), supplierKey: sup ? sup.key : "", po: p ? p.po : "", poIdx: p ? p.idx : "",
      sku: q.sku, qty: num(q.rejected), rate: p ? p.rate : A.valRate(q.sku), settle: "Replacement", date: A.today(), reason: q.remarks || "Rejected at incoming inspection " + q.name });
  };
  S.doctype({
    key: "srm_ret", coll: "srm_ret", mod: MOD, label: "Return to Supplier", plural: "Returns to Supplier", submitLabel: "Send back", noNew: true,
    idOf: function (d) { return "RTN-" + d.qcLot; },
    intro: "Material rejected at incoming inspection goes back to the supplier on a return note. Start from the inspection: “Return to the supplier”.",
    note: "Stock already came out when the inspection was submitted — this note does not move stock again. “Replacement” puts the quantity back as pending on the purchase order.",
    fields: [
      { k: "qcLot", label: "Inspection", type: "show", html: function (d) { return d && d.qcLot ? A.refLink(d.qcLot) : ""; } },
      { k: "po", label: "Purchase order", type: "show", html: function (d) { return d && d.po ? A.refLink(d.po) : "—"; } },
      { k: "supplier", label: "Supplier", type: "supplier", req: true },
      { k: "date", label: "Date", type: "date", req: true, max: 180 },
      { k: "_i", label: "Item", type: "show", html: function (d) { return esc((d.sku || "") + " " + A.nameOf(d.sku || "")); } },
      { k: "qty", label: "Quantity going back", type: "number", req: true, max: 180 },
      { k: "rate", label: "Rate ₹", type: "number", max: 160 },
      { k: "settle", label: "Supplier to", type: "select", req: true, opts: ["Replacement", "Debit note"], max: 220 },
      { k: "vehicle", label: "Vehicle / transporter", max: 260 },
      { k: "reason", label: "Reason", type: "textarea", wide: true, req: true }
    ],
    listCols: [{ label: "Return", get: function (d) { return d.name; } }, { label: "Supplier", get: function (d) { return d.supplier; } }, { label: "Item", get: function (d) { return d.sku; } },
      { label: "Qty", num: true, get: function (d) { return qf(d.qty); } }, { label: "Settle by", get: function (d) { return d.settle; } }, { label: "Value", num: true, get: function (d) { return money(num(d.qty) * num(d.rate)); } }],
    status: function (d) { return !d.docstatus ? "Draft" : d.settle === "Debit note" ? "Debit note due" : "Replacement due"; },
    validate: function (d, submit) {
      var e = [], q = S.get("qc_lot", d.qcLot);
      if (!q || q.docstatus !== 1) e.push("Inspection " + d.qcLot + " is not submitted.");
      if (!S.partyField("supplier", d, "supplier")) e.push("Choose the supplier from the list.");
      if (!(num(d.qty) > 0)) e.push("Quantity must be more than zero.");
      if (q && num(d.qty) > num(q.rejected) + 1e-9) e.push("Only " + qf(q.rejected) + " was rejected on " + q.name + ".");
      if (submit && d.settle === "Replacement" && d.po && !A.canAdd("maxerp")) e.push("A replacement re-opens the quantity on " + d.po + " — ask someone with Sales, Buying & Accounts rights to send this, or choose Debit note.");
      return e;
    },
    onSubmit: function (d, ops) { reopen(d, ops, -1); },
    onCancel: function (d, ops) { reopen(d, ops, +1); },
    print: function (d) {
      return "<p><b>Returnable material — rejected at incoming inspection</b><br>To: <b>" + esc(d.supplier) + "</b>" + (d.supplierGstin ? " · GSTIN " + esc(d.supplierGstin) : "") + "<br>Against PO " + esc(d.po || "—") + " · inspection " + esc(d.qcLot) + (d.vehicle ? " · " + esc(d.vehicle) : "") + "</p>" +
        '<table data-a4-items border="1" cellpadding="5" style="width:100%;border-collapse:collapse"><tr><th>Item</th><th>Qty</th><th>Rate</th><th>Value</th></tr><tr><td>' + esc(d.sku + " " + A.nameOf(d.sku)) + "</td><td>" + qf(d.qty) + "</td><td>" + money(d.rate) + "</td><td>" + money(num(d.qty) * num(d.rate)) + "</td></tr></table>" +
        "<p>Reason: " + esc(d.reason || "") + "<br>Please send a <b>" + esc(String(d.settle || "").toLowerCase()) + "</b>.</p>";
    }
  });
  function reopen(d, ops, sign) {                 // a replacement makes the quantity pending again on the PO
    if (d.settle !== "Replacement" || !d.po || d.poIdx === "" || d.poIdx == null || !A.canAdd("maxerp")) return;
    var po = A.getDoc("po", d.po); if (!po || !po.lines[d.poIdx]) return;
    po = JSON.parse(JSON.stringify(po)); var l = po.lines[d.poIdx];
    l.received = Math.max(0, r3(num(l.received) + sign * num(d.qty)));
    ops.push({ path: "erp_po/" + po.name, data: po });
  }

  /* ========================================================== DASHBOARD */
  function kpi(n, k, href, cls) { return '<div class="kpi ' + (cls || "") + '" onclick="location.hash=\'' + href + '\'"><div class="n">' + n + '</div><div class="k">' + esc(k) + "</div></div>"; }
  S.page("srm_home", MOD, function () {
    A.setTitle("Supplier Dashboard");
    var c = ctx(), t = A.today(), open = openLines(), late = open.filter(function (l) { return l.due && l.due < t; });
    var openVal = A.sum(open, function (l) { return l.pend * l.rate; });
    var asns = MAXDB.all("srm_asn").filter(function (a) { return a.docstatus === 1 && !asnReceived(a); });
    var since90 = A.addDays(t, -90), rej = rejections(since90);
    var pay = payables(), payOut = 0, payOver = 0; Object.keys(pay).forEach(function (k) { payOut += pay[k].out; payOver += pay[k].over; });
    var R = ratings(monthsBack(12)), rated = Object.keys(R).map(function (k) { return R[k]; }).filter(function (x) { return x.score != null; }).sort(function (a, b) { return b.score - a.score; });
    var profs = Object.keys(c.prof).map(function (k) { return c.prof[k]; });
    var blockedOpen = profs.filter(function (p) { return p.status === "Blocked" && open.some(function (l) { return l.key === p.key; }); });
    var certs = profs.filter(function (p) { return p.certTo && S.dueState(p.certTo, 45) !== "OK"; });
    var audits = profs.filter(function (p) { return p.nextAudit && S.dueState(p.nextAudit, 15) !== "OK"; });
    var sync = vms().at || iqc().at;
    A.view().innerHTML =
      (sync ? "" : '<div class="note">Start by importing your VMS and IQC sheets (<a href="#/s/srm_import">📥 Import VMS / IQC</a>): it brings in all vendors, open PO lines, past rates and the inspection history used for the ratings.</div>') +
      '<div class="grid kpis" style="margin-bottom:14px">' +
      kpi(profs.filter(function (p) { return p.status !== "Blocked"; }).length, "Active suppliers", "#/s/srm_sup") +
      kpi(open.length, "Open PO lines", "#/s/srm_pending") +
      kpi(money(openVal).replace(/\.\d\d$/, ""), "Open order value", "#/s/srm_pending") +
      kpi(late.length, "Deliveries overdue", "#/s/srm_pending/late", late.length ? "bad" : "ok") +
      kpi(asns.length, "ASNs in transit", "#/s/srm_asn", asns.length ? "warn" : "") +
      kpi(rej.length, "Lots rejected (90 days)", "#/s/srm_reject", rej.length ? "bad" : "ok") +
      kpi(money(payOut).replace(/\.\d\d$/, ""), "Payable to suppliers", "#/s/srm_pay") +
      kpi(money(payOver).replace(/\.\d\d$/, ""), "Payments overdue", "#/s/srm_pay", payOver > 0 ? "bad" : "ok") +
      "</div>" +
      ((blockedOpen.length || certs.length || audits.length) ? '<div class="card"><h2>Needs attention</h2><div class="flow">' +
        blockedOpen.map(function (p) { return "<span>⛔ " + supLink(p.key, p.supplier) + " is <b>blocked</b> but still has open orders</span>"; }).join("") +
        certs.map(function (p) { return "<span>📜 " + supLink(p.key, p.supplier) + " certificate " + (p.certTo < t ? "<b>expired</b> " : "expires ") + esc(p.certTo) + "</span>"; }).join("") +
        audits.map(function (p) { return "<span>🔍 " + supLink(p.key, p.supplier) + " audit due " + esc(p.nextAudit) + "</span>"; }).join("") +
        "</div></div>" : "") +
      '<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr))">' +
      '<div class="card"><h2>Best rated (12 months)</h2>' + rateTable(rated.slice(0, 8)) + "</div>" +
      '<div class="card"><h2>Lowest rated (12 months)</h2>' + rateTable(rated.slice(-8).reverse()) + "</div></div>" +
      '<div class="card"><h2>Most overdue deliveries</h2>' + pendTable(late.sort(function (a, b) { return a.due.localeCompare(b.due); }).slice(0, 10)) + '<p><a href="#/s/srm_pending/late">All overdue →</a></p></div>' +
      (sync ? '<p class="hint">VMS data imported ' + esc(String(vms().at || "—").slice(0, 16).replace("T", " ")) + " · IQC data imported " + esc(String(iqc().at || "—").slice(0, 16).replace("T", " ")) + ' · <a href="#/s/srm_import">import again</a></p>' : "");
    S.wireRows(A.view());
  }, "Supplier Dashboard");
  function rateTable(rows) {
    return S.table([{ label: "Supplier", html: function (x) { return supLink(x.key, x.name); } }, { label: "Score", num: true, get: function (x) { return Math.round(x.score); } }, { label: "Grade", html: function (x) { return gradePill(x.grade); } }],
      rows, { empty: "No ratings yet — import the IQC register or inspect lots in LabQC." });
  }

  /* ===================================================== PENDING ORDERS */
  function pendTable(rows, withAct) {
    var t = A.today();
    return S.table([
      { label: "PO", html: function (l) { return l.src === "erp" ? '<a href="#/form/po/' + encodeURIComponent(l.po) + '">' + esc(l.po) + "</a>" : esc(l.po) + ' <span class="mutedc">VMS</span>'; } },
      { label: "Supplier", html: function (l) { return supLink(l.key, l.vendor); } },
      { label: "Item", get: function (l) { return (l.code ? l.code + " " : "") + l.item; } },
      { label: "Ordered", num: true, get: function (l) { return qf(l.qty); } },
      { label: "Received", num: true, get: function (l) { return qf(l.recv); } },
      { label: "In transit", num: true, get: function (l) { return l.transit ? qf(l.transit) : ""; } },
      { label: "Pending", num: true, html: function (l) { return "<b>" + qf(l.pend) + "</b> " + esc(l.uom); } },
      { label: "Due", html: function (l) { var d = l.due ? A.daysBetween(l.due, t) : 0; return esc(l.due || "") + (l.dueEst ? '<span class="mutedc"> est.</span>' : "") + (d > 0 ? ' <span class="pill bad">' + d + "d late</span>" : ""); } },
      { label: "Value", num: true, get: function (l) { return money(l.pend * l.rate); } }
    ].concat(withAct ? [{ label: "Remind", html: function (l) { return remindLinks(l); } }] : []), rows, { empty: "Nothing pending." });
  }
  function remindLinks(l) {
    var ct = contactOf(l.key), msg = "Dear " + l.vendor + ", reminder from Dynamic Engineers: PO " + l.po + " — " + l.item + ", pending " + qf(l.pend) + " " + (l.uom || "") + (l.due ? ", due " + l.due : "") + ". Please confirm the dispatch date and share the ASN. Thank you.";
    return (ct.phone ? '<a target="_blank" rel="noopener" href="https://wa.me/91' + ct.phone + "?text=" + encodeURIComponent(msg) + '">WhatsApp</a> ' : "") +
      (ct.email ? '<a href="mailto:' + esc(ct.email) + "?subject=" + encodeURIComponent("Pending PO " + l.po) + "&body=" + encodeURIComponent(msg) + '">Email</a>' : "") ||
      '<span class="mutedc">no contact</span>';
  }
  S.page("srm_pending", MOD, function (rest) {
    A.setTitle("Pending Orders");
    var all = openLines();
    A.view().innerHTML = '<div class="card"><h2>Pending purchase orders</h2><p class="hint">Every open line of a submitted MAX ERP purchase order and of the imported VMS sheet. VMS lines have no Required-By date, so they are due 15 days after the PO (est.). Remind the supplier on WhatsApp or by email from the line.</p>' +
      '<div class="row" style="flex-wrap:wrap"><div class="fld"><label>Search</label><input id="pq" placeholder="Supplier, PO or item"></div>' +
      '<div class="fld" style="max-width:200px"><label>Show</label><select id="pf"><option value="">All open lines</option><option value="late"' + (rest[0] === "late" ? " selected" : "") + '>Overdue only</option><option value="erp">MAX ERP orders</option><option value="vms">VMS orders</option></select></div>' +
      '<div class="fld" style="max-width:160px"><label>&nbsp;</label><button class="btn ghost" id="pcsv">Download CSV</button></div></div><div id="plist"></div></div>';
    function rows() {
      var q = $("#pq").value.trim().toLowerCase(), f = $("#pf").value, t = A.today();
      return all.filter(function (l) { return (!f || (f === "late" ? l.due && l.due < t : l.src === f)) && (!q || (l.po + " " + l.vendor + " " + l.item + " " + l.code).toLowerCase().indexOf(q) >= 0); })
        .sort(function (a, b) { return String(a.due || "9").localeCompare(String(b.due || "9")); });
    }
    function draw() { var r = rows(); $("#plist").innerHTML = '<p class="hint">' + r.length + " lines · " + money(A.sum(r, function (l) { return l.pend * l.rate; })) + "</p>" + pendTable(r.slice(0, 500), true) + (r.length > 500 ? '<p class="hint">First 500 shown — narrow the search or download the CSV.</p>' : ""); }
    $("#pq").oninput = draw; $("#pf").onchange = draw;
    $("#pcsv").onclick = function () { S.csv("pending-orders.csv", [["Source", "PO", "PO date", "Supplier", "Item code", "Item", "UOM", "Ordered", "Received", "In transit", "Pending", "Due", "Rate", "Pending value"]].concat(rows().map(function (l) { return [l.src.toUpperCase(), l.po, l.date, l.vendor, l.code, l.item, l.uom, l.qty, l.recv, l.transit || 0, l.pend, l.due, l.rate, r2(l.pend * l.rate)]; }))); };
    draw();
  }, "Pending Orders");

  /* ===================================================== LOT REJECTIONS */
  function rejections(since) {
    var c = ctx(), out = [];
    MAXDB.all("qc_lot").forEach(function (q) {
      if (q.docstatus !== 1 || (q.date || "") < since || !(q.decision === "Rejected" || /deviation/i.test(q.decision || ""))) return;
      out.push({ src: "LabQC", date: q.date, ref: q.name, link: S.link("qc_lot", q._id), key: c.id(q.vendor), vendor: q.vendor, item: (q.sku || "") + " " + A.nameOf(q.sku || ""), qty: num(q.recvQty), rej: num(q.rejected), st: q.decision, inv: q.grnRef || "", rm: q.remarks || "" });
    });
    (iqc().fails || []).forEach(function (f) {
      if ((f.d || "") < since) return;
      out.push({ src: "IQC", date: f.d, ref: f.id || "", key: c.id(f.v), vendor: f.v, item: f.item, qty: num(f.qty), rej: "", st: /fail/i.test(f.st) ? "Rejected" : "Accepted with deviation", inv: f.inv || "", rm: f.rm || "" });
    });
    return out.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
  }
  S.page("srm_reject", MOD, function () {
    A.setTitle("Lot Rejections");
    A.view().innerHTML = '<div class="card"><h2>Lots rejected or accepted under deviation</h2><p class="hint">From LabQC incoming inspections in MAX ERP and the imported IQC register. Each one counts against the supplier’s quality rating.</p>' +
      '<div class="row" style="flex-wrap:wrap"><div class="fld"><label>Search</label><input id="rq" placeholder="Supplier, item, invoice"></div><div class="fld" style="max-width:180px"><label>Period</label><select id="rp"><option value="30">Last 30 days</option><option value="90" selected>Last 90 days</option><option value="365">Last 12 months</option><option value="3650">Everything</option></select></div>' +
      '<div class="fld" style="max-width:180px"><label>Decision</label><select id="rs"><option value="">Both</option><option>Rejected</option><option>Accepted with deviation</option></select></div><div class="fld" style="max-width:160px"><label>&nbsp;</label><button class="btn ghost" id="rcsv">Download CSV</button></div></div><div id="rlist"></div></div>';
    function rows() {
      var q = $("#rq").value.trim().toLowerCase(), s = $("#rs").value;
      return rejections(A.addDays(A.today(), -num($("#rp").value))).filter(function (r) { return (!s || r.st === s) && (!q || (r.vendor + " " + r.item + " " + r.inv + " " + r.ref).toLowerCase().indexOf(q) >= 0); });
    }
    function draw() {
      var r = rows(), by = {}; r.forEach(function (x) { by[x.key] = by[x.key] || { key: x.key, v: x.vendor, n: 0, rej: 0 }; by[x.key].n++; if (x.st === "Rejected") by[x.key].rej++; });
      var top = Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 10);
      $("#rlist").innerHTML = (top.length ? '<div class="flow" style="margin-bottom:10px">' + top.map(function (x) { return "<span>" + supLink(x.key, x.v) + " · <b>" + x.rej + "</b> rejected, " + (x.n - x.rej) + " deviation</span>"; }).join("") + "</div>" : "") +
        S.table([{ label: "Date", get: function (x) { return x.date; } }, { label: "Lot", html: function (x) { return x.link ? '<a href="' + x.link + '">' + esc(x.ref) + "</a>" : esc(x.ref) + ' <span class="mutedc">' + x.src + "</span>"; } },
          { label: "Supplier", html: function (x) { return supLink(x.key, x.vendor); } }, { label: "Item", get: function (x) { return x.item; } }, { label: "Invoice / GRN", get: function (x) { return x.inv; } },
          { label: "Qty", num: true, get: function (x) { return qf(x.qty); } }, { label: "Decision", html: function (x) { return S.pill(x.st); } }, { label: "Remarks", get: function (x) { return x.rm; } }], r.slice(0, 500), { empty: "No rejected lots in this period." });
    }
    ["#rq", "#rp", "#rs"].forEach(function (s) { $(s)[s === "#rq" ? "oninput" : "onchange"] = draw; });
    $("#rcsv").onclick = function () { S.csv("lot-rejections.csv", [["Date", "Source", "Lot", "Supplier", "Item", "Invoice/GRN", "Qty", "Decision", "Remarks"]].concat(rows().map(function (x) { return [x.date, x.src, x.ref, x.vendor, x.item, x.inv, x.qty, x.st, x.rm]; }))); };
    draw();
  }, "Lot Rejections");

  /* =========================================================== PAYMENTS */
  S.page("srm_pay", MOD, function () {
    A.setTitle("Supplier Payments");
    var P = payables(), rows = Object.keys(P).map(function (k) { return P[k]; }).filter(function (x) { return x.out > 0.005; }).sort(function (a, b) { return b.over - a.over || b.out - a.out; });
    var c = ctx();
    A.view().innerHTML = '<div class="card"><h2>What we owe suppliers</h2><p class="hint">From submitted MAX ERP purchase invoices and the payments allocated to them. Pay from <a href="#/list/pay">Accounts → Payment Entry</a>.</p>' +
      S.table([{ label: "Supplier", html: function (x) { return supLink(x.key, c.name(x.key, A.partyName("supplier", x.key))); } }, { label: "Invoices", num: true, get: function (x) { return x.n; } },
        { label: "Outstanding", num: true, get: function (x) { return money(x.out); } }, { label: "Overdue", num: true, html: function (x) { return x.over > 0 ? '<b style="color:var(--bad)">' + money(x.over) + "</b>" : ""; } },
        { label: "Oldest overdue", num: true, get: function (x) { return x.oldest ? x.oldest + " days" : ""; } }, { label: "Next due", get: function (x) { return x.next || ""; } }],
        rows, { empty: "Nothing outstanding to suppliers.", foot: rows.length ? '<tr><td><b>Total</b></td><td></td><td class="num"><b>' + money(A.sum(rows, function (x) { return x.out; })) + '</b></td><td class="num"><b>' + money(A.sum(rows, function (x) { return x.over; })) + "</b></td><td></td><td></td></tr>" : "" }) + "</div>";
  }, "Supplier Payments");

  /* ============================================================= RATING */
  S.page("srm_rating", MOD, function () {
    A.setTitle("Vendor Rating");
    A.view().innerHTML = '<div class="card"><h2>Vendor rating</h2><p class="hint"><b>Quality 40%</b> — lots passed (deviation counts half) in LabQC and the IQC register · <b>Delivery 30%</b> — receipts on or before the PO’s Required-By date (2 days’ grace) · <b>Price 20%</b> — lowest rate for the same item ÷ this supplier’s rate · <b>Service 10%</b> — score on the supplier profile. A part with no data is left out and the rest re-weighted. Grade A ≥ 90, B ≥ 75, C ≥ 60, else D.</p>' +
      '<div class="row" style="flex-wrap:wrap"><div class="fld"><label>Search</label><input id="tq"></div><div class="fld" style="max-width:180px"><label>Period</label><select id="tp"><option value="3">Last 3 months</option><option value="6">Last 6 months</option><option value="12" selected>Last 12 months</option><option value="24">Last 24 months</option></select></div>' +
      '<div class="fld" style="max-width:180px"><label>Grade</label><select id="tg"><option value="">All rated</option><option>A</option><option>B</option><option>C</option><option>D</option><option value="—">Not rated</option></select></div><div class="fld" style="max-width:160px"><label>&nbsp;</label><button class="btn ghost" id="tcsv">Download CSV</button></div></div><div id="tlist"></div></div>';
    function rows() {
      var R = ratings(monthsBack(num($("#tp").value))), q = $("#tq").value.trim().toLowerCase(), g = $("#tg").value;
      return Object.keys(R).map(function (k) { return R[k]; }).filter(function (x) { return (g ? x.grade === g : x.grade !== "—") && (!q || String(x.name).toLowerCase().indexOf(q) >= 0); })
        .sort(function (a, b) { return (b.score == null ? -1 : b.score) - (a.score == null ? -1 : a.score) || String(a.name).localeCompare(String(b.name)); });
    }
    function draw() {
      var r = rows();
      $("#tlist").innerHTML = S.table([{ label: "Supplier", html: function (x) { return supLink(x.key, x.name); } }, { label: "Quality", num: true, html: function (x) { return pct(x.quality) + (x.lots ? ' <span class="mutedc">' + x.lots + " lots</span>" : ""); } },
        { label: "Delivery", num: true, html: function (x) { return pct(x.delivery) + (x.dlv ? ' <span class="mutedc">' + x.dlv + "</span>" : ""); } }, { label: "Price", num: true, html: function (x) { return pct(x.price); } },
        { label: "Service", num: true, html: function (x) { return pct(x.service); } }, { label: "Score", num: true, html: function (x) { return x.score == null ? "" : "<b>" + Math.round(x.score) + "</b>"; } },
        { label: "Grade", html: function (x) { return gradePill(x.grade); } }, { label: "Approval", html: function (x) { var p = profileOf(x.key); return p ? S.pill(p.status || "Approved") : '<span class="mutedc">no profile</span>'; } }], r.slice(0, 600), { empty: "No supplier matches." });
    }
    ["#tq", "#tp", "#tg"].forEach(function (s) { $(s)[s === "#tq" ? "oninput" : "onchange"] = draw; });
    $("#tcsv").onclick = function () { S.csv("vendor-rating.csv", [["Supplier", "Quality %", "Lots", "Delivery %", "Receipts", "Price %", "Service %", "Score", "Grade"]].concat(rows().map(function (x) { function p(v) { return v == null ? "" : Math.round(v); } return [x.name, p(x.quality), x.lots, p(x.delivery), x.dlv, p(x.price), p(x.service), x.score == null ? "" : Math.round(x.score), x.grade]; }))); };
    draw();
  }, "Vendor Rating");

  /* ======================================================= SUPPLIER 360 */
  S.page("srm_360", MOD, function (rest) {
    var key = decodeURIComponent(rest[0] || ""), c = ctx(), p = c.prof[key], s = c.sup[key] || {}, name = c.name(key);
    if (!key) { A.go("#/s/srm_sup"); return; }
    A.setTitle(name);
    var t = A.today(), R = ratings(monthsBack(12))[key] || {}, open = openLines().filter(function (l) { return l.key === key; });
    var asns = S.recs("srm_asn").filter(function (a) { return a.supplierKey === key && a.docstatus !== 2; });
    var prs = A.docs("pr").filter(function (d) { return d.party === key && d.docstatus === 1; }).slice(0, 15);
    var grns = MAXDB.all("grn").filter(function (g) { return c.id(g.vendor, g.gst) === key; }).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); }).slice(0, 15);
    var rej = rejections(A.addDays(t, -365)).filter(function (r) { return r.key === key; });
    var inv = A.docs("pinv").filter(function (d) { return d.party === key && d.docstatus === 1 && A.outstanding("pinv", d) > 0.005; });
    var I = iqc(), iq = null; Object.keys(I.vendors || {}).forEach(function (n) { if (c.id(I.vendors[n].n) === key) { iq = iq || { m: {} }; Object.keys(I.vendors[n].m).forEach(function (m) { var a = I.vendors[n].m[m], b = iq.m[m] = iq.m[m] || [0, 0, 0, 0]; for (var i = 0; i < 4; i++) b[i] += num(a[i]); }); } });
    var sp = null; Object.keys((price().spend) || {}).forEach(function (n) { var x = price().spend[n]; if (c.id(x[3] || n) === key) { sp = sp || [0, 0, ""]; sp[0] += num(x[0]); sp[1] += num(x[1]); if ((x[2] || "") > sp[2]) sp[2] = x[2]; } });
    var ct = contactOf(key), st = p ? p.status || "Approved" : "";
    A.view().innerHTML = '<div class="card"><div class="docbar"><a class="btn sm ghost" href="#/s/srm_sup">←</a><h2>' + esc(name) + "</h2>" + (st ? S.pill(st) : '<span class="pill muted">No profile</span>') + " " + gradePill(R.grade || "—") +
      '<div style="flex:1"></div><div class="actions">' +
      (A.canAdd(MOD) ? (p ? '<a class="btn ghost" href="' + S.link("srm_sup", A.keyId(key)) + '">Edit profile</a>' : '<button class="btn ghost" id="mkProf">Create profile</button>') + '<button class="btn" id="mkAsn">New ASN</button>' : "") +
      (ct.phone ? '<a class="btn ghost" target="_blank" rel="noopener" href="https://wa.me/91' + ct.phone + '">WhatsApp</a>' : "") + (ct.email ? '<a class="btn ghost" href="mailto:' + esc(ct.email) + '">Email</a>' : "") + "</div></div>" +
      (st === "Blocked" ? '<div class="note" style="background:var(--bad-bg,#fde8e8)">⛔ Blocked' + (p.blockReason ? ": " + esc(p.blockReason) : "") + ". New purchase orders to this supplier cannot be submitted.</div>" : "") +
      '<div class="flow"><span>GSTIN <b>' + esc((p && p.gstin) || s.gstin || (key.indexOf("N:") ? key : "—")) + "</b></span>" + (p && p.category ? "<span>" + esc(p.category) + "</span>" : "") +
      ((p && p.contact) ? "<span>👤 " + esc(p.contact) + "</span>" : "") + (ct.phone ? "<span>📱 " + esc(ct.phone) + "</span>" : "") + (ct.email ? "<span>✉️ " + esc(ct.email) + "</span>" : "") +
      ((p && p.terms) || s.paymentDays ? "<span>Pays in " + esc((p && p.terms) || s.paymentDays) + " days</span>" : "") + (p && p.certTo ? "<span>Certificate until " + esc(p.certTo) + "</span>" : "") +
      (p && p.nextAudit ? "<span>Next audit " + esc(p.nextAudit) + "</span>" : "") + (sp ? "<span>VMS history: " + sp[0] + " PO lines · " + money(sp[1]).replace(/\.\d\d$/, "") + " · last " + esc(sp[2]) + "</span>" : "") + "</div></div>" +
      '<div class="grid kpis" style="margin-bottom:14px">' +
      kpi(R.score == null ? "—" : Math.round(R.score), "Rating (12 months)", "#/s/srm_rating") + kpi(pct(R.quality), "Quality", "#/s/srm_reject") + kpi(pct(R.delivery), "On-time delivery", "#/s/srm_pending") +
      kpi(pct(R.price), "Price competitiveness", "#/s/srm_rating") + kpi(open.length, "Open PO lines", "#/s/srm_pending") +
      kpi(money(A.sum(inv, function (d) { return A.outstanding("pinv", d); })).replace(/\.\d\d$/, ""), "Outstanding to pay", "#/s/srm_pay") + "</div>" +
      '<div class="card"><h2>Open orders</h2>' + pendTable(open, true) + "</div>" +
      '<div class="card"><h2>Shipping notices</h2>' + S.table([{ label: "ASN", html: function (a) { return '<a href="' + S.link("srm_asn", a._id) + '">' + esc(a.name) + "</a>"; } }, { label: "PO", get: function (a) { return a.po || ""; } },
        { label: "Invoice", get: function (a) { return a.invNo || ""; } }, { label: "Arrives", get: function (a) { return a.eta || ""; } }, { label: "", html: function (a) { return S.pill(S.statusOf(S.types.srm_asn, a)); } }], asns.slice(0, 15), { empty: "No ASNs yet." }) + "</div>" +
      '<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(340px,1fr))">' +
      '<div class="card"><h2>Recent receipts</h2>' + S.table([{ label: "Receipt", html: function (r) { return r.pr ? '<a href="#/form/pr/' + encodeURIComponent(r.pr) + '">' + esc(r.pr) + "</a>" : esc(r.ref); } }, { label: "Date", get: function (r) { return r.date; } }, { label: "What", get: function (r) { return r.what; } }],
        prs.map(function (d) { return { pr: d.name, date: d.date, what: (d.lines || []).length + " lines · " + money(d.net || 0) }; }).concat(grns.map(function (g) { return { ref: "GRN " + (g.billId || ""), date: g.date || "", what: (g.sku || "") + " " + (g.name || A.nameOf(g.sku || "")) + " × " + qf(g.qty) }; })).slice(0, 20), { empty: "No receipts yet." }) + "</div>" +
      '<div class="card"><h2>Inspection history</h2>' + (iq ? S.table([{ label: "Month", get: function (m) { return m; } }, { label: "Lots", num: true, get: function (m) { return iq.m[m][0]; } }, { label: "Pass", num: true, get: function (m) { return iq.m[m][1]; } },
        { label: "Fail", num: true, html: function (m) { return iq.m[m][2] ? '<b style="color:var(--bad)">' + iq.m[m][2] + "</b>" : "0"; } }, { label: "Deviation", num: true, get: function (m) { return iq.m[m][3]; } }], Object.keys(iq.m).sort().reverse().slice(0, 12)) : '<p class="hint">No IQC register lots under this name. If the IQC register spells it differently, add that spelling under “Other names” on the profile.</p>') +
      (rej.length ? "<h3>Rejected / deviation in the last 12 months</h3>" + S.table([{ label: "Date", get: function (r) { return r.date; } }, { label: "Item", get: function (r) { return r.item; } }, { label: "Decision", html: function (r) { return S.pill(r.st); } }, { label: "Remarks", get: function (r) { return r.rm; } }], rej.slice(0, 15)) : "") + "</div></div>" +
      '<div class="card"><h2>Unpaid invoices</h2>' + S.table([{ label: "Invoice", html: function (d) { return '<a href="#/form/pinv/' + encodeURIComponent(d.name) + '">' + esc(d.name) + "</a>"; } }, { label: "Bill no.", get: function (d) { return d.billNo || ""; } },
        { label: "Due", html: function (d) { return esc(d.due || "") + (d.due && d.due < t ? ' <span class="pill bad">overdue</span>' : ""); } }, { label: "Outstanding", num: true, get: function (d) { return money(A.outstanding("pinv", d)); } }], inv, { empty: "Nothing outstanding." }) + "</div>";
    var b;
    if ((b = $("#mkAsn"))) b.onclick = function () { S.openNew("srm_asn", { supplier: name, supplierKey: key, supplierGstin: (p && p.gstin) || s.gstin || "" }); };
    if ((b = $("#mkProf"))) b.onclick = function () { S.openNew("srm_sup", { supplier: name, supplierKey: c.sup[key] ? key : "", key: key, gstin: s.gstin || cleanGst(key), phone: s.phone || "", email: s.email || "", address: s.address || "", terms: s.paymentDays || "" }); };
  }, "Supplier 360");

  /* ============================================================= IMPORT */
  function xDate(v) {
    if (v == null || v === "") return "";
    if (v instanceof Date) return isNaN(v) ? "" : new Date(v.getTime() - v.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    if (typeof v === "number" && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
    var s = String(v).trim(), m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/);
    if (m) { var y = m[3].length === 2 ? "20" + m[3] : m[3]; return y + "-" + ("0" + m[2]).slice(-2) + "-" + ("0" + m[1]).slice(-2); }
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[0] : "";
  }
  function sheetRows(wb, name) {
    var n = wb.SheetNames.filter(function (x) { return x.trim().toLowerCase() === name.toLowerCase(); })[0]; if (!n) return null;
    var a = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: "" }); if (!a.length) return [];
    var head = a[0].map(function (h) { return String(h || "").trim().toLowerCase(); });
    return a.slice(1).map(function (r) { var o = {}; head.forEach(function (h, i) { if (h && o[h] === undefined) o[h] = r[i]; }); return o; });
  }
  function col(o, names) { for (var i = 0; i < names.length; i++) { var k = Object.keys(o).filter(function (h) { return h.indexOf(names[i]) === 0; })[0]; if (k !== undefined && o[k] !== "") return o[k]; } return ""; }
  function str(v, n) { return String(v == null ? "" : v).trim().slice(0, n || 200); }

  // parse whatever sheets the files have; returns { vendors, vmsLines, poHist, asns, iqcLots }
  function parseBooks(books) {
    var out = { vendors: [], vmsLines: [], poHist: [], asns: [], iqcLots: [], sheets: [] };
    books.forEach(function (wb) {
      var r;
      if ((r = sheetRows(wb, "VENDOR"))) { out.sheets.push("VENDOR"); r.forEach(function (o) { var nm = str(col(o, ["name"])); if (nm) out.vendors.push({ name: nm, gst: cleanGst(col(o, ["gst"])), address: str(col(o, ["address"]), 400), phone: str(col(o, ["whatsapp"]), 80), land: str(col(o, ["lan"]), 80), terms: num(String(col(o, ["payment"])).replace(/[^\d.]/g, "")) || "", email: str(col(o, ["email"]), 300) }); }); }
      if ((r = sheetRows(wb, "vms"))) { out.sheets.push("vms"); r.forEach(function (o) { var po = str(col(o, ["p.o. number", "po number"]), 60); if (!po) return; out.vmsLines.push({ po: po, date: xDate(col(o, ["date"])), v: str(col(o, ["vendor name"])), item: str(col(o, ["item name"]), 300), qty: num(col(o, ["quantity"])), rate: num(col(o, ["rate"])), unit: str(col(o, ["unit"]), 20), recv: num(col(o, ["received qty"])), pend: num(col(o, ["pending qty"])), status: str(col(o, ["status"]), 40) }); }); }
      if ((r = sheetRows(wb, "PO"))) { out.sheets.push("PO"); r.forEach(function (o) { var po = str(col(o, ["p.o. number", "po number"]), 60); if (!po) return; out.poHist.push({ po: po, date: xDate(col(o, ["date"])), v: str(col(o, ["vendor name"])), item: str(col(o, ["item name"]), 300), qty: num(col(o, ["quantity"])), rate: num(col(o, ["rate"])), unit: str(col(o, ["unit"]), 20) }); }); }
      if ((r = sheetRows(wb, "Report"))) { out.sheets.push("Report"); r.forEach(function (o) { var asn = str(col(o, ["asn number"]), 40); if (!asn) return; out.asns.push({ asn: asn, date: xDate(col(o, ["timestamp"])), v: str(col(o, ["vendor name"])), po: str(col(o, ["po number"]), 60), item: str(col(o, ["item"]), 200), qty: num(col(o, ["delivery qty"])), unit: str(col(o, ["unit"]), 20), rate: num(col(o, ["rate"])), url: /^https:\/\//.test(str(col(o, ["url"]), 300)) ? str(col(o, ["url"]), 300) : "" }); }); }
      if ((r = sheetRows(wb, "DUMP"))) { out.sheets.push("DUMP"); r.forEach(function (o) { var v = str(col(o, ["vendor name"])), stt = str(col(o, ["status"]), 40).toUpperCase(); if (!v || !stt) return; out.iqcLots.push({ d: xDate(col(o, ["timestamp"])) || xDate(col(o, ["invoice date"])), inv: str(col(o, ["invoice number"]), 60), item: str(col(o, ["item name"]), 200), v: v, qty: num(col(o, ["total qty"])), st: /FAIL/.test(stt) ? "FAIL" : /DEV|DIV/.test(stt) ? "DEVIATION" : /PASS|OK|ACCEPT/.test(stt) ? "PASS" : "", rm: str(col(o, ["remarks"]), 160), id: str(col(o, ["iqc id"]), 30) }); }); }
    });
    out.iqcLots = out.iqcLots.filter(function (l) { return l.st && l.d; });
    return out;
  }
  function buildOps(P) {
    var ops = [], at = new Date().toISOString(), by = A.operator(), c = ctx(), added = 0, updated = 0, gstOf = {};
    P.vendors.forEach(function (v) { if (v.gst) gstOf[norm(v.name)] = v.gst; });
    function vid(name) { var n = norm(name); return gstOf[n] || c.alias[n] || ("N:" + n); }
    var seen = {};
    P.vendors.forEach(function (v) {
      var key = v.gst || vid(v.name); if (!norm(v.name) || seen[key]) return; seen[key] = 1;
      var id = A.keyId(key), old = S.get("srm_sup", id);
      if (old) {
        var u = Object.assign({}, old), ch = false;
        [["phone", v.phone], ["email", v.email], ["address", v.address], ["terms", v.terms], ["gstin", v.gst], ["landline", v.land]].forEach(function (f) { if (f[1] && !u[f[0]]) { u[f[0]] = f[1]; ch = true; } });
        if (ch) { u.updated = Date.now(); u.updatedBy = by; ops.push({ path: "srm_sup/" + id, data: u }); updated++; }
      } else {
        ops.push({ path: "srm_sup/" + id, data: { key: key, name: v.name, supplier: v.name, gstin: v.gst, address: v.address, phone: v.phone, landline: v.land, email: v.email, terms: v.terms, status: "Approved", source: "VMS", created: Date.now(), owner: by, updated: Date.now(), updatedBy: by, docstatus: 0 } });
        added++;
      }
    });
    function withGst(l) { var g = gstOf[norm(l.v)]; if (g) l.gst = g; return l; }
    if (P.sheets.indexOf("vms") >= 0 || P.asns.length) ops.push({ path: "srm_sync/vms", data: { at: at, by: by, lines: P.vmsLines.map(withGst), asns: P.asns.slice(-300) } });
    if (P.poHist.length || P.vmsLines.length) {
      var items = {}, spend = {};
      P.poHist.concat(P.vmsLines).forEach(function (l) {
        var vn = norm(l.v), it = norm(l.item); if (!vn || !it || !(l.rate > 0)) return;
        var s = spend[vn] = spend[vn] || [0, 0, "", l.v]; s[0]++; s[1] = r2(s[1] + l.qty * l.rate); if ((l.date || "") > s[2]) s[2] = l.date || "";
        var x = items[it] = items[it] || { n: l.item, u: l.unit, v: {} }, cur = x.v[vn];
        if (!cur || (l.date || "") >= (cur[1] || "")) x.v[vn] = [l.rate, l.date || "", (cur ? cur[2] : 0) + 1, l.v]; else cur[2]++;
      });
      Object.keys(items).forEach(function (k) { if (Object.keys(items[k].v).length < 2) delete items[k]; });
      ops.push({ path: "srm_sync/price", data: { at: at, by: by, items: items, spend: spend } });
    }
    if (P.iqcLots.length) {
      var V = {}, fails = [];
      P.iqcLots.forEach(function (l) {
        var n = norm(l.v), x = V[n] = V[n] || { n: l.v, m: {} }, m = l.d.slice(0, 7), a = x.m[m] = x.m[m] || [0, 0, 0, 0];
        a[0]++; a[l.st === "PASS" ? 1 : l.st === "FAIL" ? 2 : 3]++;
        if (l.st !== "PASS") fails.push({ d: l.d, id: l.id, inv: l.inv, item: l.item, v: l.v, qty: l.qty, st: l.st, rm: l.rm });
      });
      fails.sort(function (a, b) { return String(b.d).localeCompare(String(a.d)); });
      ops.push({ path: "srm_sync/iqc", data: { at: at, by: by, lots: P.iqcLots.length, vendors: V, fails: fails.slice(0, 2000) } });
    }
    return { ops: ops, added: added, updated: updated };
  }
  S.page("srm_import", MOD, function () {
    A.setTitle("Import VMS / IQC");
    if (!A.canAdd(MOD)) { A.view().innerHTML = A.errBox("Importing needs “add” on Suppliers (SRM)."); return; }
    A.view().innerHTML = '<div class="card"><h2>Import the VMS and IQC sheets</h2>' +
      '<p class="hint">In Google Sheets open the <b>VMS</b> sheet and the <b>IQC</b> register, <b>File → Download → Microsoft Excel (.xlsx)</b>, and choose both files here. Nothing is saved until you press Save.</p>' +
      '<ul class="hint"><li><b>VENDOR</b> tab → a supplier profile for every vendor (GSTIN, address, WhatsApp, email, payment terms). Existing profiles only get blanks filled.</li>' +
      "<li><b>vms</b> tab → open PO lines (Pending Orders, ASN). <b>PO</b> tab → past rates for the price rating. <b>Report</b> tab → the old ASNs.</li>" +
      "<li><b>DUMP</b> tab of the IQC register → passed / failed / deviation lots per supplier per month for the quality rating, and the failed-lot list.</li></ul>" +
      '<div class="row"><div class="fld"><label>Excel files</label><input type="file" id="imF" accept=".xlsx,.xls" multiple></div></div><div id="imOut"></div></div>';
    var P = null, B = null;
    $("#imF").onchange = async function () {
      var files = Array.prototype.slice.call(this.files || []); if (!files.length) return;
      $("#imOut").innerHTML = '<p class="hint">Reading…</p>';
      try {
        if (!window.XLSX) await new Promise(function (ok, no) {        // the same Excel reader Kitting 360 uses, loaded only when needed
          var sc = document.createElement("script"); sc.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
          sc.onload = ok; sc.onerror = function () { no(new Error("The Excel reader did not load — check the internet connection and try again.")); }; document.head.appendChild(sc);
        });
        var books = [];
        for (var i = 0; i < files.length; i++) books.push(XLSX.read(new Uint8Array(await files[i].arrayBuffer()), { type: "array", cellDates: true }));
        P = parseBooks(books);
        if (!P.sheets.length) throw new Error("None of the expected tabs (VENDOR, vms, PO, Report, DUMP) is in these files.");
        B = buildOps(P);
        var fails = P.iqcLots.filter(function (l) { return l.st !== "PASS"; }).length;
        $("#imOut").innerHTML = '<div class="note">Found tabs: <b>' + esc(P.sheets.join(", ")) + "</b></div>" +
          '<div class="grid kpis" style="margin:10px 0">' + kpi(P.vendors.length, "Vendors in VENDOR tab", "#/s/srm_import") + kpi(B.added, "New supplier profiles", "#/s/srm_import", "ok") + kpi(B.updated, "Profiles with blanks filled", "#/s/srm_import") +
          kpi(P.vmsLines.filter(function (l) { return l.pend > 0; }).length, "Open VMS PO lines", "#/s/srm_import") + kpi(P.poHist.length, "PO history lines", "#/s/srm_import") + kpi(P.asns.length, "Old ASNs", "#/s/srm_import") +
          kpi(P.iqcLots.length, "IQC lots", "#/s/srm_import") + kpi(fails, "Failed / deviation lots", "#/s/srm_import", fails ? "warn" : "") + "</div>" +
          (B.ops.length > 1000 ? A.errBox("Too much in one go (" + B.ops.length + " records). Import the files one at a time.") : '<button class="btn" id="imSave">Save ' + B.ops.length + " records</button>");
        var b = $("#imSave"); if (b) b.onclick = async function () {
          b.disabled = true; b.textContent = "Saving…";
          try { await S.save(B.ops); CTX = null; A.toast("Imported"); A.go("#/s/srm_home"); } catch (e) { b.disabled = false; b.textContent = "Save"; $("#imOut").insertAdjacentHTML("afterbegin", A.errBox(e.message || String(e))); }
        };
      } catch (e) { $("#imOut").innerHTML = A.errBox(e.message || String(e)); }
    };
  }, "Import VMS / IQC");

  /* for tests */
  window.MAXSRM._parse = parseBooks; window.MAXSRM._ratings = ratings; window.MAXSRM._ctx = function () { CTX = null; return ctx(); };
})();
