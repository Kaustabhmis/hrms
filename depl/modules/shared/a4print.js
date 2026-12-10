/* ============================================================================
   A4 pages for every printed document.
   A4PRINT.pages(src) takes the document (a detached element) and returns
   A4-sized pages:
     - everything above the item table (logo, company, document no., party…)
       is repeated at the top of every page;
     - the item table's heading row is repeated on every page;
     - item rows fill each page and continue on the next;
     - everything below the table (totals, words, terms, signatures) prints
       once, on the last page;
     - every page shows "Page x of n", and "P.T.O." on all but the last.
   The item table is the one marked data-a4-items, otherwise the table with
   the most rows. Rows are measured in the browser, so long descriptions that
   wrap to two lines are allowed for.
   ========================================================================== */
(function () {
  "use strict";
  var CSS = ".a4pages{--a4w:210mm;--a4h:296.5mm}" +
    ".a4page{width:var(--a4w);height:var(--a4h);box-sizing:border-box;padding:9mm 10mm 13mm;position:relative;overflow:hidden;background:#fff;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}" +
    ".a4page.a4free{height:auto;min-height:var(--a4h)}.a4in{display:flow-root}" +
    ".a4page+.a4page{break-before:page;page-break-before:always}" +
    ".a4page table{max-width:100%}.a4page td,.a4page th{overflow-wrap:anywhere}.a4page td.num,.a4page td.c,.a4page td[style*='text-align:right'],.a4page td[style*='text-align:center']{white-space:nowrap;overflow-wrap:normal}" +
    ".a4page tr{break-inside:avoid;page-break-inside:avoid}" +
    ".a4bar{position:absolute;left:10mm;right:10mm;bottom:5mm;display:flex;justify-content:space-between;align-items:center;font:600 10.5px/1.2 Roboto,'Segoe UI',Arial,sans-serif;color:#333;border-top:1px solid #c9d2e0;padding-top:3px}" +
    ".a4page.a4free .a4bar{position:static;margin-top:8mm}" +
    ".a4bar .pto{font-weight:800;letter-spacing:.5px;color:#0d2b55}" +
    ".a4cont{font:600 10.5px Roboto,'Segoe UI',Arial,sans-serif;color:#555;text-align:right;margin:-2px 0 4px}" +
    "@media print{@page{size:A4;margin:0}html,body{margin:0!important;padding:0!important;background:#fff!important}.a4pages{--a4w:210mm}.a4page{box-shadow:none!important;margin:0!important}}" +
    "@media screen{.a4pages.a4show{display:flex;flex-direction:column;align-items:center;gap:14px;padding:14px 0;overflow-x:auto}.a4pages.a4show .a4page{box-shadow:0 4px 18px rgba(10,24,50,.14);flex-shrink:0}}";
  function addCss() {
    if (document.getElementById("a4printCss")) return;
    var st = document.createElement("style"); st.id = "a4printCss"; st.textContent = CSS; document.head.appendChild(st);
  }

  function rowsOf(t) {                       // own rows only, not rows of nested tables
    var out = [];
    for (var i = 0; i < t.children.length; i++) {
      var c = t.children[i];
      if (c.tagName === "TR") out.push(c);
      else if (/^(THEAD|TBODY|TFOOT)$/.test(c.tagName)) for (var j = 0; j < c.children.length; j++) if (c.children[j].tagName === "TR") out.push(c.children[j]);
    }
    return out;
  }
  function isHeadRow(tr) {
    if (tr.parentNode && tr.parentNode.tagName === "THEAD") return true;
    var cells = tr.children; if (!cells.length) return false;
    for (var i = 0; i < cells.length; i++) if (cells[i].tagName !== "TH") return false;
    return true;
  }
  function findTable(src) {
    var m = src.querySelector("table[data-a4-items]"); if (m) return m;
    var best = null, n = 1;
    Array.prototype.forEach.call(src.querySelectorAll("table"), function (t) {
      if (t.parentNode.closest && t.parentNode.closest("table")) return;
      var r = rowsOf(t).filter(function (tr) { return !isHeadRow(tr); }).length;
      if (r > n) { n = r; best = t; }
    });
    return best;
  }

  function bar(i, n) {
    var b = document.createElement("div"); b.className = "a4bar";
    b.innerHTML = "<span>Page " + i + " of " + n + "</span>" + (i < n ? '<span class="pto">P.T.O. →</span>' : "<span></span>");
    return b;
  }
  function page(free) { var p = document.createElement("div"); p.className = "a4page" + (free ? " a4free" : ""); var b = document.createElement("div"); b.className = "a4in"; p.appendChild(b); return p; }

  function pages(src, opt) {
    opt = opt || {};
    addCss();
    var out = document.createElement("div"); out.className = "a4pages" + (opt.show ? " a4show" : "");
    var meas = document.createElement("div");
    meas.style.cssText = "position:absolute;left:-12000px;top:0;visibility:hidden;pointer-events:none";
    meas.className = "a4pages";
    (opt.parent || document.body).appendChild(meas);
    try {
      var probe = page(false); probe.firstChild.appendChild(src); meas.appendChild(probe);
      var cs = getComputedStyle(probe), cap = probe.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      var fits = function (pg) { meas.appendChild(pg); var ok = pg.firstChild.scrollHeight <= cap + 0.5; pg.remove(); return ok; };
      var table = findTable(src), all = table ? rowsOf(table) : [];
      var head = [], body = [];
      all.forEach(function (tr) { if (!body.length && isHeadRow(tr)) head.push(tr); else body.push(tr); });
      if (!table || !body.length) {
        var one = page(false); one.firstChild.appendChild(src.cloneNode(true));
        if (!fits(one)) one.className += " a4free";
        one.appendChild(bar(1, 1)); out.appendChild(one); return out;
      }
      // the same column widths on every page
      var colW = null, ref = all.filter(function (tr) { return !Array.prototype.some.call(tr.children, function (c) { return c.colSpan > 1; }); })
        .sort(function (a, b) { return b.children.length - a.children.length; })[0];
      if (ref) { var tw = table.getBoundingClientRect().width || 1; colW = Array.prototype.map.call(ref.children, function (c) { return (c.getBoundingClientRect().width / tw * 100).toFixed(3) + "%"; }); }
      var path = []; for (var n = table; n && n !== src; n = n.parentNode) path.unshift(n); path.unshift(src);

      var lastTb = null;
      var build = function (rows, withAfter, cont) {
        var mk = function (lv) {
          var node = path[lv];
          if (node === table) {
            var t = table.cloneNode(false);
            if (colW) { var cg = document.createElement("colgroup"); colW.forEach(function (w) { var c = document.createElement("col"); c.style.width = w; cg.appendChild(c); }); t.appendChild(cg); t.style.tableLayout = "fixed"; t.style.width = t.style.width || "100%"; }
            if (head.length) { var th = document.createElement("thead"); head.forEach(function (r) { th.appendChild(r.cloneNode(true)); }); t.appendChild(th); }
            var tb = document.createElement("tbody"); rows.forEach(function (r) { tb.appendChild(r.cloneNode(true)); }); t.appendChild(tb); lastTb = tb;
            return t;
          }
          var el = node.cloneNode(false), next = path[lv + 1], seen = false;
          Array.prototype.forEach.call(node.childNodes, function (c) {
            if (c === next) {
              seen = true;
              if (cont && next === table) { var d = document.createElement("div"); d.className = "a4cont"; d.textContent = "…continued from page " + cont; el.appendChild(d); }
              el.appendChild(mk(lv + 1)); return;
            }
            if (!seen || withAfter) el.appendChild(c.cloneNode(true));
          });
          return el;
        };
        var pg = page(false); pg.firstChild.appendChild(mk(0)); pg._tb = lastTb; return pg;
      };

      var ranges = [], i = 0;
      while (i < body.length) {                // fill a page row by row
        var cur = [body[i]], pg0 = build(cur, false, ranges.length); i++;
        meas.appendChild(pg0);
        while (i < body.length) {
          var rc = body[i].cloneNode(true); pg0._tb.appendChild(rc);
          if (pg0.firstChild.scrollHeight > cap + 0.5) { rc.remove(); break; }
          cur.push(body[i]); i++;
        }
        pg0.remove(); ranges.push(cur);
      }
      // the part below the table goes on the last page; carry rows over if it does not fit
      var last = ranges[ranges.length - 1];
      if (!fits(build(last, true, ranges.length - 1))) {     // carry the last row over with the totals, or the totals alone
        ranges.push(last.length > 1 && fits(build([last[last.length - 1]], true, ranges.length)) ? [last.pop()] : []);
      }
      var N = ranges.length;
      ranges.forEach(function (r, k) {
        var pg = r.length || k === N - 1 ? build(r, k === N - 1, k) : null;
        if (k === N - 1 && !r.length) pg = build([], true, k);
        if (!fits(pg)) pg.className += " a4free";
        pg.appendChild(bar(k + 1, N)); out.appendChild(pg);
      });
      return out;
    } finally { meas.remove(); }
  }

  window.A4PRINT = { pages: pages, css: addCss };
})();
