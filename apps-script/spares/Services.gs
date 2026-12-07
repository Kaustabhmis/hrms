/* ==========================================================================
 * What the page used to borrow from Claude's connectors, done here instead:
 *   mail        hand-off notes and the register, from the deploying account
 *   sheetSync   the live "master sheet" copy in Google Sheets
 *   extract     reading a requirement list (text or photo) with Claude
 * plus setup, daily backups and housekeeping.
 * ========================================================================== */

/* ------------------------------------------------------------ setup ----- */

/* Run once from the editor (select "setup", press Run). Safe to run again:
   it only creates what is missing, and never resets a password. */
function setup() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('TOKEN_SECRET')) {
    props.setProperty('TOKEN_SECRET', (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
  }
  if (!props.getProperty('SHEET_ID')) {
    var active = SpreadsheetApp.getActiveSpreadsheet();
    var book = active || SpreadsheetApp.create(SPM.SHEET_NAME);
    props.setProperty('SHEET_ID', book.getId());
  }
  if (!props.getProperty('PHOTO_FOLDER_ID')) {
    props.setProperty('PHOTO_FOLDER_ID', DriveApp.createFolder(SPM.PHOTO_FOLDER).getId());
  }
  if (!props.getProperty('BACKUP_FOLDER_ID')) {
    props.setProperty('BACKUP_FOLDER_ID', DriveApp.createFolder(SPM.BACKUP_FOLDER).getId());
  }
  if (!props.getProperty('REV')) props.setProperty('REV', '0');

  DOC_COLLS.forEach(function (c) { docSheet_(c); });
  sheet_('photos', PHOTO_HEAD);
  sheet_('deleted', DELETED_HEAD);
  sheet_('audit', AUDIT_HEAD);
  membersSheet_();
  var first = ss_().getSheetByName('Sheet1');
  if (first && first.getLastRow() === 0 && ss_().getSheets().length > 1) ss_().deleteSheet(first);

  var lines = ['Spare Management backend ' + SPM.VERSION + ' is set up.',
               'Data spreadsheet: ' + ss_().getUrl()];
  var email = ownerEmail_();
  if (!email) {
    lines.push('Could not tell who you are. Put your address in OWNER_EMAIL in the settings at the top and run setup() again.');
  } else if (findMember_(email)) {
    lines.push('Owner account ' + email + ' already exists (password unchanged).');
  } else {
    var temp = randomPassword_();
    var salt = Utilities.getUuid();
    writeMember_({ email: email, name: SPM.OWNER_NAME, seat: SPM.OWNER_SEAT, level: 'owner',
                   status: 'active', salt: salt, hash: hashPassword_(temp, salt), must_change: true,
                   token_ver: 1, created_at: new Date().toISOString(), last_login: '' });
    audit_('setup', 'member.add', email, 'owner');
    lines.push('Owner account created: ' + email);
    lines.push('ONE-TIME PASSWORD: ' + temp + '   (you will be asked to change it at first sign-in)');
  }
  lines.push('Next: Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone), then open the Web app URL.');
  lines.forEach(function (l) { Logger.log(l); });
  return lines.join('\n');
}

/* If the owner's password is lost: run this from the editor. It prints a new
   one-time password for OWNER_EMAIL and signs that account out everywhere. */
/* OWNER_EMAIL if set, otherwise the Google account running setup(). */
function ownerEmail_() {
  var e = normEmail_(SPM.OWNER_EMAIL);
  if (e) return e;
  try { return normEmail_(Session.getEffectiveUser().getEmail()); } catch (err) { return ''; }
}

function resetOwnerPassword() {
  var m = findMember_(ownerEmail_());
  if (!m) { Logger.log('No account for OWNER_EMAIL. Run setup() first.'); return; }
  var temp = randomPassword_();
  m.salt = Utilities.getUuid();
  m.hash = hashPassword_(temp, m.salt);
  m.must_change = true;
  m.status = 'active';
  m.token_ver = (m.token_ver || 0) + 1;
  writeMember_(m);
  audit_('editor', 'password', m.email, 'owner reset from the script editor');
  Logger.log('New one-time password for ' + m.email + ': ' + temp);
}

/* Daily backup at about 07:00 and weekly tombstone pruning. Run once. */
function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['dailyBackup', 'weeklyMaintenance'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('dailyBackup').timeBased().everyDays(1).atHour(7).create();
  ScriptApp.newTrigger('weeklyMaintenance').timeBased().everyWeeks(1).onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(3).create();
  Logger.log('Triggers installed: daily backup at ~07:00, weekly maintenance on Sunday ~03:00.');
}

function dailyBackup() {
  var folder = DriveApp.getFolderById(prop_('BACKUP_FOLDER_ID'));
  var stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Kolkata', 'yyyy-MM-dd');
  DriveApp.getFileById(ss_().getId()).makeCopy(SPM.SHEET_NAME + ' — backup ' + stamp, folder);
  var files = [], it = folder.getFiles();
  while (it.hasNext()) files.push(it.next());
  files.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  files.slice(SPM.BACKUPS_KEPT).forEach(function (f) { f.setTrashed(true); });
}

/* Tombstones only need to live as long as a page might stay open. Anything
   older than 30 days is dropped, and pages older than that reload in full. */
function weeklyMaintenance() {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sh = sheet_('deleted', DELETED_HEAD);
    var values = sh.getDataRange().getValues();
    var cutoff = Date.now() - 30 * 86400000, floor = Number(prop_('TOMB_FLOOR')) || 0;
    for (var r = values.length - 1; r >= 1; r--) {
      var at = new Date(values[r][3]).getTime();
      if (at && at < cutoff) { floor = Math.max(floor, Number(values[r][2]) || 0); sh.deleteRow(r + 1); }
    }
    setProp_('TOMB_FLOOR', floor);
  } finally { lock.releaseLock(); }
}

