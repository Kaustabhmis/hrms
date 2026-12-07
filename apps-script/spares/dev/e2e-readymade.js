#!/usr/bin/env node
/* The ready-made project as delivered: the generated Code.gs, with the web
 * app address serving the generated Index.html, which reaches the backend
 * through google.script.run. Build it first:
 *   node apps-script/spares/build-readymade.js && node apps-script/spares/dev/e2e-readymade.js
 */
'use strict';
const assert = require('assert');
const { chromium } = require('playwright');
const { startEmulator } = require('./emulator');

(async () => {
  const em = await startEmulator({ quiet: true, readymade: true, ownerEmail: 'production@example.com' });
  const url = 'http://127.0.0.1:' + em.port + '/exec';
  const browser = await chromium.launch();
  const errors = [];
  const ok = (s) => console.log('  ok   ' + s);
  try {
    assert.ok(em.ownerPassword, 'setup() created the owner from the account running it');
    assert.ok(em.ctx.findMember_('production@example.com'));
    ok('setup() with nothing edited makes the account running it the owner');

    const page = await (await browser.newContext({ viewport: { width: 1360, height: 860 } })).newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
    await page.waitForSelector('#spmPw');
    assert.strictEqual(await page.$('#spmChooseLocal'), null, 'no setup choice: the register knows its backend');
    assert.strictEqual(await page.$('#spmChange'), null);
    ok('the web app address opens the register straight at sign-in');

    await page.fill('#spmEmail', 'production@example.com');
    await page.fill('#spmPw', em.ownerPassword);
    await page.click('#spmGo');
    await page.waitForSelector('#spmNew');
    await page.fill('#spmNew', 'Release2026'); await page.fill('#spmNew2', 'Release2026');
    await page.click('#spmSave');
    await page.waitForFunction(() => document.getElementById('spmOv').hidden);
    await page.waitForFunction(() => document.getElementById('levelTag').textContent === 'Owner');
    ok('sign-in and password change through google.script.run');

    await page.click('#newBtn');
    await page.selectOption('#fCompanySel', '__other__').catch(() => {});
    if (await page.isVisible('#fCompany')) await page.fill('#fCompany', 'Acme Packaging Ltd');
    await page.fill('#fPaste', 'Code\tDescription\tQty\nBR-6204\tBall bearing\t8\nMT-1\tGeared motor\t2');
    await page.click('#pasteBtn');
    await page.waitForSelector('#reviewWrap:not([hidden])');
    await page.click('#sendApproval');
    await page.waitForFunction(() => document.getElementById('intake').hidden);
    const id = em.ctx.readDocs_('indents')[0].id;
    await page.click('[data-id="' + id + '"]');
    await page.click('[data-act="approve"]');
    for (let i = 0; i < 40 && !Object.values(em.ctx.findDoc_('release', id).data.lines).every((v) => v > 0); i++) await page.waitForTimeout(150);
    assert.ok(Object.values(em.ctx.findDoc_('release', id).data.lines).every((v) => v > 0));
    ok('raise an indent and release it; both stored by the backend');

    await page.click('#spmChipBtn');
    await page.click('#spmMOut');
    await page.waitForSelector('#spmPw');
    ok('sign out reopens the web app at the sign-in screen');

    if (errors.length) throw new Error('Page errors: ' + errors.join(' | '));
    console.log('\nready-made project: all checks passed');
  } catch (e) {
    console.error('FAILED: ' + (e && e.stack || e)); process.exitCode = 1;
  } finally { await browser.close(); em.server.close(); }
})();
