/* ==========================================================================
 * Accounts, passwords and sign-in tokens.
 *
 * The web app runs as the person who deployed it, so the page never touches
 * the spreadsheet directly: every request carries a signed token, and this
 * file decides who that token belongs to and what their seat may do.
 *
 * Passwords are never stored. Each account keeps a random salt and an
 * iterated HMAC-SHA256 of the password.
 * ========================================================================== */

var MEMBER_HEAD = ['email', 'name', 'seat', 'level', 'status', 'salt', 'hash',
                   'must_change', 'token_ver', 'created_at', 'last_login'];

/* ------------------------------------------------------------ errors ---- */

function fail_(code, message) {
  var e = new Error(message || code);
  e.spmCode = code;
  return e;
}

/* ------------------------------------------------------------ props ----- */

function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k); }
function setProp_(k, v) { PropertiesService.getScriptProperties().setProperty(k, String(v)); }

/* ------------------------------------------------------------ bytes ----- */

function b64_(bytes) { return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, ''); }
function hmac_(value, key) { return Utilities.computeHmacSha256Signature(value, key); }

function sameString_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function randomPassword_() {
  // No look-alike characters: this is read off a screen and typed.
  var alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  var seed = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  var out = '';
  for (var i = 0; i < 12; i++) {
    out += alphabet.charAt(parseInt(seed.substr(i * 2, 2), 16) % alphabet.length);
  }
  return out;
}

function hashPassword_(password, salt) {
  var key = Utilities.newBlob(salt).getBytes();
  var bytes = hmac_(Utilities.newBlob(String(password)).getBytes(), key);
  for (var i = 0; i < 600; i++) bytes = hmac_(bytes, key);
  // The prefix keeps Sheets from reading a hash that starts with "-" or "+"
  // as a formula, and leaves room for a stronger scheme later.
  return 'v1$' + b64_(bytes);
}

function checkPasswordRules_(pw) {
  pw = String(pw || '');
  if (pw.length < 8) throw fail_('invalid_argument', 'Use at least 8 characters.');
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw))
    throw fail_('invalid_argument', 'Use letters and at least one number.');
}

/* ------------------------------------------------------------ members --- */

function normEmail_(e) { return String(e || '').trim().toLowerCase(); }

function membersSheet_() { return sheet_('members', MEMBER_HEAD); }

function readMembers_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('spm.members');
  if (hit) { try { return JSON.parse(hit); } catch (e) {} }
  var values = membersSheet_().getDataRange().getValues();
  var list = [];
  for (var r = 1; r < values.length; r++) {
    var v = values[r];
    if (!v[0]) continue;
    var m = {};
    MEMBER_HEAD.forEach(function (k, i) { m[k] = v[i]; });
    m.email = normEmail_(m.email);
    m.token_ver = Number(m.token_ver) || 0;
    m.must_change = m.must_change === true || m.must_change === 'TRUE' || m.must_change === 'true';
    m._row = r + 1;
    list.push(m);
  }
  try { cache.put('spm.members', JSON.stringify(list), 300); } catch (e) {}
  return list;
}

function forgetMembers_() { CacheService.getScriptCache().remove('spm.members'); }

function findMember_(email) {
  email = normEmail_(email);
  var list = readMembers_();
  for (var i = 0; i < list.length; i++) if (list[i].email === email) return list[i];
  return null;
}

function writeMember_(m) {
  var sh = membersSheet_();
  var row = MEMBER_HEAD.map(function (k) { return m[k] === undefined ? '' : m[k]; });
  if (m._row) sh.getRange(m._row, 1, 1, row.length).setValues([row]);
  else sh.appendRow(row);
  forgetMembers_();
}

/* The seat decides the level where the seat only makes sense one way. */
function normalisePlacement_(seat, level) {
  seat = String(seat || '').toLowerCase();
  level = String(level || '').toLowerCase();
  if (SEATS.indexOf(seat) < 0) throw fail_('invalid_argument', 'Unknown seat "' + seat + '".');
  if (LEVELS.indexOf(level) < 0) level = 'admin';
  if (seat === 'viewer') level = 'interact';
  if (seat === APPROVER_SEAT) level = 'owner';
  return { seat: seat, level: level };
}

