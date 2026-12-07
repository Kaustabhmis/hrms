/* In-memory stand-ins for the Google services the backend uses, so the real
 * .gs files can be run and tested with plain Node — no Google account.
 *
 * Only the calls the backend makes are modelled, and they behave the way
 * the real ones do where it matters: getValues() returns a 2-D array padded
 * to the sheet's width, deleteRow() shifts rows up, computeDigest-style
 * functions return signed bytes, script locks serialise.
 */
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function signed(buf) { return Array.from(buf, (b) => (b > 127 ? b - 256 : b)); }
function toBuf(v) {
  if (Array.isArray(v)) return Buffer.from(v.map((b) => b & 255));
  if (Buffer.isBuffer(v)) return v;
  return Buffer.from(String(v), 'utf8');
}

class Range {
  constructor(sheet, row, col, nr, nc) { Object.assign(this, { sheet, row, col, nr, nc }); }
  getValues() {
    const out = [];
    for (let r = 0; r < this.nr; r++) {
      const src = this.sheet.rows[this.row - 1 + r] || [];
      const line = [];
      for (let c = 0; c < this.nc; c++) { const v = src[this.col - 1 + c]; line.push(v === undefined ? '' : v); }
      out.push(line);
    }
    return out;
  }
  setValues(vals) {
    if (vals.length !== this.nr || vals.some((v) => v.length !== this.nc)) throw new Error('setValues: size mismatch');
    vals.forEach((line, r) => {
      const idx = this.row - 1 + r;
      while (this.sheet.rows.length <= idx) this.sheet.rows.push([]);
      line.forEach((v, c) => {
        if (typeof v === 'string' && v.length > 50000) throw new Error('Cell over 50000 characters');
        this.sheet.rows[idx][this.col - 1 + c] = this.sheet.coerce(v);
      });
    });
    return this;
  }
  setNumberFormat() { return this; }
}

class Sheet {
  constructor(name) { this.name = name; this.rows = []; }
  /* Sheets turns number-like and formula-like text into other things; the
     store guards against that, so the mock does it too. */
  coerce(v) {
    if (typeof v !== 'string') return v;
    if (/^=/.test(v)) return '#FORMULA!';
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    return v;
  }
  getName() { return this.name; }
  width() { return this.rows.reduce((w, r) => Math.max(w, r.length), 0); }
  getLastRow() { let n = this.rows.length; while (n && !(this.rows[n - 1] || []).some((x) => x !== '' && x !== undefined)) n--; return n; }
  getLastColumn() { return this.width(); }
  getDataRange() { return new Range(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.width())); }
  getRange(r, c, nr, nc) { return new Range(this, r, c, nr || 1, nc || 1); }
  appendRow(vals) {
    const n = this.getLastRow();
    this.rows.length = n;
    this.rows.push([]);
    new Range(this, n + 1, 1, 1, vals.length).setValues([vals]);
    return this;
  }
  deleteRow(r) { this.rows.splice(r - 1, 1); }
  setFrozenRows() {}
  clear() { this.rows = []; return this; }
}

class Spreadsheet {
  constructor(id, name) { this.id = id; this.name = name; this.sheets = []; }
  getId() { return this.id; }
  getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id + '/edit'; }
  getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; }
  getSheets() { return this.sheets.slice(); }
  insertSheet(n) { const s = new Sheet(n); this.sheets.push(s); return s; }
  deleteSheet(s) { this.sheets = this.sheets.filter((x) => x !== s); }
}

