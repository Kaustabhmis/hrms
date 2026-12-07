/* ==========================================================================
 * The document store.
 *
 * The page was written against a small document database: documents at
 * paths like "indents/<id>", read as collections and watched for changes.
 * This file gives it exactly that, on top of one Google Sheet and one Drive
 * folder:
 *
 *   indents/<id>              tab "indents"    THE REQUEST
 *   release/<id>              tab "release"    THE AUTHORITY (approver only)
 *   progress/<id>             tab "progress"   THE EXECUTION
 *   config/<id>               tab "config"     team names and mail addresses
 *   photos/<indent>/files/<id> tab "photos"  + one JSON file per photo in Drive
 *
 * Each row holds the document as JSON, split across as many cells as it
 * needs (a cell holds at most 50,000 characters). Every write stamps the row
 * with a revision number from one counter, so a page can ask "what changed
 * since revision N?" and get only that. Deletions leave a tombstone in the
 * "deleted" tab for the same reason.
 *
 * Do not edit the data tabs by hand. Read them, export them, back them up —
 * but a hand edit can break the JSON and there is no undo.
 * ========================================================================== */

var DOC_COLLS = ['indents', 'release', 'progress', 'config'];
var DOC_HEAD = ['id', 'rev', 'updated_at', 'updated_by', 'chunks', 'body…'];
var PHOTO_HEAD = ['id', 'indent', 'rev', 'file_id', 'updated_at', 'updated_by'];
var DELETED_HEAD = ['coll', 'id', 'rev', 'at', 'by'];
var AUDIT_HEAD = ['at', 'who', 'what', 'target', 'detail'];

var CHUNK = 40000;
/* Every text cell the store writes starts with this mark, so Sheets never
   reads a chunk as a number, a date or a formula. It is removed on read. */
var MARK = '~';

/* ------------------------------------------------------------ sheets ---- */

function ss_() {
  var id = prop_('SHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  throw fail_('not_configured', 'No data spreadsheet. Run setup() in the Apps Script editor.');
}

function sheet_(name, head) {
  var book = ss_();
  var sh = book.getSheetByName(name);
  if (!sh) {
    sh = book.insertSheet(name);
    if (head) { sh.appendRow(head); sh.setFrozenRows(1); }
  }
  return sh;
}

function docSheet_(coll) { return sheet_(coll, DOC_HEAD); }

function mark_(s) { return MARK + s; }
function unmark_(v) { v = String(v == null ? '' : v); return v.charAt(0) === MARK ? v.slice(1) : v; }

/* ------------------------------------------------------------ paths ----- */

var ID_RE = /^[A-Za-z0-9_.\-]{1,100}$/;

function parsePath_(path) {
  var p = String(path || '').split('/').filter(function (x) { return x !== ''; });
  if (p[0] === 'photos') {
    if (p.length < 3 || p[2] !== 'files' || !ID_RE.test(p[1]) || p.length > 4)
      throw fail_('invalid_argument', 'Bad photo path: ' + path);
    if (p[3] && !ID_RE.test(p[3])) throw fail_('invalid_argument', 'Bad photo id: ' + path);
    return { kind: 'photo', coll: 'photos/' + p[1] + '/files', indent: p[1], id: p[3] || null };
  }
  if (DOC_COLLS.indexOf(p[0]) >= 0 && p.length <= 2) {
    if (p[1] && !ID_RE.test(p[1])) throw fail_('invalid_argument', 'Bad document id: ' + path);
    return { kind: 'doc', coll: p[0], id: p[1] || null };
  }
  throw fail_('invalid_argument', 'Unknown path: ' + path);
}

/* ------------------------------------------------------------ revision -- */

function currentRev_() {
  var c = CacheService.getScriptCache().get('spm.rev');
  if (c) return Number(c);
  var v = Number(prop_('REV')) || 0;
  CacheService.getScriptCache().put('spm.rev', String(v), 21600);
  return v;
}

/* Only ever called while holding the script lock. */
function nextRev_() {
  var v = (Number(prop_('REV')) || 0) + 1;
  setProp_('REV', v);
  CacheService.getScriptCache().put('spm.rev', String(v), 21600);
  return v;
}

/* ------------------------------------------------------------ documents - */

function readDocs_(coll) {
  var values = docSheet_(coll).getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var v = values[r];
    var id = unmark_(v[0]);
    if (!id) continue;
    var n = Number(v[4]) || 0, json = '';
    for (var c = 0; c < n; c++) json += unmark_(v[5 + c]);
    var data = null;
    try { data = JSON.parse(json); } catch (e) { data = null; }
    out.push({ id: id, rev: Number(v[1]) || 0, data: data, row: r + 1, width: 5 + n });
  }
  return out;
}

function findDoc_(coll, id) {
  var docs = readDocs_(coll);
  for (var i = 0; i < docs.length; i++) if (docs[i].id === id) return docs[i];
  return null;
}

