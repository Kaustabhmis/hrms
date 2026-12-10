/* ============================================================================
   Purchase Order print — DEPL format: title, company block (registered
   office, GSTIN, email, phone from Settings), PO no / date / payment terms /
   schedule month, vendor details, item table with GST rate, totals, amount in
   words, terms & conditions and the authorised signatory box.
   erp.js printDoc() uses window.MAXERP_PRINT.po when it is present.
   ========================================================================== */
(function () {
  "use strict";
  var A = window.MAXERP_API;
  if (!A) return;
  var esc = A.esc, num = A.num, money = A.money, qf = A.qf;
  var MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var DEF_TERMS = "GST as applicable.\nDelivery as per schedule.\nFINAL INSPECTION AT OUR FACTORY.\nPO is valid for the next 30 days without any further changes from our side.";
  function dmy(s) { var m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + "-" + MON[+m[2] - 1].slice(0, 3) + "-" + m[1] : esc(s || ""); }
  function month(s) { var m = String(s || "").match(/^(\d{4})-(\d{2})/); return m ? MON[+m[2] - 1] : ""; }
  function rateTxt(r) { r = num(r); return Math.abs(r * 100 - Math.round(r * 100)) > 1e-6 ? r.toLocaleString("en-IN", { minimumFractionDigits: 3, maximumFractionDigits: 4 }) : money(r).replace(/^₹\s?/, ""); }
  function rs(n) { return "₹ " + money(n).replace(/^₹\s?/, ""); }

  window.MAXERP_PRINT = window.MAXERP_PRINT || {};
  window.MAXERP_PRINT.poTerms = DEF_TERMS;
  window.MAXERP_PRINT.po = function (d, s, party) {
    party = party || {};
    var co = String(s.company || "Dynamic Engineers Private Limited").replace(/\bPvt\.? Ltd\.?$/i, "Private Limited");
    var adr = s.address || "28, Barrackpore Trunk Road, Kolkata - 700002";
    var lines = d.lines || [], uoms = {}, totQ = 0;
    lines.forEach(function (l) { totQ += num(l.qty); uoms[String(l.uom || "").toLowerCase()] = l.uom || ""; });
    var oneUom = Object.keys(uoms).length === 1 ? uoms[Object.keys(uoms)[0]] : "";
    var other = num(d.otherCharges), adv = num(d.advance), bill = Math.round((num(d.grand) + other - adv) * 100) / 100;
    var days = num(d.paymentDays) || num(party.paymentDays || party.creditDays);
    var terms = String(d.terms || s.poTerms || DEF_TERMS).split(/\r?\n/).filter(function (x) { return x.trim(); });
    var pad = Math.max(0, 6 - lines.length), words = String(A.inWords(bill) || "");
    if (!/^rupees/i.test(words)) words = "Rupees " + words; if (!/only\.?$/i.test(words)) words += " Only";
    var th = "background:#1b3f86;color:#fff;font-weight:700;font-size:10.5px;padding:6px 5px;border:1px solid #1b3f86;text-align:center;text-transform:uppercase";
    var td = "border:1px solid #c9d2e0;padding:5px 7px;font-size:11.5px";
    var kv = function (k, v, bold) { return '<tr><td style="padding:3px 0;width:115px;font-size:10.5px;color:#333;text-transform:uppercase">' + k + '</td><td style="padding:3px 0;font-size:12px' + (bold ? ";font-weight:700" : "") + '">' + v + "</td></tr>"; };
    var cell = function (k, v) { return '<td style="padding:8px 12px;font-size:10.5px;text-transform:uppercase;color:#333;width:24%">' + k + '</td><td style="padding:8px 12px;font-size:13px">' + v + "</td>"; };
    var tot = function (k, v, strong) { return '<tr><td style="' + td + ';text-align:right' + (strong ? ";font-weight:800" : "") + '">' + k + '</td><td style="' + td + ';text-align:right;width:120px' + (strong ? ";font-weight:800" : "") + '">' + v + "</td></tr>"; };
    return '<div style="-webkit-print-color-adjust:exact;print-color-adjust:exact;font-family:Roboto,Segoe UI,Arial,sans-serif;color:#111;border-top:6px solid #0d2b55;border-bottom:6px solid #0d2b55;padding:8px 2px">' +
      '<div style="text-align:center;font-size:24px;font-weight:800;color:#0d2b55;letter-spacing:.5px">PURCHASE ORDER</div><div style="width:70px;height:3px;background:#1b3f86;margin:4px auto 10px"></div>' +
      '<div style="display:flex;gap:16px;align-items:center;border-bottom:3px double #1b3f86;padding-bottom:10px">' +
        '<img src="/vendor/depl-logo.png" alt="" style="width:95px" onerror="this.style.display=\'none\'">' +
        '<div><div style="font-size:21px;font-weight:800;color:#0d2b55">' + esc(co.toUpperCase()) + '</div><div style="font-size:11.5px"><b>Registered Office:</b> ' + esc(adr) + "</div>" +
        '<div style="font-size:11.5px">' + [s.gstin ? "GSTIN: " + esc(s.gstin) : "", s.email ? "Email: " + esc(s.email) : "", s.phone ? "Phone: " + esc(s.phone) : ""].filter(Boolean).join(" &nbsp;|&nbsp; ") + "</div></div></div>" +
      '<table style="width:100%;border-collapse:collapse;border:1px solid #c9d2e0;border-radius:6px;margin-top:12px"><tr style="border-bottom:1px solid #c9d2e0">' +
        cell("P.O. No:", '<span style="background:#1b3f86;color:#fff;font-weight:700;padding:3px 9px;border-radius:4px">' + esc(d.name || "DRAFT") + "</span>") + cell("Payment terms:", days ? days + " days" : "—") + "</tr><tr>" +
        cell("P.O. Date:", dmy(d.date)) + cell("Schedule for the month of:", esc(month(d.schedule || d.date))) + "</tr></table>" +
      (d.docstatus === 2 ? '<div style="color:#c62828;font-weight:800;text-align:center;margin-top:6px">CANCELLED</div>' : "") +
      '<div style="border:1px solid #c9d2e0;margin-top:12px"><div style="background:#1b3f86;color:#fff;font-weight:700;padding:6px 12px;font-size:12px">VENDOR DETAILS</div>' +
        '<div style="display:flex;padding:8px 12px;gap:14px"><table style="flex:1.3">' + kv("Vendor name:", esc(d.partyName || ""), true) + kv("Address:", esc(party.address || "")) + kv("GST No:", esc(d.gstin || party.gstin || "")) + kv("Phone:", esc(party.phone || "")) + "</table>" +
        '<div style="flex:1;border-left:1px solid #c9d2e0;padding-left:14px"><div style="font-size:10.5px;color:#333;text-transform:uppercase">Email address:</div><div style="font-size:12px">' + esc(party.email || "") + "</div></div></div></div>" +
      '<table data-a4-items style="width:100%;border-collapse:collapse;margin-top:12px"><tr><th style="' + th + ';width:38px">Sl. No.</th><th style="' + th + '">Particulars / Description</th><th style="' + th + '">Order Quantity</th><th style="' + th + '">UOM</th><th style="' + th + '">Rate (₹)</th><th style="' + th + '">GST Rate (%)</th><th style="' + th + '">Taxable Amt (₹)</th></tr>' +
        lines.map(function (l, i) {
          return '<tr><td style="' + td + ';text-align:center">' + (i + 1) + '</td><td style="' + td + '">' + esc(l.name || "") + (l.code ? ' <span style="color:#667;font-size:10px">(' + esc(l.code) + ")</span>" : "") + '</td><td style="' + td + ';text-align:center">' + qf(l.qty) +
            '</td><td style="' + td + ';text-align:center">' + esc(l.uom || "") + '</td><td style="' + td + ';text-align:center">' + rateTxt(l.rate) + '</td><td style="' + td + ';text-align:center">' + qf(d.taxRate) + '%</td><td style="' + td + ';text-align:right">' + money(l.amount).replace(/^₹\s?/, "") + "</td></tr>";
        }).join("") +
        new Array(pad + 1).join('<tr>' + new Array(8).join('<td style="' + td + ';height:22px;background:#f6f8fb"></td>') + "</tr>") + "</table>" +
      '<table style="width:52%;margin-left:auto;border-collapse:collapse">' +
        tot("TOTAL QUANTITY:", qf(totQ) + (oneUom ? " " + esc(oneUom) : ""), true) + tot("Taxable Amount:", rs(d.net)) +
        tot('<span style="font-size:10.5px">ADD: GST @' + qf(d.taxRate) + "% (" + esc((d.taxes || []).map(function (t) { return t.account.replace(/^(Input|Output) /, ""); }).join(", ") || "CGST, SGST, IGST as applicable") + "):</span>", rs(d.tax)) +
        tot("Total Amount:", rs(d.grand), true) + tot("ADD: Other Charges:", other ? rs(other) : "--") + tot("Less Advance:", adv ? rs(adv) : "--") +
        '<tr><td style="' + td + ';text-align:right;font-weight:800;font-size:13px;border:2px solid #1b3f86;background:#eef2f9">BILL AMOUNT:</td><td style="' + td + ';text-align:right;font-weight:800;font-size:13px;border:2px solid #1b3f86;background:#eef2f9">' + rs(bill) + "</td></tr></table>" +
      '<div style="border:1px solid #c9d2e0;border-radius:6px;padding:8px 12px;margin-top:12px;background:#f6f8fb"><div style="font-size:10.5px;text-transform:uppercase">Total bill amount in words:</div><div style="font-weight:700;font-size:13px">' + esc(words) + "</div></div>" +
      (d.remarks ? '<div style="margin-top:8px;font-size:11.5px"><b>Remarks:</b> ' + esc(d.remarks) + "</div>" : "") +
      '<div style="display:flex;gap:14px;margin-top:12px"><div style="flex:1;border:1px solid #c9d2e0;border-radius:6px;padding:8px 12px"><div style="font-weight:800;color:#0d2b55;font-size:12px">TERMS &amp; CONDITIONS</div>' +
        '<ol style="margin:4px 0 0;padding-left:18px;font-size:11px">' + terms.map(function (t) { return "<li>" + esc(t.replace(/^\s*\d+[.)]\s*/, "")) + "</li>"; }).join("") + "</ol></div>" +
        '<div style="flex:1;border:1px solid #c9d2e0;border-radius:6px;padding:8px 12px;text-align:right;display:flex;flex-direction:column;justify-content:space-between;min-height:110px"><div style="font-weight:800;color:#0d2b55;font-size:12px">For ' + esc(co.toUpperCase()) + "</div>" +
        '<div style="border-top:1px solid #888;padding-top:4px;font-size:11.5px;margin-left:40%">Authorised Signatory</div></div></div></div>';
  };
})();
