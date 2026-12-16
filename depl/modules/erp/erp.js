/* ============================================================================
   MAX ERP — ERPNext-style document flow, built on Kitting 360 as the master.

   Kitting 360 owns the master data and the stock:
     • Item master + BOMs      ../kitting360/data.json (components, models)
     • Live stock              inv/<sku>      (shared db, see ../shared/maxdb.js)
     • Material in / out logs  grn, grnbills, dispatch
     • Vendor master           vendors
     • Buffer max levels       maxlevel
   This module never keeps a second copy of any of those. A Purchase Receipt is
   posted AS a Kitting 360 GRN; a Delivery Note is posted AS a Kitting 360
   dispatch (BOM backflush). So both screens always show the same stock.

   On top of that it adds the ERPNext document chain (concepts only — no
   ERPNext code is used):
     Material Request → Purchase Order → Purchase Receipt → Purchase Invoice → Payment
     Sales Order → Delivery Note → Sales Invoice → Payment
     Work Order (kitting-checked against the BOM)
     Journal Entry, General Ledger with perpetual inventory, GST (CGST/SGST/IGST)
   ========================================================================== */
(function () {
"use strict";

/* ------------------------------------------------------------------ utils */
var $ = function (s, r) { return (r || document).querySelector(s); };
var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }
function r2(n) { return Math.round((num(n) + Number.EPSILON) * 100) / 100; }
function r3(n) { return Math.round((num(n) + Number.EPSILON) * 1000) / 1000; }
function money(n) { return "₹" + r2(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function qf(n) { return num(n).toLocaleString("en-IN", { maximumFractionDigits: 3 }); }
function today() { var d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); }
function addDays(ds, n) { var d = new Date(ds + "T12:00:00"); d.setDate(d.getDate() + n); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function daysBetween(a, b) { return Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 86400000); }
var _uidc = 0;
function uid() { _uidc = (_uidc + 1) % 1296; return Date.now().toString(36) + _uidc.toString(36).padStart(2, "0") + Math.random().toString(36).slice(2, 6); }
function toast(m) { var t = $("#toast"); t.textContent = m; t.classList.add("show"); clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove("show"); }, 2800); }
function invKey(sku) { return String(sku).replace(/[^A-Za-z0-9_-]/g, "_"); }        // identical to Kitting 360
function vendorDocId(key) { return String(key).replace(/[^A-Za-z0-9_-]/g, ""); }      // identical to Kitting 360
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function sum(a, f) { return a.reduce(function (s, x) { return s + num(f ? f(x) : x); }, 0); }
function operator() { return window.MAXUSER ? MAXUSER.name() : "operator"; }

/* --------------------------------------------- Kitting 360 master (read) */
var K = { comps: {}, models: [], modelMap: {}, meta: {} };
var C = {};                                  // memo, cleared on every db change
function memo(k, f) { if (!(k in C)) C[k] = f(); return C[k]; }

function fgMap() { try { return JSON.parse(localStorage.getItem("depl_fullkit_fgmap_v1") || "{}") || {}; } catch (e) { return {}; } }
/* IMS_ERP master: the fan code IS the IMS FG code, so an old browser-saved mapping no longer applies */
function fgOf(m) { return m ? String((K.meta.master === "ims_erp" ? m.fg : fgMap()[m.id] || m.fg) || "").trim() : ""; }
function liveStock() {
  return memo("live", function () { var m = {}; MAXDB.all("inv").forEach(function (d) { if (d.sku != null) m[d.sku] = num(d.qty); }); return m; });
}
/* same rule as Kitting 360: a live record overrides the IMS base figure */
function stockOf(sku) { var L = liveStock(); if (Object.prototype.hasOwnProperty.call(L, sku)) return L[sku]; var c = K.comps[sku]; return c ? num(c.stock) : 0; }
function maxOf(sku) {
  var o = memo("maxovr", function () {
    var m = {}; try { m = JSON.parse(localStorage.getItem("depl_maxovr_v1") || "{}") || {}; } catch (e) {}
    MAXDB.all("maxlevel").forEach(function (d) { if (d.sku != null) { if (num(d.max) > 0) m[d.sku] = num(d.max); else delete m[d.sku]; } });
    return m;
  });
  if (num(o[sku]) > 0) return num(o[sku]);
  return K.comps[sku] ? num(K.comps[sku].max) : 0;
}
/* valuation = last purchase rate seen on a GRN (Kitting 360 or ERP), else item rate override */
function valRates() {
  return memo("val", function () {
    var m = {};
    MAXDB.all("erp_item_rate").forEach(function (d) { if (d.sku) m[d.sku] = num(d.rate); });
    MAXDB.all("grn").filter(function (g) { return num(g.rate) > 0 && num(g.qty) > 0; })
      .sort(function (a, b) { return num(a.ts) - num(b.ts); })
      .forEach(function (g) { m[g.sku] = num(g.rate); });
    return m;
  });
}
function valRate(sku) { return num(valRates()[sku]); }
function nameOf(code) { var c = K.comps[code]; if (c) return c.name; var m = K.modelMap[code]; return m ? m.name : code; }
function uomOf(sku) { return K.comps[sku] ? K.comps[sku].uom : "Nos"; }
function bomCost(m) { return m ? r2(sum(m.bom, function (b) { return num(b.qty) * valRate(b.sku); })) : 0; }
function usage() { return memo("usage", function () { var u = {}; K.models.forEach(function (m) { var s = {}; m.bom.forEach(function (b) { if (!s[b.sku]) { s[b.sku] = 1; u[b.sku] = (u[b.sku] || 0) + 1; } }); }); return u; }); }
/* With the IMS_ERP master stock is counted in MAX ERP: zero is really out, only negative is a data error.
   With the earlier IMS master, zero/negative was IMS drift and not trusted. */
function countedStock() { return !!(K.meta && K.meta.master === "ims_erp"); }
function relStock(v) { return countedStock() ? v >= 0 : v > 0; }
function zoneOf(sku) {
  var st = stockOf(sku), mx = maxOf(sku);
  if (!relStock(st)) return { z: "bad", label: "DATA", p: null };
  if (st <= 0) return { z: "red", label: "OUT", p: 0 };
  if (!mx) return { z: "na", label: "—", p: null };
  var p = st / mx * 100;
  return { z: p < 33 ? "red" : p < 66 ? "yellow" : "green", label: (p < 33 ? "RED " : p < 66 ? "YEL " : "GRN ") + Math.round(p) + "%", p: p };
}
function zonePill(sku) { var z = zoneOf(sku); var c = { bad: "bad", red: "bad", yellow: "warn", green: "ok", na: "muted" }[z.z]; return '<span class="pill ' + c + '">' + esc(z.label) + "</span>"; }
function priceOf(modelId) { var p = MAXDB.getSync("erp_price/" + vendorDocId(modelId)); return p ? num(p.rate) : 0; }

/* Kitting engine — same rule as Kitting 360: only positive stock is trusted. */
function computeKit(model, qty) {
  var lines = model.bom.map(function (b) {
    var stock = stockOf(b.sku), req = num(b.qty) * qty, rel = relStock(stock);
    return { sku: b.sku, name: b.item, unit: b.unit || uomOf(b.sku), per: num(b.qty), required: req, stock: stock,
      short: Math.max(0, req - Math.max(stock, 0)), buildable: rel ? (num(b.qty) > 0 ? Math.floor(stock / num(b.qty) + 1e-9) : Infinity) : 0, reliable: rel };
  });
  var trusted = lines.filter(function (l) { return l.reliable; });
  var maxBuild = trusted.length ? Math.min.apply(null, trusted.map(function (l) { return l.buildable; })) : 0;
  if (!isFinite(maxBuild)) maxBuild = 0;
  return { lines: lines, maxBuild: maxBuild, ok: lines.every(function (l) { return l.short <= 0; }), shortCount: lines.filter(function (l) { return l.short > 0; }).length };
}

/* --------------------------------------------------------------- settings */
var SETTINGS_DEF = { company: "Dynamic Engineers Pvt. Ltd.", gstin: "", address: "28, Barrackpore Trunk Road, Kolkata - 700002", email: "", phone: "", poTerms: "", gstRate: 18, allowNegative: true, creditDays: 30 };
function settings() { return Object.assign({}, SETTINGS_DEF, MAXDB.getSync("erp_settings/main") || {}); }

/* ------------------------------------------------------- chart of accounts */
var COA = [
  ["Cash", "Asset"], ["Bank", "Asset"], ["Debtors", "Asset"], ["Stock In Hand", "Asset"],
  ["Input CGST", "Asset"], ["Input SGST", "Asset"], ["Input IGST", "Asset"],
  ["Creditors", "Liability"], ["Stock Received But Not Billed", "Liability"],
  ["Output CGST", "Liability"], ["Output SGST", "Liability"], ["Output IGST", "Liability"],
  ["Salary Payable", "Liability"], ["PF Payable", "Liability"], ["ESI Payable", "Liability"],
  ["Professional Tax Payable", "Liability"], ["TDS Payable", "Liability"], ["Other Salary Deductions", "Liability"],
  ["Capital", "Equity"],
  ["Sales", "Income"], ["Other Income", "Income"],
  ["Cost of Goods Sold", "Expense"], ["Stock Adjustment", "Expense"], ["Freight & Forwarding", "Expense"], ["Salaries & Wages", "Expense"], ["Employer PF & ESI", "Expense"], ["Indirect Expenses", "Expense"]
];
var ROOT = {}; COA.forEach(function (a) { ROOT[a[0]] = a[1]; });

/* ----------------------------------------------------------------- parties */
function suppliers() {
  return memo("sup", function () {
    var m = {};
    coreParties("is_vendor").forEach(function (p) { m[p.key] = p; });
    MAXDB.all("vendors").forEach(function (v) { if (!v || !(v.vendor || v.gst)) return; var k = String(v.key || v.gst || v.vendor).toUpperCase(); m[k] = Object.assign({}, m[k] || {}, { key: k, name: v.vendor || v.gst, gstin: v.gst || "", paymentDays: num(v.paymentDays) || (m[k] && m[k].paymentDays) || 0, fromK360: true }); });
    MAXDB.all("srm_sup").forEach(function (p) { if (p && p.key && p.supplier && !m[p.key]) m[p.key] = { key: p.key, name: p.supplier, gstin: p.gstin || "", paymentDays: num(p.terms), phone: p.phone || "", email: p.email || "", address: p.address || "", fromSrm: true }; });
    MAXDB.all("erp_supplier").forEach(function (s) { if (s.key) m[s.key] = Object.assign({}, m[s.key] || {}, s); });
    return m;
  });
}
function customers() { return memo("cus", function () { var m = {}; coreParties("is_customer").forEach(function (p) { m[p.key] = p; }); MAXDB.all("erp_customer").forEach(function (c) { if (c.key) m[c.key] = Object.assign({}, m[c.key] || {}, c); }); return m; }); }
/* The shared party master (core.parties: the Masters screen, Gate) — read-only here; an edit saved in
   MAX ERP is kept as its own record on top of it. Keyed by GSTIN, like MAX ERP's own parties. */
function coreParties(flag) {
  return MAXDB.all("core_party").filter(function (p) { return p && p[flag] && (p.gstin || p.code) && p.name; }).map(function (p) {
    var k = String(p.gstin || p.code).toUpperCase(), d = num(p.credit_days);
    return { key: k, name: p.name, gstin: p.gstin || "", paymentDays: d, creditDays: d, phone: p.phone || "", email: p.email || "", address: p.address || "", partyCode: p.code || "", fromCore: true };
  });
}
function partyList(type) { var m = type === "supplier" ? suppliers() : customers(); return Object.keys(m).map(function (k) { return m[k]; }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); }); }
function findParty(type, text) {
  var t = String(text || "").trim().toUpperCase(); if (!t) return null;
  var m = type === "supplier" ? suppliers() : customers();
  if (m[t]) return m[t];
  var hit = null; Object.keys(m).forEach(function (k) { if (String(m[k].name).toUpperCase() === t) hit = m[k]; });
  return hit;
}

/* --------------------------------------------------------------- doctypes */
var DT = {
  mr:   { label: "Material Request", coll: "erp_mr",   prefix: "MAT-MR",   party: null,       kind: "item", rate: false, tax: false, sched: "Required By" },
  po:   { label: "Purchase Order",   coll: "erp_po",   prefix: "PUR-ORD",  party: "supplier", kind: "item", rate: true,  tax: true,  sched: "Required By" },
  pr:   { label: "Purchase Receipt", coll: "erp_pr",   prefix: "MAT-PRE",  party: "supplier", kind: "item", rate: true,  tax: false },
  pinv: { label: "Purchase Invoice", coll: "erp_pinv", prefix: "ACC-PINV", party: "supplier", kind: "item", rate: true,  tax: true,  invoice: true },
  so:   { label: "Sales Order",      coll: "erp_so",   prefix: "SAL-ORD",  party: "customer", kind: "fg",   rate: true,  tax: true,  sched: "Delivery Date" },
  dn:   { label: "Delivery Note",    coll: "erp_dn",   prefix: "MAT-DN",   party: "customer", kind: "fg",   rate: true,  tax: false },
  sinv: { label: "Sales Invoice",    coll: "erp_sinv", prefix: "ACC-SINV", party: "customer", kind: "fg",   rate: true,  tax: true,  invoice: true },
  wo:   { label: "Work Order",       coll: "erp_wo",   prefix: "MFG-WO" },
  pay:  { label: "Payment Entry",    coll: "erp_pay",  prefix: "ACC-PAY" },
  je:   { label: "Journal Entry",    coll: "erp_je",   prefix: "ACC-JV" }
};
var TXN = ["mr", "po", "pr", "pinv", "so", "dn", "sinv"];
function docs(dt) { return memo("docs:" + dt, function () { return MAXDB.all(DT[dt].coll).sort(function (a, b) { return a.name < b.name ? 1 : -1; }); }); }
function getDoc(dt, name) { return MAXDB.getSync(DT[dt].coll + "/" + name); }
function docPath(dt, name) { return DT[dt].coll + "/" + name; }
function nextName(dt, ops) {
  var y = today().slice(0, 4), key = DT[dt].prefix + "-" + y;
  var pending = ops.filter(function (o) { return o.path === "erp_series/" + key; }).pop();
  var cur = pending ? pending.data : (MAXDB.getSync("erp_series/" + key) || { n: 0 });
  var n = num(cur.n) + 1;
  // never reuse a name, even if the counter was lost
  while (getDoc(dt, key + "-" + String(n).padStart(5, "0"))) n++;
  ops.push({ path: "erp_series/" + key, data: { n: n } });
  return key + "-" + String(n).padStart(5, "0");
}

function gstSplit(partyGstin, base, rate, side) {
  var tax = r2(base * num(rate) / 100); if (!tax) return [];
  var own = String(settings().gstin || "").slice(0, 2), pst = String(partyGstin || "").slice(0, 2);
  if (own && pst && own !== pst) return [{ account: side + " IGST", rate: num(rate), amount: tax }];
  var c = r2(tax / 2);
  return [{ account: side + " CGST", rate: num(rate) / 2, amount: c }, { account: side + " SGST", rate: num(rate) / 2, amount: r2(tax - c) }];
}
function calc(dt, d) {
  var D = DT[dt], net = 0;
  (d.lines || []).forEach(function (l) { l.qty = num(l.qty); l.rate = D.rate ? num(l.rate) : 0; l.amount = r2(l.qty * l.rate); net += l.amount; });
  d.net = r2(net);
  d.taxes = D.tax ? gstSplit(d.gstin, d.net, d.taxRate, D.party === "supplier" ? "Input" : "Output") : [];
  d.tax = r2(sum(d.taxes, function (t) { return t.amount; }));
  d.grand = r2(d.net + d.tax);
  return d;
}

/* ---------------------------------------------------------------- status */
function frac(lines, f) { var t = sum(lines, function (l) { return l.qty; }); if (!t) return 0; return sum(lines, function (l) { return Math.min(num(l.qty), num(l[f])); }) / t; }
function allocations() {
  return memo("alloc", function () {
    var m = {};
    docs("pay").filter(function (p) { return p.docstatus === 1; }).forEach(function (p) { (p.refs || []).forEach(function (r) { var k = r.dt + ":" + r.name; m[k] = r2((m[k] || 0) + num(r.allocated)); }); });
    return m;
  });
}
function outstanding(dt, d) { return r2(num(d.grand) - (allocations()[dt + ":" + d.name] || 0)); }
function statusOf(dt, d) {
  if (d.docstatus === 2) return "Cancelled";
  if (!d.docstatus) return "Draft";
  var a, b;
  switch (dt) {
    case "mr": a = frac(d.lines, "ordered"); return a >= 1 ? "Ordered" : a > 0 ? "Partially Ordered" : "Pending";
    case "po": a = frac(d.lines, "received"); b = frac(d.lines, "billed");
      return a >= 1 && b >= 1 ? "Completed" : a >= 1 ? "To Bill" : b >= 1 ? "To Receive" : "To Receive and Bill";
    case "so": a = frac(d.lines, "delivered"); b = frac(d.lines, "billed");
      return a >= 1 && b >= 1 ? "Completed" : a >= 1 ? "To Bill" : b >= 1 ? "To Deliver" : "To Deliver and Bill";
    case "pr": case "dn": return frac(d.lines, "billed") >= 1 ? "Completed" : "To Bill";
    case "pinv": case "sinv": a = outstanding(dt, d);
      if (a <= 0.005) return "Paid"; if (d.due && d.due < today()) return "Overdue"; return a < num(d.grand) - 0.005 ? "Partly Paid" : "Unpaid";
    case "wo": a = num(d.produced); return a >= num(d.qty) ? "Completed" : a > 0 ? "In Process" : "Not Started";
    default: return "Submitted";
  }
}
function statusPill(s) {
  var c = { Draft: "muted", Cancelled: "bad", Completed: "ok", Paid: "ok", Ordered: "ok", Submitted: "ok", Overdue: "bad", Unpaid: "warn",
    "Partly Paid": "warn", "Not Started": "warn", "In Process": "info", Pending: "warn" }[s] || "info";
  return '<span class="pill ' + c + '">' + esc(s) + "</span>";
}

/* --------------------------------------------------------- posting helpers */
function gle(ops, d, dt, account, debit, credit, party, partyType) {
  if (!r2(debit) && !r2(credit)) return;
  if (!ROOT[account]) throw new Error("Unknown account " + account);
  ops.push({ path: "erp_gl/" + uid(), data: { date: d.date, account: account, debit: r2(debit), credit: r2(credit), party: party || "", partyType: partyType || "",
    vtype: DT[dt].label, dt: dt, vno: d.name, remarks: d.remarks || "", ts: Date.now() } });
}
function cancelGL(ops, name) {
  MAXDB.all("erp_gl").forEach(function (g) { if (g.vno === name && !g.cancelled) { var c = Object.assign({}, g); delete c._id; c.cancelled = true; ops.push({ path: "erp_gl/" + g._id, data: c }); } });
}
/* stock deltas → Kitting 360 inv records; returns new quantities */
function stockOps(ops, deltas, allowNeg, why) {
  var ts = Date.now(), bad = [];
  Object.keys(deltas).forEach(function (sku) {
    var nq = r3(stockOf(sku) + deltas[sku]);
    if (!allowNeg && deltas[sku] < 0 && nq < 0) bad.push(sku + " " + nameOf(sku) + ": have " + qf(stockOf(sku)) + ", need " + qf(-deltas[sku]));
    ops.push({ path: "inv/" + invKey(sku), data: { sku: String(sku), qty: nq, ts: ts } });
  });
  if (bad.length) throw new Error((why || "Not enough stock") + " — " + bad.length + " component(s) would go negative:\n" + bad.slice(0, 12).join("\n") +
    (bad.length > 12 ? "\n…" : "") + "\n\nReceive the material first, or allow negative stock in Settings.");
}
/* Material in, written exactly as a Kitting 360 GRN so its logs and register show it */
function grnOps(ops, d, sign) {
  var sup = suppliers()[d.party] || {}, ts = Date.now(), by = operator(), deltas = {};
  d.lines.forEach(function (l) {
    deltas[l.code] = (deltas[l.code] || 0) + sign * num(l.qty);
    ops.push({ path: "grn/" + uid(), data: { billId: d.name + (sign < 0 ? "-CANCEL" : ""), date: today(), sku: l.code, name: l.name, qty: sign * num(l.qty), rate: num(l.rate),
      vendor: d.partyName || "", gst: d.gstin || "", paymentDays: num(sup.paymentDays), bill: d.billNo || d.name, invDate: d.billDate || d.date, by: by, ts: ts, source: "ERP " + DT[d.doctype].label } });
  });
  stockOps(ops, deltas, true);
  ops.push({ path: "grnbills/" + vendorDocId(d.name + (sign < 0 ? "-CANCEL" : "")), data: { billId: d.name + (sign < 0 ? "-CANCEL" : ""), vendor: d.partyName || "", gst: d.gstin || "",
    paymentDays: num(sup.paymentDays), bill: d.billNo || d.name, invDate: d.billDate || d.date, date: today(), by: by, ts: ts, image: "", lineCount: d.lines.length,
    lines: d.lines.map(function (l) { return { sku: l.code, name: l.name, qty: sign * num(l.qty), rate: num(l.rate) }; }),
    status: "verified", verifiedBy: "ERP", verifiedByName: by, verifiedTs: ts, source: "ERP " + DT[d.doctype].label } });
}
/* Material out, written exactly as a Kitting 360 dispatch: BOM backflush */
function dispatchOps(ops, d, sign) {
  var ts = Date.now(), by = operator(), deltas = {}, cost = 0;
  d.lines.forEach(function (l) {
    var m = K.modelMap[l.code]; if (!m) throw new Error("Row " + (l.idx + 1) + ": " + l.code + " has no BOM in Kitting 360");
    m.bom.forEach(function (b) { deltas[b.sku] = (deltas[b.sku] || 0) - sign * num(b.qty) * num(l.qty); });
    if (sign > 0) l.cost = r2(bomCost(m) * num(l.qty));
    cost += num(l.cost);
    ops.push({ path: "dispatch/" + uid(), data: { date: today(), fgId: m.id, fg: fgOf(m), fgName: m.name, qty: sign * num(l.qty), ref: d.name + (sign < 0 ? " (cancelled)" : ""), by: by, ts: ts, source: "ERP " + DT[d.doctype].label } });
  });
  stockOps(ops, deltas, sign < 0 || settings().allowNegative, "Kitting check failed");
  return r2(cost);
}
function dispatchCost(d) {
  var cost = 0;
  d.lines.forEach(function (l) { var m = K.modelMap[l.code]; if (!m) throw new Error("Row " + (l.idx + 1) + ": " + l.code + " has no BOM in Kitting 360"); l.cost = r2(bomCost(m) * num(l.qty)); cost += l.cost; });
  return r2(cost);
}
/* which earlier document lines a line consumes */
function refTargets(dt, l) {
  var t = [];
  if (dt === "po" && l.mr) t.push({ ref: l.mr, f: "ordered" });
  if (dt === "pr" && l.root) t.push({ ref: l.root, f: "received" });
  if (dt === "pinv") { if (l.root) t.push({ ref: l.root, f: "billed" }); if (l.src && l.src.dt === "pr") t.push({ ref: l.src, f: "billed" }); }
  if (dt === "dn" && l.root) t.push({ ref: l.root, f: "delivered" });
  if (dt === "sinv") { if (l.root) t.push({ ref: l.root, f: "billed" }); if (l.src && l.src.dt === "dn") t.push({ ref: l.src, f: "billed" }); }
  return t;
}
function counterOps(ops, dt, d, sign) {
  var touched = {};
  d.lines.forEach(function (l, i) {
    refTargets(dt, l).forEach(function (t) {
      var key = t.ref.dt + "/" + t.ref.name;
      var rd = touched[key] || (touched[key] = getDoc(t.ref.dt, t.ref.name));
      if (!rd) throw new Error("Row " + (i + 1) + ": " + t.ref.name + " no longer exists");
      if (sign > 0 && rd.docstatus !== 1) throw new Error("Row " + (i + 1) + ": " + t.ref.name + " is not submitted");
      var rl = rd.lines[t.ref.idx]; if (!rl) throw new Error("Row " + (i + 1) + ": line missing on " + t.ref.name);
      var nv = r3(num(rl[t.f]) + sign * num(l.qty));
      if (sign > 0 && nv > num(rl.qty) + 1e-6) throw new Error("Row " + (i + 1) + " (" + l.code + "): only " + qf(num(rl.qty) - num(rl[t.f])) + " left to be " + t.f + " on " + t.ref.name + ", you entered " + qf(l.qty));
      rl[t.f] = Math.max(0, nv);
    });
    // a purchase invoice that does not update stock may only bill what was received
    if (dt === "pinv" && !d.updateStock) {
      if (!l.root && !l.src) throw new Error("Row " + (i + 1) + ": a stand-alone Purchase Invoice must tick “Update Stock”");
      if (l.root && l.root.dt === "po" && !(l.src && l.src.dt === "pr")) {
        var po = touched["po/" + l.root.name]; var pl = po && po.lines[l.root.idx];
        if (sign > 0 && pl && num(pl.billed) > num(pl.received) + 1e-6) throw new Error("Row " + (i + 1) + " (" + l.code + "): billing more than received on " + l.root.name + ". Post the Purchase Receipt first, or tick “Update Stock”.");
      }
    }
  });
  Object.keys(touched).forEach(function (k) { var rd = touched[k]; rd.modified = Date.now(); ops.push({ path: docPath(rd.doctype, rd.name), data: rd }); });
}
/* submitted documents that point at this one */
function dependents(d) {
  var out = [];
  TXN.concat(["wo"]).forEach(function (dt) {
    docs(dt).forEach(function (x) {
      if (x.docstatus !== 1 || x.name === d.name) return;
      var hit = (x.lines || []).some(function (l) { return [l.mr, l.root, l.src].some(function (r) { return r && r.name === d.name; }); }) || x.so === d.name;
      if (hit) out.push(DT[dt].label + " " + x.name);
    });
  });
  docs("pay").forEach(function (p) { if (p.docstatus === 1 && (p.refs || []).some(function (r) { return r.name === d.name && num(r.allocated) > 0; })) out.push("Payment Entry " + p.name); });
  return out;
}

/* ------------------------------------------------- validate + submit/cancel */
function validateTxn(dt, d) {
  var D = DT[dt], err = [];
  if (D.party) { var p = (D.party === "supplier" ? suppliers() : customers())[d.party]; if (!p) err.push("Choose a " + D.party + " from the list (add one under " + (D.party === "supplier" ? "Buying → Suppliers" : "Selling → Customers") + ")."); }
  if (!d.date) err.push("Date is required.");
  if (!d.lines.length) err.push("Add at least one item.");
  d.lines.forEach(function (l, i) {
    var ok = D.kind === "fg" ? !!K.modelMap[l.code] : !!K.comps[l.code];
    if (!ok) err.push("Row " + (i + 1) + ": “" + (l.code || "") + "” is not a Kitting 360 " + (D.kind === "fg" ? "product (model)" : "item") + ".");
    if (!(num(l.qty) > 0)) err.push("Row " + (i + 1) + ": quantity must be more than zero.");
    if (D.rate && num(l.rate) < 0) err.push("Row " + (i + 1) + ": rate cannot be negative.");
  });
  if (D.tax && (num(d.taxRate) < 0 || num(d.taxRate) > 28)) err.push("GST rate must be between 0 and 28%.");
  if (err.length) throw new Error(err.join("\n"));
}
function submitOps(dt, d) {
  var ops = [], partyType = DT[dt].party === "supplier" ? "Supplier" : "Customer";
  counterOps(ops, dt, d, +1);
  if (dt === "pr") {
    if (!d.grnBill) grnOps(ops, d, +1);      // booked from a Kitting 360 GRN: stock went in there already
    gle(ops, d, dt, "Stock In Hand", d.net, 0); gle(ops, d, dt, "Stock Received But Not Billed", 0, d.net);
  } else if (dt === "pinv") {
    if (d.updateStock) grnOps(ops, d, +1);
    gle(ops, d, dt, d.updateStock ? "Stock In Hand" : "Stock Received But Not Billed", d.net, 0);
    d.taxes.forEach(function (t) { gle(ops, d, dt, t.account, t.amount, 0); });
    gle(ops, d, dt, "Creditors", 0, d.grand, d.party, partyType);
  } else if (dt === "dn" || (dt === "sinv" && d.updateStock)) {
    var cost = d.dispatchTs ? dispatchCost(d) : dispatchOps(ops, d, +1);   // booked from a Kitting 360 dispatch: stock went out there already
    d.cogs = cost;
    gle(ops, d, dt, "Cost of Goods Sold", cost, 0); gle(ops, d, dt, "Stock In Hand", 0, cost);
  }
  if (dt === "sinv") {
    gle(ops, d, dt, "Debtors", d.grand, 0, d.party, partyType);
    gle(ops, d, dt, "Sales", 0, d.net);
    d.taxes.forEach(function (t) { gle(ops, d, dt, t.account, 0, t.amount); });
  }
  return ops;
}
function cancelOps(dt, d) {
  var deps = dependents(d);
  if (deps.length) throw new Error("Cancel these first — they are linked to " + d.name + ":\n" + deps.join("\n"));
  var ops = [];
  counterOps(ops, dt, d, -1);
  if ((dt === "pr" && !d.grnBill) || (dt === "pinv" && d.updateStock)) {
    var neg = []; d.lines.forEach(function (l) { if (stockOf(l.code) - num(l.qty) < 0) neg.push(l.code); });
    if (neg.length && !settings().allowNegative) throw new Error("Cancelling would make stock negative for: " + neg.join(", ") + "\n(the material has already been used or dispatched)");
    grnOps(ops, d, -1);
  }
  if ((dt === "dn" && !d.dispatchTs) || (dt === "sinv" && d.updateStock)) dispatchOps(ops, d, -1);
  cancelGL(ops, d.name);
  return ops;
}

/* --------------------------------------------------------------- new docs */
function newDoc(dt) {
  var s = settings(), D = DT[dt];
  var d = { doctype: dt, name: "", docstatus: 0, date: today(), lines: [], remarks: "", taxRate: D.tax ? num(s.gstRate) : 0 };
  if (D.party) { d.party = ""; d.partyName = ""; d.gstin = ""; }
  if (D.sched) d.schedule = addDays(today(), 7);
  if (D.invoice) { d.due = addDays(today(), num(s.creditDays)); d.updateStock = false; }
  if (dt === "pinv") { d.billNo = ""; d.billDate = today(); }
  return d;
}
function setParty(d, p) {
  d.party = p ? p.key : ""; d.partyName = p ? p.name : ""; d.gstin = p ? (p.gstin || "") : "";
  if (p && DT[d.doctype].invoice) d.due = addDays(d.date || today(), num(p.paymentDays || p.creditDays) || num(settings().creditDays));
}
function lineFor(dt, code, qty, rate) {
  var D = DT[dt], l = { code: code, name: nameOf(code), uom: D.kind === "fg" ? "Nos" : uomOf(code), qty: r3(qty) };
  l.rate = D.rate ? (rate != null ? num(rate) : (D.kind === "fg" ? priceOf(code) : valRate(code))) : 0;
  return l;
}
var MAKE = {
  mr: [["po", "ordered", "mr"]],
  po: [["pr", "received", "root"], ["pinv", "billed", "root"]],
  pr: [["pinv", "billed", "src"]],
  so: [["dn", "delivered", "root"], ["sinv", "billed", "root"], ["wo", null, null]],
  dn: [["sinv", "billed", "src"]]
};
function makeFrom(fromDt, src, toDt) {
  if (toDt === "wo") return null;
  var spec = MAKE[fromDt].filter(function (x) { return x[0] === toDt; })[0];
  var d = newDoc(toDt);
  if (DT[toDt].party && src.party) setParty(d, (DT[toDt].party === "supplier" ? suppliers() : customers())[src.party]);
  if (DT[toDt].tax) d.taxRate = DT[fromDt].tax ? num(src.taxRate) : num(settings().gstRate);
  if (src.schedule && DT[toDt].sched) d.schedule = src.schedule;
  d.against = src.name;
  src.lines.forEach(function (l, i) {
    var rem = r3(num(l.qty) - num(l[spec[1]]));
    if (rem <= 0) return;
    var nl = lineFor(toDt, l.code, rem, DT[fromDt].rate ? l.rate : null);
    var me = { dt: fromDt, name: src.name, idx: i };
    if (spec[2] === "mr") nl.mr = me;
    else if (spec[2] === "root") { nl.root = me; nl.src = me; }
    else { nl.root = l.root || null; nl.src = me; }
    d.lines.push(nl);
  });
  return d;
}

/* ============================================================== RENDERING */
var VIEW = $("#view");
var FORM = null;                 // { dt, doc, dirty }
function setTitle(t) { $("#pageTitle").textContent = t; document.title = t + " — MAX ERP"; }
function go(h) { location.hash = h; }
function errBox(msg) { return '<div class="err">' + esc(msg) + "</div>"; }
function showErr(e) { var b = $("#formErr"); var m = e && e.message ? e.message : String(e); if (b) { b.innerHTML = errBox(m); b.scrollIntoView({ block: "nearest" }); } else ask(m, { ok: "OK", noCancel: true }); }
/* In-page dialog. Resolves true/false, or the typed text (null when cancelled) when opts.input is set.
   Used instead of confirm()/prompt()/alert(), which sandboxed pages ignore. */
function ask(msg, opts) {
  opts = opts || {};
  return new Promise(function (res) {
    var w = document.createElement("div");
    w.className = "dlg-back";
    w.innerHTML = '<div class="dlg" role="dialog" aria-modal="true"><div class="dlg-t"></div><p></p>' + (opts.input ? '<input id="dlgIn">' : "") +
      '<div class="actions" style="justify-content:flex-end;margin-top:14px">' + (opts.noCancel ? "" : '<button class="btn ghost" data-r="0">' + esc(opts.cancel || "Cancel") + "</button>") +
      '<button class="btn' + (opts.danger ? " bad" : "") + '" data-r="1">' + esc(opts.ok || "OK") + "</button></div></div>";
    w.querySelector("p").textContent = msg;
    w.querySelector(".dlg-t").textContent = opts.title || (opts.input ? "Enter a value" : opts.noCancel ? "Please note" : opts.danger ? "Are you sure?" : "Please confirm");
    var inp = w.querySelector("#dlgIn");
    if (inp) { inp.value = opts.value == null ? "" : String(opts.value); if (opts.type) inp.type = opts.type; }
    var done = function (yes) { document.removeEventListener("keydown", key); w.remove(); res(opts.input ? (yes ? inp.value : null) : !!yes); };
    var key = function (e) { if (e.key === "Escape") done(false); if (e.key === "Enter") done(true); };
    w.addEventListener("click", function (e) { var b = e.target.closest("[data-r]"); if (b) done(b.getAttribute("data-r") === "1"); else if (e.target === w && !opts.noCancel) done(false); });
    document.addEventListener("keydown", key);
    document.body.appendChild(w);
    (inp || w.querySelector('[data-r="1"]')).focus(); if (inp) inp.select();
  });
}
function datalists() {
  return memo("dl", function () {
    var items = Object.keys(K.comps).map(function (s) { return '<option value="' + esc(s) + '">' + esc(K.comps[s].name) + "</option>"; }).join("");
    var fgs = K.models.map(function (m) { return '<option value="' + esc(m.id) + '">' + esc(m.name) + "</option>"; }).join("");
    var sup = partyList("supplier").map(function (p) { return '<option value="' + esc(p.name) + '">' + esc(p.gstin || "") + "</option>"; }).join("");
    var cus = partyList("customer").map(function (p) { return '<option value="' + esc(p.name) + '">' + esc(p.gstin || "") + "</option>"; }).join("");
    return '<datalist id="dl-item">' + items + '</datalist><datalist id="dl-fg">' + fgs + '</datalist><datalist id="dl-supplier">' + sup + '</datalist><datalist id="dl-customer">' + cus + "</datalist>";
  });
}

