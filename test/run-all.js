/* ============================================================================
 * run-all.js — Starts a static server, runs every suite, reports the total.
 *   npm test
 * ==========================================================================*/
'use strict';
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 8712;

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml'
};

function serve() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split('?')[0]);
      if (p === '/') p = '/index.html';
      /* Never serve outside the project directory. */
      const file = path.normalize(path.join(ROOT, p));
      if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end('forbidden'); }
      fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); return res.end('not found'); }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.on('error', e => {
      /* Something is already serving the port — fine, use it. */
      if (e.code === 'EADDRINUSE') resolve(null); else reject(e);
    });
    server.listen(PORT, () => resolve(server));
  });
}

const SUITES = [
  { name: 'Simulation (40 matches)', cmd: ['test/sim.test.js', '--matches', '40'], needsBrowser: false },
  { name: 'Browser', cmd: ['test/browser.test.js'], needsBrowser: true },
  { name: 'Mobile / touch', cmd: ['test/mobile.test.js'], needsBrowser: true },
  { name: 'Playthrough (3 matches)', cmd: ['test/playthrough.test.js'], needsBrowser: true }
];

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

(async () => {
  const server = await serve();
  const haveChrome = fs.existsSync(CHROME);
  if (!haveChrome) {
    console.log('\n! Chrome not found at ' + CHROME + ' — browser suites will be skipped.\n');
  }

  const results = [];
  for (const s of SUITES) {
    if (s.needsBrowser && !haveChrome) { results.push({ name: s.name, skipped: true }); continue; }
    console.log('\n' + '─'.repeat(64));
    console.log('▶ ' + s.name);
    console.log('─'.repeat(64));
    /* Must be async: this process is also the web server, and a blocking
     * spawnSync would stop it answering the browser's requests. */
    const code = await new Promise(resolve => {
      const child = spawn(process.execPath, s.cmd, { cwd: ROOT, stdio: 'inherit' });
      child.on('exit', c => resolve(c === null ? 1 : c));
      child.on('error', () => resolve(1));
    });
    results.push({ name: s.name, code: code });
  }

  console.log('\n' + '═'.repeat(64));
  console.log('  SUMMARY');
  console.log('═'.repeat(64));
  let bad = 0;
  results.forEach(r => {
    const tag = r.skipped ? 'SKIPPED' : (r.code === 0 ? 'PASS' : 'FAIL');
    if (!r.skipped && r.code !== 0) bad++;
    console.log('  ' + tag.padEnd(8) + r.name);
  });
  console.log('═'.repeat(64) + '\n');

  if (server) server.close();
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
