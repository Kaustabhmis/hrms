#!/usr/bin/env node
/* Tests for the Apps Script backend, run against the real .gs files.
 *
 *   node apps-script/spares/dev/test.js
 *
 * Covers sign-in, the one-time password, the seat rules (above all: only the
 * approver may release material or delete an indent), incremental sync,
 * photos, large documents, mail, the sheet copy and the Claude reader.
 */
'use strict';
const assert = require('assert');
const { createGas } = require('./gas-mock');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.stack || e).split('\n').slice(0, 3).join('\n       ')); }
}

let claudeReply = null;
const { ctx, state } = createGas({ fetch: () => claudeReply });
ctx.SPM.OWNER_EMAIL = 'Amitabha@Example.com';
const report = ctx.setup();
const ownerTemp = report.match(/ONE-TIME PASSWORD: (\S+)/)[1];

function post(body) { return JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent()); }
function ok(body) { const r = post(body); assert.strictEqual(r.ok, true, JSON.stringify(r)); return r; }
function no(body, code) { const r = post(body); assert.strictEqual(r.ok, false, 'expected refusal: ' + JSON.stringify(r)); if (code) assert.strictEqual(r.code, code, r.message); return r; }

const tok = {};
function signInAs(email, temp, final) {
  const r = ok({ action: 'login', email, password: temp });
  assert.strictEqual(r.me.mustChange, true);
  const c = ok({ action: 'changePassword', token: r.token, oldPassword: temp, newPassword: final });
  return c.token;
}

console.log('setup and accounts');
test('setup is safe to run twice and keeps the password', () => {
  const again = ctx.setup();
  assert.ok(/already exists/.test(again));
  assert.ok(!/ONE-TIME/.test(again));
});
test('health answers without a token', () => {
  const r = ok({ action: 'health' });
  assert.strictEqual(r.service, 'spare-management');
  assert.strictEqual(r.configured, true);
});
test('wrong password and unknown address give the same message', () => {
  const a = no({ action: 'login', email: 'amitabha@example.com', password: 'nope' }, 'unauthenticated');
  const b = no({ action: 'login', email: 'ghost@example.com', password: 'nope' }, 'unauthenticated');
  assert.strictEqual(a.message, b.message);
});
test('one-time password must be replaced before anything else', () => {
  const r = ok({ action: 'login', email: 'AMITABHA@example.com ', password: ownerTemp });
  no({ action: 'pull', token: r.token, colls: [{ coll: 'indents', since: 0 }] }, 'must_change_password');
  no({ action: 'changePassword', token: r.token, oldPassword: ownerTemp, newPassword: 'short' }, 'invalid_argument');
  const c = ok({ action: 'changePassword', token: r.token, oldPassword: ownerTemp, newPassword: 'Release2026' });
  tok.amitabha = c.token;
  assert.strictEqual(c.me.seat, 'amitabha');
  assert.strictEqual(c.me.level, 'owner');
  no({ action: 'me', token: r.token }, 'unauthenticated');   // the old token is dead
});
test('owner adds people; seat decides level where it must', () => {
  const add = (email, seat, level) => ok({ action: 'members.save', token: tok.amitabha, email, name: seat, seat, level });
  const k = add('kabita@example.com', 'kabita', 'admin');
  assert.ok(k.tempPassword && k.tempPassword.length === 12);
  tok.kabita = signInAs('kabita@example.com', k.tempPassword, 'Kabita2026x');
  tok.dipu = signInAs('dipu@example.com', add('dipu@example.com', 'dipu', 'admin').tempPassword, 'Dipu2026xx');
  const v = add('viewer@example.com', 'viewer', 'owner');
  assert.strictEqual(v.member.level, 'interact');
  tok.viewer = signInAs('viewer@example.com', v.tempPassword, 'Viewer2026');
});
test('only an owner manages access', () => {
  no({ action: 'members.list', token: tok.kabita }, 'invalid_argument');
  no({ action: 'members.save', token: tok.kabita, email: 'x@example.com', seat: 'dipu' }, 'invalid_argument');
  assert.strictEqual(ok({ action: 'members.list', token: tok.amitabha }).members.length, 4);
});
test('the last owner cannot be demoted or removed', () => {
  no({ action: 'members.save', token: tok.amitabha, email: 'amitabha@example.com', seat: 'kabita', level: 'admin' }, 'invalid_argument');
  no({ action: 'members.remove', token: tok.amitabha, email: 'amitabha@example.com' }, 'invalid_argument');
});
test('repeated wrong passwords lock the address', () => {
  for (let i = 0; i < 8; i++) no({ action: 'login', email: 'dipu@example.com', password: 'bad' });
  no({ action: 'login', email: 'dipu@example.com', password: 'Dipu2026xx' }, 'rate_limited');
  ctx.CacheService.getScriptCache().remove('spm.fail.dipu@example.com');
  ok({ action: 'login', email: 'dipu@example.com', password: 'Dipu2026xx' });
});
test('a tampered token is refused', () => {
  const t = tok.kabita.slice(0, -2) + (tok.kabita.slice(-2) === 'AA' ? 'BB' : 'AA');
  no({ action: 'me', token: t }, 'unauthenticated');
  no({ action: 'ping', token: 'garbage' }, 'unauthenticated');
});