function writeDoc_(coll, id, data, who, existing) {
  var json = JSON.stringify(data == null ? {} : data);
  var chunks = [];
  for (var i = 0; i < json.length; i += CHUNK) chunks.push(mark_(json.slice(i, i + CHUNK)));
  if (!chunks.length) chunks.push(mark_('{}'));
  var rev = nextRev_();
  var row = [mark_(id), rev, new Date().toISOString(), who, chunks.length].concat(chunks);
  var sh = docSheet_(coll);
  if (existing) {
    // Blank any cells the previous, longer body used.
    while (row.length < existing.width) row.push('');
    sh.getRange(existing.row, 1, 1, row.length).setValues([row]);
  } else {
    sh.appendRow(row);
  }
  return rev;
}

function deleteDoc_(coll, existing, who) {
  docSheet_(coll).deleteRow(existing.row);
  var rev = nextRev_();
  sheet_('deleted', DELETED_HEAD).appendRow([coll, mark_(existing.id), rev, new Date().toISOString(), who]);
  return rev;
}

/* ------------------------------------------------------------ photos ---- */

function photoFolder_() {
  var id = prop_('PHOTO_FOLDER_ID');
  if (!id) throw fail_('not_configured', 'No photo folder. Run setup().');
  return DriveApp.getFolderById(id);
}

function photoRows_(indent) {
  var values = sheet_('photos', PHOTO_HEAD).getDataRange().getValues();
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var v = values[r];
    if (!v[0]) continue;
    var ind = unmark_(v[1]);
    if (indent && ind !== indent) continue;
    out.push({ id: unmark_(v[0]), indent: ind, rev: Number(v[2]) || 0,
               fileId: unmark_(v[3]), row: r + 1 });
  }
  return out;
}

function readPhoto_(row) {
  try { return JSON.parse(DriveApp.getFileById(row.fileId).getBlob().getDataAsString()); }
  catch (e) { return null; }
}

function writePhoto_(indent, id, data, who, existing) {
  var json = JSON.stringify(data || {});
  if (json.length > 8 * 1024 * 1024) throw fail_('invalid_argument', 'That image is too large to store.');
  var rev = nextRev_();
  var name = indent + '__' + id + '.json';
  var sh = sheet_('photos', PHOTO_HEAD);
  if (existing) {
    try { DriveApp.getFileById(existing.fileId).setTrashed(true); } catch (e) {}
  }
  var file = photoFolder_().createFile(name, json, 'application/json');
  var row = [mark_(id), mark_(indent), rev, mark_(file.getId()), new Date().toISOString(), who];
  if (existing) sh.getRange(existing.row, 1, 1, row.length).setValues([row]);
  else sh.appendRow(row);
  return rev;
}

function deletePhoto_(existing, who) {
  try { DriveApp.getFileById(existing.fileId).setTrashed(true); } catch (e) {}
  sheet_('photos', PHOTO_HEAD).deleteRow(existing.row);
  var rev = nextRev_();
  sheet_('deleted', DELETED_HEAD).appendRow(['photos/' + existing.indent + '/files',
    mark_(existing.id), rev, new Date().toISOString(), who]);
  return rev;
}

/* ------------------------------------------------------------ rules ----- */
/* The same split the page was designed around, enforced here where the page
   cannot reach it:
     read                 every active account
     request / progress   owner and admin (anyone who can edit)
     release              the approver seat only — except that a new indent
                          may be created with nothing released, and an edit
                          that leaves the released quantities untouched is
                          allowed, so raising and re-saving an indent works
     delete an indent     the approver seat only (it removes the release)
     photos               anyone who can edit
     team list            owner only                                           */

function canEdit_(me) { return me.level === 'owner' || me.level === 'admin'; }
function isApprover_(me) { return me.seat === APPROVER_SEAT && canEdit_(me); }

function canon_(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return '[' + v.map(canon_).join(',') + ']';
  return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + canon_(v[k]); }).join(',') + '}';
}

function linesAllZero_(lines) {
  lines = lines || {};
  return Object.keys(lines).every(function (k) { return !(Number(lines[k]) > 0); });
}

function refuse_(msg) { return fail_('invalid_argument', msg); }

function checkWrite_(me, target, op, data, existing) {
  if (!canEdit_(me)) throw refuse_('Your account is read only.');
  if (target.kind === 'photo') return;
  var coll = target.coll;
  if (op === 'del') {
    if (coll === 'config' && me.level !== 'owner') throw refuse_('Only an owner can change the team list.');
    if (coll !== 'config' && !isApprover_(me))
      throw refuse_('Deleting an indent for good is limited to the approver.');
    return;
  }
  if (coll === 'config' && me.level !== 'owner') throw refuse_('Only an owner can change the team list.');
  if (coll === 'release' && !isApprover_(me)) {
    var d = data || {};
    if (!existing) {
      if (!linesAllZero_(d.lines)) throw refuse_('Releasing material is limited to the approver.');
    } else {
      var old = existing.data || {};
      if (canon_(old.lines || {}) !== canon_(d.lines || {}) || canon_(old.prev || null) !== canon_(d.prev || null))
        throw refuse_('Releasing material is limited to the approver.');
    }
  }
}

/* ------------------------------------------------------------ operations  */

