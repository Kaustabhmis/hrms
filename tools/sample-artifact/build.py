"""Assemble the MAX ERP sample artifact from the repo.

Usage: python3 tools/sample-artifact/build.py <output-dir>

Layout published:
  index.html               ERP page (the artifact's own page; skeleton added by the host)
  erp.js, shared/maxdb.js  scripts
  kitting360/index.html    Kitting 360, a full page of its own
  kitting360/*.json        Kitting 360 master data
"""
import os, re, shutil, sys

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = sys.argv[1]
if os.path.isdir(OUT):
    shutil.rmtree(OUT)
os.makedirs(os.path.join(OUT, "shared"))
os.makedirs(os.path.join(OUT, "kitting360"))

CONFIG = ('<script>window.MAXDB_FORCE_LOCAL=true;window.MAXERP_SANDBOX=true;'
          'window.MAXERP_DATA_URL="kitting360/data.json";window.MAXERP_K360_URL="kitting360/index.html";</script>\n')

# ---- ERP page: content only (the host wraps it in doctype/html/head/body)
erp = open(os.path.join(REPO, "modules/erp/index.html"), encoding="utf-8").read()
title = re.search(r"<title>.*?</title>", erp, re.S).group(0)
style = re.search(r"<style>.*?</style>", erp, re.S).group(0)
body = re.search(r"<body>(.*)</body>", erp, re.S).group(1)
# the sample runs in each viewer's browser: no shared database
head = re.search(r"<head>(.*)</head>", erp, re.S).group(1)
assert "maxerp-config.js" in head and "maxdb-remote.js" in head
body = body.replace('<div style="margin-top:6px"><a href="../../index.html">← Back to MAX ERP</a></div>', "")
body = body.replace('<script src="erp.js"></script>', '<script src="shared/maxdb.js"></script>\n<script src="erp.js"></script>')
body = body.replace('<script src="../shared/connectors.js"></script>', '<script src="shared/connectors-demo.js"></script>\n<script src="shared/connectors.js"></script>')
assert "shared/maxdb.js" in body and "../shared/" not in body and "Back to MAX ERP" not in body
page = ('<title>MAX ERP Sample</title>\n'
        '<meta name="claude:viewport-fit-sides" content="cover">\n'
        + style + "\n" + CONFIG + body)
assert title  # original kept the same look; the artifact gets its own name
open(os.path.join(OUT, "index.html"), "w", encoding="utf-8").write(page)

shutil.copy(os.path.join(REPO, "modules/erp/erp.js"), os.path.join(OUT, "erp.js"))
shutil.copytree(os.path.join(REPO, "modules/erp/suite"), os.path.join(OUT, "suite"))
shutil.copy(os.path.join(REPO, "modules/shared/maxdb.js"), os.path.join(OUT, "shared/maxdb.js"))
shutil.copy(os.path.join(REPO, "modules/shared/connectors.js"), os.path.join(OUT, "shared/connectors.js"))
shutil.copy(os.path.join(REPO, "tools/sample-artifact/connectors-demo.js"), os.path.join(OUT, "shared/connectors-demo.js"))

# ---- Kitting 360: its own full page, sharing the same local store
k = open(os.path.join(REPO, "modules/kitting360/index.html"), encoding="utf-8").read()
k = k.replace('<!-- MAX ERP: Kitting 360 is part of MAX ERP.', '<script>window.MAXERP_HOME_URL="../index.html";</script>\n<!-- MAX ERP: Kitting 360 is part of MAX ERP.', 1)
k = k.replace('<script src="../shared/maxdb.js"></script>', CONFIG.replace('window.MAXERP_SANDBOX=true;', '') + '<script src="../shared/maxdb.js"></script>', 1)
k = k.replace('<a href="../erp/index.html" style="color:#fff;text-decoration:none">🏭 ERP — Buying · Selling · Accounts →</a>',
              '<a href="../index.html" style="color:#fff;text-decoration:none">🏭 MAX ERP — Buying · Selling · Accounts →</a>')
k = k.replace('      <a href="../../index.html" style="color:#9fc0ff;text-decoration:none">← Back to MAX ERP</a>\n', "")
assert "MAXERP_HOME_URL" in k and "MAXDB_FORCE_LOCAL" in k and "../index.html" in k and "../../index.html" not in k
# A sample can be shared beyond the company: keep links to the internal Google Sheets out of it.
SHEET = re.compile(r"https://docs\.google\.com/spreadsheets/d/[A-Za-z0-9_-]+/edit")
k = SHEET.sub("#", k)
open(os.path.join(OUT, "kitting360/index.html"), "w", encoding="utf-8").write(k)
import json
data = json.load(open(os.path.join(REPO, "modules/kitting360/data.json"), encoding="utf-8"))
for key in ("bomUrl", "stockUrl"):
    data.get("meta", {}).pop(key, None)
json.dump(data, open(os.path.join(OUT, "kitting360/data.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
for f in ["im.json", "im_raw.json", "immap.json", "photoplan.json"]:
    shutil.copy(os.path.join(REPO, "modules/kitting360", f), os.path.join(OUT, "kitting360", f))
for d, _, fs in os.walk(OUT):
    for f in fs:
        assert "docs.google.com/spreadsheets" not in open(os.path.join(d, f), encoding="utf-8").read(), f

total = sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(OUT) for f in fs)
print("built", OUT, round(total / 1e6, 2), "MB")