function publicMember_(m) {
  return { email: m.email, name: m.name, seat: m.seat, level: m.level,
           status: m.status, mustChange: !!m.must_change,
           lastLogin: m.last_login ? String(m.last_login) : '' };
}

/* ------------------------------------------------------------ tokens ---- */

function secret_() {
  var s = prop_('TOKEN_SECRET');
  if (!s) throw fail_('not_configured', 'The backend is not set up yet. Run setup() in the Apps Script editor.');
  return s;
}

function issueToken_(m) {
  var payload = b64_(Utilities.newBlob(JSON.stringify({
    e: m.email, v: m.token_ver, x: Date.now() + SPM.TOKEN_DAYS * 86400000
  })).getBytes());
  var sig = b64_(hmac_(payload, secret_()));
  return payload + '.' + sig;
}

/* Signature and expiry only — cheap enough for the frequent change check. */
function verifyToken_(token) {
  var parts = String(token || '').split('.');
  if (parts.length !== 2) throw fail_('unauthenticated', 'Please sign in.');
  if (!sameString_(b64_(hmac_(parts[0], secret_())), parts[1]))
    throw fail_('unauthenticated', 'Please sign in again.');
  var p;
  try {
    p = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString());
  } catch (e) { throw fail_('unauthenticated', 'Please sign in again.'); }
  if (!p || !p.e || !(p.x > Date.now())) throw fail_('unauthenticated', 'Your sign-in has expired. Please sign in again.');
  return p;
}

/* Full check: the account must still exist, be active and not have been
   signed out everywhere since the token was issued. */
function authenticate_(token) {
  var p = verifyToken_(token);
  var m = findMember_(p.e);
  if (!m || m.token_ver !== Number(p.v)) throw fail_('unauthenticated', 'Please sign in again.');
  if (m.status !== 'active') throw fail_('forbidden', 'This account is disabled. Ask the owner.');
  return m;
}

/* ------------------------------------------------------------ actions --- */

function login_(email, password) {
  email = normEmail_(email);
  if (!email || !password) throw fail_('invalid_argument', 'Enter your email and password.');
  var cache = CacheService.getScriptCache();
  var key = 'spm.fail.' + email;
  var fails = Number(cache.get(key)) || 0;
  if (fails >= SPM.MAX_FAILS)
    throw fail_('rate_limited', 'Too many wrong passwords. Try again in ' + SPM.LOCK_MINUTES + ' minutes.');

  var m = findMember_(email);
  var ok = m && m.hash && sameString_(hashPassword_(password, m.salt), m.hash);
  if (!ok) {
    cache.put(key, String(fails + 1), SPM.LOCK_MINUTES * 60);
    audit_(email, 'login', '', 'refused');
    // Same message for an unknown address and a wrong password.
    throw fail_('unauthenticated', 'That email and password do not match an account.');
  }
  if (m.status !== 'active') throw fail_('forbidden', 'This account is disabled. Ask the owner.');
  cache.remove(key);
  m.last_login = new Date().toISOString();
  writeMember_(m);
  audit_(email, 'login', '', 'ok');
  return { token: issueToken_(m), me: publicMember_(m) };
}

function changePassword_(me, oldPw, newPw) {
  if (!sameString_(hashPassword_(oldPw, me.salt), me.hash))
    throw fail_('invalid_argument', 'The current password is not right.');
  checkPasswordRules_(newPw);
  if (oldPw === newPw) throw fail_('invalid_argument', 'Choose a password different from the current one.');
  me.salt = Utilities.getUuid();
  me.hash = hashPassword_(newPw, me.salt);
  me.must_change = false;
  me.token_ver = (me.token_ver || 0) + 1;   // signs out every other device
  writeMember_(me);
  audit_(me.email, 'password', '', 'changed');
  return { token: issueToken_(me), me: publicMember_(me) };
}