/* ------------------------------------------------------------ mail ------ */

function asList_(v) {
  if (!v) return [];
  return (Array.isArray(v) ? v : String(v).split(',')).map(function (x) { return String(x).trim(); })
    .filter(function (x) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x); });
}

/* tool: "create_draft" puts it in the deploying account's Gmail drafts;
         "send_message" sends it now. Same arguments the page always sent. */
function mail_(me, tool, args) {
  if (!canEdit_(me)) throw refuse_('Your account is read only.');
  args = args || {};
  var to = asList_(args.to), cc = asList_(args.cc);
  if (!to.length) throw fail_('tool_error', 'No recipient.');
  if (to.length + cc.length > 20) throw fail_('tool_error', 'Too many recipients.');
  var subject = String(args.subject || '').slice(0, 250);
  var body = String(args.body || '');
  var html = args.htmlBody ? String(args.htmlBody) : '';
  var opts = { cc: cc.join(','), name: SPM.MAIL_FROM_NAME, replyTo: me.email };
  if (html) opts.htmlBody = html;
  if (tool === 'create_draft') {
    GmailApp.createDraft(to.join(','), subject, body, opts);
  } else if (tool === 'send_message') {
    if (MailApp.getRemainingDailyQuota() < to.length + cc.length)
      throw fail_('rate_limited', 'The daily mail quota for this account is used up.');
    opts.to = to.join(',');
    opts.subject = subject;
    opts.body = body;
    MailApp.sendEmail(opts);
  } else {
    throw fail_('not_in_manifest', 'Unknown mail action ' + tool);
  }
  audit_(me.email, 'mail.' + tool, to.join(','), subject);
  return { payload: { ok: true } };
}

/* ------------------------------------------------------------ sheet ----- */

/* The approver's "Sync to Sheet": one Google Sheet of a fixed name, rewritten
   in place so its link never changes. */
function sheetSync_(me, args) {
  if (!isApprover_(me)) throw refuse_('Sync is limited to the approver.');
  var title = String((args && args.title) || 'DEPL — Spare Management (live data copy)').slice(0, 120);
  var csv = Utilities.newBlob(Utilities.base64Decode(String(args.base64Content || ''))).getDataAsString();
  var rows = Utilities.parseCsv(csv);
  var width = rows.reduce(function (w, r) { return Math.max(w, r.length); }, 1);
  rows = rows.map(function (r) { while (r.length < width) r.push(''); return r; });

  var book = null, id = prop_('EXPORT_SHEET_ID');
  if (id) {
    try { var f = DriveApp.getFileById(id); if (!f.isTrashed()) book = SpreadsheetApp.openById(id); } catch (e) { book = null; }
  }
  if (!book) { book = SpreadsheetApp.create(title); setProp_('EXPORT_SHEET_ID', book.getId()); }
  var sh = book.getSheets()[0];
  sh.clear();
  if (rows.length) {
    // Text format first, so codes like "0042" and "1-2" are kept as written.
    sh.getRange(1, 1, rows.length, width).setNumberFormat('@').setValues(rows);
    sh.setFrozenRows(1);
  }
  audit_(me.email, 'sheet.sync', book.getId(), (rows.length - 1) + ' rows');
  return { payload: { id: book.getId(), viewUrl: book.getUrl() } };
}

