/* MAX ERP — step notifications.
   When a stage is completed, the people who do the NEXT stage are told: "PO submitted → SRM, send the
   ASN", "GRN verified → book it on the PO, inspect it", "Delivery Note → make the invoice" …
   One hook on the shared database (MAXDB.onWrite) sees every write the signed-in person makes —
   MAX ERP documents, the suite modules, and Kitting 360 GRNs / dispatches — compares the record
   before and after, and sends a notification only on a real stage change. A notification is
   addressed to a module + right (e.g. qc/add = whoever records inspections), so it reaches whoever
   holds that right today. Stored and filtered in the database (maxerp_notify / maxerp_my_notifications). */
(function () {
  "use strict";
  if (window.MAXNOTIFY) return;
  var DB = function () { return window.MAXDB && MAXDB.mode === "database" && MAXDB.sb ? MAXDB : null; };
  var enc = encodeURIComponent;
  var num = function (v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; };
  var qf = function (v) { return (Math.round(num(v) * 100) / 100).toLocaleString("en-IN"); };
  var submitted = function (o, n) { return !!n && n.docstatus === 1 && (!o || o.docstatus !== 1); };
  var cancelled = function (o, n) { return !!n && n.docstatus === 2 && !!o && o.docstatus === 1; };
  var lines = function (d) { return (d && d.lines) || []; };
  var items = function (d) { var l = lines(d); return l.length + " item" + (l.length === 1 ? "" : "s"); };
  var FLOW_FROM = "2026-12-15";   // older Kitting records (before linking) are history: no "book it" alerts

  /* ---- who does the next stage: returns [{to_mod, to_right, title, body, href, ref, stage}] */
  var ERP = {
    mr: function (o, n, f) { if (submitted(o, n)) return [msg("maxerp", "add", "Material Request " + n.name + " — make a Purchase Order", items(n) + " requested" + (n.fromDoc ? " for " + n.fromDoc : "") + ".", f, "mr")]; },
    po: function (o, n, f) {
      if (submitted(o, n)) return [
        msg("srm", "add", "PO " + n.name + " to " + (n.partyName || "supplier") + " — send the shipping notice (ASN)", items(n) + (n.schedule ? ", required by " + n.schedule : "") + ".", f, "po-srm"),
        msg("kit", "add", "PO " + n.name + " placed with " + (n.partyName || "supplier") + " — goods to receive", items(n) + ". Receive them in GRN when they arrive.", f, "po-kit")];
      if (cancelled(o, n)) return [msg("srm", "add", "PO " + n.name + " was cancelled", "Tell " + (n.partyName || "the supplier") + " not to dispatch.", f, "po-x"), msg("kit", "add", "PO " + n.name + " was cancelled", "Do not receive goods against it.", f, "po-xk")];
    },
    pr: function (o, n, f) {
      if (!submitted(o, n)) return;
      var out = [msg("maxerp", "add", "Goods received on " + n.name + " — make the Purchase Invoice", (n.partyName || "") + " · " + items(n) + ".", f, "pr-bill")];
      if (!n.grnBill) out.push(msg("qc", "add", "Goods received from " + (n.partyName || "supplier") + " — inspect", n.name + " · " + items(n) + ".", "#/s/qc_pend", "pr-qc", "e:pr:" + n.name));
      return out;
    },
    pinv: function (o, n, f) { if (submitted(o, n)) return [msg("maxerp", "admin", "Purchase Invoice " + n.name + " — pay " + (n.partyName || "the supplier"), (n.due ? "Due " + n.due + ". " : "") + "Record the payment when it is made.", f, "pinv-pay")]; },
    so: function (o, n, f) {
      if (submitted(o, n)) return [
        msg("maxerp", "add", "Sales Order " + n.name + " from " + (n.partyName || "customer") + " — make the Work Orders", items(n) + (n.schedule ? ", delivery by " + n.schedule : "") + ".", f, "so-wo"),
        msg("kit", "add", "Sales Order " + n.name + " — plan kitting and dispatch", (n.partyName || "") + " · " + lines(n).map(function (l) { return qf(l.qty) + " × " + (l.name || l.code); }).slice(0, 4).join(", "), f, "so-kit")];
      if (cancelled(o, n)) return [msg("kit", "add", "Sales Order " + n.name + " was cancelled", "Stop kitting / dispatch for it.", f, "so-x")];
    },
    wo: function (o, n, f) {
      if (submitted(o, n)) return [msg("maxerp", "add", "Work Order " + n.name + " released — produce " + qf(n.qty) + " × " + (n.modelName || n.model || ""), (n.so ? "For " + n.so + ". " : "") + "Record production on the Work Order.", f, "wo-make")];
      if (n && n.docstatus === 1 && o && num(n.produced) > num(o.produced))
        return [msg("maxerp", "add", qf(num(n.produced) - num(o.produced)) + " × " + (n.modelName || n.model || "") + " produced on " + n.name + " — deliver", (num(n.produced) >= num(n.qty) ? "Work Order complete. " : qf(n.produced) + " of " + qf(n.qty) + " done. ") + "Make the Delivery Note.", f, "wo-dn-" + num(n.produced))];
    },
    dn: function (o, n, f) {
      if (submitted(o, n)) return [msg("maxerp", "add", "Delivered on " + n.name + " — make the Sales Invoice", (n.partyName || "") + " · " + items(n) + ".", f, "dn-inv"),
        msg("doc", "add", "Delivery " + n.name + " to " + (n.partyName || "customer") + " — issue the test certificate", items(n) + ".", f, "dn-tc")];
    },
    sinv: function (o, n, f) { if (submitted(o, n)) return [msg("maxerp", "admin", "Sales Invoice " + n.name + " — receive payment from " + (n.partyName || "the customer"), (n.due ? "Due " + n.due + ". " : "") + "Record the receipt when it comes in.", f, "sinv-pay")]; }
  };
  var SUITE = {
    srm_asn: function (o, n, id) { if (submitted(o, n)) return [msg("kit", "add", "Supplier dispatched " + (n.name || "ASN") + " — receive in GRN", (n.supplier || "") + (n.poRef ? " · PO " + n.poRef : "") + (n.eta ? " · arriving " + n.eta : "") + ". Scan its QR at the gate.", "#/s/asn_in/" + enc(n.name || id), "asn-recv")]; },
    qc_lot: function (o, n, id) {
      if (!submitted(o, n)) return;
      if (num(n.rejected) > 0) return [msg("srm", "add", qf(n.rejected) + " × " + (n.sku || "") + " rejected in " + (n.name || "inspection") + " — return to supplier", (n.vendor || "") + (n.grnRef ? " · " + n.grnRef : "") + ". Raise the return (replacement or debit note).", link("qc_lot", id), "qc-ret")];
      return [msg("kit", "view", (n.sku || "Item") + " passed inspection (" + (n.name || "") + ")", qf(n.accepted || n.recvQty) + " accepted" + (n.vendor ? " from " + n.vendor : "") + ". Free to use.", link("qc_lot", id), "qc-ok")];
    },
    srm_ret: function (o, n, id) {
      if (!submitted(o, n)) return;
      return n.settle === "Debit note"
        ? [msg("maxerp", "admin", "Raise a debit note on " + (n.supplier || "the supplier") + " (" + (n.name || "") + ")", qf(n.qty) + " returned" + (n.po ? " against " + n.po : "") + ".", link("srm_ret", id), "ret-dn")]
        : [msg("kit", "add", "Replacement due from " + (n.supplier || "supplier") + " (" + (n.name || "") + ")", qf(n.qty) + " returned" + (n.po ? " — re-opened on " + n.po : "") + ". Receive the replacement in GRN.", link("srm_ret", id), "ret-rep"),
           msg("srm", "add", "Follow up the replacement from " + (n.supplier || "supplier"), (n.name || "") + ": " + qf(n.qty) + " to be replaced.", link("srm_ret", id), "ret-srm")];
    },
    smp_sched: function (o, n, id) { if (submitted(o, n)) return [msg("maxerp", "add", "OEM schedule " + (n.name || "") + " — make the Sales Order", (n.customer || "") + (n.month ? " · " + n.month : "") + ".", link("smp_sched", id), "sched-so")]; },
    job_out: function (o, n, id) { if (submitted(o, n)) return [msg("jobber", "add", "Challan " + (n.name || "") + " sent to " + (n.jobber || "jobber") + " — receive it back", (n.expected ? "Due back " + n.expected + ". " : "") + "Record the Job Work Receipt when it returns.", link("job_out", id), "job-in")]; },
    qc_test: function (o, n, id) { if (submitted(o, n) && suiteStatus("qc_test", n) !== "Fail") return [msg("doc", "add", "Lab test " + (n.name || "") + " passed — issue the test certificate", (n.customer || "") + (n.dnRef ? " · " + n.dnRef : "") + ".", link("qc_test", id), "test-tc")]; },
    chg_req: function (o, n, id) {
      if (submitted(o, n)) return [msg("chg", "admin", "Change request " + (n.name || "") + " — approve or reject", n.title || "", link("chg_req", id), "cr-dec")];
      if (n && o && n.status !== o.status && n.status === "Approved") return [msg("chg", "add", "Change request " + (n.name || "") + " approved — implement it", n.title || "", link("chg_req", id), "cr-imp"), msg("doc", "add", "Change " + (n.name || "") + " approved — update the documents", n.title || "", link("chg_req", id), "cr-doc")];
      if (n && o && n.status !== o.status && n.status === "Rejected") return [msg("chg", "add", "Change request " + (n.name || "") + " was rejected", n.title || "", link("chg_req", id), "cr-rej")];
    }
  };
  function suiteStatus(k, d) { try { var S = window.MAXSUITE; return S && S.types[k] ? S.statusOf(S.types[k], d) : ""; } catch (e) { return ""; } }
  function link(k, id) { return "#/s/" + k + "/" + enc(id); }
  function msg(mod, right, title, body, href, stage, ref) { return { to_mod: mod, to_right: right, title: title, body: body || "", href: href, stage: stage, ref: ref || null }; }
  function erpRef(dt, d) { return "e:" + dt + ":" + d.name; }

  function rulesFor(path, old, neu) {
    var i = path.indexOf("/"), coll = path.slice(0, i), id = path.slice(i + 1), out;
    if (/^erp_/.test(coll) && ERP[coll.slice(4)]) {
      var dt = coll.slice(4), d = neu || old; if (!d || !d.name) return [];
      out = ERP[dt](old, neu, "#/form/" + dt + "/" + enc(d.name)) || [];
      out.forEach(function (m) { m.ref = m.ref || erpRef(dt, d); });
      return out;
    }
    if (SUITE[coll]) { out = SUITE[coll](old, neu, id) || []; out.forEach(function (m) { m.ref = m.ref || "s:" + coll + ":" + id; }); return out; }
    if (coll === "grnbills" && neu) {
      var b = neu, ref = "g:" + (b.billId || id), who = (b.vendor || "supplier") + " · bill " + (b.bill || b.billId || "") + " · " + (function (c) { return c + " item" + (c === 1 ? "" : "s"); })(b.lineCount || lines(b).length);
      if (!old && b.status === "pending") return [msg("kit", "add", "GRN from " + (b.vendor || "supplier") + " — verify it", who + ". It adds to stock only after verification.", "#/k/grn", "grn-ver", ref)];
      if (old && old.status === "pending" && b.status === "verified") {
        var r = [msg("qc", "add", "GRN verified — inspect goods from " + (b.vendor || "supplier"), who + ".", "#/s/qc_pend", "grn-qc", ref)];
        if (String(b.date || "") >= FLOW_FROM) r.push(msg("maxerp", "add", "GRN verified — book it on the PO", who + (b.asn ? " · ASN " + b.asn : "") + ".", "#/flow/g/" + enc(b.billId || id), "grn-book", ref));
        return r;
      }
      if (old && old.status === "pending" && b.status === "rejected") return [msg("kit", "add", "GRN from " + (b.vendor || "supplier") + " was rejected", (b.rejectReason || "No reason given") + " · " + who + ".", "#/k/grn", "grn-rej", ref)];
      return [];
    }
    if (coll === "dispatch" && neu && !old && !/^ERP/.test(neu.source || "") && num(neu.qty) > 0 && String(neu.date || "") >= FLOW_FROM)
      return [msg("maxerp", "add", "Kitting dispatch on " + (neu.date || "") + " — book it on the Sales Order", "Fans dispatched" + (neu.ref ? " · " + neu.ref : "") + ". Make the Delivery Note from it.", "#/flow/d/" + enc(String(neu.ts || neu.date)), "disp-book", "d:" + (neu.ts || neu.date))];
    return [];
  }

  /* ---- send */
  var queue = [], timer = null, pending = null;
  function send(list) {
    list = (list || []).filter(Boolean); if (!list.length || !DB()) return Promise.resolve(0);
    queue = queue.concat(list);
    clearTimeout(timer);
    // writes a moment apart (e.g. one dispatch saved row by row) go in one call; every caller gets that call's result
    if (!pending) { var r0; pending = { promise: new Promise(function (res) { r0 = res; }) }; pending.res = r0; }
    var p = pending;
    timer = setTimeout(function () { var cur = pending; pending = null; flush().then(function (k) { cur.res(k); }, function () { cur.res(0); }); }, 250);
    return p.promise;
  }
  // leaving the page inside the 250 ms window must not lose them
  window.addEventListener("pagehide", function () { if (queue.length) { clearTimeout(timer); var cur = pending; pending = null; flush().then(function (k) { if (cur) cur.res(k); }, function () {}); } });
  function flush() {
    var batch = queue.splice(0, 20); if (!batch.length) return Promise.resolve(0);
    return DB().sb.rpc("maxerp_notify", { p: batch }).then(function (r) {
      if (r.error) console.warn("notify:", r.error.message);
      if (queue.length) return flush();
      return r.data || 0;
    });
  }
  function onWrite(changes) {
    var out = [];
    changes.forEach(function (c) { try { out = out.concat(rulesFor(c.path, c.old || null, c.data || null)); } catch (e) { console.warn("notify rule", c.path, e); } });
    if (out.length) send(out);
  }
  function hook() {
    var d = DB(); if (!d) return false;
    if (!d.onWrite) d.onWrite = onWrite;
    return true;
  }
  if (!hook()) { var tries = 0; (function again() { if (hook() || ++tries > 60) return; setTimeout(again, 500); })(); }

  /* ---- read (the bell) */
  var LIST = [], seen = null, listeners = [];
  function refresh() {
    var d = DB(); if (!d) return Promise.resolve(LIST);
    return d.sb.rpc("maxerp_my_notifications", { p_limit: 60 }).then(function (r) {
      if (r.error) return LIST;
      LIST = Array.isArray(r.data) ? r.data : [];
      var fresh = LIST.filter(function (n) { return !n.read && seen && !seen[n.id]; });
      if (!seen) seen = {};
      LIST.forEach(function (n) { seen[n.id] = 1; });
      listeners.forEach(function (fn) { try { fn(LIST, fresh); } catch (e) {} });
      return LIST;
    }, function () { return LIST; });
  }
  function markRead(ids) {
    var d = DB(); if (!d) return Promise.resolve(0);
    LIST.forEach(function (n) { if (!ids || ids.indexOf(n.id) >= 0) n.read = true; });
    listeners.forEach(function (fn) { try { fn(LIST, []); } catch (e) {} });
    return d.sb.rpc("maxerp_notify_read", { p_ids: ids || null }).then(function (r) { return r.data || 0; }, function () { return 0; });
  }

  window.MAXNOTIFY = {
    rulesFor: rulesFor, send: send, refresh: refresh, markRead: markRead,
    list: function () { return LIST.slice(); },
    unread: function () { return LIST.filter(function (n) { return !n.read; }).length; },
    on: function (fn) { listeners.push(fn); }
  };
})();
