/* One software: the DEPL portal pages (Gate, Kraya, Masters, Admin) live inside
   MAX ERP. Loaded first in each depl-*.html page.
   - Opened inside MAX ERP's frame: their own sidebar and top bar are hidden, so
     MAX ERP's menu is the only menu; links to another portal page go through it.
   - Opened on their own (old bookmark, old link): forwarded into MAX ERP.
   depl-kitting.html (the portal's earlier Kitting 360) forwards to MAX ERP's Kitting 360;
   depl-kraya.html (the portal's buying) forwards to MAX ERP's Purchase Orders. */
(function () {
  "use strict";
  var ERP = "/modules/erp/";
  var PAGES = { "depl-gate.html": "gate", "depl-masters.html": "masters", "depl-admin.html": "admin" };
  var file = location.pathname.split("/").pop() || "depl-portal.html";
  function erpUrl(f, hash) {
    var h = String(hash || "").replace(/^#/, "");
    if (PAGES[f]) return ERP + "#/p/" + PAGES[f] + (h ? "/" + h : "");
    if (f === "depl-kitting.html") return ERP + "#/k/home";
    // Kraya is retired: buying is MAX ERP's Purchase Orders → Purchase Receipts (Gate's "Make GRN" opens a new receipt)
    if (f === "depl-kraya.html") return ERP + (/^grn-new=/.test(h) ? "#/new/pr" : "#/list/po");
    return ERP;
  }
  var inErp = false;
  try { inErp = window.top !== window && window.parent.location.pathname.indexOf(ERP) === 0; } catch (e) { inErp = false; }

  if (!inErp) {
    // the sign-in page handles its own forwarding (it may be finishing a Google sign-in)
    if (file !== "depl-portal.html") location.replace(erpUrl(file, location.hash));
    return;
  }
  if (!PAGES[file]) { window.top.location.href = erpUrl(file, location.hash); return; }

  var css = document.createElement("style");
  css.textContent = "html.in-maxerp .desk-side,html.in-maxerp .desk-veil,html.in-maxerp .top{display:none!important}" +
    "html.in-maxerp body{padding-left:0!important}html.in-maxerp .tabs{top:0!important}";
  document.documentElement.classList.add("in-maxerp");
  (document.head || document.documentElement).appendChild(css);

  function tell(go, f, hash) { window.parent.postMessage({ maxerpPortal: PAGES[f || file], hash: hash != null ? hash : location.hash, go: !!go }, location.origin); }
  window.addEventListener("hashchange", function () { tell(false); });
  // a link to another portal page: open it through MAX ERP's menu
  document.addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest("a[href]") : null; if (!a || a.target === "_blank") return;
    var u; try { u = new URL(a.getAttribute("href"), location.href); } catch (x) { return; }
    if (u.origin !== location.origin) return;
    var f = u.pathname.split("/").pop();
    if (f === file || !/^depl-.*\.html$/.test(f)) return;
    e.preventDefault();
    if (PAGES[f]) tell(true, f, u.hash); else window.top.location.href = erpUrl(f, u.hash);
  }, true);
})();