console.log('the seat rules');
const ID = 'lq8x2abcd';
const reqBody = { no: 'IND-0042', company: 'Acme', items: [{ k: 'l0', code: '0042', desc: 'Bearing', req: 8, route: 'direct' },
                                                            { k: 'l1', code: '=SUM(A1)', desc: 'Motor', req: 2, route: 'assembly' }] };
const zeroRel = { lines: { l0: 0, l1: 0 }, prev: null, at: 1, by: 'Kabita' };
const prog = { lines: { l0: { status: 'pending' } }, stage: 'pending_approval', history: [] };
function batch(t, ops) { return ok({ action: 'batch', token: t, ops }).results; }

test('the raiser creates an indent with nothing released', () => {
  const r = batch(tok.kabita, [
    { op: 'set', path: 'indents/' + ID, data: reqBody },
    { op: 'set', path: 'release/' + ID, data: zeroRel },
    { op: 'set', path: 'progress/' + ID, data: prog }]);
  assert.deepStrictEqual(r.map((x) => x.ok), [true, true, true]);
});
test('codes that look like numbers or formulas come back exactly', () => {
  const d = ok({ action: 'get', token: tok.dipu, path: 'indents/' + ID });
  assert.strictEqual(d.data.items[0].code, '0042');
  assert.strictEqual(d.data.items[1].code, '=SUM(A1)');
});
test('nobody but the approver can release — not even with an otherwise valid save', () => {
  const r = batch(tok.kabita, [
    { op: 'set', path: 'progress/' + ID, data: { ...prog, stage: 'open' } },
    { op: 'set', path: 'release/' + ID, data: { lines: { l0: 8, l1: 2 }, prev: null } }]);
  assert.strictEqual(r[0].ok, true, 'progress is saved on its own');
  assert.strictEqual(r[1].ok, false);
  assert.strictEqual(r[1].code, 'invalid_argument');
});
test('a new indent cannot be created already released by a non-approver', () => {
  const r = batch(tok.dipu, [{ op: 'set', path: 'release/sneaky1', data: { lines: { l0: 5 } } }]);
  assert.strictEqual(r[0].ok, false);
});
test('re-saving the release unchanged is allowed for an editor', () => {
  const r = batch(tok.dipu, [{ op: 'set', path: 'release/' + ID, data: { lines: { l1: 0, l0: 0 }, prev: null, at: 99, by: 'Dipu' } }]);
  assert.strictEqual(r[0].ok, true, JSON.stringify(r));
});
test('the approver releases', () => {
  const r = batch(tok.amitabha, [{ op: 'set', path: 'release/' + ID, data: { lines: { l0: 8, l1: 2 }, prev: { l0: 0, l1: 0 } } }]);
  assert.strictEqual(r[0].ok, true);
});
test('read-only accounts read but cannot write anything', () => {
  const p = ok({ action: 'pull', token: tok.viewer, colls: [{ coll: 'indents', since: 0 }] });
  assert.strictEqual(p.colls.indents.docs.length, 1);
  const r = batch(tok.viewer, [{ op: 'set', path: 'progress/' + ID, data: prog }]);
  assert.strictEqual(r[0].ok, false);
  no({ action: 'mail', token: tok.viewer, tool: 'send_message', args: { to: ['a@b.co'] } }, 'invalid_argument');
});
test('only an owner edits the team list', () => {
  assert.strictEqual(batch(tok.kabita, [{ op: 'set', path: 'config/team', data: { dipu: { name: 'X' } } }])[0].ok, false);
  assert.strictEqual(batch(tok.amitabha, [{ op: 'set', path: 'config/team', data: { dipu: { name: 'Dipu Das', email: 'd@example.com' } } }])[0].ok, true);
});
test('only the approver deletes an indent for good', () => {
  assert.strictEqual(batch(tok.kabita, [{ op: 'del', path: 'release/' + ID }])[0].ok, false);
  assert.strictEqual(batch(tok.kabita, [{ op: 'del', path: 'indents/' + ID }])[0].ok, false);
});
test('bad paths are refused, not guessed at', () => {
  const r = batch(tok.amitabha, [{ op: 'set', path: 'members/x', data: {} }, { op: 'set', path: 'indents/../x', data: {} },
                                 { op: 'set', path: 'indents/a', data: [1, 2] }]);
  assert.ok(r.every((x) => !x.ok));
});

