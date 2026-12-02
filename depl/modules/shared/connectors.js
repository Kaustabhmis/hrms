/* ============================================================================
   MAX ERP — connectors to the systems Dynamic Engineers already runs.

     HRMS        hrms.dynamicengineers.me  (BISCS HRMS Lite, Supabase function "api")
     DomeBox     task.dynamicengineers.me  (DomeBox Lite, Google Apps Script /exec)

   Both are used exactly as their own websites use them, so neither needs any
   change: the same sign-in, the same actions, the same permissions. MAX ERP
   can never do more than the person signed in could do on that site.

   Sessions:
     • Passwords are sent once, to sign in, and never stored.
     • The session token is kept in sessionStorage: it lasts until this browser
       tab closes (or the server expires it — DomeBox after 12 hours).

   Wire formats (taken from each system's own code):
     HRMS     POST text/plain {action, payload, token}  →  {ok, data | error, authFailed}
     DomeBox  POST text/plain {action, token, ...args}  →  {status:"success"|"error", message, ...}
   ========================================================================== */
(function () {
  "use strict";

  var HRMS_DEFAULT = "https://cquczxlfhrrrncbunbhy.supabase.co/functions/v1/api";   // what hrms.dynamicengineers.me uses
  var DOMEBOX_CONFIG_URL = "https://task.dynamicengineers.me/domebox-config.js";   // DomeBox Lite publishes its /exec address here

  function store() { try { return window.sessionStorage; } catch (e) { return null; } }
  function keep(k, v) { var s = store(); if (!s) return; try { if (v == null) s.removeItem(k); else s.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function recall(k) { var s = store(); if (!s) return null; try { return JSON.parse(s.getItem(k) || "null"); } catch (e) { return null; } }
  function cfg(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(k) || "";
      if (v) localStorage.setItem(k, v); else localStorage.removeItem(k);
    } catch (e) {}
    return v;
  }

  /* One POST, with the failures a person can act on told apart. */
  function post(url, body, who) {
    if (!/^https:\/\//.test(url || "")) return Promise.reject(new Error(who + ": set its https:// address first."));
    // the shareable sample swaps in simulated servers (tools/sample-artifact/connectors-demo.js)
    var demo = window.MAXCONNECT_DEMO;
    if (demo) return new Promise(function (res) { setTimeout(function () { res(JSON.parse(JSON.stringify(who === "HRMS" ? demo.hrms(body) : demo.domebox(body)))); }, 250); });
    return fetch(url, { method: "POST", redirect: "follow", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) })
      .catch(function () {
        throw new Error(who + " could not be reached from this page. Either the internet is down, or " + who +
          "’s server does not accept requests from " + location.origin + " (it must allow this address — see README → Connections).");
      })
      .then(function (r) {
        return r.text().then(function (t) {
          try { return JSON.parse(t); }
          catch (e) { throw new Error(who + " answered with something that is not data (HTTP " + r.status + "). Check the address."); }
        });
      });
  }

  /* ------------------------------------------------------------------ HRMS */
  var HRMS = {
    name: "HRMS",
    url: function () { return cfg("maxerp-hrms-url") || HRMS_DEFAULT; },
    setUrl: function (u) { cfg("maxerp-hrms-url", u && u !== HRMS_DEFAULT ? u : ""); },
    session: function () { return recall("maxerp-hrms-session"); },
    call: function (action, payload) {
      var s = HRMS.session();
      return post(HRMS.url(), { action: action, payload: payload || {}, token: s ? s.token : "" }, "HRMS").then(function (j) {
        if (!j.ok) {
          if (j.authFailed) { keep("maxerp-hrms-session", null); throw new Error("HRMS session ended — sign in to HRMS again."); }
          throw new Error("HRMS: " + (j.error || "request refused"));
        }
        return j.data;
      });
    },
    login: function (email, password) {
      keep("maxerp-hrms-session", null);
      return HRMS.call("login", { email: email, password: password, months: true }).then(function (u) {
        if (!u || !u.token) throw new Error("HRMS did not return a session.");
        var s = { token: u.token, email: u.email || email, role: u.role || "", emp_code: u.emp_code || "", at: Date.now() };
        keep("maxerp-hrms-session", s); return s;
      });
    },
    logout: function () { keep("maxerp-hrms-session", null); },
    /* employees, leave, payroll … exactly what the HRMS screens are handed for this account */
    workspace: function () { return HRMS.call("bootstrap", { months: true }); }
  };

  /* --------------------------------------------------------------- DomeBox */
  var DOMEBOX = {
    name: "DomeBox",
    url: function () { return cfg("maxerp-domebox-url"); },
    setUrl: function (u) { cfg("maxerp-domebox-url", u || ""); },
    session: function () { return recall("maxerp-domebox-session"); },
    call: function (action, args) {
      var s = DOMEBOX.session();
      return post(DOMEBOX.url(), Object.assign({}, args || {}, { action: action, token: s ? s.token : "" }), "DomeBox").then(function (j) {
        if (j.status !== "success") {
          var m = j.message || "request refused";
          if (/sign in|signed in|expired|session/i.test(m)) keep("maxerp-domebox-session", null);
          throw new Error("DomeBox: " + m);
        }
        return j;
      });
    },
    login: function (user, password) {
      keep("maxerp-domebox-session", null);
      return DOMEBOX.call("login", { username: user, password: password }).then(function (j) {
        var s = { token: j.token, user: j.user || {}, company: j.company || "", at: Date.now() };
        keep("maxerp-domebox-session", s); return s;
      });
    },
    logout: function () { var s = DOMEBOX.session(); keep("maxerp-domebox-session", null); if (s) DOMEBOX_signOut(s.token); },
    users: function () { return DOMEBOX.call("getUsers").then(function (j) { return j.users || []; }); },
    leave: function () { return DOMEBOX.call("getLeave").then(function (j) { return j.leave || []; }); },
    createTask: function (form) { return DOMEBOX.call("createTask", { form: form }); },
    importUsers: function (rows, password) { return DOMEBOX.call("importUsers", { rows: rows, password: password }); },
    setLeave: function (username, from, to, reason) { return DOMEBOX.call("setLeave", { username: username, from: from, to: to, reason: reason }); },
    /* Read the /exec address DomeBox Lite publishes for its own website. */
    discover: function () {
      if (window.MAXCONNECT_DEMO) return Promise.resolve(window.MAXCONNECT_DEMO.domeboxUrl);
      return new Promise(function (res, rej) {
        var prev = window.DOMEBOX_CONFIG; window.DOMEBOX_CONFIG = undefined;
        var s = document.createElement("script"), t = setTimeout(function () { done(null); }, 10000);
        function done(u) { clearTimeout(t); s.remove(); var got = u; window.DOMEBOX_CONFIG = prev; if (got) res(got); else rej(new Error("Could not read the address from " + DOMEBOX_CONFIG_URL + " — paste it from DomeBox’s Apps Script (Deploy → Manage deployments)."));
        }
        s.onload = function () { var c = window.DOMEBOX_CONFIG; done(c && /^https:\/\/script\.google\.com\//.test(c.apiUrl || "") ? c.apiUrl : null); };
        s.onerror = function () { done(null); };
        s.src = DOMEBOX_CONFIG_URL + "?t=" + Date.now();
        document.head.appendChild(s);
      });
    }
  };
  function DOMEBOX_signOut(token) { post(DOMEBOX.url(), { action: "signOut", token: token }, "DomeBox").catch(function () {}); }

  window.MAXCONNECT = { HRMS: HRMS, DOMEBOX: DOMEBOX, HRMS_DEFAULT: HRMS_DEFAULT, DOMEBOX_CONFIG_URL: DOMEBOX_CONFIG_URL };
})();