/* One menu for the whole system. Entries starting "k/" are Kitting 360 screens,
   shown inside this page; Kitting 360 stays the master of items, BOMs and stock.
   Where both had the same job, one entry remains, and Kitting 360's screen wins. */
var NAV = [
  [null, "dashboard", "🏠 Dashboard", "*"], [null, "k/home", "📊 Kitting Dashboard"],
  ["Planning", "k/toc", "🎯 TOC — Assembly Drum"], ["Planning", "k/kit", "✅ Full Kitting"], ["Planning", "k/week", "📅 Week Plan"], ["Planning", "k/forecast", "📈 7-Day Forecast"],
  ["Planning", "kitting", "🧮 Sales Demand vs Kitting"], ["Planning", "list/wo", "🛠 Work Orders"], ["Planning", "list/mr", "📝 Material Requests"], ["Planning", "k/stop", "🛑 Line Stoppages"],
  ["Buying", "m/suppliers", "🏢 Suppliers"], ["Buying", "k/vendor", "📊 Vendor Analysis"], ["Buying", "r/po-plan", "🧠 Bulk PO from Kitting"], ["Buying", "list/po", "🧾 Purchase Orders"], ["Buying", "list/pr", "📥 Purchase Receipts"], ["Buying", "list/pinv", "💳 Purchase Invoices"],
  ["Selling", "m/customers", "🤝 Customers"], ["Selling", "list/so", "📑 Sales Orders"], ["Selling", "list/dn", "📤 Delivery Notes"], ["Selling", "list/sinv", "🧮 Sales Invoices"], ["Selling", "m/products", "🏷 Price List & BOM Cost"],
  ["Stock", "k/stock", "📦 Live Inventory"], ["Stock", "k/master", "📒 Item Master"], ["Stock", "k/bom", "🧩 BOM — Kitting view"], ["Stock", "k/grn", "📥 GRN — Direct Material In"], ["Stock", "k/dispatch", "📤 Dispatch — Direct Material Out"],
  ["Stock", "k/correct", "✏️ Stock Correction"], ["Stock", "r/stock-balance", "💰 Stock Valuation"], ["Stock", "r/stock-moves", "🔁 Stock Movements"], ["Stock", "r/ims-late", "⚠️ IMS After Cut-over"], ["Stock", "r/to-book", "🔗 To book on PO / SO"], ["Stock", "p/gate", "🚚 Gate — In / Out Passes", "gate"],
  ["Accounts", "list/pay", "💰 Payment Entries"], ["Accounts", "list/je", "📓 Journal Entries"], ["Accounts", "r/ar", "⬇ Receivables"], ["Accounts", "r/ap", "⬆ Payables"],
  ["Accounts", "r/gl", "📚 General Ledger"], ["Accounts", "r/tb", "⚖ Trial Balance"], ["Accounts", "r/pnl", "📈 Profit & Loss"], ["Accounts", "r/bs", "🏦 Balance Sheet"], ["Accounts", "r/registers", "🗂 Sales / Purchase Register"],
  ["Setup", "p/masters", "📚 Masters — Items, Parties, Machines", "core"], ["Setup", "k/data", "⚙️ Master Data / Sync"], ["Setup", "p/admin", "🛡️ Users & Permissions", "admin"],
  ["Setup", "connections", "🔗 Connections — HRMS & DomeBox"], ["Setup", "settings", "🏢 Company & Settings"],
  ["People & Tasks", "https://hrms.dynamicengineers.me", "👥 Manav — HRMS", "hr"], ["People & Tasks", "https://task.dynamicengineers.me", "✅ Kartavya — Tasks (DomeBox)", "acc"]
];
function canView(mod) {
  if (mod === "*") return true;              // the dashboard: everyone, built from their own modules
  if (!window.MAXDB || MAXDB.mode !== "database") return true;
  var me = MAXDB.me() || {}, p = me.perms;
  if (!p) return (mod || "maxerp") === "maxerp";
  return !!(p[mod || "maxerp"] && p[mod || "maxerp"].view);
}
function canAdd(mod) {
  if (!window.MAXDB || MAXDB.mode !== "database") return true;
  var me = MAXDB.me() || {}, p = me.perms;
  if (!p) return (mod || "maxerp") === "maxerp" && !!me.add;
  return !!(p[mod || "maxerp"] && p[mod || "maxerp"].add);
}
function canAdmin(mod) {
  if (!window.MAXDB || MAXDB.mode !== "database") return true;
  var me = MAXDB.me() || {}, p = me.perms;
  return !!(p && p[mod || "maxerp"] && p[mod || "maxerp"].admin);
}
function navShown(n) { return canView(n[3]) && (!/^p\//.test(n[1]) || (window.MAXDB && MAXDB.mode === "database")); }
function firstAllowed() { var n = NAV.filter(function (x) { return navShown(x) && !/^https:/.test(x[1]); })[0]; return n ? n[1] : null; }
/* The menu follows the flow of the plant (Theory of Constraints: the assembly drum sets the pace for all):
   Plan the drum -> Make -> Buy -> check Quality -> Stores -> Sell -> Accounts -> Documents -> Setup.
   Suite modules (SRM, Sampark, LabQC, Jobber, Tally, Doc, ISO, Badlav) join the section their work belongs to. */
var NAV_SECTIONS = [
  [null, ["dashboard", "k/home"]],
  ["Plan — Assembly Drum", ["k/toc", "k/week", "k/forecast", "kitting", "k/kit", "list/mr"]],
  ["Make — Assembly & Job Work", ["list/wo", "k/stop", "s/job_out", "s/job_in", "s/job_pend"]],
  ["Buy — Suppliers (SRM)", ["s/srm_home", "m/suppliers", "s/srm_sup", "k/vendor", "s/srm_rating", "r/po-plan", "list/po", "s/srm_pending", "s/srm_asn", "list/pr", "list/pinv", "s/srm_reject", "s/srm_pay", "s/srm_import"]],
  ["Quality — LabQC", ["s/qc_pend", "s/qc_lot", "s/qc_plan", "s/qc_test", "s/qc_vendor"]],
  ["Stores — Stock", ["k/stock", "s/asn_in", "k/grn", "k/dispatch", "r/to-book", "k/correct", "p/gate", "r/stock-balance", "r/stock-moves", "r/ims-late", "s/chg_corr"]],
  ["Sell — Customers & OEM", ["m/customers", "s/smp_sched", "list/so", "s/smp_plan", "list/dn", "list/sinv", "s/smp_adh", "s/smp_stmt", "m/products"]],
  ["Accounts", ["s/bomcost", "s/bomcost_rates", "list/pay", "list/je", "r/ar", "r/ap", "r/gl", "r/tb", "r/pnl", "r/bs", "r/registers", "s/tly_import", "s/tly_day", "s/tly_led", "s/tly_recon"]],
  ["Documents & Compliance", ["s/dcm_doc", "s/dcm_tc", "s/dcm_due", "s/iso_due", "s/iso_instr", "s/iso_lic", "s/chg_req"]],
  ["Setup & Masters", ["s/bom", "s/bom_items", "s/bom_hist", "k/master", "k/bom", "p/masters", "k/data", "p/admin", "connections", "settings"]],
  ["People & Tasks", []]
];
function navSorted() {
  var at = {}; NAV_SECTIONS.forEach(function (s, si) { s[1].forEach(function (r, ri) { at[r] = [si, ri]; }); });
  var secOf = {}; NAV_SECTIONS.forEach(function (s, si) { if (s[0]) secOf[s[0]] = si; });
  var rest = NAV_SECTIONS.length;
  return NAV.map(function (n, i) {
    var a = at[n[1]], si = a ? a[0] : (n[0] in secOf ? secOf[n[0]] : (n[0] == null ? 0 : rest)), ri = a ? a[1] : 1000 + i;
    return { n: n, si: si, ri: ri, sec: si < rest ? NAV_SECTIONS[si][0] : n[0] };
  }).sort(function (x, y) { return x.si - y.si || x.ri - y.ri; });
}
var NAV_OPEN = null;                             // the one menu section opened by a click (accordion); none on load
var NAV_ACTIVE = null;
function navNorm(t) { return String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
function renderNav(active) {
  if (active === undefined) active = NAV_ACTIVE;
  else { if (active !== NAV_ACTIVE && active && active !== "home") { var as = (navSorted().find(function (x) { return x.n[1] === active; }) || {}).sec; if (as) NAV_OPEN = as; } NAV_ACTIVE = active; }
  var qEl = document.getElementById("navQ"), q = navNorm(qEl ? qEl.value : "");
  var g = null, h = "", list = navSorted().filter(function (x) { return navShown(x.n); });
  if (q) list = list.filter(function (x) { var t = navNorm(x.n[2] + " " + (x.sec || "")); return q.split(" ").every(function (w) { return t.indexOf(w) >= 0; }); });
  if (q && !list.length) h = '<div class="navnone">No module matches “' + esc(qEl.value) + "”.</div>";
  list.forEach(function (x) {
    var n = x.n, closed = !q && x.sec && x.sec !== NAV_OPEN;
    if (x.sec !== g) { g = x.sec; if (g) h += '<div class="navgroup' + (q ? " navhit" : "") + (closed ? "" : " open") + '" data-sec="' + esc(g) + '" style="cursor:pointer" title="Click to show / hide">' + esc(g) + "</div>"; }
    var hid = closed ? " hidden" : "";
    if (/^https:/.test(n[1])) { h += '<a href="' + esc(n[1]) + '" target="_blank" rel="noopener"' + hid + '>' + esc(n[2]) + ' <span style="opacity:.6">↗</span></a>'; return; }
    h += '<a href="#/' + n[1] + '" class="' + (active === n[1] ? "active" : "") + '"' + hid + '>' + esc(n[2]) + "</a>";
  });
  var nav = document.getElementById("nav"); nav.innerHTML = h;
  if (qEl && !qEl._wired) {
    qEl._wired = true;
    qEl.oninput = function () { renderNav(); };
    qEl.onkeydown = function (e) {
      if (e.key === "Escape") { qEl.value = ""; renderNav(); qEl.blur(); }
      if (e.key === "Enter") { var a = document.querySelector("#nav a[href]"); if (a) { if (a.target === "_blank") window.open(a.href, "_blank", "noopener"); else location.hash = a.getAttribute("href"); qEl.value = ""; qEl.blur(); } }
    };
    document.addEventListener("keydown", function (e) { if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || "") && !document.activeElement.isContentEditable) { e.preventDefault(); qEl.focus(); } });
    var fb = document.getElementById("navFold");
    if (fb) fb.onclick = function () { NAV_OPEN = null; renderNav(); };
  }
  Array.prototype.forEach.call(nav.querySelectorAll(".navgroup[data-sec]"), function (el) {
    el.onclick = function () { var sec = el.getAttribute("data-sec"); NAV_OPEN = NAV_OPEN === sec ? null : sec; renderNav(active); };
  });
}

var SKIP_RENDER = false;
function render() {
  if (SKIP_RENDER) { SKIP_RENDER = false; return; }
  if (FORM && FORM.dirty) {
    var target = location.hash, f = FORM;
    SKIP_RENDER = true; history.back();
    ask("Discard unsaved changes to this " + DT[f.dt].label + "?", { ok: "Discard", danger: true }).then(function (yes) { if (yes) { f.dirty = false; location.hash = target; } });
    return;
  }
  if (window.MAXSUITE && MAXSUITE.isDirty()) {
    var target2 = location.hash;
    SKIP_RENDER = true; history.back();
    ask("Discard unsaved changes?", { ok: "Discard", danger: true }).then(function (yes) { if (yes) { MAXSUITE.clean(); location.hash = target2; } });
    return;
  }
  FORM = null;
  var h = (location.hash || "").replace(/^#\/?/, "") || "dashboard";
  var p = h.split("/").map(decodeURIComponent);
  if (p[0] === "p") { hideK360(); var pg = PORTAL[p[1]]; if (!pg || !canView(pg.mod)) { location.replace("#/" + (firstAllowed() || "dashboard")); return; }
    renderNav("p/" + p[1]); $("#sidebar").classList.remove("open"); FORM = null; showPortal(p[1], p.slice(2).join("/")); return; }
  hidePortal();
  if (p[0] === "password") { hideK360(); renderNav(""); $("#sidebar").classList.remove("open"); FORM = null; viewPassword(p[1] === "reset"); return; }
  if (p[0] === "k") { if (!canView("maxerp") && !canView("kit")) { location.replace("#/" + (firstAllowed() || "settings")); return; } renderNav("k/" + (p[1] || "home")); $("#sidebar").classList.remove("open"); FORM = null; showK360(p[1] || "home"); return; }
  hideK360();
  // MAX ERP's own screens need MAX ERP permission; suite pages check their own module
  if (p[0] !== "s" && p[0] !== "dashboard" && !canView("maxerp")) { location.replace("#/" + (firstAllowed() || "dashboard")); return; }
  var navKey = p[0] === "list" || p[0] === "new" || p[0] === "form" ? "list/" + p[1] : p[0] === "m" || p[0] === "r" || p[0] === "s" ? p[0] + "/" + p[1] : p[0];
  if (p[0] === "s" && window.MAXSUITE) navKey = MAXSUITE.navKey(p) || navKey;
  if (p[0] === "m" && p[1] === "bom") navKey = "m/products";
  renderNav(navKey);
  $("#sidebar").classList.remove("open");
  try {
    if (p[0] === "dashboard") viewDashboard();
    else if (p[0] === "kitting") viewKitting();
    else if (p[0] === "list" && DT[p[1]]) viewList(p[1]);
    else if (p[0] === "new" && DT[p[1]]) openForm(p[1], null, p[2], p[3]);
    else if (p[0] === "form" && DT[p[1]]) openForm(p[1], p[2]);
    else if (p[0] === "m" && p[1] === "suppliers") viewParties("supplier");
    else if (p[0] === "m" && p[1] === "customers") viewParties("customer");
    else if (p[0] === "m" && p[1] === "items") { location.replace("#/k/master"); return; }
    else if (p[0] === "m" && p[1] === "products") viewProducts();
    else if (p[0] === "m" && p[1] === "bom") viewBom(p[2]);
    else if (p[0] === "r" && REPORTS[p[1]]) REPORTS[p[1]]();
    else if (p[0] === "settings") viewSettings();
    else if (p[0] === "flow" && (p[1] === "g" || p[1] === "d") && p[2]) viewFlowRec(p[1], p[2]);
    else if (p[0] === "r" && p[1] === "to-book") viewToBook();
    else if (p[0] === "r" && p[1] === "po-plan") {
      if (PLAN) {                       // fresh numbers on every visit, the supplier choices kept
        var keep = PLAN.data ? PLAN.data.rows : []; PLAN.data = planCompute(PLAN.src);
        keep.forEach(function (o) { var r = PLAN.data.rows.filter(function (x) { return x.sku === o.sku; })[0]; if (r) r.alloc = o.alloc; });
      }
      viewPoPlan();
    }
    else if (p[0] === "connections") viewConnections();
    else if (p[0] === "s" && window.MAXSUITE && MAXSUITE.route(p)) { /* handled by a suite module */ }
    else { VIEW.innerHTML = '<div class="card">Not found. <a href="#/dashboard">Go to the dashboard</a></div>'; setTitle("Not found"); }
  } catch (e) { console.error(e); VIEW.innerHTML = errBox("Could not show this page: " + (e.message || e)); }
}

/* ------------------------------------------------------ Bulk PO from Kitting
   After the Kitting check, every item that is short — for open sales orders and/or below its buffer — is
   grouped under the supplier who delivers it, with that supplier's last price and the quantity still needed
   (less what is already on open POs). One PO per supplier, made in one go. A single PO without Kitting is
   still "New Purchase Order". */
var PLAN = null;
function buyHistory() {
  return memo("buyhist", function () {
    var h = {}, put = function (sku, r) { (h[sku] = h[sku] || []).push(r); }, cache = {};
    var who = function (gst, vendor) { var k = (gst || "") + "|" + (vendor || ""); if (!(k in cache)) cache[k] = supplierOfBill({ gst: gst, vendor: vendor }) || null; return cache[k]; };
    MAXDB.all("grn").forEach(function (g) {
      if (!(num(g.qty) > 0) || !g.sku) return; var p = who(g.gst, g.vendor);
      put(g.sku, { party: p ? p.key : "", vendor: p ? p.name : (g.vendor || ""), qty: num(g.qty), rate: num(g.rate), date: g.date || "", ts: num(g.ts), bill: g.bill || g.billId || "", invDate: g.invDate || "", src: "GRN" });
    });
    docs("po").forEach(function (po) { if (po.docstatus !== 1) return; po.lines.forEach(function (l) { put(l.code, { party: po.party, vendor: po.partyName, qty: 0, rate: num(l.rate), date: po.date, ts: num(po.modified), bill: "", po: po.name, src: "PO" }); }); });
    Object.keys(h).forEach(function (s) { h[s].sort(function (a, b) { return String(b.date).localeCompare(String(a.date)) || b.ts - a.ts; }); });
    return h;
  });
}
function lastFrom(sku, party) { return (buyHistory()[sku] || []).filter(function (r) { return r.party === party; })[0]; }
function onOrder(sku) {
  return sum(docs("po").filter(function (p) { return p.docstatus === 1; }), function (p) { return sum(p.lines.filter(function (l) { return l.code === sku; }), function (l) { return Math.max(0, num(l.qty) - num(l.received)); }); });
}
function inTransit() {                     // submitted ASNs not yet received, by item
  var S = window.MAXSUITE, t = S && S.types.srm_asn, out = {};
  if (!t || !canView("srm") && !canView("maxerp")) return out;
  S.recs("srm_asn").forEach(function (a) { if (a.docstatus !== 1 || !/In transit|Overdue/.test(S.statusOf(t, a))) return;
    (a.lines || []).forEach(function (l) { if (l.code && num(l.qty) > 0) (out[l.code] = out[l.code] || []).push({ asn: a.name, id: a._id, qty: num(l.qty), eta: a.eta || "", inv: a.invNo || "", supplier: a.supplier }); }); });
  return out;
}
function planCompute(src) {
  var dem = {}, buf = {}, req = {};
  if (src.so) { openSOLines().forEach(function (x) { var m = K.modelMap[x.l.code]; if (m) m.bom.forEach(function (b) { req[b.sku] = (req[b.sku] || 0) + num(b.qty) * x.pend; }); }); shortageFor(req).forEach(function (x) { dem[x.sku] = x.short; }); }
  if (src.buf) bufferNeeds().forEach(function (x) { buf[x.sku] = x.need; });
  var tr = inTransit(), rows = [], covered = 0;
  Object.keys(dem).concat(Object.keys(buf)).filter(function (s, i, a) { return a.indexOf(s) === i && K.comps[s]; }).forEach(function (sku) {
    var need = r3(Math.max(dem[sku] || 0, buf[sku] || 0)), oo = r3(onOrder(sku)), q = r3(Math.max(0, need - oo));
    if (q <= 0) { covered++; return; }
    rows.push({ sku: sku, need: need, dem: dem[sku] || 0, buf: buf[sku] || 0, onOrder: oo, transit: tr[sku] || [], toOrder: /^(Nos|Pcs|NOS|PCS)$/.test(uomOf(sku)) ? Math.ceil(q) : q, alloc: [] });
  });
  rows.sort(function (a, b) { return (b.dem ? 1 : 0) - (a.dem ? 1 : 0) || String(nameOf(a.sku)).localeCompare(String(nameOf(b.sku))); });
  return { rows: rows, covered: covered, at: Date.now() };
}
/* the suppliers who have supplied one item: how often, how much, last price — best first */
function vendorsFor(sku) {
  var by = {}, tr = inTransit()[sku] || [];
  (buyHistory()[sku] || []).forEach(function (h) {
    if (!h.party) return;
    var v = by[h.party] = by[h.party] || { party: h.party, name: h.vendor, times: 0, qty: 0, last: h, openPo: 0, asn: [] };
    v.times++; v.qty += num(h.qty);
  });
  docs("po").forEach(function (p) { if (p.docstatus !== 1 || !by[p.party]) return; p.lines.forEach(function (l) { if (l.code === sku) by[p.party].openPo += Math.max(0, num(l.qty) - num(l.received)); }); });
  tr.forEach(function (t) { Object.keys(by).forEach(function (k) { if (String(by[k].name).toUpperCase() === String(t.supplier).toUpperCase()) by[k].asn.push(t); }); });
  return Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return String(b.last.date).localeCompare(String(a.last.date)) || b.times - a.times; });
}
function viewPoPlan() {
  setTitle("Bulk PO from Kitting");
  if (!PLAN) PLAN = { src: { so: true, buf: true }, open: "", made: null };
  if (!PLAN.data) PLAN.data = planCompute(PLAN.src);
  var rows = PLAN.data.rows, sups = suppliers(), can = canAdd("maxerp");
  var allSup = Object.keys(sups).sort(function (a, b) { return String(sups[a].name).localeCompare(String(sups[b].name)); });
  var assigned = function (r) { return r3(sum(r.alloc, function (a) { return a.qty; })); };
  var blockOf = function (k) { return window.MAXSRM ? MAXSRM.poBlock(k, (sups[k] || {}).name) : ""; };
  /* POs to make: everything assigned, one PO per supplier */
  var bySup = {};
  rows.forEach(function (r) { r.alloc.forEach(function (a) { if (num(a.qty) > 0) (bySup[a.party] = bySup[a.party] || []).push({ r: r, a: a }); }); });
  var supKeys = Object.keys(bySup);
  var panel = function (r, i) {
    var vs = vendorsFor(r.sku), extra = r.alloc.filter(function (a) { return !vs.some(function (v) { return v.party === a.party; }); });
    var allocOf = function (k) { return r.alloc.filter(function (a) { return a.party === k; })[0]; };
    var vrow = function (k, v) {
      var a = allocOf(k), bl = blockOf(k), rate = a ? a.rate : v ? v.last.rate : valRate(r.sku);
      return "<tr" + (a && num(a.qty) > 0 ? ' class="vsel"' : "") + "><td><b>" + esc(v ? v.name : (sups[k] || {}).name || k) + "</b>" + (bl ? '<br><span class="pill bad">Blocked</span>' : "") + "</td>" +
        '<td class="num">' + (v ? v.times : "—") + '</td><td class="num">' + (v ? qf(v.qty) : "—") + "</td>" +
        '<td class="num">' + (v ? money(v.last.rate) : "—") + "</td><td>" + (v ? "<small>" + esc(v.last.date) + "<br>" + (v.last.po ? "PO " + esc(v.last.po) : "bill " + esc(v.last.bill || "—")) + "</small>" : '<small class="mutedc">first order</small>') + "</td>" +
        "<td>" + (v && (v.openPo || v.asn.length) ? "<small>" + (v.openPo ? "open PO " + qf(v.openPo) : "") + v.asn.map(function (t) { return "<br>ASN " + esc(t.asn) + " " + qf(t.qty); }).join("") + "</small>" : '<small class="mutedc">—</small>') + "</td>" +
        '<td class="num"><input type="number" min="0" step="any" data-aq="' + i + "|" + esc(k) + '" value="' + (a ? esc(a.qty) : "") + '" placeholder="0" style="width:90px;text-align:right"' + (bl || !can ? " disabled" : "") + "></td>" +
        '<td class="num"><input type="number" min="0" step="any" data-ar="' + i + "|" + esc(k) + '" value="' + esc(r2(rate)) + '" style="width:84px;text-align:right"' + (bl || !can ? " disabled" : "") + "></td>" +
        "<td>" + (can && !bl ? '<button class="btn sm' + (a && num(a.qty) >= r.toOrder ? "" : " ghost") + '" data-pick="' + i + "|" + esc(k) + '">' + (a && num(a.qty) >= r.toOrder ? "✓ Chosen" : "Give all " + qf(r.toOrder)) + "</button>" : "") + "</td></tr>";
    };
    return '<tr class="vpanel"><td colspan="9"><div class="vbox"><h3>Suppliers who have supplied ' + esc(nameOf(r.sku)) + ' <small class="mutedc">(' + esc(r.sku) + ")</small></h3>" +
      (vs.length || extra.length ? '<div class="tbl-wrap"><table><tr><th>Supplier</th><th class="num">Times</th><th class="num">Qty supplied</th><th class="num">Last price</th><th>Last bought</th><th>Open now</th><th class="num">Order qty</th><th class="num">Rate ₹</th><th></th></tr>' +
        vs.map(function (v) { return vrow(v.party, v); }).join("") + extra.map(function (a) { return vrow(a.party, null); }).join("") + "</table></div>" : '<p class="hint">No supplier has supplied this item yet (no GRN or PO). Add one below.</p>') +
      (can ? '<div class="row" style="align-items:flex-end;margin-top:8px"><div class="fld" style="max-width:340px"><label>Add another supplier</label><select data-add="' + i + '"><option value="">— choose —</option>' +
        allSup.filter(function (k) { return !vs.some(function (v) { return v.party === k; }) && !allocOf(k); }).map(function (k) { return '<option value="' + esc(k) + '">' + esc(sups[k].name) + "</option>"; }).join("") + "</select></div>" +
        '<div style="flex:1"></div><span class="hint" style="margin-right:10px">Assigned ' + qf(assigned(r)) + " of " + qf(r.toOrder) + " " + esc(uomOf(r.sku)) + "</span>" +
        (r.alloc.some(function (a) { return num(a.qty) > 0; }) ? '<button class="btn" data-itempo="' + i + '">Make PO for this item</button>' : "") + "</div>" : "") + "</div></td></tr>";
  };
  var itemRow = function (r, i) {
    var as = r.alloc.filter(function (a) { return num(a.qty) > 0; }), open = PLAN.open === r.sku, nv = vendorsFor(r.sku).length;
    return '<tr class="click' + (open ? " vopen" : "") + '" data-item="' + i + '"><td><b>' + esc(r.sku) + "</b><br><small>" + esc(nameOf(r.sku)) + "</small></td>" +
      '<td class="num' + (stockOf(r.sku) <= 0 ? " danger" : "") + '">' + qf(stockOf(r.sku)) + "</td>" +
      '<td class="num">' + qf(r.need) + "<br><small>" + (r.dem ? '<span class="pill warn">orders ' + qf(r.dem) + "</span> " : "") + (r.buf ? '<span class="pill bad">buffer ' + qf(r.buf) + "</span>" : "") + "</small></td>" +
      '<td class="num">' + (r.onOrder ? qf(r.onOrder) : "—") + "</td>" +
      "<td>" + (r.transit.length ? r.transit.map(function (t) { return '<a href="#/s/srm_asn/' + encodeURIComponent(t.id) + '">' + esc(t.asn) + "</a> " + qf(t.qty) + (t.inv ? " <small>inv " + esc(t.inv) + "</small>" : ""); }).join("<br>") : '<span class="mutedc">—</span>') + "</td>" +
      '<td class="num"><b>' + qf(r.toOrder) + "</b> <small>" + esc(uomOf(r.sku)) + "</small></td>" +
      "<td>" + (as.length ? as.map(function (a) { return "→ " + esc((sups[a.party] || {}).name || a.party) + " <b>" + qf(a.qty) + "</b>"; }).join("<br>") : '<span class="mutedc">not given yet</span>') + "</td>" +
      '<td><small class="mutedc">' + nv + " supplier" + (nv === 1 ? "" : "s") + '</small></td><td><button class="btn sm' + (open ? "" : " ghost") + '">' + (open ? "Close ▴" : "Order ▾") + "</button></td></tr>" + (open ? panel(r, i) : "");
  };
  VIEW.innerHTML = '<div class="card"><h2>Bulk PO from Kitting</h2><p class="hint">The items short after the Kitting check. Click an item to see the suppliers who supply it — how often, how much, their last price and what they already have open — and give the order to one of them or split it. Then make the POs: one for each supplier, with every item you gave them. For a one-off order without Kitting use <a href="#/new/po">New Purchase Order</a>.</p>' +
    '<div class="row" style="align-items:center;flex-wrap:wrap;gap:10px">' +
    '<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="ppSo" style="width:auto"' + (PLAN.src.so ? " checked" : "") + "> Short for open sales orders</label>" +
    '<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="ppBuf" style="width:auto"' + (PLAN.src.buf ? " checked" : "") + "> Below buffer (red zone → max)</label>" +
    '<div style="flex:1"></div><button class="btn ghost" id="ppRe">↻ Recalculate</button></div>' +
    '<p class="hint">' + rows.length + " item" + (rows.length === 1 ? "" : "s") + " to order" + (PLAN.data.covered ? " · " + PLAN.data.covered + " more short but already covered by open POs" : "") + "</p></div>" +
    '<div id="ppMade">' + (PLAN.made || "") + "</div>" +
    (rows.length ? '<div class="card"><h2>Short items</h2><div class="tbl-wrap"><table class="ppitems"><tr><th>Item</th><th class="num">Stock</th><th class="num">Needed</th><th class="num">On open POs</th><th>Coming (ASN)</th><th class="num">To order</th><th>Given to</th><th></th><th></th></tr>' +
      rows.map(itemRow).join("") + "</table></div></div>" : '<div class="card"><p class="okc"><b>✓ Nothing to order.</b> Every short item is covered by stock or open purchase orders.</p></div>') +
    (supKeys.length ? '<div class="card" id="ppSum"><h2>POs to make — one per supplier</h2><div class="tbl-wrap"><table><tr><th>Supplier</th><th>Items</th><th class="num">Value</th><th></th></tr>' +
      supKeys.map(function (k) { var g = bySup[k], bl = blockOf(k);
        return "<tr><td><b>" + esc((sups[k] || {}).name || k) + "</b>" + (bl ? '<br><span class="danger">' + esc(bl) + "</span>" : "") + "</td><td>" + g.map(function (x) { return esc(nameOf(x.r.sku)) + " × " + qf(x.a.qty); }).join("<br>") + '</td><td class="num">' + money(sum(g, function (x) { return num(x.a.qty) * num(x.a.rate); })) +
          "</td><td>" + (can ? '<button class="btn sm" data-one="' + esc(k) + '"' + (bl ? " disabled" : "") + ">Make PO</button>" : "") + "</td></tr>"; }).join("") + "</table></div>" +
      (can && supKeys.length > 1 ? '<div class="actions" style="margin-top:10px"><button class="btn" id="ppAll">Make all ' + supKeys.filter(function (k) { return !blockOf(k); }).length + " POs</button></div>" : "") + "</div>" : "");
  var redo = function () { var y = window.scrollY; viewPoPlan(); window.scrollTo(0, y); };
  var at = function (s) { var p = s.split("|"); return { r: rows[+p[0]], k: p.slice(1).join("|") }; };
  var setAlloc = function (r, k, f) { var a = r.alloc.filter(function (x) { return x.party === k; })[0]; if (!a) { var l = lastFrom(r.sku, k); a = { party: k, qty: 0, rate: l ? l.rate : valRate(r.sku) }; r.alloc.push(a); } f(a); r.alloc = r.alloc.filter(function (x) { return num(x.qty) > 0 || x === a; }); };
  $("#ppSo").onchange = function (e) { PLAN.src.so = e.target.checked; PLAN.data = null; redo(); };
  $("#ppBuf").onchange = function (e) { PLAN.src.buf = e.target.checked; PLAN.data = null; redo(); };
  $("#ppRe").onclick = function () { C = {}; PLAN.data = null; PLAN.made = null; viewPoPlan(); };
  $$("[data-item]").forEach(function (tr) { tr.onclick = function () { var r = rows[+tr.getAttribute("data-item")]; PLAN.open = PLAN.open === r.sku ? "" : r.sku; redo(); }; });
  $$("[data-aq]").forEach(function (el) { el.onchange = function () { var x = at(el.getAttribute("data-aq")); setAlloc(x.r, x.k, function (a) { a.qty = r3(Math.max(0, num(el.value))); }); redo(); }; });
  $$("[data-ar]").forEach(function (el) { el.onchange = function () { var x = at(el.getAttribute("data-ar")); setAlloc(x.r, x.k, function (a) { a.rate = r2(num(el.value)); }); redo(); }; });
  $$("[data-pick]").forEach(function (b) { b.onclick = function () { var x = at(b.getAttribute("data-pick")); x.r.alloc.forEach(function (a) { a.qty = 0; }); setAlloc(x.r, x.k, function (a) { a.qty = x.r.toOrder; }); x.r.alloc = x.r.alloc.filter(function (a) { return num(a.qty) > 0; }); redo(); }; });
  $$("[data-add]").forEach(function (el) { el.onchange = function () { if (!el.value) return; var r = rows[+el.getAttribute("data-add")]; setAlloc(r, el.value, function (a) { a.qty = r3(Math.max(0, r.toOrder - assigned(r))); }); redo(); }; });
  var build = function (k, only) {
    var d = newDoc("po"); setParty(d, sups[k]);
    d.schedule = addDays(today(), num((sups[k] || {}).leadDays) || 7); d.remarks = "From the Kitting check of " + today() + " (Bulk PO).";
    (bySup[k] || []).forEach(function (x) { if (!only || x.r === only) d.lines.push(lineFor("po", x.r.sku, num(x.a.qty), num(x.a.rate))); });
    return d;
  };
  var makeMany = async function (list) {
    var made = [], errs = [];
    for (var i = 0; i < list.length; i++) { try { made.push(await commit("po", list[i], false)); } catch (e) { errs.push((list[i].partyName || "") + ": " + (e.message || e)); } }
    PLAN.drafts = made.map(function (d) { return d.name; });
    PLAN.made = '<div class="card"><h2>' + made.length + " draft PO" + (made.length === 1 ? "" : "s") + " made</h2>" + (errs.length ? errBox(errs.join("\n")) : "") +
      '<div class="tbl-wrap"><table><tr><th>PO</th><th>Supplier</th><th class="num">Lines</th><th class="num">Value</th><th>Status</th></tr>' + made.map(function (d) { return '<tr><td><a href="#/form/po/' + encodeURIComponent(d.name) + '">' + esc(d.name) + "</a></td><td>" + esc(d.partyName) + '</td><td class="num">' + d.lines.length + '</td><td class="num">' + money(d.grand) + '</td><td data-st="' + esc(d.name) + '">' + statusPill("Draft") + "</td></tr>"; }).join("") + "</table></div>" +
      (made.length ? '<div class="actions" style="margin-top:10px"><button class="btn" id="ppSubmit">Submit ' + (made.length > 1 ? "all " + made.length : "it") + "</button><span class=\"hint\">Submitted POs show up for suppliers in SRM and can be printed or sent from each PO.</span></div>" : "") + "</div>";
    C = {}; PLAN.data = planCompute(PLAN.src); PLAN.open = ""; viewPoPlan(); window.scrollTo(0, 0); toast(made.length + " draft PO" + (made.length === 1 ? "" : "s") + " made");
  };
  $$("[data-one]").forEach(function (b) { b.onclick = function () { PENDING_NEW = build(b.getAttribute("data-one")); go("#/new/po/draft"); }; });
  $$("[data-itempo]").forEach(function (b) { b.onclick = async function () {
    var r = rows[+b.getAttribute("data-itempo")], ks = r.alloc.filter(function (a) { return num(a.qty) > 0 && !blockOf(a.party); }).map(function (a) { return a.party; });
    if (ks.length === 1) { PENDING_NEW = build(ks[0], r); go("#/new/po/draft"); return; }
    if (!(await ask("Make " + ks.length + " purchase orders for " + nameOf(r.sku) + " — one for each supplier — as drafts?", { ok: "Make drafts" }))) return;
    makeMany(ks.map(function (k) { return build(k, r); }));
  }; });
  var all = $("#ppAll"); if (all) all.onclick = async function () {
    var ks = supKeys.filter(function (k) { return !blockOf(k); });
    if (!(await ask("Make " + ks.length + " purchase orders — one for each supplier, with every item given to them — as drafts? You can check them, then submit all.", { ok: "Make drafts" }))) return;
    all.disabled = true; makeMany(ks.map(function (k) { return build(k); }));
  };
  var sb = $("#ppSubmit"); if (sb) sb.onclick = async function () {
    if (!(await ask("Submit " + PLAN.drafts.length + " purchase order" + (PLAN.drafts.length > 1 ? "s" : "") + "?", { ok: "Submit" }))) return;
    sb.disabled = true; var errs = [];
    for (var i = 0; i < PLAN.drafts.length; i++) { var d = getDoc("po", PLAN.drafts[i]); if (!d || d.docstatus) continue; try { await commit("po", clone(d), true); } catch (e) { errs.push(d.name + ": " + (e.message || e)); } }
    C = {};
    PLAN.made = PLAN.made.replace(/<td data-st="([^"]+)">[\s\S]*?<\/td>/g, function (m, n) { var d = getDoc("po", n); return '<td data-st="' + n + '">' + statusPill(d ? statusOf("po", d) : "—") + "</td>"; }).replace(/<div class="actions"[\s\S]*?<\/div>/, errs.length ? errBox(errs.join("\n")) : '<p class="okc"><b>✓ Submitted.</b> Open each PO to print or send it to the supplier.</p>');
    PLAN.data = planCompute(PLAN.src); viewPoPlan(); toast(errs.length ? "Some POs were not submitted" : "Submitted");
  };
}