function signOutEverywhere_(me) {
  me.token_ver = (me.token_ver || 0) + 1;
  writeMember_(me);
  return { done: true };
}

/* ---- owner-only account management ---- */

function requireOwner_(me) {
  if (me.level !== 'owner') throw fail_('invalid_argument', 'Only an owner can manage access.');
}

function listMembers_(me) {
  requireOwner_(me);
  return { members: readMembers_().map(publicMember_) };
}

function ownersLeft_(exceptEmail) {
  return readMembers_().filter(function (m) {
    return m.level === 'owner' && m.status === 'active' && m.email !== exceptEmail;
  }).length;
}

/* Create or change an account. A new account, or one asked to be reset,
   gets a one-time password that is returned once and never stored. */
function saveMember_(me, args) {
  requireOwner_(me);
  var email = normEmail_(args.email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw fail_('invalid_argument', 'That is not an email address.');
  var place = normalisePlacement_(args.seat, args.level);
  var status = args.status === 'disabled' ? 'disabled' : 'active';
  var m = findMember_(email);
  var fresh = !m;
  if (fresh) m = { email: email, created_at: new Date().toISOString(), token_ver: 0 };

  var losingOwner = !fresh && m.level === 'owner' && (place.level !== 'owner' || status !== 'active');
  if (losingOwner && ownersLeft_(email) === 0)
    throw fail_('invalid_argument', 'This is the last owner. Make someone else an owner first.');
  if (email === me.email && status !== 'active')
    throw fail_('invalid_argument', 'You cannot disable your own account.');

  m.name = String(args.name || m.name || email.split('@')[0]).slice(0, 80);
  m.seat = place.seat;
  m.level = place.level;
  if (!fresh && m.status !== status) m.token_ver = (m.token_ver || 0) + 1;
  m.status = status;

  var temp = '';
  if (fresh || args.resetPassword) {
    temp = randomPassword_();
    m.salt = Utilities.getUuid();
    m.hash = hashPassword_(temp, m.salt);
    m.must_change = true;
    m.token_ver = (m.token_ver || 0) + 1;
  }
  writeMember_(m);
  audit_(me.email, fresh ? 'member.add' : 'member.change', email,
         place.seat + '/' + place.level + '/' + status + (temp ? '/new-password' : ''));

  var mailed = false;
  if (temp && args.sendInvite) {
    try { sendInvite_(m, temp, args.appUrl); mailed = true; } catch (e) { mailed = false; }
  }
  return { member: publicMember_(m), tempPassword: temp, mailed: mailed };
}

function removeMember_(me, email) {
  requireOwner_(me);
  email = normEmail_(email);
  if (email === me.email) throw fail_('invalid_argument', 'You cannot remove your own account.');
  var m = findMember_(email);
  if (!m) return { removed: false };
  if (m.level === 'owner' && ownersLeft_(email) === 0)
    throw fail_('invalid_argument', 'This is the last owner.');
  membersSheet_().deleteRow(m._row);
  forgetMembers_();
  audit_(me.email, 'member.remove', email, '');
  return { removed: true };
}

function sendInvite_(m, temp, appUrl) {
  // Inside the Apps Script page the browser's own address is an internal
  // googleusercontent one; the web app URL is the one to send.
  var link = (appUrl && /^https?:/.test(appUrl) && !/googleusercontent/.test(appUrl)) ? appUrl : serviceUrl_();
  var body = 'Hello ' + m.name + ',\n\n' +
    'You have been given access to the DEPL Spare Management register.\n\n' +
    (link ? 'Open: ' + link + '\n' : '') +
    'Email: ' + m.email + '\n' +
    'One-time password: ' + temp + '\n\n' +
    'You will be asked to choose your own password when you first sign in.\n';
  MailApp.sendEmail({ to: m.email, subject: 'Your Spare Management sign-in',
                      body: body, name: SPM.MAIL_FROM_NAME });
}