function applyOp_(me, op) {
  var target = parsePath_(op.path);
  var kind = op.op;
  if (kind === 'add') {
    if (target.kind !== 'photo' || target.id) throw fail_('invalid_argument', 'add() is only for a photo collection.');
    target.id = Utilities.getUuid().replace(/-/g, '').slice(0, 20);
    kind = 'set';
  }
  if (!target.id) throw fail_('invalid_argument', 'A document path is needed: ' + op.path);

  var existing = target.kind === 'photo'
    ? (photoRows_(target.indent).filter(function (r) { return r.id === target.id; })[0] || null)
    : findDoc_(target.coll, target.id);

  if (kind === 'set') {
    if (op.data === null || typeof op.data !== 'object' || Array.isArray(op.data))
      throw fail_('invalid_argument', 'A document must be an object.');
    checkWrite_(me, target, 'set', op.data, existing);
    var rev = target.kind === 'photo'
      ? writePhoto_(target.indent, target.id, op.data, me.email, existing)
      : writeDoc_(target.coll, target.id, op.data, me.email, existing);
    if (target.coll === 'release') audit_(me.email, 'release', target.id, canon_((op.data || {}).lines || {}));
    return { id: target.id, rev: rev };
  }
  if (kind === 'del') {
    checkWrite_(me, target, 'del', null, existing);
    if (!existing) return { id: target.id, rev: currentRev_() };
    var r2 = target.kind === 'photo' ? deletePhoto_(existing, me.email) : deleteDoc_(target.coll, existing, me.email);
    audit_(me.email, 'delete', op.path, '');
    return { id: target.id, rev: r2 };
  }
  throw fail_('invalid_argument', 'Unknown operation ' + op.op);
}

/* Many writes in one request. Each succeeds or fails on its own, exactly as
   separate writes would — the page relies on that (a release refused does
   not undo the progress saved beside it). */
function batch_(me, ops) {
  if (!Array.isArray(ops) || !ops.length) return { results: [], rev: currentRev_() };
  if (ops.length > 50) throw fail_('invalid_argument', 'Too many writes in one request.');
  var results = ops.map(function (op) {
    try { var r = applyOp_(me, op); return { ok: true, id: r.id, rev: r.rev }; }
    catch (e) { return { ok: false, code: e.spmCode || 'internal', message: e.message }; }
  });
  return { results: results, rev: currentRev_() };
}

function getPath_(me, path) {
  var t = parsePath_(path);
  if (t.kind === 'photo' && !t.id) {
    return { docs: photoRows_(t.indent).map(function (r) { return { id: r.id, data: readPhoto_(r) }; })
                                       .filter(function (d) { return d.data; }) };
  }
  if (t.kind === 'photo') {
    var row = photoRows_(t.indent).filter(function (r) { return r.id === t.id; })[0];
    var pd = row ? readPhoto_(row) : null;
    return { exists: !!pd, data: pd };
  }
  if (!t.id) return { docs: readDocs_(t.coll).filter(function (d) { return d.data; })
                                              .map(function (d) { return { id: d.id, data: d.data }; }) };
  var d = findDoc_(t.coll, t.id);
  return { exists: !!(d && d.data), data: d ? d.data : null };
}

/* What changed in each collection since the revision the page last saw.
   since = 0 (or older than the oldest tombstone kept) returns everything,
   flagged full, so the page replaces its copy rather than merging. */
function pull_(me, wants) {
  var rev = currentRev_();
  var floor = Number(prop_('TOMB_FLOOR')) || 0;
  var deleted = null;
  var out = {};
  (wants || []).slice(0, 20).forEach(function (w) {
    var since = Number(w.since) || 0;
    var t = parsePath_(w.coll);
    if (t.id) throw fail_('invalid_argument', 'pull() takes collections, not documents.');
    var full = since <= 0 || since < floor;
    var docs;
    if (t.kind === 'photo') {
      docs = photoRows_(t.indent).filter(function (r) { return full || r.rev > since; })
        .map(function (r) { return { id: r.id, data: readPhoto_(r) }; });
    } else {
      docs = readDocs_(t.coll).filter(function (d) { return full || d.rev > since; })
        .map(function (d) { return { id: d.id, data: d.data }; });
    }
    var gone = [];
    if (!full) {
      if (!deleted) deleted = sheet_('deleted', DELETED_HEAD).getDataRange().getValues().slice(1);
      deleted.forEach(function (v) {
        if (String(v[0]) === t.coll && Number(v[2]) > since) gone.push(unmark_(v[1]));
      });
    }
    out[t.coll] = { full: full, docs: docs.filter(function (d) { return d.data; }), deleted: gone };
  });
  return { rev: rev, colls: out };
}

/* ------------------------------------------------------------ audit ----- */

function audit_(who, what, target, detail) {
  try {
    sheet_('audit', AUDIT_HEAD).appendRow([new Date().toISOString(), who || '', what,
      mark_(String(target || '')), mark_(String(detail || '').slice(0, 2000))]);
  } catch (e) { /* the audit trail must never block the work */ }
}
