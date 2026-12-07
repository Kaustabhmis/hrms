/* ============================================================================
   MAX ERP — shared document database (maxdb.js)

   Kitting 360 is the master module. It was written against a small document
   store reached through `window.claude.use("db")`: doc(path).set/get/delete,
   collection(name).add/get/onSnapshot, orderBy(...).limit(...). This file
   provides exactly that interface, persisted in the browser's IndexedDB, so
   that Kitting 360 and every other MAX ERP module on the same origin read and
   write ONE set of records:

     inv/<sku>        live stock per item         (owned by Kitting 360)
     grn, grnbills    material in                 (Kitting 360 + ERP Purchase Receipt)
     dispatch         material out / backflush    (Kitting 360 + ERP Delivery Note)
     corrections      stock corrections           (Kitting 360)
     vendors          vendor master               (Kitting 360 + ERP Supplier)
     maxlevel         buffer max overrides        (Kitting 360)
     erp_*            ERP documents (orders, invoices, payments, GL, ...)

   If the page is already running inside a host that supplies window.claude
   (a claude.ai artifact), this file does nothing and the host's store is used.

   Changes are broadcast to other open tabs, so a Purchase Receipt posted in
   the ERP tab moves the stock figure in an open Kitting 360 tab.

   This is browser storage: per browser, per device. See README → MAX ERP.
   ========================================================================== */