/* ------------------------------------------------------------ extract --- */

function extractInfo_() {
  if (!prop_('ANTHROPIC_API_KEY')) throw fail_('sampling_disabled', 'Reading with Claude is not set up on this backend.');
  return { images: { maxCount: SPM.IMAGE_MAX_COUNT, maxInputBytes: SPM.IMAGE_MAX_BYTES,
                     mediaTypes: SPM.IMAGE_TYPES } };
}

/* Read line items out of a document. The page sends its own instructions
   and the source text (or images); this returns the parsed JSON. */
function extract_(me, args) {
  if (!canEdit_(me)) throw refuse_('Your account is read only.');
  var key = prop_('ANTHROPIC_API_KEY');
  if (!key) throw fail_('sampling_disabled', 'Reading with Claude is not set up on this backend.');
  var prompt = String((args && args.prompt) || '');
  if (!prompt) throw fail_('invalid_argument', 'Nothing to read.');
  if (prompt.length > SPM.PROMPT_MAX_CHARS) throw fail_('prompt_too_large', 'Too much text in one go.');
  var images = (args && args.images) || [];
  if (images.length > SPM.IMAGE_MAX_COUNT) throw fail_('image_rejected', 'Too many images in one read.');

  var content = [];
  images.forEach(function (im) {
    if (SPM.IMAGE_TYPES.indexOf(im.media_type) < 0) throw fail_('image_rejected', 'Unsupported image type.');
    if (String(im.data || '').length * 0.75 > SPM.IMAGE_MAX_BYTES) throw fail_('image_rejected', 'Image too large.');
    content.push({ type: 'image', source: { type: 'base64', media_type: im.media_type, data: String(im.data) } });
  });
  content.push({ type: 'text', text: prompt });

  // Apps Script has no Anthropic SDK, so this is the Messages API over HTTP.
  // Effort is "low": extraction is simple, and UrlFetch gives up after ~60 s.
  var res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    headers: {
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'server-side-fallback-2026-07-01'
    },
    payload: JSON.stringify({
      model: SPM.MODEL,
      max_tokens: 16000,
      output_config: { effort: 'low' },
      fallbacks: 'default',
      messages: [{ role: 'user', content: content }]
    })
  });
  var status = res.getResponseCode();
  var body = {};
  try { body = JSON.parse(res.getContentText()); } catch (e) {}
  if (status === 429 || status === 529) throw fail_('rate_limited', 'Claude is busy. Try again in a minute.');
  if (status === 413) throw fail_('prompt_too_large', 'That file is too big to read in one go.');
  if (status !== 200) {
    var msg = (body.error && body.error.message) || ('HTTP ' + status);
    throw fail_(/image/i.test(msg) ? 'image_rejected' : 'tool_error', msg);
  }
  if (body.stop_reason === 'refusal') throw fail_('refused', 'Claude would not read that file.');

  var text = (body.content || []).filter(function (b) { return b.type === 'text'; })
                                 .map(function (b) { return b.text; }).join('');
  var parsed = parseJsonLoose_(text);
  if (parsed === undefined) throw fail_('invalid_json', 'The reply was not readable JSON.');
  audit_(me.email, 'extract', images.length ? images.length + ' image(s)' : 'text', '');
  return { result: parsed };
}

function parseJsonLoose_(text) {
  var t = String(text || '').trim().replace(/^```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(t); } catch (e) {}
  var a = t.indexOf('['), o = t.indexOf('{');
  var start = a < 0 ? o : (o < 0 ? a : Math.min(a, o));
  if (start < 0) return undefined;
  var end = Math.max(t.lastIndexOf(']'), t.lastIndexOf('}'));
  try { return JSON.parse(t.slice(start, end + 1)); } catch (e) { return undefined; }
}
