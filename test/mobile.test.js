/* ============================================================================
 * mobile.test.js — Touch controls and settings persistence.
 * Emulates a phone: real touch events, small viewport, no keyboard or mouse.
 *   node test/mobile.test.js
 * ==========================================================================*/
'use strict';
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const URL = process.argv.includes('--url')
  ? process.argv[process.argv.indexOf('--url') + 1]
  : 'http://localhost:8712/index.html';
const SHOTS = path.join(__dirname, '..', 'screenshots');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else {
    fail++; failures.push(name + (detail ? ' — ' + detail : ''));
    console.log('  ✗ ' + name + (detail ? '  [' + detail + ']' : ''));
  }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  if (!fs.existsSync(SHOTS)) fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: true,
    args: ['--mute-audio', '--no-sandbox', '--touch-events=enabled']
  });
  const page = await browser.newPage();
  await page.emulate({
    name: 'phone',
    viewport: { width: 900, height: 414, isMobile: true, hasTouch: true, deviceScaleFactor: 2, isLandscape: true },
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'
  });

  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

  console.log('\nLoading on an emulated phone (900x414 landscape)');
  await page.goto(URL, { waitUntil: 'networkidle0' });
  await sleep(400);

  console.log('\nLayout');
  check('page loads without errors on mobile', errors.length === 0, errors.slice(0, 2).join(' | '));
  check('menu fits without horizontal overflow', await page.evaluate(() =>
    document.documentElement.scrollWidth <= window.innerWidth + 1),
    await page.evaluate(() => document.documentElement.scrollWidth + ' > ' + window.innerWidth));
  check('canvas blocks browser gestures', await page.evaluate(() =>
    getComputedStyle(document.getElementById('game')).touchAction === 'none'));
  await page.screenshot({ path: path.join(SHOTS, '20-mobile-menu.png') });

  console.log('\nSettings persistence');
  await page.evaluate(() => {
    document.querySelector('#homePicker .house[data-id="hufflepuff"]').click();
    document.querySelector('#diffPicker .opt[data-id="legendary"]').click();
    document.querySelector('#lenPicker .opt[data-id="long"]').click();
  });
  await sleep(200);
  check('choices are written to storage', await page.evaluate(() =>
    !!localStorage.getItem('quidditch.settings.v1')));
  await page.reload({ waitUntil: 'networkidle0' });
  await sleep(400);
  const restored = await page.evaluate(() => Q.Game.settings);
  check('choices survive a reload',
    restored.home === 'hufflepuff' && restored.difficulty === 'legendary' && restored.length === 'long',
    JSON.stringify(restored));
  check('the restored selection is reflected in the UI', await page.evaluate(() =>
    document.querySelector('#homePicker .house[data-id="hufflepuff"]').classList.contains('sel') &&
    document.querySelector('#diffPicker .opt[data-id="legendary"]').classList.contains('sel')));

  /* Corrupt storage must not brick the game. */
  await page.evaluate(() => localStorage.setItem('quidditch.settings.v1', '{"home":"nosuchhouse","difficulty":42}'));
  await page.reload({ waitUntil: 'networkidle0' });
  await sleep(400);
  const repaired = await page.evaluate(() => Q.Game.settings);
  check('a corrupt save falls back to valid settings',
    !!Q_TEAMS_OK(repaired), JSON.stringify(repaired));
  function Q_TEAMS_OK(s) {
    return ['gryffindor', 'slytherin', 'ravenclaw', 'hufflepuff'].includes(s.home) &&
           ['easy', 'normal', 'hard', 'legendary'].includes(s.difficulty) &&
           s.home !== s.away;
  }

  console.log('\nTouch controls');
  await page.evaluate(() => document.querySelector('#lenPicker .opt[data-id="quick"]').click());
  await page.tap('#playBtn');
  await sleep(900);
  check('tapping Play starts the match', await page.evaluate(() => Q.Game.screen === 'match'));

  const layout = await page.evaluate(() => Q.Game.input.buttonLayout());
  check('touch pads are laid out on screen', layout.length >= 6, layout.length + ' pads');
  check('every pad sits inside the viewport', layout.every(b =>
    b.x - b.r > 0 && b.y - b.r > 0), JSON.stringify(layout.map(b => [b.name, Math.round(b.x), Math.round(b.y)])));

  /* --- virtual stick --- */
  /* Wait out the kick-off countdown: controls are deliberately locked
   * until the Quaffle is released. */
  await page.waitForFunction(() => Q.Game.world.phase === 'play', { timeout: 8000 });
  const start = await page.evaluate(() => {
    const p = Q.Game.world.controlled;
    return { x: p.x, y: p.y, z: p.z };
  });
  const t = await page.createCDPSession();
  async function touch(type, pts) {
    await t.send('Input.dispatchTouchEvent', {
      type, touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: p.id === undefined ? i : p.id }))
    });
  }
  await touch('touchStart', [{ x: 150, y: 260, id: 1 }]);
  await touch('touchMove', [{ x: 150, y: 170, id: 1 }]);   // push the stick "up"
  await sleep(1000);
  const afterStick = await page.evaluate(() => {
    const p = Q.Game.world.controlled;
    return { x: p.x, y: p.y, dx: Q.Game.input.touch.stick.dx, dy: Q.Game.input.touch.stick.dy };
  });
  const dist = Math.hypot(afterStick.x - start.x, afterStick.y - start.y);
  check('the virtual stick registers a direction',
    Math.abs(afterStick.dy) > 0.5, JSON.stringify([afterStick.dx, afterStick.dy]));
  check('the virtual stick flies the player', dist > 100, dist.toFixed(0) + ' units');
  await page.screenshot({ path: path.join(SHOTS, '21-mobile-match.png') });

  /* --- climb pad --- */
  const climbPad = layout.find(b => b.name === 'climb');
  const zBefore = await page.evaluate(() => Q.Game.world.controlled.z);
  await touch('touchStart', [{ x: 150, y: 170, id: 1 }, { x: climbPad.x, y: climbPad.y, id: 2 }]);
  await sleep(800);
  const zAfter = await page.evaluate(() => Q.Game.world.controlled.z);
  check('the climb pad gains altitude', zAfter > zBefore + 15,
    zBefore.toFixed(0) + ' -> ' + zAfter.toFixed(0));

  await touch('touchEnd', []);
  await sleep(200);
  check('lifting off stops the player steering', await page.evaluate(() =>
    Q.Game.input.touch.stick.id === null && Q.Game.input.touch.stick.dx === 0));

  /* --- shoot pad scores --- */
  const shotResult = await page.evaluate(() => new Promise(async res => {
    const w = Q.Game.world;
    const hoop = w.hoops[1][1];
    const me = w.teams[0].players.find(p => p.role === 'chaser');
    w.setControl(me);
    me.x = hoop.x - 300; me.y = hoop.y; me.z = hoop.z;
    me.vx = me.vy = me.vz = 0;
    me.facing = 0;
    w.quaffle.holder = me; w.quaffle.lastHolder = me;
    w.phase = 'play';
    const k = w.teams[1].players.find(p => p.role === 'keeper');
    k.x = 400; k.y = 200; k.z = 40;
    const before = w.teams[0].score;
    /* press and hold the SHOOT pad, then release */
    Q.Game.input.touch.active = true;
    Q.Game.input.touch.buttons.shoot = 99;
    setTimeout(() => {
      delete Q.Game.input.touch.buttons.shoot;
      setTimeout(() => res({ before, after: w.teams[0].score }), 1600);
    }, 1100);
  }));
  check('the shoot pad auto-aims and scores',
    shotResult.after === shotResult.before + 10,
    shotResult.before + ' -> ' + shotResult.after);

  check('no errors during touch play', errors.length === 0, errors.slice(0, 3).join(' | '));

  console.log('\n' + '='.repeat(64));
  console.log('  ' + pass + ' passed, ' + fail + ' failed');
  if (fail) { console.log('\n  Failures:'); failures.forEach(f => console.log('   - ' + f)); }
  console.log('='.repeat(64) + '\n');

  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('\nHARNESS ERROR:', e); process.exit(2); });