(function () {
  "use strict";
  // Kitting 360 inside MAX ERP: use the ERP's own store — one cache, one live feed, one sign-in.
  try {
    var host = window.frameElement && window.frameElement.hasAttribute("data-maxerp") && window.parent;
    if (host && host.MAXDB) {
      window.MAXDB = host.MAXDB; window.MAXUSER = host.MAXUSER;
      window.claude = { use: function (name) { return host.MAXDB.ready.then(function () { return name === "db" ? host.MAXDB : name === "user" ? host.MAXUSER : (host.claude && host.claude.use ? host.claude.use(name) : null); }); } };
      return;
    }
  } catch (e) { /* not same-origin: carry on alone */ }
  // The shared database (maxdb-remote.js) is already in charge.
  if (window.MAXDB && window.MAXDB.mode === "database") return;
  // Inside a host that supplies its own store, step aside — unless the page asks for
  // the local one (MAXDB_FORCE_LOCAL), e.g. a self-contained sample where every viewer
  // gets a private playground in their own browser.
  var HOST = window.claude;
  if (HOST && typeof HOST.use === "function" && !window.MAXDB_FORCE_LOCAL) { window.MAXDB_EXTERNAL = true; return; }

  var DB_NAME = "maxerp", STORE = "docs", USER_KEY = "maxerp-operator-v1";
  var cache = {};          // coll -> { id -> data }
  var listeners = {};      // coll -> Set(fn)
  var idb = null;
  var chan = null;
  try { chan = new BroadcastChannel("maxerp-db"); } catch (e) { chan = null; }

  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function splitPath(path) {
    var s = String(path), i = s.indexOf("/");
    if (i < 0) throw new Error("maxdb: document path needs collection/id: " + s);
    return [s.slice(0, i), s.slice(i + 1)];
  }

  function openIDB() {
    return new Promise(function (res) {
      if (!window.indexedDB) return res(null);
      var rq;
      try { rq = indexedDB.open(DB_NAME, 1); } catch (e) { return res(null); }
      rq.onupgradeneeded = function () { rq.result.createObjectStore(STORE, { keyPath: "path" }); };
      rq.onsuccess = function () { res(rq.result); };
      rq.onerror = function () { res(null); };
      rq.onblocked = function () { res(null); };
    });
  }
  function loadAll() {
    return new Promise(function (res) {
      if (!idb) return res();
      var tx = idb.transaction(STORE, "readonly"), rq = tx.objectStore(STORE).getAll();
      rq.onsuccess = function () {
        cache = {};
        (rq.result || []).forEach(function (r) { (cache[r.coll] = cache[r.coll] || {})[r.id] = r.data; });
        res();
      };
      rq.onerror = function () { res(); };
    });
  }
  function persist(coll, id, data) {
    return new Promise(function (res, rej) {
      if (!idb) return res();
      var tx = idb.transaction(STORE, "readwrite"), st = tx.objectStore(STORE);
      if (data === undefined) st.delete(coll + "/" + id);
      else st.put({ path: coll + "/" + id, coll: coll, id: id, data: data });
      tx.oncomplete = function () { res(); };
      tx.onerror = function () { rej(tx.error || new Error("maxdb write failed")); };
      tx.onabort = function () { rej(tx.error || new Error("maxdb write aborted")); };
    });
  }

  function notify(coll) {
    var set = listeners[coll];
    if (!set) return;
    set.forEach(function (fn) { setTimeout(fn, 0); });
  }
  function write(coll, id, data) {
    var prev = cache[coll] && cache[coll][id];
    if (data === undefined) { if (cache[coll]) delete cache[coll][id]; }
    else (cache[coll] = cache[coll] || {})[id] = data;
    return persist(coll, id, data).then(function () {
      notify(coll);
      if (chan) try { chan.postMessage({ coll: coll, id: id, data: data }); } catch (e) {}
    }, function (err) {
      // roll the cache back so memory never claims a write the disk refused
      if (prev === undefined) { if (cache[coll]) delete cache[coll][id]; } else cache[coll][id] = prev;
      throw err;
    });
  }
  if (chan) chan.onmessage = function (ev) {
    var m = ev.data || {};
    if (m.reset) { var cs = Object.keys(cache); cache = {}; cs.forEach(notify); return; }
    if (!m.coll) return;
    if (m.data === undefined) { if (cache[m.coll]) delete cache[m.coll][m.id]; }
    else (cache[m.coll] = cache[m.coll] || {})[m.id] = m.data;
    notify(m.coll);
  };

  function makeDocSnap(coll, id) {
    var d = cache[coll] && cache[coll][id];
    return { id: id, exists: d !== undefined, data: function () { return clone(d); } };
  }

  function Query(coll, order, lim, filters) {
    this.coll = coll; this._order = order || null; this._limit = lim || 0; this._filters = filters || [];
  }
  Query.prototype.orderBy = function (field, dir) { return new Query(this.coll, { f: field, d: dir === "desc" ? -1 : 1 }, this._limit, this._filters); };
  Query.prototype.limit = function (n) { return new Query(this.coll, this._order, n, this._filters); };
  Query.prototype.where = function (field, op, val) {
    return new Query(this.coll, this._order, this._limit, this._filters.concat([{ f: field, op: op, v: val }]));
  };
  Query.prototype._snap = function () {
    var self = this, m = cache[this.coll] || {};
    var ids = Object.keys(m).filter(function (id) {
      return self._filters.every(function (q) {
        var x = m[id] && m[id][q.f];
        switch (q.op) {
          case "==": return x === q.v; case "!=": return x !== q.v;
          case ">": return x > q.v; case ">=": return x >= q.v;
          case "<": return x < q.v; case "<=": return x <= q.v;
          case "in": return Array.isArray(q.v) && q.v.indexOf(x) >= 0;
          default: return true;
        }
      });
    });
    if (this._order) {
      var f = this._order.f, d = this._order.d;
      ids.sort(function (a, b) { var x = m[a] && m[a][f], y = m[b] && m[b][f]; return (x > y ? 1 : x < y ? -1 : 0) * d; });
    }
    if (this._limit) ids = ids.slice(0, this._limit);
    var docs = ids.map(function (id) { return makeDocSnap(self.coll, id); });
    return { docs: docs, size: docs.length, empty: !docs.length, forEach: function (fn) { docs.forEach(fn); } };
  };
  Query.prototype.get = function () { return Promise.resolve(this._snap()); };
  Query.prototype.onSnapshot = function (fn) {
    var self = this, set = listeners[this.coll] = listeners[this.coll] || new Set();
    var h = function () { try { fn(self._snap()); } catch (e) { console.error(e); } };
    set.add(h); setTimeout(h, 0);
    return function () { set.delete(h); };
  };
  Query.prototype.add = function (obj) {
    var id = uid(), coll = this.coll;
    return write(coll, id, clone(obj)).then(function () { return { id: id }; });
  };
  Query.prototype.doc = function (id) { return api.doc(this.coll + "/" + (id || uid())); };

  var api = {
    collection: function (name) { return new Query(name); },
    doc: function (path) {
      var p = splitPath(path), coll = p[0], id = p[1];
      return {
        id: id,
        get: function () { return Promise.resolve(makeDocSnap(coll, id)); },
        set: function (obj, opts) {
          var base = (opts && opts.merge && cache[coll] && cache[coll][id]) || {};
          return write(coll, id, Object.assign({}, clone(base), clone(obj)));
        },
        update: function (obj) {
          var base = (cache[coll] && cache[coll][id]) || {};
          return write(coll, id, Object.assign({}, clone(base), clone(obj)));
        },
        delete: function () { return write(coll, id, undefined); },
        onSnapshot: function (fn) {
          var set = listeners[coll] = listeners[coll] || new Set();
          var h = function () { try { fn(makeDocSnap(coll, id)); } catch (e) { console.error(e); } };
          set.add(h); setTimeout(h, 0);
          return function () { set.delete(h); };
        }
      };
    },
    /* Synchronous reads for modules that want them (after `ready`). */
    all: function (coll) { var m = cache[coll] || {}; return Object.keys(m).map(function (id) { return Object.assign({ _id: id }, clone(m[id])); }); },
    getSync: function (path) { var p = splitPath(path); var d = cache[p[0]] && cache[p[0]][p[1]]; return d === undefined ? null : clone(d); },
    /* Write several documents in ONE IndexedDB transaction: all land or none
       do. ops = [{path:"coll/id", data:{...}} | {path, data:undefined} (delete)].
       This is what makes an ERP posting — stock, the document and its ledger
       entries — impossible to half-apply. */
    batch: function (ops) {
      var parsed = ops.map(function (op) {
        var p = splitPath(op.path);
        return { coll: p[0], id: p[1], data: op.data === undefined ? undefined : clone(op.data) };
      });
      var done = !idb ? Promise.resolve() : new Promise(function (res, rej) {
        var tx = idb.transaction(STORE, "readwrite"), st = tx.objectStore(STORE);
        parsed.forEach(function (o) {
          if (o.data === undefined) st.delete(o.coll + "/" + o.id);
          else st.put({ path: o.coll + "/" + o.id, coll: o.coll, id: o.id, data: o.data });
        });
        tx.oncomplete = function () { res(); };
        tx.onerror = function () { rej(tx.error || new Error("maxdb batch failed")); };
        tx.onabort = function () { rej(tx.error || new Error("maxdb batch aborted")); };
      });
      return done.then(function () {
        var touched = {};
        parsed.forEach(function (o) {
          if (o.data === undefined) { if (cache[o.coll]) delete cache[o.coll][o.id]; }
          else (cache[o.coll] = cache[o.coll] || {})[o.id] = o.data;
          touched[o.coll] = 1;
          if (chan) try { chan.postMessage({ coll: o.coll, id: o.id, data: o.data }); } catch (e) {}
        });
        Object.keys(touched).forEach(notify);
      });
    },
    /* Everything, for backup. */
    exportAll: function () { return clone(cache); },
    importAll: function (data) {
      var ops = [];
      Object.keys(data || {}).forEach(function (c) { Object.keys(data[c] || {}).forEach(function (id) { ops.push({ path: c + "/" + id, data: data[c][id] }); }); });
      return api.batch(ops);
    },
    persistent: function () { return !!idb; },
    mode: "browser",
    /* Kitting 360 master: its data.json in browser mode */
    master: function (url) {
      if (!api._master) api._master = fetch(url || "../kitting360/data.json").then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
      return api._master.then(clone);
    },
    me: function () { return null; },
    /* Wipe every record (used by "Reset sample data"). */
    clearAll: function () {
      var cs = Object.keys(cache);
      var done = !idb ? Promise.resolve() : new Promise(function (res, rej) {
        var tx = idb.transaction(STORE, "readwrite"); tx.objectStore(STORE).clear();
        tx.oncomplete = function () { res(); }; tx.onerror = function () { rej(tx.error); };
      });
      return done.then(function () { cache = {}; cs.forEach(notify); if (chan) try { chan.postMessage({ reset: true }); } catch (e) {} });
    }
  };

  var user = {
    id: function () { return Promise.resolve(user.name()); },
    name: function () { try { return localStorage.getItem(USER_KEY) || "operator"; } catch (e) { return "operator"; } },
    setName: function (n) { try { localStorage.setItem(USER_KEY, String(n || "").trim()); } catch (e) {} }
  };

  var ready = openIDB().then(function (h) { idb = h; return loadAll(); }).then(function () { return api; });
  api.ready = ready;

  window.MAXDB = api;
  window.MAXUSER = user;
  var shim = {
    use: function (name) {
      return ready.then(function () {
        if (name === "db") return api;
        if (name === "user") return user;
        // anything else (e.g. "sample", the AI photo read) only exists inside a host
        return HOST && typeof HOST.use === "function" ? HOST.use(name) : null;
      });
    }
  };
  try {
    window.claude = HOST ? Object.assign(Object.create(Object.getPrototypeOf(HOST) || null), HOST, shim) : shim;
    if (!window.claude || window.claude.use !== shim.use) throw new Error("not writable");
  } catch (e) {
    try { Object.defineProperty(HOST, "use", { value: shim.use, configurable: true, writable: true }); } catch (e2) { console.warn("maxdb: could not install the local store", e2); }
  }
})();
