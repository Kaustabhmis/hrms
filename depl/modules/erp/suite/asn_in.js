/* ============================================================================
   Receive ASN — the QR on a printed ASN opens #/s/asn_in/<token>.
   Stores sees the ASN, checks which item each line is, then "Fill GRN"
   puts it in Kitting 360 → GRN: they correct quantities / rates against the
   material and submit; the verifier approves before stock moves (the usual
   GRN verification). The GRN bill keeps the ASN number, which marks the
   ASN received.
   ========================================================================== */
(function () {
  "use strict";
  var A = window.MAXERP_API, S = window.MAXSUITE;
  if (!A || !S) return;
  var esc = A.esc, num = A.num, qf = A.qf, money = A.money, $ = A.$, $$ = A.$$;

  S.module({ key: "kit", group: "Stores — Stock", collections: [], nav: [["asn_in", "📷 Receive ASN (scan QR)"]] });

  function keyFrom(text) {   // a scanned QR is the whole link; a typed value is the ASN number
    var t = String(text || "").trim(), m = t.match(/asn_in\/([^/?#\s]+)/) || t.match(/[?&][tn]=([^&#\s]+)/);
    return m ? decodeURIComponent(m[1]) : t;
  }
  function matchSku(l) {
    var C = A.K.comps;
    if (l.code && C[l.code]) return l.code;
    var n = String(l.item || "").trim().toLowerCase(); if (!n) return "";
    var hit = Object.keys(C).filter(function (k) { return String(C[k].name || "").trim().toLowerCase() === n; });
    return hit.length === 1 ? hit[0] : "";
  }
  function fillGrn(pre) {
    location.hash = "#/k/grn";
    var tries = 0;
    (function put() {
      var f = document.getElementById("k360"), w = null;
      try { w = f && f.contentWindow; } catch (e) {}
      var ready = false; try { ready = w && w.grnPrefillFromAsn && f.contentDocument.querySelector('#nav button[data-tab="grn"].active'); } catch (e) {}
      if (w && w.grnPrefillFromAsn && ready) { w.grnPrefillFromAsn(pre); return; }
      if (++tries < 200) setTimeout(put, 150); else A.toast("Kitting 360 did not open — try again.");
    })();
  }

  S.page("asn_in", "kit", async function (p) {
    A.setTitle("Receive ASN");
    var key = p[0] ? decodeURIComponent(p[0]) : "";
    var canCam = "BarcodeDetector" in window && navigator.mediaDevices && navigator.mediaDevices.getUserMedia;
    A.view().innerHTML = '<div id="sErr"></div><div class="card"><h2>Scan the QR on the supplier\'s ASN</h2>' +
      '<p class="hint">Scan it with the phone camera (it opens this screen), with a barcode scanner into the box below, or type the ASN number.</p>' +
      '<div class="row"><div class="fld"><label>QR / ASN number</label><input id="aKey" placeholder="ASN-2026-00017 or scan here" value="' + esc(key) + '" autocomplete="off"></div>' +
      '<div class="actions"><button class="btn" id="aGo">Open</button>' + (canCam ? '<button class="btn ghost" id="aCam">📷 Camera</button>' : "") + "</div></div>" +
      '<video id="aVid" playsinline style="display:none;width:100%;max-width:420px;margin-top:10px;border-radius:8px"></video></div><div id="aOut"></div>';
    var open = function () { var k = keyFrom($("#aKey").value); if (k) location.hash = "#/s/asn_in/" + encodeURIComponent(k); };
    $("#aGo").onclick = open; $("#aKey").onkeydown = function (e) { if (e.key === "Enter") open(); };
    if ($("#aCam")) $("#aCam").onclick = async function () {
      var v = $("#aVid"), st;
      try { st = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }); } catch (e) { S.err("Camera not available: " + (e.message || e)); return; }
      v.srcObject = st; v.style.display = "block"; await v.play();
      var det = new window.BarcodeDetector({ formats: ["qr_code"] });
      (async function look() {
        if (!document.body.contains(v)) { st.getTracks().forEach(function (t) { t.stop(); }); return; }
        try { var c = await det.detect(v); if (c.length) { st.getTracks().forEach(function (t) { t.stop(); }); $("#aKey").value = c[0].rawValue; open(); return; } } catch (e) {}
        setTimeout(look, 250);
      })();
    };
    if (!key) { $("#aKey").focus(); return; }
    if (!(window.MAXDB && MAXDB.mode === "database")) { $("#aOut").innerHTML = A.errBox("Receiving an ASN needs the shared database."); return; }
    $("#aOut").innerHTML = '<div class="card">Reading the ASN…</div>';
    var R;
    try { var r = await MAXDB.sb.rpc("maxerp_asn_get", { p_key: key }); if (r.error) throw new Error(r.error.message); R = r.data; }
    catch (e) { $("#aOut").innerHTML = A.errBox(e.message); return; }
    var a = R.asn || {}, sp = R.supplier || {};
    var rows = (a.lines || []).filter(function (l) { return num(l.qty) > 0; }).map(function (l) { return { item: (l.code ? l.code + " " : "") + (l.item || ""), uom: l.uom || "", sku: matchSku(l), qty: num(l.qty), rate: num(l.rate) }; });
    var canPost = A.canAdd("kit") || A.canAdd("maxerp");
    $("#aOut").innerHTML =
      (R.received ? '<div class="note" style="background:#fff3e0;color:#8a4b00">⚠️ ' + esc(a.name) + " is already received in GRN (or waiting for verification). Fill it again only if this is a second lot.</div>" : "") +
      '<div class="card"><div class="docbar"><h2>' + esc(a.name) + " · " + esc(a.supplier || "") + '</h2><div class="actions" style="margin-left:auto">' +
      '<a class="btn ghost" target="_blank" rel="noopener" href="asn.html?n=' + encodeURIComponent(a.name) + '">🖨 View ASN</a></div></div>' +
      '<div class="flow"><span>PO ' + esc(a.po || "—") + "</span><span>Invoice " + esc(a.invNo || "—") + " · " + esc(a.invDate || "") + "</span><span>GST " + esc(sp.gstin || a.supplierGstin || "—") + "</span><span>Vehicle " + esc(a.vehicle || "—") + "</span><span>Packages " + esc(a.pkgs || "—") + "</span></div></div>" +
      '<div class="card"><h2>Check the lines</h2><p class="hint">Each ASN line must be an item from the item master. Lines matched by code or exact name are filled in; pick the rest. Change the quantity to what actually arrived — it can be edited again in GRN, and the verifier approves before stock moves.</p>' +
      '<datalist id="aItems">' + Object.keys(A.K.comps).map(function (c) { return '<option value="' + esc(c + " — " + A.K.comps[c].name) + '">'; }).join("") + "</datalist>" +
      '<div class="tbl-wrap"><table><tr><th>On the ASN</th><th>UOM</th><th>Item</th><th class="num">Qty received</th><th class="num">Rate</th><th class="num">Value</th></tr>' +
      rows.map(function (x, i) {
        return "<tr><td>" + esc(x.item) + "</td><td>" + esc(x.uom) + '</td><td><input data-sku="' + i + '" list="aItems" style="min-width:260px" value="' + esc(x.sku ? x.sku + " — " + A.nameOf(x.sku) : "") + '" placeholder="pick the item"></td>' +
          '<td class="num"><input data-qty="' + i + '" type="number" step="any" min="0" value="' + x.qty + '" style="width:100px;text-align:right"></td>' +
          '<td class="num"><input data-rate="' + i + '" type="number" step="any" min="0" value="' + x.rate + '" style="width:90px;text-align:right"></td><td class="num" data-val="' + i + '">' + money(x.qty * x.rate) + "</td></tr>";
      }).join("") + "</table></div>" +
      '<div class="actions" style="margin-top:12px">' + (canPost ? '<button class="btn" id="aFill">📥 Fill GRN →</button>' : '<span class="pill muted">You need Kitting 360 → add to make the GRN</span>') + "</div></div>";
    $$("[data-qty],[data-rate]").forEach(function (el) { el.oninput = function () { var i = +(el.getAttribute("data-qty") || el.getAttribute("data-rate")); rows[i].qty = num($('[data-qty="' + i + '"]').value); rows[i].rate = num($('[data-rate="' + i + '"]').value); $('[data-val="' + i + '"]').textContent = money(rows[i].qty * rows[i].rate); }; });
    $$("[data-sku]").forEach(function (el) { el.onchange = function () { var c = el.value.split(/\s+—\s+|\s+/)[0]; rows[+el.getAttribute("data-sku")].sku = A.K.comps[c] ? c : ""; }; });
    if ($("#aFill")) $("#aFill").onclick = function () {
      var bad = rows.filter(function (x) { return x.qty > 0 && !x.sku; });
      if (bad.length) { S.err("Pick the item for: " + bad.map(function (x) { return x.item; }).join(", ") + " (or set its quantity to 0)."); return; }
      var lines = rows.filter(function (x) { return x.qty > 0; }).map(function (x) { return { sku: x.sku, qty: x.qty, rate: x.rate }; });
      if (!lines.length) { S.err("Nothing received — every quantity is 0."); return; }
      fillGrn({ asn: a.name, vendor: a.supplier || "", gst: sp.gstin || a.supplierGstin || "", bill: a.invNo || "", invDate: a.invDate || "", lines: lines });
    };
  }, "Receive ASN");
})();