console.log('sync, photos and size');
test('pull since a revision returns only what changed, and deletions', () => {
  const p0 = ok({ action: 'pull', token: tok.dipu, colls: [{ coll: 'indents', since: 0 }, { coll: 'progress', since: 0 }] });
  const rev = p0.rev;
  assert.strictEqual(p0.colls.indents.full, true);
  const p1 = ok({ action: 'pull', token: tok.dipu, colls: [{ coll: 'indents', since: rev }] });
  assert.strictEqual(p1.colls.indents.docs.length, 0);
  batch(tok.kabita, [{ op: 'set', path: 'indents/second', data: { no: 'IND-2', items: [] } },
                     { op: 'set', path: 'release/second', data: { lines: {} } }]);
  const p2 = ok({ action: 'pull', token: tok.dipu, colls: [{ coll: 'indents', since: rev }] });
  assert.deepStrictEqual(p2.colls.indents.docs.map((d) => d.id), ['second']);
  assert.ok(ok({ action: 'ping', token: tok.dipu }).rev > rev);
  batch(tok.amitabha, [{ op: 'del', path: 'release/second' }, { op: 'del', path: 'indents/second' }]);
  const p3 = ok({ action: 'pull', token: tok.dipu, colls: [{ coll: 'indents', since: p2.rev }] });
  assert.deepStrictEqual(p3.colls.indents.deleted, ['second']);
});
test('a large indent is split across cells and read back whole', () => {
  const items = [];
  for (let i = 0; i < 900; i++) items.push({ k: 'l' + i, code: 'DE-' + i, desc: 'Line item with a long description number ' + i + ' '.repeat(60), req: i });
  batch(tok.kabita, [{ op: 'set', path: 'indents/big', data: { no: 'IND-BIG', items } }]);
  const d = ok({ action: 'get', token: tok.dipu, path: 'indents/big' });
  assert.strictEqual(d.data.items.length, 900);
  assert.strictEqual(d.data.items[899].code, 'DE-899');
  // shrinking it again must not leave stale chunks behind
  batch(tok.kabita, [{ op: 'set', path: 'indents/big', data: { no: 'IND-BIG', items: items.slice(0, 2) } }]);
  assert.strictEqual(ok({ action: 'get', token: tok.dipu, path: 'indents/big' }).data.items.length, 2);
});
test('photos are stored in Drive and listed per indent', () => {
  const big = 'data:image/jpeg;base64,' + 'A'.repeat(300000);
  const r = batch(tok.dipu, [{ op: 'add', path: 'photos/' + ID + '/files', data: { name: 'p.jpg', full: big, thumb: 'x' } }]);
  assert.strictEqual(r[0].ok, true);
  const list = ok({ action: 'get', token: tok.kabita, path: 'photos/' + ID + '/files' });
  assert.strictEqual(list.docs.length, 1);
  assert.strictEqual(list.docs[0].data.full.length, big.length);
  const pulled = ok({ action: 'pull', token: tok.kabita, colls: [{ coll: 'photos/' + ID + '/files', since: 0 }] });
  assert.strictEqual(pulled.colls['photos/' + ID + '/files'].docs.length, 1);
  assert.strictEqual(batch(tok.dipu, [{ op: 'del', path: 'photos/' + ID + '/files/' + r[0].id }])[0].ok, true);
  assert.strictEqual(ok({ action: 'get', token: tok.kabita, path: 'photos/' + ID + '/files' }).docs.length, 0);
});

