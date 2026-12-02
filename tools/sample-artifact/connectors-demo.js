/* Simulated HRMS and DomeBox Lite for the shareable sample ONLY.
   A sandboxed sample page cannot reach other servers, so this stands in for
   hrms.dynamicengineers.me and task.dynamicengineers.me. It answers in their
   exact formats, with made-up people, and forgets everything on reload.
   Never included in the real ERP. */
(function () {
  "use strict";
  var DEMO_DOMEBOX_URL = "https://script.google.com/macros/s/SAMPLE-DOMEBOX/exec";
  var now = new Date(), y = now.getFullYear(), m0 = now.getMonth();
  function ym(off) { var d = new Date(y, m0 + off, 1); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); }
  var LAST = ym(-1), THIS = ym(0);
  var people = [
    ["E101", "Ananya Ghosh", "HR", "HR Manager", 62000],
    ["E102", "Rahul Banerjee", "Purchase", "Purchase Executive", 34000],
    ["E103", "Sk. Imran", "Stores", "Store Keeper", 21000],
    ["E104", "Priya Mondal", "Accounts", "Accountant", 38000],
    ["E105", "Debasish Paul", "Production", "Production Supervisor", 41000],
    ["E106", "Moumita Saha", "Quality", "QC Inspector", 26000],
    ["E107", "Bikash Dey", "Production", "Winding Operator", 17500],
    ["E108", "Sanjay Kumar", "Dispatch", "Dispatch Assistant", 16500]
  ];
  var H = {
    employees: people.map(function (p, i) { return { emp_code: p[0], name: p[1], email: i === 6 ? "" : p[1].toLowerCase().replace(/[^a-z]+/g, ".").replace(/^\.|\.$/g, "") + "@example.com", department: p[2], designation: p[3], status: "Active" }; }),
    leave: [
      { id: "LV1", emp_code: "E103", type: "CL", from_date: THIS + "-04", to_date: THIS + "-05", days: 2, status: "Approved" },
      { id: "LV2", emp_code: "E105", type: "EL", from_date: THIS + "-11", to_date: THIS + "-13", days: 3, status: "Approved" },
      { id: "LV3", emp_code: "E106", type: "SL", from_date: THIS + "-08", to_date: THIS + "-08", days: 1, status: "Pending" },
      { id: "LV4", emp_code: "E101", type: "CL", from_date: THIS + "-02", to_date: THIS + "-02", days: 1, status: "Approved" }
    ],
    payroll: people.map(function (p) {
      var g = p[4], basic = Math.round(g * 0.6), pf = Math.round(Math.min(basic, 15000) * 0.12), esiOn = g <= 21000;
      var esi = esiOn ? Math.round(g * 0.0075) : 0, pt = g > 40000 ? 200 : g > 25000 ? 150 : g > 15000 ? 130 : 110, tds = g > 50000 ? 2400 : 0;
      var adv = p[0] === "E107" ? 1000 : 0;
      return { emp_code: p[0], month: LAST, gross: g, pf: pf, esi: esi, pt: pt, tds: tds, net: g - pf - esi - pt - tds - adv,
        pf_employer: Math.round(Math.min(basic, 15000) * 0.13), esi_employer: esiOn ? Math.round(g * 0.0325) : 0 };
    })
  };
  var D = {
    users: [
      { name: "Ananya Ghosh", username: "ananya", email: "ananya.ghosh@example.com", role: "Admin", dept: "HR", active: true },
      { name: "Debasish Paul", username: "debasish", email: "debasish.paul@example.com", role: "HOD", dept: "Production", active: true },
      { name: "Rahul Banerjee", username: "rahul", email: "rahul.banerjee@example.com", role: "Doer", dept: "Purchase", manager: "ananya", active: true }
    ],
    leave: [{ username: "ananya", from: THIS + "-02", to: THIS + "-02", reason: "CL", approved: true }],
    tasks: []
  };
  var me = null;
  function hrms(b) {
    if (b.action === "login") {
      if (!b.payload.email || !b.payload.password) return { ok: false, error: "Enter your email and password." };
      return { ok: true, data: { email: b.payload.email, role: "hr", emp_code: "E101", token: "demo-hrms" } };
    }
    if (b.token !== "demo-hrms") return { ok: false, authFailed: true, error: "Please sign in again." };
    if (b.action === "bootstrap") return { ok: true, data: { role: "hr", employees: H.employees, leave: H.leave, payroll: H.payroll, attendance: [] } };
    return { ok: false, error: "Not part of the sample." };
  }
  function domebox(b) {
    if (b.action === "login") {
      if (!b.username || !b.password) return { status: "error", message: "Enter your email and password." };
      me = D.users[0];
      return { status: "success", token: "demo-domebox", user: me, company: "Dynamic Engineers (sample)" };
    }
    if (b.token !== "demo-domebox") return { status: "error", message: "Please sign in again." };
    switch (b.action) {
      case "getUsers": return { status: "success", users: D.users };
      case "getLeave": return { status: "success", leave: D.leave };
      case "setLeave": D.leave.push({ username: b.username, from: b.from, to: b.to, reason: b.reason, approved: true }); return { status: "success", message: "Leave recorded. It will not count against their score." };
      case "importUsers":
        if (!b.password || String(b.password).length < 8) return { status: "error", message: "Give everyone a starting password of at least 8 characters." };
        var res = b.rows.map(function (r) {
          var u = r.email.split("@")[0].replace(/\W/g, "");
          D.users.push({ name: r.name, username: u, email: r.email, role: r.role, dept: r.dept, active: true });
          return { row: r.row, name: r.name, email: r.email, status: "added", username: u };
        });
        return { status: "success", added: res.length, results: res, message: res.length + " of " + b.rows.length + " added." };
      case "createTask":
        var f = b.form || {};
        if (!f.title) return { status: "error", message: "Give the task a title." };
        D.tasks.push(f); return { status: "success", message: "Task assigned.", created: ["T" + D.tasks.length] };
      case "signOut": return { status: "success" };
    }
    return { status: "error", message: "Not part of the sample." };
  }
  window.MAXCONNECT_DEMO = { domeboxUrl: DEMO_DOMEBOX_URL, hrms: hrms, domebox: domebox };
})();
