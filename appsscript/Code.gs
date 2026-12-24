/**
 * BISCS Academy - Google Apps Script backend.
 *
 * FIRST RUN: select "setup" in the editor toolbar and press Run. It creates the
 * Google Sheet database, the signing secret and the daily billing check.
 *
 * Only setup, dailyBillingCheck, doGet, doPost and api are public. Every other
 * function ends in "_", which stops visitors calling it through google.script.run.
 */

var PRICES_ = {
  study_100: { monthly: 100, yearly: 799 },
  premium_300: { monthly: 300, yearly: 2499 }
};
var CREDITS_ = { monthly: 5, yearly: 60 };
var PLAN_KEYS_ = {
  study_100: { monthly: 'RAZORPAY_PLAN_STUDY_100', yearly: 'RAZORPAY_PLAN_STUDY_100_YEARLY' },
  premium_300: { monthly: 'RAZORPAY_PLAN_PREMIUM_300', yearly: 'RAZORPAY_PLAN_PREMIUM_300_YEARLY' }
};
var GRACE_MS_ = 60 * 1000;                     // late submissions accepted after the timer ends
var SESSION_MS_ = 30 * 24 * 60 * 60 * 1000;    // 30 days
var RENEWAL_SLACK_MS_ = 2 * 24 * 60 * 60 * 1000; // time for a renewal payment to go through

var USER_COLS_ = ['email', 'name', 'target_exam', 'created_at', 'plan_tier', 'billing', 'status', 'sub_id',
  'period_start', 'period_end', 'credits', 'quota', 'paid_count', 'sample_used', 'last_sync'];
var ATTEMPT_COLS_ = ['id', 'email', 'test_slug', 'exam_name', 'test_title', 'started_at', 'expires_at', 'completed_at',
  'status', 'answers_json', 'score', 'max_score', 'accuracy_pct', 'time_taken_sec', 'topic_breakdown_json'];
var USER_NUM_ = ['created_at', 'period_start', 'period_end', 'credits', 'quota', 'paid_count', 'sample_used', 'last_sync'];
var ATTEMPT_NUM_ = ['started_at', 'expires_at', 'completed_at', 'score', 'max_score', 'accuracy_pct', 'time_taken_sec'];

/* ------------------------------------------------------------------ setup */

function setup() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SESSION_SECRET')) {
    props.setProperty('SESSION_SECRET', Utilities.getUuid() + Utilities.getUuid());
  }
  if (!props.getProperty('SHEET_ID')) {
    var ss = SpreadsheetApp.create('BISCS Academy Database');
    props.setProperty('SHEET_ID', ss.getId());
    makeSheet_(ss, 'Users', USER_COLS_);
    makeSheet_(ss, 'Attempts', ATTEMPT_COLS_);
  }
  var hasTrigger = ScriptApp.getProjectTriggers().some(function (t) {
    return t.getHandlerFunction() === 'dailyBillingCheck';
  });
  if (!hasTrigger) ScriptApp.newTrigger('dailyBillingCheck').timeBased().everyDays(1).atHour(3).create();
  // Touch every service once so Google asks for all permissions now, not on a student's first visit.
  MailApp.getRemainingDailyQuota();
  UrlFetchApp.fetch('https://www.google.com/generate_204', { muteHttpExceptions: true });
  console.log('Setup complete. Now use Deploy > New deployment > Web app.');
}

function makeSheet_(ss, name, cols) {
  var sh = ss.insertSheet(name);
  sh.getRange(1, 1, sh.getMaxRows(), cols.length).setNumberFormat('@'); // plain text: no date or number guessing
  sh.getRange(1, 1, 1, cols.length).setValues([cols]);
  sh.setFrozenRows(1);
}

/* ----------------------------------------------------------- entry points */

function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('BISCS Academy')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** Used when index.html is hosted elsewhere, for example on Netlify. */
function doPost(e) {
  var req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { req = {}; }
  return ContentService.createTextOutput(api(req)).setMimeType(ContentService.MimeType.JSON);
}