/* ------------------------------------------- one flow: Kitting 360 GRN / dispatch booked on the order
   A Kitting 360 GRN or dispatch moves stock on the shop floor. Booking it makes the Purchase Receipt /
   Delivery Note against the PO / SO: the order quantities and the accounts follow, stock is NOT moved again.
   Only the ERP document holds the link (pr.grnBill, dn.dispatchTs), so no other module is written to. */
var FLOW_FROM = "2026-12-15";                    // older Kitting records are history: shown, never nagged about
function grnBills() { return MAXDB.all("grnbills").filter(function (b) { return b.billId && b.status !== "rejected" && !getDoc("pr", b.billId) && !/^ERP/.test(b.source || ""); }); }
function grnBillById(id) { return grnBills().filter(function (b) { return b.billId === id; })[0]; }
function grnBooked(id) { return docs("pr").filter(function (p) { return p.grnBill === id && p.docstatus !== 2; })[0]; }
function grnToBook(b) { return b.status === "verified" && !grnBooked(b.billId) && (String(b.date || "") >= FLOW_FROM || !!b.asn); }
function dispGroups() {
  var g = {};
  MAXDB.all("dispatch").forEach(function (r) { if (/^ERP/.test(r.source || "") || !(num(r.qty) > 0)) return; var k = String(r.ts || r.date); (g[k] = g[k] || { ts: k, date: r.date, ref: r.ref || "", rows: [] }).rows.push(r); });
  return Object.keys(g).map(function (k) { return g[k]; }).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)) || num(b.ts) - num(a.ts); });
}
function dispGroup(ts) { return dispGroups().filter(function (x) { return x.ts === String(ts); })[0]; }
function dispBooked(ts) { return docs("dn").filter(function (d) { return String(d.dispatchTs) === String(ts) && d.docstatus !== 2; })[0]; }
function dispToBook(g) { return !dispBooked(g.ts) && String(g.date || "") >= FLOW_FROM; }
function supplierOfBill(b) {
  var S = suppliers(), g = String(b.gst || "").toUpperCase().trim(), n = String(b.vendor || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return Object.keys(S).map(function (k) { return S[k]; }).filter(function (p) { return (g && String(p.gstin || "").toUpperCase() === g) || (n && String(p.name || "").toUpperCase().replace(/[^A-Z0-9]/g, "") === n); })[0];
}
function poForBill(b) {
  var skus = (b.lines || []).map(function (l) { return l.sku; }), sup = supplierOfBill(b), asnPo = "";
  if (b.asn && window.MAXSUITE) { var a = MAXDB.all("srm_asn").filter(function (x) { return x.name === b.asn; })[0]; if (a && a.poSrc === "erp") asnPo = a.po; }
  var list = docs("po").filter(function (p) {
    return p.docstatus === 1 && (!sup || p.party === sup.key) && p.lines.some(function (l) { return skus.indexOf(l.code) >= 0 && num(l.qty) - num(l.received) > 0; });
  }).sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
  return { list: list, pick: asnPo || (list[0] && list[0].name) || "", sup: sup };
}
function prFromBill(b, poName) {
  var po = getDoc("po", poName), left = {}; (b.lines || []).forEach(function (l) { left[l.sku] = (left[l.sku] || 0) + num(l.qty); });
  var pr = makeFrom("po", po, "pr");
  pr.lines = pr.lines.filter(function (nl) { var q = Math.min(num(nl.qty), left[nl.code] || 0); if (q <= 0) return false; left[nl.code] = r3(left[nl.code] - q); nl.qty = r3(q); return true; });
  pr.grnBill = b.billId; pr.date = b.date || today(); if (b.asn) pr.asn = b.asn;
  pr.remarks = "Booked from Kitting 360 GRN " + (b.bill ? "bill " + b.bill : b.billId) + (b.asn ? " · ASN " + b.asn : "") + " — stock already received there.";
  return { pr: pr, extra: Object.keys(left).filter(function (k) { return left[k] > 0; }).map(function (k) { return { sku: k, qty: left[k] }; }) };
}
function soForDispatch(g) {
  var ids = g.rows.map(function (r) { return r.fgId; });
  return docs("so").filter(function (s) { return s.docstatus === 1 && s.lines.some(function (l) { return ids.indexOf(l.code) >= 0 && num(l.qty) - num(l.delivered) > 0; }); })
    .sort(function (a, b) { return String(a.schedule || a.date).localeCompare(String(b.schedule || b.date)); });
}
function dnFromDispatch(g, soName) {
  var so = getDoc("so", soName), left = {}; g.rows.forEach(function (r) { left[r.fgId] = (left[r.fgId] || 0) + num(r.qty); });
  var dn = makeFrom("so", so, "dn");
  dn.lines = dn.lines.filter(function (nl) { var q = Math.min(num(nl.qty), left[nl.code] || 0); if (q <= 0) return false; left[nl.code] = r3(left[nl.code] - q); nl.qty = r3(q); return true; });
  dn.dispatchTs = g.ts; dn.date = g.date || today();
  dn.remarks = "Booked from Kitting 360 dispatch of " + (g.date || "") + (g.ref ? " (" + g.ref + ")" : "") + " — stock already deducted there.";
  return { dn: dn, extra: Object.keys(left).filter(function (k) { return left[k] > 0; }).map(function (k) { return { sku: k, qty: left[k] }; }) };
}
function payFor(dt, name) {
  var x = getDoc(dt, name); if (!x) return;
  var d = newPay(), out = r2(outstanding(dt, x));
  d.ptype = dt === "sinv" ? "Receive" : "Pay"; d.party = x.party; d.partyName = x.partyName; d.amount = out;
  d.refs = [{ dt: dt, name: x.name, allocated: out }]; d.remarks = (dt === "sinv" ? "Received against " : "Paid against ") + x.name;
  PENDING_NEW = d; go("#/new/pay/draft");
}
/* #/flow/g/<billId> and #/flow/d/<ts>: one Kitting record, how it is booked, and its whole chain */
function viewFlowRec(kind, id) {
  var flow = window.MAXFLOW ? MAXFLOW.card((kind === "g" ? "g:" : "d:") + id) : "", can = canAdd("maxerp"), html;
  if (kind === "g") {
    var b = grnBillById(id); if (!b) { VIEW.innerHTML = errBox("Kitting 360 GRN " + id + " was not found."); return; }
    setTitle("GRN " + (b.bill || b.billId));
    var bk = grnBooked(b.billId), c = poForBill(b);
    html = '<div class="card"><div class="docbar"><a class="btn sm ghost" href="#/r/to-book">←</a><h2>Kitting 360 GRN · ' + esc(b.vendor || "—") + "</h2>" +
      statusPill(b.status === "pending" ? "Awaiting verification" : bk ? "Booked" : String(b.date || "") < FLOW_FROM && !b.asn ? "Before linking" : "To book") + "</div>" +
      '<p class="hint">Supplier invoice ' + esc(b.bill || "—") + (b.invDate ? " of " + esc(b.invDate) : "") + " · received " + esc(b.date || "") + (b.asn ? " · ASN " + refLink(b.asn) : "") + (c.sup ? " · supplier " + esc(c.sup.name) : " · <span class=\"danger\">supplier not found in MAX ERP</span>") + "</p>" +
      '<div class="tbl-wrap"><table><tr><th>SKU</th><th>Item</th><th class="num">Qty</th><th class="num">Rate</th></tr>' + (b.lines || []).map(function (l) { return "<tr><td>" + esc(l.sku) + "</td><td>" + esc(l.name || nameOf(l.sku)) + '</td><td class="num">' + qf(l.qty) + '</td><td class="num">' + money(l.rate) + "</td></tr>"; }).join("") + "</table></div>";
    if (bk) html += '<p class="okc" style="margin-top:10px"><b>✓ Booked</b> on ' + refLink(bk.name) + ".</p>";
    else if (b.status === "pending") html += '<p class="hint" style="margin-top:10px">Verify it in <a href="#/k/grn">Kitting 360 GRN</a> first; then book it on the purchase order.</p>';
    else if (!can) html += '<p class="hint" style="margin-top:10px">Someone with Sales, Buying &amp; Accounts rights books this on the purchase order.</p>';
    else html += '<div class="row" style="margin-top:10px;align-items:flex-end"><div class="fld" style="max-width:460px"><label>Book on purchase order</label><select id="bkPo">' +
      (c.list.length ? c.list.map(function (p) { return "<option" + (p.name === c.pick ? " selected" : "") + ' value="' + esc(p.name) + '">' + esc(p.name + " · " + p.partyName + " · " + p.date) + "</option>"; }).join("") : '<option value="">No open purchase order has these items</option>') +
      '</select></div><div><button class="btn" id="bkGo"' + (c.list.length ? "" : " disabled") + ">Make Purchase Receipt</button></div></div>" +
      '<p class="hint">The receipt updates the PO (received quantity) and the accounts. Stock is not added again — Kitting 360 already did.</p>';
    VIEW.innerHTML = html + "</div>" + flow;
    var gb = $("#bkGo"); if (gb) gb.onclick = function () { var r = prFromBill(b, $("#bkPo").value); if (!r.pr.lines.length) { toast("Nothing on this GRN is pending on " + $("#bkPo").value); return; }
      if (r.extra.length) toast("Not on the PO (left out): " + r.extra.map(function (x) { return x.sku + " × " + qf(x.qty); }).join(", "));
      PENDING_NEW = r.pr; go("#/new/pr/draft"); };
  } else {
    var g = dispGroup(id); if (!g) { VIEW.innerHTML = errBox("Kitting 360 dispatch " + id + " was not found."); return; }
    setTitle("Dispatch " + (g.date || ""));
    var dk = dispBooked(g.ts), sos = soForDispatch(g);
    html = '<div class="card"><div class="docbar"><a class="btn sm ghost" href="#/r/to-book">←</a><h2>Kitting 360 dispatch · ' + esc(g.date || "") + "</h2>" + statusPill(dk ? "Booked" : String(g.date || "") < FLOW_FROM ? "Before linking" : "To book") + "</div>" +
      (g.ref ? '<p class="hint">Bill / reference: ' + esc(g.ref) + "</p>" : "") +
      '<div class="tbl-wrap"><table><tr><th>Model</th><th>Name</th><th class="num">Fans</th></tr>' + g.rows.map(function (r) { return "<tr><td>" + esc(r.fgId || r.fg || "") + "</td><td>" + esc(r.fgName || "") + '</td><td class="num">' + qf(r.qty) + "</td></tr>"; }).join("") + "</table></div>";
    if (dk) html += '<p class="okc" style="margin-top:10px"><b>✓ Booked</b> on ' + refLink(dk.name) + ".</p>";
    else if (!can) html += '<p class="hint" style="margin-top:10px">Someone with Sales, Buying &amp; Accounts rights books this on the sales order.</p>';
    else html += '<div class="row" style="margin-top:10px;align-items:flex-end"><div class="fld" style="max-width:460px"><label>Book on sales order</label><select id="bkSo">' +
      (sos.length ? sos.map(function (s) { return '<option value="' + esc(s.name) + '">' + esc(s.name + " · " + s.partyName + (s.schedule ? " · due " + s.schedule : "")) + "</option>"; }).join("") : '<option value="">No open sales order has these models</option>') +
      '</select></div><div><button class="btn" id="bkGo"' + (sos.length ? "" : " disabled") + ">Make Delivery Note</button></div></div>" +
      '<p class="hint">The delivery note updates the SO (delivered quantity) and the cost of goods sold. Stock is not deducted again — Kitting 360 already did.</p>';
    VIEW.innerHTML = html + "</div>" + flow;
    var gd = $("#bkGo"); if (gd) gd.onclick = function () { var r = dnFromDispatch(g, $("#bkSo").value); if (!r.dn.lines.length) { toast("Nothing in this dispatch is pending on " + $("#bkSo").value); return; }
      if (r.extra.length) toast("Not on the SO (left out): " + r.extra.map(function (x) { return x.sku + " × " + qf(x.qty); }).join(", "));
      PENDING_NEW = r.dn; go("#/new/dn/draft"); };
  }
  if (window.MAXFLOW) MAXFLOW.wire();
}
/* #/r/to-book: everything received or dispatched on the floor that is not yet on its PO / SO */
function viewToBook() {
  setTitle("To book on PO / SO");
  var gb = grnBills().filter(grnToBook), pend = grnBills().filter(function (b) { return b.status === "pending"; }), dg = dispGroups().filter(dispToBook);
  VIEW.innerHTML = '<div class="card"><h2>Received in Kitting 360, not yet on a purchase order</h2><p class="hint">Book each GRN on its PO: the PO shows it received, the bill can be made from it, and inspection and payment follow. Stock is not added twice. Records from before ' + esc(FLOW_FROM) + " without an ASN are history and are not listed.</p>" +
    (gb.length ? '<div class="tbl-wrap"><table><tr><th>Received</th><th>Supplier</th><th>Invoice</th><th>ASN</th><th class="num">Lines</th><th></th></tr>' + gb.map(function (b) { var c = poForBill(b);
      return "<tr><td>" + esc(b.date || "") + "</td><td>" + esc(b.vendor || "") + "</td><td>" + esc(b.bill || "") + "</td><td>" + esc(b.asn || "") + '</td><td class="num">' + (b.lines || []).length + '</td><td><a class="btn sm" href="#/flow/g/' + encodeURIComponent(b.billId) + '">' + (c.pick ? "Book on " + esc(c.pick) : "Book…") + "</a></td></tr>"; }).join("") + "</table></div>" : '<p class="okc"><b>✓ Nothing to book.</b></p>') +
    (pend.length ? '<p class="hint">' + pend.length + ' more waiting for verification in <a href="#/k/grn">Kitting 360 GRN</a>.</p>' : "") + "</div>" +
    '<div class="card"><h2>Dispatched in Kitting 360, not yet on a sales order</h2><p class="hint">Book each dispatch on its SO: the SO shows it delivered and the invoice can be made from it. Stock is not deducted twice.</p>' +
    (dg.length ? '<div class="tbl-wrap"><table><tr><th>Date</th><th>Reference</th><th>Models</th><th class="num">Fans</th><th></th></tr>' + dg.map(function (g) {
      return "<tr><td>" + esc(g.date || "") + "</td><td>" + esc(g.ref || "") + "</td><td>" + esc(g.rows.map(function (r) { return r.fgName || r.fgId; }).join(", ")) + '</td><td class="num">' + qf(sum(g.rows, function (r) { return r.qty; })) + '</td><td><a class="btn sm" href="#/flow/d/' + esc(g.ts) + '">Book…</a></td></tr>'; }).join("") + "</table></div>" : '<p class="okc"><b>✓ Nothing to book.</b></p>') + "</div>";
}

/* -------------------------------------------------------------- dashboard */
/* IMS rows added after the cut-over are ignored for stock: show them so nothing real is lost */
function imsAfterCutover() {
  if (!window.MAXDB || MAXDB.mode !== "database") return Promise.resolve(null);
  return MAXDB.sb.rpc("maxerp_ims_after_cutover").then(function (r) { if (r.error) throw new Error(r.error.message); return r.data; });
}
function showImsLate() {
  var box = $("#imsLate"); if (!box) return;
  imsAfterCutover().then(function (d) {
    var n = d ? num(d.inward) + num(d.consumption) : 0;
    if (n && $("#imsLate")) $("#imsLate").innerHTML = '<div class="err" style="background:var(--warn-bg);color:#6b4e00;border-color:#f1d79a"><b>' + n + " entr" + (n === 1 ? "y was" : "ies were") +
      " added to the IMS after the cut-over</b> — they are not counted in stock. <a href=\"#/r/ims-late\">See them</a> and enter any real movement in MAX ERP.</div>";
  }).catch(function () {});
}
/* The dashboard is built for the person signed in: their role, the modules an Admin gave them,
   and the work waiting for them. Money figures only for Directors, Admins and MAX ERP admins. */
var MOD_LABEL = { maxerp: ["🧾", "Sales, Buying & Accounts"], kit: ["📦", "Stores & Kitting 360"], srm: ["🏢", "Suppliers — SRM"], qc: ["🔬", "Quality — LabQC"],
  jobber: ["🔧", "Job Work — Jobber"], doc: ["📄", "Documents"], iso: ["📏", "ISO — Calibration & Licences"], chg: ["🔄", "Changes — Badlav"], sampark: ["🚚", "OEM Sales — Sampark"],
  tally: ["📒", "Tally — Books"], bom: ["🧩", "BOM"], bomcost: ["💰", "BOM Costing"], gate: ["🚧", "Gate passes"], core: ["📚", "Masters"], admin: ["🛡️", "Users & Permissions"], hr: ["👥", "HRMS"], acc: ["✅", "Tasks"] };
var ATTN = { Overdue: 3, Expired: 3, Fail: 3, Blocked: 3, Rejected: 2, "Due soon": 2, "In transit": 1, Out: 1, "Partly returned": 1 };
function myModules() {
  var me = window.MAXDB && MAXDB.me ? MAXDB.me() || {} : {}, p = me.perms;
  if (!window.MAXDB || MAXDB.mode !== "database" || !p) return Object.keys(MOD_LABEL).filter(function (m) { return m === "maxerp" || m === "kit" || (window.MAXSUITE && Object.keys(MAXSUITE.types).some(function (k) { return MAXSUITE.types[k].mod === m; })); });
  return Object.keys(p).filter(function (m) { return p[m] && p[m].view; });
}
function seesMoney() {
  if (!window.MAXDB || MAXDB.mode !== "database") return true;
  var me = MAXDB.me() || {}; return /^(DIRECTOR|ADMIN)$/.test(me.role || "") || canAdmin("maxerp");
}
function modHome(m) {
  if (m === "maxerp") return "#/list/so"; if (m === "kit") return "#/k/home";
  var n = NAV.filter(function (x) { return x[3] === m && navShown(x); })[0]; return n ? (/^https:/.test(n[1]) ? n[1] : "#/" + n[1]) : "";
}
/* ------------------------------------------------ dashboard charts
   Plain HTML bars (no library): they work offline, print, and follow the page width.
   Each chart has a hover tooltip and a "See the numbers" table. */
function moneyShort(v) { v = num(v); var a = Math.abs(v); return "₹" + (a >= 1e7 ? +(v / 1e7).toFixed(2) + " Cr" : a >= 1e5 ? +(v / 1e5).toFixed(1) + " L" : a >= 1e3 ? +(v / 1e3).toFixed(1) + "k" : Math.round(v)); }
function niceMax(v) { if (!(v > 0)) return 1; var p = Math.pow(10, Math.floor(Math.log10(v))), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; }
function chTable(rows, head) {
  return '<details class="chtbl"><summary>See the numbers</summary><table><tr>' + head.map(function (h, i) { return "<th" + (i ? ' class="num"' : "") + ">" + esc(h) + "</th>"; }).join("") + "</tr>" +
    rows.map(function (r) { return "<tr>" + r.map(function (c, i) { return "<td" + (i ? ' class="num"' : "") + ">" + esc(c) + "</td>"; }).join("") + "</tr>"; }).join("") + "</table></details>";
}
function chCard(id, title, sub, body, table) {
  return '<div class="card dch" id="' + id + '"><h3>' + esc(title) + "</h3>" + (sub ? '<p class="hint">' + esc(sub) + "</p>" : "") + body + (table || "") + "</div>";
}
/* columns over time — one series, so no legend; only the latest value is labelled */
function chCols(id, title, sub, pts, fmt, href, short) {
  var sf = short || fmt;
  var mx = niceMax(Math.max.apply(null, pts.map(function (p) { return p.v; }).concat([0]))), last = pts.length - 1;
  var grid = [1, 0.5, 0].map(function (f) { return '<div class="cgl" style="bottom:' + f * 100 + '%"><span>' + esc(sf(mx * f)) + "</span></div>"; }).join("");
  var bars = pts.map(function (p, i) {
    var h = Math.max(0, p.v) / mx * 100;
    return '<div class="cb" tabindex="0" data-tip="' + esc(p.l + ": " + fmt(p.v)) + '"' + (href ? ' onclick="location.hash=\'' + href + '\'"' : "") + '><div class="cbt">' +
      (i === last && p.v > 0 ? '<b class="cbv" style="bottom:' + h + '%">' + esc(sf(p.v)) + "</b>" : "") + '<i style="height:' + h + '%"></i></div><span>' + esc(p.s || p.l) + "</span></div>";
  }).join("");
  return chCard(id, title, sub, '<div class="ccol"><div class="cgrid">' + grid + '</div><div class="cbars">' + bars + "</div></div>",
    chTable(pts.map(function (p) { return [p.l, fmt(p.v)]; }), ["Period", title.split(",")[0]]));
}
/* horizontal bars — a ranked list, each bar named and valued */
function chBars(id, title, sub, rows, fmt, head) {
  var mx = Math.max.apply(null, rows.map(function (r) { return r.v; }).concat([1]));
  var body = '<div class="chb">' + rows.map(function (r) {
    return '<a class="hb" ' + (r.href ? 'href="' + r.href + '"' : "") + ' data-tip="' + esc(r.l + ": " + fmt(r.v)) + '"><span class="hl">' + (r.icon ? r.icon + " " : "") + esc(r.l) + '</span><span class="ht"><i style="width:' + Math.max(r.v ? 1.5 : 0, r.v / mx * 100) + "%" + (r.c ? ";background:" + r.c : "") + '"></i></span><span class="hv">' + esc(fmt(r.v)) + "</span></a>";
  }).join("") + "</div>";
  return chCard(id, title, sub, body, chTable(rows.map(function (r) { return [r.l, fmt(r.v)]; }), head));
}
/* one stacked bar per row, the same three parts in the same order and colour on every row */
function chStack(id, title, sub, parts, rows) {
  var legend = '<div class="clg">' + parts.map(function (p) { return '<span><i style="background:' + p.c + '"></i>' + esc(p.l) + "</span>"; }).join("") + "</div>";
  var mx = Math.max.apply(null, rows.map(function (r) { return r.n; }).concat([1]));
  var body = legend + '<div class="chb">' + rows.map(function (r) {
    var seg = parts.map(function (p, i) { var v = r.v[i]; if (!v) return ""; return '<i style="width:' + v / mx * 100 + "%;background:" + p.c + '" data-tip="' + esc(r.l + " — " + p.l + ": " + v) + '">' + (v / mx > 0.12 ? "<em" + (p.ink ? ' style="color:' + p.ink + '"' : "") + ">" + v + "</em>" : "") + "</i>"; }).join("");
    return '<a class="hb" href="' + r.href + '"><span class="hl">' + esc(r.l) + '</span><span class="ht hs">' + seg + '</span><span class="hv">' + r.n + "</span></a>";
  }).join("") + "</div>";
  return chCard(id, title, sub, body, chTable(rows.map(function (r) { return [r.l].concat(r.v.map(String), [String(r.n)]); }), ["Register"].concat(parts.map(function (p) { return p.l; }), ["Total"])));
}
function chTip() {
  if (document.getElementById("ctip")) return;
  var t = document.createElement("div"); t.id = "ctip"; t.setAttribute("role", "tooltip"); document.body.appendChild(t);
  function show(e) { var el = e.target.closest && e.target.closest("[data-tip]"); if (!el || !el.closest(".dch")) { t.style.display = "none"; return; }
    t.textContent = el.getAttribute("data-tip"); t.style.display = "block"; var r = el.getBoundingClientRect();
    var x = e.type === "focusin" ? r.left + r.width / 2 : e.clientX, y = e.type === "focusin" ? r.top : e.clientY;
    t.style.left = Math.min(innerWidth - t.offsetWidth - 8, Math.max(8, x - t.offsetWidth / 2)) + "px"; t.style.top = Math.max(8, y - t.offsetHeight - 12) + "px"; }
  document.addEventListener("mousemove", show); document.addEventListener("focusin", show);
  document.addEventListener("mouseleave", function () { t.style.display = "none"; }); addEventListener("scroll", function () { t.style.display = "none"; }, true);
}
function lastMonths(n) {
  var out = [], d = new Date(today() + "T00:00:00"); d.setDate(1);
  for (var i = n - 1; i >= 0; i--) { var x = new Date(d.getFullYear(), d.getMonth() - i, 1); out.push({ k: x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0"), l: x.toLocaleString("en-IN", { month: "long", year: "numeric" }), s: x.toLocaleString("en-IN", { month: "short" }), v: 0 }); }
  return out;
}
function byMonth(n, list, dateOf, valOf) {
  var m = lastMonths(n), ix = {}; m.forEach(function (x, i) { ix[x.k] = i; });
  list.forEach(function (d) { var k = String(dateOf(d) || "").slice(0, 7); if (ix[k] != null) m[ix[k]].v += num(valOf(d)); });
  return m;
}
var CH_DONE = /Completed|Closed|Accepted|Approved|Released|Verified|Returned|Valid|Pass|Done|Implemented|Delivered|Received|Paid|Cancelled|Active|Calibrated/;
function dashCharts(o) {
  var out = [], S = window.MAXSUITE;
  if (o.core && o.money) {
    var sm = byMonth(6, docs("sinv").filter(function (d) { return d.docstatus === 1; }), function (d) { return d.date; }, function (d) { return d.net; });
    out.push(chCols("chSales", "Sales invoiced per month, ₹", "Submitted sales invoices, before tax — last 6 months", sm, money, "#/r/registers", moneyShort));
  }
  if (o.core) {
    var pend = {};
    docs("so").filter(function (d) { return d.docstatus === 1 && statusOf("so", d) !== "Completed"; }).forEach(function (d) {
      (d.lines || []).forEach(function (l) { var q = Math.max(0, num(l.qty) - num(l.delivered)); if (q) { var k = l.name || l.code || "—"; pend[k] = (pend[k] || 0) + q; } }); });
    var pr = Object.keys(pend).map(function (k) { return { l: k, v: pend[k], href: "#/kitting" }; }).sort(function (a, b) { return b.v - a.v; });
    if (pr.length > 8) { var rest = pr.slice(7); pr = pr.slice(0, 7).concat([{ l: "Other " + rest.length + " models", v: sum(rest, function (r) { return r.v; }), href: "#/kitting" }]); }
    if (pr.length) out.push(chBars("chDeliver", "Fans still to deliver, by model", "Open sales orders, quantity not yet delivered", pr, qf, ["Model", "Fans"]));
  }
  if (o.kit && K && K.comps) {
    var z = { red: 0, yellow: 0, green: 0, na: 0, bad: 0 };
    Object.keys(K.comps).forEach(function (s) { z[zoneOf(s).z]++; });
    var zr = [{ l: "Red", icon: "🔴", v: z.red, c: "#dc3c3d" }, { l: "Yellow", icon: "🟡", v: z.yellow, c: "#fbb315" }, { l: "Green", icon: "🟢", v: z.green, c: "#0aac23" },
      { l: "No max level", icon: "⚪", v: z.na, c: "#9aa5b8" }].concat(z.bad ? [{ l: "Data issue", icon: "⚠️", v: z.bad, c: "#f18a59" }] : []);
    zr.forEach(function (r) { r.href = "#/kitting"; });
    out.push(chBars("chZones", "Stock items by buffer zone", "Stock against max level: red under ⅓, yellow ⅓–⅔, green above ⅔", zr, function (v) { return v + " item" + (v === 1 ? "" : "s"); }, ["Zone", "Items"]));
    var dm = byMonth(6, (window.MAXDB && MAXDB.all ? MAXDB.all("dispatch") : []), function (d) { return d.date; }, function (d) { return d.qty; });
    out.push(chCols("chDispatch", "Fans dispatched per month", "Dispatches less reversals — last 6 months", dm, function (v) { return qf(v); }, "#/k/dispatch"));
  }
  if (S && S.types) {
    var rows = [];
    Object.keys(S.types).forEach(function (k) {
      var t = S.types[k]; if (!canView(t.mod) || t.hidden) return;
      var v = [0, 0, 0], rs = S.recs(k).filter(function (d) { return d.docstatus !== 2; });
      rs.forEach(function (d) { var st = S.statusOf(t, d); v[ATTN[st] ? 0 : !d.docstatus || !CH_DONE.test(st) ? 1 : 2]++; });
      if (rs.length) rows.push({ l: t.plural, v: v, n: rs.length, href: "#/s/" + k });
    });
    rows.sort(function (a, b) { return b.v[0] - a.v[0] || b.n - a.n; });
    if (rows.length) out.push(chStack("chWork", "Records in your areas, by state", "Every register you can open", [{ l: "Needs attention", c: "#dc3c3d" }, { l: "Open / in progress", c: "#1457c7" }, { l: "Done / closed", c: "#a9b3c4", ink: "#13203a" }], rows.slice(0, 10)));
  }
  if (out.length) chTip();
  return out.length ? '<h2 class="dsec">Charts</h2><div class="dcharts">' + out.join("") + "</div>" : "";
}
function viewDashboard() {
  setTitle("Dashboard");
  var me = window.MAXDB && MAXDB.me ? MAXDB.me() || {} : {}, mods = myModules(), has = function (m) { return mods.indexOf(m) >= 0; };
  var core = canView("maxerp"), kit = core || canView("kit"), money$ = seesMoney(), S = window.MAXSUITE, who = operator();
  var kpi = function (n, k, href, cls) { return '<div class="kpi ' + (cls || "") + '" onclick="location.hash=\'' + href + '\'"><div class="n">' + n + '</div><div class="k">' + esc(k) + "</div></div>"; };
  var hr = new Date().getHours(), hello = hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
  var todo = [], tiles = [], cards = [], launch = [], recent = [];

  /* ---- MAX ERP core: sales, buying, accounts */
  if (core) {
    var so = docs("so").filter(function (d) { return d.docstatus === 1; }), openSO = so.filter(function (d) { return statusOf("so", d) !== "Completed"; });
    var toDeliverQty = sum(openSO, function (d) { return sum(d.lines, function (l) { return Math.max(0, num(l.qty) - num(l.delivered)); }); });
    var lateSO = openSO.filter(function (d) { return d.schedule && d.schedule < today(); }).length;
    var poOpen = docs("po").filter(function (d) { return d.docstatus === 1 && /Receive/.test(statusOf("po", d)); });
    var mrOpen = docs("mr").filter(function (d) { return d.docstatus === 1 && !/Ordered|Completed|Closed/.test(statusOf("mr", d)); }).length;
    tiles.push(kpi(openSO.length, "Open sales orders", "#/list/so"), kpi(qf(toDeliverQty), "Fans to deliver", "#/kitting", toDeliverQty ? "warn" : ""), kpi(poOpen.length, "POs awaiting receipt", "#/list/po"));
    if (lateSO) todo.push([3, "📑", lateSO + " sales order" + (lateSO > 1 ? "s are" : " is") + " past the delivery date", "#/list/so"]);
    if (mrOpen) todo.push([1, "📝", mrOpen + " material request" + (mrOpen > 1 ? "s" : "") + " not yet ordered", "#/list/mr"]);
    var mine = []; TXN.concat(["wo", "pay", "je"]).forEach(function (dt) { docs(dt).forEach(function (d) { if (!d.docstatus && d.owner === who) mine.push(d); }); });
    if (mine.length) todo.push([1, "✏️", "You have " + mine.length + " draft document" + (mine.length > 1 ? "s" : "") + " to finish", "#/list/" + (mine[0].doctype || "so")]);
    if (money$) {
      var ar = sum(docs("sinv").filter(function (d) { return d.docstatus === 1; }), function (d) { return Math.max(0, outstanding("sinv", d)); });
      var ap = sum(docs("pinv").filter(function (d) { return d.docstatus === 1; }), function (d) { return Math.max(0, outstanding("pinv", d)); });
      var since = addDays(today(), -30), sales30 = sum(docs("sinv").filter(function (d) { return d.docstatus === 1 && d.date >= since; }), function (d) { return d.net; });
      tiles.push(kpi(money(sales30), "Sales, last 30 days", "#/r/registers", "ok"), kpi(money(ar), "Receivable", "#/r/ar", ar ? "warn" : ""), kpi(money(ap), "Payable", "#/r/ap"));
    }
    if (canAdd("maxerp")) launch.push(["#/kitting", "✅ Check demand against stock", "Open sales orders run through the Kitting 360 engine"], ["#/new/so", "📑 New Sales Order", "Customer order for fan models"],
      ["#/new/mr", "📝 New Material Request", "Or raise one from shortages"], ["#/r/po-plan", "🧠 Bulk PO from Kitting", "Short items, supplier-wise, last price"], ["#/new/po", "🧾 New Purchase Order", "One-off order without Kitting"]);
    if (canAdd("maxerp") && money$) launch.push(["#/new/pay", "💰 Record a payment", "Receive from a customer or pay a supplier"]);
    TXN.concat(["wo", "pay", "je"]).forEach(function (dt) { if (!money$ && /^(pay|je|sinv|pinv)$/.test(dt)) return; docs(dt).forEach(function (d) { recent.push({ t: num(d.modified), name: d.name, type: DT[dt].label, party: d.partyName || d.modelName || "", date: d.date, amt: money$ && d.grand != null ? money(d.grand) : "", st: statusOf(dt, d), href: "#/form/" + dt + "/" + encodeURIComponent(d.name) }); }); });
  }
  /* ---- stores / kitting */
  if (kit && K && K.comps) {
    var skus = Object.keys(K.comps), red = skus.filter(function (s) { return zoneOf(s).z === "red"; }).length;
    tiles.push(kpi(red, "Items in red zone", "#/kitting", red ? "bad" : "ok"));
    if (red) todo.push([2, "🔴", red + " item" + (red > 1 ? "s are" : " is") + " in the red zone (below buffer)", "#/kitting"]);
    if (money$) tiles.push(kpi(money(sum(skus, function (s) { return Math.max(0, stockOf(s)) * valRate(s); })), "Stock value (last GRN rate)", "#/r/stock-balance"));
    var drift = dataIssues().length; if (drift && core) tiles.push(kpi(drift, "BOM items with stock data issues", "#/k/stock", "warn"));
    var gp = (window.MAXDB && MAXDB.all ? MAXDB.all("grnbills") : []).filter(function (b) { return b.status === "pending"; }).length;
    if (canAdd("maxerp")) { var tb = grnBills().filter(grnToBook).length + dispGroups().filter(dispToBook).length;
      if (tb) todo.push([2, "🔗", tb + " Kitting 360 GRN / dispatch" + (tb > 1 ? "es are" : " is") + " not yet booked on a PO / SO", "#/r/to-book"]); }
    if (gp && (canAdd("kit") || canAdd("maxerp"))) todo.push([2, "📥", gp + " GRN bill" + (gp > 1 ? "s are" : " is") + " waiting for verification", "#/k/grn"]);
    if (canAdd("kit") || canAdd("maxerp")) launch.push(["#/k/grn", "📥 GRN — Material In", "Receive material, read a bill photo"], ["#/s/asn_in", "📷 Receive an ASN", "Scan the supplier's QR"], ["#/k/dispatch", "📤 Dispatch — Material Out", "Send finished fans out"]);
  }
  /* ---- the suite modules: every doctype the person can see, with what needs attention */
  if (S && S.types) {
    var byMod = {};
    Object.keys(S.types).forEach(function (k) {
      var t = S.types[k]; if (!canView(t.mod) || t.hidden) return;
      var rs = S.recs(k).filter(function (d) { return d.docstatus !== 2; }), cnt = {}, att = 0, worst = 0;
      rs.forEach(function (d) { var st = S.statusOf(t, d); cnt[st] = (cnt[st] || 0) + 1; if (ATTN[st]) { att++; worst = Math.max(worst, ATTN[st]); } if (!d.docstatus && !t.register && d.owner === who) cnt._mine = (cnt._mine || 0) + 1;
        recent.push({ t: num(d.updated || d.created), name: d.name || d.code || d.title || (d.docstatus ? d.supplier || "" : "(draft)"), type: t.label, party: d.supplier || d.customer || d.jobber || d.vendor || d.title || "", date: d.date || "", amt: "", st: S.statusOf(t, d), href: S.link(k, d._id), suite: 1 }); });
      (byMod[t.mod] = byMod[t.mod] || []).push({ k: k, t: t, n: rs.length, cnt: cnt });
      if (att) todo.push([worst, (MOD_LABEL[t.mod] || ["•"])[0], t.plural + ": " + Object.keys(cnt).filter(function (x) { return ATTN[x]; }).map(function (x) { return cnt[x] + " " + x.toLowerCase(); }).join(", "), "#/s/" + k]);
      if (cnt._mine) todo.push([1, "✏️", "You have " + cnt._mine + " draft " + t.label.toLowerCase() + (cnt._mine > 1 ? "s" : "") + " to finish", "#/s/" + k]);
      if (canAdd(t.mod) && !t.noNew && !t.register) launch.push(["#/s/" + k + "/new", "➕ New " + t.label, (MOD_LABEL[t.mod] || ["", t.mod])[1]]);
    });
    if (canView("qc") && S.qcPending) { var qp = S.qcPending().length; if (qp) todo.push([2, "🔬", qp + " goods receipt line" + (qp > 1 ? "s are" : " is") + " waiting for inspection", "#/s/qc_pend"]); }
    Object.keys(byMod).forEach(function (m) {
      var L = MOD_LABEL[m] || ["•", m];
      cards.push('<div class="card dmod"><h3>' + L[0] + " " + esc(L[1]) + (modHome(m) ? ' <a href="' + modHome(m) + '" class="dgo">Open →</a>' : "") + "</h3>" +
        byMod[m].map(function (x) {
          var pills = Object.keys(x.cnt).filter(function (st) { return st[0] !== "_" && (ATTN[st] || /Draft|Open|Submitted|Under evaluation|Conditional/.test(st)); }).map(function (st) { return S.pill(st).replace("</span>", " " + x.cnt[st] + "</span>"); }).join(" ");
          return '<a class="drow" href="#/s/' + x.k + '"><span>' + esc(x.t.plural) + '</span><span class="dn">' + x.n + "</span>" + (pills ? '<span class="dp">' + pills + "</span>" : "") + "</a>";
        }).join("") + "</div>");
    });
  }
  /* ---- the rest of the modules: links only */
  ["bom", "bomcost", "tally", "gate", "core", "hr", "acc", "admin"].forEach(function (m) {
    if (!has(m) || (S && Object.keys(S.types).some(function (k) { return S.types[k].mod === m; }))) return;
    var h = modHome(m); if (!h) return; var L = MOD_LABEL[m];
    cards.push('<div class="card dmod"><h3>' + L[0] + " " + esc(L[1]) + ' <a href="' + h + '"' + (/^https:/.test(h) ? ' target="_blank" rel="noopener"' : "") + ' class="dgo">Open →</a></h3>' + (m === "admin" ? '<p class="hint" id="dAdm">Checking accounts waiting to be switched on…</p>' : "") + "</div>");
  });

  todo.sort(function (a, b) { return b[0] - a[0]; });
  recent.sort(function (a, b) { return b.t - a.t; });
  var roleTxt = me.role ? String(me.role).charAt(0) + String(me.role).slice(1).toLowerCase() : "";
  var modChips = mods.filter(function (m) { return MOD_LABEL[m]; }).map(function (m) { var h = modHome(m), L = MOD_LABEL[m]; return h ? '<a class="dchip" href="' + h + '"' + (/^https:/.test(h) ? ' target="_blank" rel="noopener"' : "") + ">" + L[0] + " " + esc(L[1]) + "</a>" : ""; }).join("");
  VIEW.innerHTML =
    '<div class="card dhello"><div><h2>' + hello + ", " + esc(String(who || "").split(" ")[0] || "there") + '</h2><div class="hint">' + (roleTxt ? '<span class="pill info">' + esc(roleTxt) + "</span> " : "") + (mods.length ? "Your dashboard shows the " + mods.length + " area" + (mods.length > 1 ? "s" : "") + " you work in." : "") + "</div></div>" +
      (modChips ? '<div class="dchips">' + modChips + "</div>" : "") + "</div>" +
    (kit && K && K.meta && K.meta.cutover && core ? '<div class="note"><b>One place for stock: MAX ERP.</b> Stock is the IMS as it stood at ' + esc(new Date(K.meta.cutover).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })) + ", plus every receipt, issue, dispatch and correction entered here since. <a href=\"#/r/ims-late\">IMS after cut-over →</a></div><div id=\"imsLate\"></div>" : "") +
    (SANDBOX ? '<div class="note" style="background:var(--warn-bg);color:#6b4e00"><b>Sample company.</b> Customers, suppliers, prices and documents here are made up for trying the system.</div>' : "") +
    dashNotes() +
    '<div class="card"><h2>Needs your attention</h2>' + (todo.length ? '<div class="dtodo">' + todo.slice(0, 14).map(function (x) { return '<a href="' + x[3] + '" class="dt' + x[0] + '"><span class="di">' + x[1] + "</span><span>" + esc(x[2]) + '</span><span class="dgo">→</span></a>'; }).join("") + "</div>" :
      '<p class="okc"><b>✓ All clear.</b> Nothing is overdue or waiting for you right now.</p>') + "</div>" +
    (tiles.length ? '<div class="grid kpis" style="margin-bottom:14px">' + tiles.join("") + "</div>" : "") +
    dashCharts({ core: core, kit: kit, money: money$ }) +
    (cards.length ? '<div class="dmods">' + cards.join("") + "</div>" : "") +
    (launch.length ? '<div class="card"><h2>Start something</h2><div class="launch">' + launch.slice(0, 12).map(function (x) { return '<a href="' + x[0] + '"><b>' + esc(x[1]) + "</b><small>" + esc(x[2]) + "</small></a>"; }).join("") + "</div></div>" : "") +
    (recent.length ? '<div class="card"><h2>Recent in your areas</h2><div class="tbl-wrap"><table><tr><th>Document</th><th>Type</th><th>Party</th><th>Date</th>' + (money$ ? '<th class="num">Amount</th>' : "") + "<th>Status</th></tr>" +
      recent.slice(0, 12).map(function (r) { return '<tr class="click" onclick="location.hash=\'' + r.href + '\'"><td>' + esc(r.name) + "</td><td>" + esc(r.type) + "</td><td>" + esc(r.party) + "</td><td>" + esc(r.date || "") + "</td>" + (money$ ? '<td class="num">' + esc(r.amt) + "</td>" : "") + "<td>" + (r.suite && S ? S.pill(r.st) : statusPill(r.st)) + "</td></tr>"; }).join("") + "</table></div></div>" : "");
  if (kit && core) showImsLate();
  if (has("admin") && $("#dAdm") && MAXDB.sb) MAXDB.sb.schema("adm").from("users").select("email", { count: "exact", head: true }).eq("is_active", false).is("archived_at", null).is("deactivated_at", null)
    .then(function (r) { var el = $("#dAdm"); if (!el) return; var n = r.count || 0; el.innerHTML = n ? '<b class="danger">' + n + " account" + (n > 1 ? "s are" : " is") + ' waiting to be switched on.</b> <a href="#/p/admin">Review →</a>' : "No accounts waiting to be switched on.";
      if (n) { var box = document.querySelector(".dtodo"); var a = '<a href="#/p/admin" class="dt3"><span class="di">🛡️</span><span>' + n + " new login" + (n > 1 ? "s" : "") + ' waiting for an Admin to switch on</span><span class="dgo">→</span></a>'; if (box) box.insertAdjacentHTML("afterbegin", a); } })
    .catch(function () { var el = $("#dAdm"); if (el) el.textContent = ""; });
}

/* --------------------------------------------------- demand vs kitting */
function openSOLines() {
  var out = [];
  docs("so").filter(function (d) { return d.docstatus === 1; }).forEach(function (d) {
    d.lines.forEach(function (l, i) { var pend = r3(num(l.qty) - num(l.delivered)); if (pend > 0) out.push({ so: d, l: l, i: i, pend: pend }); });
  });
  return out.sort(function (a, b) { return String(a.so.schedule || "").localeCompare(String(b.so.schedule || "")); });
}
function shortageFor(reqBySku) {
  return Object.keys(reqBySku).map(function (s) { var st = stockOf(s); return { sku: s, req: reqBySku[s], stock: st, short: r3(Math.max(0, reqBySku[s] - Math.max(st, 0))) }; })
    .filter(function (x) { return x.short > 0; });
}
function shortageTable(rows) {
  if (!rows.length) return '<p class="okc"><b>✓ Fully kitted</b> — every component is in stock for this demand.</p>';
  return '<div class="tbl-wrap"><table><tr><th>SKU</th><th>Component</th><th class="num">Required</th><th class="num">In stock</th><th class="num">Short</th><th>Buffer</th><th class="num">Last rate</th></tr>' +
    rows.map(function (x) { return "<tr><td>" + esc(x.sku) + "</td><td>" + esc(nameOf(x.sku)) + '</td><td class="num">' + qf(x.req) + '</td><td class="num ' + (x.stock <= 0 ? "danger" : "") + '">' + qf(x.stock) + '</td><td class="num danger"><b>' + qf(x.short) + "</b> " + esc(uomOf(x.sku)) + "</td><td>" + zonePill(x.sku) + '</td><td class="num">' + (valRate(x.sku) ? money(valRate(x.sku)) : "—") + "</td></tr>"; }).join("") + "</table></div>";
}
function viewKitting() {
  setTitle("Demand vs Kitting");
  var lines = openSOLines(), req = {};
  lines.forEach(function (x) { var m = K.modelMap[x.l.code]; if (m) m.bom.forEach(function (b) { req[b.sku] = (req[b.sku] || 0) + num(b.qty) * x.pend; }); });
  var short = shortageFor(req);
  VIEW.innerHTML = '<div class="card"><h2>Open sales-order demand, run through the Kitting 360 engine</h2>' +
    '<p class="hint">Each row is checked on its own against live Kitting 360 stock (as if it were the only order). The shortage list below adds all open demand together. Only positive stock is trusted, exactly as in Kitting 360.</p>' +
    (lines.length ? '<div class="tbl-wrap"><table><tr><th>Sales Order</th><th>Customer</th><th>Delivery</th><th>Model</th><th class="num">To deliver</th><th class="num">Can build now</th><th>Kitting</th><th></th></tr>' +
      lines.map(function (x) {
        var m = K.modelMap[x.l.code], k = m ? computeKit(m, x.pend) : null;
        var verdict = !k ? '<span class="pill bad">NO BOM</span>' : k.ok ? '<span class="pill ok">FULL KIT</span>' : k.maxBuild > 0 ? '<span class="pill warn">PARTIAL · ' + k.shortCount + " short</span>" : '<span class="pill bad">BLOCKED · ' + k.shortCount + " short</span>";
        return '<tr><td><a href="#/form/so/' + encodeURIComponent(x.so.name) + '">' + esc(x.so.name) + "</a></td><td>" + esc(x.so.partyName) + "</td><td>" + esc(x.so.schedule || "") + "</td><td>" + esc(nameOf(x.l.code)) + '</td><td class="num">' + qf(x.pend) + '</td><td class="num">' + (k ? qf(k.maxBuild) : "—") + "</td><td>" + verdict + '</td><td><a class="btn sm ghost" href="#/new/wo/' + encodeURIComponent(x.so.name) + "/" + x.i + '">Work Order</a></td></tr>';
      }).join("") + "</table></div>" : '<p class="hint">No open sales orders. <a href="#/new/so">Create one</a>.</p>') + "</div>" +
    '<div class="card"><h2>Total shortage for all open orders</h2>' + shortageTable(short) +
    (short.length ? '<div class="actions" style="margin-top:10px"><button class="btn" id="mkMR">📝 Raise Material Request for the shortage</button>' + (canAdd("maxerp") ? '<a class="btn" href="#/r/po-plan">🧠 Make POs supplier-wise</a>' : "") + "</div>" : "") + "</div>" +
    '<div class="card"><h2>Kitting 360 buffer — items to replenish</h2><p class="hint">Items in the red zone (under a third of their buffer max) or with no stock, topped up to max — the Kitting 360 replenishment rule.</p>' + bufferTable() + "</div>";
  var b = $("#mkMR"); if (b) b.onclick = function () { draftMR(short.map(function (x) { return { sku: x.sku, qty: x.short }; }), "Shortage against open sales orders"); };
  var b2 = $("#mkMRbuf"); if (b2) b2.onclick = function () { draftMR(bufferNeeds().map(function (x) { return { sku: x.sku, qty: x.need }; }), "Kitting 360 buffer replenishment (red zone → max)"); };
}
function bufferNeeds() {
  return Object.keys(K.comps).map(function (s) { var z = zoneOf(s), mx = maxOf(s); return { sku: s, z: z, need: r3(Math.max(0, mx - Math.max(0, stockOf(s)))) }; })
    .filter(function (x) { return x.z.z === "red" && x.need > 0; })
    .sort(function (a, b) { return (a.z.p || 0) - (b.z.p || 0); });
}
function dataIssues() { return Object.keys(K.comps).filter(function (s) { return usage()[s] && !relStock(stockOf(s)); }); }
function bufferTable() {
  var n = bufferNeeds(), bad = dataIssues();
  var badNote = bad.length ? '<p class="hint"><span class="pill bad">DATA</span> ' + bad.length + ' BOM items show ' + (countedStock() ? "negative" : "zero or negative") + ' stock. Kitting 360 treats that as a stock data error and leaves them out of its verdict, so they are not ordered here either — correct them in <a href="#/k/correct">Stock Correction</a> (see them in <a href="#/k/stock">Live Inventory</a>).</p>' : "";
  if (!n.length) return '<p class="okc">✓ Nothing in the red zone.</p>' + badNote;
  return '<div class="tbl-wrap" style="max-height:360px;overflow:auto"><table><tr><th>SKU</th><th>Item</th><th class="num">Stock</th><th class="num">Max</th><th class="num">Order</th><th>Zone</th></tr>' +
    n.map(function (x) { return "<tr><td>" + esc(x.sku) + "</td><td>" + esc(nameOf(x.sku)) + '</td><td class="num">' + qf(stockOf(x.sku)) + '</td><td class="num">' + qf(maxOf(x.sku)) + '</td><td class="num"><b>' + qf(x.need) + "</b> " + esc(uomOf(x.sku)) + "</td><td>" + zonePill(x.sku) + "</td></tr>"; }).join("") +
    '</table></div><div class="actions" style="margin-top:10px"><button class="btn" id="mkMRbuf">📝 Raise Material Request for ' + n.length + " items</button></div>" + badNote;
}
function draftMR(rows, remarks, fromDoc) {
  var d = newDoc("mr"); d.remarks = remarks || ""; if (fromDoc) d.fromDoc = fromDoc;
  rows.forEach(function (r) { if (num(r.qty) > 0 && K.comps[r.sku]) d.lines.push(lineFor("mr", r.sku, Math.ceil(num(r.qty) * 1000) / 1000)); });
  if (!d.lines.length) { toast("Nothing to request"); return; }
  PENDING_NEW = d; go("#/new/mr/draft");
}
var PENDING_NEW = null;

/* ------------------------------------------------------------- list view */
function viewList(dt) {
  var D = DT[dt]; setTitle(D.label + "s");
  var all = docs(dt);
  var statuses = {}; all.forEach(function (d) { statuses[statusOf(dt, d)] = 1; });
  VIEW.innerHTML = '<div class="card"><div class="docbar"><h2>' + esc(D.label) + 's</h2><span class="mutedc">' + all.length + ' total</span><div style="flex:1"></div><a class="btn" href="#/new/' + dt + '">+ New ' + esc(D.label) + "</a></div>" +
    '<div class="row" style="margin-bottom:10px"><div class="fld"><label>Search</label><input id="lq" placeholder="Name, party, item…"></div><div class="fld" style="max-width:220px"><label>Status</label><select id="ls"><option value="">All</option>' +
    Object.keys(statuses).map(function (s) { return "<option>" + esc(s) + "</option>"; }).join("") + '</select></div></div><div class="tbl-wrap" id="lt"></div></div>';
  function draw() {
    var q = $("#lq").value.trim().toLowerCase(), st = $("#ls").value;
    var rows = all.filter(function (d) {
      if (st && statusOf(dt, d) !== st) return false;
      if (!q) return true;
      return [d.name, d.partyName, d.model, d.remarks, d.modelName].concat((d.lines || []).map(function (l) { return l.code + " " + l.name; })).join(" ").toLowerCase().indexOf(q) >= 0;
    });
    var amt = function (d) { return d.grand != null ? money(d.grand) : d.amount != null ? money(d.amount) : d.qty != null ? qf(d.qty) + " nos" : ""; };
    $("#lt").innerHTML = rows.length ? "<table><tr><th>Name</th><th>" + (D.party ? "Party" : dt === "wo" ? "Model" : "Detail") + "</th><th>Date</th><th class=\"num\">" + (dt === "wo" ? "Qty" : "Amount") + "</th>" + (D.invoice ? '<th class="num">Outstanding</th>' : "") + "<th>Status</th></tr>" +
      rows.map(function (d) {
        return '<tr class="click" data-n="' + esc(d.name) + '"><td><b>' + esc(d.name) + "</b></td><td>" + esc(d.partyName || d.modelName || d.remarks || (d.lines ? d.lines.length + " items" : "")) + "</td><td>" + esc(d.date) + '</td><td class="num">' + amt(d) + "</td>" +
          (D.invoice ? '<td class="num">' + (d.docstatus === 1 ? money(outstanding(dt, d)) : "") + "</td>" : "") + "<td>" + statusPill(statusOf(dt, d)) + "</td></tr>";
      }).join("") + "</table>" : '<p class="hint">No ' + esc(D.label.toLowerCase()) + "s" + (q || st ? " match." : " yet.") + "</p>";
    $$("#lt tr.click").forEach(function (tr) { tr.onclick = function () { go("#/form/" + dt + "/" + encodeURIComponent(tr.getAttribute("data-n"))); }; });
  }
  $("#lq").oninput = draw; $("#ls").onchange = draw; draw();
}

/* ------------------------------------------------------------- forms */
function openForm(dt, name, a, b) {
  var d;
  if (name) { d = getDoc(dt, name); if (!d) { VIEW.innerHTML = errBox(DT[dt].label + " " + name + " not found."); return; } d = clone(d); }
  else if (a === "draft" && PENDING_NEW && PENDING_NEW.doctype === dt) { d = PENDING_NEW; PENDING_NEW = null; }
  else if (a === "draft") { go("#/list/" + dt); return; }
  else if (a && dt === "wo") { d = newWO(a, num(b)); }
  else if (a === "from" && b) { var parts = b.split("~"); var src = getDoc(parts[0], parts[1]); d = src ? makeFrom(parts[0], src, dt) : newDoc(dt); }
  else d = dt === "wo" ? newWO() : dt === "pay" ? newPay() : dt === "je" ? newJE() : newDoc(dt);
  FORM = { dt: dt, doc: d, dirty: !name && !!(d.lines && d.lines.length) };
  if (dt === "wo") return formWO();
  if (dt === "pay") return formPay();
  if (dt === "je") return formJE();
  formTxn();
}
function markDirty() { if (FORM) FORM.dirty = true; }

/* Validate, name and write one document (and, on submit, its stock + ledger) in one transaction. */
async function commit(dt, d, submit) {
    if (submit && dt === "po" && window.MAXSRM) { var blockedWhy = MAXSRM.poBlock(d.party, d.partyName); if (blockedWhy) throw new Error(blockedWhy); }
    if (submit && dt === "pr" && d.grnBill && docs("pr").some(function (x) { return x.grnBill === d.grnBill && x.docstatus === 1 && x.name !== d.name; })) throw new Error("This Kitting 360 GRN is already booked on another Purchase Receipt.");
    if (submit && dt === "dn" && d.dispatchTs && docs("dn").some(function (x) { return String(x.dispatchTs) === String(d.dispatchTs) && x.docstatus === 1 && x.name !== d.name; })) throw new Error("This Kitting 360 dispatch is already booked on another Delivery Note.");
    if (dt === "wo") validateWO(d); else if (dt === "pay") validatePay(d); else if (dt === "je") validateJE(d); else { calc(dt, d); validateTxn(dt, d); }
    var ops = [];
    if (!d.name) {
      // shared database: the company's own series (PO/DEPL/26-27/0001 …), shared with Kraya and the portal
      d.name = MAXDB.mode === "database" ? await MAXDB.sb.rpc("maxerp_next_code", { p_doctype: dt }).then(function (r) { if (r.error) throw new Error(r.error.message); return r.data; })
                                         : nextName(dt, ops);
      d.created = Date.now(); d.owner = operator();
    }
    d.lines && d.lines.forEach(function (l, i) { l.idx = i; });
    d.modified = Date.now();
    if (submit) {
      d.docstatus = 1; d.submittedBy = operator(); d.submittedAt = Date.now();
      if (TXN.indexOf(dt) >= 0) ops = ops.concat(submitOps(dt, d));
      else if (dt === "pay") ops = ops.concat(payOps(d));
      else if (dt === "je") ops = ops.concat(jeOps(d));
    }
    ops.push({ path: docPath(dt, d.name), data: d });
    await MAXDB.batch(ops);
    C = {};
    return d;
}
var SAVING = false;   // a second click while the first save is still writing must not make a second document
async function saveDoc(submit) {
  if (SAVING) return;
  SAVING = true; try { await saveDoc0(submit); } finally { SAVING = false; }
}
async function saveDoc0(submit) {
  var dt = FORM.dt, d = FORM.doc;
  try {
    await commit(dt, d, submit);
    FORM.dirty = false;
    toast(submit ? DT[dt].label + " " + d.name + " submitted ✓" : "Saved " + d.name);
    var target = "#/form/" + dt + "/" + encodeURIComponent(d.name);
    if (location.hash === target) { C = {}; render(); } else go(target);
  } catch (e) {
    if (submit && !getDoc(dt, d.name)) { /* never written */ }
    if (submit) d.docstatus = 0;
    if (!getDoc(dt, d.name)) d.name = "";
    C = {};
    showErr(e);
  }
}
async function cancelDoc() {
  var dt = FORM.dt, d = getDoc(dt, FORM.doc.name);
  if (!d || d.docstatus !== 1) return;
  if (!(await ask("Cancel " + DT[dt].label + " " + d.name + "? Its stock and ledger postings will be reversed.", { ok: "Cancel document", cancel: "Keep it", danger: true }))) return;
  try {
    var ops = TXN.indexOf(dt) >= 0 ? cancelOps(dt, d) : (function () { var deps = dependents(d); if (deps.length) throw new Error("Cancel these first:\n" + deps.join("\n")); var o = []; cancelGL(o, d.name); return o; })();
    d.docstatus = 2; d.cancelledBy = operator(); d.cancelledAt = Date.now(); d.modified = Date.now();
    ops.push({ path: docPath(dt, d.name), data: d });
    await MAXDB.batch(ops);
    toast(d.name + " cancelled"); C = {}; FORM.dirty = false; render();
  } catch (e) { showErr(e); }
}
async function deleteDraft() {
  var d = FORM.doc;
  if (!d.name) { FORM.dirty = false; go("#/list/" + FORM.dt); return; }
  if (!(await ask("Delete draft " + d.name + "?", { ok: "Delete", danger: true }))) return;
  await MAXDB.batch([{ path: docPath(FORM.dt, d.name), data: undefined }]);
  C = {}; FORM.dirty = false; toast("Deleted"); go("#/list/" + FORM.dt);
}
function docBar(dt, d, extra) {
  var st = statusOf(dt, d), sub = d.docstatus === 1, draft = !d.docstatus;
  var make = (MAKE[dt] || []).filter(function () { return sub; });
  return '<div class="docbar"><a href="#/list/' + dt + '" class="btn sm ghost">←</a><h2>' + esc(d.name || "New " + DT[dt].label) + "</h2>" + statusPill(st) +
    '<div style="flex:1"></div><div class="actions">' +
    (draft ? '<button class="btn ghost" id="bSave">Save</button><button class="btn" id="bSubmit">Submit</button><button class="btn ghost" id="bDel">' + (d.name ? "Delete" : "Discard") + "</button>" : "") +
    (extra || "") +
    (sub && (dt === "pinv" || dt === "sinv") && canAdd("maxerp") && seesMoney() && outstanding(dt, d) > 0.005 ? '<button class="btn" id="bPayNow">' + (dt === "sinv" ? "Receive payment" : "Record payment") + "</button>" : "") +
    (make.length ? '<div class="menu" id="mkMenu"><button class="btn" id="mkBtn">Create ▾</button><div class="menu-pop">' + make.map(function (m) {
      if (m[0] === "wo" && d.lines && d.lines.length > 1) return d.lines.map(function (l, i) { return num(l.qty) - num(l.delivered) > 0 ? '<button data-mk="wo:' + i + '">Work Order — ' + esc(l.name || l.code) + "</button>" : ""; }).join("");
      return '<button data-mk="' + m[0] + '">' + esc(DT[m[0]].label) + "</button>"; }).join("") + "</div></div>" : "") +
    ((sub || d.docstatus === 2) && !SANDBOX ? '<button class="btn ghost" id="bPrint">Print</button>' : "") +
    (sub && dt !== "je" && dt !== "pay" ? '<button class="btn ghost" id="bTask">Assign in DomeBox</button>' : "") +
    (sub ? '<button class="btn ghost bad" style="color:var(--bad);border-color:var(--bad)" id="bCancel">Cancel</button>' : "") +
    "</div></div><div id=\"formErr\"></div>";
}
function wireDocBar(dt, d) {
  var x;
  if ((x = $("#bSave"))) x.onclick = function () { saveDoc(false); };
  if ((x = $("#bSubmit"))) x.onclick = function () { ask("Submit " + (d.name || "this " + DT[dt].label) + "? A submitted document cannot be edited, only cancelled.", { ok: "Submit" }).then(function (y) { if (y) saveDoc(true); }); };
  if ((x = $("#bDel"))) x.onclick = deleteDraft;
  if ((x = $("#bCancel"))) x.onclick = cancelDoc;
  if ((x = $("#bTask"))) x.onclick = function () { assignInDomeBox(dt, getDoc(dt, d.name) || d); };
  if ((x = $("#bPayNow"))) x.onclick = function () { payFor(dt, d.name); };
  if ((x = $("#bPrint"))) x.onclick = function () { printDoc(dt, getDoc(dt, d.name) || d); };
  if ((x = $("#mkBtn"))) x.onclick = function (e) { e.stopPropagation(); $("#mkMenu").classList.toggle("open"); };
  $$("[data-mk]").forEach(function (bt) {
    bt.onclick = function () {
      var to = bt.getAttribute("data-mk");
      if (/^wo/.test(to)) { go("#/new/wo/" + encodeURIComponent(d.name) + "/" + (to.split(":")[1] || 0)); return; }
      var nd = makeFrom(dt, d, to);
      if (!nd.lines.length) { toast("Nothing left to " + (to === "pr" ? "receive" : to === "dn" ? "deliver" : to === "po" ? "order" : "bill") + " on " + d.name); return; }
      PENDING_NEW = nd; go("#/new/" + to + "/draft");
    };
  });
}
document.addEventListener("click", function () { $$(".menu.open").forEach(function (m) { m.classList.remove("open"); }); });

function refLink(name) {
  var dt = TXN.concat(["wo", "pay", "je"]).filter(function (t) { return getDoc(t, name); })[0];
  if (dt) return '<a href="#/form/' + dt + "/" + encodeURIComponent(name) + '">' + esc(DT[dt].label + " " + name) + "</a>";
  var S = window.MAXSUITE, k = S && Object.keys(S.types).filter(function (x) { return canView(S.types[x].mod) && S.get(S.types[x].coll, name); })[0];
  return k ? '<a href="' + S.link(k, name) + '">' + esc(S.types[k].label + " " + name) + "</a>" : esc(name);
}
function connections(d) {
  if (window.MAXFLOW) {
    var tk0 = tasksFor(d.name);
    return MAXFLOW.card("e:" + d.doctype + ":" + d.name) + (tk0.length ? '<div class="card"><h2>DomeBox tasks</h2><div class="flow">' + tk0.map(function (t) { return "<span>✅ " + esc(t.title) + " → <b>" + esc(t.assigneeName) + "</b>" + (t.due ? " · due " + esc(t.due) : "") + "</span>"; }).join("") + "</div></div>" : "");
  }
  var out = [];
  TXN.concat(["wo"]).forEach(function (dt) {
    docs(dt).forEach(function (x) {
      if (x.name === d.name || x.docstatus === 2) return;
      var hit = (x.lines || []).some(function (l) { return [l.mr, l.root, l.src].some(function (r) { return r && r.name === d.name; }); }) || x.so === d.name;
      if (!hit && d.lines) hit = d.lines.some(function (l) { return [l.mr, l.root, l.src].some(function (r) { return r && r.name === x.name; }); });
      if (hit) out.push({ dt: dt, d: x });
    });
  });
  docs("pay").forEach(function (p) { if (p.docstatus !== 2 && (p.refs || []).some(function (r) { return r.name === d.name && num(r.allocated) > 0; })) out.push({ dt: "pay", d: p }); });
  var tk = tasksFor(d.name);
  if (tk.length) return (out.length ? connections_list(out) : "") + '<div class="card"><h2>DomeBox tasks</h2><div class="flow">' + tk.map(function (t) { return "<span>✅ " + esc(t.title) + " → <b>" + esc(t.assigneeName) + "</b>" + (t.due ? " · due " + esc(t.due) : "") + "</span>"; }).join("") + "</div></div>";
  if (!out.length) return "";
  return connections_list(out);
}
function connections_list(out) {
  return '<div class="card"><h2>Connections</h2><div class="flow">' + out.map(function (c) { return '<span><a href="#/form/' + c.dt + "/" + encodeURIComponent(c.d.name) + '">' + esc(DT[c.dt].label + " " + c.d.name) + "</a> " + statusPill(statusOf(c.dt, c.d)) + "</span>"; }).join("") + "</div></div>";
}

/* transaction form: MR, PO, PR, PI, SO, DN, SI */
function progressCols(dt) { return { mr: ["ordered"], po: ["received", "billed"], so: ["delivered", "billed"], pr: ["billed"], dn: ["billed"] }[dt] || []; }
function formTxn() {
  var dt = FORM.dt, d = FORM.doc, D = DT[dt], ro = d.docstatus !== 0;
  calc(dt, d);
  setTitle((d.name || "New " + D.label));
  var dis = ro ? " disabled" : "";
  var prog = d.docstatus === 1 ? progressCols(dt) : [];
  var f = function (label, html) { return '<div class="fld"><label>' + label + "</label>" + html + "</div>"; };
  var hdr = "";
  if (D.party) hdr += f(D.party === "supplier" ? "Supplier" : "Customer", '<input id="fParty" list="dl-' + D.party + '" value="' + esc(d.partyName) + '"' + dis + ' placeholder="Type to search">') +
    f("GSTIN", '<input value="' + esc(d.gstin || "") + '" disabled id="fGstin">');
  hdr += f("Date", '<input type="date" id="fDate" value="' + esc(d.date) + '"' + dis + ">");
  if (D.sched) hdr += f(D.sched, '<input type="date" id="fSched" value="' + esc(d.schedule || "") + '"' + dis + ">");
  if (D.invoice) hdr += f("Due date", '<input type="date" id="fDue" value="' + esc(d.due || "") + '"' + dis + ">");
  if (dt === "pinv") hdr += f("Supplier invoice no.", '<input id="fBill" value="' + esc(d.billNo || "") + '"' + dis + ">") + f("Supplier invoice date", '<input type="date" id="fBillDate" value="' + esc(d.billDate || "") + '"' + dis + ">");
  if (D.tax) hdr += f("GST %", '<input type="number" step="0.01" min="0" max="28" id="fTax" value="' + esc(d.taxRate) + '"' + dis + ">");
  if (D.invoice) hdr += f("Update stock", '<label style="text-transform:none;font-weight:400;display:flex;gap:6px;align-items:center;padding:7px 0"><input type="checkbox" id="fUpd" style="width:auto"' + (d.updateStock ? " checked" : "") + dis + "> " +
    (dt === "pinv" ? "Receive the goods on this invoice (no separate Purchase Receipt)" : "Deliver on this invoice (no separate Delivery Note)") + "</label>");
  var flowNote = { pr: "Submitting posts a GRN to Kitting 360: stock goes up and the bill shows in its GRN register.",
    dn: "Submitting posts a dispatch to Kitting 360: every BOM component of each fan is deducted (backflush).",
    pinv: "Without “Update stock”, bill only what a Purchase Receipt has already brought in.",
    sinv: "Without “Update stock”, deliver with a Delivery Note.",
    mr: "Raise from Demand vs Kitting to fill it from shortages, then Create → Purchase Order." }[dt];
  VIEW.innerHTML = datalists() + '<div class="card">' + docBar(dt, d) +
    (flowNote && !ro ? '<div class="note">' + esc(flowNote) + "</div>" : "") +
    (d.against ? '<p class="hint">Made from ' + refLink(d.against) + "</p>" : "") + (d.fromDoc ? '<p class="hint">Raised for ' + refLink(d.fromDoc) + "</p>" : "") +
    (d.grnBill ? '<p class="hint">Booked from Kitting 360 GRN <a href="#/flow/g/' + encodeURIComponent(d.grnBill) + '">' + esc(d.grnBill) + '</a> — stock was received there, this receipt does not add it again.</p>' : "") +
    (d.dispatchTs ? '<p class="hint">Booked from a <a href="#/flow/d/' + esc(d.dispatchTs) + '">Kitting 360 dispatch</a> — stock went out there, this delivery does not deduct it again.</p>' : "") +
    '<div class="row">' + hdr + "</div></div>" +
    '<div class="card"><h2>Items <span class="mutedc" style="font-weight:400;font-size:12px">— ' + (D.kind === "fg" ? "fan models from Kitting 360 BOMs" : "components from the Kitting 360 item master") + "</span></h2>" +
    '<div class="tbl-wrap"><table id="lines"><thead><tr><th>#</th><th style="min-width:170px">' + (D.kind === "fg" ? "Model" : "SKU") + "</th><th>Description</th><th>UOM</th><th class=\"num\">Qty</th>" +
    (D.rate ? '<th class="num">Rate</th><th class="num">Amount</th>' : "") + (D.kind === "item" ? '<th class="num">Stock</th>' : '<th class="num">Can build</th>') +
    prog.map(function (p) { return '<th class="num">' + p + "</th>"; }).join("") + (ro ? "" : "<th></th>") + "</tr></thead><tbody></tbody></table></div>" +
    (ro ? "" : '<div class="actions" style="margin-top:8px"><button class="btn sm ghost" id="addRow">+ Add row</button></div>') +
    '<div class="row" style="margin-top:12px"><div class="fld"><label>Remarks</label><textarea id="fRem" rows="2"' + dis + ">" + esc(d.remarks || "") + '</textarea></div><table class="totals" id="tots"></table></div></div>' +
    ((dt === "so" && d.docstatus === 1) || (dt === "dn" && d.docstatus === 0 && d.lines.length) ? kitPanel(d, dt === "so") : "") +
    (d.name ? connections(d) : "");
  drawLines(); drawTotals(); wireDocBar(dt, d);
  if (ro) return;
  var bind = function (id, fn) { var el = $(id); if (el) el.addEventListener("change", function () { fn(el); markDirty(); drawTotals(); }); };
  bind("#fParty", function (el) { var p = findParty(D.party, el.value); setParty(d, p); $("#fGstin").value = d.gstin || ""; if ($("#fDue")) $("#fDue").value = d.due || ""; if (!p && el.value) showErr(new Error("“" + el.value + "” is not a " + D.party + ". Pick one from the list, or add it under " + (D.party === "supplier" ? "Suppliers." : "Customers."))); else $("#formErr").innerHTML = ""; calc(dt, d); });
  bind("#fDate", function (el) { d.date = el.value; });
  bind("#fSched", function (el) { d.schedule = el.value; });
  bind("#fDue", function (el) { d.due = el.value; });
  bind("#fBill", function (el) { d.billNo = el.value.trim(); });
  bind("#fBillDate", function (el) { d.billDate = el.value; });
  bind("#fTax", function (el) { d.taxRate = num(el.value); });
  bind("#fUpd", function (el) { d.updateStock = el.checked; });
  bind("#fRem", function (el) { d.remarks = el.value; });
  $("#addRow").onclick = function () { d.lines.push({ code: "", name: "", uom: "", qty: 1, rate: 0 }); markDirty(); drawLines(); var ins = $$("#lines tbody input[data-f=code]"); if (ins.length) ins[ins.length - 1].focus(); };
}
function drawLines() {
  var dt = FORM.dt, d = FORM.doc, D = DT[dt], ro = d.docstatus !== 0, dis = ro ? " disabled" : "";
  var prog = d.docstatus === 1 ? progressCols(dt) : [];
  var tb = $("#lines tbody");
  tb.innerHTML = d.lines.map(function (l, i) {
    var avail = D.kind === "item" ? '<span class="' + (stockOf(l.code) <= 0 ? "danger" : "") + '">' + (K.comps[l.code] ? qf(stockOf(l.code)) : "—") + "</span>" : (K.modelMap[l.code] ? qf(computeKit(K.modelMap[l.code], 1).maxBuild) : "—");
    var locked = !!(l.root || l.src || l.mr);
    return "<tr><td>" + (i + 1) + '</td><td><input data-i="' + i + '" data-f="code" list="dl-' + (D.kind === "fg" ? "fg" : "item") + '" value="' + esc(l.code) + '"' + (ro || locked ? " disabled" : "") + "></td>" +
      "<td>" + esc(l.name) + (l.root && l.root.name !== d.against ? '<div class="mutedc" style="font-size:11px">' + esc(l.root.name) + "</div>" : "") + "</td><td>" + esc(l.uom) + "</td>" +
      '<td class="num"><input type="number" step="any" min="0" data-i="' + i + '" data-f="qty" value="' + esc(l.qty) + '" style="width:100px;text-align:right"' + dis + "></td>" +
      (D.rate ? '<td class="num"><input type="number" step="any" min="0" data-i="' + i + '" data-f="rate" value="' + esc(l.rate) + '" style="width:110px;text-align:right"' + dis + '></td><td class="num" data-amt="' + i + '">' + money(l.amount) + "</td>" : "") +
      '<td class="num">' + avail + "</td>" +
      prog.map(function (p) { return '<td class="num">' + qf(l[p] || 0) + "</td>"; }).join("") +
      (ro ? "" : '<td><button class="btn sm ghost" data-del="' + i + '" title="Remove">×</button></td>') + "</tr>";
  }).join("") || '<tr><td colspan="9" class="mutedc">No items yet.</td></tr>';
  if (ro) return;
  $$("#lines input").forEach(function (inp) {
    var i = +inp.getAttribute("data-i"), f = inp.getAttribute("data-f");
    inp.addEventListener("input", function () {
      if (f === "code") return;
      d.lines[i][f] = num(inp.value); markDirty(); calc(dt, d);
      var a = $('[data-amt="' + i + '"]'); if (a) a.textContent = money(d.lines[i].amount); drawTotals();
    });
    if (f === "code") inp.addEventListener("change", function () {
      var code = inp.value.trim(), up = code.toUpperCase();
      if (D.kind === "item" && !K.comps[code]) { Object.keys(K.comps).some(function (s) { if (s.toUpperCase() === up || K.comps[s].name.toUpperCase() === up) { code = s; return true; } }); }
      if (D.kind === "fg" && !K.modelMap[code]) { K.models.some(function (m) { if (m.id.toUpperCase() === up || m.name.toUpperCase() === up) { code = m.id; return true; } }); }
      var keepQty = num(d.lines[i].qty) || 1;
      d.lines[i] = lineFor(dt, code, keepQty);
      if (!(D.kind === "fg" ? K.modelMap[code] : K.comps[code])) d.lines[i].name = "⚠ not in Kitting 360";
      markDirty(); calc(dt, d); drawLines(); drawTotals();
    });
  });
  $$("#lines [data-del]").forEach(function (b) { b.onclick = function () { d.lines.splice(+b.getAttribute("data-del"), 1); markDirty(); calc(dt, d); drawLines(); drawTotals(); }; });
}
function drawTotals() {
  var dt = FORM.dt, d = FORM.doc, D = DT[dt]; calc(dt, d);
  var t = $("#tots"); if (!t) return;
  if (!D.rate) { t.innerHTML = "<tr><td>Total quantity</td><td class=\"num\"><b>" + qf(sum(d.lines, function (l) { return l.qty; })) + "</b></td></tr>"; return; }
  t.innerHTML = "<tr><td>Net total</td><td class=\"num\">" + money(d.net) + "</td></tr>" +
    d.taxes.map(function (x) { return "<tr><td>" + esc(x.account.replace(/^(Input|Output) /, "")) + " @ " + x.rate + "%</td><td class=\"num\">" + money(x.amount) + "</td></tr>"; }).join("") +
    '<tr><td><b>Grand total</b></td><td class="num"><b>' + money(d.grand) + "</b></td></tr>" +
    (D.invoice && d.docstatus === 1 ? '<tr><td>Outstanding</td><td class="num"><b>' + money(outstanding(dt, d)) + "</b></td></tr>" : "") +
    (d.cogs ? '<tr><td class="mutedc">Cost of goods (BOM)</td><td class="num mutedc">' + money(d.cogs) + "</td></tr>" : "");
}
function kitPanel(d, pendingOnly) {
  var req = {}, any = false;
  d.lines.forEach(function (l) { var q = pendingOnly ? num(l.qty) - num(l.delivered) : num(l.qty); var m = K.modelMap[l.code]; if (m && q > 0) { any = true; m.bom.forEach(function (b) { req[b.sku] = (req[b.sku] || 0) + num(b.qty) * q; }); } });
  if (!any || d.docstatus === 2) return "";
  var short = shortageFor(req);
  setTimeout(function () { var b = $("#kitMR"); if (b) b.onclick = function () { draftMR(short.map(function (x) { return { sku: x.sku, qty: x.short }; }), "Shortage for " + d.name, d.name); }; }, 0);
  return '<div class="card"><h2>Kitting 360 check' + (pendingOnly ? " — quantity still to deliver" : "") + "</h2>" + shortageTable(short) +
    (short.length ? '<div class="actions" style="margin-top:10px"><button class="btn" id="kitMR">📝 Material Request for this shortage</button></div>' : "") + "</div>";
}

/* ---------------------------------------------------------- work order */
function newWO(soName, idx) {
  var d = { doctype: "wo", name: "", docstatus: 0, date: today(), model: "", modelName: "", qty: 1, produced: 0, log: [], so: "", planned: addDays(today(), 1), remarks: "" };
  var so = soName && getDoc("so", soName);
  if (so && so.lines[idx]) { var l = so.lines[idx]; d.so = so.name; d.model = l.code; d.modelName = l.name; d.qty = Math.max(1, r3(num(l.qty) - num(l.delivered))); d.planned = so.schedule || d.planned; }
  return d;
}
function validateWO(d) {
  var e = [];
  if (!K.modelMap[d.model]) e.push("Choose a fan model that has a Kitting 360 BOM.");
  if (!(num(d.qty) > 0)) e.push("Quantity must be more than zero.");
  if (e.length) throw new Error(e.join("\n"));
}
function formWO() {
  var d = FORM.doc, ro = d.docstatus !== 0, dis = ro ? " disabled" : "";
  setTitle(d.name || "New Work Order");
  var m = K.modelMap[d.model], k = m ? computeKit(m, Math.max(0, num(d.qty) - num(d.produced))) : null;
  var canProduce = d.docstatus === 1 && num(d.produced) < num(d.qty);
  VIEW.innerHTML = datalists() + '<div class="card">' + docBar("wo", d, canProduce ? '<button class="btn ok" id="bProd">Record production</button>' : "") +
    '<div class="note">Kitting 360 backflushes components when fans are <b>dispatched</b>, so a Work Order checks the kit and tracks production but does not move stock — the Delivery Note does. This keeps stock identical in both screens.</div>' +
    '<div class="row"><div class="fld"><label>Model</label><input id="wModel" list="dl-fg" value="' + esc(d.model) + '"' + dis + '></div><div class="fld"><label>Description</label><input disabled value="' + esc(d.modelName) + '"></div>' +
    '<div class="fld"><label>Quantity</label><input type="number" min="1" step="1" id="wQty" value="' + esc(d.qty) + '"' + dis + '></div><div class="fld"><label>Planned start</label><input type="date" id="wPlan" value="' + esc(d.planned) + '"' + dis + ">" +
    '</div><div class="fld"><label>Sales Order</label><div style="padding:7px 0">' + (d.so ? refLink(d.so) : "—") + '</div></div><div class="fld"><label>Produced</label><input disabled value="' + qf(d.produced) + " of " + qf(d.qty) + '"></div></div>' +
    '<div class="row" style="margin-top:10px"><div class="fld"><label>Remarks</label><textarea id="wRem" rows="2"' + dis + ">" + esc(d.remarks || "") + "</textarea></div></div></div>" +
    (k ? '<div class="card"><h2>Kitting 360 check — ' + qf(Math.max(0, num(d.qty) - num(d.produced))) + " to build · can build " + qf(k.maxBuild) + " now</h2>" +
      '<div class="tbl-wrap" style="max-height:420px;overflow:auto"><table><tr><th>SKU</th><th>Component</th><th class="num">Per fan</th><th class="num">Required</th><th class="num">Stock</th><th class="num">Short</th></tr>' +
      k.lines.map(function (l) { return "<tr><td>" + esc(l.sku) + "</td><td>" + esc(l.name) + '</td><td class="num">' + qf(l.per) + " " + esc(l.unit) + '</td><td class="num">' + qf(l.required) + '</td><td class="num ' + (l.stock <= 0 ? "danger" : "") + '">' + qf(l.stock) + '</td><td class="num ' + (l.short > 0 ? "danger" : "okc") + '">' + (l.short > 0 ? qf(l.short) : "✓") + "</td></tr>"; }).join("") +
      "</table></div>" + (k.shortCount ? '<div class="actions" style="margin-top:10px"><button class="btn" id="woMR">📝 Material Request for ' + k.shortCount + " short items</button></div>" : "") + "</div>" : "") +
    (d.log && d.log.length ? '<div class="card"><h2>Production log</h2><table><tr><th>Date</th><th class="num">Qty</th><th>By</th></tr>' + d.log.map(function (x) { return "<tr><td>" + esc(x.date) + '</td><td class="num">' + qf(x.qty) + "</td><td>" + esc(x.by) + "</td></tr>"; }).join("") + "</table></div>" : "") +
    (d.name ? connections(d) : "");
  wireDocBar("wo", d);
  var x;
  if ((x = $("#woMR"))) x.onclick = function () { draftMR(k.lines.filter(function (l) { return l.short > 0; }).map(function (l) { return { sku: l.sku, qty: l.short }; }), "Shortage for Work Order " + (d.name || d.modelName), d.name || ""); };
  if ((x = $("#bProd"))) x.onclick = async function () {
    var left = num(d.qty) - num(d.produced), v = await ask("Fans produced (up to " + qf(left) + "):", { input: true, type: "number", value: left, ok: "Record" }); if (v == null) return;
    var q = num(v); if (!(q > 0) || q > left + 1e-9) { toast("Enter between 1 and " + qf(left)); return; }
    var cur = getDoc("wo", d.name); cur.produced = r3(num(cur.produced) + q); cur.log = (cur.log || []).concat([{ date: today(), qty: q, by: operator() }]); cur.modified = Date.now();
    await MAXDB.batch([{ path: docPath("wo", d.name), data: cur }]); toast("Recorded " + qf(q)); C = {}; render();
  };
  if (ro) return;
  $("#wModel").onchange = function (e) { var v = e.target.value.trim(), m2 = K.modelMap[v] || K.models.filter(function (mm) { return mm.name.toUpperCase() === v.toUpperCase(); })[0]; d.model = m2 ? m2.id : v; d.modelName = m2 ? m2.name : "⚠ not in Kitting 360"; markDirty(); formWO(); };
  $("#wQty").onchange = function (e) { d.qty = num(e.target.value); markDirty(); formWO(); };
  $("#wPlan").onchange = function (e) { d.planned = e.target.value; markDirty(); };
  $("#wRem").onchange = function (e) { d.remarks = e.target.value; markDirty(); };
}

/* -------------------------------------------------------- payment entry */
function newPay() { return { doctype: "pay", name: "", docstatus: 0, date: today(), ptype: "Receive", party: "", partyName: "", account: "Bank", amount: 0, refNo: "", refDate: today(), refs: [], remarks: "" }; }
function payPartyType(d) { return d.ptype === "Receive" ? "customer" : "supplier"; }
function openInvoices(d) {
  var dt = d.ptype === "Receive" ? "sinv" : "pinv";
  return docs(dt).filter(function (x) { return x.docstatus === 1 && x.party === d.party && outstanding(dt, x) > 0.005; }).sort(function (a, b) { return String(a.due || a.date).localeCompare(String(b.due || b.date)); })
    .map(function (x) { return { dt: dt, name: x.name, date: x.date, due: x.due, grand: x.grand, out: outstanding(dt, x) }; });
}
function validatePay(d) {
  var e = [];
  if (!(payPartyType(d) === "supplier" ? suppliers() : customers())[d.party]) e.push("Choose a " + payPartyType(d) + ".");
  if (!(num(d.amount) > 0)) e.push("Amount must be more than zero.");
  if (["Cash", "Bank"].indexOf(d.account) < 0) e.push("Paid through Cash or Bank.");
  var alloc = 0;
  (d.refs || []).forEach(function (r) {
    if (num(r.allocated) < 0) e.push(r.name + ": allocation cannot be negative.");
    var inv = getDoc(r.dt, r.name); var out = inv ? outstanding(r.dt, inv) : 0;
    if (num(r.allocated) > out + 0.005) e.push(r.name + ": allocating " + money(r.allocated) + " but only " + money(out) + " is outstanding.");
    alloc += num(r.allocated);
  });
  if (alloc > num(d.amount) + 0.005) e.push("Allocated " + money(alloc) + " is more than the payment " + money(d.amount) + ".");
  if (e.length) throw new Error(e.join("\n"));
  d.refs = (d.refs || []).filter(function (r) { return num(r.allocated) > 0; }).map(function (r) { return { dt: r.dt, name: r.name, allocated: r2(r.allocated) }; });
  d.amount = r2(d.amount); d.unallocated = r2(d.amount - sum(d.refs, function (r) { return r.allocated; }));
}
function payOps(d) {
  var ops = [];
  if (d.ptype === "Receive") { gle(ops, d, "pay", d.account, d.amount, 0); gle(ops, d, "pay", "Debtors", 0, d.amount, d.party, "Customer"); }
  else { gle(ops, d, "pay", "Creditors", d.amount, 0, d.party, "Supplier"); gle(ops, d, "pay", d.account, 0, d.amount); }
  return ops;
}
function formPay() {
  var d = FORM.doc, ro = d.docstatus !== 0, dis = ro ? " disabled" : "", pt = payPartyType(d);
  setTitle(d.name || "New Payment Entry");
  var inv = ro ? (d.refs || []).map(function (r) { var x = getDoc(r.dt, r.name) || {}; return { dt: r.dt, name: r.name, date: x.date, due: x.due, grand: x.grand, out: x.name ? outstanding(r.dt, x) : 0 }; }) : (d.party ? openInvoices(d) : []);
  var allocOf = function (n) { var r = (d.refs || []).filter(function (x) { return x.name === n; })[0]; return r ? num(r.allocated) : 0; };
  VIEW.innerHTML = datalists() + '<div class="card">' + docBar("pay", d) +
    '<div class="row"><div class="fld"><label>Payment type</label><select id="pT"' + dis + "><option" + (d.ptype === "Receive" ? " selected" : "") + '>Receive</option><option' + (d.ptype === "Pay" ? " selected" : "") + ">Pay</option></select></div>" +
    '<div class="fld"><label>' + (pt === "customer" ? "Customer" : "Supplier") + '</label><input id="pP" list="dl-' + pt + '" value="' + esc(d.partyName) + '"' + dis + "></div>" +
    '<div class="fld"><label>Date</label><input type="date" id="pD" value="' + esc(d.date) + '"' + dis + '></div><div class="fld"><label>' + (d.ptype === "Receive" ? "Received into" : "Paid from") + '</label><select id="pA"' + dis + ">" + ["Bank", "Cash"].map(function (a) { return "<option" + (d.account === a ? " selected" : "") + ">" + a + "</option>"; }).join("") + "</select></div>" +
    '<div class="fld"><label>Amount</label><input type="number" step="0.01" min="0" id="pAmt" value="' + esc(d.amount) + '"' + dis + "></div>" +
    '<div class="fld"><label>Reference no. (UTR / cheque)</label><input id="pRef" value="' + esc(d.refNo) + '"' + dis + '></div><div class="fld"><label>Reference date</label><input type="date" id="pRD" value="' + esc(d.refDate) + '"' + dis + "></div></div></div>" +
    '<div class="card"><h2>Against invoices</h2>' + (inv.length ? '<table><tr><th>Invoice</th><th>Date</th><th>Due</th><th class="num">Total</th><th class="num">Outstanding</th><th class="num">Allocate</th></tr>' +
      inv.map(function (x) { return '<tr><td><a href="#/form/' + x.dt + "/" + encodeURIComponent(x.name) + '">' + esc(x.name) + "</a></td><td>" + esc(x.date || "") + "</td><td>" + esc(x.due || "") + '</td><td class="num">' + money(x.grand) + '</td><td class="num">' + money(x.out) + '</td><td class="num"><input type="number" step="0.01" min="0" data-alloc="' + esc(x.name) + '" data-dt="' + x.dt + '" value="' + allocOf(x.name) + '" style="width:120px;text-align:right"' + dis + "></td></tr>"; }).join("") +
      "</table>" + (ro ? "" : '<div class="actions" style="margin-top:8px"><button class="btn sm ghost" id="pAuto">Allocate oldest first</button></div>') : '<p class="hint">' + (d.party ? "No outstanding invoices — the whole amount will be held as an advance." : "Choose a party to see its outstanding invoices.") + "</p>") +
    '<p id="pSum" class="hint"></p><div class="row"><div class="fld"><label>Remarks</label><textarea id="pRem" rows="2"' + dis + ">" + esc(d.remarks || "") + "</textarea></div></div></div>" + (d.name ? connections(d) : "");
  wireDocBar("pay", d);
  var showSum = function () { var a = sum(d.refs || [], function (r) { return r.allocated; }); $("#pSum").innerHTML = "Allocated " + money(a) + " · unallocated (advance) <b>" + money(num(d.amount) - a) + "</b>"; };
  showSum();
  if (ro) return;
  var readAlloc = function () { d.refs = $$("[data-alloc]").map(function (i) { return { dt: i.getAttribute("data-dt"), name: i.getAttribute("data-alloc"), allocated: num(i.value) }; }); showSum(); };
  $$("[data-alloc]").forEach(function (i) { i.oninput = function () { markDirty(); readAlloc(); }; });
  $("#pT").onchange = function (e) { d.ptype = e.target.value; d.party = ""; d.partyName = ""; d.refs = []; markDirty(); formPay(); };
  $("#pP").onchange = function (e) { var p = findParty(pt, e.target.value); d.party = p ? p.key : ""; d.partyName = p ? p.name : e.target.value; d.refs = []; markDirty(); formPay(); };
  $("#pD").onchange = function (e) { d.date = e.target.value; markDirty(); };
  $("#pA").onchange = function (e) { d.account = e.target.value; markDirty(); };
  $("#pAmt").oninput = function (e) { d.amount = num(e.target.value); markDirty(); showSum(); };
  $("#pRef").onchange = function (e) { d.refNo = e.target.value; markDirty(); };
  $("#pRD").onchange = function (e) { d.refDate = e.target.value; markDirty(); };
  $("#pRem").onchange = function (e) { d.remarks = e.target.value; markDirty(); };
  var au = $("#pAuto"); if (au) au.onclick = function () {
    var left = num(d.amount);
    if (!left) { left = sum(inv, function (x) { return x.out; }); d.amount = r2(left); $("#pAmt").value = d.amount; }
    $$("[data-alloc]").forEach(function (i) { var x = inv.filter(function (v) { return v.name === i.getAttribute("data-alloc"); })[0]; var a = r2(Math.min(left, x.out)); i.value = a; left = r2(left - a); });
    markDirty(); readAlloc();
  };
}

/* -------------------------------------------------------- journal entry */
function newJE() { return { doctype: "je", name: "", docstatus: 0, date: today(), remarks: "", rows: [{ account: "", ptype: "", party: "", debit: 0, credit: 0 }, { account: "", ptype: "", party: "", debit: 0, credit: 0 }] }; }
function validateJE(d) {
  var e = [], dr = 0, cr = 0;
  d.rows = d.rows.filter(function (r) { return r.account || num(r.debit) || num(r.credit); });
  d.rows.forEach(function (r, i) {
    if (!ROOT[r.account]) e.push("Row " + (i + 1) + ": choose an account.");
    if (num(r.debit) && num(r.credit)) e.push("Row " + (i + 1) + ": debit or credit, not both.");
    if (num(r.debit) < 0 || num(r.credit) < 0) e.push("Row " + (i + 1) + ": no negative amounts.");
    if ((r.account === "Debtors" || r.account === "Creditors") && !r.party) e.push("Row " + (i + 1) + ": " + r.account + " needs a party.");
    dr += num(r.debit); cr += num(r.credit);
  });
  if (d.rows.length < 2) e.push("A journal entry needs at least two rows.");
  if (Math.abs(r2(dr) - r2(cr)) > 0.005) e.push("Debits " + money(dr) + " and credits " + money(cr) + " must be equal.");
  if (!r2(dr)) e.push("Amounts are zero.");
  if (d.source) { var dup = docs("je").filter(function (j) { return j.docstatus === 1 && j.source === d.source && j.name !== d.name; })[0]; if (dup) e.push(d.source + " is already posted as " + dup.name + ". Cancel that first."); }
  if (e.length) throw new Error(e.join("\n"));
  d.amount = r2(dr);
}
function jeOps(d) { var ops = []; d.rows.forEach(function (r) { gle(ops, d, "je", r.account, r.debit, r.credit, r.party, r.ptype); }); return ops; }
function formJE() {
  var d = FORM.doc, ro = d.docstatus !== 0, dis = ro ? " disabled" : "";
  setTitle(d.name || "New Journal Entry");
  var accOpts = function (sel) { return '<option value="">—</option>' + COA.map(function (a) { return "<option" + (a[0] === sel ? " selected" : "") + ">" + esc(a[0]) + "</option>"; }).join(""); };
  VIEW.innerHTML = datalists() + '<div class="card">' + docBar("je", d) +
    (d.source ? '<div class="note">' + esc(d.source) + " — totals read from HRMS. Check them against the HRMS payroll register before submitting.</div>" : "") +
    '<div class="row"><div class="fld" style="max-width:200px"><label>Date</label><input type="date" id="jD" value="' + esc(d.date) + '"' + dis + '></div><div class="fld"><label>Narration</label><input id="jR" value="' + esc(d.remarks) + '"' + dis + "></div></div></div>" +
    '<div class="card"><h2>Accounting entries</h2><div class="tbl-wrap"><table><tr><th>Account</th><th>Party type</th><th>Party</th><th class="num">Debit</th><th class="num">Credit</th>' + (ro ? "" : "<th></th>") + "</tr>" +
    d.rows.map(function (r, i) {
      return '<tr><td><select data-j="' + i + '" data-f="account"' + dis + ">" + accOpts(r.account) + '</select></td><td><select data-j="' + i + '" data-f="ptype"' + dis + ">" + ["", "Customer", "Supplier"].map(function (p) { return '<option value="' + p + '"' + (r.ptype === p ? " selected" : "") + ">" + (p || "—") + "</option>"; }).join("") + "</select></td>" +
        '<td><input data-j="' + i + '" data-f="party" list="dl-' + (r.ptype === "Supplier" ? "supplier" : "customer") + '" value="' + esc(r.partyName || r.party) + '"' + dis + "></td>" +
        '<td class="num"><input type="number" step="0.01" min="0" data-j="' + i + '" data-f="debit" value="' + esc(r.debit) + '" style="width:120px;text-align:right"' + dis + '></td><td class="num"><input type="number" step="0.01" min="0" data-j="' + i + '" data-f="credit" value="' + esc(r.credit) + '" style="width:120px;text-align:right"' + dis + "></td>" +
        (ro ? "" : '<td><button class="btn sm ghost" data-jdel="' + i + '">×</button></td>') + "</tr>";
    }).join("") + '<tfoot><tr><td colspan="3">Total</td><td class="num" id="jDr"></td><td class="num" id="jCr"></td>' + (ro ? "" : "<td></td>") + "</tr></tfoot></table></div>" +
    (ro ? "" : '<div class="actions" style="margin-top:8px"><button class="btn sm ghost" id="jAdd">+ Add row</button></div>') + "</div>" + (d.name ? connections(d) : "");
  wireDocBar("je", d);
  var tot = function () { $("#jDr").textContent = money(sum(d.rows, function (r) { return r.debit; })); $("#jCr").textContent = money(sum(d.rows, function (r) { return r.credit; })); };
  tot();
  if (ro) return;
  $$("[data-j]").forEach(function (el) {
    el.addEventListener(el.tagName === "INPUT" && el.type === "number" ? "input" : "change", function () {
      var r = d.rows[+el.getAttribute("data-j")], f = el.getAttribute("data-f");
      if (f === "debit" || f === "credit") r[f] = num(el.value);
      else if (f === "party") { var p = findParty(r.ptype === "Supplier" ? "supplier" : "customer", el.value); r.party = p ? p.key : ""; r.partyName = p ? p.name : ""; if (!p && el.value) toast("Not a known " + (r.ptype || "party")); }
      else { r[f] = el.value; if (f === "ptype") { r.party = ""; r.partyName = ""; formJE(); } }
      markDirty(); tot();
    });
  });
  $$("[data-jdel]").forEach(function (b) { b.onclick = function () { d.rows.splice(+b.getAttribute("data-jdel"), 1); markDirty(); formJE(); }; });
  $("#jAdd").onclick = function () { d.rows.push({ account: "", ptype: "", party: "", debit: 0, credit: 0 }); markDirty(); formJE(); };
  $("#jD").onchange = function (e) { d.date = e.target.value; markDirty(); };
  $("#jR").onchange = function (e) { d.remarks = e.target.value; markDirty(); };
}

/* ------------------------------------------------------------- parties */
function viewParties(type) {
  var isSup = type === "supplier", label = isSup ? "Suppliers" : "Customers";
  setTitle(label);
  var list = partyList(type);
  VIEW.innerHTML = '<div class="card"><h2 id="pfT">New ' + (isSup ? "supplier" : "customer") + "</h2>" +
    (isSup ? '<p class="hint">Suppliers are the Kitting 360 vendor master: vendors captured on a Kitting 360 GRN appear here, and suppliers saved here are offered in Kitting 360’s GRN vendor lookup.</p>' : "") +
    '<div id="formErr"></div><div class="row"><div class="fld"><label>Name</label><input id="pN"></div><div class="fld"><label>GSTIN</label><input id="pG" maxlength="15" placeholder="15 characters"></div>' +
    '<div class="fld" style="max-width:150px"><label>' + (isSup ? "Payment days" : "Credit days") + '</label><input type="number" min="0" id="pDays"></div></div>' +
    '<div class="row" style="margin-top:10px"><div class="fld"><label>Phone</label><input id="pPh"></div><div class="fld"><label>Email</label><input id="pEm"></div><div class="fld"><label>Address</label><input id="pAd"></div></div>' +
    '<div class="actions" style="margin-top:10px"><button class="btn" id="pSave">Save</button><button class="btn ghost" id="pClear">Clear</button></div></div>' +
    '<div class="card"><div class="docbar"><h2>' + label + '</h2><span class="mutedc">' + list.length + '</span><div style="flex:1"></div><input id="pq" placeholder="Search" style="max-width:260px"></div><div class="tbl-wrap" id="pt"></div></div>';
  var editing = null;
  function draw() {
    var q = $("#pq").value.trim().toLowerCase();
    var rows = list.filter(function (p) { return !q || (p.name + " " + p.gstin + " " + (p.phone || "")).toLowerCase().indexOf(q) >= 0; });
    var inv = isSup ? "pinv" : "sinv";
    var bal = {}; docs(inv).filter(function (d) { return d.docstatus === 1; }).forEach(function (d) { bal[d.party] = (bal[d.party] || 0) + outstanding(inv, d); });
    $("#pt").innerHTML = rows.length ? "<table><tr><th>Name</th><th>GSTIN</th><th>State</th><th class=\"num\">" + (isSup ? "Payment" : "Credit") + ' days</th><th>Phone</th><th class="num">Outstanding</th>' + (isSup ? "<th>Source</th>" : "") + "</tr>" +
      rows.map(function (p) { return '<tr class="click" data-k="' + esc(p.key) + '"><td><b>' + esc(p.name) + "</b></td><td>" + esc(p.gstin || "") + "</td><td>" + esc(stateOf(p.gstin)) + '</td><td class="num">' + esc(p.paymentDays || p.creditDays || "") + "</td><td>" + esc(p.phone || "") + '</td><td class="num">' + (bal[p.key] ? money(bal[p.key]) : "") + "</td>" + (isSup ? "<td>" + (p.fromK360 ? '<span class="pill info">Kitting 360</span>' : p.fromCore ? '<span class="pill info">Masters</span>' : '<span class="pill muted">ERP</span>') + "</td>" : "") + "</tr>"; }).join("") + "</table>"
      : '<p class="hint">' + (q ? "No match." : "None yet — add one above.") + "</p>";
    $$("#pt tr.click").forEach(function (tr) { tr.onclick = function () { load((isSup ? suppliers() : customers())[tr.getAttribute("data-k")]); }; });
  }
  function load(p) {
    editing = p || null;
    $("#pfT").textContent = p ? "Edit " + p.name : "New " + (isSup ? "supplier" : "customer");
    $("#pN").value = p ? p.name : ""; $("#pG").value = p ? p.gstin || "" : ""; $("#pDays").value = p ? (p.paymentDays || p.creditDays || "") : "";
    $("#pPh").value = p ? p.phone || "" : ""; $("#pEm").value = p ? p.email || "" : ""; $("#pAd").value = p ? p.address || "" : "";
    $("#formErr").innerHTML = ""; window.scrollTo(0, 0);
  }
  $("#pClear").onclick = function () { load(null); };
  $("#pq").oninput = draw;
  $("#pSave").onclick = async function () {
    var name = $("#pN").value.trim(), gst = $("#pG").value.trim().toUpperCase(), days = num($("#pDays").value);
    try {
      if (!name) throw new Error("Name is required.");
      if (gst && !/^[0-9]{2}[A-Z0-9]{13}$/.test(gst)) throw new Error("A GSTIN is 15 characters and starts with the two-digit state code.");
      // Kitting 360 keys a vendor by GSTIN, else name — keep the same key so both modules agree
      var key = editing ? editing.key : (gst || name).toUpperCase();
      if (!editing && (isSup ? suppliers() : customers())[key]) throw new Error("A " + type + " with this " + (gst ? "GSTIN" : "name") + " already exists.");
      var rec = { key: key, name: name, gstin: gst, phone: $("#pPh").value.trim(), email: $("#pEm").value.trim(), address: $("#pAd").value.trim(), modified: Date.now() };
      if (isSup) rec.paymentDays = days; else rec.creditDays = days;
      var ops = [{ path: (isSup ? "erp_supplier/" : "erp_customer/") + vendorDocId(key), data: rec }];
      if (isSup) ops.push({ path: "vendors/" + (vendorDocId(key) || "v" + Date.now()), data: { key: key, vendor: name, gst: gst, paymentDays: days } });
      await MAXDB.batch(ops); toast("Saved " + name); C = {}; viewParties(type);
    } catch (e) { $("#formErr").innerHTML = errBox(e.message); }
  };
  draw();
}
var STATES = { "01": "Jammu & Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat", "26": "Dadra & Nagar Haveli and Daman & Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh" };
function stateOf(g) { return STATES[String(g || "").slice(0, 2)] || ""; }

/* -------------------------------------------------------------- items */
function viewProducts() {
  setTitle("Products, BOM & Prices");
  VIEW.innerHTML = '<div class="card"><h2>Fan models <span class="mutedc" style="font-weight:400">— ' + K.models.length + " BOMs from Kitting 360</span></h2>" +
    '<p class="hint">BOM cost uses the last purchase rate of each component. The selling price is the default rate on sales documents.</p>' +
    '<div class="row" style="margin-bottom:10px"><div class="fld"><label>Search</label><input id="mq" placeholder="Model, brand, size"></div></div><div class="tbl-wrap" id="mt"></div></div>';
  function draw() {
    var q = $("#mq").value.trim().toLowerCase();
    var rows = K.models.filter(function (m) { return !q || (m.id + " " + m.name + " " + fgOf(m)).toLowerCase().indexOf(q) >= 0; });
    $("#mt").innerHTML = '<table><tr><th>Model</th><th>FG code</th><th class="num">BOM lines</th><th class="num">BOM cost</th><th class="num">Selling price</th><th class="num">Margin</th><th class="num">Can build</th><th></th></tr>' +
      rows.map(function (m) { var c = bomCost(m), p = priceOf(m.id), mg = p ? (p - c) / p * 100 : null; return "<tr><td><b>" + esc(m.name) + '</b><div class="mutedc" style="font-size:11px">' + esc(m.id) + "</div></td><td>" + esc(fgOf(m) || "—") + '</td><td class="num">' + m.bom.length + '</td><td class="num">' + money(c) + '</td><td class="num"><input type="number" min="0" step="0.01" data-price="' + esc(m.id) + '" value="' + (p || "") + '" style="width:110px;text-align:right"></td><td class="num ' + (mg != null && mg < 0 ? "danger" : "") + '">' + (mg == null ? "—" : mg.toFixed(1) + "%") + '</td><td class="num">' + qf(computeKit(m, 1).maxBuild) + '</td><td><a class="btn sm ghost" href="#/m/bom/' + encodeURIComponent(m.id) + '">BOM</a></td></tr>'; }).join("") + "</table>";
    $$("[data-price]").forEach(function (i) { i.onchange = async function () { await MAXDB.batch([{ path: "erp_price/" + vendorDocId(i.getAttribute("data-price")), data: { model: i.getAttribute("data-price"), rate: num(i.value), ts: Date.now() } }]); C = {}; toast("Price saved"); draw(); }; });
  }
  $("#mq").oninput = draw; draw();
}
function viewBom(id) {
  var m = K.modelMap[id]; if (!m) { VIEW.innerHTML = errBox("No such model"); return; }
  setTitle("BOM — " + m.name);
  var k = computeKit(m, 1);
  VIEW.innerHTML = '<div class="card"><div class="docbar"><a class="btn sm ghost" href="#/m/products">←</a><h2>' + esc(m.name) + '</h2><span class="pill info">' + esc(fgOf(m) || m.id) + '</span><div style="flex:1"></div><a class="btn" href="#/new/wo">New Work Order</a></div>' +
    '<p class="hint">Maintained in Kitting 360. ' + m.bom.length + " components · cost per fan " + money(bomCost(m)) + " · can build " + qf(k.maxBuild) + " now.</p>" +
    '<div class="tbl-wrap"><table><tr><th>SKU</th><th>Component</th><th class="num">Qty / fan</th><th>UOM</th><th class="num">Rate</th><th class="num">Cost</th><th class="num">Stock</th><th class="num">Fans this covers</th></tr>' +
    m.bom.map(function (b, i) { var l = k.lines[i]; return "<tr><td>" + esc(b.sku) + "</td><td>" + esc(b.item) + '</td><td class="num">' + qf(b.qty) + "</td><td>" + esc(b.unit) + '</td><td class="num">' + (valRate(b.sku) ? money(valRate(b.sku)) : "—") + '</td><td class="num">' + money(num(b.qty) * valRate(b.sku)) + '</td><td class="num ' + (l.stock <= 0 ? "danger" : "") + '">' + qf(l.stock) + '</td><td class="num">' + (l.reliable ? qf(l.buildable) : '<span class="pill bad">DATA</span>') + "</td></tr>"; }).join("") +
    "</table></div></div>";
}

/* ------------------------------------------------------------- reports */
function glRows() { return memo("gl", function () { return MAXDB.all("erp_gl").filter(function (g) { return !g.cancelled; }).sort(function (a, b) { return a.date === b.date ? num(a.ts) - num(b.ts) : a.date < b.date ? -1 : 1; }); }); }
function balances(to) {
  var b = {}; COA.forEach(function (a) { b[a[0]] = { dr: 0, cr: 0 }; });
  glRows().forEach(function (g) { if (to && g.date > to) return; var x = b[g.account] || (b[g.account] = { dr: 0, cr: 0 }); x.dr += num(g.debit); x.cr += num(g.credit); });
  return b;
}
function dateFilter(id, from, to) { return '<div class="row" style="margin-bottom:10px">' + (from !== null ? '<div class="fld" style="max-width:180px"><label>From</label><input type="date" id="' + id + 'F" value="' + (from || "") + '"></div>' : "") + '<div class="fld" style="max-width:180px"><label>To</label><input type="date" id="' + id + 'T" value="' + (to || today()) + '"></div></div>'; }
var REPORTS = {
  "ims-late": function () {
    setTitle("IMS After Cut-over");
    if (!window.MAXDB || MAXDB.mode !== "database") { VIEW.innerHTML = '<div class="card"><p class="hint">Only on the shared database: there the IMS is frozen at a cut-over and MAX ERP is the one place to enter stock.</p></div>'; return; }
    VIEW.innerHTML = '<div class="card">Reading the IMS…</div>';
    imsAfterCutover().then(function (d) {
      var rows = (d && d.rows) || [];
      VIEW.innerHTML = '<div class="card"><h2>Entries added to the IMS after the cut-over</h2><p class="hint">MAX ERP is the one place for stock movements. Stock counts the IMS only up to ' +
        esc(d && d.cutover ? new Date(d.cutover).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—") +
        ". Anything below was added to the IMS later (for example by a sheet import) and is <b>not</b> in stock. If it is a real receipt or issue that is not already in MAX ERP, enter it there — as a GRN or Purchase Receipt, a dispatch or Delivery Note, or a Stock Correction — and stop entering it in the IMS sheet.</p>" +
        (rows.length ? '<div class="tbl-wrap"><table><tr><th>Added</th><th>Type</th><th>SKU</th><th>Item</th><th class="num">Qty</th><th>Source</th></tr>' +
          rows.map(function (r) { return "<tr><td>" + esc(new Date(r.at).toLocaleString("en-IN")) + "</td><td>" + (r.kind === "inward" ? "Inward" : "Consumption") + "</td><td>" + esc(r.sku) + "</td><td>" + esc(nameOf(r.sku)) + '</td><td class="num">' + qf(r.qty) + "</td><td>" + esc(r.source || "") + "</td></tr>"; }).join("") + "</table></div>"
          : '<p class="okc">✓ Nothing has been added to the IMS since the cut-over.</p>') + "</div>";
    }).catch(function (e) { VIEW.innerHTML = errBox(e.message || String(e)); });
  },
  "stock-balance": function () {
    setTitle("Stock Valuation");
    var rows = Object.keys(K.comps).map(function (s) { var st = stockOf(s); return { s: s, st: st, v: Math.max(0, st) * valRate(s) }; }).sort(function (a, b) { return b.v - a.v; });
    var tot = sum(rows, function (r) { return r.v; });
    var b = balances(), gl = r2(b["Stock In Hand"].dr - b["Stock In Hand"].cr);
    VIEW.innerHTML = '<div class="card"><h2>Stock valuation — live stock at the last purchase rate</h2><p class="hint">Valued at the last GRN rate; click a rate to set a starting one. Total ' + money(tot) + ". " +
      "Stock In Hand in the ledger moves only with ERP postings (" + money(gl) + "); Kitting 360 corrections and its own GRNs/dispatches are stock-only, so the two will differ until opening stock is journalled.</p>" +
      '<div class="tbl-wrap"><table><tr><th>SKU</th><th>Item</th><th>UOM</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Value</th><th>Zone</th></tr>' +
      rows.map(function (r) { return "<tr><td>" + esc(r.s) + "</td><td>" + esc(nameOf(r.s)) + "</td><td>" + esc(uomOf(r.s)) + '</td><td class="num ' + (r.st <= 0 ? "danger" : "") + '">' + qf(r.st) + '</td><td class="num"><a href="#" data-rate="' + esc(r.s) + '" title="Set the rate used until a GRN brings a newer one">' + (valRate(r.s) ? money(valRate(r.s)) : "set") + '</a></td><td class="num">' + money(r.v) + "</td><td>" + zonePill(r.s) + "</td></tr>"; }).join("") +
      '<tfoot><tr><td colspan="5">Total</td><td class="num">' + money(tot) + "</td><td></td></tr></tfoot></table></div></div>";
    $$("[data-rate]").forEach(function (a) { a.onclick = async function (e) { e.preventDefault(); var sk = a.getAttribute("data-rate");
      var v = await ask("Valuation rate for " + sk + " " + nameOf(sk) + " (used until a GRN brings a newer rate):", { input: true, type: "number", value: valRate(sk) || "", ok: "Save rate" }); if (v == null) return;
      await MAXDB.batch([{ path: "erp_item_rate/" + invKey(sk), data: { sku: sk, rate: num(v), ts: Date.now() } }]); C = {}; REPORTS["stock-balance"](); }; });
  },
  "stock-moves": function () {
    setTitle("Stock Movements");
    var rows = [];
    // the code and the current master name (IMS_ERP: the IMS code and IMS name), whatever name was typed at the time
    function what(code, saved) { code = String(code || ""); var m = K.comps[code] ? K.comps[code].name : K.modelMap[code] ? K.modelMap[code].name : (saved || ""); return { code: code, name: m }; }
    MAXDB.all("grn").forEach(function (g) { rows.push({ ts: num(g.ts), date: g.date, type: num(g.qty) < 0 ? "GRN reversal" : "GRN in", ref: g.billId, w: what(g.sku, g.name), uom: uomOf(g.sku), qty: num(g.qty), party: g.vendor, src: g.source || "Kitting 360" }); });
    MAXDB.all("dispatch").forEach(function (g) { var id = g.fgId && K.modelMap[g.fgId] ? g.fgId : (g.fg || g.fgId); rows.push({ ts: num(g.ts), date: g.date, type: num(g.qty) < 0 ? "Dispatch reversal" : "Dispatch (BOM backflush)", ref: g.ref, w: what(id, g.fgName), uom: "fans", qty: -num(g.qty), party: "", src: g.source || "Kitting 360" }); });
    MAXDB.all("corrections").forEach(function (g) { rows.push({ ts: num(g.ts), date: g.date, type: "Correction", ref: g.reason, w: what(g.sku, g.name), uom: uomOf(g.sku), qty: num(g.delta), party: "", src: "Kitting 360" }); });
    rows.sort(function (a, b) { return b.ts - a.ts; });
    VIEW.innerHTML = '<div class="card"><h2>Material in and out — Kitting 360 and ERP</h2><p class="hint">Every GRN, dispatch and correction, whichever screen it came from. Dispatch quantities are fans; their components are deducted by BOM.</p>' +
      (rows.length ? '<div class="tbl-wrap"><table><tr><th>Date</th><th>Type</th><th>Code</th><th>Item / FG name</th><th class="num">Qty</th><th>UOM</th><th>Reference</th><th>Party</th><th>Source</th></tr>' +
        rows.slice(0, 500).map(function (r) { return "<tr><td>" + esc(r.date) + "</td><td>" + esc(r.type) + "</td><td><b>" + esc(r.w.code) + "</b></td><td>" + esc(r.w.name) + '</td><td class="num ' + (r.qty < 0 ? "danger" : "okc") + '">' + (r.qty > 0 ? "+" : "") + qf(r.qty) + "</td><td>" + esc(r.uom || "") + "</td><td>" + esc(r.ref || "") + "</td><td>" + esc(r.party || "") + "</td><td>" + esc(r.src) + "</td></tr>"; }).join("") + "</table></div>" : '<p class="hint">No movements recorded yet.</p>') + "</div>";
  },
  gl: function () {
    setTitle("General Ledger");
    VIEW.innerHTML = '<div class="card"><h2>General ledger</h2><div class="row" style="margin-bottom:10px"><div class="fld"><label>Account</label><select id="ga"><option value="">All accounts</option>' + COA.map(function (a) { return "<option>" + esc(a[0]) + "</option>"; }).join("") + '</select></div><div class="fld"><label>Party / voucher</label><input id="gp"></div><div class="fld" style="max-width:170px"><label>From</label><input type="date" id="gf"></div><div class="fld" style="max-width:170px"><label>To</label><input type="date" id="gt" value="' + today() + '"></div></div><div class="tbl-wrap" id="gtb"></div></div>';
    function draw() {
      var a = $("#ga").value, p = $("#gp").value.trim().toLowerCase(), f = $("#gf").value, t = $("#gt").value, bal = 0;
      var rows = glRows().filter(function (g) { return (!a || g.account === a) && (!f || g.date >= f) && (!t || g.date <= t) && (!p || (g.party + " " + g.vno + " " + partyName(g)).toLowerCase().indexOf(p) >= 0); });
      $("#gtb").innerHTML = rows.length ? '<table><tr><th>Date</th><th>Account</th><th>Party</th><th>Voucher</th><th class="num">Debit</th><th class="num">Credit</th>' + (a ? '<th class="num">Balance</th>' : "") + "</tr>" +
        rows.map(function (g) { bal += num(g.debit) - num(g.credit); return "<tr><td>" + esc(g.date) + "</td><td>" + esc(g.account) + "</td><td>" + esc(partyName(g)) + '</td><td><a href="#/form/' + g.dt + "/" + encodeURIComponent(g.vno) + '">' + esc(g.vtype + " " + g.vno) + '</a></td><td class="num">' + (g.debit ? money(g.debit) : "") + '</td><td class="num">' + (g.credit ? money(g.credit) : "") + "</td>" + (a ? '<td class="num">' + money(bal) + "</td>" : "") + "</tr>"; }).join("") +
        '<tfoot><tr><td colspan="4">Total</td><td class="num">' + money(sum(rows, function (g) { return g.debit; })) + '</td><td class="num">' + money(sum(rows, function (g) { return g.credit; })) + "</td>" + (a ? "<td></td>" : "") + "</tr></tfoot></table>" : '<p class="hint">No entries.</p>';
    }
    ["#ga", "#gf", "#gt"].forEach(function (i) { $(i).onchange = draw; }); $("#gp").oninput = draw; draw();
  },
  tb: function () {
    setTitle("Trial Balance");
    VIEW.innerHTML = '<div class="card"><h2>Trial balance</h2>' + dateFilter("tb", null, today()) + '<div class="tbl-wrap" id="tbt"></div></div>';
    function draw() {
      var b = balances($("#tbT").value), dr = 0, cr = 0;
      $("#tbt").innerHTML = '<table><tr><th>Account</th><th>Type</th><th class="num">Debit</th><th class="num">Credit</th></tr>' +
        COA.map(function (a) { var x = b[a[0]], n = r2(x.dr - x.cr); if (!r2(x.dr) && !r2(x.cr)) return ""; if (n > 0) dr += n; else cr -= n; return "<tr><td>" + esc(a[0]) + "</td><td>" + a[1] + '</td><td class="num">' + (n > 0 ? money(n) : "") + '</td><td class="num">' + (n < 0 ? money(-n) : "") + "</td></tr>"; }).join("") +
        '<tfoot><tr><td colspan="2">Total ' + (Math.abs(dr - cr) < 0.01 ? '<span class="pill ok">balanced</span>' : '<span class="pill bad">out by ' + money(dr - cr) + "</span>") + '</td><td class="num">' + money(dr) + '</td><td class="num">' + money(cr) + "</td></tr></tfoot></table>";
    }
    $("#tbT").onchange = draw; draw();
  },
  pnl: function () {
    setTitle("Profit & Loss");
    var y = today().slice(0, 4), m = +today().slice(5, 7), fyStart = (m >= 4 ? y : y - 1) + "-04-01";
    VIEW.innerHTML = '<div class="card"><h2>Profit &amp; loss</h2>' + dateFilter("pl", fyStart, today()) + '<div id="plt"></div></div>';
    function draw() {
      var f = $("#plF").value, t = $("#plT").value, b = {};
      glRows().forEach(function (g) { if ((f && g.date < f) || (t && g.date > t)) return; b[g.account] = (b[g.account] || 0) + num(g.credit) - num(g.debit); });
      var sec = function (type, sign) { var rows = COA.filter(function (a) { return a[1] === type && r2(b[a[0]]); }); var tot = sum(rows, function (a) { return sign * b[a[0]]; }); return { html: rows.map(function (a) { return "<tr><td style=\"padding-left:20px\">" + esc(a[0]) + '</td><td class="num">' + money(sign * b[a[0]]) + "</td></tr>"; }).join(""), tot: tot }; };
      var inc = sec("Income", 1), exp = sec("Expense", -1), np = inc.tot - exp.tot;
      $("#plt").innerHTML = '<table style="max-width:560px"><tr><th colspan="2">Income</th></tr>' + inc.html + '<tr><td><b>Total income</b></td><td class="num"><b>' + money(inc.tot) + '</b></td></tr><tr><th colspan="2">Expenses</th></tr>' + exp.html +
        '<tr><td><b>Total expenses</b></td><td class="num"><b>' + money(exp.tot) + '</b></td></tr><tfoot><tr><td>Net ' + (np >= 0 ? "profit" : "loss") + '</td><td class="num ' + (np < 0 ? "danger" : "okc") + '">' + money(np) + "</td></tr></tfoot></table>";
    }
    $("#plF").onchange = draw; $("#plT").onchange = draw; draw();
  },
  bs: function () {
    setTitle("Balance Sheet");
    VIEW.innerHTML = '<div class="card"><h2>Balance sheet</h2>' + dateFilter("bs", null, today()) + '<div id="bst"></div></div>';
    function draw() {
      var b = balances($("#bsT").value);
      var val = function (a, sign) { return sign * (b[a].dr - b[a].cr); };
      var sec = function (type, sign) { var rows = COA.filter(function (a) { return a[1] === type && r2(val(a[0], sign)); }); return { rows: rows.map(function (a) { return "<tr><td style=\"padding-left:20px\">" + esc(a[0]) + '</td><td class="num">' + money(val(a[0], sign)) + "</td></tr>"; }).join(""), tot: sum(rows, function (a) { return val(a[0], sign); }) }; };
      var as = sec("Asset", 1), li = sec("Liability", -1), eq = sec("Equity", -1);
      var profit = sum(COA.filter(function (a) { return a[1] === "Income" || a[1] === "Expense"; }), function (a) { return b[a[0]].cr - b[a[0]].dr; });
      var rhs = li.tot + eq.tot + profit;
      $("#bst").innerHTML = '<table style="max-width:560px"><tr><th colspan="2">Assets</th></tr>' + as.rows + '<tr><td><b>Total assets</b></td><td class="num"><b>' + money(as.tot) + "</b></td></tr>" +
        '<tr><th colspan="2">Liabilities</th></tr>' + li.rows + '<tr><td><b>Total liabilities</b></td><td class="num"><b>' + money(li.tot) + '</b></td></tr><tr><th colspan="2">Equity</th></tr>' + eq.rows +
        '<tr><td style="padding-left:20px">Profit / loss to date</td><td class="num">' + money(profit) + '</td></tr><tfoot><tr><td>Liabilities + equity ' + (Math.abs(rhs - as.tot) < 0.01 ? '<span class="pill ok">balances</span>' : '<span class="pill bad">differs</span>') + '</td><td class="num">' + money(rhs) + "</td></tr></tfoot></table>";
    }
    $("#bsT").onchange = draw; draw();
  },
  ar: function () { ageing("sinv", "Accounts Receivable", "customer"); },
  ap: function () { ageing("pinv", "Accounts Payable", "supplier"); },
  registers: function () {
    setTitle("Sales / Purchase Register");
    var reg = function (dt) {
      var rows = docs(dt).filter(function (d) { return d.docstatus === 1; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
      var tax = function (d, k) { return sum(d.taxes.filter(function (t) { return t.account.indexOf(k) >= 0; }), function (t) { return t.amount; }); };
      return rows.length ? '<div class="tbl-wrap"><table><tr><th>Invoice</th><th>Date</th><th>Party</th><th>GSTIN</th><th class="num">Taxable</th><th class="num">CGST</th><th class="num">SGST</th><th class="num">IGST</th><th class="num">Total</th></tr>' +
        rows.map(function (d) { return '<tr><td><a href="#/form/' + dt + "/" + encodeURIComponent(d.name) + '">' + esc(d.name) + "</a>" + (d.billNo ? '<div class="mutedc" style="font-size:11px">' + esc(d.billNo) + "</div>" : "") + "</td><td>" + esc(d.date) + "</td><td>" + esc(d.partyName) + "</td><td>" + esc(d.gstin || "—") + '</td><td class="num">' + money(d.net) + '</td><td class="num">' + money(tax(d, "CGST")) + '</td><td class="num">' + money(tax(d, "SGST")) + '</td><td class="num">' + money(tax(d, "IGST")) + '</td><td class="num">' + money(d.grand) + "</td></tr>"; }).join("") +
        '<tfoot><tr><td colspan="4">Total</td><td class="num">' + money(sum(rows, function (d) { return d.net; })) + '</td><td class="num">' + money(sum(rows, function (d) { return tax(d, "CGST"); })) + '</td><td class="num">' + money(sum(rows, function (d) { return tax(d, "SGST"); })) + '</td><td class="num">' + money(sum(rows, function (d) { return tax(d, "IGST"); })) + '</td><td class="num">' + money(sum(rows, function (d) { return d.grand; })) + "</td></tr></tfoot></table></div>" : '<p class="hint">None.</p>';
    };
    VIEW.innerHTML = '<div class="card"><h2>Sales register (outward supplies)</h2>' + reg("sinv") + '</div><div class="card"><h2>Purchase register (inward supplies)</h2>' + reg("pinv") + "</div>";
  }
};
function partyName(g) { if (!g.party) return ""; var p = (g.partyType === "Supplier" ? suppliers() : customers())[g.party]; return p ? p.name : g.party; }
function ageing(dt, title, type) {
  setTitle(title);
  var t = today();
  var rows = docs(dt).filter(function (d) { return d.docstatus === 1 && outstanding(dt, d) > 0.005; }).map(function (d) { var age = daysBetween(d.due || d.date, t); return { d: d, out: outstanding(dt, d), age: age }; });
  var adv = {}; docs("pay").filter(function (p) { return p.docstatus === 1 && num(p.unallocated) > 0 && payPartyType(p) === type; }).forEach(function (p) { adv[p.party] = (adv[p.party] || 0) + num(p.unallocated); });
  var bucket = function (a) { return a <= 0 ? 0 : a <= 30 ? 1 : a <= 60 ? 2 : a <= 90 ? 3 : 4; };
  var tot = [0, 0, 0, 0, 0]; rows.forEach(function (r) { tot[bucket(r.age)] += r.out; });
  VIEW.innerHTML = '<div class="card"><h2>' + esc(title) + '</h2><div class="tbl-wrap"><table><tr><th>Invoice</th><th>' + (type === "customer" ? "Customer" : "Supplier") + '</th><th>Date</th><th>Due</th><th class="num">Invoiced</th><th class="num">Outstanding</th><th class="num">Not due</th><th class="num">1–30</th><th class="num">31–60</th><th class="num">61–90</th><th class="num">90+</th></tr>' +
    rows.map(function (r) { var b = bucket(r.age); return '<tr><td><a href="#/form/' + dt + "/" + encodeURIComponent(r.d.name) + '">' + esc(r.d.name) + "</a></td><td>" + esc(r.d.partyName) + "</td><td>" + esc(r.d.date) + "</td><td>" + esc(r.d.due || "") + '</td><td class="num">' + money(r.d.grand) + '</td><td class="num"><b>' + money(r.out) + "</b></td>" + [0, 1, 2, 3, 4].map(function (i) { return '<td class="num ' + (i >= 3 && i === b ? "danger" : "") + '">' + (i === b ? money(r.out) : "") + "</td>"; }).join("") + "</tr>"; }).join("") +
    '<tfoot><tr><td colspan="5">Total</td><td class="num">' + money(sum(tot)) + "</td>" + tot.map(function (x) { return '<td class="num">' + money(x) + "</td>"; }).join("") + "</tr></tfoot></table></div>" +
    (Object.keys(adv).length ? '<h2 style="margin-top:14px">Unallocated ' + (type === "customer" ? "advances received" : "advances paid") + "</h2><table><tr><th>Party</th><th class=\"num\">Amount</th></tr>" + Object.keys(adv).map(function (k) { return "<tr><td>" + esc(partyName({ party: k, partyType: type === "customer" ? "Customer" : "Supplier" })) + '</td><td class="num">' + money(adv[k]) + "</td></tr>"; }).join("") + "</table>" : "") + "</div>";
}

/* ------------------------------------------------------------- settings */
function dbCard() {
  var me = MAXDB.me() || {};
  return '<div class="card"><h2>Shared database</h2><p class="hint">MAX ERP is running on the DEPL portal’s database: everyone signed in sees the same orders, stock and accounts, live. ' +
    'Items, BOMs and stock come from the IMS; MAX ERP’s own receipts and dispatches are kept as stock movements on top of it. Document numbers follow the company series (PO/DEPL/26-27/0001…).</p>' +
    '<table style="max-width:520px"><tr><td>Signed in as</td><td><b>' + esc(me.name || "") + "</b> · " + esc(me.email || "") + "</td></tr>" +
    "<tr><td>Role</td><td>" + esc(me.role || "") + "</td></tr><tr><td>MAX ERP access</td><td>" + (me.admin ? "view, add, admin" : me.add ? "view, add" : "view only") + "</td></tr></table>" +
    '<p class="hint">Access is set per person in DEPL Admin (module “MAX ERP”). Company settings above need admin.</p>' +
    '<div class="actions"><button class="btn ghost" id="dbOut" onclick="MAXDB.signOut()">Sign out</button></div></div>';
}
function viewSettings() {
  setTitle("Company & Settings");
  var s = settings();
  VIEW.innerHTML = '<div class="card"><h2>Company</h2><div id="formErr"></div><div class="row"><div class="fld"><label>Company name</label><input id="sC" value="' + esc(s.company) + '"></div><div class="fld"><label>Company GSTIN</label><input id="sG" maxlength="15" value="' + esc(s.gstin) + '"></div></div>' +
    '<div class="row" style="margin-top:10px"><div class="fld"><label>Address (printed on documents)</label><input id="sA" value="' + esc(s.address) + '"></div></div>' +
    '<div class="row" style="margin-top:10px"><div class="fld"><label>Email (printed on PO)</label><input id="sE" value="' + esc(s.email || "") + '" placeholder="purchase@dynamicengineers.in"></div><div class="fld"><label>Phone (printed on PO)</label><input id="sP" value="' + esc(s.phone || "") + '"></div></div>' +
    '<div class="row" style="margin-top:10px"><div class="fld"><label>PO terms &amp; conditions (one per line)</label><textarea id="sT" rows="4" placeholder="' + esc((window.MAXERP_PRINT && MAXERP_PRINT.poTerms) || "") + '">' + esc(s.poTerms || "") + '</textarea></div></div>' +
    '<div class="row" style="margin-top:10px"><div class="fld" style="max-width:160px"><label>Default GST %</label><input type="number" id="sR" min="0" max="28" step="0.01" value="' + esc(s.gstRate) + '"></div><div class="fld" style="max-width:180px"><label>Default credit days</label><input type="number" id="sD" min="0" value="' + esc(s.creditDays) + '"></div>' +
    '<div class="fld"><label>Negative stock</label><label style="text-transform:none;font-weight:400;display:flex;gap:6px;align-items:center;padding:7px 0"><input type="checkbox" id="sN" style="width:auto"' + (s.allowNegative ? " checked" : "") + "> Allow a delivery even when a component would go below zero. On by default, because Kitting 360 never blocks a dispatch; turn it off to make every delivery wait for the stock.</label></div></div>" +
    '<p class="hint">GST is split CGST + SGST when the party’s GSTIN is in the same state as the company’s (or has no GSTIN), and IGST otherwise.</p><div class="actions"><button class="btn" id="sSave">Save</button></div></div>' +
    (MAXDB.mode === "database" ? dbCard() : (
    '<div class="card"><h2>Operator</h2><p class="hint">Recorded on every document and on the Kitting 360 GRN / dispatch logs this module writes.</p><div class="row"><div class="fld" style="max-width:320px"><label>Your name</label><input id="sOp" value="' + esc(operator()) + '"></div></div><div class="actions" style="margin-top:10px"><button class="btn ghost" id="sOpSave">Save name</button></div></div>' +
    '<div class="card"><h2>Sample data</h2><p class="hint">Load a made-up month of trading (three customers, three suppliers, orders, receipts, deliveries, invoices and payments) to try the system. Resetting wipes <b>everything</b> in this browser, Kitting 360 stock movements included.</p><div class="actions"><button class="btn" id="smpLoad">Reset and load sample data</button><button class="btn ghost bad" style="color:var(--bad);border-color:var(--bad)" id="smpClear">Wipe everything</button></div></div>' +
    (SANDBOX ? "" : '<div class="card"><h2>Backup</h2><p class="hint">Everything — Kitting 360 stock, GRNs, dispatches and all ERP documents — lives in this browser’s database (' + (MAXDB.persistent() ? "IndexedDB, persistent" : "<b class=danger>memory only: this browser blocks storage, so nothing survives a reload</b>") + "). Download a backup regularly; restore it on another computer to move the data.</p>" +
    '<div class="actions"><button class="btn" id="bkOut">⬇ Download backup</button><label class="btn ghost">⬆ Restore backup<input type="file" id="bkIn" accept=".json" style="display:none"></label></div></div>')));
  if ($("#smpLoad")) $("#smpLoad").onclick = async function () { if (!(await ask("Wipe all data in this browser and load the sample month?", { ok: "Reset and load", danger: true }))) return; await resetAll(true); toast("Sample data loaded"); go("#/dashboard"); render(); };
  if ($("#smpClear")) $("#smpClear").onclick = async function () { if (!(await ask("Wipe every record in this browser — ERP documents and Kitting 360 stock movements? This cannot be undone.", { ok: "Wipe everything", danger: true }))) return; await resetAll(false); toast("All data wiped"); render(); };
  $("#sSave").onclick = async function () {
    var g = $("#sG").value.trim().toUpperCase();
    if (g && !/^[0-9]{2}[A-Z0-9]{13}$/.test(g)) { $("#formErr").innerHTML = errBox("A GSTIN is 15 characters and starts with the two-digit state code."); return; }
    try { await MAXDB.batch([{ path: "erp_settings/main", data: { company: $("#sC").value.trim() || SETTINGS_DEF.company, gstin: g, address: $("#sA").value.trim(), email: $("#sE").value.trim(), phone: $("#sP").value.trim(), poTerms: $("#sT").value.trim(), gstRate: num($("#sR").value), creditDays: num($("#sD").value), allowNegative: $("#sN").checked } }]); }
    catch (e) { $("#formErr").innerHTML = errBox(e.message || String(e)); return; }
    C = {}; toast("Settings saved"); $("#formErr").innerHTML = "";
  };
  if ($("#sOpSave")) $("#sOpSave").onclick = function () { MAXUSER.setName($("#sOp").value); $("#opName").textContent = operator(); toast("Saved"); };
  if (!$("#bkOut")) return;          // sample and shared-database modes have no file backup
  $("#bkOut").onclick = function () {
    var blob = new Blob([JSON.stringify({ app: "MAX ERP", version: 1, exported: new Date().toISOString(), data: MAXDB.exportAll() })], { type: "application/json" });
    var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "maxerp-backup-" + today() + ".json"; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  };
  $("#bkIn").onchange = function (e) {
    var f = e.target.files[0]; if (!f) return;
    var rd = new FileReader();
    rd.onload = async function () {
      try {
        var j = JSON.parse(rd.result); if (!j || j.app !== "MAX ERP" || !j.data) throw new Error("This is not a MAX ERP backup file.");
        if (!(await ask("Restore this backup from " + (j.exported || "unknown date") + "? Records in it overwrite the same records here; records only here are kept.", { ok: "Restore" }))) return;
        await MAXDB.importAll(j.data); C = {}; toast("Restored"); render();
      } catch (err) { ask(err.message || String(err), { ok: "OK", noCancel: true }); }
    };
    rd.readAsText(f);
  };
}

/* ---------------------------------------------------------------- print */
function inWords(n) {
  var a = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  var b = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  function w(x) { if (x < 20) return a[x]; if (x < 100) return b[Math.floor(x / 10)] + (x % 10 ? " " + a[x % 10] : ""); return a[Math.floor(x / 100)] + " Hundred" + (x % 100 ? " " + w(x % 100) : ""); }
  function ind(x) { var s = [], cr = Math.floor(x / 1e7); x %= 1e7; var l = Math.floor(x / 1e5); x %= 1e5; var t = Math.floor(x / 1000); x %= 1000; if (cr) s.push(ind(cr) + " Crore"); if (l) s.push(w(l) + " Lakh"); if (t) s.push(w(t) + " Thousand"); if (x) s.push(w(x)); return s.join(" "); }
  var r = Math.floor(r2(n)), p = Math.round((r2(n) - r) * 100);
  return "Rupees " + (ind(r) || "Zero") + (p ? " and " + w(p) + " Paise" : "") + " Only";
}
function printDoc(dt, d) {
  var s = settings(), D = DT[dt], P = $("#printArea");
  var party = D.party ? (D.party === "supplier" ? suppliers() : customers())[d.party] || {} : {};
  if (dt === "po" && window.MAXERP_PRINT && MAXERP_PRINT.po) { printNow(MAXERP_PRINT.po(d, s, party)); return; }
  var head = '<div style="display:flex;justify-content:space-between;border-bottom:2px solid #0b3d91;padding-bottom:8px;margin-bottom:10px"><div><div style="font-size:18px;font-weight:800;color:#0b3d91">' + esc(s.company) + "</div><div>" + esc(s.address) + "</div>" + (s.gstin ? "<div>GSTIN: " + esc(s.gstin) + "</div>" : "") +
    '</div><div style="text-align:right"><div style="font-size:16px;font-weight:700">' + esc(dt === "sinv" ? "Tax Invoice" : D.label) + "</div><div>" + esc(d.name) + "</div><div>Date: " + esc(d.date) + "</div>" + (d.docstatus === 2 ? '<div style="color:#c62828;font-weight:800">CANCELLED</div>' : "") + "</div></div>";
  var body = "";
  if (d.lines) {
    body = (D.party ? '<div style="margin-bottom:10px"><b>' + (D.party === "supplier" ? "Supplier" : "Bill to") + ":</b> " + esc(d.partyName) + (party.address ? "<br>" + esc(party.address) : "") + (d.gstin ? "<br>GSTIN: " + esc(d.gstin) + " (" + esc(stateOf(d.gstin)) + ")" : "") + "</div>" : "") +
      (d.billNo ? "<div>Supplier invoice: " + esc(d.billNo) + " dated " + esc(d.billDate || "") + "</div>" : "") +
      '<table data-a4-items style="width:100%;border-collapse:collapse" border="1" cellpadding="4"><tr><th>#</th><th>Code</th><th>Description</th><th>UOM</th><th>Qty</th>' + (D.rate ? "<th>Rate</th><th>Amount</th>" : "") + "</tr>" +
      d.lines.map(function (l, i) { return "<tr><td>" + (i + 1) + "</td><td>" + esc(l.code) + "</td><td>" + esc(l.name) + "</td><td>" + esc(l.uom) + '</td><td style="text-align:right">' + qf(l.qty) + "</td>" + (D.rate ? '<td style="text-align:right">' + money(l.rate) + '</td><td style="text-align:right">' + money(l.amount) + "</td>" : "") + "</tr>"; }).join("") + "</table>" +
      (D.rate ? '<table style="margin-left:auto;margin-top:8px"><tr><td>Taxable value</td><td style="text-align:right">' + money(d.net) + "</td></tr>" + (d.taxes || []).map(function (t) { return "<tr><td>" + esc(t.account.replace(/^(Input|Output) /, "")) + " @ " + t.rate + '%</td><td style="text-align:right">' + money(t.amount) + "</td></tr>"; }).join("") + '<tr><td><b>Total</b></td><td style="text-align:right"><b>' + money(d.grand) + "</b></td></tr></table><p><b>" + esc(inWords(d.grand)) + "</b></p>" : "");
  } else if (dt === "pay") {
    body = "<p>" + (d.ptype === "Receive" ? "Received from" : "Paid to") + " <b>" + esc(d.partyName) + "</b> the sum of <b>" + money(d.amount) + "</b> (" + esc(inWords(d.amount)) + ") by " + esc(d.account) + (d.refNo ? ", reference " + esc(d.refNo) + " dated " + esc(d.refDate) : "") + ".</p>" +
      ((d.refs || []).length ? "<p>Against: " + d.refs.map(function (r) { return esc(r.name) + " (" + money(r.allocated) + ")"; }).join(", ") + "</p>" : "");
  } else if (dt === "je") {
    body = '<table data-a4-items style="width:100%;border-collapse:collapse" border="1" cellpadding="4"><tr><th>Account</th><th>Party</th><th>Debit</th><th>Credit</th></tr>' + d.rows.map(function (r) { return "<tr><td>" + esc(r.account) + "</td><td>" + esc(r.partyName || r.party || "") + '</td><td style="text-align:right">' + (num(r.debit) ? money(r.debit) : "") + '</td><td style="text-align:right">' + (num(r.credit) ? money(r.credit) : "") + "</td></tr>"; }).join("") + "</table>";
  } else if (dt === "wo") {
    body = "<p>Model: <b>" + esc(d.modelName) + "</b> (" + esc(d.model) + ")<br>Quantity: " + qf(d.qty) + " · Produced: " + qf(d.produced) + "<br>Sales Order: " + esc(d.so || "—") + "</p>";
  }
  printNow(head + body + (d.remarks ? "<p>Remarks: " + esc(d.remarks) + "</p>" : "") + '<div style="display:flex;justify-content:space-between;margin-top:50px"><div>Prepared by: ' + esc(d.owner || "") + "</div><div>For " + esc(s.company) + "<br><br>Authorised signatory</div></div>");
}
/* every print goes out as A4 pages: header repeated, rows continued, P.T.O. and page numbers (shared/a4print.js) */
function printNow(html) {
  var P = $("#printArea"), src = document.createElement("div");
  src.className = "a4erp"; src.innerHTML = html;
  var go = function () {                         // images first, so the pages are measured with the logo in place
    P.innerHTML = "";
    if (window.A4PRINT) P.appendChild(A4PRINT.pages(src)); else P.appendChild(src);
    window.print();
  };
  var urls = Array.prototype.map.call(src.querySelectorAll("img"), function (i) { return i.getAttribute("src"); }).filter(Boolean);
  if (!urls.length) return go();
  var left = urls.length, t = setTimeout(function () { left = -1; go(); }, 2000);
  urls.forEach(function (u) { var im = new Image(); im.onload = im.onerror = function () { if (--left === 0) { clearTimeout(t); go(); } }; im.src = u; });
}


/* ------------------------------------------------------------ sample data
   A small, believable month of trading for a demo. Every document goes
   through commit(), so the sample obeys exactly the same rules as real
   entries: stock lands in Kitting 360, the ledger balances, statuses are
   earned. Parties, prices and rates are made up; items, BOMs and stock are
   the real Kitting 360 master.                                           */
var SANDBOX = !!window.MAXERP_SANDBOX;
function sampleRate(sku) {
  var c = K.comps[sku] || {}, u = String(c.uom || "").toLowerCase(), cat = String(c.cat || "").toUpperCase();
  var n = String(c.name || "").toLowerCase();
  if (cat === "CORE") return 145;
  if (cat === "WIRE") return 760;
  if (u === "kg") return 140;
  if (u === "ltr") return 240;
  if (/washer|scr|screw|nut|rivet|cable tie|circlip|label|sticker/.test(n)) return 0.6;
  if (u === "mtr" || u === "sqmtr") return 9;
  if (u === "gm" || u === "ml") return 1.2;
  return 7.5;
}
async function loadSample(progress) {
  var say = progress || function () {};
  var keepOp = operator(); if (window.MAXUSER) MAXUSER.setName("Sample data");
  try {
    var t = today(), ago = function (n) { return addDays(t, -n); };
    say("company and parties");
    var ops = [{ path: "erp_settings/main", data: Object.assign({}, SETTINGS_DEF, { gstin: "19ABCDE1234F1Z5", address: "Sample address, Kolkata 700001" }) }];
    var sup = [["Bengal Copper Works", "19AAKCB1111A1Z1", 30, "033 5550 1101"], ["Precision Stampings", "27AAPCP2222B1Z2", 45, "022 5550 2202"], ["Kolkata Packaging Co.", "19AAHCK3333C1Z3", 15, "033 5550 3303"]];
    var cus = [["Sharma Electricals", "19ABBPS4444D1Z4", 15, "033 5550 4404"], ["Patel Distributors", "24AACFP5555E1Z5", 15, "079 5550 5505"], ["Northern Fans Depot", "07AADFN6666F1Z6", 30, "011 5550 6606"]];
    sup.forEach(function (x) {
      ops.push({ path: "erp_supplier/" + x[1], data: { key: x[1], name: x[0], gstin: x[1], paymentDays: x[2], phone: x[3], email: "", address: "" } });
      ops.push({ path: "vendors/" + x[1], data: { key: x[1], vendor: x[0], gst: x[1], paymentDays: x[2] } });
    });
    cus.forEach(function (x) { ops.push({ path: "erp_customer/" + x[1], data: { key: x[1], name: x[0], gstin: x[1], creditDays: x[2], phone: x[3], email: "", address: "" } }); });
    // fans that can really be built from today's stock, so the sample deliveries are believable
    var models = K.models.map(function (m) { return { m: m, b: computeKit(m, 1).maxBuild }; })
      .filter(function (x) { return x.m.bom.length > 5; })
      .sort(function (a, b) { return b.b - a.b; }).slice(0, 4).map(function (x) { return x.m; });
    if (models.length < 4) throw new Error("Kitting 360 has fewer than four buildable models");
    var skus = {}; models.forEach(function (m) { m.bom.forEach(function (b) { skus[b.sku] = 1; }); });
    Object.keys(skus).forEach(function (sk) { ops.push({ path: "erp_item_rate/" + invKey(sk), data: { sku: sk, rate: sampleRate(sk), ts: Date.now() } }); });
    await MAXDB.batch(ops); C = {};
    await MAXDB.batch(models.map(function (m) {
      return { path: "erp_price/" + vendorDocId(m.id), data: { model: m.id, rate: Math.round(Math.max(bomCost(m) * 1.32, 900) / 10) * 10, ts: Date.now() } };
    }));
    C = {};
    var S = suppliers(), CU = customers();
    var mk = function (dt, party, date, lines, extra) {
      var d = newDoc(dt); d.date = date;
      if (party) setParty(d, (DT[dt].party === "supplier" ? S : CU)[party]);
      lines.forEach(function (l) { d.lines.push(lineFor(dt, l[0], l[1], l[2])); });
      return Object.assign(d, extra || {});
    };
    var follow = async function (fromDt, src, toDt, date, edit) {
      var d = makeFrom(fromDt, getDoc(fromDt, src.name), toDt); d.date = date;
      if (d.due) d.due = addDays(date, 30);
      if (edit) edit(d);
      return commit(toDt, d, true);
    };
    var payDoc = function (type, party, name, date, amount, ref, refs) {
      var p = newPay(); p.ptype = type; p.party = party; p.partyName = name; p.date = date; p.amount = amount; p.refNo = ref; p.refDate = date; p.refs = refs; return p;
    };

    say("opening balances");
    var je = newJE(); je.date = ago(46); je.remarks = "Opening capital introduced (sample)";
    je.rows = [{ account: "Bank", ptype: "", party: "", debit: 2500000, credit: 0 }, { account: "Capital", ptype: "", party: "", debit: 0, credit: 2500000 }];
    await commit("je", je, true);

    say("buying");
    var cw = ["CW18035B", "CW18034B"].filter(function (k) { return K.comps[k]; });
    var mr = await commit("mr", mk("mr", null, ago(30), cw.map(function (k) { return [k, 250]; }), { remarks: "Copper for the month (sample)" }), true);
    var po1 = makeFrom("mr", getDoc("mr", mr.name), "po"); po1.date = ago(29); setParty(po1, S["19AAKCB1111A1Z1"]);
    po1.lines.forEach(function (l) { l.rate = 780; });
    po1 = await commit("po", po1, true);
    var pr1 = await follow("po", po1, "pr", ago(24));
    var pi1 = await follow("pr", pr1, "pinv", ago(23), function (d) { d.billNo = "BCW/2026/1187"; d.billDate = ago(24); d.due = ago(-7); });
    await commit("pay", payDoc("Pay", "19AAKCB1111A1Z1", "Bengal Copper Works", ago(10), 250000, "UTR SBIN000123", [{ dt: "pinv", name: pi1.name, allocated: 250000 }]), true);
    var po2 = await commit("po", mk("po", "27AAPCP2222B1Z2", ago(12), models[0].bom.slice(0, 3).map(function (b) { return [b.sku, 2000, sampleRate(b.sku)]; }), { schedule: ago(-3) }), true);
    await follow("po", po2, "pr", ago(5), function (d) { d.lines.forEach(function (l) { l.qty = 1500; }); });   // part-received
    var pk = [["CB18001K", 1200, 38], ["CB18011K", 1200, 21]].filter(function (x) { return K.comps[x[0]]; });
    if (pk.length) await commit("po", mk("po", "19AAHCK3333C1Z3", ago(2), pk, { schedule: ago(-5) }), true);
    var buf = bufferNeeds().slice(0, 6);
    if (buf.length) await commit("mr", mk("mr", null, ago(1), buf.map(function (x) { return [x.sku, x.need]; }), { remarks: "Kitting 360 buffer replenishment (sample)" }), true);

    say("selling");
    var so1 = await commit("so", mk("so", "19ABBPS4444D1Z4", ago(28), [[models[0].id, 60]], { schedule: ago(22) }), true);
    var dn1 = await follow("so", so1, "dn", ago(22));
    var si1 = await follow("dn", dn1, "sinv", ago(22), function (d) { d.due = ago(7); });
    var g1 = getDoc("sinv", si1.name).grand;
    await commit("pay", payDoc("Receive", "19ABBPS4444D1Z4", "Sharma Electricals", ago(6), g1, "NEFT HDFC778812", [{ dt: "sinv", name: si1.name, allocated: g1 }]), true);
    var so2 = await commit("so", mk("so", "24AACFP5555E1Z5", ago(45), [[models[1].id, 120], [models[2].id, 80]], { schedule: ago(35) }), true);
    var dn2 = await follow("so", so2, "dn", ago(40), function (d) { d.lines = d.lines.slice(0, 1); d.lines[0].qty = 100; });
    await follow("dn", dn2, "sinv", ago(40), function (d) { d.due = ago(25); });                    // left unpaid, now overdue
    var so3 = await commit("so", mk("so", "07AADFN6666F1Z6", ago(3), [[models[3].id, 300], [models[0].id, 150]], { schedule: ago(-10) }), true);
    var wo = newWO(so3.name, 0); wo.date = ago(2); wo = await commit("wo", wo, true);
    var w = getDoc("wo", wo.name); w.produced = 120; w.log = [{ date: ago(1), qty: 120, by: "Sample data" }]; w.modified = Date.now();
    await MAXDB.batch([{ path: docPath("wo", w.name), data: w }]);
    await commit("so", mk("so", "19ABBPS4444D1Z4", t, [[models[2].id, 40]], { schedule: ago(-14), remarks: "Draft, not yet submitted (sample)" }), false);
    C = {}; say("done");
  } finally {
    if (window.MAXUSER) MAXUSER.setName(keepOp === "Sample data" ? "operator" : keepOp);
  }
}
async function resetAll(withSample) {
  await MAXDB.clearAll(); C = {};
  try { localStorage.removeItem("depl_maxovr_v1"); } catch (e) {}
  if (withSample) await loadSample(function (m) { VIEW.innerHTML = '<div class="card">Loading sample data: ' + esc(m) + "…</div>"; });
  C = {};
}


/* ============================================================ CONNECTIONS
   HRMS (hrms.dynamicengineers.me) and DomeBox Lite (task.dynamicengineers.me),
   used through their own sign-in — see ../shared/connectors.js.
     • HRMS payroll  → a salary Journal Entry here (totals only, no one's pay slip)
     • HRMS people   → DomeBox team (adds the ones DomeBox does not have)
     • HRMS leave    → DomeBox leave (so leave is not scored as lateness)
     • ERP documents → DomeBox tasks ("Assign in DomeBox")
     • HRMS sign-in  → the operator name on ERP documents                     */
var CX = window.MAXCONNECT || null;
var CXC = {};                                   // per-page cache of remote reads
function cxReady(which) { return !!(CX && CX[which].session()); }
function cxErr(id, e) {
  var m = e && e.message ? e.message : String(e);
  // a session that ended mid-way: redraw so the card offers sign-in again, and say why there
  if (/HRMS session ended/.test(m) && location.hash === "#/connections") { viewConnections(); id = "#hErr"; }
  else if (/^DomeBox:/.test(m) && CX && !CX.DOMEBOX.session() && location.hash === "#/connections") { viewConnections(); id = "#dErr"; }
  var b = $(id); if (b) b.innerHTML = errBox(m);
}
function cxOk(id, html) { var b = $(id); if (b) b.innerHTML = '<div class="note" style="background:var(--ok-bg);color:var(--ok)">' + html + "</div>"; }
function cxBusy(id, msg) { var b = $(id); if (b) b.innerHTML = '<p class="hint">' + esc(msg) + "…</p>"; }
function hrmsWorkspace(force) {
  if (!force && CXC.ws) return Promise.resolve(CXC.ws);
  return CX.HRMS.workspace().then(function (w) { CXC.ws = w || {}; return CXC.ws; });
}
function domeboxUsers(force) {
  if (!force && CXC.dbu) return Promise.resolve(CXC.dbu);
  return CX.DOMEBOX.users().then(function (u) { CXC.dbu = u; return u; });
}
function activeEmployees(ws) {
  return (ws.employees || []).filter(function (e) {
    return !e.exit_date && !/^(inactive|left|resigned|terminated|exited)$/i.test(String(e.status || ""));
  });
}
function lastMonth() { var d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); }

/* ---- payroll → journal entry */
function payrollTotals(rows) {
  var t = { n: rows.length, gross: 0, net: 0, pf: 0, esi: 0, pt: 0, tds: 0, pfE: 0, esiE: 0, other: 0 };
  rows.forEach(function (r) {
    t.gross += num(r.gross); t.net += num(r.net); t.pf += num(r.pf); t.esi += num(r.esi); t.pt += num(r.pt); t.tds += num(r.tds);
    t.pfE += num(r.pf_employer); t.esiE += num(r.esi_employer);
  });
  Object.keys(t).forEach(function (k) { if (k !== "n") t[k] = r2(t[k]); });
  t.other = r2(t.gross - t.net - t.pf - t.esi - t.pt - t.tds);   // advances, loans, canteen … whatever else HRMS deducted
  return t;
}
function payrollJE(month, t) {
  var d = newJE();
  d.date = month + "-" + String(new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate()).padStart(2, "0");   // month end
  d.source = "HRMS payroll " + month;
  d.remarks = "Salaries for " + month + " from HRMS (" + t.n + " employees)";
  var rows = [];
  var add = function (a, dr, cr) { if (r2(dr) || r2(cr)) rows.push({ account: a, ptype: "", party: "", debit: r2(dr), credit: r2(cr) }); };
  add("Salaries & Wages", t.gross + Math.max(0, -t.other), 0);
  add("Employer PF & ESI", t.pfE + t.esiE, 0);
  add("Salary Payable", 0, t.net);
  add("PF Payable", 0, t.pf + t.pfE);
  add("ESI Payable", 0, t.esi + t.esiE);
  add("Professional Tax Payable", 0, t.pt);
  add("TDS Payable", 0, t.tds);
  add("Other Salary Deductions", 0, Math.max(0, t.other));
  d.rows = rows;
  return d;
}
function payrollPosted(month) {
  return docs("je").filter(function (j) { return j.docstatus !== 2 && j.source === "HRMS payroll " + month; })[0] || null;
}

/* ---- DomeBox tasks from ERP documents */
function taskTemplate(dt, d) {
  var lines = (d.lines || []).slice(0, 15).map(function (l) { return "• " + l.code + " " + l.name + " — " + qf(l.qty) + " " + (l.uom || ""); }).join("\n");
  var more = d.lines && d.lines.length > 15 ? "\n… and " + (d.lines.length - 15) + " more" : "";
  var t = {
    mr: ["Raise purchase orders for " + d.name + " (" + (d.lines || []).length + ((d.lines || []).length === 1 ? " item)" : " items)"), d.schedule],
    po: ["Follow up delivery of " + d.name + " from " + d.partyName, d.schedule],
    pr: ["Bill " + d.name + " from " + d.partyName, addDays(today(), 3)],
    so: ["Deliver " + d.name + " to " + d.partyName, d.schedule],
    dn: ["Invoice " + d.name + " for " + d.partyName, addDays(today(), 2)],
    sinv: ["Collect " + money(d.docstatus === 1 ? outstanding("sinv", d) : d.grand) + " from " + d.partyName + " (" + d.name + ")", d.due],
    pinv: ["Pay " + d.partyName + " " + money(d.docstatus === 1 ? outstanding("pinv", d) : d.grand) + " (" + d.name + ", bill " + (d.billNo || "—") + ")", d.due],
    wo: ["Produce " + qf(num(d.qty) - num(d.produced)) + " × " + d.modelName + " (" + d.name + ")", d.planned]
  }[dt] || [DT[dt].label + " " + d.name, addDays(today(), 3)];
  var due = t[1] && t[1] >= today() ? t[1] : addDays(today(), 2);
  var desc = "From MAX ERP — " + DT[dt].label + " " + d.name + (d.partyName ? " · " + d.partyName : "") + "\n" + (lines ? lines + more : "") + (d.remarks ? "\n\n" + d.remarks : "");
  return { title: t[0].slice(0, 140), due: due, desc: desc };
}
function tasksFor(name) { return MAXDB.all("erp_sync").filter(function (s) { return s.kind === "task" && s.doc === name; }); }
async function assignInDomeBox(dt, d, tplOverride, link) {
  if (!cxReady("DOMEBOX")) { go("#/connections"); toast("Sign in to DomeBox first"); return; }
  var users;
  try { users = (await domeboxUsers()).filter(function (u) { return u.active !== false; }); }
  catch (e) { showErr(e); return; }
  var me = CX.DOMEBOX.session().user || {};
  var tpl = tplOverride || taskTemplate(dt, d);
  var w = document.createElement("div"); w.className = "dlg-back";
  w.innerHTML = '<div class="dlg" role="dialog" aria-modal="true" style="max-width:520px"><h2 style="margin:0 0 10px;font-size:16px">Assign in DomeBox</h2>' +
    '<div id="tkErr"></div><div class="fld"><label>Task</label><input id="tkTitle" maxlength="140"></div>' +
    '<div class="row" style="margin-top:8px"><div class="fld"><label>Assign to</label><select id="tkWho">' +
    users.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); }).map(function (u) { return '<option value="' + esc(u.username) + '"' + (u.username === me.username ? " selected" : "") + ">" + esc(u.name + (u.dept ? " · " + u.dept : "")) + "</option>"; }).join("") +
    '</select></div><div class="fld" style="max-width:170px"><label>Due</label><input type="date" id="tkDue"></div><div class="fld" style="max-width:130px"><label>Priority</label><select id="tkPri"><option>High</option><option selected>Medium</option><option>Low</option></select></div></div>' +
    '<div class="fld" style="margin-top:8px"><label>Details</label><textarea id="tkDesc" rows="6"></textarea></div>' +
    '<p class="hint">DomeBox applies its own rules: a Doer can only raise work to their manager or a head of department.</p>' +
    '<div class="actions" style="justify-content:flex-end"><button class="btn ghost" id="tkNo">Cancel</button><button class="btn" id="tkGo">Create task</button></div></div>';
  document.body.appendChild(w);
  $("#tkTitle").value = tpl.title; $("#tkDue").value = tpl.due; $("#tkDesc").value = tpl.desc; $("#tkTitle").focus();
  $("#tkNo").onclick = function () { w.remove(); };
  $("#tkGo").onclick = async function () {
    var who = $("#tkWho").value, b = $("#tkGo");
    b.disabled = true; b.textContent = "Creating…";
    try {
      var r = await CX.DOMEBOX.createTask({ title: $("#tkTitle").value.trim(), desc: $("#tkDesc").value, assignTo: who, dueDate: $("#tkDue").value, priority: $("#tkPri").value, jobCategory: "MAX ERP" });
      if (r.refused && r.refused.length && !(r.created && r.created.length)) throw new Error(r.refused.map(function (x) { return x.name + ": " + x.reason; }).join("\n"));
      var u = users.filter(function (x) { return x.username === who; })[0] || {};
      await MAXDB.batch([{ path: "erp_sync/task-" + uid(), data: { kind: "task", dt: dt, doc: d.name, link: link || "", assignee: who, assigneeName: u.name || who, title: $("#tkTitle").value.trim(), due: $("#tkDue").value, at: Date.now(), by: operator(), message: r.message || "" } }]);
      C = {}; w.remove(); toast("DomeBox task created for " + (u.name || who)); render();
    } catch (e) { $("#tkErr").innerHTML = errBox(e.message || e); b.disabled = false; b.textContent = "Create task"; }
  };
}

/* ---- the page */
function viewConnections() {
  setTitle("Connections");
  if (!CX) { VIEW.innerHTML = errBox("connectors.js did not load."); return; }
  var H = CX.HRMS.session(), D = CX.DOMEBOX.session();
  var signIn = function (p, label, userLabel, s, extra) {
    return s ? '<p><span class="pill ok">Connected</span> as <b>' + esc(s.email || (s.user && (s.user.name + " (" + s.user.role + ")")) || "") + "</b>" + (s.role ? " · role " + esc(s.role) : "") + (s.company ? " · " + esc(s.company) : "") +
        ' <button class="btn sm ghost" id="' + p + 'Out">Sign out</button></p>'
      : '<div class="row"><div class="fld"><label>' + userLabel + '</label><input id="' + p + 'User" autocomplete="username"></div><div class="fld"><label>Password</label><input id="' + p + 'Pass" type="password" autocomplete="current-password"></div><div style="flex:0"><button class="btn" id="' + p + 'In">Sign in</button></div></div>' +
        '<p class="hint">Your ' + label + ' account. The password goes to ' + label + ' only to sign in and is not kept; the session lasts until this tab closes.</p>';
  };
  VIEW.innerHTML =
    (window.MAXCONNECT_DEMO ? '<div class="note" style="background:var(--warn-bg);color:#6b4e00"><b>Simulated in this sample.</b> A shared sample cannot reach other servers, so HRMS and DomeBox here are stand-ins with made-up people: sign in with any email and password, and press <b>Find it</b> for DomeBox. In the real ERP these sign in to hrms.dynamicengineers.me and task.dynamicengineers.me.</div>' : "") +
    '<div class="note">MAX ERP works with the two systems you already run, through their own sign-in. It can only do what your account can do there, and neither system needs changing.</div>' +
    '<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));margin-bottom:14px">' +
      '<div class="card" style="margin:0"><h2>👥 HRMS — hrms.dynamicengineers.me</h2><div id="hErr"></div>' + signIn("h", "HRMS", "Email", H) +
        '<details><summary class="hint" style="cursor:pointer">Server address</summary><div class="row" style="margin-top:6px"><div class="fld"><input id="hUrl" value="' + esc(CX.HRMS.url()) + '"></div><div style="flex:0"><button class="btn ghost sm" id="hUrlSave">Save</button></div></div></details></div>' +
      '<div class="card" style="margin:0"><h2>✅ DomeBox Lite — task.dynamicengineers.me</h2><div id="dErr"></div>' +
        (CX.DOMEBOX.url() ? signIn("d", "DomeBox", "Email or username", D) : '<p class="hint">First, the DomeBox Lite web-app address (it ends in <b>/exec</b>).</p>') +
        '<details' + (CX.DOMEBOX.url() ? "" : " open") + '><summary class="hint" style="cursor:pointer">Server address</summary><div class="row" style="margin-top:6px"><div class="fld"><input id="dUrl" placeholder="https://script.google.com/macros/s/…/exec" value="' + esc(CX.DOMEBOX.url()) + '"></div><div style="flex:0" class="actions"><button class="btn ghost sm" id="dFind">Find it</button><button class="btn sm" id="dUrlSave">Save</button></div></div></details></div>' +
    "</div>" +
    '<div class="card"><h2>Payroll → Accounts</h2><p class="hint">Post a month’s salary from HRMS as one journal entry: salaries and employer PF/ESI as expenses, and net pay, PF, ESI, professional tax and TDS as payables. Only the totals come across — no one’s individual pay.</p>' +
      (H ? '<div class="row"><div class="fld" style="max-width:200px"><label>Month</label><input type="month" id="payM" value="' + lastMonth() + '"></div><div style="flex:0"><button class="btn" id="payLoad">Load payroll</button></div></div><div id="payOut"></div>' : '<p class="mutedc">Sign in to HRMS to use this.</p>') + "</div>" +
    '<div class="card"><h2>HRMS people → DomeBox team</h2><p class="hint">Everyone active in HRMS with an email address, checked against the DomeBox team by email. Add the ones DomeBox is missing. DomeBox Lite holds up to 50 people.</p>' +
      (H && D ? '<div class="actions"><button class="btn ghost" id="teamLoad">Compare</button></div><div id="teamOut"></div>' : '<p class="mutedc">Sign in to both to use this.</p>') + "</div>" +
    '<div class="card"><h2>HRMS leave → DomeBox</h2><p class="hint">Approved leave in HRMS is recorded in DomeBox, so days on leave are not counted as late work in DomeBox scores. Leave already in DomeBox is skipped.</p>' +
      (H && D ? '<div class="row"><div class="fld" style="max-width:200px"><label>Month</label><input type="month" id="lvM" value="' + today().slice(0, 7) + '"></div><div style="flex:0"><button class="btn ghost" id="lvLoad">Check</button></div></div><div id="lvOut"></div>' : '<p class="mutedc">Sign in to both to use this.</p>') + "</div>" +
    '<div class="card"><h2>ERP → DomeBox tasks</h2><p class="hint">Open any submitted document — a material request, purchase order, sales order, work order or an unpaid invoice — and press <b>Assign in DomeBox</b>. The task carries the document’s items and due date, and the document shows who it went to.</p>' +
      recentTasks() + "</div>";
  wireConnections();
}
function recentTasks() {
  var t = MAXDB.all("erp_sync").filter(function (s) { return s.kind === "task"; }).sort(function (a, b) { return b.at - a.at; }).slice(0, 10);
  if (!t.length) return "";
  return '<div class="tbl-wrap"><table><tr><th>Sent</th><th>Document</th><th>Task</th><th>To</th><th>Due</th></tr>' + t.map(function (x) {
    return "<tr><td>" + esc(new Date(x.at).toLocaleDateString("en-IN")) + '</td><td><a href="' + esc(x.link || ("#/form/" + x.dt + "/" + encodeURIComponent(x.doc))) + '">' + esc(x.doc) + "</a></td><td>" + esc(x.title) + "</td><td>" + esc(x.assigneeName) + "</td><td>" + esc(x.due || "") + "</td></tr>";
  }).join("") + "</table></div>";
}
function wireConnections() {
  var on = function (id, fn) { var e = $(id); if (e) e.onclick = fn; };
  var signInBtn = function (p, sys, errId) {
    on("#" + p + "In", async function () {
      var b = $("#" + p + "In"); b.disabled = true; b.textContent = "Signing in…";
      try {
        var s = await CX[sys].login($("#" + p + "User").value.trim(), $("#" + p + "Pass").value);
        CXC = {};
        if (sys === "HRMS") await useHrmsName(s); else if (s.user && s.user.name && operator() === "operator") MAXUSER.setName(s.user.name);
        $("#opName").textContent = operator(); viewConnections();
      } catch (e) { cxErr(errId, e); b.disabled = false; b.textContent = "Sign in"; }
    });
    var pass = $("#" + p + "Pass"); if (pass) pass.onkeydown = function (e) { if (e.key === "Enter") $("#" + p + "In").click(); };
    on("#" + p + "Out", function () { CX[sys].logout(); CXC = {}; viewConnections(); });
  };
  signInBtn("h", "HRMS", "#hErr"); signInBtn("d", "DOMEBOX", "#dErr");
  on("#hUrlSave", function () { var u = $("#hUrl").value.trim(); if (!/^https:\/\//.test(u)) return cxErr("#hErr", "The address must start with https://"); CX.HRMS.setUrl(u); CX.HRMS.logout(); toast("Saved"); viewConnections(); });
  on("#dUrlSave", function () { var u = $("#dUrl").value.trim(); if (!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(u)) return cxErr("#dErr", "That is not a DomeBox address. It looks like https://script.google.com/macros/s/…/exec"); CX.DOMEBOX.setUrl(u); CX.DOMEBOX.logout(); toast("Saved"); viewConnections(); });
  on("#dFind", async function () { try { $("#dUrl").value = await CX.DOMEBOX.discover(); toast("Found — press Save"); } catch (e) { cxErr("#dErr", e); } });
  on("#payLoad", loadPayroll); on("#teamLoad", loadTeam); on("#lvLoad", loadLeave);
}
async function useHrmsName(s) {
  try {
    var ws = await hrmsWorkspace(true);
    var me = (ws.employees || []).filter(function (e) { return (s.emp_code && e.emp_code === s.emp_code) || (e.email && String(e.email).toLowerCase() === String(s.email).toLowerCase()); })[0];
    MAXUSER.setName(me && me.name ? me.name : s.email);
  } catch (e) { MAXUSER.setName(s.email); }
}
async function loadPayroll() {
  var m = $("#payM").value; if (!/^\d{4}-\d{2}$/.test(m)) return;
  cxBusy("#payOut", "Reading payroll from HRMS");
  try {
    var ws = await hrmsWorkspace(true);
    var rows = (ws.payroll || []).filter(function (r) { return String(r.month) === m; });
    if (!rows.length) { $("#payOut").innerHTML = '<p class="hint">HRMS has no payroll run for ' + esc(m) + " that your account can see.</p>"; return; }
    var t = payrollTotals(rows), done = payrollPosted(m);
    var line = function (k, v) { return "<tr><td>" + k + '</td><td class="num">' + money(v) + "</td></tr>"; };
    $("#payOut").innerHTML = '<div class="tbl-wrap" style="margin-top:10px"><table style="max-width:460px"><tr><th>' + t.n + ' employees</th><th class="num">' + esc(m) + "</th></tr>" +
      line("Gross pay", t.gross) + line("Employee PF", t.pf) + line("Employee ESI", t.esi) + line("Professional tax", t.pt) + line("TDS", t.tds) + (t.other ? line("Other deductions", t.other) : "") +
      "<tfoot>" + line("Net pay", t.net) + "</tfoot>" + line("Employer PF", t.pfE) + line("Employer ESI", t.esiE) + "</table></div>" +
      (done ? '<p class="note">Already posted as <a href="#/form/je/' + encodeURIComponent(done.name) + '">' + esc(done.name) + "</a>" + (done.docstatus ? "" : " (draft)") + ".</p>"
        : '<div class="actions" style="margin-top:10px"><button class="btn" id="payPost">Make the journal entry</button><span class="hint">It opens as a draft for you to check and submit.</span></div>');
    var b = $("#payPost"); if (b) b.onclick = function () { PENDING_NEW = payrollJE(m, t); go("#/new/je/draft"); };
  } catch (e) { cxErr("#payOut", e); }
}
async function loadTeam() {
  cxBusy("#teamOut", "Reading both teams");
  try {
    var both = await Promise.all([hrmsWorkspace(true), domeboxUsers(true)]);
    var emps = activeEmployees(both[0]), dbu = both[1];
    var have = {}; dbu.forEach(function (u) { if (u.email) have[String(u.email).toLowerCase()] = u; });
    var noMail = emps.filter(function (e) { return !e.email; });
    var missing = emps.filter(function (e) { return e.email && !have[String(e.email).toLowerCase()]; });
    var hrmsMail = {}; emps.forEach(function (e) { if (e.email) hrmsMail[String(e.email).toLowerCase()] = 1; });
    var extra = dbu.filter(function (u) { return u.active !== false && u.email && !hrmsMail[String(u.email).toLowerCase()]; });
    var room = Math.max(0, 50 - dbu.filter(function (u) { return u.active !== false; }).length);
    $("#teamOut").innerHTML = '<p style="margin-top:10px">HRMS: <b>' + emps.length + "</b> active · DomeBox: <b>" + dbu.length + "</b> · in DomeBox already: <b>" + (emps.length - missing.length - noMail.length) + "</b> · room for " + room + " more</p>" +
      (missing.length ? '<div class="tbl-wrap"><table><tr><th><input type="checkbox" id="tmAll" checked style="width:auto"></th><th>Name</th><th>Email</th><th>Department</th><th>Designation</th><th>DomeBox role</th></tr>' +
        missing.map(function (e, i) { return '<tr><td><input type="checkbox" data-tm="' + i + '" checked style="width:auto"></td><td>' + esc(e.name) + "</td><td>" + esc(e.email) + "</td><td>" + esc(e.department || "") + "</td><td>" + esc(e.designation || "") +
          '</td><td><select data-tr="' + i + '"><option>Doer</option><option>HOD</option></select></td></tr>'; }).join("") + "</table></div>" +
        '<div class="row" style="margin-top:10px"><div class="fld" style="max-width:280px"><label>Starting password for them</label><input id="tmPass" type="text" minlength="8" placeholder="at least 8 characters"></div><div style="flex:0"><button class="btn" id="tmGo">Add to DomeBox</button></div></div>' +
        '<p class="hint">DomeBox emails each person a welcome; ask them to change the password when they first sign in.</p>' : '<p class="okc">✓ Everyone active in HRMS with an email is already in DomeBox.</p>') +
      (noMail.length ? '<p class="hint">' + noMail.length + " active employees have no email in HRMS and cannot be added: " + esc(noMail.slice(0, 8).map(function (e) { return e.name; }).join(", ")) + (noMail.length > 8 ? "…" : "") + "</p>" : "") +
      (extra.length ? '<p class="hint">In DomeBox but not active in HRMS (left, or a different email): ' + esc(extra.map(function (u) { return u.name; }).join(", ")) + ".</p>" : "") +
      '<div id="tmRes"></div>';
    var all = $("#tmAll"); if (all) all.onchange = function () { $$("[data-tm]").forEach(function (c) { c.checked = all.checked; }); };
    var go2 = $("#tmGo"); if (go2) go2.onclick = async function () {
      var pass = $("#tmPass").value;
      if (pass.length < 8) return cxErr("#tmRes", "Give a starting password of at least 8 characters.");
      var pick = $$("[data-tm]").filter(function (c) { return c.checked; }).map(function (c) { var i = +c.getAttribute("data-tm"), e = missing[i];
        return { row: i + 1, name: e.name, email: e.email, dept: e.department || "", jobProfile: e.designation || "", phone: e.phone || "", role: $('[data-tr="' + i + '"]').value }; });
      if (!pick.length) return cxErr("#tmRes", "Tick at least one person.");
      if (pick.length > room) return cxErr("#tmRes", "DomeBox Lite has room for " + room + " more people; you ticked " + pick.length + ".");
      go2.disabled = true; go2.textContent = "Adding…";
      try {
        var res = [];
        for (var k = 0; k < pick.length; k += 50) { var r = await CX.DOMEBOX.importUsers(pick.slice(k, k + 50), pass); res = res.concat(r.results || []); }
        var ok = res.filter(function (x) { return x.status === "added"; }), bad = res.filter(function (x) { return x.status !== "added"; });
        CXC.dbu = null;
        $("#tmRes").innerHTML = '<div class="note" style="background:var(--ok-bg);color:var(--ok)">Added ' + ok.length + " of " + pick.length + " to DomeBox.</div>" +
          (bad.length ? errBox(bad.map(function (x) { return x.name + ": " + x.message; }).join("\n")) : "");
        go2.textContent = "Done";
      } catch (e) { cxErr("#tmRes", e); go2.disabled = false; go2.textContent = "Add to DomeBox"; }
    };
  } catch (e) { cxErr("#teamOut", e); }
}
async function loadLeave() {
  var m = $("#lvM").value; if (!/^\d{4}-\d{2}$/.test(m)) return;
  cxBusy("#lvOut", "Reading leave from both");
  try {
    var both = await Promise.all([hrmsWorkspace(true), domeboxUsers(true), CX.DOMEBOX.leave()]);
    var ws = both[0], byMail = {}, emp = {};
    both[1].forEach(function (u) { if (u.email) byMail[String(u.email).toLowerCase()] = u; });
    (ws.employees || []).forEach(function (e) { emp[e.emp_code] = e; });
    var there = {}; both[2].forEach(function (l) { there[l.username + "|" + String(l.from).slice(0, 10)] = 1; });
    var sent = {}; MAXDB.all("erp_sync").forEach(function (s) { if (s.kind === "leave") sent[s.hrmsId] = 1; });
    var rows = (ws.leave || []).filter(function (l) {
      return l.status === "Approved" && String(l.from_date || "").slice(0, 7) <= m && String(l.to_date || l.from_date || "").slice(0, 7) >= m;
    }).map(function (l) {
      var e = emp[l.emp_code] || {}, u = e.email ? byMail[String(e.email).toLowerCase()] : null;
      var st = !u ? "not in DomeBox" : (there[u.username + "|" + String(l.from_date).slice(0, 10)] || sent[l.id]) ? "already there" : "to send";
      return { l: l, e: e, u: u, st: st };
    });
    var todo = rows.filter(function (r) { return r.st === "to send"; });
    $("#lvOut").innerHTML = rows.length ? '<div class="tbl-wrap" style="margin-top:10px"><table><tr><th>Employee</th><th>Type</th><th>From</th><th>To</th><th class="num">Days</th><th>DomeBox</th></tr>' +
      rows.map(function (r) { return "<tr><td>" + esc(r.e.name || r.l.emp_code) + "</td><td>" + esc(r.l.type || "") + "</td><td>" + esc(r.l.from_date) + "</td><td>" + esc(r.l.to_date || r.l.from_date) + '</td><td class="num">' + esc(r.l.days || "") + "</td><td>" +
        (r.st === "to send" ? '<span class="pill info">to send</span>' : r.st === "already there" ? '<span class="pill ok">already there</span>' : '<span class="pill muted">not in DomeBox</span>') + "</td></tr>"; }).join("") + "</table></div>" +
      (todo.length ? '<div class="actions" style="margin-top:10px"><button class="btn" id="lvGo">Send ' + todo.length + " to DomeBox</button></div>" : "") + '<div id="lvRes"></div>'
      : '<p class="hint">No approved leave in HRMS for ' + esc(m) + ".</p>";
    var b = $("#lvGo"); if (b) b.onclick = async function () {
      b.disabled = true; var ok = 0, bad = [];
      for (var i = 0; i < todo.length; i++) {
        var r = todo[i]; b.textContent = "Sending " + (i + 1) + " of " + todo.length + "…";
        try {
          await CX.DOMEBOX.setLeave(r.u.username, String(r.l.from_date).slice(0, 10), String(r.l.to_date || r.l.from_date).slice(0, 10), (r.l.type || "Leave") + " (from HRMS)");
          await MAXDB.batch([{ path: "erp_sync/leave-" + vendorDocId(String(r.l.id || uid())), data: { kind: "leave", hrmsId: r.l.id, username: r.u.username, from: r.l.from_date, to: r.l.to_date, at: Date.now() } }]);
          ok++;
        } catch (e) { bad.push((r.e.name || r.l.emp_code) + ": " + e.message); }
      }
      b.textContent = "Done";
      $("#lvRes").innerHTML = '<div class="note" style="background:var(--ok-bg);color:var(--ok)">Sent ' + ok + " leave record(s) to DomeBox.</div>" + (bad.length ? errBox(bad.join("\n")) : "");
    };
  } catch (e) { cxErr("#lvOut", e); }
}


/* ------------------------------------------------ Kitting 360, inside the ERP
   Kitting 360's screens run in a frame that fills the main area, loaded once and
   kept alive. Its own sidebar and title bar are hidden (it sees data-maxerp on
   its frame), so the ERP menu is the only menu. Both share one database. */
var K360_TABS = { home: "Kitting Dashboard", toc: "TOC — Assembly Drum", kit: "Full Kitting", week: "Week Plan", forecast: "7-Day Forecast", vendor: "Vendor Analysis",
  stock: "Live Inventory", master: "Item Master", grn: "GRN — Direct Material In", dispatch: "Dispatch — Direct Material Out", correct: "Stock Correction",
  stop: "Line Stoppages", bom: "Bill of Materials", data: "Master Data / Sync" };
function k360Frame() {
  var f = $("#k360");
  if (!f.getAttribute("src")) f.setAttribute("src", window.MAXERP_K360_URL || "../kitting360/index.html");
  return f;
}
function k360Ready(f) {
  try { var d = f.contentDocument, app = d && d.getElementById("app"); return !!(app && app.style.display === "block" && d.querySelector("#nav button[data-tab]")); }
  catch (e) { return false; }
}
function sizeK360() { ["#k360", "#portal"].forEach(function (id) { var f = $(id); if (f && !f.hidden) f.style.height = Math.max(320, window.innerHeight - $(".topbar").offsetHeight) + "px"; }); }
var k360Want = null;
function showK360(tab) {
  if (!K360_TABS[tab]) tab = "home";
  setTitle(K360_TABS[tab]);
  VIEW.hidden = true;
  var f = k360Frame(); f.hidden = false; sizeK360();
  k360Want = tab;
  var tries = 0;
  (function pick() {
    if (k360Want !== tab) return;
    if (!k360Ready(f)) { if (++tries < 300) setTimeout(pick, 100); return; }
    var b = f.contentDocument.querySelector('#nav button[data-tab="' + tab + '"]');
    if (b && !b.classList.contains("active")) b.click();
    else if (b && tab !== "home") b.click();
    try { f.contentWindow.scrollTo(0, 0); } catch (e) {}
  })();
}
/* The DEPL portal's own screens (Gate, Masters, Users & Permissions) also
   run inside this page, in a second frame, with their sidebar and top bar hidden
   (modules/shared/depl-embed.js). Same sign-in, same database; this menu is the only menu. */
var PORTAL = {
  gate: { file: "depl-gate.html", title: "Gate — In / Out Passes", mod: "gate" },
  masters: { file: "depl-masters.html", title: "Masters — Items, Parties, Machines", mod: "core" },
  admin: { file: "depl-admin.html", title: "Users & Permissions", mod: "admin" }
};
function showPortal(key, sub) {
  var pg = PORTAL[key], f = $("#portal");
  setTitle(pg.title); VIEW.hidden = true; f.hidden = false; sizeK360();
  var base = (window.MAXERP_PORTAL_ROOT || "/") + pg.file, cur = null;
  try { cur = f.contentWindow.location; } catch (e) {}
  if (cur && cur.pathname === base && f.getAttribute("src")) { if (cur.hash.replace(/^#/, "") !== sub) cur.hash = sub; return; }
  f.setAttribute("src", base + (sub ? "#" + sub : ""));
}
function hidePortal() { var f = $("#portal"); if (f) f.hidden = true; }
/* a portal screen moved within itself (e.g. opened a PO): keep the address in step */
window.addEventListener("message", function (e) {
  var m = e.data; if (e.origin !== location.origin || !m || !m.maxerpPortal || !PORTAL[m.maxerpPortal]) return;
  var want = "#/p/" + m.maxerpPortal + (m.hash ? "/" + m.hash.replace(/^#/, "") : "");
  if (m.go) { location.hash = want; return; }
  if (location.hash !== want && /^#\/p\//.test(location.hash)) history.replaceState(null, "", want);
});
function hideK360() { var f = $("#k360"); if (f) f.hidden = true; VIEW.hidden = false; k360Want = null; }
window.addEventListener("resize", sizeK360);

/* ----------------------------------------------------------------- boot */
var redrawT = null;
function scheduleRedraw() {
  C = {};
  clearTimeout(redrawT);
  redrawT = setTimeout(function () {
    // never repaint over a form someone is typing into
    if (FORM && (FORM.dirty || FORM.doc.docstatus === 0)) return;
    if (window.MAXSUITE && MAXSUITE.isEditing()) return;
    // nor over Connections, whose panels hold results fetched from HRMS / DomeBox
    if (/^#\/connections/.test(location.hash)) return;
    var y = window.scrollY; render(); window.scrollTo(0, y);
  }, 200);
}
/* Change my password (#/password), and "set a new password" after a reset e-mail link (#/password/reset).
   The current password is checked by signing in with it, which also makes the session fresh, so
   Supabase's "secure password change" rule is met. Google-only users have no password yet and may set one. */
function viewPassword(reset) {
  setTitle(reset ? "Set a new password" : "Change my password");
  var me = MAXDB.me ? (MAXDB.me() || {}) : {}, email = me.email || "";
  VIEW.innerHTML = '<div class="card" style="max-width:460px"><h2 style="font-size:20px">' + (reset ? "Set a new password" : "🔑 Change my password") + "</h2>" +
    '<p class="hint">' + (reset ? "You opened a password-reset link. Choose a new password for " : "Signed in as ") + "<b>" + esc(email) + "</b>.</p><div id=\"pwErr\"></div>" +
    '<form id="pwForm" autocomplete="on"><input type="email" autocomplete="username" value="' + esc(email) + '" hidden>' +
    (reset ? "" : '<div class="fld" id="pwCurBox" style="margin-bottom:10px"><label for="pwCur">Current password</label><input id="pwCur" type="password" autocomplete="current-password"></div>' +
      '<label class="hint" style="display:flex;gap:8px;align-items:center;margin:0 0 12px"><input type="checkbox" id="pwGoogle"> I sign in with Google and have no password yet</label>') +
    '<div class="fld" style="margin-bottom:10px"><label for="pwNew">New password (8 or more characters)</label><input id="pwNew" type="password" autocomplete="new-password" minlength="8" maxlength="72"></div>' +
    '<div class="fld" style="margin-bottom:6px"><label for="pwNew2">New password again</label><input id="pwNew2" type="password" autocomplete="new-password" maxlength="72"></div>' +
    '<label class="hint" style="display:flex;gap:8px;align-items:center;margin:0 0 14px"><input type="checkbox" id="pwShow"> Show passwords</label>' +
    '<div class="actions"><button class="btn" id="pwGo" type="submit" disabled>' + (reset ? "Save new password" : "Change password") + '</button><a href="#/dashboard" class="btn ghost">Cancel</a></div></form></div>';
  var cur = $("#pwCur"), g = $("#pwGoogle"), n1 = $("#pwNew"), n2 = $("#pwNew2"), go = $("#pwGo");
  function check() {
    if (cur) $("#pwCurBox").style.display = g.checked ? "none" : "";
    var why = "";
    if (cur && !g.checked && !cur.value) why = "Type your current password";
    else if (n1.value.length < 8) why = "The new password needs 8 or more characters";
    else if (n1.value !== n2.value) why = "The two new passwords are not the same";
    else if (cur && !g.checked && cur.value === n1.value) why = "The new password must be different";
    go.disabled = !!why; go.title = why;
    $("#pwErr").innerHTML = n2.value && n1.value !== n2.value ? '<div class="hint" style="color:var(--bad)">The two new passwords are not the same.</div>' : "";
  }
  [cur, n1, n2].forEach(function (x) { if (x) x.addEventListener("input", check); });
  if (g) g.addEventListener("change", check);
  $("#pwShow").addEventListener("change", function () { [cur, n1, n2].forEach(function (x) { if (x) x.type = $("#pwShow").checked ? "text" : "password"; }); });
  check(); (cur || n1).focus();
  $("#pwForm").onsubmit = async function (e) {
    e.preventDefault(); if (go.disabled) return;
    go.disabled = true; go.textContent = "Saving…";
    var fail = function (m) { $("#pwErr").innerHTML = errBox(m); go.disabled = false; go.textContent = reset ? "Save new password" : "Change password"; };
    try {
      var sb = MAXDB.sb;
      if (cur && !g.checked) {
        var a = await sb.auth.signInWithPassword({ email: email, password: cur.value });
        if (a.error) return fail(/invalid/i.test(a.error.message) ? "Your current password is wrong." : a.error.message);
      }
      var r = await sb.auth.updateUser({ password: n1.value });
      if (r.error) {
        var m = r.error.message || "", c = r.error.code || "";
        if (c === "same_password" || /different from the old/i.test(m)) return fail("The new password must be different from the old one.");
        if (c === "weak_password" || /weak|short/i.test(m)) return fail("That password is too easy to guess. Use a longer one with letters and numbers.");
        if (c === "reauthentication_needed" || /reauthenticat/i.test(m)) return fail("For safety, sign out, sign in again, then change your password straight away.");
        return fail(m);
      }
      if (reset) history.replaceState(null, "", location.pathname + "#/password");
      VIEW.innerHTML = '<div class="card" style="max-width:460px"><h2 style="font-size:20px">✅ Password changed</h2><p>Use the new password the next time you sign in' +
        (g && g.checked ? " with email and password (Sign in with Google keeps working too)" : "") + '.</p><div class="actions"><a class="btn" href="#/dashboard">Done</a></div></div>';
      toast("Password changed");
    } catch (err) { fail(err.message || String(err)); }
  };
}
/* Sign-in for the shared database: the same account as the DEPL portal. */
function signInScreen() {
  return new Promise(function (done) {
    $("#nav").innerHTML = "";
    VIEW.innerHTML = '<div class="card" style="max-width:420px;margin:40px auto"><img src="../shared/brand/maxerp-logo.png" alt="MAX ERP — Enterprise Resource Planning" style="display:block;width:230px;max-width:80%;margin:4px auto 14px"><h2 style="font-size:20px">Sign in to MAX ERP</h2>' +
      '<p class="hint">Use your DEPL portal account. Your Admin decides what you can open.</p><div id="formErr"></div>' +
      '<form id="siForm"><div class="fld" style="margin-bottom:10px"><label for="siEmail">Email</label><input id="siEmail" type="email" autocomplete="username" required></div>' +
      '<div class="fld" style="margin-bottom:14px"><label for="siPass">Password</label><input id="siPass" type="password" autocomplete="current-password" required></div>' +
      '<div class="actions"><button class="btn" id="siGo" type="submit">Sign in</button><a href="#" id="siForgot">Forgot password?</a></div></form>' +
      (window.MAXERP_SUPABASE && MAXERP_SUPABASE.portal ? '<p class="hint" style="margin-top:14px" id="siGoogleP" hidden>Company Google account? <a href="' + esc(MAXERP_SUPABASE.portal) + '?google=1" id="siGoogle">Sign in with Google</a></p>' : "") + '</div>';
    $("#siEmail").focus();
    // show "Sign in with Google" only when Google is switched on in Supabase
    if ($("#siGoogleP") && MAXERP_SUPABASE.url) fetch(MAXERP_SUPABASE.url + "/auth/v1/settings", { headers: { apikey: MAXERP_SUPABASE.key } })
      .then(function (r) { return r.json(); }).then(function (j) { var p = $("#siGoogleP"); if (p && j && j.external && j.external.google) p.hidden = false; }).catch(function () {});
    $("#siForm").onsubmit = async function (e) {
      e.preventDefault();
      var b = $("#siGo"); b.disabled = true; b.textContent = "Signing in…";
      try { await MAXDB.signIn($("#siEmail").value, $("#siPass").value); done(); }
      catch (err) { $("#formErr").innerHTML = errBox(err.message); b.disabled = false; b.textContent = "Sign in"; }
    };
    $("#siForgot").onclick = async function (e) {
      e.preventDefault();
      var em = $("#siEmail").value.trim();
      if (!em) { $("#formErr").innerHTML = errBox("Type your email first."); return; }
      try { await MAXDB.resetPassword(em); $("#formErr").innerHTML = '<div class="note">If that address has an account, a reset link is on its way.</div>'; }
      catch (err) { $("#formErr").innerHTML = errBox(err.message); }
    };
  });
}
/* ---- step notifications: the bell (rules and sending live in ../shared/notify.js) */
function agoText(t) { var s = (Date.now() - new Date(t).getTime()) / 1000; return s < 60 ? "just now" : s < 3600 ? Math.floor(s / 60) + " min ago" : s < 86400 ? Math.floor(s / 3600) + " h ago" : new Date(t).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }); }
function bellInit() {
  var N = window.MAXNOTIFY, btn = $("#bell"), pan = $("#bellPanel"); if (!N || !btn || !pan) return;
  btn.hidden = false;
  var show = "unread";
  function paint() {
    var all = N.list(), un = all.filter(function (n) { return !n.read; }), rows = show === "unread" ? un : all;
    $("#bellN").textContent = un.length ? (un.length > 99 ? "99+" : un.length) : "";
    $("#bellN").hidden = !un.length;
    btn.setAttribute("aria-label", un.length + " unread notifications");
    var popAsk = ("Notification" in window) && Notification.permission === "default";
    pan.innerHTML = '<div class="bph"><b>Notifications</b><span style="flex:1"></span>' +
      '<button class="btn sm ghost" data-bshow="unread"' + (show === "unread" ? ' aria-pressed="true"' : "") + '>Unread (' + un.length + ')</button>' +
      '<button class="btn sm ghost" data-bshow="all"' + (show === "all" ? ' aria-pressed="true"' : "") + '>All</button></div>' +
      (rows.length ? '<div class="bpl">' + rows.map(function (n) {
        return '<a class="bpi' + (n.read ? "" : " un") + '" href="' + esc(n.href || "#/") + '" data-nid="' + n.id + '"><b>' + esc(n.title) + "</b>" + (n.body ? "<span>" + esc(n.body) + "</span>" : "") +
          "<small>" + esc(agoText(n.created_at)) + (n.from_name ? " · from " + esc(n.from_name) : "") + " · for " + esc((MOD_LABEL[n.to_mod] || [])[1] || n.to_mod) + "</small></a>";
      }).join("") + "</div>" : '<p class="hint" style="padding:14px">' + (show === "unread" ? "Nothing waiting for you. When someone finishes a step that you do next, it shows here." : "No notifications in the last 30 days.") + "</p>") +
      '<div class="bpf">' + (un.length ? '<button class="btn sm ghost" id="bpAll">Mark all read</button>' : "") +
      (popAsk ? '<button class="btn sm ghost" id="bpPop">🔔 Pop-up alerts on this computer</button>' : "") + "</div>";
    pan.querySelectorAll("[data-bshow]").forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); show = b.getAttribute("data-bshow"); paint(); }; });
    pan.querySelectorAll("[data-nid]").forEach(function (a) { a.onclick = function () { N.markRead([+a.getAttribute("data-nid")]); pan.hidden = true; }; });
    if ($("#bpAll")) $("#bpAll").onclick = function (e) { e.stopPropagation(); N.markRead(null); };
    if ($("#bpPop")) $("#bpPop").onclick = function (e) { e.stopPropagation(); Notification.requestPermission().then(paint); };
  }
  btn.onclick = function (e) { e.stopPropagation(); pan.hidden = !pan.hidden; if (!pan.hidden) { paint(); N.refresh(); } };
  document.addEventListener("click", function (e) { if (!pan.hidden && !pan.contains(e.target) && e.target !== btn) pan.hidden = true; });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") pan.hidden = true; });
  N.on(function (list, fresh) {
    paint();
    if (fresh && fresh.length) {
      toast("🔔 " + fresh[0].title + (fresh.length > 1 ? " (+" + (fresh.length - 1) + " more)" : ""));
      if (("Notification" in window) && Notification.permission === "granted" && document.hidden)
        fresh.slice(0, 3).forEach(function (n) { try { var p = new Notification("MAX ERP: " + n.title, { body: n.body || "", tag: "maxerp-" + n.id, icon: "../shared/brand/favicon-192.png" }); p.onclick = function () { window.focus(); location.hash = n.href || "#/"; N.markRead([n.id]); }; } catch (x) {} });
    }
    if (/^#\/(dashboard)?$/.test(location.hash || "#/") && $("#dashNotes")) $("#dashNotes").outerHTML = dashNotes();
  });
  N.refresh();
  setInterval(function () { if (!document.hidden) N.refresh(); }, 60000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) N.refresh(); });
}
function dashNotes() {
  var N = window.MAXNOTIFY; if (!N || !window.MAXDB || MAXDB.mode !== "database") return "";
  var un = N.list().filter(function (n) { return !n.read; });
  if (!un.length) return '<div id="dashNotes"></div>';
  return '<div class="card" id="dashNotes"><h2>🔔 Waiting for you (' + un.length + ')</h2><p class="hint">Someone finished a step — the next one is yours.</p><div class="bpl">' +
    un.slice(0, 6).map(function (n) { return '<a class="bpi un" href="' + esc(n.href || "#/") + '" data-dnid="' + n.id + '"><b>' + esc(n.title) + "</b>" + (n.body ? "<span>" + esc(n.body) + "</span>" : "") + "<small>" + esc(agoText(n.created_at)) + (n.from_name ? " · from " + esc(n.from_name) : "") + "</small></a>"; }).join("") +
    "</div>" + (un.length > 6 ? '<p class="hint">and ' + (un.length - 6) + ' more — open the 🔔 at the top.</p>' : "") + "</div>";
}
document.addEventListener("click", function (e) { var a = e.target.closest && e.target.closest("[data-dnid]"); if (a && window.MAXNOTIFY) MAXNOTIFY.markRead([+a.getAttribute("data-dnid")]); });
async function boot() {
  $("#hamb").onclick = function () { $("#sidebar").classList.toggle("open"); };
  if (!window.MAXDB) { VIEW.innerHTML = errBox("The shared database did not load (../shared/maxdb.js)."); return; }
  var ONLINE = MAXDB.mode === "database";
  // on the DEPL site MAX ERP is the whole system: no "back to the portal" link, a sign-out instead
  var back = document.querySelector('.side-foot a[href="../../index.html"]');
  if (back && ONLINE) {
    back.href = "#"; back.textContent = "🚪 Sign out"; back.onclick = function (e) { e.preventDefault(); ask("Sign out of MAX ERP?", { ok: "Sign out" }).then(function (y) { if (y) MAXDB.signOut(); }); };
    var pw = document.createElement("a"); pw.href = "#/password"; pw.id = "pwLink"; pw.textContent = "🔑 Change my password";
    pw.style.marginRight = "12px"; back.parentNode.insertBefore(pw, back);
  }
  $("#opName").onclick = function (e) {
    e.preventDefault();
    if (ONLINE) { ask("Signed in as " + operator() + ". Sign out of MAX ERP?", { ok: "Sign out" }).then(function (y) { if (y) MAXDB.signOut(); }); return; }
    ask("Your name (recorded on documents):", { input: true, value: operator(), ok: "Save" }).then(function (n) { if (n != null && n.trim()) { MAXUSER.setName(n); $("#opName").textContent = operator(); } });
  };
  if (ONLINE) {
    setTitle("Sign in");
    if (!(await MAXDB.hasSession())) await signInScreen();
    VIEW.innerHTML = '<div class="card">Loading from the database…</div>';
    try { await MAXDB.ready; }
    catch (e) {
      setTitle("No access");
      var em = MAXDB.sessionEmail ? await MAXDB.sessionEmail().catch(function () { return ""; }) : "";
      var acc = MAXDB.myAccount ? await MAXDB.myAccount() : null;
      var outside = em && !/@dynamicengineers\.in$/i.test(em);
      var card = function (t, body) { return '<div class="card" style="max-width:520px;margin:40px auto"><img src="../shared/brand/maxerp-logo.png" alt="MAX ERP" style="display:block;width:200px;margin:0 auto 14px"><h2 style="font-size:20px">' + t + "</h2>" + body +
        '<div class="actions"><button class="btn ghost" id="soBtn">Sign out</button></div></div>'; };
      var who = em ? " as <b>" + esc(em) + "</b>" : "";
      if (acc && acc.deactivated_at) VIEW.innerHTML = card("Your login is switched off", "<p>You are signed in" + who + ". This login was switched off" + (acc.deactivated_reason ? ": " + esc(acc.deactivated_reason) : "") + ".</p><p class=\"hint\">Ask an Admin if this is a mistake.</p>");
      else if ((acc && !acc.is_active) || (e && e.notActive)) VIEW.innerHTML = card("Waiting for an Admin", "<p>You are signed in" + who + "." + (outside ? " This is an outside (non-company) Google account, so an Admin has to switch it on before you can use MAX ERP." : " Your login is not switched on yet.") + "</p>" +
        '<p class="hint">Ask an Admin to open <b>Setup → Users &amp; Permissions</b>, find this email among the accounts waiting to be switched on, switch it on and give you the modules you need. Then sign in again.</p>');
      else if (acc && acc.is_active && /permission to open MAX ERP/i.test(e && e.message || "")) VIEW.innerHTML = card("No modules yet", "<p>You are signed in" + who + " and your login is on, but no MAX ERP module has been given to you yet.</p><p class=\"hint\">Ask an Admin to give you the modules you need in <b>Setup → Users &amp; Permissions</b>.</p>");
      else VIEW.innerHTML = errBox(e.message || String(e)) + '<div class="actions"><button class="btn ghost" id="soBtn">Sign out</button>' +
        (window.MAXERP_SUPABASE.portal ? '<a class="btn ghost" href="' + esc(window.MAXERP_SUPABASE.portal) + '">DEPL portal</a>' : "") + "</div>";
      $("#soBtn").onclick = function () { MAXDB.signOut(); };
      return;
    }
  } else await MAXDB.ready;
  $("#opName").textContent = operator();
  if (ONLINE) bellInit();
  $("#dbState").innerHTML = ONLINE ? '<span style="color:#9df5c2">●</span> Shared database · ' + esc((MAXDB.me() || {}).role || "") + (MAXDB.me() && !MAXDB.me().add ? " · view only" : "")
    : MAXDB.persistent() ? '<span style="color:#ffd27a">●</span> This browser only' : '<span style="color:#ffb4b4">●</span> Memory only — not saved';
  try {
    if (ONLINE) VIEW.innerHTML = '<div class="card">Reading items, BOMs and stock from the IMS…</div>';
    var data = await MAXDB.master(window.MAXERP_DATA_URL || "../kitting360/data.json");
    K.comps = data.components || {}; K.models = data.models || []; K.meta = data.meta || {};
    K.models.forEach(function (m) { K.modelMap[m.id] = m; });
  } catch (e) {
    VIEW.innerHTML = errBox("Could not load the Kitting 360 master: " + (e.message || e) + (ONLINE ? "" : "\nOpen MAX ERP through a web server, not as a file — see README."));
    setTitle("Master data missing"); return;
  }
  ["inv", "grn", "dispatch", "corrections", "vendors", "maxlevel", "erp_gl", "erp_settings", "erp_supplier", "erp_customer", "erp_price", "erp_item_rate", "erp_sync"].concat(Object.keys(DT).map(function (k) { return DT[k].coll; }))
    .concat(window.MAXSUITE ? MAXSUITE.collections() : [])
    .forEach(function (c) { var first = true; MAXDB.collection(c).onSnapshot(function () { if (first) { first = false; return; } scheduleRedraw(); }); });
  if (SANDBOX && !MAXDB.getSync("erp_settings/main")) {
    try { await resetAll(true); } catch (e) { console.error(e); VIEW.innerHTML = errBox("Could not load the sample data: " + (e.message || e)); return; }
  }
  window.addEventListener("hashchange", render);
  window.addEventListener("beforeunload", function (e) { if (FORM && FORM.dirty) { e.preventDefault(); e.returnValue = ""; } });
  render();
}
boot();

// exposed for tests and the console
window.MAXERP_API = {
  $: $, $$: $$, esc: esc, num: num, r2: r2, r3: r3, money: money, qf: qf, today: today, addDays: addDays, daysBetween: daysBetween,
  uid: uid, toast: toast, ask: ask, invKey: invKey, keyId: vendorDocId, clone: clone, sum: sum, operator: operator, errBox: errBox,
  K: K, stockOf: stockOf, nameOf: nameOf, uomOf: uomOf, valRate: valRate, computeKit: computeKit, fgOf: fgOf,
  suppliers: suppliers, customers: customers, partyList: partyList, findParty: findParty, stateOf: stateOf,
  docs: docs, getDoc: getDoc, outstanding: outstanding, statusOf: statusOf, statusPill: statusPill, DT: DT, glRows: glRows, partyName: partyName,
  setTitle: setTitle, go: go, view: function () { return VIEW; }, datalists: datalists, settings: settings, inWords: inWords,
  canView: canView, canAdd: canAdd, canAdmin: canAdmin, SANDBOX: SANDBOX,
  reset: function () { C = {}; }, rerender: function () { C = {}; render(); },
  makeFrom: makeFrom, payFor: payFor, refLink: refLink, seesMoney: seesMoney, FLOW_FROM: FLOW_FROM,
  grnBills: grnBills, grnBooked: grnBooked, grnToBook: grnToBook, dispGroups: dispGroups, dispBooked: dispBooked, dispToBook: dispToBook, poForBill: poForBill,
  openNew: function (dt, d) { PENDING_NEW = d; go("#/new/" + dt + "/draft"); }, newDoc: newDoc, lineFor: lineFor, setParty: setParty,
  assignInDomeBox: assignInDomeBox, tasksFor: tasksFor, domeboxReady: function () { return cxReady("DOMEBOX"); },
  /* insert menu entries before Setup: [group, route, label, module] */
  addNav: function (entries) { var at = NAV.findIndex(function (n) { return n[0] === "Setup"; }); NAV.splice(at < 0 ? NAV.length : at, 0, ...entries); },
  /* stock movement ops (Kitting 360 inv records) for a {sku: delta} map */
  stockOps: function (ops, deltas, source, ref) {
    var ts = Date.now();
    Object.keys(deltas).forEach(function (sku) { if (!deltas[sku]) return; ops.push({ path: "inv/" + invKey(sku), data: { sku: String(sku), qty: r3(stockOf(sku) + deltas[sku]), ts: ts, source: source || "MAX ERP", ref: ref || "" } }); });
  },
  /* a document number: the company series in the shared database, a local counter otherwise */
  nextName: async function (doctype, prefix, ops) {
    if (MAXDB.mode === "database") { var r = await MAXDB.sb.rpc("maxerp_next_code", { p_doctype: doctype }); if (r.error) throw new Error(r.error.message); return r.data; }
    var y = today().slice(0, 4), key = prefix + "-" + y, cur = MAXDB.getSync("erp_series/" + key) || { n: 0 }, n = num(cur.n) + 1;
    var pend = ops.filter(function (o) { return o.path === "erp_series/" + key; }).pop(); if (pend) n = num(pend.data.n) + 1;
    ops.push({ path: "erp_series/" + key, data: { n: n } }); return key + "-" + String(n).padStart(5, "0");
  },
  printHTML: function (title, html) {
    var s = settings();
    printNow('<div style="border-bottom:2px solid #0b3d91;padding-bottom:8px;margin-bottom:10px;display:flex;justify-content:space-between"><div><div style="font-size:18px;font-weight:800;color:#0b3d91">' + esc(s.company) + "</div><div>" + esc(s.address) + "</div>" + (s.gstin ? "<div>GSTIN: " + esc(s.gstin) + "</div>" : "") + '</div><div style="font-size:16px;font-weight:700">' + esc(title) + "</div></div>" + html);
  }
};
window.MAXERP = { K: K, DT: DT, stockOf: stockOf, statusOf: statusOf, outstanding: outstanding, computeKit: computeKit, balances: balances, glRows: glRows, docs: docs, inWords: inWords, gstSplit: gstSplit, reset: function () { C = {}; } };
})();
