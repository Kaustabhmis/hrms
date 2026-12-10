/* Doc — controlled documents and test certificates.
   ISO — calibration, certificates and licences.
   Badlav — change requests and corrections. */
(function () {
  "use strict";
  var S = window.MAXSUITE, A = window.MAXERP_API; if (!S || !A) return;
  var esc = A.esc, num = A.num, qf = A.qf, $ = A.$;

  /* ================================================================== DOC */
  S.module({ key: "doc", group: "Doc — Documents", collections: ["dcm_doc", "dcm_tc"],
    nav: [["dcm_doc", "📚 Controlled Documents"], ["dcm_tc", "📜 Test Certificates"], ["dcm_due", "⏰ Reviews Due"]] });

  S.doctype({
    key: "dcm_doc", coll: "dcm_doc", mod: "doc", label: "Controlled Document", plural: "Controlled Documents", register: true,
    intro: "SOPs, work instructions, drawings, specifications and forms: the current revision, who owns it and when it is next reviewed. Raising the revision keeps the old one in its history.",
    idOf: function (d) { return d.code; },
    fields: [
      { k: "code", label: "Document code", req: true, max: 220, ro: false },
      { k: "title", label: "Title", req: true },
      { k: "type", label: "Type", type: "select", opts: ["SOP", "Work Instruction", "Drawing", "Specification", "Form / Format", "Quality Manual", "Inspection Standard", "Other"], max: 220 },
      { k: "rev", label: "Revision", def: "00", max: 120 },
      { k: "effective", label: "Effective from", type: "date", def: A.today, max: 180 },
      { k: "review", label: "Next review", type: "date", def: function () { return A.addDays(A.today(), 365); }, max: 180 },
      { k: "owner", label: "Owner", max: 240 },
      { k: "status", label: "Status", type: "select", opts: ["Draft", "Approved", "Obsolete"], def: "Draft", max: 180 },
      { k: "link", label: "Where the file is (link)", wide: true, hint: "A Google Drive / shared-folder link to the controlled copy" },
      { k: "change", label: "What changed in this revision", type: "textarea", wide: true },
      { k: "crRef", label: "Change request (Badlav)", max: 260 }
    ],
    listCols: [{ label: "Code", get: function (d) { return d.code; } }, { label: "Title", get: function (d) { return d.title; } }, { label: "Type", get: function (d) { return d.type || ""; } },
      { label: "Rev", get: function (d) { return d.rev || ""; } }, { label: "Review", html: function (d) { var s = S.dueState(d.review); return esc(d.review || "") + (s === "OK" || s === "—" ? "" : " " + S.pill(s)); } }],
    status: function (d) { return d.status || "Draft"; },
    validate: function (d) {
      var e = []; if (d.link && !/^https?:\/\//.test(d.link)) e.push("The link must start with http:// or https://");
      if (d.crRef && !S.get("chg_req", d.crRef) && A.canView("chg")) e.push("Change request " + d.crRef + " was not found in Badlav.");
      return e;
    },
    onSave: function (d, ops, isNew) {
      if (isNew) return;
      var old = S.get("dcm_doc", d._id);
      if (old && old.rev !== d.rev) {
        d.history = (old.history || []).concat([{ rev: old.rev, effective: old.effective, change: old.change || "", by: old.updatedBy || old.owner || "", until: A.today() }]);
      }
    },
    below: function (d) {
      var h = (d.history || []).slice().reverse();
      return h.length ? '<div class="card"><h2>Revision history</h2>' + S.table([{ label: "Rev", get: function (r) { return r.rev; } }, { label: "Effective", get: function (r) { return r.effective || ""; } },
        { label: "Until", get: function (r) { return r.until; } }, { label: "Change", get: function (r) { return r.change; } }], h) + "</div>" : "";
    },
    task: function (d) { return { title: "Review " + d.code + " " + d.title + " (rev " + (d.rev || "") + ")", due: d.review && d.review >= A.today() ? d.review : A.addDays(A.today(), 7), desc: "Controlled document " + d.code + (d.link ? "\n" + d.link : "") }; }
  });

  S.doctype({
    key: "dcm_tc", coll: "dcm_tc", mod: "doc", label: "Test Certificate", plural: "Test Certificates", series: "dcm_tc", prefix: "TC", submitLabel: "Issue",
    intro: "Certificates sent to OEM customers with their fans. Issue one from a passed lab test (LabQC → OEM Lab Tests), or fill it in here.",
    fields: [
      { k: "customer", label: "Customer", type: "customer", req: true, onChange: function (d) { S.partyField("customer", d, "customer"); } },
      { k: "model", label: "Model", type: "model", req: true, redraw: true },
      { k: "_n", label: "Description", type: "show", html: function (d) { return esc(d && d.model ? A.nameOf(d.model) : ""); } },
      { k: "date", label: "Date", type: "date", req: true, max: 180 },
      { k: "dnRef", label: "Delivery / batch", max: 240 }, { k: "serials", label: "Serial numbers", max: 340 },
      { k: "testRef", label: "Lab test", type: "show", html: function (d) { return d && d.testRef ? '<a href="' + S.link("qc_test", d.testRef) + '">' + esc(d.testRef) + "</a>" : "—"; } },
      { k: "remarks", label: "Remarks", type: "textarea", wide: true }
    ],
    lines: { title: "Results", cols: [{ k: "param", label: "Parameter", w: 200 }, { k: "unit", label: "Unit", w: 70 }, { k: "min", label: "Min", type: "number", num: true }, { k: "max", label: "Max", type: "number", num: true },
      { k: "observed", label: "Observed", type: "number", num: true }, { k: "_r", label: "Result", type: "show", html: function (l) { var r = S.judge(l); return r ? S.pill(r) : ""; } }],
      blank: function () { return { param: "", unit: "", min: "", max: "", observed: "" }; } },
    listCols: [{ label: "Certificate", get: function (d) { return d.name; } }, { label: "Customer", get: function (d) { return d.customer; } }, { label: "Model", get: function (d) { return A.nameOf(d.model); } }, { label: "Date", get: function (d) { return d.date; } }],
    status: function (d) { return !d.docstatus ? "Draft" : "Issued"; },
    validate: function (d, submit) {
      var e = [];
      if (!S.partyField("customer", d, "customer")) e.push("Choose the customer.");
      if (!A.K.modelMap[d.model]) e.push("Choose a fan model.");
      if (submit && (d.lines || []).some(function (l) { return S.judge(l) === "Fail"; })) e.push("A result is outside its limits — a certificate cannot be issued.");
      return e;
    },
    printTitle: function () { return "Test Certificate"; },
    print: function (d) {
      return "<p>Certificate no. <b>" + esc(d.name || "") + "</b> · Date " + esc(d.date || "") + "<br>Customer: <b>" + esc(d.customer || "") + "</b><br>Product: <b>" + esc(d.model ? A.nameOf(d.model) : "") + "</b> (" + esc(d.model || "") + ")" +
        (d.serials ? "<br>Serial nos.: " + esc(d.serials) : "") + (d.dnRef ? "<br>Delivery / batch: " + esc(d.dnRef) : "") + (d.testRef ? "<br>Lab test: " + esc(d.testRef) + " (" + esc(d.testType || "") + ")" : "") + "</p>" +
        '<table data-a4-items border="1" cellpadding="5" style="width:100%;border-collapse:collapse"><tr><th>Parameter</th><th>Unit</th><th>Specification</th><th>Observed</th><th>Result</th></tr>' +
        (d.lines || []).map(function (l) { var spec = (l.min !== "" && l.min != null ? "≥ " + l.min : "") + (l.min !== "" && l.min != null && l.max !== "" && l.max != null ? ", " : "") + (l.max !== "" && l.max != null ? "≤ " + l.max : ""); return "<tr><td>" + esc(l.param) + "</td><td>" + esc(l.unit) + "</td><td>" + esc(spec || "—") + "</td><td>" + esc(l.observed) + "</td><td>" + esc(S.judge(l)) + "</td></tr>"; }).join("") +
        "</table><p>We certify that the above product has been tested and conforms to the stated specification.</p>" +
        (d.remarks ? "<p>" + esc(d.remarks) + "</p>" : "") + '<div style="display:flex;justify-content:space-between;margin-top:50px"><div>Tested by: ' + esc(d.owner || "") + "</div><div>Quality Head<br><br>Authorised signatory</div></div>";
    }
  });

  S.page("dcm_due", "doc", function () {
    A.setTitle("Reviews Due");
    var rows = S.recs("dcm_doc").filter(function (d) { return d.status !== "Obsolete" && d.review; }).map(function (d) { return { d: d, st: S.dueState(d.review, 45) }; })
      .filter(function (r) { return r.st !== "OK"; }).sort(function (a, b) { return a.d.review < b.d.review ? -1 : 1; });
    A.view().innerHTML = '<div class="card"><h2>Documents due for review</h2><p class="hint">Overdue, or due within 45 days. Open one to record the review (raise the revision or move the next review date), or assign it in DomeBox.</p>' +
      S.table([{ label: "Code", html: function (r) { return '<a href="' + S.link("dcm_doc", r.d._id) + '">' + esc(r.d.code) + "</a>"; } }, { label: "Title", get: function (r) { return r.d.title; } },
        { label: "Owner", get: function (r) { return r.d.owner || ""; } }, { label: "Review", get: function (r) { return r.d.review; } }, { label: "", html: function (r) { return S.pill(r.st); } }], rows, { empty: "Nothing due." }) + "</div>";
  }, "Reviews Due");

  /* ================================================================== ISO */
  S.module({ key: "iso", group: "ISO — Calibration & Licences", collections: ["iso_instr", "iso_lic"],
    nav: [["iso_due", "⏰ Due & Overdue"], ["iso_instr", "📏 Instruments & Calibration"], ["iso_lic", "🪪 Certificates & Licences"]] });

  function nextCal(d) { return d.lastCal && num(d.freq) > 0 ? A.addDays(d.lastCal, num(d.freq)) : ""; }
  S.doctype({
    key: "iso_instr", coll: "iso_instr", mod: "iso", label: "Instrument", plural: "Instruments & Calibration", register: true,
    intro: "Every gauge, meter and tester that needs calibration: where it is, how often, and when next. “Record calibration” keeps the history and moves the due date.",
    idOf: function (d) { return d.code; },
    fields: [
      { k: "code", label: "Instrument ID", req: true, max: 200 }, { k: "name", label: "Instrument", req: true },
      { k: "location", label: "Location / department", max: 260 }, { k: "range", label: "Range", max: 200 }, { k: "lc", label: "Least count", max: 160 },
      { k: "freq", label: "Every (days)", type: "number", def: 365, req: true, max: 140 },
      { k: "lastCal", label: "Last calibrated", type: "date", max: 180, redraw: true },
      { k: "_next", label: "Next due", type: "show", html: function (d) { var n = d && nextCal(d); return n ? esc(n) + " " + S.pill(S.dueState(n)) : "—"; } },
      { k: "agency", label: "Calibration agency", max: 280 }, { k: "certNo", label: "Certificate no.", max: 220 },
      { k: "status", label: "Status", type: "select", opts: ["In use", "Out of service"], def: "In use", max: 180 }
    ],
    listCols: [{ label: "ID", get: function (d) { return d.code; } }, { label: "Instrument", get: function (d) { return d.name; } }, { label: "Location", get: function (d) { return d.location || ""; } },
      { label: "Next due", get: function (d) { return nextCal(d) || "—"; } }],
    status: function (d) { return d.status === "Out of service" ? "Out of service" : nextCal(d) ? S.dueState(nextCal(d)) : "Due soon"; },
    actions: function (d) {
      return [{ label: "Record calibration", cls: "", show: !!d._id, run: async function () {
        var dt = await A.ask("Calibrated on (YYYY-MM-DD):", { input: true, type: "date", value: A.today(), ok: "Next" }); if (!dt) return;
        var cert = await A.ask("Certificate number:", { input: true, value: "", ok: "Next" }); if (cert == null) return;
        var res = await A.ask("Result — OK? (Cancel if the instrument failed)", { ok: "OK", cancel: "Failed" });
        var cur = S.get("iso_instr", d._id);
        cur.log = (cur.log || []).concat([{ date: dt, certNo: cert, agency: cur.agency || "", result: res ? "OK" : "Failed", by: A.operator() }]);
        cur.lastCal = dt; cur.certNo = cert; if (!res) cur.status = "Out of service"; cur.updated = Date.now();
        await S.save([{ path: "iso_instr/" + d._id, data: cur }]); A.toast("Calibration recorded"); A.rerender();
      } }];
    },
    below: function (d) {
      var l = (d.log || []).slice().reverse();
      return l.length ? '<div class="card"><h2>Calibration history</h2>' + S.table([{ label: "Date", get: function (r) { return r.date; } }, { label: "Certificate", get: function (r) { return r.certNo; } },
        { label: "Agency", get: function (r) { return r.agency; } }, { label: "Result", html: function (r) { return S.pill(r.result === "OK" ? "OK" : "Fail"); } }, { label: "By", get: function (r) { return r.by; } }], l) + "</div>" : "";
    },
    task: function (d) { return { title: "Calibrate " + d.code + " " + d.name + (d.location ? " (" + d.location + ")" : ""), due: nextCal(d) && nextCal(d) >= A.today() ? nextCal(d) : A.addDays(A.today(), 3), desc: "Agency: " + (d.agency || "—") + "\nLast: " + (d.lastCal || "never") }; }
  });

  S.doctype({
    key: "iso_lic", coll: "iso_lic", mod: "iso", label: "Certificate / Licence", plural: "Certificates & Licences", register: true,
    intro: "ISO certificates, BIS licences, factory licence, pollution consent, fire NOC, boiler and lift certificates, trade licence … with their expiry and who renews them.",
    idOf: function (d) { return d.ref || d.title; },
    fields: [
      { k: "title", label: "Certificate / licence", req: true }, { k: "authority", label: "Issued by", max: 300 },
      { k: "ref", label: "Number", req: true, max: 240 },
      { k: "from", label: "Valid from", type: "date", max: 180 }, { k: "to", label: "Valid until", type: "date", req: true, max: 180, redraw: true },
      { k: "_st", label: "", type: "show", html: function (d) { return d && d.to ? S.pill(S.dueState(d.to, num(d.remind) || 60)) : ""; } },
      { k: "remind", label: "Warn days before", type: "number", def: 60, max: 160 },
      { k: "owner", label: "Renewal owner", max: 260 }, { k: "link", label: "Copy of the certificate (link)", wide: true },
      { k: "notes", label: "Notes", type: "textarea", wide: true }
    ],
    listCols: [{ label: "Certificate / licence", get: function (d) { return d.title; } }, { label: "Number", get: function (d) { return d.ref; } },
      { label: "Issued by", get: function (d) { return d.authority || ""; } }, { label: "Valid until", get: function (d) { return d.to; } }],
    status: function (d) { return d.to < A.today() ? "Expired" : S.dueState(d.to, num(d.remind) || 60); },
    validate: function (d) { return d.from && d.to && d.to < d.from ? ["“Valid until” is before “valid from”."] : []; },
    task: function (d) { return { title: "Renew " + d.title + " (" + d.ref + ") — expires " + d.to, due: A.addDays(d.to, -(num(d.remind) || 60)) >= A.today() ? A.addDays(d.to, -(num(d.remind) || 60)) : A.addDays(A.today(), 3), desc: "Issued by " + (d.authority || "—") }; }
  });

  S.page("iso_due", "iso", function () {
    A.setTitle("Due & Overdue");
    var rows = [];
    S.recs("iso_instr").filter(function (d) { return d.status !== "Out of service"; }).forEach(function (d) { var n = nextCal(d), st = n ? S.dueState(n) : "Due soon"; if (st !== "OK") rows.push({ key: "iso_instr", d: d, what: "Calibration — " + d.code + " " + d.name, due: n || "never calibrated", st: st }); });
    S.recs("iso_lic").forEach(function (d) { var st = d.to < A.today() ? "Expired" : S.dueState(d.to, num(d.remind) || 60); if (st !== "OK") rows.push({ key: "iso_lic", d: d, what: "Renewal — " + d.title + " (" + d.ref + ")", due: d.to, st: st }); });
    rows.sort(function (a, b) { return String(a.due).localeCompare(String(b.due)); });
    A.view().innerHTML = '<div class="card"><h2>Calibrations and renewals that need doing</h2><p class="hint">Overdue first. ' + (A.domeboxReady() ? "Assign any of them in DomeBox from its record." : "Connect DomeBox (Setup → Connections) to assign them as tasks.") + "</p>" +
      S.table([{ label: "What", html: function (r) { return '<a href="' + S.link(r.key, r.d._id) + '">' + esc(r.what) + "</a>"; } }, { label: "Due", get: function (r) { return r.due; } }, { label: "", html: function (r) { return S.pill(r.st); } }],
        rows, { empty: "Everything is in date." }) + "</div>";
  }, "Due & Overdue");

  /* =============================================================== BADLAV */
  S.module({ key: "chg", group: "Badlav — Changes", collections: ["chg_req"],
    nav: [["chg_req", "🔁 Change Requests"], ["chg_corr", "✏️ Stock Corrections Log"]] });

  S.doctype({
    key: "chg_req", coll: "chg_req", mod: "chg", label: "Change Request", plural: "Change Requests", series: "chg_req", prefix: "CR", submitLabel: "Send for approval",
    intro: "Any change to a BOM, item, process, document, supplier or price goes through a change request: raised, approved or rejected by a Badlav admin, then marked implemented.",
    fields: [
      { k: "title", label: "Change", req: true, wide: true },
      { k: "area", label: "Area", type: "select", opts: ["BOM", "Item", "Process", "Document", "Supplier", "Price", "Machine / tooling", "Other"], def: "BOM", max: 220 },
      { k: "refs", label: "Affects (SKU, model, document code …)", max: 400 },
      { k: "priority", label: "Priority", type: "select", opts: ["Normal", "Urgent"], def: "Normal", max: 160 },
      { k: "target", label: "Wanted by", type: "date", max: 180 },
      { k: "description", label: "What exactly changes", type: "textarea", rows: 3, wide: true, req: true },
      { k: "reason", label: "Why", type: "textarea", wide: true, req: true },
      { k: "impact", label: "Impact on cost, quality, delivery, stock", type: "textarea", wide: true }
    ],
    listCols: [{ label: "CR", get: function (d) { return d.name; } }, { label: "Change", get: function (d) { return d.title; } }, { label: "Area", get: function (d) { return d.area; } },
      { label: "Raised by", get: function (d) { return d.owner || ""; } }, { label: "Raised", get: function (d) { return d.date; } }],
    status: function (d) { return !d.docstatus ? "Draft" : d.status || "Submitted"; },
    onSubmit: function (d) { d.status = "Submitted"; d.log = [{ at: Date.now(), by: A.operator(), what: "Sent for approval" }]; },
    noCancel: true,
    actions: function (d) {
      var adm = A.canAdmin("chg");
      function step(status, what, needNote) {
        return async function () {
          var note = await A.ask(what + " — note (required" + (needNote ? "" : " for the record") + "):", { input: true, value: "", ok: what }); if (note == null) return;
          if (!note.trim()) throw new Error("Write a short note.");
          var cur = S.get("chg_req", d._id); cur.status = status; cur.log = (cur.log || []).concat([{ at: Date.now(), by: A.operator(), what: what + ": " + note.trim() }]);
          if (status === "Implemented") cur.implementedOn = A.today();
          await S.save([{ path: "chg_req/" + d._id, data: cur }]); A.toast(d.name + ": " + status); A.rerender();
        };
      }
      return [
        { label: "Approve", cls: "ok", show: d.docstatus === 1 && d.status === "Submitted" && adm, run: step("Approved", "Approve") },
        { label: "Reject", cls: "bad", show: d.docstatus === 1 && d.status === "Submitted" && adm, run: step("Rejected", "Reject", true) },
        { label: "Mark implemented", cls: "", show: d.docstatus === 1 && d.status === "Approved", run: step("Implemented", "Implemented") }
      ];
    },
    below: function (d) {
      var l = (d.log || []).slice().reverse();
      return (d.docstatus === 1 && d.status === "Submitted" && !A.canAdmin("chg") ? '<div class="note">Waiting for a Badlav admin to approve or reject.</div>' : "") +
        (l.length ? '<div class="card"><h2>History</h2>' + S.table([{ label: "When", get: function (r) { return new Date(r.at).toLocaleString("en-IN"); } }, { label: "Who", get: function (r) { return r.by; } }, { label: "What", get: function (r) { return r.what; } }], l) + "</div>" : "");
    },
    task: function (d) { return { title: (d.status === "Approved" ? "Implement " : "Decide on ") + d.name + ": " + d.title, due: d.target && d.target >= A.today() ? d.target : A.addDays(A.today(), 5), desc: (d.description || "") + "\nWhy: " + (d.reason || "") }; }
  });

  S.page("chg_corr", "chg", function () {
    A.setTitle("Stock Corrections Log");
    if (!A.canView("maxerp")) { A.view().innerHTML = A.errBox("The stock corrections log belongs to Kitting 360: it needs MAX ERP view permission as well."); return; }
    var rows = MAXDB.all("corrections").sort(function (a, b) { return num(b.ts) - num(a.ts); });
    A.view().innerHTML = '<div class="card"><h2>Stock corrections made in Kitting 360</h2><p class="hint">Every correction of a stock figure, with its reason — the “corrections” half of Badlav. Corrections are made in Stock → Stock Correction.</p>' +
      S.table([{ label: "Date", get: function (r) { return r.date; } }, { label: "Item", get: function (r) { return r.sku + " " + (r.name || ""); } }, { label: "From", num: true, get: function (r) { return qf(r.from); } },
        { label: "To", num: true, get: function (r) { return qf(r.to); } }, { label: "Change", num: true, html: function (r) { return '<span class="' + (num(r.delta) < 0 ? "danger" : "okc") + '">' + (num(r.delta) > 0 ? "+" : "") + qf(r.delta) + "</span>"; } },
        { label: "Reason", get: function (r) { return r.reason || ""; } }, { label: "By", get: function (r) { return r.by || ""; } }], rows.slice(0, 500), { empty: "No corrections yet." }) + "</div>";
  }, "Stock Corrections Log");
})();
