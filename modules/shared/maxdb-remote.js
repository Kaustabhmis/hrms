/* ============================================================================
   MAX ERP — the shared database (Supabase project of the DEPL portal).

   Same interface as maxdb.js (doc/collection/onSnapshot/batch/all/getSync …),
   so the ERP and Kitting 360 do not know or care which store is underneath.

     • Sign-in       Supabase Auth — the same login as the DEPL portal; a portal
                     session on the same site is picked up automatically.
     • Who may do    adm.users + app.has_perm('maxerp', view|add|admin), checked
                     by the database on every read and write.
     • Records       maxerp.docs, read with maxerp_load(), written with
                     maxerp_apply() — a whole posting in one transaction.
     • Stock         IMS (opening + inward − consumption) + MAX ERP movements.
                     Writing inv/<sku> = qty records a movement of (qty − prev).
     • Master        maxerp_master(): items, BOMs and stock live from the IMS tables.
     • Live          Supabase Realtime pushes every change to every open screen.
   ========================================================================== */
(function () {
  "use strict";
  var CFG = window.MAXERP_SUPABASE;
  if (!CFG || window.MAXDB_FORCE_LOCAL || !window.supabase || window.MAXDB) return;

  var sb = window.supabase.createClient(CFG.url, CFG.key);
  var cache = {}, listeners = {}, master = null, masterP = null, me = null;
  var gotSession, sessionP = new Promise(function (r) { gotSession = r; });

  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function invKey(sku) { return String(sku).replace(/[^A-Za-z0-9_-]/g, "_"); }      // as Kitting 360
  function splitPath(path) { var s = String(path), i = s.indexOf("/"); if (i < 0) throw new Error("maxdb: path needs collection/id: " + s); return [s.slice(0, i), s.slice(i + 1)]; }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function notify(coll) { var set = listeners[coll]; if (set) set.forEach(function (fn) { setTimeout(fn, 0); }); }
  function put(coll, id, data) { if (data === undefined) { if (cache[coll]) delete cache[coll][id]; } else (cache[coll] = cache[coll] || {})[id] = data; }
  function friendly(err) {
    var m = (err && (err.message || err.error_description || err.msg)) || String(err);
    if (/JWT|jwt expired|refresh/i.test(m)) m = "Your session ended — sign in again.";
    var e = new Error(m); e.code = err && err.code; return e;
  }
  function rpc(fn, args) {
    return sb.rpc(fn, args || {}).then(function (r) { if (r.error) throw friendly(r.error); return r.data; });
  }
  function baseStock(sku) { var c = master && master.components && master.components[sku]; return c ? Number(c.stock) || 0 : 0; }

  /* ---- writes: one transaction on the server, then the cache */
  function batch(ops) {
    var payload = ops.map(function (op) {
      var p = splitPath(op.path), o = { path: op.path, data: op.data === undefined ? null : clone(op.data) };
      if (p[0] === "inv" && op.data) {
        var sku = op.data.sku != null ? String(op.data.sku) : p[1];
        var cur = cache.inv && cache.inv[invKey(sku)];
        o.prev = cur ? Number(cur.qty) || 0 : baseStock(sku);          // what this screen believed: the movement is the difference
      }
      return o;
    });
    // several writes to one SKU in a batch: each one moves from the one before
    var seen = {};
    payload.forEach(function (o) { var p = splitPath(o.path); if (p[0] === "inv" && o.data) { var k = String(o.data.sku || p[1]); if (k in seen) o.prev = seen[k]; seen[k] = Number(o.data.qty) || 0; } });
    // what each record was before this write (for MAXDB.onWrite: step notifications)
    var before = payload.map(function (o) { var p = splitPath(o.path); var c = cache[p[0]] && cache[p[0]][p[1]]; return c === undefined ? null : clone(c); });
    var chunks = []; for (var i = 0; i < payload.length; i += 900) chunks.push(payload.slice(i, i + 900));
    if (chunks.length > 1) console.warn("maxdb: a batch of " + payload.length + " was split; only each part is atomic");
    return chunks.reduce(function (pr, ch) { return pr.then(function () { return rpc("maxerp_apply", { p_ops: ch }); }); }, Promise.resolve())
      .then(function () {
        var touched = {};
        payload.forEach(function (o) {
          var p = splitPath(o.path);
          if (p[0] === "inv") { if (o.data) { put("inv", invKey(o.data.sku || p[1]), { sku: String(o.data.sku || p[1]), qty: Number(o.data.qty) || 0, ts: Date.now() }); touched.inv = 1; } return; }
          put(p[0], p[1], o.data === null ? undefined : o.data); touched[p[0]] = 1;
        });
        Object.keys(touched).forEach(notify);
        if (typeof api.onWrite === "function") {
          try { api.onWrite(payload.filter(function (o) { return splitPath(o.path)[0] !== "inv"; }).map(function (o) { return { path: o.path, data: o.data, old: before[payload.indexOf(o)] }; })); } catch (e) { console.warn("onWrite", e); }
        }
      });
  }

  /* ---- reads */
  function load() {
    return rpc("maxerp_load").then(function (d) {
      cache = {};
      (d.docs || []).forEach(function (r) { put(r.coll, r.id, r.data); });
      (d.inv || []).forEach(function (r) { put("inv", invKey(r.sku), { sku: r.sku, qty: Number(r.qty) || 0, ts: 0 }); });
      (d.parties || []).forEach(function (r) { if (r && (r.gstin || r.code)) put("core_party", String(r.gstin || r.code), r); });
      me = d.me || null;
      if (!me) { var ne = new Error("Your login is not switched on for MAX ERP. Ask an Admin to switch it on in Users & Permissions."); ne.notActive = true; throw ne; }
      Object.keys(cache).forEach(notify);
    });
  }
  function live() {
    sb.channel("maxerp-live")
      .on("postgres_changes", { event: "*", schema: "maxerp", table: "docs" }, function (p) {
        if (p.eventType === "DELETE") { if (p.old && p.old.coll) { put(p.old.coll, p.old.id, undefined); notify(p.old.coll); } return; }
        if (p.new && p.new.coll) { put(p.new.coll, p.new.id, p.new.data); notify(p.new.coll); }
      })
      .on("postgres_changes", { event: "INSERT", schema: "maxerp", table: "stock_moves" }, function (p) {
        var r = p.new || {}; if (!r.sku) return;
        put("inv", invKey(r.sku), { sku: r.sku, qty: Number(r.qty_after) || 0, ts: Date.now() }); notify("inv");
      })
      .subscribe();
  }
  function getMaster() {
    if (!masterP) masterP = ready.then(function () { return rpc("maxerp_master"); }).then(function (m) { master = m; return m; });
    return masterP.then(clone);
  }

  /* ---- the same document interface as maxdb.js */
  function makeDocSnap(coll, id) { var d = cache[coll] && cache[coll][id]; return { id: id, exists: d !== undefined, data: function () { return clone(d); } }; }
  function Query(coll, order, lim, filters) { this.coll = coll; this._order = order || null; this._limit = lim || 0; this._filters = filters || []; }
  Query.prototype.orderBy = function (f, dir) { return new Query(this.coll, { f: f, d: dir === "desc" ? -1 : 1 }, this._limit, this._filters); };
  Query.prototype.limit = function (n) { return new Query(this.coll, this._order, n, this._filters); };
  Query.prototype.where = function (f, op, v) { return new Query(this.coll, this._order, this._limit, this._filters.concat([{ f: f, op: op, v: v }])); };
  Query.prototype._snap = function () {
    var self = this, m = cache[this.coll] || {};
    var ids = Object.keys(m).filter(function (id) {
      return self._filters.every(function (q) { var x = m[id] && m[id][q.f];
        switch (q.op) { case "==": return x === q.v; case "!=": return x !== q.v; case ">": return x > q.v; case ">=": return x >= q.v; case "<": return x < q.v; case "<=": return x <= q.v; case "in": return Array.isArray(q.v) && q.v.indexOf(x) >= 0; default: return true; } });
    });
    if (this._order) { var f = this._order.f, dd = this._order.d; ids.sort(function (a, b) { var x = m[a] && m[a][f], y = m[b] && m[b][f]; return (x > y ? 1 : x < y ? -1 : 0) * dd; }); }
    if (this._limit) ids = ids.slice(0, this._limit);
    var docs = ids.map(function (id) { return makeDocSnap(self.coll, id); });
    return { docs: docs, size: docs.length, empty: !docs.length, forEach: function (fn) { docs.forEach(fn); } };
  };
  Query.prototype.get = function () { var s = this; return ready.then(function () { return s._snap(); }); };
  Query.prototype.onSnapshot = function (fn) {
    var self = this, set = listeners[this.coll] = listeners[this.coll] || new Set();
    var h = function () { try { fn(self._snap()); } catch (e) { console.error(e); } };
    set.add(h); ready.then(function () { setTimeout(h, 0); }, function () {});
    return function () { set.delete(h); };
  };
  Query.prototype.add = function (obj) { var id = uid(); return batch([{ path: this.coll + "/" + id, data: obj }]).then(function () { return { id: id }; }); };
  Query.prototype.doc = function (id) { return api.doc(this.coll + "/" + (id || uid())); };

  var api = {
    mode: "database",
    sb: sb,
    collection: function (name) { return new Query(name); },
    doc: function (path) {
      var p = splitPath(path), coll = p[0], id = p[1];
      return {
        id: id,
        get: function () { return ready.then(function () { return makeDocSnap(coll, id); }); },
        set: function (obj, opts) { var base = (opts && opts.merge && cache[coll] && cache[coll][id]) || {}; return batch([{ path: path, data: Object.assign({}, clone(base), clone(obj)) }]); },
        update: function (obj) { return batch([{ path: path, data: Object.assign({}, clone((cache[coll] || {})[id] || {}), clone(obj)) }]); },
        delete: function () { return batch([{ path: path, data: undefined }]); },
        onSnapshot: function (fn) {
          var set = listeners[coll] = listeners[coll] || new Set();
          var h = function () { try { fn(makeDocSnap(coll, id)); } catch (e) { console.error(e); } };
          set.add(h); ready.then(function () { setTimeout(h, 0); }, function () {});
          return function () { set.delete(h); };
        }
      };
    },
    all: function (coll) { var m = cache[coll] || {}; return Object.keys(m).map(function (id) { return Object.assign({ _id: id }, clone(m[id])); }); },
    getSync: function (path) { var p = splitPath(path); var d = cache[p[0]] && cache[p[0]][p[1]]; return d === undefined ? null : clone(d); },
    batch: batch,
    exportAll: function () { return clone(cache); },
    importAll: function () { return Promise.reject(new Error("Restoring a backup into the shared database is not offered; ask an admin.")); },
    clearAll: function () { return Promise.reject(new Error("The shared database cannot be wiped from MAX ERP.")); },
    persistent: function () { return true; },
    master: function () { return getMaster(); },
    /* Kitting 360 purchase history (Vendor Analysis, item case file): { im, raw, map } */
    purchase: function () { if (!api._ph) api._ph = ready.then(function () { return rpc("maxerp_purchase_history", { p_days: 90 }); }); return api._ph; },
    me: function () { return clone(me); },
    /* sign-in */
    hasSession: function () { return sb.auth.getSession().then(function (r) { return !!(r.data && r.data.session); }); },
    myAccount: function () {                  // the signed-in person's own row in adm.users (is_active, deactivated_at…)
      return sb.auth.getUser().then(function (u) {
        var id = u.data && u.data.user && u.data.user.id; if (!id) return null;
        return sb.schema("adm").from("users").select("email,is_active,deactivated_at,deactivated_reason,archived_at").eq("user_id", id).maybeSingle().then(function (r) { return r.error ? null : r.data; });
      }).catch(function () { return null; });
    },
    sessionEmail: function () { return sb.auth.getSession().then(function (r) { return r.data && r.data.session && r.data.session.user ? r.data.session.user.email || "" : ""; }); },
    signIn: function (email, password) {
      return sb.auth.signInWithPassword({ email: String(email || "").trim().toLowerCase(), password: password || "" }).then(function (r) {
        if (r.error) throw new Error(/invalid/i.test(r.error.message) ? "Wrong email or password." : r.error.message);
        gotSession(); return true;
      });
    },
    signOut: function () { return sb.auth.signOut().then(function () { location.reload(); }); },
    resetPassword: function (email) {
      return sb.auth.resetPasswordForEmail(String(email || "").trim().toLowerCase(), { redirectTo: location.origin + (CFG.portal || "/") })
        .then(function (r) { if (r.error) throw new Error(r.error.message); });
    }
  };
  var ready = sessionPromise().then(load).then(function () { live(); return api; });
  api.ready = ready;
  function sessionPromise() {
    sb.auth.getSession().then(function (r) { if (r.data && r.data.session) gotSession(); });
    return sessionP;
  }
  sb.auth.onAuthStateChange(function (ev) {
    if (ev === "SIGNED_OUT" && me) location.reload();
    // a password-reset e-mail link opened straight into MAX ERP: ask for the new password
    if (ev === "PASSWORD_RECOVERY") setTimeout(function () { location.hash = "#/password/reset"; }, 0);
  });

  var user = {
    id: function () { return Promise.resolve(me ? me.email : ""); },
    name: function () { return me ? (me.name || me.email) : "operator"; },
    setName: function () {}      // the name comes from the account
  };
  window.MAXDB = api;
  window.MAXUSER = user;
  // photo reader (bills, GRNs, week plans): the maxerp-read server function asks Claude
  function b64(blob) {
    return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(String(r.result).split(",")[1] || ""); }; r.onerror = rej; r.readAsDataURL(blob); });
  }
  function sample(prompt, opts) {
    var imgs = (opts && opts.images) || [];
    return Promise.all(imgs.map(function (b) {
      return b64(b).then(function (d) { return { media_type: /^image\/(jpeg|png|gif|webp)$/.test(b.type) ? b.type : "image/jpeg", data: d }; });
    })).then(function (images) {
      return sb.functions.invoke("maxerp-read", { body: { prompt: String(prompt || ""), images: images } });
    }).then(function (r) {
      if (!r.error) return r.data || { text: "" };
      var ctx = r.error.context;
      return (ctx && typeof ctx.json === "function" ? ctx.json().catch(function () { return {}; }) : Promise.resolve({})).then(function (j) {
        var e = new Error((j && j.error) || r.error.message || "Read failed"); e.code = j && j.code; throw e;
      });
    });
  }
  window.claude = { use: function (name) { return ready.then(function () { return name === "db" ? api : name === "user" ? user : name === "sample" ? sample : null; }); } };
})();