console.log('mail, sheet copy, reader');
test('hand-off mail: draft and send, house address on cc', () => {
  ok({ action: 'mail', token: tok.kabita, tool: 'create_draft', args: { to: ['dipu@example.com'], cc: ['info@dynamicengineers.in'], subject: 'S', body: 'b', htmlBody: '<b>b</b>' } });
  assert.strictEqual(state.drafts.length, 1);
  ok({ action: 'mail', token: tok.kabita, tool: 'send_message', args: { to: ['dipu@example.com'], cc: ['info@dynamicengineers.in'], subject: 'S', body: 'b' } });
  assert.strictEqual(state.mail.slice(-1)[0].cc, 'info@dynamicengineers.in');
});
test('sheet copy: approver only, rewritten in place, codes kept as text', () => {
  const csv = Buffer.from('Code,Qty\n0042,8\n"A, B",2\n').toString('base64');
  no({ action: 'sheetSync', token: tok.kabita, args: { base64Content: csv } }, 'invalid_argument');
  const a = ok({ action: 'sheetSync', token: tok.amitabha, args: { title: 'T', base64Content: csv } });
  const b = ok({ action: 'sheetSync', token: tok.amitabha, args: { title: 'T', base64Content: csv } });
  assert.strictEqual(a.payload.id, b.payload.id);
  const sh = state.books[a.payload.id].getSheets()[0];
  assert.strictEqual(sh.rows[2][0], 'A, B');
});
test('reader is off until an API key is set', () => {
  no({ action: 'extract.info', token: tok.kabita }, 'sampling_disabled');
  no({ action: 'extract', token: tok.kabita, prompt: 'x' }, 'sampling_disabled');
});
test('reader parses the reply and maps refusals', () => {
  ctx.PropertiesService.getScriptProperties().setProperty('ANTHROPIC_API_KEY', 'test-key');
  ok({ action: 'extract.info', token: tok.kabita });
  claudeReply = { status: 200, body: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: '```json\n[{"code":"A","req":2}]\n```' }] }) };
  const r = ok({ action: 'extract', token: tok.kabita, prompt: 'read', images: [{ media_type: 'image/png', data: 'iVBORw0KGgo=' }] });
  assert.deepStrictEqual(r.result, [{ code: 'A', req: 2 }]);
  const sent = JSON.parse(state.fetches.slice(-1)[0].o.payload);
  assert.strictEqual(sent.model, 'claude-opus-5-5');
  assert.strictEqual(sent.messages[0].content[0].type, 'image');
  claudeReply = { status: 200, body: JSON.stringify({ stop_reason: 'refusal', content: [] }) };
  no({ action: 'extract', token: tok.kabita, prompt: 'read' }, 'refused');
  claudeReply = { status: 429, body: '{}' };
  no({ action: 'extract', token: tok.kabita, prompt: 'read' }, 'rate_limited');
  no({ action: 'extract', token: tok.viewer, prompt: 'read' }, 'invalid_argument');
});

console.log('access changes take effect at once');
test('disabling an account ends its sessions', () => {
  ok({ action: 'members.save', token: tok.amitabha, email: 'dipu@example.com', seat: 'dipu', level: 'admin', status: 'disabled' });
  const r = post({ action: 'me', token: tok.dipu });
  assert.strictEqual(r.ok, false);
  no({ action: 'login', email: 'dipu@example.com', password: 'Dipu2026xx' }, 'forbidden');
});
test('the audit tab records releases and access changes', () => {
  const rows = state.books[ctx.PropertiesService.getScriptProperties().getProperty('SHEET_ID')].getSheetByName('audit').rows;
  const what = rows.map((r) => r[2]);
  assert.ok(what.includes('release'));
  assert.ok(what.includes('member.add'));
  assert.ok(what.includes('member.change'));
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