/** The single API. Takes {action, token, ...}; always returns a JSON string. */
function api(req) {
  try {
    req = req || {};
    var name = String(req.action || '');
    if (!Object.prototype.hasOwnProperty.call(ACTIONS_, name)) throw fail_('Unknown request.');
    return JSON.stringify({ ok: true, now: Date.now(), data: ACTIONS_[name](req) });
  } catch (err) {
    if (!err.friendly) console.error(err && err.stack ? err.stack : err);
    return JSON.stringify({
      ok: false, now: Date.now(), code: err.code || 'error',
      error: err.friendly ? err.message : 'Something went wrong. Please try again.'
    });
  }
}

/** Daily trigger: picks up renewals, failed payments and cancellations. */
function dailyBillingCheck() {
  var props = PropertiesService.getScriptProperties();
  if (Date.now() - Number(props.getProperty('LAST_BILLING_CHECK') || 0) < 6 * 3600 * 1000) return;
  props.setProperty('LAST_BILLING_CHECK', String(Date.now()));
  readAll_('Users', USER_COLS_, USER_NUM_).forEach(function (u) {
    if (!u.sub_id || u.status === 'cancelled') return;
    try { syncSubscription_(u.email); } catch (err) { console.error('Billing check failed for one user: ' + err); }
  });
}

var ACTIONS_ = {
  requestCode: requestCode_,
  verifyCode: verifyCode_,
  me: function (r) { return meView_(freshUser_(requireUser_(r))); },
  saveProfile: saveProfile_,
  chapter: chapter_,
  subscribe: subscribe_,
  syncPayment: function (r) { return meView_(syncSubscription_(requireUser_(r).email)); },
  cancelPlan: cancelPlan_,
  startTest: startTest_,
  getAttempt: getAttempt_,
  saveAnswers: saveAnswers_,
  submitTest: submitTest_,
  report: report_
};

function fail_(message, code) {
  var e = new Error(message);
  e.friendly = true;
  e.code = code || 'error';
  return e;
}

/* ---------------------------------------------------------------- sign-in */

function cleanEmail_(v) {
  var email = String(v || '').trim().toLowerCase();
  if (email.length > 120 || !/^[a-z0-9][a-z0-9._%+-]*@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(email)) {
    throw fail_('Please enter a valid email address.');
  }
  return email;
}

function requestCode_(r) {
  var email = cleanEmail_(r.email);
  var cache = CacheService.getScriptCache();
  if (cache.get('wait:' + email)) throw fail_('A code was just sent. Please wait a minute before asking for another.');
  var sent = Number(cache.get('sent:' + email) || 0);
  if (sent >= 5) throw fail_('Too many codes requested. Please try again in an hour.');
  if (MailApp.getRemainingDailyQuota() < 1) throw fail_('Sign-in emails have reached today\'s limit. Please try again tomorrow.');

  // Digits come from a random UUID, because Math.random is predictable.
  var code = String(parseInt(Utilities.getUuid().replace(/-/g, '').slice(0, 8), 16) % 1000000);
  while (code.length < 6) code = '0' + code;
  cache.put('code:' + email, sign_('code|' + email + '|' + code), 600);
  cache.put('tries:' + email, '0', 600);
  cache.put('wait:' + email, '1', 60);
  cache.put('sent:' + email, String(sent + 1), 3600);
  MailApp.sendEmail({
    to: email,
    name: 'BISCS Academy',
    subject: 'Your BISCS Academy sign-in code',
    body: 'Your sign-in code is ' + code + '\n\nIt works for 10 minutes. If you did not ask for it, ignore this email.'
  });
  return { sent: true };
}

