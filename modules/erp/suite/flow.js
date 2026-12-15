/* ============================================================================
   Document flow — every stage connected to the stages around it.

   One index of every reference between records, whatever module made them:
     ERP documents   line refs (mr/root/src), against, wo.so, pay.refs,
                     pr.asn, pr.grnBill, dn.dispatchTs, mr.fromDoc
     SRM             srm_asn.po, srm_ret.qcLot / po
     Kitting 360     grnbills.asn, dispatch groups (booked by a Delivery Note)
     LabQC           qc_lot.grnRef (GRN bill or Purchase Receipt), qc_test.dnRef
     Docs / Badlav   dcm_tc.dnRef / testRef, dcm_doc.crRef
     Jobber          job_in.challan
   From any record the connected chain is walked and drawn stage by stage, with
   the next step as a button. Only records the person may open are indexed.
   ========================================================================== */
(function () {
  "use strict";
  var A = window.MAXERP_API, S = window.MAXSUITE;
  if (!A) return;
  var esc = A.esc, num = A.num, qf = A.qf;
  var ERP = ["mr", "po", "pr", "pinv", "so", "wo", "dn", "sinv", "pay"];

  /* the stages of each chain, in the order the work happens */
  var CHAINS = {
    buy: { title: "Buying", stages: [["mr", "Material Request"], ["po", "Purchase Order"], ["asn", "Shipping notice (ASN)"], ["grn", "Goods receipt"], ["qc", "Inspection"], ["ret", "Return to supplier"], ["pinv", "Purchase Invoice"], ["payP", "Payment"]] },
    sell: { title: "Selling", stages: [["sched", "OEM schedule"], ["so", "Sales Order"], ["wo", "Work Order"], ["disp", "Kitting dispatch"], ["dn", "Delivery Note"], ["cert", "Lab test / certificate"], ["sinv", "Sales Invoice"], ["payR", "Receipt"]] },
    job: { title: "Job work", stages: [["jout", "Job work challan"], ["jin", "Job work receipt"]] },
    chg: { title: "Change control", stages: [["cr", "Change request"], ["doc", "Controlled document"]] }
  };
  var STAGE_CHAIN = {};
  Object.keys(CHAINS).forEach(function (c) { CHAINS[c].stages.forEach(function (s) { STAGE_CHAIN[s[0]] = c; }); });
  var SUITE_STAGE = { srm_asn: "asn", qc_lot: "qc", srm_ret: "ret", smp_sched: "sched", qc_test: "cert", dcm_tc: "cert", job_out: "jout", job_in: "jin", chg_req: "cr", dcm_doc: "doc" };

  function build() {
    var N = {}, adj = {}, byName = {}, later = [];
    function add(id, n) { n.id = id; N[id] = n; adj[id] = adj[id] || {}; if (n.name && !byName[n.name]) byName[n.name] = id; }
    function link(a, b) { later.push([a, b]); }
    function name(nm) { return nm ? byName[nm] : null; }
    var seeErp = A.canView("maxerp"), seeKit = seeErp || A.canView("kit");
    if (seeErp) ERP.forEach(function (dt) {
      A.docs(dt).forEach(function (d) {
        if (d.docstatus === 2 || !d.name) return;
        add("e:" + dt + ":" + d.name, { kind: dt, dt: dt, rec: d, name: d.name, stage: dt === "pay" ? (d.ptype === "Receive" ? "payR" : "payP") : dt === "pr" ? "grn" : dt,
          label: A.DT[dt].label + " " + d.name, sub: d.partyName || d.modelName || "", status: A.statusOf(dt, d), href: "#/form/" + dt + "/" + encodeURIComponent(d.name) });
      });
    });
    if (S) Object.keys(SUITE_STAGE).forEach(function (k) {
      var t = S.types[k]; if (!t || !A.canView(t.mod)) return;
      S.recs(k).forEach(function (d) {
        if (d.docstatus === 2) return;
        add("s:" + k + ":" + d._id, { kind: k, rec: d, name: d.name || d._id, stage: SUITE_STAGE[k], label: t.label + " " + (d.name || "(draft)"),
          sub: d.supplier || d.customer || d.vendor || d.jobber || d.title || (d.sku ? d.sku : ""), status: S.statusOf(t, d), href: S.link(k, d._id) });
      });
    });
    if (seeKit && A.grnBills) {
      A.grnBills().forEach(function (b) {
        var bk = A.grnBooked(b.billId);
        add("g:" + b.billId, { kind: "grnbill", rec: b, name: b.billId, stage: "grn", label: "Kitting GRN " + (b.bill || b.billId), sub: b.vendor || "",
          status: b.status === "pending" ? "Awaiting verification" : bk ? "Booked" : A.grnToBook(b) ? "To book" : "Before linking", href: "#/flow/g/" + encodeURIComponent(b.billId) });
      });
      A.dispGroups().forEach(function (g) {
        var bk = A.dispBooked(g.ts);
        add("d:" + g.ts, { kind: "disp", rec: g, name: "", stage: "disp", label: "Kitting dispatch " + (g.date || ""), sub: g.rows.map(function (r) { return qf(r.qty) + " × " + (r.fgName || r.fgId); }).join(", "),
          status: bk ? "Booked" : A.dispToBook(g) ? "To book" : "Before linking", href: "#/flow/d/" + encodeURIComponent(g.ts) });
      });
    }
    /* the references */
    Object.keys(N).forEach(function (id) {
      var n = N[id], d = n.rec;
      if (n.dt) {
        (d.lines || []).forEach(function (l) { [l.mr, l.root, l.src].forEach(function (r) { if (r && r.name) link(id, "e:" + r.dt + ":" + r.name); }); });
        if (d.against) link(id, name(d.against));
        if (d.fromDoc) link(id, name(d.fromDoc));
        if (n.dt === "wo" && d.so) link(id, "e:so:" + d.so);
        if (n.dt === "pay") (d.refs || []).forEach(function (r) { if (num(r.allocated) > 0) link(id, "e:" + r.dt + ":" + r.name); });
        if (d.asn) link(id, name(d.asn));
        if (d.grnBill) link(id, "g:" + d.grnBill);
        if (d.dispatchTs) link(id, "d:" + d.dispatchTs);
      } else if (n.kind === "srm_asn") { if (d.poSrc === "erp" && d.po) link(id, "e:po:" + d.po); }
      else if (n.kind === "grnbill") { if (d.asn) link(id, name(d.asn)); }
      else if (n.kind === "qc_lot") { if (d.grnRef) link(id, N["g:" + d.grnRef] ? "g:" + d.grnRef : name(d.grnRef)); }
      else if (n.kind === "srm_ret") { link(id, name(d.qcLot)); if (d.po) link(id, "e:po:" + d.po); }
      else if (n.kind === "qc_test") { link(id, name(d.dnRef)); }
      else if (n.kind === "dcm_tc") { link(id, name(d.dnRef)); link(id, name(d.testRef)); }
      else if (n.kind === "job_in") { link(id, name(d.challan)); }
      else if (n.kind === "dcm_doc") { link(id, name(d.crRef)); }
    });
    later.forEach(function (e) { var a = e[0], b = e[1]; if (a && b && a !== b && N[a] && N[b]) { adj[a][b] = 1; adj[b][a] = 1; } });
    return { N: N, adj: adj, byName: byName };
  }

  /* the connected records: payments and OEM schedules are hubs (one payment can settle many invoices),
     so they are shown but not walked through — unless the walk starts at them */
  function chain(G, start) {
    var seen = {}, out = [], q = [start]; seen[start] = 1;
    while (q.length && out.length < 150) {
      var id = q.shift(), n = G.N[id]; if (!n) continue; out.push(n);
      if (id !== start && (n.kind === "pay" || n.kind === "smp_sched")) continue;
      Object.keys(G.adj[id] || {}).forEach(function (x) { if (!seen[x]) { seen[x] = 1; q.push(x); } });
    }
    return out;
  }

  /* ------------------------------------------------------- next steps */
  function pend(d, f) { return A.sum(d.lines || [], function (l) { return Math.max(0, num(l.qty) - num(l[f])); }); }
  function mk(from, d, to, label) {
    return { label: label, run: function () { var nd = A.makeFrom(from, d, to); if (!nd || !nd.lines.length) { A.toast("Nothing left on " + d.name); return; } A.openNew(to, nd); } };
  }
  function inspectedBills() { var x = {}; if (S && S.types.qc_lot) S.recs("qc_lot").forEach(function (q) { if (q.docstatus !== 2) x[(q.grnRef || "") + "|" + q.sku] = 1; }); return x; }
  function waitingInspection(billId) {
    var done = inspectedBills();
    return MAXDB.all("grn").filter(function (g) { return g.billId === billId && num(g.qty) > 0 && !done[billId + "|" + g.sku]; });
  }
  function nextSteps(n, G, list) {
    var out = [], d = n.rec, erp = A.canAdd("maxerp"), money = A.seesMoney();
    var has = function (stage) { return list.some(function (x) { return x.stage === stage; }); };
    if (n.dt && d.docstatus !== 1) return out;
    switch (n.kind) {
      case "mr": if (erp && pend(d, "ordered") > 0) out.push(mk("mr", d, "po", "Create Purchase Order")); break;
      case "po":
        if (pend(d, "received") > 0) {
          if (S && S.asnFromPo && A.canAdd("srm")) out.push({ label: "Shipping notice (ASN) for the supplier", run: function () { S.asnFromPo(d.name); } });
          if (erp) out.push(mk("po", d, "pr", "Receive (Purchase Receipt)"));
        }
        if (erp && A.sum(d.lines, function (l) { return Math.max(0, num(l.received) - num(l.billed)); }) > 0) out.push(mk("po", d, "pinv", "Create Purchase Invoice"));
        break;
      case "srm_asn":
        if (d.docstatus === 1 && n.status !== "Received") {
          if (A.canAdd("kit") || erp) out.push({ label: "📷 Receive in GRN", run: function () { A.go("#/s/asn_in/" + encodeURIComponent(d.name)); } });
          if (erp && S.asnMakePR && d.poSrc === "erp") out.push({ label: "Make Purchase Receipt", run: function () { S.asnMakePR(d); } });
        }
        break;
      case "grnbill":
        if (n.status === "To book" && erp) out.push({ label: "Book on purchase order", run: function () { A.go("#/flow/g/" + encodeURIComponent(d.billId)); } });
        if (n.status === "Awaiting verification") out.push({ label: "Verify in Kitting 360 GRN", run: function () { A.go("#/k/grn"); } });
        if (d.status === "verified" && A.canAdd("qc") && waitingInspection(d.billId).length) out.push({ label: "Inspect (" + waitingInspection(d.billId).length + " waiting)", run: function () { A.go("#/s/qc_pend"); } });
        break;
      case "pr":
        if (A.canAdd("qc") && S && S.types.qc_lot && waitingInspection(d.grnBill || d.name).length) out.push({ label: "Inspect (" + waitingInspection(d.grnBill || d.name).length + " waiting)", run: function () { A.go("#/s/qc_pend"); } });
        if (erp && pend(d, "billed") > 0) out.push(mk("pr", d, "pinv", "Create Purchase Invoice"));
        break;
      case "qc_lot":
        if (d.docstatus === 1 && num(d.rejected) > 0 && !has("ret") && S.types.srm_ret && A.canAdd("srm")) out.push({ label: "Return " + qf(d.rejected) + " to the supplier", run: function () { S.returnFromQc(d); } });
        break;
      case "pinv": case "sinv":
        if (erp && money && A.outstanding(n.kind, d) > 0.005) out.push({ label: n.kind === "sinv" ? "Receive payment" : "Record payment", run: function () { A.payFor(n.kind, d.name); } });
        if (n.kind === "sinv" && S && S.types.dcm_tc && A.canAdd(S.types.dcm_tc.mod) && !has("cert")) out.push({ label: "Test certificate", run: function () { S.openNew("dcm_tc", { customer: d.partyName, customerKey: d.party, dnRef: d.name, model: (d.lines[0] || {}).code || "" }); } });
        break;
      case "so":
        if (erp && pend(d, "delivered") > 0) {
          d.lines.forEach(function (l, i) { if (num(l.qty) - num(l.delivered) > 0) out.push({ label: "Work Order — " + (l.name || l.code), run: function () { A.go("#/new/wo/" + encodeURIComponent(d.name) + "/" + i); } }); });
          out.push(mk("so", d, "dn", "Create Delivery Note"));
        }
        if (erp && pend(d, "billed") > 0) out.push(mk("so", d, "sinv", "Create Sales Invoice"));
        break;
      case "wo":
        var so = d.so && A.getDoc("so", d.so);
        if (erp && so && so.docstatus === 1 && num(d.produced) > 0) out.push({ label: "Deliver " + (d.modelName || d.model) + " (Delivery Note)", run: function () {
          var dn = A.makeFrom("so", so, "dn"); dn.lines = dn.lines.filter(function (l) { return l.code === d.model; }); dn.lines.forEach(function (l) { l.qty = Math.min(num(l.qty), num(d.produced)); });
          if (!dn.lines.length) { A.toast("Nothing left to deliver for " + d.model + " on " + so.name); return; } A.openNew("dn", dn); } });
        break;
      case "disp": if (n.status === "To book" && erp) out.push({ label: "Book on sales order", run: function () { A.go("#/flow/d/" + encodeURIComponent(d.ts)); } }); break;
      case "dn":
        if (erp && pend(d, "billed") > 0) out.push(mk("dn", d, "sinv", "Create Sales Invoice"));
        if (S && S.types.dcm_tc && A.canAdd(S.types.dcm_tc.mod) && !has("cert")) out.push({ label: "Test certificate", run: function () { S.openNew("dcm_tc", { customer: d.partyName, customerKey: d.party, dnRef: d.name, model: (d.lines[0] || {}).code || "" }); } });
        break;
    }
    return out;
  }

  /* --------------------------------------------------------- the card */
  var ACTS = [];
  var FP = { Booked: "ok", "To book": "warn", "Awaiting verification": "warn", "Before linking": "muted" };
  function pill(n) {
    if (FP[n.status]) return '<span class="pill ' + FP[n.status] + '">' + esc(n.status) + "</span>";
    return n.dt || !S ? A.statusPill(n.status) : S.pill(n.status);
  }
  function card(startId) {
    ACTS = [];
    var G = build(), start = G.N[startId];
    if (!start) return "";
    var list = chain(G, startId);
    var chains = []; list.forEach(function (n) { var c = STAGE_CHAIN[n.stage]; if (c && chains.indexOf(c) < 0) chains.push(c); });
    var steps = nextSteps(start, G, list), base = 0;
    steps.forEach(function (s) { ACTS.push(s); });
    var html = chains.map(function (c) {
      var C = CHAINS[c], last = -1, first = -1;
      C.stages.forEach(function (s, i) { if (list.some(function (n) { return n.stage === s[0]; })) { last = i; if (first < 0) first = i; } });
      return '<div class="fch"><div class="fct">' + esc(C.title) + "</div><div class=\"fst\">" + C.stages.map(function (s, i) {
        var here = list.filter(function (n) { return n.stage === s[0]; }), cur = here.some(function (n) { return n.id === startId; });
        return '<div class="fsg' + (here.length ? " on" : i < last && i > first ? " skip" : "") + (cur ? " cur" : "") + '"><div class="fsl">' + (i + 1) + " · " + esc(s[1]) + "</div>" +
          (here.length ? here.slice(0, 4).map(function (n) {
            return '<a class="fit' + (n.id === startId ? " me" : "") + '" href="' + n.href + '"><b>' + esc(n.label) + "</b>" + (n.sub ? "<small>" + esc(String(n.sub).slice(0, 60)) + "</small>" : "") + pill(n) + "</a>";
          }).join("") + (here.length > 4 ? '<small class="mutedc">+' + (here.length - 4) + " more</small>" : "") : '<small class="mutedc">' + (i < last && i > first ? "skipped" : "—") + "</small>") + "</div>";
      }).join('<span class="farr">›</span>') + "</div></div>";
    }).join("");
    return '<div class="card flowc" id="docFlow"><h2>Document flow</h2><p class="hint">Every stage this record is connected to. Click any step to open it.</p>' + html +
      (steps.length ? '<div class="fnext"><b>Next step:</b> ' + steps.map(function (s, i) { return '<button class="btn sm' + (i ? " ghost" : "") + '" data-fx="' + (base + i) + '">' + esc(s.label) + "</button>"; }).join(" ") + "</div>" : "") + "</div>";
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-fx]"); if (!b) return;
    var a = ACTS[+b.getAttribute("data-fx")]; if (!a) return;
    e.preventDefault();
    try { a.run(); } catch (err) { A.ask(err.message || String(err), { ok: "OK", noCancel: true }); }
  });
  window.MAXFLOW = { card: card, build: build, chain: chain, wire: function () {} };
})();
