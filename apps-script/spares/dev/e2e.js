#!/usr/bin/env node
/* End-to-end: the real register in Chromium, talking to the real backend code
 * through the emulator, as two people at once.
 *
 *   node apps-script/spares/dev/e2e.js
 *
 * Needs Playwright with Chromium (require('playwright')).
 */
'use strict';
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { startEmulator } = require('./emulator');

const SHOTS = process.env.SPM_SHOTS || '';
async function shot(page, name) { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); }

(async () => {
  const em = await startEmulator({ quiet: true });
  const base = 'http://127.0.0.1:' + em.port;
  const api = base + '/exec';
  const browser = await chromium.launch();
  const errors = [];
  const steps = [];
  const step = (s) => { steps.push(s); console.log('  ok   ' + s); };
  function watch(page, who) {
    page.on('pageerror', (e) => errors.push(who + ': ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|cdnjs|ERR_|Failed to load resource/.test(m.text())) errors.push(who + ' console: ' + m.text()); });
  }
  async function toasts(page) { return page.evaluate(() => Array.from(document.querySelectorAll('.toast,#toast')).map((t) => t.textContent).join(' | ')); }

  try {
    /* ---------- the owner: first run, connect, one-time password ---------- */
    const ownerCtx = await browser.newContext({ viewport: { width: 1360, height: 860 } });
    const owner = await ownerCtx.newPage(); watch(owner, 'owner');
    await owner.goto(base + '/modules/spares/');
    await owner.click('#spmChooseRemote');
    await owner.fill('#spmUrl', api);
    await owner.click('#spmTest');
    await owner.waitForSelector('#spmPw');
    await shot(owner, '01-sign-in');
    await owner.fill('#spmEmail', em.ownerEmail);
    await owner.fill('#spmPw', em.ownerPassword);
    await owner.click('#spmGo');
    await owner.waitForSelector('#spmNew');
    await owner.fill('#spmNew', 'Release2026');
    await owner.fill('#spmNew2', 'Release2026');
    await owner.click('#spmSave');
    await owner.waitForFunction(() => document.getElementById('spmOv').hidden);
    await owner.waitForFunction(() => document.getElementById('levelTag').textContent === 'Owner');
    step('owner connects, signs in with the one-time password and sets their own');
    const ownerRoles = await owner.$$eval('#roleSel option', (o) => o.map((x) => x.value));
    assert.ok(ownerRoles.includes('amitabha') && ownerRoles.length === 6, ownerRoles.join());
    assert.strictEqual(await owner.$eval('#roleSel', (s) => s.value), 'amitabha');
    step('owner acts as the approver and may stand in for any seat');

    /* ---------- the owner adds Kabita from Manage access ---------- */
    await owner.click('#spmChipBtn');
    await owner.click('#spmMAccess');
    await owner.waitForSelector('#spmNEmail');
    await owner.fill('#spmNEmail', 'kabita@example.com');
    await owner.fill('#spmNName', 'Kabita Das');
    await owner.selectOption('#spmNSeat', 'kabita');
    await owner.click('#spmNAdd');
    await owner.waitForSelector('.spm-temp');
    const kTemp = (await owner.textContent('.spm-temp')).trim();
    await shot(owner, '02-manage-access');
    await owner.click('#spmClose');
    step('owner adds a person and is shown their one-time password once');

    /* ---------- Kabita, on another computer ---------- */
    const kCtx = await browser.newContext({ viewport: { width: 1360, height: 860 } });
    await kCtx.addInitScript((url) => { localStorage.setItem('spm.backend.v1', JSON.stringify({ mode: 'remote', apiUrl: url })); }, api);
    const kab = await kCtx.newPage(); watch(kab, 'kabita');
    await kab.goto(base + '/modules/spares/');
    await kab.waitForSelector('#spmPw');
    await kab.fill('#spmEmail', 'kabita@example.com');
    await kab.fill('#spmPw', kTemp);
    await kab.click('#spmGo');
    await kab.waitForSelector('#spmNew');
    await kab.fill('#spmNew', 'Kabita2026x'); await kab.fill('#spmNew2', 'Kabita2026x');
    await kab.click('#spmSave');
    await kab.waitForFunction(() => document.getElementById('spmOv').hidden);
    await kab.waitForFunction(() => document.getElementById('levelTag').textContent === 'Can edit');
    const kRoles = await kab.$$eval('#roleSel option', (o) => o.map((x) => x.value));
    assert.deepStrictEqual(kRoles, ['kabita']);
    assert.strictEqual(await kab.$eval('#roleSel', (s) => s.disabled), true);
    step('Kabita signs in elsewhere and is pinned to her own seat');

    /* ---------- Kabita raises an indent from pasted text ---------- */
    await kab.click('#newBtn');
    await kab.waitForSelector('#intake:not([hidden])');
    await kab.selectOption('#fCompanySel', '__other__').catch(() => {});
    if (await kab.isVisible('#fCompany')) await kab.fill('#fCompany', 'Acme Packaging Ltd');
    await kab.fill('#fProject', 'Bagging line M-42');
    await kab.fill('#fPaste', 'Material Code\tDescription\tQty\tRate\nBR-6204\tBall bearing 6204 ZZ\t8\t210\nMT-1P5\tGeared motor 1.5 kW\t2\t27600');
    await kab.click('#pasteBtn');
    await kab.waitForSelector('#reviewWrap:not([hidden])', { timeout: 15000 });
    await shot(kab, '03-intake');
    await kab.click('#sendApproval');
    await kab.waitForFunction(() => document.getElementById('intake').hidden, null, { timeout: 15000 }).catch(async () => {
      throw new Error('intake did not close: ' + await toasts(kab));
    });
    const stored = em.ctx.readDocs_('indents');
    assert.strictEqual(stored.length, 1, 'one indent in the sheet');
    const indentId = stored[0].id;
    assert.strictEqual(stored[0].data.items.length, 2);
    const routes = JSON.parse(JSON.stringify(stored[0].data.items.map((i) => i.route).sort()));
    assert.deepStrictEqual(routes, ['assembly', 'direct'], 'the motor goes to assembly: ' + JSON.stringify(stored[0].data.items));
    step('Kabita raises an indent; it lands in the Google Sheet with the motor routed to assembly');

    /* ---------- it reaches the owner's screen without a reload ---------- */
    await owner.evaluate(() => window.SPM_BACKEND.tick());
    await owner.waitForSelector('[data-id="' + indentId + '"]', { timeout: 10000 });
    step('the owner\'s open register picks it up without a reload');

    /* ---------- Kabita cannot release, even by calling the store herself ---------- */
    const refused = await kab.evaluate((id) => window.claude.use('db').then((db) =>
      db.doc('release/' + id).set({ lines: { l0: 8, l1: 2 }, prev: null }).then(() => 'saved', (e) => e.code)), indentId);
    assert.strictEqual(refused, 'invalid_argument');
    assert.ok(Object.values(em.ctx.findDoc_('release', indentId).data.lines).every((v) => v === 0));
    step('a release written by Kabita from the developer console is refused by the server');

    /* ---------- the owner approves and releases in the page ---------- */
    await owner.click('[data-id="' + indentId + '"]');
    await owner.waitForSelector('[data-act="approve"]');
    await shot(owner, '04-detail');
    await owner.click('[data-act="approve"]');
    await owner.waitForFunction((id) => true, indentId);
    let rel;
    for (let i = 0; i < 40; i++) {
      rel = em.ctx.findDoc_('release', indentId).data.lines;
      if (Object.values(rel).every((v) => v > 0)) break;
      await owner.waitForTimeout(150);
    }
    assert.ok(Object.values(rel).every((v) => v > 0), 'released: ' + JSON.stringify(rel));
    const progStage = em.ctx.findDoc_('progress', indentId).data.stage;
    assert.strictEqual(progStage, 'open');
    step('the approver presses "Approve all and release" and the release is stored');

    await kab.evaluate(() => window.SPM_BACKEND.tick());
    await kab.click('[data-id="' + indentId + '"]');
    await kab.waitForFunction(() => /In progress/.test(document.body.innerText), null, { timeout: 10000 });
    await shot(kab, '05-kabita-sees-release');
    step('Kabita\'s screen shows the indent in progress');

    /* ---------- team list, reload persistence ---------- */
    await owner.reload();
    await owner.waitForFunction(() => document.getElementById('spmOv').hidden);
    await owner.waitForSelector('[data-id="' + indentId + '"]', { timeout: 10000 });
    step('after a reload the owner is still signed in and the register reloads from the sheet');

    /* ---------- local mode works with no backend ---------- */
    const lCtx = await browser.newContext();
    const loc = await lCtx.newPage(); watch(loc, 'local');
    await loc.goto(base + '/modules/spares/');
    await loc.click('#spmChooseLocal');
    await loc.waitForFunction(() => document.getElementById('spmOv').hidden);
    await loc.click('#newBtn');
    await loc.selectOption('#fCompanySel', '__other__').catch(() => {});
    if (await loc.isVisible('#fCompany')) await loc.fill('#fCompany', 'Trial Co');
    await loc.fill('#fPaste', 'Code\tDescription\tQty\nX-1\tHex bolt M10\t50');
    await loc.click('#pasteBtn');
    await loc.waitForSelector('#reviewWrap:not([hidden])');
    await loc.click('#saveDraft');
    await loc.waitForFunction(() => document.getElementById('intake').hidden);
    await loc.reload();
    await loc.waitForFunction(() => document.querySelectorAll('[data-id]').length >= 1 &&
      !document.querySelector('[data-id="__sample__"]'), null, { timeout: 10000 });
    step('this-computer-only mode keeps a draft across a reload with no backend at all');

    /* ---------- sign out ---------- */
    await kab.click('#spmChipBtn');
    await kab.click('#spmMOut');
    await kab.waitForSelector('#spmPw');
    step('sign out returns to the sign-in screen');

    if (errors.length) throw new Error('Page errors:\n' + errors.join('\n'));
    console.log('\n' + steps.length + ' steps passed');
  } catch (e) {
    console.error('\nFAILED: ' + (e && e.stack || e));
    if (errors.length) console.error(errors.join('\n'));
    process.exitCode = 1;
  } finally {
    await browser.close();
    em.server.close();
  }
})();
