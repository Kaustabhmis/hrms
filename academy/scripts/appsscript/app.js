(function () {
  'use strict';
  var D = window.BISCS_DATA;
  var API_URL = String(window.BISCS_API_URL || '').trim();
  var inGoogle = typeof google !== 'undefined' && google.script && google.script.run;
  var app = document.getElementById('app');
  var token = store('biscs_token') || '';
  var me = null;
  var cleanup = null;   // stops timers when leaving a page
  var viewId = 0;       // ignores answers that arrive after the page changed
  var billing = 'monthly';
  var L = ['A', 'B', 'C', 'D'];

  /* ---------- helpers ---------- */
  function store(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(k);
      if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v);
    } catch (e) { return null; }
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function tex(src, display) {
    if (window.katex) { try { return katex.renderToString(src, { displayMode: display, throwOnError: false, strict: 'ignore' }); } catch (e) { /* show the source */ } }
    return '<code>' + esc(src) + '</code>';
  }
  function math(s) { // escapes text, renders $...$
    return String(s).split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/).map(function (p) {
      if (p.length > 4 && p.slice(0, 2) === '$$') return tex(p.slice(2, -2), true);
      if (p.length > 2 && p.charAt(0) === '$' && p.slice(-1) === '$') return tex(p.slice(1, -1), false);
      return esc(p);
    }).join('');
  }
  function mathIn(el) {
    el.querySelectorAll('code.language-math').forEach(function (c) {
      var s = document.createElement('span');
      var block = c.classList.contains('math-display');
      s.innerHTML = tex(c.textContent, block);
      (block && c.parentNode.tagName === 'PRE' ? c.parentNode : c).replaceWith(s);
    });
  }
  function inr(n) { return '₹' + Number(n).toLocaleString('en-IN'); }
  function day(ms) { return ms ? new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : ''; }
  function clock(sec) {
    sec = Math.max(0, Math.floor(sec));
    var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return (h ? h + ':' : '') + p(m) + ':' + p(s);
  }
  function exam(slug) { return D.exams.filter(function (e) { return e.slug === slug; })[0]; }
  function cat(slug) { return D.categories.filter(function (c) { return c.slug === slug; })[0] || {}; }
  function test(slug) { return D.tests.filter(function (t) { return t.slug === slug; })[0]; }
  function chaptersOf(ex, sub) { return D.chapters.filter(function (c) { return c.exam === ex && (!sub || c.subject === sub); }); }
  function negative(n) { return n ? '−' + n + ' per wrong answer' : 'No negative marking'; }
  function planName(t, b) { return t === 'premium_300' ? 'Premium Plan (' + (b || '') + ')' : t === 'study_100' ? 'Study Plan (' + (b || '') + ')' : 'Free'; }
  function link(href, text, cls) { return '<a href="' + esc(href) + '"' + (cls ? ' class="' + cls + '"' : '') + '>' + text + '</a>'; }
  function $(id) { return document.getElementById(id); }

  /* ---------- server ---------- */
  function call(action, data) {
    var req = Object.assign({ action: action, token: token }, data || {});
    var send;
    if (inGoogle) {
      send = new Promise(function (ok, no) { google.script.run.withSuccessHandler(ok).withFailureHandler(no).api(req); }).then(JSON.parse);
    } else if (API_URL) {
      // text/plain avoids a CORS preflight, which Apps Script cannot answer.
      send = fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(req) }).then(function (r) { return r.json(); });
    } else {
      return Promise.reject(new Error('The academy server is not connected yet. Add your Apps Script web app URL at the top of index.html.'));
    }
    return send.catch(function () { throw new Error('Could not reach the academy server. Check your connection and try again.'); }).then(function (r) {
      if (r.ok) { r.data = r.data || {}; r.data._now = r.now; return r.data; }
      if (r.code === 'signin') { token = ''; me = null; store('biscs_token', null); nav(); }
      var e = new Error(r.error); e.code = r.code; throw e;
    });
  }
  function loadMe(force) {
    if (!token) return Promise.resolve(null);
    if (me && !force) return Promise.resolve(me);
    return call('me').then(function (m) { me = m; nav(); return m; });
  }

  /* ---------- router ---------- */
  function go(h) { if (location.hash === h) route(); else location.hash = h; }
  function needLogin() { store('biscs_next', location.hash); go('#/login'); }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href^="#/"]');
    if (a && !e.ctrlKey && !e.metaKey) { e.preventDefault(); go(a.getAttribute('href')); }
  });
  window.addEventListener('hashchange', route);

  function show(html) { app.innerHTML = html; }
  function loading() { show('<div class="wrap page"><div class="spin" role="status" aria-label="Loading"></div></div>'); }
  function problem(err) {
    show('<div class="wrap narrow page center"><h1>That did not work</h1><p class="alert" role="alert">' + esc(err.message) + '</p><p><button class="btn" id="again">Try again</button></p></div>');
    $('again').onclick = route;
  }
  function route() {
    if (cleanup) { cleanup(); cleanup = null; }
    viewId++;
    var p = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
    var anchor = p[0] === 'explore' || p[0] === 'pricing' ? p[0] : '';
    var pages = { exam: examPage, notes: notesPage, mocks: mocksPage, mock: mockPage, test: testPage, report: reportPage, dashboard: dashboardPage, login: loginPage, subscribe: subscribePage };
    (Object.prototype.hasOwnProperty.call(pages, p[0]) ? pages[p[0]] : homePage).apply(null, p.slice(1));
    if (anchor && $(anchor)) $(anchor).scrollIntoView(); else window.scrollTo(0, 0);
  }
  function nav() {
    $('nav').innerHTML = link('#/explore', 'Exams') + link('#/mocks', 'Mock tests') + link('#/pricing', 'Pricing') +
      (token ? link('#/dashboard', 'Dashboard') : link('#/login', 'Sign in'));
  }
  /** Runs fn with the server answer only if the visitor is still on this page. */
  function during(promise, fn, bad) {
    var id = viewId;
    promise.then(function (r) { if (id === viewId) fn(r); }).catch(function (e) {
      if (id !== viewId) return;
      if (e.code === 'signin') needLogin(); else (bad || problem)(e);
    });
  }

  /* ---------- home ---------- */
  function homePage() {
    var subjects = {};
    D.exams.forEach(function (e) { e.subjects.forEach(function (s) { subjects[s.name] = 1; }); });
    var letters = 'BISCS Academy'.split('').map(function (c, i) { return '<i class="' + (i > 5 ? 'c' : '') + '" style="animation-delay:' + (0.2 + i * 0.15) + 's">' + (c === ' ' ? '&nbsp;' : c) + '</i>'; }).join('');
    show('<section class="hero"><div id="space" aria-hidden="true"></div><div class="wrap"><div><p class="brand" aria-label="BISCS Academy"><span aria-hidden="true">' + letters + '</span></p>' +
      '<div class="late"><h1>Study for your board or exam, then prove it in a timed mock</h1><p>Revision notes, solved examples and practice quizzes for Indian boards and competitive exams, with NTA-style online tests and instant Report Cards. New chapters are added regularly.</p>' +
      '<div class="row">' + link('#/explore', 'Find your exam', 'btn') + link('#/mock/' + D.sample, 'Take the free mock test', 'btn glass') + '</div></div></div>' +
      '<div class="scene late" aria-hidden="true"><div class="float"><div class="panel" style="left:4%;top:8%;width:62%;transform:translateZ(-60px) rotateY(12deg)"><small>MOCK TEST</small><h3>Question 12 of 15</h3><div class="bars">' + new Array(12).join('<b></b>') + new Array(5).join('<b class="x"></b>') + '</div></div>' +
      '<div class="panel" style="right:0;top:36%;width:54%;transform:translateZ(30px) rotateY(-14deg)"><small>REPORT CARD</small><h3>Strong: Electrostatics</h3><div class="small">Revise: Current Electricity</div></div>' +
      '<div class="panel dark" style="left:14%;bottom:6%;width:68%;transform:translateZ(100px)"><small>CBSE PHYSICS, CHAPTER 1</small><h3>Electric Charges and Fields</h3><div class="small">Notes, 5 solved examples, 10-question quiz</div></div></div></div></div></section>' +
      '<section class="band white" id="explore"><div class="wrap"><h2>Find your exam</h2><p class="muted">Search ' + D.exams.length + ' exams and ' + Object.keys(subjects).length + ' subjects.</p>' +
      '<label class="small" for="q">Exam, board or subject</label><input id="q" type="search" placeholder="Try NEET, SSC or Physics" autocomplete="off"><div class="tabs" id="tabs" style="margin-top:16px"></div><p class="small muted" id="count" role="status"></p><div class="grid g3" id="exams"></div></div></section>' +
      '<section class="band" id="pricing"><div class="wrap"><div class="center"><h2>Pricing</h2><p class="muted">Start free. Cancel any time from your dashboard.</p><div class="tabs" id="bill" style="justify-content:center"></div></div><div class="grid g3" id="plans"></div></div></section>');
    var tab = '';
    function drawExams() {
      var q = $('q').value.trim().toLowerCase();
      $('tabs').innerHTML = [{ slug: '', name: 'All' }].concat(D.categories).map(function (c) {
        return '<button type="button" data-c="' + c.slug + '" aria-pressed="' + (c.slug === tab) + '">' + esc(c.name) + ' (' + D.exams.filter(function (e) { return !c.slug || e.category === c.slug; }).length + ')</button>';
      }).join('');
      var list = D.exams.filter(function (e) {
        return (!tab || e.category === tab) && (!q || (e.name + ' ' + e.fullName + ' ' + e.subjects.map(function (s) { return s.name; }).join(' ')).toLowerCase().indexOf(q) >= 0);
      });
      $('count').textContent = list.length ? 'Showing ' + list.length + (list.length === 1 ? ' exam' : ' exams') : 'Nothing matches. Try a shorter word or another category.';
      $('exams').innerHTML = list.map(function (e) {
        var n = chaptersOf(e.slug).length, t = D.tests.filter(function (x) { return x.exam === e.slug; }).length;
        return '<a class="card" href="#/exam/' + e.slug + '"><h3>' + esc(e.name) + '</h3><p class="small muted" style="flex:1">' + esc(e.fullName) + '</p><div class="row">' +
          (n ? '<span class="pill">' + n + (n === 1 ? ' chapter' : ' chapters') + '</span>' : '') + (t ? '<span class="pill g">' + t + (t === 1 ? ' mock test' : ' mock tests') + '</span>' : '') + (!n && !t ? '<span class="pill s">Coming soon</span>' : '') + '</div></a>';
      }).join('');
    }
    $('q').oninput = drawExams;
    $('tabs').onclick = function (e) { var b = e.target.closest('button'); if (b) { tab = b.dataset.c; drawExams(); } };
    drawExams();
    drawPlans();
    cleanup = space($('space'));
  }
  function drawPlans() {
    var y = billing === 'yearly', P = D.prices;
    $('bill').innerHTML = ['monthly', 'yearly'].map(function (b) { return '<button type="button" data-b="' + b + '" aria-pressed="' + (b === billing) + '">' + (b === 'yearly' ? 'Yearly (save about 30%)' : 'Monthly') + '</button>'; }).join('');
    $('bill').onclick = function (e) { var b = e.target.closest('button'); if (b) { billing = b.dataset.b; drawPlans(); } };
    function plan(name, price, items, href, cta, best) {
      return '<div class="card plan' + (best ? ' best' : '') + '"><h3>' + name + '</h3><p class="price">' + inr(price) + ' <small>' + (price ? (y ? 'a year' : 'a month') : 'forever') + '</small></p><ul>' + items.map(function (i) { return '<li>' + i + '</li>'; }).join('') + '</ul>' + link(href, cta, 'btn ' + (best ? 'gold' : price ? '' : 'alt')) + '</div>';
    }
    $('plans').innerHTML = plan('Free', 0, ['Chapters 1 and 2 of every published subject', 'One timed sample mock test', 'Practice quizzes on free chapters'], '#/login', 'Create a free account') +
      plan('Study Plan', P.study_100[billing], ['Every published chapter', 'Formulas and solved examples', 'All chapter quizzes', 'Mock tests not included'], '#/subscribe/study_100/' + billing, 'Choose Study Plan') +
      plan('Premium Plan', P.premium_300[billing], ['Everything in the Study Plan', y ? '60 timed mock tests a year' : '5 timed mock tests a month', 'Instant results with topic analysis', 'Printable Report Cards'], '#/subscribe/premium_300/' + billing, 'Choose Premium', true);
  }

  /* ---------- exams and notes ---------- */
  function examPage(slug) {
    var e = exam(slug);
    if (!e) return homePage();
    var tests = D.tests.filter(function (t) { return t.exam === slug; });
    var withNotes = e.subjects.filter(function (s) { return chaptersOf(slug, s.slug).length; });
    var later = e.subjects.filter(function (s) { return !chaptersOf(slug, s.slug).length; });
    show('<div class="wrap page"><div class="crumbs">' + link('#/explore', 'Exams') + ' / ' + esc(cat(e.category).name) + '</div><h1>' + esc(e.name) + '</h1><p class="muted">' + esc(e.fullName) + '</p><p>' + esc(e.description) + '</p>' +
      withNotes.map(function (s) {
        return '<h2 style="margin-top:32px">' + esc(s.name) + '</h2><div class="grid g2" style="margin-top:14px">' + chaptersOf(slug, s.slug).map(function (c) {
          return '<a class="card" href="#/notes/' + c.key + '"><div class="row between"><span class="small muted">Chapter ' + c.number + '</span><span class="pill ' + (c.access === 'free' ? 'g">Free' : 'a">Study Plan') + '</span></div><h3 style="margin-top:8px">' + esc(c.title) + '</h3></a>';
        }).join('') + '</div>';
      }).join('') +
      (tests.length ? '<h2 style="margin-top:32px">Mock tests</h2><div class="grid g2" style="margin-top:14px">' + tests.map(testCard).join('') + '</div>' : '') +
      (later.length ? '<div class="card" style="margin-top:32px"><h3>Notes in preparation</h3><p class="muted">' + later.map(function (s) { return esc(s.name); }).join(', ') + '</p></div>' : '') + '</div>');
  }
  function notesPage(ex, sub, ch) {
    var key = [ex, sub, ch].join('/');
    var c = D.chapters.filter(function (x) { return x.key === key; })[0];
    if (!c) return homePage();
    loading();
    during(call('chapter', { key: key }), function (r) {
      show('<article class="wrap narrow page"><div class="crumbs">' + link('#/exam/' + ex, esc(exam(ex).name)) + ' / ' + esc(c.subjectName) + '</div><h1>' + esc(c.title) + '</h1><p class="small muted">Chapter ' + c.number + ', updated ' + esc(c.updated) + '</p><div class="notes' + (r.locked ? ' fade' : '') + '" id="notes">' + r.html + '</div>' +
        (r.locked ? '<div class="card center"><h2>Read the full chapter</h2><p class="muted">This was a preview. A plan opens every chapter, formula sheet, solved example and quiz.</p><div class="row" style="justify-content:center">' + link('#/subscribe/study_100/monthly', 'Study Plan, ' + inr(D.prices.study_100.monthly) + ' a month', 'btn') + link('#/subscribe/premium_300/monthly', 'Premium with mock tests, ' + inr(D.prices.premium_300.monthly), 'btn gold') + '</div>' + (token ? '' : '<p class="small">Already subscribed? ' + link('#/login', 'Sign in') + '</p>') + '</div>' : '<div class="card" id="quiz" style="margin-top:36px"></div>') + '</article>');
      mathIn($('notes'));
      if (!token) store('biscs_next', location.hash);
      if (r.quiz.length) quiz($('quiz'), r.quiz);
    });
  }
  function quiz(box, qs) {
    var i = 0, score = 0;
    function ask() {
      var q = qs[i];
      box.innerHTML = '<div class="row between"><h2>Practice quiz</h2><span class="small muted">' + (i + 1) + ' of ' + qs.length + '</span></div><p><strong>' + math(q.question) + '</strong></p>' +
        q.options.map(function (o, n) { return '<button type="button" class="opt" data-n="' + n + '"><b>' + L[n] + '</b><span>' + math(o) + '</span></button>'; }).join('') + '<div id="why" role="status"></div>';
      box.onclick = function (e) {
        var b = e.target.closest('.opt');
        if (!b || b.disabled) return;
        var n = +b.dataset.n, right = n === q.correctIndex;
        if (right) score++;
        box.querySelectorAll('.opt').forEach(function (x, k) { x.disabled = true; if (k === q.correctIndex) x.classList.add('yes'); else if (k === n) x.classList.add('no'); });
        $('why').innerHTML = '<div class="alert ' + (right ? 'g' : '') + '"><strong>' + (right ? 'Correct.' : 'Not quite. The answer is ' + L[q.correctIndex] + '.') + '</strong> ' + math(q.explanation) + '</div><p><button type="button" class="btn" id="next">' + (i + 1 < qs.length ? 'Next question' : 'See my score') + '</button></p>';
        $('next').onclick = function (ev) { ev.stopPropagation(); i++; if (i < qs.length) ask(); else done(); };
      };
    }
    function done() {
      box.onclick = null;
      box.innerHTML = '<div class="center"><h2>You scored ' + score + ' out of ' + qs.length + '</h2><p class="muted">' + (score >= qs.length * 0.7 ? 'Good work. Try a timed mock test next.' : 'Read the notes once more, then try again.') + '</p><button type="button" class="btn" id="redo">Start again</button></div>';
      $('redo').onclick = function () { i = 0; score = 0; ask(); };
    }
    ask();
  }

  /* ---------- mock tests ---------- */
  function testCard(t) {
    return '<a class="card" href="#/mock/' + t.slug + '"><div class="row between"><span class="small muted">' + esc(t.examName) + '</span><span class="pill ' + (t.isSample ? 'g">Free sample' : 'a">Premium') + '</span></div><h3 style="margin:8px 0">' + esc(t.title) + '</h3><p class="small muted">' + t.count + ' questions, ' + t.minutes + ' minutes. ' + negative(t.negative) + '.</p></a>';
  }
  function mocksPage() {
    show('<div class="wrap page"><h1>Timed mock tests</h1><p class="muted">Multiple-choice tests with a strict countdown, a question palette and an instant Report Card.</p><div class="grid g2" style="margin-top:24px">' + D.tests.slice().sort(function (a, b) { return b.isSample - a.isSample; }).map(testCard).join('') + '</div></div>');
  }
  function mockPage(slug) {
    var t = test(slug);
    if (!t) return mocksPage();
    function draw(m) {
      var open = m && m.attempts.filter(function (a) { return a.slug === slug && a.status === 'in_progress' && a.expiresAt > m._now; })[0];
      var free = t.isSample && !(m && m.sampleUsed), box;
      if (open) box = '<p>You have this test open, and the timer is still running.</p>' + link('#/test/' + open.id, 'Resume test', 'btn');
      else if (!m) box = '<p>Sign in so your answers and Report Card are saved.</p><button class="btn" id="signin">Sign in to start</button>';
      else if (free || (m.tier === 'premium_300' && m.credits > 0)) box = '<p>' + (free ? 'This is your free sample test.' : 'This uses 1 of your ' + m.credits + ' remaining mock tests.') + '</p><button class="btn green" id="start">Start test</button><div id="msg" role="alert"></div>';
      else if (m.tier === 'premium_300') box = '<p>You have used all your mock tests for this billing cycle. They refill with your next payment.</p>';
      else box = '<p>' + (t.isSample ? 'You have already used your free sample.' : 'This test is part of the Premium Plan.') + '</p>' + link('#/subscribe/premium_300/monthly', 'Go Premium, ' + inr(D.prices.premium_300.monthly) + ' a month', 'btn gold');
      show('<div class="wrap narrow page stack"><div class="crumbs">' + link('#/mocks', 'Mock tests') + '</div><h1>' + esc(t.title) + '</h1><p class="muted">' + esc(t.description) + '</p><div class="grid g3"><div class="stat">Time<b>' + t.minutes + ' min</b></div><div class="stat">Questions<b>' + t.count + '</b></div><div class="stat">Marks<b>+' + t.marks + ' / ' + (t.negative ? '−' + t.negative : '0') + '</b></div></div>' +
        '<div class="card"><h3>Before you start</h3><ul><li>The timer cannot be paused, and refreshing the page does not reset it.</li><li>At 00:00 the test is submitted for you.</li><li>You can change answers until you submit.</li></ul></div><div class="card">' + box + '</div></div>');
      if ($('signin')) $('signin').onclick = needLogin;
      if ($('start')) $('start').onclick = function () {
        var b = this; b.disabled = true; b.textContent = 'Starting…';
        during(call('startTest', { slug: slug }), function (r) { me = null; go('#/test/' + r.attemptId); }, function (e) { b.disabled = false; b.textContent = 'Start test'; $('msg').innerHTML = '<p class="alert">' + esc(e.message) + '</p>'; });
      };
    }
    if (!token) return draw(null);
    loading();
    during(loadMe(true), draw);
  }

  /* ---------- exam runner ---------- */
  function testPage(id) {
    if (!token) return needLogin();
    loading();
    during(call('getAttempt', { attemptId: id }), function (t) {
      if (t.completed) return location.replace('#/report/' + id);
      runner(id, t);
    });
  }
  function runner(id, t) {
    var A = t.answers, cur = 0, over = false, saving = false, again = false;
    var skew = t._now - Date.now(), shownAt = Date.now();
    var box = document.createElement('div');
    box.id = 'cbt';
    box.innerHTML = '<div class="bar"><div><strong>' + esc(t.title) + '</strong><div class="small muted">' + esc(t.student) + '</div></div><div id="clock" role="timer"></div></div><div class="body"><div class="card" id="qbox"></div><aside class="card"><h3>Questions</h3><div class="key" id="key"></div><div class="pal" id="pal"></div><p class="small muted" id="saved" role="status"></p><button type="button" class="btn red wide" id="submit">Submit test</button></aside></div>';
    show('');
    document.body.appendChild(box);
    function left() { return Math.ceil((t.expiresAt - Date.now() - skew) / 1000); }
    function count() { var now = Date.now(); A[cur].t += Math.round((now - shownAt) / 1000); shownAt = now; }
    function kind(a) { return a.m ? (a.s !== null ? 'mk am' : 'mk') : a.s !== null ? 'an' : a.v ? 'na' : ''; }
    function totals() {
      var n = { an: 0, na: 0, mk: 0, nv: 0 };
      A.forEach(function (a) { if (a.s !== null) n.an++; else if (a.v && !a.m) n.na++; if (a.m) n.mk++; if (!a.v && !a.m) n.nv++; });
      return n;
    }
    function palette() {
      var n = totals();
      $('key').innerHTML = '<span><i style="background:#047857"></i>Answered ' + n.an + '</span><span><i style="background:#e11d48"></i>Not answered ' + n.na + '</span><span><i style="background:#6d28d9"></i>Marked ' + n.mk + '</span><span><i style="background:#cbd5e1"></i>Not visited ' + n.nv + '</span>';
      $('pal').innerHTML = A.map(function (a, i) { return '<button type="button" data-i="' + i + '" class="' + kind(a) + (i === cur ? ' cur' : '') + '" aria-label="Question ' + (i + 1) + '">' + (i + 1) + '</button>'; }).join('');
    }
    function draw() {
      var q = t.questions[cur], a = A[cur];
      a.v = true;
      $('qbox').innerHTML = '<div class="row between"><strong>Question ' + (cur + 1) + ' of ' + A.length + '</strong><span class="pill">' + esc(q.topic) + '</span></div><p style="font-size:1.12rem">' + math(q.question) + '</p><div role="radiogroup" aria-label="Options">' +
        q.options.map(function (o, n) { return '<button type="button" role="radio" aria-checked="' + (a.s === n) + '" class="opt' + (a.s === n ? ' on' : '') + '" data-n="' + n + '"><b>' + L[n] + '</b><span>' + math(o) + '</span></button>'; }).join('') +
        '</div><div class="row" style="margin-top:20px"><button type="button" class="btn green" data-do="next">Save &amp; Next</button><button type="button" class="btn violet" data-do="mark">Mark for Review &amp; Next</button><button type="button" class="btn alt" data-do="clear">Clear Response</button></div>';
      palette();
    }
    function save() {
      if (over) return;
      if (saving) { again = true; return; }
      saving = true;
      $('saved').textContent = 'Saving…';
      call('saveAnswers', { attemptId: id, answers: A }).then(function () { if (!over) $('saved').textContent = 'All answers saved'; }, function (e) {
        if (over) return;
        if (e.code === 'timeover') return submit();
        $('saved').textContent = 'Not saved yet. Your answers are kept here and sent again on your next click.';
      }).then(function () { saving = false; if (again) { again = false; save(); } });
    }
    function move(i) { count(); cur = i; draw(); }
    $('qbox').onclick = function (e) {
      var o = e.target.closest('.opt'), b = e.target.closest('[data-do]');
      if (o) { A[cur].s = +o.dataset.n; draw(); }
      if (!b) return;
      if (b.dataset.do === 'clear') A[cur].s = null;
      if (b.dataset.do === 'mark') A[cur].m = true;
      if (b.dataset.do === 'next') A[cur].m = false;
      if (b.dataset.do === 'clear') { count(); draw(); } else move(cur + 1 < A.length ? cur + 1 : cur);
      save();
    };
    $('pal').onclick = function (e) { var b = e.target.closest('button'); if (b) move(+b.dataset.i); };
    $('submit').onclick = function () {
      var n = totals(), m = document.createElement('div');
      m.className = 'modal';
      m.innerHTML = '<div class="card" role="dialog" aria-modal="true" aria-labelledby="mt"><h2 id="mt">Submit this test?</h2><p>' + n.an + ' answered, ' + (A.length - n.an) + ' without an answer. You cannot change answers after this.</p><div class="row"><button type="button" class="btn red" id="yes">Submit test</button><button type="button" class="btn alt" id="no">Keep going</button></div></div>';
      box.appendChild(m);
      $('no').onclick = function () { m.remove(); };
      $('yes').onclick = function () { m.remove(); submit(); };
      $('no').focus();
    };
    function submit() {
      if (over) return;
      count();
      over = true;
      clearInterval(timer);
      var m = document.createElement('div');
      m.className = 'modal';
      m.innerHTML = '<div class="card center" role="alert"><h2>Submitting your test</h2><p id="sm">Preparing your Report Card…</p></div>';
      box.appendChild(m);
      (function send() {
        call('submitTest', { attemptId: id, answers: A }).then(function () { me = null; location.replace('#/report/' + id); }, function (e) {
          $('sm').innerHTML = esc(e.message) + '<br><br><button type="button" class="btn" id="resend">Submit again</button>';
          $('resend').onclick = function () { $('sm').textContent = 'Trying again…'; send(); };
        });
      })();
    }
    function tick() { var s = left(); $('clock').textContent = clock(s); $('clock').className = s <= 300 ? 'hot' : ''; if (s <= 0) submit(); }
    function warn(e) { if (!over) { e.preventDefault(); e.returnValue = ''; } }
    window.addEventListener('beforeunload', warn);
    var timer = setInterval(tick, 500);
    cleanup = function () { if (!over) { count(); save(); over = true; } clearInterval(timer); window.removeEventListener('beforeunload', warn); box.remove(); };
    draw();
    tick();
  }

  /* ---------- report card ---------- */
  function reportPage(id) {
    if (!token) return needLogin();
    loading();
    during(call('report', { attemptId: id }), function (r) {
      if (r.inProgress) return location.replace('#/test/' + id);
      function band(t) { return t.pct >= 70 ? 'st' : t.pct >= 50 ? 'mo' : 'we'; }
      function revise(t) { return link(t.link || '#/exam/' + r.examSlug, 'Revise', 'noprint'); }
      var strong = r.topics.filter(function (t) { return band(t) === 'st'; }), weak = r.topics.filter(function (t) { return band(t) === 'we'; });
      show('<div class="wrap page stack" style="max-width:900px"><div class="row between noprint">' + link('#/dashboard', 'Back to dashboard') + '<button class="btn" id="print">Download Report Card (PDF)</button></div>' +
        '<div class="card"><div class="row between"><div><strong style="color:#4338ca">BISCS Academy</strong><h1 style="font-size:1.8rem">Student Report Card</h1></div><div class="small"><strong>' + esc(r.student) + '</strong><br>' + esc(r.examName) + '<br>' + esc(r.title) + '<br>' + day(r.completedAt) + '</div></div>' +
        '<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(130px,1fr));margin-top:20px"><div class="stat">Score<b>' + r.score + ' / ' + r.max + '</b></div><div class="stat">Percentage<b>' + (Math.round(Math.max(0, r.score) / r.max * 1000) / 10) + '%</b></div><div class="stat">Accuracy<b>' + r.accuracy + '%</b></div><div class="stat">Time taken<b>' + clock(r.timeTaken) + '</b></div></div>' +
        '<p>' + r.correct + ' correct, ' + r.wrong + ' wrong, ' + r.skipped + ' skipped. Marking: +' + r.marks + ' correct, ' + (r.negative ? '−' + r.negative + ' wrong' : 'no negative marking') + '.</p></div>' +
        '<div class="card"><h2>Topic performance</h2>' + r.topics.map(function (t) { return '<div style="margin-top:14px"><div class="row between small"><strong>' + esc(t.topic) + '</strong><span>' + t.correct + ' of ' + t.total + ' correct (' + t.pct + '%)</span></div><div class="meter"><i class="' + band(t) + '" style="width:' + t.pct + '%"></i></div></div>'; }).join('') +
        '<div class="grid g2" style="margin-top:20px"><div class="alert g"><strong>Strong topics</strong><br>' + (strong.map(function (t) { return esc(t.topic); }).join('<br>') || 'None at 70% or above yet.') + '</div><div class="alert"><strong>Weak topics (needs revision)</strong><br>' + (weak.map(function (t) { return esc(t.topic) + ' ' + revise(t); }).join('<br>') || 'None below 50%.') + '</div></div></div>' +
        '<h2>Answers and explanations</h2>' + r.questions.map(function (q, i) {
          var state = q.chosen === null ? ['s', 'Skipped'] : q.chosen === q.correct ? ['g', 'Correct'] : ['a', 'Wrong'];
          return '<div class="card"><div class="row between small"><strong>Question ' + (i + 1) + ', ' + esc(q.topic) + '</strong><span><span class="pill ' + state[0] + '">' + state[1] + '</span> ' + clock(q.time) + '</span></div><p>' + math(q.question) + '</p><ol type="A">' + q.options.map(function (o, n) {
            return '<li>' + (n === q.correct ? '<strong>' + math(o) + ' (correct answer)</strong>' : math(o)) + (n === q.chosen && n !== q.correct ? ' <em>(your answer)</em>' : '') + '</li>';
          }).join('') + '</ol><p class="alert i"><strong>Explanation:</strong> ' + math(q.explanation) + '</p></div>';
        }).join('') + '</div>');
      $('print').onclick = function () { window.print(); };
    });
  }

  /* ---------- account ---------- */
  function loginPage() {
    if (token) return go('#/dashboard');
    var email = '', name = '', target = '';
    function first(msg) {
      show('<div class="wrap page" style="max-width:480px"><h1>Sign in or join free</h1><p class="muted">We email you a 6-digit code. There is no password to remember.</p><form class="card" id="f"><label class="field"><span>Email</span><input name="email" type="email" required autocomplete="email" value="' + esc(email) + '"></label><label class="field"><span>Your name, for Report Cards</span><input name="name" autocomplete="name" maxlength="80" value="' + esc(name) + '"></label><label class="field"><span>Target exam (optional)</span><select name="target"><option value="">Choose later</option>' + D.exams.map(function (e) { return '<option value="' + e.slug + '">' + esc(e.name) + '</option>'; }).join('') + '</select></label><div role="alert">' + (msg ? '<p class="alert">' + esc(msg) + '</p>' : '') + '</div><button class="btn wide">Email me a code</button></form></div>');
      $('f').onsubmit = function (e) {
        e.preventDefault();
        // form.name and form.target are built-in properties, so read the fields through elements.
        email = this.elements.email.value; name = this.elements.name.value; target = this.elements.target.value;
        this.querySelector('button').disabled = true;
        during(call('requestCode', { email: email }), function () { second(); }, function (er) { first(er.message); });
      };
    }
    function second(msg) {
      show('<div class="wrap page" style="max-width:480px"><h1>Enter your code</h1><p class="muted">Sent to ' + esc(email) + '. Check spam if you cannot see it.</p><form class="card" id="f"><label class="field"><span>6-digit code</span><input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label><div role="alert">' + (msg ? '<p class="alert">' + esc(msg) + '</p>' : '') + '</div><button class="btn wide">Sign in</button></form><p class="center"><button class="btn alt" id="back">Use another email</button></p></div>');
      $('f').elements.code.focus();
      $('back').onclick = function () { first(); };
      $('f').onsubmit = function (e) {
        e.preventDefault();
        this.querySelector('button').disabled = true;
        during(call('verifyCode', { email: email, code: this.elements.code.value, name: name, targetExam: target }), function (r) {
          token = r.token; me = r.me; store('biscs_token', token); nav();
          var next = store('biscs_next'); store('biscs_next', null);
          go(next && next.indexOf('#/') === 0 && next !== '#/login' ? next : '#/dashboard');
        }, function (er) { second(er.message); });
      };
    }
    first();
  }
  function dashboardPage() {
    if (!token) return needLogin();
    loading();
    during(loadMe(true), function (m) {
      var open = m.attempts.filter(function (a) { return a.status === 'in_progress' && a.expiresAt > m._now; });
      var done = m.attempts.filter(function (a) { return a.status === 'completed' || a.expiresAt <= m._now; });
      var premium = m.tier === 'premium_300';
      show('<div class="wrap page stack"><div class="row between"><h1>' + (m.name ? 'Hello, ' + esc(m.name) : 'Your dashboard') + '</h1><button class="btn alt" id="out">Sign out</button></div>' +
        open.map(function (a) { return '<p class="alert w">' + esc(a.title) + ' is still running. ' + link('#/test/' + a.id, 'Resume test') + '</p>'; }).join('') +
        '<div class="grid g2"><div class="card"><p class="small muted">Your plan</p><h2>' + planName(m.tier, m.billing) + '</h2>' +
        (m.tier !== 'free' ? '<p>Paid until ' + day(m.periodEnd) + '</p><button class="btn alt" id="cancel">Cancel plan</button>' : (m.status === 'past_due' ? '<p class="alert w">Your last payment did not go through. Update it from the Razorpay email.</p>' : '<p class="muted">Chapters 1 and 2 of each subject, and one sample test.</p>') + '<div class="row">' + link('#/pricing', 'See plans', 'btn') + (m.hasSubscription ? '<button class="btn alt" id="sync">I have paid, check now</button>' : '') + '</div>') + '<div id="pm" role="status"></div></div>' +
        '<div class="card"><p class="small muted">Mock tests</p>' + (premium ? '<h2>' + m.credits + ' / ' + m.quota + ' tests left this ' + (m.billing === 'yearly' ? 'year' : 'month') + '</h2><div class="meter" style="margin:14px 0"><i style="width:' + (m.quota ? m.credits / m.quota * 100 : 0) + '%"></i></div>' + link('#/mocks', 'Choose a test', 'btn') : '<h2>' + (m.sampleUsed ? 'Free sample used' : '1 free sample test') + '</h2><p class="muted">Premium includes 5 tests a month.</p>' + (m.sampleUsed ? link('#/subscribe/premium_300/monthly', 'Go Premium', 'btn gold') : link('#/mock/' + D.sample, 'Take the sample', 'btn'))) + '</div></div>' +
        '<h2>Report Cards</h2>' + (done.length ? '<div class="notes"><div class="tbl"><table><thead><tr><th>Test</th><th>Date</th><th>Score</th><th>Accuracy</th><th></th></tr></thead><tbody>' + done.map(function (a) {
          var c = a.status === 'completed';
          return '<tr><td><strong>' + esc(a.title) + '</strong></td><td>' + day(a.completedAt || a.expiresAt) + '</td><td>' + (c ? a.score + ' / ' + a.maxScore : 'Time over') + '</td><td>' + (c ? a.accuracy + '%' : '') + '</td><td>' + link('#/report/' + a.id, 'Open') + '</td></tr>';
        }).join('') + '</tbody></table></div></div>' : '<p class="card muted">Your Report Cards appear here after your first test.</p>') +
        '<form class="card" id="prof"><h3>Profile</h3><p class="small muted">' + esc(m.email) + '</p><div class="grid g2"><label class="field"><span>Name on Report Cards</span><input name="name" maxlength="80" value="' + esc(m.name) + '"></label><label class="field"><span>Target exam</span><select name="target"><option value="">Not chosen</option>' + D.exams.map(function (e) { return '<option value="' + e.slug + '"' + (e.slug === m.targetExam ? ' selected' : '') + '>' + esc(e.name) + '</option>'; }).join('') + '</select></label></div><button class="btn alt">Save profile</button> <span id="ps" role="status"></span></form></div>');
      $('out').onclick = function () { token = ''; me = null; store('biscs_token', null); nav(); go('#/'); };
      $('prof').onsubmit = function (e) {
        e.preventDefault();
        during(call('saveProfile', { name: this.elements.name.value, targetExam: this.elements.target.value }), function () { $('ps').textContent = 'Saved'; }, function (er) { $('ps').textContent = er.message; });
      };
      if ($('sync')) $('sync').onclick = function () { checkPayment($('sync'), $('pm')); };
      if ($('cancel')) $('cancel').onclick = function () {
        $('pm').innerHTML = '<p>Your plan stays open until ' + day(m.periodEnd) + ' and will not renew.</p><button class="btn red" id="sure">Yes, cancel my plan</button>';
        $('sure').onclick = function () { this.disabled = true; during(call('cancelPlan'), function (r) { $('pm').innerHTML = '<p class="alert g">Cancelled. You keep access until ' + day(r.until) + '.</p>'; $('cancel').remove(); }, function (er) { $('pm').innerHTML = '<p class="alert">' + esc(er.message) + '</p>'; }); };
      };
    });
  }
  function checkPayment(btn, out) {
    btn.disabled = true;
    out.innerHTML = '<p>Checking with Razorpay…</p>';
    during(call('syncPayment'), function (m) {
      btn.disabled = false; me = m;
      if (m.tier !== 'free') go('#/dashboard'); else out.innerHTML = '<p class="alert w">Razorpay has not confirmed the payment yet. It can take a minute. Then check again.</p>';
    }, function (e) { btn.disabled = false; out.innerHTML = '<p class="alert">' + esc(e.message) + '</p>'; });
  }
  function subscribePage(tier, bill) {
    if (!D.prices[tier] || !D.prices[tier][bill]) return go('#/pricing');
    if (!token) return needLogin();
    loading();
    during(loadMe(true), function (m) {
      if (m.tier !== 'free') return show('<div class="wrap narrow page"><h1>You already have a plan</h1><p>' + planName(m.tier, m.billing) + ', paid until ' + day(m.periodEnd) + '. Cancel it from your dashboard before choosing another.</p>' + link('#/dashboard', 'Go to dashboard', 'btn') + '</div>');
      show('<div class="wrap page" style="max-width:520px"><h1>' + planName(tier, bill) + '</h1><p class="price">' + inr(D.prices[tier][bill]) + ' <small>a ' + (bill === 'yearly' ? 'year' : 'month') + ', renews automatically</small></p><div class="card stack"><div id="step"><p>Razorpay takes the payment on its own secure page. You can cancel any time.</p><button class="btn wide" id="pay">Continue to payment</button></div><div id="msg" role="status"></div></div></div>');
      $('pay').onclick = function () {
        var b = this; b.disabled = true; b.textContent = 'Preparing…';
        during(call('subscribe', { tier: tier, billing: bill }), function (r) {
          if (!/^https:\/\/(rzp\.io|[a-z0-9.-]+\.razorpay\.com)\//.test(r.url)) throw new Error('Unexpected payment link.');
          $('step').innerHTML = '<p><strong>1.</strong> Pay on the Razorpay page.</p><a class="btn wide" target="_blank" rel="noopener" href="' + esc(r.url) + '">Open secure payment page</a><p><strong>2.</strong> Come back here and confirm.</p><button class="btn alt wide" id="paid">I have paid, open my plan</button>';
          $('paid').onclick = function () { checkPayment($('paid'), $('msg')); };
        }, function (e) { b.disabled = false; b.textContent = 'Continue to payment'; $('msg').innerHTML = '<p class="alert">' + esc(e.message) + '</p>'; });
      };
    });
  }

  /* ---------- 3D background ---------- */
  function space(host) {
    var stopped = false, stop = function () { stopped = true; };
    var still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    function begin() {
      if (stopped || !window.THREE) return;
      var T = window.THREE, R;
      try { R = new T.WebGLRenderer({ antialias: true, alpha: true }); } catch (e) { return; } // the dark gradient stays
      R.setPixelRatio(Math.min(devicePixelRatio, 1.75));
      host.appendChild(R.domElement);
      var S = new T.Scene(), C = new T.PerspectiveCamera(50, 1, 0.1, 300), trash = [], frame = 0, last = performance.now(), time = 0, px = 0, py = 0;
      var cv = document.createElement('canvas'); cv.width = cv.height = 64;
      var x = cv.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,.5)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(0, 0, 64, 64);
      var glow = new T.CanvasTexture(cv); trash.push(glow);
      function points(pos, col, size) {
        var geo = new T.BufferGeometry(); geo.setAttribute('position', new T.BufferAttribute(pos, 3));
        if (col) geo.setAttribute('color', new T.BufferAttribute(col, 3));
        var mat = new T.PointsMaterial({ size: size, map: glow, vertexColors: !!col, color: col ? 0xffffff : 0xc7d2fe, transparent: true, depthWrite: false, blending: T.AdditiveBlending });
        trash.push(geo, mat);
        return new T.Points(geo, mat);
      }
      function mesh(geo, opt) { var mat = new T.MeshBasicMaterial(opt); trash.push(geo, mat); return new T.Mesh(geo, mat); }
      function halo(color, size, opacity) { var mat = new T.SpriteMaterial({ map: glow, color: color, transparent: true, opacity: opacity, depthWrite: false, blending: T.AdditiveBlending }); trash.push(mat); var s = new T.Sprite(mat); s.scale.set(size, size, 1); return s; }
      var i, n = 1800, st = new Float32Array(n * 3);
      for (i = 0; i < n; i++) { var r = 60 + Math.random() * 90, a = Math.random() * 6.283, b = Math.acos(2 * Math.random() - 1); st[i * 3] = r * Math.sin(b) * Math.cos(a); st[i * 3 + 1] = r * Math.cos(b); st[i * 3 + 2] = r * Math.sin(b) * Math.sin(a); }
      S.add(points(st, null, 0.5));
      var hole = new T.Group(); hole.rotation.x = 0.35; S.add(hole);
      hole.add(mesh(new T.SphereGeometry(1.25, 48, 48), { color: 0x000000 }));
      var ring = mesh(new T.TorusGeometry(1.42, 0.035, 12, 160), { color: 0xffe2b0 }); hole.add(ring);
      hole.add(halo(0xff9f43, 6, 0.5));
      var N = innerWidth < 700 ? 4000 : 9000, F = Math.round(N / 6), M = N + F, pos = new Float32Array(M * 3), col = new Float32Array(M * 3), rad = new Float32Array(M), ang = new Float32Array(M), hgt = new Float32Array(M);
      var hot = new T.Color(0xfff4e0), warm = new T.Color(0xff9a3c), cool = new T.Color(0x8b3fa8), c = new T.Color();
      for (i = 0; i < M; i++) {
        var fall = i >= N;
        rad[i] = fall ? 2 + Math.random() * 10 : 2 + Math.pow(Math.random(), 0.8) * 5; ang[i] = Math.random() * 6.283; hgt[i] = (Math.random() - 0.5) * 0.1;
        var t = Math.min(1, (rad[i] - 2) / 5); c.copy(hot).lerp(warm, Math.min(1, t * 1.6)); if (t > 0.55) c.lerp(cool, (t - 0.55) / 0.45);
        var lum = 0.5 + Math.random() * 0.5; col[i * 3] = c.r * lum; col[i * 3 + 1] = c.g * lum; col[i * 3 + 2] = c.b * lum;
      }
      var disk = points(pos, col, 0.11); disk.frustumCulled = false; hole.add(disk);
      var pulsar = new T.Group(); pulsar.position.set(8, 12, -34); S.add(pulsar);
      pulsar.add(mesh(new T.SphereGeometry(0.35, 16, 16), { color: 0xe0f2fe })); pulsar.add(halo(0x7dd3fc, 5, 0.8));
      var beam = mesh(new T.PlaneGeometry(0.2, 24), { color: 0x93c5fd, transparent: true, opacity: 0.3, side: T.DoubleSide, blending: T.AdditiveBlending, depthWrite: false }); pulsar.add(beam);
      function size() { var w = host.clientWidth || 1, h = host.clientHeight || 1; R.setSize(w, h, false); C.aspect = w / h; C.updateProjectionMatrix(); if (still) draw(0); }
      function move(e) { px = e.clientX / innerWidth - 0.5; py = e.clientY / innerHeight - 0.5; }
      function draw(dt) {
        time += dt;
        for (var k = 0; k < M; k++) {
          ang[k] += dt * 1.1 / Math.pow(rad[k], 1.5);
          if (k >= N) { rad[k] -= dt * (0.25 + 1 / rad[k]); if (rad[k] < 1.3) rad[k] = 8 + Math.random() * 4; }
          pos[k * 3] = Math.cos(ang[k]) * rad[k]; pos[k * 3 + 1] = hgt[k] * rad[k]; pos[k * 3 + 2] = Math.sin(ang[k]) * rad[k];
        }
        disk.geometry.attributes.position.needsUpdate = true;
        var sway = Math.sin(time * 0.08) * 0.35, wide = C.aspect > 1.2;
        C.position.set(Math.sin(sway) * 16 + px * 2.5, 5 - py * 2, Math.cos(sway) * 16);
        C.lookAt(wide ? -5 : 0, wide ? 0.3 : 5.2, 0);
        ring.lookAt(C.position);
        beam.rotation.z = time * 1.4;
        R.render(S, C);
      }
      function loop(now) { if (stopped) return; frame = requestAnimationFrame(loop); var dt = Math.min(0.05, (now - last) / 1000); last = now; if (host.getBoundingClientRect().bottom > 0) draw(dt); }
      addEventListener('resize', size); addEventListener('pointermove', move, { passive: true });
      size(); if (!still) frame = requestAnimationFrame(loop);
      stop = function () { stopped = true; cancelAnimationFrame(frame); removeEventListener('resize', size); removeEventListener('pointermove', move); trash.forEach(function (o) { o.dispose(); }); R.dispose(); R.domElement.remove(); };
    }
    if (window.THREE) begin();
    else {
      var s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js'; s.onload = begin;
      document.head.appendChild(s);
    }
    return function () { stop(); };
  }

  /* ---------- card tilt (mouse only) ---------- */
  if (matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches) {
    document.addEventListener('pointermove', function (e) {
      var c = e.target.closest && e.target.closest('a.card');
      if (!c) return;
      var r = c.getBoundingClientRect();
      c.style.transform = 'perspective(900px) rotateX(' + ((0.5 - (e.clientY - r.top) / r.height) * 8).toFixed(2) + 'deg) rotateY(' + (((e.clientX - r.left) / r.width - 0.5) * 9).toFixed(2) + 'deg)';
      if (!c.dataset.tilt) { c.dataset.tilt = 1; c.addEventListener('pointerleave', function () { c.style.transform = ''; }); }
    }, { passive: true });
  }

  nav();
  route();
})();
