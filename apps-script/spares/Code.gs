/* ==========================================================================
 * The web app's front door.
 *
 * The page POSTs one JSON object per request, as text/plain so the browser
 * sends it without a CORS preflight (Apps Script cannot answer one):
 *
 *     { "action": "pull", "token": "…", ...arguments }
 *
 * and always gets HTTP 200 with either
 *
 *     { "ok": true, ...result }       or      { "ok": false, "code": "...", "message": "..." }
 *
 * The codes are the ones the page already understands (invalid_argument for
 * a refusal, unauthenticated, rate_limited, ...).
 * ========================================================================== */

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.action === 'health' || p.health !== undefined) return json_(health_());
  // The ready-made project carries the register itself as Index.html, so the
  // web app address opens the register — no separate hosting needed.
  try {
    return HtmlService.createHtmlOutputFromFile('Index')
      .setTitle('Spare Management System')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
  } catch (err) { /* no Index.html: this project is the API only */ }
  return HtmlService.createHtmlOutput(
    '<!doctype html><meta charset="utf-8"><title>Spare Management API</title>' +
    '<body style="font:15px system-ui;padding:32px;max-width:640px">' +
    '<h2>Spare Management — backend is running</h2>' +
    '<p>This address is the <b>API</b>, not the register itself. Paste it into the register\'s ' +
    '<i>Connect</i> screen (or into <code>config.js</code>) and open the register from where it is hosted.</p>' +
    '<p>Version ' + SPM.VERSION + '.</p></body>');
}

function doPost(e) {
  var req;
  try { req = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return json_({ ok: false, code: 'invalid_argument', message: 'The request was not JSON.' }); }
  try {
    var out = route_(req || {});
    out.ok = true;
    return json_(out);
  } catch (err) {
    var code = err.spmCode || 'internal';
    if (code === 'internal') console.error(err && err.stack || err);
    return json_({ ok: false, code: code, message: (err && err.message) || String(err) });
  }
}

/* The same requests, from the register when Apps Script serves it
   (google.script.run). Takes and returns JSON text. */
function api(text) {
  var req;
  try { req = JSON.parse(text || '{}'); }
  catch (err) { return JSON.stringify({ ok: false, code: 'invalid_argument', message: 'The request was not JSON.' }); }
  try {
    var out = route_(req || {});
    out.ok = true;
    return JSON.stringify(out);
  } catch (err) {
    var code = err.spmCode || 'internal';
    if (code === 'internal') console.error(err && err.stack || err);
    return JSON.stringify({ ok: false, code: code, message: (err && err.message) || String(err) });
  }
}

function serviceUrl_() {
  try { return ScriptApp.getService().getUrl() || ''; } catch (e) { return ''; }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function health_() {
  return { ok: true, service: 'spare-management', version: SPM.VERSION,
           configured: !!prop_('TOKEN_SECRET') && !!prop_('SHEET_ID'),
           reader: !!prop_('ANTHROPIC_API_KEY'), appUrl: serviceUrl_() };
}

/* Actions that change something run one at a time under the script lock,
   so two people saving the same indent cannot interleave half-writes. */
var WRITE_ACTIONS = { login: 1, batch: 1, changePassword: 1, signOutEverywhere: 1,
                      'members.save': 1, 'members.remove': 1 };

function route_(req) {
  var action = String(req.action || '');
  if (action === 'health') return health_();

  // The cheap change check: signature only, no spreadsheet read.
  if (action === 'ping') { verifyToken_(req.token); return { rev: currentRev_() }; }

  if (WRITE_ACTIONS[action]) {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(25000)) throw fail_('server_unavailable', 'The register is busy. Try again in a moment.');
    try { return run_(action, req); } finally { lock.releaseLock(); }
  }
  return run_(action, req);
}

function run_(action, req) {
  if (action === 'login') return login_(req.email, req.password);

  var me = authenticate_(req.token);
  // Until the one-time password is replaced, nothing else is open.
  if (me.must_change && action !== 'me' && action !== 'changePassword')
    throw fail_('must_change_password', 'Choose your own password first.');

  switch (action) {
    case 'me':                return { me: publicMember_(me), rev: currentRev_(), reader: !!prop_('ANTHROPIC_API_KEY'), appUrl: serviceUrl_() };
    case 'changePassword':    return changePassword_(me, req.oldPassword, req.newPassword);
    case 'signOutEverywhere': return signOutEverywhere_(me);
    case 'pull':              return pull_(me, req.colls);
    case 'get':               return getPath_(me, req.path);
    case 'batch':             return batch_(me, req.ops);
    case 'members.list':      return listMembers_(me);
    case 'members.save':      return saveMember_(me, req);
    case 'members.remove':    return removeMember_(me, req.email);
    case 'mail':              return mail_(me, req.tool, req.args);
    case 'sheetSync':         return sheetSync_(me, req.args || {});
    case 'extract.info':      return extractInfo_();
    case 'extract':           return extract_(me, req);
    default: throw fail_('invalid_argument', 'Unknown action "' + action + '".');
  }
}