function verifyCode_(r) {
  var email = cleanEmail_(r.email);
  var cache = CacheService.getScriptCache();
  return locked_(function () {
    var expected = cache.get('code:' + email);
    var tries = Number(cache.get('tries:' + email) || 0);
    if (!expected || tries >= 5) throw fail_('That code has expired. Please ask for a new one.');
    cache.put('tries:' + email, String(tries + 1), 600);
    var code = String(r.code || '').replace(/\D/g, '');
    if (!same_(expected, sign_('code|' + email + '|' + code))) throw fail_('That code is not right. Please check and try again.');
    cache.remove('code:' + email);

    var user = find_('Users', USER_COLS_, USER_NUM_, 'email', email);
    if (!user) {
      user = {
        email: email, name: cleanName_(r.name), target_exam: cleanExam_(r.targetExam), created_at: Date.now(),
        plan_tier: 'free', billing: 'monthly', status: 'active', sub_id: '', period_start: 0, period_end: 0,
        credits: 0, quota: 0, paid_count: 0, sample_used: 0, last_sync: 0
      };
      insert_('Users', USER_COLS_, user);
    }
    var exp = Date.now() + SESSION_MS_;
    var body = Utilities.base64EncodeWebSafe(email + '|' + exp);
    return { token: body + '.' + sign_('session|' + body), me: meView_(user) };
  });
}

function requireUser_(r) {
  var parts = String(r.token || '').split('.');
  if (parts.length === 2 && same_(parts[1], sign_('session|' + parts[0]))) {
    var bits = Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString().split('|');
    if (Number(bits[1]) > Date.now()) {
      var user = find_('Users', USER_COLS_, USER_NUM_, 'email', bits[0]);
      if (user) return user;
    }
  }
  throw fail_('Please sign in to continue.', 'signin');
}

function sign_(text) {
  var secret = PropertiesService.getScriptProperties().getProperty('SESSION_SECRET');
  if (!secret) throw fail_('The academy is not set up yet. The owner needs to run "setup" once.');
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, secret));
}

