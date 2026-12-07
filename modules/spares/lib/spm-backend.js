/* ==========================================================================
 * SPARE MANAGEMENT — backend connector
 *
 * The register was built as a Claude artifact. Everything it stores, reads
 * and sends goes through one call, window.claude.use(name):
 *
 *     "db"         a small document database (indents, release, progress …)
 *     "sample"     Claude reading a requirement list or a photo of one
 *     "mcp"        Gmail drafts/sends and the Google Sheet copy
 *     "downloads"  saving Excel / CSV / print files
 *
 * This file provides that same call, backed by the Google Apps Script web
 * app in apps-script/spares — so the register itself is almost unchanged and
 * every rule that matters (who may release material, who may delete) is
 * decided by the server, not by this page.
 *
 * Two modes:
 *   remote  — shared register: sign in, data in Google Sheets, live for all
 *   local   — this browser only: no sign-in, nothing shared (trial / offline)
 * ========================================================================== */
(function (global) {
  'use strict';

  var CFG_KEY = 'spm.backend.v1', TOKEN_KEY = 'spm.token.v1', LOCAL_KEY = 'spm.local.v1';
  var BASE = global.SPM_CONFIG || {};

  var SEATS = [
    { id: 'kabita',   label: 'Kabita Das — raises indents, clears dispatch' },
    { id: 'amitabha', label: 'Amitabha Dey — approves and releases (approver)' },
    { id: 'souvik',   label: 'Souvik Hazra — assembly build' },
    { id: 'dipu',     label: 'Dipu Das — store: issues, packs' },
    { id: 'ranadeep', label: 'Ranadeep Das — pre-dispatch inspection' },
    { id: 'viewer',   label: 'Viewer — read only' }
  ];
  var LEVELS = [
    { id: 'owner', label: 'Owner — everything, manages access' },
    { id: 'admin', label: 'Can edit' },
    { id: 'interact', label: 'Read only' }
  ];

  /* ------------------------------------------------------------ helpers -- */

  function readJSON(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function writeJSON(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function err(code, message) { return { code: code, message: message || code }; }
  function $(id) { return document.getElementById(id); }

  var saved = readJSON(CFG_KEY) || {};
  var cfg = {
    // A URL written into config.js by whoever deploys the register wins:
    // nobody on the floor should be asked to paste one.
    apiUrl: String(BASE.apiUrl || saved.apiUrl || '').trim(),
    mode: BASE.apiUrl ? 'remote' : (saved.mode || ''),
    pollSeconds: Math.max(10, Number(BASE.pollSeconds) || 20),
    lockedUrl: !!BASE.apiUrl
  };
  if (cfg.apiUrl && !cfg.mode) cfg.mode = 'remote';

  /* Served by Apps Script itself (the ready-made project): the register and
     its backend are one web app, reached through google.script.run. */
  var GAS = !!(global.google && global.google.script && global.google.script.run);
  if (GAS) { cfg.mode = 'remote'; cfg.lockedUrl = true; cfg.apiUrl = 'apps-script'; }
  var serviceUrl = '';

  var me = null;          // the signed-in account, as the server reports it
  var readerInfo = null;  // image limits when Claude reading is configured
  var token = localStorage.getItem(TOKEN_KEY) || '';
  var sessionResolve, session = new Promise(function (res) { sessionResolve = res; });
  var started = false;

  /* ------------------------------------------------------------ remote --- */

  function looksLikeGoogleLogin(t) { return /accounts\.google\.com|ServiceLogin|<title>Sign in/i.test(t || ''); }

  function gasSend(body) {
    return new Promise(function (resolve, reject) {
      global.google.script.run
        .withSuccessHandler(function (text) { resolve({ status: 200, text: String(text) }); })
        .withFailureHandler(function () { reject(new Error('unreachable')); })
        .api(JSON.stringify(body));
    });
  }

  function remoteCall(action, args) {
    var body = { action: action, token: token };
    Object.keys(args || {}).forEach(function (k) { body[k] = args[k]; });
    var sent = GAS ? gasSend(body) : fetch(cfg.apiUrl, {
      method: 'POST', redirect: 'follow', cache: 'no-store',
      // text/plain keeps this a "simple" request: Apps Script cannot answer
      // a CORS preflight, so a JSON content type would never get through.
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    }).then(function (r) { return r.text().then(function (t) { return { status: r.status, text: t }; }); });
    return sent.then(function (r) {
      return (function (t) {
        var j;
        try { j = JSON.parse(t); } catch (e) {
          throw err('server_unavailable', looksLikeGoogleLogin(t)
            ? 'The backend asked for a Google sign-in. Redeploy the web app with "Who has access: Anyone".'
            : 'The backend did not answer properly (HTTP ' + r.status + '). Check the web app URL.');
        }
        if (!j.ok) throw err(j.code || 'internal', j.message || 'The request failed.');
        if (j.appUrl) serviceUrl = j.appUrl;
        return j;
      })(r.text);
    }, function () {
      throw err('server_unavailable', 'Could not reach the backend. Check the internet connection.');
    }).then(null, function (e) {
      if (e && e.code === 'unauthenticated' && action !== 'login') signedOut(e.message);
      if (e && e.code === 'must_change_password') showChangePassword(null);
      throw e;
    });
  }

  /* ------------------------------------------------------------ local ---- */
  /* The same four actions the store needs, kept in this browser. No rules:
     whoever holds the computer holds every role, as the artifact did on its
     owner's own device. */

  function localData() {
    var d = readJSON(LOCAL_KEY);
    if (!d || typeof d !== 'object') d = { rev: 0, colls: {}, deleted: [] };
    d.colls = d.colls || {}; d.deleted = d.deleted || [];
    return d;
  }
  function localSave(d) {
    try { writeJSON(LOCAL_KEY, d); }
    catch (e) { throw err('resource_exhausted', 'This browser\'s storage is full. Remove photos or old indents, or connect the shared backend.'); }
  }
  function splitPath(path) {
    var p = String(path || '').split('/').filter(Boolean);
    if (p[0] === 'photos') return { coll: 'photos/' + p[1] + '/files', id: p[3] || null };
    return { coll: p[0], id: p[1] || null };
  }
  function localCall(action, args) {
    return new Promise(function (resolve) {
      var d = localData();
      if (action === 'ping') return resolve({ rev: d.rev });
      if (action === 'get') {
        var t = splitPath(args.path), c = d.colls[t.coll] || {};
        if (!t.id) return resolve({ docs: Object.keys(c).map(function (id) { return { id: id, data: c[id].data }; }) });
        return resolve({ exists: !!c[t.id], data: c[t.id] ? c[t.id].data : null });
      }
      if (action === 'pull') {
        var out = {};
        (args.colls || []).forEach(function (w) {
          var c = d.colls[w.coll] || {}, since = Number(w.since) || 0, full = since <= 0;
          out[w.coll] = {
            full: full,
            docs: Object.keys(c).filter(function (id) { return full || c[id].rev > since; })
                         .map(function (id) { return { id: id, data: c[id].data }; }),
            deleted: full ? [] : d.deleted.filter(function (x) { return x.coll === w.coll && x.rev > since; })
                                          .map(function (x) { return x.id; })
          };
        });
        return resolve({ rev: d.rev, colls: out });
      }
      if (action === 'batch') {
        var results = (args.ops || []).map(function (op) {
          var t = splitPath(op.path);
          if (op.op === 'add') t.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
          var c = d.colls[t.coll] = d.colls[t.coll] || {};
          d.rev += 1;
          if (op.op === 'del') {
            delete c[t.id];
            d.deleted.push({ coll: t.coll, id: t.id, rev: d.rev });
          } else {
            c[t.id] = { rev: d.rev, data: clone(op.data) };
          }
          return { ok: true, id: t.id, rev: d.rev };
        });
        d.deleted = d.deleted.slice(-2000);
        try { localSave(d); } catch (e) {
          return resolve({ results: results.map(function () { return { ok: false, code: e.code, message: e.message }; }), rev: d.rev });
        }
        return resolve({ results: results, rev: d.rev });
      }
      resolve({});
    });
  }

  function call(action, args) { return cfg.mode === 'local' ? localCall(action, args) : remoteCall(action, args); }

  /* ------------------------------------------------------------ store ---- */

  var colls = {};
  function coll(name) {
    return colls[name] || (colls[name] = { docs: {}, rev: 0, loaded: false, listeners: [] });
  }
  function docObj(id, data) {
    return { id: id, exists: data != null, data: function () { return data == null ? undefined : clone(data); } };
  }
  function snapOf(c) {
    var docs = Object.keys(c.docs).map(function (id) { return docObj(id, c.docs[id]); });
    return { docs: docs, size: docs.length, empty: !docs.length, forEach: function (f) { docs.forEach(f); } };
  }
  function emit(name) {
    var c = coll(name);
    if (!c.loaded) return;
    c.listeners.slice().forEach(function (l) {
      try { l.cb(l.doc ? docObj(l.doc, c.docs[l.doc]) : snapOf(c)); } catch (e) { console.error(e); }
    });
  }
  function setLive(on) { var d = $('conn'); if (d) d.classList.toggle('live', !!on); }

  function applyPull(res) {
    Object.keys(res.colls || {}).forEach(function (name) {
      var c = coll(name), r = res.colls[name];
      var changed = r.full || !c.loaded || (r.docs || []).length || (r.deleted || []).length;
      if (r.full) c.docs = {};
      (r.docs || []).forEach(function (d) { c.docs[d.id] = d.data; });
      (r.deleted || []).forEach(function (id) { delete c.docs[id]; });
      c.rev = res.rev; c.loaded = true;
      if (changed) emit(name);
    });
  }

  function watched() { return Object.keys(colls).filter(function (n) { return colls[n].listeners.length; }); }

  var ticking = false, tickAgain = false;
  function tick() {
    if (!started) return Promise.resolve();
    if (ticking) { tickAgain = true; return Promise.resolve(); }
    ticking = true;
    return call('ping').then(function (p) {
      var stale = watched().filter(function (n) { var c = coll(n); return !c.loaded || c.rev < p.rev; });
      if (!stale.length) return null;
      return call('pull', { colls: stale.map(function (n) {
        var c = coll(n); return { coll: n, since: c.loaded ? c.rev : 0 };
      }) }).then(applyPull);
    }).then(function () { setLive(true); }, function (e) {
      setLive(false);
      if (e && e.code !== 'unauthenticated') console.warn('Spare Management sync:', e.message || e);
    }).then(function () {
      ticking = false;
      if (tickAgain) { tickAgain = false; return tick(); }
    });
  }
  var pollTimer = null;
  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(function () {
      if (cfg.mode === 'remote' && document.hidden) return;   // save the quota
      tick();
    }, cfg.mode === 'local' ? 4000 : cfg.pollSeconds * 1000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) tick(); });
    global.addEventListener('focus', function () { tick(); });
    global.addEventListener('online', function () { tick(); });
    if (cfg.mode === 'local') global.addEventListener('storage', function (e) { if (e.key === LOCAL_KEY) tick(); });
  }

  /* Writes made in the same moment travel together: saving an indent writes
     three documents, and that is one request rather than three. */
  var queue = [], flushTimer = null;
  function enqueue(op) {
    return new Promise(function (resolve, reject) {
      queue.push({ op: op, resolve: resolve, reject: reject });
      if (!flushTimer) flushTimer = setTimeout(flush, 0);
    });
  }
  function flush() {
    flushTimer = null;
    var jobs = queue.splice(0, 50);
    if (queue.length) flushTimer = setTimeout(flush, 0);
    if (!jobs.length) return;
    call('batch', { ops: jobs.map(function (j) { return j.op; }) }).then(function (res) {
      var touched = {};
      jobs.forEach(function (j, i) {
        var r = (res.results || [])[i] || { ok: false, code: 'internal', message: 'No answer for this write.' };
        var t = splitPath(j.op.path);
        touched[t.coll] = true;
        if (!r.ok) { j.reject(err(r.code, r.message)); return; }
        var c = coll(t.coll);
        if (j.op.op === 'del') delete c.docs[r.id];
        else c.docs[r.id] = clone(j.op.data);
        j.resolve({ id: r.id });
      });
      // Re-send what the store now holds — after a refusal that puts the
      // screen back to the truth instead of the change that did not save.
      Object.keys(touched).forEach(emit);
      setTimeout(tick, 50);
    }, function (e) {
      jobs.forEach(function (j) { j.reject(e); });
      Object.keys(jobs.reduce(function (a, j) { a[splitPath(j.op.path).coll] = 1; return a; }, {})).forEach(emit);
    });
  }

  function levelDoc(id) {
    var lv = cfg.mode === 'local' ? 'owner' : (me && me.level);
    var exists = id === 'owner' ? lv === 'owner' : id === 'editor' ? (lv === 'owner' || lv === 'admin') : false;
    return Promise.resolve(docObj('level/' + id, exists ? { level: id } : null));
  }

  function listen(name, docId, cb) {
    var c = coll(name), l = { cb: cb, doc: docId };
    c.listeners.push(l);
    if (c.loaded) setTimeout(function () { if (c.listeners.indexOf(l) >= 0) emit(name); }, 0);
    else setTimeout(tick, 0);
    return function () { var i = c.listeners.indexOf(l); if (i >= 0) c.listeners.splice(i, 1); };
  }

  var db = {
    doc: function (path) {
      var p = String(path), t = splitPath(p);
      if (/^level\//.test(p)) return { id: p, get: function () { return levelDoc(p.split('/')[1]); } };
      return {
        id: t.id,
        get: function () {
          var c = coll(t.coll);
          if (c.loaded && c.listeners.length) return Promise.resolve(docObj(t.id, c.docs[t.id]));
          return call('get', { path: p }).then(function (r) { return docObj(t.id, r.exists ? r.data : null); });
        },
        set: function (data) { return enqueue({ op: 'set', path: p, data: clone(data) }).then(function () {}); },
        delete: function () { return enqueue({ op: 'del', path: p }).then(function () {}); },
        onSnapshot: function (cb) { return listen(t.coll, t.id, cb); }
      };
    },
    collection: function (path) {
      var p = String(path), name = splitPath(p).coll;
      return {
        get: function () {
          return call('get', { path: p }).then(function (r) {
            var docs = (r.docs || []).map(function (d) { return docObj(d.id, d.data); });
            return { docs: docs, size: docs.length, empty: !docs.length, forEach: function (f) { docs.forEach(f); } };
          });
        },
        add: function (data) {
          return enqueue({ op: 'add', path: p, data: clone(data) }).then(function (r) {
            return { id: r.id };
          });
        },
        onSnapshot: function (cb) { return listen(name, null, cb); }
      };
    }
  };

  /* ------------------------------------------------------------ extras --- */

  var MIME = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv',
               html: 'text/html', htm: 'text/html', txt: 'text/plain', json: 'application/json', pdf: 'application/pdf' };
  var downloads = {
    save: function (o) {
      return new Promise(function (resolve, reject) {
        try {
          var name = String((o && o.filename) || 'download');
          var ext = (name.split('.').pop() || '').toLowerCase();
          var data = o && o.data;
          var blob = data instanceof Blob ? data : new Blob([data], { type: MIME[ext] || 'application/octet-stream' });
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url; a.download = name; a.style.display = 'none';
          document.body.appendChild(a); a.click();
          setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 4000);
          resolve({ saved: true });
        } catch (e) { reject(err('unavailable', 'Could not save the file.')); }
      });
    }
  };

  function toolErr(e) {
    // The page explains these codes itself; a refusal reads as a tool error.
    if (e && e.code === 'invalid_argument') return err('tool_error', e.message);
    return e;
  }
  var mcp = {
    callTool: function (server, tool, args) {
      if (server === 'Gmail') {
        return remoteCall('mail', { tool: tool, args: args }).then(function (r) { return { payload: r.payload }; }, function (e) { throw toolErr(e); });
      }
      if (server === 'Google Drive') {
        if (tool === 'search_files') return Promise.resolve({ payload: { files: [] } });
        if (tool === 'trash_file') return Promise.resolve({ payload: {} });
        if (tool === 'create_file') {
          return remoteCall('sheetSync', { args: { title: args && args.title, base64Content: args && args.base64Content } })
            .then(function (r) { return { payload: r.payload }; }, function (e) { throw toolErr(e); });
        }
      }
      return Promise.reject(err('not_in_manifest', 'That action is not available.'));
    }
  };

  function blobToBase64(b) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result).split(',')[1] || ''); };
      r.onerror = function () { reject(err('image_rejected', 'Could not read that image.')); };
      r.readAsDataURL(b);
    });
  }
  var sample = {
    limits: function () { return Promise.resolve(readerInfo); },
    json: function (prompt, opts) {
      var imgs = (opts && opts.images) || [];
      return Promise.all(imgs.map(function (b) {
        return blobToBase64(b).then(function (data) { return { media_type: b.type || 'image/jpeg', data: data }; });
      })).then(function (images) {
        return remoteCall('extract', { prompt: String(prompt || ''), images: images });
      }).then(function (r) { return r.result; });
    }
  };

  var provided = {};
  global.claude = {
    use: function (name) {
      if (provided[name]) return provided[name];
      var p;
      if (name === 'db') p = session.then(function () { return db; });
      else if (name === 'downloads') p = Promise.resolve(downloads);
      else if (name === 'mcp') p = session.then(function () { return cfg.mode === 'remote' ? mcp : null; });
      else if (name === 'sample') p = session.then(function () { return cfg.mode === 'remote' && readerInfo ? sample : null; });
      else p = Promise.reject(err('capability_disabled', 'Not available.'));
      provided[name] = p;
      return p;
    }
  };

  /* ------------------------------------------------------------ the gate - */

  var CSS = [
    '.spm-ov{position:fixed;inset:0;z-index:9000;background:rgba(19,25,34,.55);display:flex;align-items:center;justify-content:center;padding:16px;font:14px "IBM Plex Sans",-apple-system,system-ui,sans-serif;color:#131922}',
    '.spm-card{background:#fff;border-radius:10px;box-shadow:0 20px 60px -20px rgba(0,0,0,.45);width:100%;max-width:420px;padding:26px 26px 22px;max-height:92vh;overflow:auto}',
    '.spm-card.wide{max-width:980px}',
    '.spm-card h2{font:700 20px Archivo,system-ui,sans-serif;margin:0 0 4px}',
    '.spm-card p{margin:6px 0 14px;color:#4A5563;line-height:1.5}',
    '.spm-card label{display:block;font-size:12px;font-weight:600;color:#4A5563;margin:12px 0 4px;text-transform:uppercase;letter-spacing:.04em}',
    '.spm-card input,.spm-card select{width:100%;box-sizing:border-box;border:1px solid #D7DCE3;border-radius:6px;padding:9px 10px;font:inherit;background:#fff}',
    '.spm-card input:focus,.spm-card select:focus{outline:2px solid #1F3FB5;outline-offset:-1px}',
    '.spm-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid #D7DCE3;background:#fff;color:#131922;border-radius:6px;padding:9px 14px;font:600 14px inherit;cursor:pointer}',
    '.spm-btn.pri{background:#1F3FB5;border-color:#1F3FB5;color:#fff}',
    '.spm-btn.crit{color:#AF2318}',
    '.spm-btn:disabled{opacity:.55;cursor:default}',
    '.spm-row{display:flex;gap:8px;flex-wrap:wrap;margin-top:18px}',
    '.spm-row .spm-btn.pri{flex:1}',
    '.spm-msg{margin-top:12px;font-size:13px;line-height:1.45;min-height:1em}',
    '.spm-msg.err{color:#AF2318}.spm-msg.ok{color:#0D7A4E}',
    '.spm-link{background:none;border:0;padding:0;color:#1F3FB5;cursor:pointer;font:inherit;text-decoration:underline}',
    '.spm-small{font-size:12px;color:#79838F;margin-top:14px;line-height:1.5}',
    '.spm-choice{display:block;width:100%;text-align:left;border:1px solid #D7DCE3;border-radius:8px;padding:14px;margin:10px 0;background:#fff;cursor:pointer;font:inherit}',
    '.spm-choice:hover{border-color:#1F3FB5}.spm-choice b{display:block;margin-bottom:3px}.spm-choice span{color:#4A5563;font-size:13px}',
    '.spm-temp{font:600 18px "IBM Plex Mono",monospace;background:#F6F7F9;border:1px dashed #D7DCE3;border-radius:6px;padding:10px;margin:8px 0;text-align:center;letter-spacing:.06em}',
    '.spm-table{width:100%;border-collapse:collapse;margin-top:10px;font-size:13px}',
    '.spm-table th{text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#79838F;padding:6px;border-bottom:1px solid #E7EAEF}',
    '.spm-table td{padding:6px;border-bottom:1px solid #E7EAEF;vertical-align:middle}',
    '.spm-table input,.spm-table select{padding:6px 7px;font-size:13px}',
    '.spm-table .spm-btn{padding:6px 9px;font-size:12px}',
    '.spm-chip{position:relative;display:inline-flex}',
    '.spm-chipbtn{border:1px solid #D7DCE3;background:#fff;border-radius:999px;padding:4px 10px;font:600 12px inherit;cursor:pointer;white-space:nowrap;max-width:200px;overflow:hidden;text-overflow:ellipsis}',
    '.spm-menu{position:absolute;right:0;top:calc(100% + 6px);background:#fff;border:1px solid #D7DCE3;border-radius:8px;box-shadow:0 12px 30px -12px rgba(0,0,0,.3);min-width:240px;z-index:8000;padding:6px;font-size:13px}',
    '.spm-menu .who{padding:8px 10px 10px;border-bottom:1px solid #E7EAEF;margin-bottom:4px;color:#4A5563;line-height:1.45}',
    '.spm-menu button{display:block;width:100%;text-align:left;background:none;border:0;padding:8px 10px;border-radius:5px;font:inherit;cursor:pointer;color:#131922}',
    '.spm-menu button:hover{background:#F6F7F9}',
    '@media print{.spm-ov,.spm-chip{display:none!important}}'
  ].join('\n');

  function injectCss() {
    if ($('spmCss')) return;
    var s = document.createElement('style'); s.id = 'spmCss'; s.textContent = CSS;
    document.head.appendChild(s);
  }

  function overlay(html, wide) {
    injectCss();
    var ov = $('spmOv');
    if (!ov) { ov = document.createElement('div'); ov.id = 'spmOv'; ov.className = 'spm-ov'; document.body.appendChild(ov); }
    ov.innerHTML = '<div class="spm-card' + (wide ? ' wide' : '') + '" role="dialog" aria-modal="true">' + html + '</div>';
    ov.hidden = false;
    var f = ov.querySelector('input,select,button.pri');
    if (f) setTimeout(function () { f.focus(); }, 30);
    return ov;
  }
  function closeOverlay() { var ov = $('spmOv'); if (ov) ov.hidden = true; }
  function msg(text, kind) { var m = $('spmMsg'); if (m) { m.textContent = text || ''; m.className = 'spm-msg ' + (kind || ''); } }
  function busy(btn, on, label) { if (!btn) return; btn.disabled = on; if (label) btn.textContent = label; }

  /* ---- first run: where is the register kept? ---- */
  function showSetup() {
    overlay(
      '<h2>Spare Management</h2>' +
      '<p>Choose where this register keeps its records.</p>' +
      '<button class="spm-choice" id="spmChooseRemote"><b>Shared register (recommended)</b>' +
      '<span>Everyone signs in and sees the same indents, live. Needs the Google Apps Script web app address from whoever set it up.</span></button>' +
      '<button class="spm-choice" id="spmChooseLocal"><b>This computer only</b>' +
      '<span>No sign-in, nothing shared — for a trial. Records stay in this browser and are lost if its data is cleared.</span></button>');
    $('spmChooseRemote').onclick = showConnect;
    $('spmChooseLocal').onclick = function () {
      cfg.mode = 'local'; writeJSON(CFG_KEY, { mode: 'local' });
      start(null);
    };
  }

  function showConnect() {
    overlay(
      '<h2>Connect to the shared register</h2>' +
      '<p>Paste the <b>Web app URL</b> from Apps Script → Deploy → Manage deployments. It ends in <code>/exec</code>.</p>' +
      '<label for="spmUrl">Web app URL</label>' +
      '<input id="spmUrl" placeholder="https://script.google.com/macros/s/…/exec" value="' + esc(cfg.apiUrl) + '">' +
      '<div class="spm-msg" id="spmMsg"></div>' +
      '<div class="spm-row"><button class="spm-btn" id="spmBack">Back</button>' +
      '<button class="spm-btn pri" id="spmTest">Connect</button></div>');
    $('spmBack').onclick = showSetup;
    $('spmUrl').onkeydown = function (e) { if (e.key === 'Enter') $('spmTest').click(); };
    $('spmTest').onclick = function () {
      var url = $('spmUrl').value.trim();
      if (!/^https:\/\/script\.google(usercontent)?\.com\/.+/.test(url) && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) {
        msg('That does not look like an Apps Script web app address.', 'err'); return;
      }
      var b = $('spmTest'); busy(b, true, 'Checking…'); msg('');
      cfg.apiUrl = url; cfg.mode = 'remote';
      remoteCall('health').then(function (h) {
        if (h.service !== 'spare-management') throw err('server_unavailable', 'That address answers, but it is not the Spare Management backend.');
        if (!h.configured) throw err('not_configured', 'The backend is deployed but setup() has not been run yet.');
        writeJSON(CFG_KEY, { mode: 'remote', apiUrl: url });
        showSignIn();
      }).then(null, function (e) {
        busy(b, false, 'Connect'); msg(e.message || 'Could not connect.', 'err');
      });
    };
  }

  function showSignIn(note) {
    overlay(
      '<h2>Sign in</h2>' +
      '<p>' + esc(note || 'Spare Management register') + '</p>' +
      '<label for="spmEmail">Email</label><input id="spmEmail" type="email" autocomplete="username" value="' + esc(localStorage.getItem('spm.lastEmail') || '') + '">' +
      '<label for="spmPw">Password</label><input id="spmPw" type="password" autocomplete="current-password">' +
      '<div class="spm-msg" id="spmMsg"></div>' +
      '<div class="spm-row"><button class="spm-btn pri" id="spmGo">Sign in</button></div>' +
      '<div class="spm-small">Forgot your password? Ask the register\'s owner to issue a new one-time password.' +
      (cfg.lockedUrl ? '' : '<br><button class="spm-link" id="spmChange">Use a different backend</button>') + '</div>');
    var email = $('spmEmail'), pw = $('spmPw');
    if (email.value) setTimeout(function () { pw.focus(); }, 40);
    pw.onkeydown = email.onkeydown = function (e) { if (e.key === 'Enter') $('spmGo').click(); };
    if ($('spmChange')) $('spmChange').onclick = function () { localStorage.removeItem(CFG_KEY); cfg.apiUrl = ''; cfg.mode = ''; showSetup(); };
    $('spmGo').onclick = function () {
      var b = $('spmGo'); busy(b, true, 'Signing in…'); msg('');
      var password = pw.value;
      remoteCall('login', { email: email.value, password: password }).then(function (r) {
        localStorage.setItem('spm.lastEmail', r.me.email);
        token = r.token; localStorage.setItem(TOKEN_KEY, token);
        if (started) { hardReload(); return; }
        if (r.me.mustChange) { showChangePassword(password); return; }
        return enter();
      }).then(null, function (e) { busy(b, false, 'Sign in'); msg(e.message || 'Could not sign in.', 'err'); });
    };
  }

  function showChangePassword(knownOld, cancellable) {
    overlay(
      '<h2>' + (knownOld == null && cancellable ? 'Change password' : 'Choose your password') + '</h2>' +
      '<p>' + (cancellable ? 'Signs you out on every other device.' :
        'You signed in with a one-time password. Choose your own to continue — at least 8 characters, letters and a number.') + '</p>' +
      (knownOld == null ? '<label for="spmOld">Current password</label><input id="spmOld" type="password" autocomplete="current-password">' : '') +
      '<label for="spmNew">New password</label><input id="spmNew" type="password" autocomplete="new-password">' +
      '<label for="spmNew2">New password again</label><input id="spmNew2" type="password" autocomplete="new-password">' +
      '<div class="spm-msg" id="spmMsg"></div>' +
      '<div class="spm-row">' + (cancellable ? '<button class="spm-btn" id="spmCancel">Cancel</button>' : '<button class="spm-btn" id="spmOut">Sign out</button>') +
      '<button class="spm-btn pri" id="spmSave">Save password</button></div>');
    if ($('spmCancel')) $('spmCancel').onclick = closeOverlay;
    if ($('spmOut')) $('spmOut').onclick = signOut;
    $('spmSave').onclick = function () {
      var oldPw = knownOld != null ? knownOld : $('spmOld').value;
      var n1 = $('spmNew').value, n2 = $('spmNew2').value;
      if (n1 !== n2) { msg('The two new passwords are not the same.', 'err'); return; }
      var b = $('spmSave'); busy(b, true, 'Saving…'); msg('');
      remoteCall('changePassword', { oldPassword: oldPw, newPassword: n1 }).then(function (r) {
        token = r.token; localStorage.setItem(TOKEN_KEY, token);
        if (started) { me = r.me; closeOverlay(); renderChip(); return; }
        return enter();
      }).then(null, function (e) { busy(b, false, 'Save password'); msg(e.message || 'Could not save.', 'err'); });
    };
  }

  function showProblem(e) {
    overlay(
      '<h2>Cannot open the register</h2>' +
      '<p>' + esc(e && e.message || 'The backend did not answer.') + '</p>' +
      '<div class="spm-row">' + (cfg.lockedUrl ? '' : '<button class="spm-btn" id="spmSettings">Backend settings</button>') +
      '<button class="spm-btn pri" id="spmRetry">Try again</button></div>');
    $('spmRetry').onclick = boot;
    if ($('spmSettings')) $('spmSettings').onclick = showConnect;
  }

  function signedOut(message) {
    token = ''; localStorage.removeItem(TOKEN_KEY);
    showSignIn(message || 'Your sign-in has ended. Please sign in again.');
  }

  function hardReload() {
    // Inside the Apps Script page the register sits in Google's frame, which
    // does not survive a reload of its own: open the web app afresh instead.
    if (GAS && serviceUrl) { try { global.top.location.href = serviceUrl; return; } catch (e) {} }
    location.reload();
  }
  function signOut() {
    token = ''; localStorage.removeItem(TOKEN_KEY);
    hardReload();
  }

  /* ---- after sign-in ---- */
  function enter() {
    return remoteCall('me').then(function (r) {
      if (r.me.mustChange) { showChangePassword(null); return; }
      if (!r.reader) return start(r.me, null);
      return remoteCall('extract.info').then(function (i) { start(r.me, i); }, function () { start(r.me, null); });
    });
  }

  function start(account, reader) {
    me = account; readerInfo = reader ? (reader.images ? reader : null) : null;
    global.SPM_IDENTITY = account ? { email: account.email, name: account.name, seat: account.seat, level: account.level } : null;
    started = true;
    closeOverlay();
    renderChip();
    startPolling();
    sessionResolve();
    setTimeout(tick, 0);
  }

  /* ---- the account chip in the header ---- */
  function renderChip() {
    injectCss();
    var host = document.querySelector('.whoami') || document.body;
    var chip = $('spmChip');
    if (!chip) { chip = document.createElement('span'); chip.id = 'spmChip'; chip.className = 'spm-chip'; host.appendChild(chip); }
    var label = cfg.mode === 'local' ? '💻 This computer only' : '👤 ' + (me ? me.name || me.email : '');
    chip.innerHTML = '<button class="spm-chipbtn" id="spmChipBtn" title="Account">' + esc(label) + ' ▾</button>';
    $('spmChipBtn').onclick = function (e) { e.stopPropagation(); toggleMenu(); };
  }

  function toggleMenu() {
    var old = $('spmMenu');
    if (old) { old.remove(); return; }
    var m = document.createElement('div'); m.id = 'spmMenu'; m.className = 'spm-menu';
    var who = cfg.mode === 'local'
      ? '<b>This computer only</b><br>Records are kept in this browser. Nothing is shared.'
      : '<b>' + esc(me.name) + '</b><br>' + esc(me.email) + '<br>Seat: ' + esc(me.seat) + ' · ' +
        esc(({ owner: 'Owner', admin: 'Can edit', interact: 'Read only' })[me.level] || me.level);
    var items = [];
    if (cfg.mode === 'remote') {
      if (me.level === 'owner') items.push(['spmMAccess', 'Manage access…']);
      items.push(['spmMPw', 'Change password…']);
      items.push(['spmMOut', 'Sign out']);
    } else {
      items.push(['spmMExport', 'Download a copy of the records']);
      items.push(['spmMConnect', 'Switch to the shared register…']);
    }
    m.innerHTML = '<div class="who">' + who + '</div>' + items.map(function (i) {
      return '<button id="' + i[0] + '">' + esc(i[1]) + '</button>';
    }).join('');
    $('spmChip').appendChild(m);
    var close = function () { m.remove(); document.removeEventListener('click', close); };
    setTimeout(function () { document.addEventListener('click', close); }, 0);
    if ($('spmMAccess')) $('spmMAccess').onclick = showAccess;
    if ($('spmMPw')) $('spmMPw').onclick = function () { showChangePassword(null, true); };
    if ($('spmMOut')) $('spmMOut').onclick = signOut;
    if ($('spmMExport')) $('spmMExport').onclick = function () {
      downloads.save({ filename: 'spare-management-local-' + new Date().toISOString().slice(0, 10) + '.json',
                       data: localStorage.getItem(LOCAL_KEY) || '{}' });
    };
    if ($('spmMConnect')) $('spmMConnect').onclick = function () {
      if (!confirm('Switch to the shared register? Records kept on this computer stay here and are not copied across.')) return;
      localStorage.removeItem(CFG_KEY); location.reload();
    };
  }

  /* ---- owner: who may sign in, and in which seat ---- */
  function seatOptions(sel) {
    return SEATS.map(function (s) { return '<option value="' + s.id + '"' + (s.id === sel ? ' selected' : '') + '>' + esc(s.label) + '</option>'; }).join('');
  }
  function levelOptions(sel) {
    return LEVELS.map(function (l) { return '<option value="' + l.id + '"' + (l.id === sel ? ' selected' : '') + '>' + esc(l.label) + '</option>'; }).join('');
  }
  function appUrl() { return location.href.split('#')[0].split('?')[0]; }

  function showAccess(notice) {
    overlay('<h2>Manage access</h2><p>Loading…</p>', true);
    remoteCall('members.list').then(function (r) {
      var rows = r.members.map(function (m, i) {
        return '<tr data-i="' + i + '"><td><b>' + esc(m.email) + '</b>' + (m.mustChange ? '<br><span style="color:#8A5100;font-size:12px">waiting for first sign-in</span>' : '') + '</td>' +
          '<td><input data-f="name" value="' + esc(m.name) + '"></td>' +
          '<td><select data-f="seat">' + seatOptions(m.seat) + '</select></td>' +
          '<td><select data-f="level">' + levelOptions(m.level) + '</select></td>' +
          '<td><select data-f="status"><option value="active"' + (m.status === 'active' ? ' selected' : '') + '>Active</option>' +
          '<option value="disabled"' + (m.status !== 'active' ? ' selected' : '') + '>Disabled</option></select></td>' +
          '<td style="white-space:nowrap"><button class="spm-btn" data-act="save">Save</button> ' +
          '<button class="spm-btn" data-act="reset" title="Issue a new one-time password">New password</button> ' +
          (m.email === me.email ? '' : '<button class="spm-btn crit" data-act="remove">Remove</button>') + '</td></tr>';
      }).join('');
      overlay(
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2>Manage access</h2>' +
        '<button class="spm-btn" id="spmClose">Close</button></div>' +
        '<p>Each person signs in with their own email. The <b>seat</b> decides which steps are theirs; the approver seat is always an owner and a viewer is always read only. ' +
        'Only the approver seat can release material or delete an indent — the server enforces that, whatever this page shows.</p>' +
        (notice || '') +
        '<div class="spm-msg" id="spmMsg"></div>' +
        '<table class="spm-table"><thead><tr><th>Email</th><th>Name</th><th>Seat</th><th>Access</th><th>Status</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<h3 style="margin:22px 0 4px;font:700 15px Archivo,system-ui">Add a person</h3>' +
        '<table class="spm-table"><tr><td><input id="spmNEmail" type="email" placeholder="name@company.com"></td>' +
        '<td><input id="spmNName" placeholder="Name"></td><td><select id="spmNSeat">' + seatOptions('dipu') + '</select></td>' +
        '<td><select id="spmNLevel">' + levelOptions('admin') + '</select></td>' +
        '<td style="white-space:nowrap"><label style="display:inline;text-transform:none;margin:0;font-weight:500"><input id="spmNMail" type="checkbox" style="width:auto"> email the sign-in details</label></td>' +
        '<td><button class="spm-btn pri" id="spmNAdd">Add</button></td></tr></table>', true);

      $('spmClose').onclick = closeOverlay;
      Array.prototype.forEach.call(document.querySelectorAll('#spmOv tr[data-i] button'), function (b) {
        b.onclick = function () {
          var tr = b.closest('tr'), m = r.members[Number(tr.dataset.i)], act = b.dataset.act;
          var val = function (f) { return tr.querySelector('[data-f="' + f + '"]').value; };
          if (act === 'remove') {
            if (!confirm('Remove ' + m.email + '? They will be signed out and cannot sign in again.')) return;
            busy(b, true);
            remoteCall('members.remove', { email: m.email }).then(function () { showAccess(); }, function (e) { busy(b, false); msg(e.message, 'err'); });
            return;
          }
          if (act === 'reset' && !confirm('Issue a new one-time password for ' + m.email + '? Their current password stops working.')) return;
          busy(b, true);
          remoteCall('members.save', { email: m.email, name: val('name'), seat: val('seat'), level: val('level'),
                                       status: val('status'), resetPassword: act === 'reset', appUrl: appUrl() })
            .then(function (res) { showAccess(tempNotice(res)); }, function (e) { busy(b, false); msg(e.message, 'err'); });
        };
      });
      $('spmNAdd').onclick = function () {
        var b = $('spmNAdd'); busy(b, true);
        remoteCall('members.save', { email: $('spmNEmail').value, name: $('spmNName').value, seat: $('spmNSeat').value,
                                     level: $('spmNLevel').value, sendInvite: $('spmNMail').checked, appUrl: appUrl() })
          .then(function (res) { showAccess(tempNotice(res)); }, function (e) { busy(b, false); msg(e.message, 'err'); });
      };
    }, function (e) {
      overlay('<h2>Manage access</h2><div class="spm-msg err">' + esc(e.message) + '</div><div class="spm-row"><button class="spm-btn pri" id="spmClose">Close</button></div>');
      $('spmClose').onclick = closeOverlay;
    });
  }

  function tempNotice(res) {
    if (!res || !res.tempPassword) return '<div class="spm-msg ok">Saved.</div>';
    return '<div style="border:1px solid #D7DCE3;border-radius:8px;padding:12px 14px;margin:10px 0;background:#FAFBFC">' +
      '<b>One-time password for ' + esc(res.member.email) + '</b>' +
      '<div class="spm-temp">' + esc(res.tempPassword) + '</div>' +
      '<div style="font-size:13px;color:#4A5563">' + (res.mailed ? 'It has also been emailed to them. ' : '') +
      'Shown once — give it to them now. They choose their own password at first sign-in.</div></div>';
  }

  /* ------------------------------------------------------------ boot ----- */

  function boot() {
    if (cfg.mode === 'local') { start(null); return; }
    if (cfg.mode !== 'remote' || !cfg.apiUrl) { showSetup(); return; }
    if (!token) { showSignIn(); return; }
    overlay('<h2>Spare Management</h2><p>Opening the register…</p>');
    enter().then(null, function (e) {
      if (e && (e.code === 'unauthenticated' || e.code === 'must_change_password')) return;
      if (e && e.code === 'forbidden') { signedOut(e.message); return; }
      showProblem(e);
    });
  }

  global.SPM_BACKEND = { config: cfg, tick: tick, signOut: signOut, mode: function () { return cfg.mode; } };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);
