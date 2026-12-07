#!/usr/bin/env node
/* Run the Apps Script backend on your own machine, with no Google account.
 *
 *   node apps-script/spares/dev/emulator.js [port]
 *
 * It loads the real .gs files over in-memory stand-ins for Sheets, Drive,
 * Gmail and the rest (dev/gas-mock.js), serves the web app at /exec exactly
 * as Apps Script would (POST text/plain JSON, CORS open), and serves the repo
 * so the register opens at http://localhost:<port>/modules/spares/.
 *
 * It creates an owner account owner@example.com and prints its one-time
 * password. Mail is not sent — it is printed. Data lives in memory and is
 * gone when you stop it. This is for trying things out and for tests; the
 * real backend is the Apps Script project.
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createGas } = require('./gas-mock');

function startEmulator(opts) {
  opts = opts || {};
  const { ctx, state } = createGas({ log: opts.quiet ? () => {} : (m) => console.log('[setup] ' + m), fetch: opts.fetch });
  ctx.SPM.OWNER_EMAIL = opts.ownerEmail || 'owner@example.com';
  const report = ctx.setup();
  const temp = (report.match(/ONE-TIME PASSWORD: (\S+)/) || [])[1];
  const root = path.join(__dirname, '..', '..', '..');
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
                  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/exec') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      if (req.method === 'OPTIONS') { res.writeHead(405); res.end(); return; } // Apps Script cannot do preflight either
      if (req.method === 'GET') {
        const out = ctx.doGet({ parameter: Object.fromEntries(url.searchParams) });
        res.writeHead(200, { 'Content-Type': out._text !== undefined ? 'application/json' : 'text/html' });
        res.end(out.getContent());
        return;
      }
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const out = ctx.doPost({ postData: { contents: body, type: req.headers['content-type'] } });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(out.getContent());
        while (state.mail.length) { const m = state.mail.shift(); if (!opts.quiet) console.log('[mail] to ' + m.to + ': ' + m.subject); (opts.onMail || (() => {}))(m); }
      });
      return;
    }
    let file = path.normalize(path.join(root, decodeURIComponent(url.pathname)));
    if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    fs.readFile(file, (e, data) => {
      if (e) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    });
  });
  return new Promise((resolve) => {
    server.listen(opts.port || 0, '127.0.0.1', () => {
      resolve({ server, ctx, state, port: server.address().port, ownerEmail: ctx.SPM.OWNER_EMAIL, ownerPassword: temp });
    });
  });
}

module.exports = { startEmulator };

if (require.main === module) {
  const port = Number(process.argv[2]) || 8787;
  startEmulator({ port }).then((em) => {
    console.log('\nSpare Management emulator running.');
    console.log('  Register:  http://localhost:' + em.port + '/modules/spares/');
    console.log('  API URL:   http://localhost:' + em.port + '/exec   (paste this on the Connect screen)');
    console.log('  Owner:     ' + em.ownerEmail + '   one-time password: ' + em.ownerPassword + '\n');
  });
}