function same_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Leading = + - @ would be run as a formula when the owner opens the Sheet.
function cleanName_(v) { return String(v || '').replace(/[\u0000-\u001f<>]/g, '').replace(/^[\s=+\-@']+/, '').trim().slice(0, 80); }
function cleanExam_(v) { v = String(v || ''); return Object.prototype.hasOwnProperty.call(CONTENT_().exams, v) ? v : ''; }

function saveProfile_(r) {
  var user = requireUser_(r);
  return meView_(locked_(function () {
    return update_('Users', USER_COLS_, USER_NUM_, 'email', user.email, { name: cleanName_(r.name), target_exam: cleanExam_(r.targetExam) });
  }));
}

/* ------------------------------------------------------- plans and access */

function tierOf_(u) {
  if (u.status !== 'active' || u.plan_tier === 'free') return 'free';
  if (u.period_end && Date.now() > u.period_end + RENEWAL_SLACK_MS_) return 'free';
  return u.plan_tier;
}

/** Re-checks Razorpay once a paid period has ended, at most every 10 minutes. */
function freshUser_(u) {
  if (u.sub_id && u.status !== 'cancelled' && u.period_end && Date.now() > u.period_end && Date.now() - u.last_sync > 600000) {
    try { return syncSubscription_(u.email); } catch (err) { console.error(err); }
  }
  return u;
}

function meView_(u) {
  var mine = readAll_('Attempts', ATTEMPT_COLS_, ATTEMPT_NUM_).filter(function (a) { return a.email === u.email; });
  return {
    email: u.email, name: u.name, targetExam: u.target_exam, tier: tierOf_(u), planTier: u.plan_tier, billing: u.billing,
    status: u.status, periodEnd: u.period_end, credits: tierOf_(u) === 'premium_300' ? u.credits : 0, quota: u.quota,
    sampleUsed: !!u.sample_used, hasSubscription: !!u.sub_id,
    attempts: mine.sort(function (a, b) { return b.started_at - a.started_at; }).slice(0, 50).map(function (a) {
      return {
        id: a.id, slug: a.test_slug, title: a.test_title, exam: a.exam_name, startedAt: a.started_at, expiresAt: a.expires_at,
        completedAt: a.completed_at, status: a.status, score: a.score, maxScore: a.max_score, accuracy: a.accuracy_pct, timeTaken: a.time_taken_sec
      };
    })
  };
}

function chapter_(r) {
  var chapters = CONTENT_().chapters;
  var key = String(r.key || '');
  if (!Object.prototype.hasOwnProperty.call(chapters, key)) throw fail_('Chapter not found.', 'notfound');
  var c = chapters[key];
  var open = c.access === 'free';
  if (!open && r.token) {
    try { open = tierOf_(freshUser_(requireUser_(r))) !== 'free'; } catch (err) { if (err.code !== 'signin') throw err; }
  }
  return open ? { locked: false, html: c.html, quiz: c.quiz } : { locked: true, html: c.preview, quiz: [] };
}

/* --------------------------------------------------------------- Razorpay */

function razorpay_(method, path, payload) {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('RAZORPAY_KEY_ID');
  var secret = props.getProperty('RAZORPAY_KEY_SECRET');
  if (!id || !secret) throw fail_('Payments are not switched on yet. Please check back soon.');
  var options = { method: method, muteHttpExceptions: true, headers: { Authorization: 'Basic ' + Utilities.base64Encode(id + ':' + secret) } };
  if (payload) { options.contentType = 'application/json'; options.payload = JSON.stringify(payload); }
  var res = UrlFetchApp.fetch('https://api.razorpay.com/v1' + path, options);
  if (res.getResponseCode() >= 300) {
    console.error('Razorpay ' + path + ' answered ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 300));
    throw fail_('The payment service did not respond as expected. Please try again.');
  }
  return JSON.parse(res.getContentText());
}

function planFromId_(planId) {
  var props = PropertiesService.getScriptProperties();
  for (var tier in PLAN_KEYS_) for (var billing in PLAN_KEYS_[tier]) {
    if (planId && props.getProperty(PLAN_KEYS_[tier][billing]) === planId) return { tier: tier, billing: billing };
  }
  return null;
}

function subscribe_(r) {
  var tier = String(r.tier), billing = String(r.billing);
  if (!PRICES_.hasOwnProperty(tier) || !PRICES_[tier].hasOwnProperty(billing)) throw fail_('Please choose a plan.');
  var user = requireUser_(r);
  var planId = PropertiesService.getScriptProperties().getProperty(PLAN_KEYS_[tier][billing]);
  if (!planId) throw fail_('This plan is not on sale yet. Please check back soon.');

  return locked_(function () {
    if (user.sub_id) {
      user = applySubscription_(user.email); // the last checkout may have been paid after all
      if (tierOf_(user) !== 'free') throw fail_('You already have an active plan. Cancel it before choosing another.');
      var last = razorpay_('get', '/subscriptions/' + encodeURIComponent(user.sub_id));
      if (last.status === 'created' && last.plan_id === planId) return { url: last.short_url };
      if (['created', 'authenticated', 'pending', 'halted'].indexOf(last.status) >= 0) {
        razorpay_('post', '/subscriptions/' + encodeURIComponent(user.sub_id) + '/cancel', { cancel_at_cycle_end: 0 });
      }
    }
    var sub = razorpay_('post', '/subscriptions', {
      plan_id: planId, total_count: billing === 'yearly' ? 10 : 120, quantity: 1, customer_notify: 1,
      notes: { email: user.email, plan: tier + '_' + billing }
    });
    update_('Users', USER_COLS_, USER_NUM_, 'email', user.email, { sub_id: sub.id, paid_count: 0, status: 'active', plan_tier: 'free' });
    return { url: sub.short_url };
  });
}

function syncSubscription_(email) { return locked_(function () { return applySubscription_(email); }); }

/** Copies the true state from Razorpay. Nothing a browser sends can grant a plan. Call inside a lock. */
function applySubscription_(email) {
  var user = find_('Users', USER_COLS_, USER_NUM_, 'email', email);
  if (!user || !user.sub_id) return user;
  var sub = razorpay_('get', '/subscriptions/' + encodeURIComponent(user.sub_id));
  var plan = planFromId_(sub.plan_id);
  var paid = Number(sub.paid_count || 0);
  var change = { last_sync: Date.now() };
  var end = Number(sub.current_end || 0) * 1000;

  if (plan && paid > 0 && (sub.status === 'active' || (sub.status === 'completed' && end > Date.now()))) {
    change.status = 'active';
    change.plan_tier = plan.tier;
    change.billing = plan.billing;
    change.period_start = Number(sub.current_start || 0) * 1000;
    change.period_end = end;
    if (paid > user.paid_count) { // a new payment: refill mock-test credits
      change.paid_count = paid;
      change.quota = plan.tier === 'premium_300' ? CREDITS_[plan.billing] : 0;
      change.credits = change.quota;
    }
  } else if (sub.status === 'pending' || sub.status === 'halted') {
    change.status = 'past_due';
  } else if (sub.status === 'cancelled' || sub.status === 'expired' || sub.status === 'completed') {
    change.status = 'cancelled';
    change.credits = 0;
  }
  return update_('Users', USER_COLS_, USER_NUM_, 'email', email, change);
}

function cancelPlan_(r) {
  var user = requireUser_(r);
  if (!user.sub_id || tierOf_(user) === 'free') throw fail_('You do not have an active plan.');
  razorpay_('post', '/subscriptions/' + encodeURIComponent(user.sub_id) + '/cancel', { cancel_at_cycle_end: 1 });
  return { cancelled: true, until: user.period_end };
}

/* ------------------------------------------------------------- mock tests */

function testBySlug_(slug) {
  var tests = CONTENT_().tests;
  if (!Object.prototype.hasOwnProperty.call(tests, slug)) throw fail_('Test not found.', 'notfound');
  return tests[slug];
}

function startTest_(r) {
  var slug = String(r.slug || '');
  var test = testBySlug_(slug);
  var email = freshUser_(requireUser_(r)).email;
  return locked_(function () {
    var user = find_('Users', USER_COLS_, USER_NUM_, 'email', email);
    var now = Date.now();
    var open = readAll_('Attempts', ATTEMPT_COLS_, ATTEMPT_NUM_).filter(function (a) {
      return a.email === email && a.test_slug === slug && a.status === 'in_progress' && a.expires_at > now;
    })[0];
    if (open) return { attemptId: open.id }; // resume: no second credit

    if (test.isSample && !user.sample_used) {
      update_('Users', USER_COLS_, USER_NUM_, 'email', email, { sample_used: 1 });
    } else {
      if (tierOf_(user) !== 'premium_300') throw fail_('This test is part of the Premium Plan.', 'premium');
      if (user.credits < 1) throw fail_('You have used all your mock tests for this billing cycle.', 'credits');
      update_('Users', USER_COLS_, USER_NUM_, 'email', email, { credits: user.credits - 1 });
    }
    var id = Utilities.getUuid();
    insert_('Attempts', ATTEMPT_COLS_, {
      id: id, email: email, test_slug: slug, exam_name: test.examName, test_title: test.title, started_at: now,
      expires_at: now + test.durationMinutes * 60000, completed_at: 0, status: 'in_progress', answers_json: '[]',
      score: 0, max_score: 0, accuracy_pct: 0, time_taken_sec: 0, topic_breakdown_json: '[]'
    });
    return { attemptId: id };
  });
}

function ownAttempt_(r) {
  var user = requireUser_(r);
  var a = find_('Attempts', ATTEMPT_COLS_, ATTEMPT_NUM_, 'id', String(r.attemptId || ''));
  if (!a || a.email !== user.email) throw fail_('Attempt not found.', 'notfound');
  a.student = user.name || user.email;
  return a;
}

/** Keeps only a choice 0-3, two flags and a time for each question. */
function cleanAnswers_(test, input) {
  input = Array.isArray(input) ? input : [];
  return test.questions.map(function (q, i) {
    var a = input[i] || {};
    var s = (a.s === 0 || a.s === 1 || a.s === 2 || a.s === 3) ? a.s : null;
    var t = Math.floor(Number(a.t));
    return { s: s, m: a.m === true, v: a.v === true || s !== null, t: t > 0 ? Math.min(t, 86400) : 0 };
  });
}

function getAttempt_(r) {
  var a = ownAttempt_(r);
  if (a.status === 'in_progress' && Date.now() >= a.expires_at) a = finish_(a.id, null);
  if (a.status === 'completed') return { completed: true };
  var test = testBySlug_(a.test_slug);
  return {
    completed: false, title: test.title, examName: test.examName, minutes: test.durationMinutes, student: a.student,
    expiresAt: a.expires_at, answers: cleanAnswers_(test, JSON.parse(a.answers_json || '[]')),
    questions: test.questions.map(function (q) { return { topic: q.topic, question: q.question, options: q.options }; }) // no answer key
  };
}

function saveAnswers_(r) {
  var a = ownAttempt_(r);
  if (a.status !== 'in_progress' || Date.now() > a.expires_at + GRACE_MS_) throw fail_('Time is over for this test.', 'timeover');
  var clean = JSON.stringify(cleanAnswers_(testBySlug_(a.test_slug), r.answers));
  locked_(function () {
    var live = find_('Attempts', ATTEMPT_COLS_, ATTEMPT_NUM_, 'id', a.id);
    if (live.status !== 'in_progress') throw fail_('This test was already submitted.', 'timeover');
    update_('Attempts', ATTEMPT_COLS_, ATTEMPT_NUM_, 'id', a.id, { answers_json: clean });
  });
  return { saved: true };
}

function submitTest_(r) {
  var a = ownAttempt_(r);
  finish_(a.id, Date.now() <= a.expires_at + GRACE_MS_ && Array.isArray(r.answers) ? r.answers : null);
  return { attemptId: a.id };
}

/** Scores on the server and closes the attempt. Without answers, the last saved ones count. */
function finish_(attemptId, answers) {
  return locked_(function () {
    var a = find_('Attempts', ATTEMPT_COLS_, ATTEMPT_NUM_, 'id', attemptId);
    if (a.status === 'completed') return a;
    var test = testBySlug_(a.test_slug);
    var clean = cleanAnswers_(test, answers || JSON.parse(a.answers_json || '[]'));
    var s = score_(test, clean);
    var end = Math.min(Date.now(), a.expires_at);
    return update_('Attempts', ATTEMPT_COLS_, ATTEMPT_NUM_, 'id', attemptId, {
      status: 'completed', completed_at: end, answers_json: JSON.stringify(clean), score: s.score, max_score: s.max,
      accuracy_pct: s.accuracy, time_taken_sec: Math.round((end - a.started_at) / 1000), topic_breakdown_json: JSON.stringify(s.topics)
    });
  });
}

function score_(test, answers) {
  var correct = 0, wrong = 0, topics = [], index = {};
  test.questions.forEach(function (q, i) {
    if (index[q.topic] === undefined) { index[q.topic] = topics.length; topics.push({ topic: q.topic, total: 0, correct: 0, wrong: 0, skipped: 0 }); }
    var t = topics[index[q.topic]];
    t.total++;
    if (answers[i].s === null) t.skipped++;
    else if (answers[i].s === q.correctIndex) { correct++; t.correct++; }
    else { wrong++; t.wrong++; }
  });
  topics.forEach(function (t) { t.pct = Math.round(t.correct / t.total * 1000) / 10; });
  return {
    score: Math.round((correct * test.marksPerQuestion - wrong * test.negativeMarks) * 100) / 100,
    max: test.questions.length * test.marksPerQuestion, correct: correct, wrong: wrong,
    skipped: test.questions.length - correct - wrong,
    accuracy: correct + wrong ? Math.round(correct / (correct + wrong) * 10000) / 100 : 0, topics: topics
  };
}

function report_(r) {
  var a = ownAttempt_(r);
  if (a.status === 'in_progress') {
    if (Date.now() < a.expires_at) return { inProgress: true };
    var student = a.student;
    a = finish_(a.id, null);
    a.student = student;
  }
  var test = testBySlug_(a.test_slug);
  var answers = cleanAnswers_(test, JSON.parse(a.answers_json));
  var s = score_(test, answers);
  return {
    id: a.id, student: a.student, examName: a.exam_name, title: a.test_title, completedAt: a.completed_at, timeTaken: a.time_taken_sec,
    minutes: test.durationMinutes, marks: test.marksPerQuestion, negative: test.negativeMarks, examSlug: test.exam,
    score: a.score, max: a.max_score, accuracy: a.accuracy_pct, correct: s.correct, wrong: s.wrong, skipped: s.skipped,
    topics: s.topics.map(function (t) { t.link = test.topicLinks[t.topic] || ''; return t; }),
    questions: test.questions.map(function (q, i) {
      return { topic: q.topic, question: q.question, options: q.options, correct: q.correctIndex, explanation: q.explanation, chosen: answers[i].s, time: answers[i].t };
    })
  };
}

/* ----------------------------------------------------------- Sheet access */

var sheetCache_ = {};
function sheet_(name) {
  if (!sheetCache_[name]) {
    var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
    if (!id) throw fail_('The academy is not set up yet. The owner needs to run "setup" once.');
    sheetCache_[name] = SpreadsheetApp.openById(id).getSheetByName(name);
  }
  return sheetCache_[name];
}

function locked_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw fail_('The academy is busy right now. Please try again in a moment.', 'busy');
  try { var out = fn(); SpreadsheetApp.flush(); return out; } finally { lock.releaseLock(); }
}

function toObject_(cols, nums, row) {
  var o = {};
  cols.forEach(function (c, i) { o[c] = nums.indexOf(c) >= 0 ? Number(row[i] || 0) : String(row[i]); });
  return o;
}

function readAll_(name, cols, nums) {
  var sh = sheet_(name), last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, cols.length).getValues().map(function (row) { return toObject_(cols, nums, row); });
}

function rowOf_(name, cols, key, value) {
  var sh = sheet_(name), last = sh.getLastRow();
  if (last < 2 || !value) return 0;
  var values = sh.getRange(2, cols.indexOf(key) + 1, last - 1, 1).getValues();
  for (var i = 0; i < values.length; i++) if (String(values[i][0]) === value) return i + 2;
  return 0;
}

function find_(name, cols, nums, key, value) {
  var row = rowOf_(name, cols, key, value);
  return row ? toObject_(cols, nums, sheet_(name).getRange(row, 1, 1, cols.length).getValues()[0]) : null;
}

function writeRow_(name, cols, row, obj) {
  var range = sheet_(name).getRange(row, 1, 1, cols.length);
  range.setNumberFormat('@');
  range.setValues([cols.map(function (c) { return String(obj[c]); })]);
}

function insert_(name, cols, obj) {
  var sh = sheet_(name), row = sh.getLastRow() + 1;
  if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 500);
  writeRow_(name, cols, row, obj);
}

function update_(name, cols, nums, key, value, change) {
  var row = rowOf_(name, cols, key, value);
  var obj = toObject_(cols, nums, sheet_(name).getRange(row, 1, 1, cols.length).getValues()[0]);
  for (var k in change) obj[k] = change[k];
  writeRow_(name, cols, row, obj);
  return obj;
}
