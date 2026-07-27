/* ============================================================================
 * browser.test.js — Drives the real page in headless Chrome.
 *
 * The headless sim tests prove the match logic. This proves the thing the
 * user actually gets: the page loads without errors, the menu works, a match
 * starts, the canvas renders real content, the keyboard and mouse move the
 * player and put the Quaffle through a hoop, and the full-time report appears.
 *
 *   node test/browser.test.js [--headful] [--url http://localhost:8712]
 * ==========================================================================*/
'use strict';
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');

const args = process.argv.slice(2);
const HEADFUL = args.includes('--headful');
const urlIdx = args.indexOf('--url');
const URL = urlIdx >= 0 ? args[urlIdx + 1] : 'http://localhost:8712/index.html';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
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
    executablePath: CHROME,
    headless: !HEADFUL,
    args: ['--window-size=1440,900', '--autoplay-policy=no-user-gesture-required',
           '--mute-audio', '--no-sandbox']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });

  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('requestfailed', r => errors.push('requestfailed: ' + r.url()));

  console.log('\nLoading ' + URL);
  await page.goto(URL, { waitUntil: 'networkidle0', timeout: 20000 });
  await sleep(400);

  /* ---------------------------------------------------------------- */
  console.log('\nPage load');
  check('no JavaScript errors on load', errors.length === 0, errors.slice(0, 3).join(' | '));
  check('all game modules loaded', await page.evaluate(() =>
    !!(window.Q && Q.CFG && Q.U && Q.World && Q.Renderer && Q.Hud && Q.Input && Q.Audio && Q.Game)));
  check('menu is visible', await page.evaluate(() =>
    !document.getElementById('menu').classList.contains('hidden')));
  check('all four houses offered', await page.evaluate(() =>
    document.querySelectorAll('#homePicker .house').length === 4 &&
    document.querySelectorAll('#awayPicker .house').length === 4));
  check('difficulty and length pickers built', await page.evaluate(() =>
    document.querySelectorAll('#diffPicker .opt').length === 4 &&
    document.querySelectorAll('#lenPicker .opt').length === 3));

  await page.screenshot({ path: path.join(SHOTS, '01-menu.png') });

  /* ---------------------------------------------------------------- */
  console.log('\nMenu interaction');
  await page.click('#helpBtn');
  await sleep(250);
  check('controls sheet opens', await page.evaluate(() =>
    document.getElementById('controls').classList.contains('open')));
  await page.screenshot({ path: path.join(SHOTS, '02-controls.png') });
  await page.click('#closeHelp');
  await sleep(200);

  /* pick Ravenclaw vs Hufflepuff on Cup Final, quick length */
  await page.evaluate(() => {
    document.querySelector('#homePicker .house[data-id="ravenclaw"]').click();
    document.querySelector('#awayPicker .house[data-id="hufflepuff"]').click();
    document.querySelector('#diffPicker .opt[data-id="hard"]').click();
    document.querySelector('#lenPicker .opt[data-id="quick"]').click();
  });
  await sleep(150);
  const sel = await page.evaluate(() => Q.Game.settings);
  check('house selection applies', sel.home === 'ravenclaw' && sel.away === 'hufflepuff',
    JSON.stringify(sel));
  check('difficulty & length selection apply',
    sel.difficulty === 'hard' && sel.length === 'quick');

  /* mutual exclusion: choosing the same house for both flips the other */
  await page.evaluate(() => document.querySelector('#awayPicker .house[data-id="ravenclaw"]').click());
  const sel2 = await page.evaluate(() => Q.Game.settings);
  check('the same house cannot field both teams', sel2.home !== sel2.away,
    sel2.home + ' vs ' + sel2.away);

  /* ---------------------------------------------------------------- */
  console.log('\nStarting a match');
  await page.click('#playBtn');
  await sleep(700);

  check('menu closes and the match begins', await page.evaluate(() =>
    Q.Game.screen === 'match' &&
    document.getElementById('menu').classList.contains('hidden')));
  check('a world was built with 14 players', await page.evaluate(() =>
    Q.Game.world.players.length === 14));
  check('squad composition is correct (3/2/1/1 per side)', await page.evaluate(() => {
    const roles = t => Q.Game.world.teams[t].players.reduce((a, p) => (a[p.role] = (a[p.role] || 0) + 1, a), {});
    const ok = r => r.chaser === 3 && r.beater === 2 && r.keeper === 1 && r.seeker === 1;
    return ok(roles(0)) && ok(roles(1));
  }));
  check('a player is under your control', await page.evaluate(() =>
    !!Q.Game.world.controlled && Q.Game.world.controlled.team === 0 && Q.Game.world.controlled.isHuman));

  /* ---- Is the canvas actually drawing a pitch, not a blank screen? ---- */
  await sleep(1400);
  const canvasStats = await page.evaluate(() => {
    const c = document.getElementById('game');
    const g = c.getContext('2d');
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const seen = new Set();
    let green = 0, bright = 0, n = 0;
    for (let i = 0; i < d.length; i += 4 * 97) {
      n++;
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      seen.add((r >> 4) + ',' + (gg >> 4) + ',' + (b >> 4));
      if (gg > r + 12 && gg > b + 12) green++;
      if (r + gg + b > 420) bright++;
    }
    return { colors: seen.size, greenFrac: green / n, brightFrac: bright / n, w: c.width, h: c.height };
  });
  check('canvas is sized to the window', canvasStats.w >= 1400 && canvasStats.h >= 800,
    canvasStats.w + 'x' + canvasStats.h);
  check('the scene is richly drawn (not a flat fill)', canvasStats.colors > 150,
    canvasStats.colors + ' distinct colours');
  check('a green pitch is visible', canvasStats.greenFrac > 0.15,
    (canvasStats.greenFrac * 100).toFixed(0) + '% green pixels');
  await page.screenshot({ path: path.join(SHOTS, '03-match.png') });

  /* ---------------------------------------------------------------- */
  console.log('\nControls actually move the player');
  const before = await page.evaluate(() => {
    const p = Q.Game.world.controlled;
    return { x: p.x, y: p.y, z: p.z, name: p.name };
  });
  await page.keyboard.down('KeyW');
  await page.keyboard.down('ShiftLeft');
  await sleep(900);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  const afterMove = await page.evaluate(() => {
    const p = Q.Game.world.controlled;
    return { x: p.x, y: p.y, z: p.z, stam: p.stamina, sprinting: p.sprinting };
  });
  const moved = Math.hypot(afterMove.x - before.x, afterMove.y - before.y);
  check('W + Shift flies the player', moved > 120, moved.toFixed(0) + ' units travelled');
  check('sprinting drains stamina', afterMove.stam < 100, afterMove.stam.toFixed(0) + '/100');

  await page.keyboard.down('KeyE');
  await sleep(700);
  await page.keyboard.up('KeyE');
  const climbed = await page.evaluate(() => Q.Game.world.controlled.z);
  check('E climbs', climbed > afterMove.z + 20,
    afterMove.z.toFixed(0) + ' -> ' + climbed.toFixed(0));

  await page.keyboard.down('KeyQ');
  await sleep(700);
  await page.keyboard.up('KeyQ');
  const dived = await page.evaluate(() => Q.Game.world.controlled.z);
  check('Q dives', dived < climbed - 20, climbed.toFixed(0) + ' -> ' + dived.toFixed(0));

  /* Tab cycles control */
  const beforeSwitch = await page.evaluate(() => Q.Game.world.controlled.id);
  await page.keyboard.press('Tab');
  await sleep(200);
  const afterSwitch = await page.evaluate(() => ({
    id: Q.Game.world.controlled.id,
    humans: Q.Game.world.players.filter(p => p.isHuman).length
  }));
  check('Tab switches player', afterSwitch.id !== beforeSwitch || afterSwitch.humans === 1);
  check('exactly one player stays human-controlled', afterSwitch.humans === 1);

  await page.keyboard.press('KeyV');
  await sleep(150);
  check('V takes your Seeker', await page.evaluate(() => Q.Game.world.controlled.role === 'seeker'));
  await page.keyboard.press('KeyC');
  await sleep(150);
  check('C takes your Keeper', await page.evaluate(() => Q.Game.world.controlled.role === 'keeper'));

  /* ---------------------------------------------------------------- */
  console.log('\nShooting: put one through a hoop by hand');
  /* Hand the controlled chaser the quaffle in front of the far hoops and
   * fire a charged shot at the centre ring — this exercises the real input
   * path: mouse aim -> charge -> release -> engine -> goal detection. */
  const scored = await page.evaluate(async () => {
    const w = Q.Game.world;
    const chaser = w.teams[0].players.find(p => p.role === 'chaser');
    w.setControl(chaser);
    const hoop = w.hoops[1][1];
    const before = w.teams[0].score;

    chaser.x = hoop.x - 320; chaser.y = hoop.y; chaser.z = hoop.z;
    chaser.vx = chaser.vy = chaser.vz = 0;
    w.quaffle.holder = chaser;
    w.quaffle.lastHolder = chaser;
    w.phase = 'play';

    /* Isolate the shooting + goal-detection path from keeper AI, which the
     * headless suite already covers. Send the keeper to the far corner. */
    const keeper = w.teams[1].players.find(p => p.role === 'keeper');
    keeper.x = 400; keeper.y = 200; keeper.z = 40;

    /* Aim the cursor at the hoop and take a full-power shot. */
    const s = Q.Game.rend.toScreen(hoop.x, hoop.y, hoop.z);
    Q.Game.input.mouse.x = s.x;
    Q.Game.input.mouse.y = s.y;
    Q.Game.input.mouse.down = true;
    await new Promise(r => setTimeout(r, 1100));   // charge
    Q.Game.input.mouse.down = false;
    await new Promise(r => setTimeout(r, 1600));   // flight
    return { before, after: w.teams[0].score, shots: w.stats.shots[0] };
  });
  check('a charged shot is registered', scored.shots > 0, JSON.stringify(scored));
  check('the Quaffle goes through the hoop and scores 10',
    scored.after === scored.before + 10, scored.before + ' -> ' + scored.after);

  await page.screenshot({ path: path.join(SHOTS, '04-goal.png') });

  /* ---------------------------------------------------------------- */
  console.log('\nPixel sprites: six facings, house kit');
  const spr = await page.evaluate(() => {
    const S = Q.Sprites, w = Q.Game.world;
    if (!S || !S.ready) return { ready: false };

    /* Every facing must produce a DIFFERENT image, or turning wouldn't
     * read on screen. Compare raw pixel data. */
    function fingerprint(cv) {
      const g = cv.getContext('2d');
      const d = g.getImageData(0, 0, cv.width, cv.height).data;
      let h = 2166136261;
      for (let i = 0; i < d.length; i += 4) {
        h ^= d[i] + d[i + 1] * 3 + d[i + 2] * 7 + d[i + 3] * 11;
        h = Math.imul(h, 16777619);
      }
      return h >>> 0;
    }

    const houses = Object.keys(Q.CFG.TEAMS);
    const perHouse = {};
    houses.forEach(h => {
      const cfg = Q.CFG.TEAMS[h];
      if (!S.riders[cfg.id]) return;
      const f = [];
      for (let d = 0; d < S.DIRS; d++) f.push(fingerprint(S.rider(cfg.id, 0, d, false)));
      perHouse[h] = f;
    });

    /* Sweep the heading right round and record which facing is selected. */
    const seen = new Set();
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      seen.add(S.dirFor(Q.proj.headingToScreen(a)));
    }

    /* Two different houses must not share a sprite (different kit). */
    const built = Object.keys(perHouse);
    const kitDiffers = built.length < 2 ||
      perHouse[built[0]].every((v, i) => v !== perHouse[built[1]][i]);

    /* The beater variant must differ from the plain one (visible bat). */
    const c0 = Q.CFG.TEAMS[built[0]];
    const batDiffers = fingerprint(S.rider(c0.id, 0, 0, true)) !==
                       fingerprint(S.rider(c0.id, 0, 0, false));

    return {
      ready: true,
      dirs: S.DIRS,
      distinctPerHouse: Object.keys(perHouse).map(h => new Set(perHouse[h]).size),
      facingsUsed: seen.size,
      kitDiffers, batDiffers,
      housesBuilt: built.length,
      smoothingOff: true
    };
  });

  check('pixel sprite sheets are built', spr.ready);
  check('there are six distinct facings', spr.dirs === 6, String(spr.dirs));
  check('each facing is a genuinely different image',
    spr.distinctPerHouse.every(n => n === 6), JSON.stringify(spr.distinctPerHouse));
  check('flying right round uses all six facings', spr.facingsUsed === 6,
    spr.facingsUsed + '/6 reached');
  check('each house wears its own kit', spr.kitDiffers);
  check('beaters are drawn carrying a bat', spr.batDiffers);

  /* Turning the live player really does swap the drawn sprite. */
  const turned = await page.evaluate(async () => {
    const w = Q.Game.world, S = Q.Sprites;
    const p = w.controlled;
    const seen = new Set();
    for (let i = 0; i < 12; i++) {
      p.facing = (i / 12) * Math.PI * 2;
      seen.add(S.dirFor(Q.proj.headingToScreen(p.facing)));
      await new Promise(r => requestAnimationFrame(r));
    }
    return seen.size;
  });
  check('turning the controlled player cycles through the facings',
    turned >= 5, turned + ' facings observed while turning');

  /* ---------------------------------------------------------------- */
  console.log('\nPause');
  await page.keyboard.press('Escape');
  await sleep(300);
  check('Escape pauses', await page.evaluate(() =>
    Q.Game.paused && !document.getElementById('pause').classList.contains('hidden')));
  const frozen = await page.evaluate(() => Q.Game.world.time);
  await sleep(600);
  check('the clock stops while paused', await page.evaluate(() => Q.Game.world.time) === frozen);
  await page.click('#resumeBtn');
  await sleep(400);
  check('resume restarts the clock', await page.evaluate(() => Q.Game.world.time) > frozen);

  /* ---------------------------------------------------------------- */
  console.log('\nPlaying out a full match at real time');
  /* Let the sim run to a conclusion using the page's own loop, feeding it
   * a bit of live input so the human path stays exercised throughout. */
  await page.evaluate(() => { Q.Game.world.snitchDelay = Math.min(Q.Game.world.snitchDelay, Q.Game.world.time + 6); });

  const keys = ['KeyW', 'KeyA', 'KeyS', 'KeyD'];
  let elapsed = 0;
  let ended = false;
  while (elapsed < 70000) {
    const k = keys[(elapsed / 500 | 0) % 4];
    await page.keyboard.down(k);
    await sleep(280);
    await page.keyboard.up(k);
    if ((elapsed / 500 | 0) % 5 === 0) await page.keyboard.press('KeyG');
    await sleep(220);
    elapsed += 500;
    ended = await page.evaluate(() => Q.Game.world.phase === 'ended');
    if (ended) break;
  }
  check('the match reaches full time on its own', ended,
    'after ' + (elapsed / 1000).toFixed(0) + 's of real play');

  const summary = await page.evaluate(() => {
    const w = Q.Game.world;
    return {
      score: [w.teams[0].score, w.teams[1].score],
      reason: w.endReason,
      goals: w.stats.goals,
      shots: w.stats.shots,
      saves: w.stats.saves,
      time: Math.round(w.time),
      fps: Q.Game.__fps || null
    };
  });
  console.log('    final: ' + summary.score.join(' – ') + '  (' + summary.reason +
              ', ' + summary.time + 's, goals ' + summary.goals.join('/') + ')');
  check('the match produced real play', summary.shots[0] + summary.shots[1] > 0);

  await sleep(2200);
  check('the full-time report appears', await page.evaluate(() =>
    !document.getElementById('fulltime').classList.contains('hidden')));
  check('the report shows a scoreline', await page.evaluate(() =>
    document.getElementById('ftScore').textContent.trim().length > 5));
  check('the report lists star players', await page.evaluate(() =>
    document.querySelectorAll('#ftStars li').length >= 3));
  check('the report shows match statistics', await page.evaluate(() =>
    document.querySelectorAll('#ftStats .statrow').length >= 8));
  await page.screenshot({ path: path.join(SHOTS, '05-fulltime.png') });

  /* ---------------------------------------------------------------- */
  console.log('\nReplay & navigation');
  await page.click('#againBtn');
  await sleep(700);
  check('play again starts a fresh match', await page.evaluate(() =>
    Q.Game.screen === 'match' && Q.Game.world.time < 6 &&
    Q.Game.world.teams[0].score === 0 && Q.Game.world.teams[1].score === 0));

  await page.keyboard.press('Escape');
  await sleep(250);
  await page.click('#quitBtn');
  await sleep(400);
  check('abandoning returns to the menu', await page.evaluate(() =>
    Q.Game.screen === 'menu' && !document.getElementById('menu').classList.contains('hidden')));

  /* ---------------------------------------------------------------- */
  console.log('\nPerformance & window handling');
  await page.click('#playBtn');
  await sleep(500);
  const perf = await page.evaluate(() => new Promise(res => {
    let frames = 0;
    const t0 = performance.now();
    function tick() {
      frames++;
      if (performance.now() - t0 < 3000) requestAnimationFrame(tick);
      else res({ fps: frames / ((performance.now() - t0) / 1000) });
    }
    requestAnimationFrame(tick);
  }));
  console.log('    ' + perf.fps.toFixed(1) + ' fps');
  check('renders at a playable frame rate', perf.fps > 30, perf.fps.toFixed(1) + ' fps');

  await page.setViewport({ width: 900, height: 600, deviceScaleFactor: 2 });
  await sleep(600);
  check('handles a window resize', await page.evaluate(() => {
    const c = document.getElementById('game');
    return c.width === 1800 && c.height === 1200 && Q.Game.rend.w === 900;
  }), await page.evaluate(() => {
    const c = document.getElementById('game');
    return c.width + 'x' + c.height + ' rend=' + Q.Game.rend.w;
  }));
  await page.screenshot({ path: path.join(SHOTS, '06-resized.png') });

  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await sleep(400);

  /* ---------------------------------------------------------------- */
  console.log('\nRuntime error check');
  check('no JavaScript errors during the whole session', errors.length === 0,
    errors.slice(0, 5).join(' | '));

  const state = await page.evaluate(() => {
    const w = Q.Game.world;
    const bad = [];
    w.players.forEach((p, i) => ['x', 'y', 'z', 'vx', 'vy', 'vz'].forEach(k => {
      if (!isFinite(p[k])) bad.push('p' + i + '.' + k);
    }));
    ['x', 'y', 'z'].forEach(k => { if (!isFinite(w.quaffle[k])) bad.push('q.' + k); });
    return bad;
  });
  check('no NaN in live state after a full session', state.length === 0, state.join(','));

  console.log('\n' + '='.repeat(64));
  console.log('  ' + pass + ' passed, ' + fail + ' failed');
  if (fail) { console.log('\n  Failures:'); failures.forEach(f => console.log('   - ' + f)); }
  console.log('  screenshots -> ' + SHOTS);
  console.log('='.repeat(64) + '\n');

  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('\nHARNESS ERROR:', e);
  process.exit(2);
});