function createGas(opts) {
  opts = opts || {};
  const state = { props: {}, cache: {}, books: {}, files: {}, folders: {}, mail: [], drafts: [], fetches: [], seq: 0 };
  const newId = (p) => p + (++state.seq).toString(36) + crypto.randomBytes(4).toString('hex');
  const now = () => (opts.now ? opts.now() : Date.now());

  function fileObj(id) {
    const f = state.files[id];
    if (!f) throw new Error('No file ' + id);
    return {
      getId: () => id,
      getBlob: () => ({ getDataAsString: () => f.content }),
      setTrashed: (t) => { f.trashed = !!t; },
      isTrashed: () => !!f.trashed,
      getDateCreated: () => new Date(f.created),
      makeCopy: (name, folder) => { const nid = newId('copy'); state.files[nid] = { ...f, name, folder: folder.getId(), created: now() }; return fileObj(nid); }
    };
  }
  function folderObj(id) {
    if (!state.folders[id]) throw new Error('No folder ' + id);
    return {
      getId: () => id,
      createFile: (name, content) => { const fid = newId('f'); state.files[fid] = { name, content: String(content), folder: id, created: now() }; return fileObj(fid); },
      getFiles: () => {
        const ids = Object.keys(state.files).filter((k) => state.files[k].folder === id && !state.files[k].trashed);
        let i = 0;
        return { hasNext: () => i < ids.length, next: () => fileObj(ids[i++]) };
      }
    };
  }

  let lockHeld = false;
  const g = {
    console,
    Logger: { log: (m) => { (opts.log || (() => {}))(m); } },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (k in state.props ? state.props[k] : null),
      setProperty: (k, v) => { state.props[k] = String(v); },
      deleteProperty: (k) => { delete state.props[k]; }
    }) },
    CacheService: { getScriptCache: () => ({
      get: (k) => { const e = state.cache[k]; return e && e.exp > now() ? e.v : null; },
      put: (k, v, s) => { if (String(v).length > 100000) throw new Error('Cache value too large'); state.cache[k] = { v: String(v), exp: now() + (s || 600) * 1000 }; },
      remove: (k) => { delete state.cache[k]; }
    }) },
    LockService: { getScriptLock: () => ({
      tryLock: () => { if (lockHeld) return false; lockHeld = true; return true; },
      waitLock: () => { if (lockHeld) throw new Error('lock'); lockHeld = true; },
      releaseLock: () => { lockHeld = false; }
    }) },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      computeHmacSha256Signature: (value, key) => signed(crypto.createHmac('sha256', toBuf(key)).update(toBuf(value)).digest()),
      base64Encode: (v) => toBuf(v).toString('base64'),
      base64EncodeWebSafe: (v) => toBuf(v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      base64Decode: (s) => signed(Buffer.from(String(s), 'base64')),
      base64DecodeWebSafe: (s) => signed(Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
      newBlob: (v) => ({ getBytes: () => signed(toBuf(v)), getDataAsString: () => toBuf(v).toString('utf8') }),
      parseCsv: (csv) => parseCsv(csv),
      formatDate: (d) => new Date(d).toISOString().slice(0, 10),
      sleep: () => {}
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => null,
      openById: (id) => { if (!state.books[id]) throw new Error('No spreadsheet ' + id); return state.books[id]; },
      create: (name) => {
        const id = newId('ss');
        const b = new Spreadsheet(id, name); b.insertSheet('Sheet1');
        state.books[id] = b; state.files[id] = { name, content: '', created: now(), spreadsheet: true };
        return b;
      }
    },
    DriveApp: {
      createFolder: (name) => { const id = newId('dir'); state.folders[id] = { name }; return folderObj(id); },
      getFolderById: folderObj,
      getFileById: fileObj
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (t) => ({ _text: t, setMimeType() { return this; }, getContent() { return this._text; } })
    },
    HtmlService: {
      createHtmlOutput: (h) => ({ _html: h, getContent() { return this._html; } }),
      createHtmlOutputFromFile: (name) => {
        if (!opts.htmlFiles || !opts.htmlFiles[name]) throw new Error('No HTML file ' + name);
        const page = { _html: fs.readFileSync(opts.htmlFiles[name], 'utf8'), getContent() { return this._html; },
                       setTitle() { return page; }, addMetaTag() { return page; } };
        return page;
      }
    },
    MailApp: {
      sendEmail: (o) => { state.mail.push(o); },
      getRemainingDailyQuota: () => 100
    },
    GmailApp: { createDraft: (to, subject, body, o) => { state.drafts.push({ to, subject, body, ...o }); } },
    UrlFetchApp: {
      fetch: (url, o) => {
        state.fetches.push({ url, o });
        const r = opts.fetch ? opts.fetch(url, o) : { status: 500, body: '{}' };
        return { getResponseCode: () => r.status, getContentText: () => r.body };
      }
    },
    Session: { getScriptTimeZone: () => 'Asia/Kolkata',
               getEffectiveUser: () => ({ getEmail: () => opts.effectiveUser || '' }) },
    ScriptApp: { getProjectTriggers: () => [], WeekDay: { SUNDAY: 'SUNDAY' },
                 getService: () => ({ getUrl: () => (opts.serviceUrl ? opts.serviceUrl() : 'https://script.google.com/macros/s/TEST/exec') }) }
  };

  const ctx = vm.createContext(g);
  const dir = path.join(__dirname, '..');
  const files = opts.files || ['Config.gs', 'Auth.gs', 'Store.gs', 'Services.gs', 'Code.gs'].map((f) => path.join(dir, f));
  files.forEach((f) => { vm.runInContext(fs.readFileSync(f, 'utf8'), ctx, { filename: path.basename(f) }); });
  return { ctx, state };
}

function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

module.exports = { createGas };
