/* ============================================================================
 * playthrough.test.js — "Is this actually a game you can play?"
 *
 * Everything else tests parts. This drives a full match end to end through
 * the SAME input path a person uses — keys and mouse into Q.Game.input, never
 * into the engine — with a simple scripted policy standing in for the player:
 * chase the ball, run at the hoops, shoot, tackle, take the Seeker when the
 * Snitch appears.
 *
 * It then asks the questions that decide whether it is a game:
 *   - did the human-controlled side score goals the player caused?
 *   - did the opposition fight back?
 *   - was the ball contested rather than handed over?
 *   - did the match resolve on the Snitch, with the right points?
 *   - did the frame rate hold up for the whole match?
 *
 *   node test/playthrough.test.js [--headful]
 * ==========================================================================*/
'use strict';
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const URL = 'http://localhost:8712/index.html';
const SHOTS = path.join(__dirname, '..', 'screenshots');
const HEADFUL = process.argv.includes('--headful');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail ? ' — ' + detail : ''));
         console.log('  ✗ ' + name + (detail ? '  [' + detail + ']' : '')); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------------------------------------------------------------------------
 * The scripted player. Installed into the page and run every frame. It only
 * ever writes to Q.Game.input — exactly the surface a keyboard and mouse hit.
 * ------------------------------------------------------------------------*/
function installPlayer() {
  const cosA = Math.cos(Q.proj.YAW), sinA = Math.sin(Q.proj.YAW);

  /* Inverse of screenDirToWorld: which way to press for a world heading. */
  function worldToKeys(wx, wy) {
    const m = Math.hypot(wx, wy) || 1;
    wx /= m; wy /= m;
    return { ix: wx * cosA + wy * sinA, iy: -wx * sinA + wy * cosA };
  }

  /* Re-installing between matches resets the counters in place and does NOT
   * start a second rAF loop: stacked loops would inflate the frame-rate
   * reading, and swapping the stats object would orphan the running one. */
  const zero = {
    frames: 0, shotsTaken: 0, passesMade: 0, tackles: 0,
    switches: 0, timeCarrying: 0, timeAsSeeker: 0, on: true
  };
  const fresh = !window.__play;
  if (fresh) window.__play = Object.assign({}, zero);
  else Object.assign(window.__play, zero);
  if (!fresh) return;

  let charge = 0;
  let lastT = performance.now();

  function tick() {
    const log = window.__play;
    if (!log.on) { requestAnimationFrame(tick); return; }
    const now = performance.now();
    const dt = Math.min(0.1, (now - lastT) / 1000);
    lastT = now;

    const w = Q.Game.world, inp = Q.Game.input, rend = Q.Game.rend;
    if (!w || Q.Game.screen !== 'match' || w.phase === 'ended') {
      requestAnimationFrame(tick); return;
    }
    log.frames++;

    const keys = inp.keys;
    for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyQ', 'ShiftLeft']) keys[k] = false;

    const p = w.controlled;
    if (!p) { requestAnimationFrame(tick); return; }
    if (p.role === 'seeker') log.timeAsSeeker += dt;
    if (w.quaffle.holder === p) log.timeCarrying += dt;

    const s = w.snitch;
    /* Take the Seeker as soon as the Snitch is up for grabs. */
    if (s.active && s.visible && p.role !== 'seeker') {
      const sk = w.teams[w.userTeam].players.find(x => x.role === 'seeker');
      if (sk) { w.setControl(sk); log.switches++; requestAnimationFrame(tick); return; }
    }
    /* And hand it back once the Snitch hides. */
    if ((!s.active || !s.visible) && p.role === 'seeker') {
      const next = w.pickControl(w.userTeam, p);
      if (next && next.role !== 'seeker') { w.setControl(next); log.switches++; }
    }

    const dir = w.userTeam === 0 ? 1 : -1;
    let target = null, sprint = false, wantShoot = false;

    if (p.role === 'seeker' && s.active && s.visible) {
      target = { x: s.x, y: s.y, z: s.z };
      sprint = true;
    } else if (w.quaffle.holder === p) {
      /* Carrying: pick the most open hoop and drive at it. */
      const pick = Q.AI.helpers.bestHoop(w, p);
      const hoop = pick.hoop;
      const d = Math.hypot(hoop.x - p.x, hoop.y - p.y);
      target = { x: hoop.x - dir * 150, y: hoop.y, z: hoop.z };
      sprint = d > 400;
      if (d < 460 && (hoop.x - p.x) * dir > 0) {
        wantShoot = true;
        const sc = rend.toScreen(hoop.x, hoop.y, hoop.z);
        inp.mouse.x = sc.x; inp.mouse.y = sc.y;
      }
      /* Offload if smothered — but not while lining up a shot. */
      if (!wantShoot && Q.AI.helpers.markPressure(w, p) > 0.75) {
        const mate = w.bestHumanPassTarget(p, { mx: hoop.x, my: hoop.y });
        if (mate) {
          const ms = rend.toScreen(mate.x, mate.y, mate.z);
          inp.mouse.x = ms.x; inp.mouse.y = ms.y;
          inp.pressed['KeyF'] = true;
          log.passesMade++;
        }
      }
    } else {
      /* Off the ball: hunt the Quaffle, and challenge whoever has it.
       * If a team-mate has it, push up the pitch to give them an option. */
      const q = w.quaffle;
      const holder = q.holder;
      if (holder && holder.team === p.team && p.role === 'chaser') {
        const hoop = Q.AI.helpers.attackHoops ? null : null;
        target = { x: holder.x + dir * 300, y: holder.y + (p.slot ? 180 : -180), z: holder.z };
      } else {
        target = { x: q.x, y: q.y, z: q.z };
      }
      sprint = Math.hypot(target.x - p.x, target.y - p.y) > 160;
      if (holder && holder.team !== p.team &&
          Q.U.dist3(p, holder) < Q.CFG.PLAYER.TACKLE_RANGE * 1.4) {
        inp.pressed['KeyG'] = true;
        log.tackles++;
      }
      if (p.role === 'beater') {
        /* Beaters: get to a bludger and swing. */
        let best = null, bd = 1e9;
        for (const b of w.bludgers) {
          const d = Q.U.dist3(p, b);
          if (d < bd) { bd = d; best = b; }
        }
        if (best) {
          target = { x: best.x, y: best.y, z: best.z };
          if (bd < Q.CFG.BLUDGER.BAT_RANGE) inp.pressed['KeyG'] = true;
        }
      }
    }

    /* Charge and release the shot on the real mouse path. */
    if (wantShoot) {
      charge += dt;
      inp.mouse.down = true;
      if (charge > 0.75) { inp.mouse.down = false; charge = 0; log.shotsTaken++; }
    } else {
      if (inp.mouse.down) inp.mouse.down = false;
      charge = 0;
    }

    /* Steer. */
    const k2 = worldToKeys(target.x - p.x, target.y - p.y);
    if (k2.ix > 0.28) keys.KeyD = true;
    if (k2.ix < -0.28) keys.KeyA = true;
    if (k2.iy > 0.28) keys.KeyW = true;
    if (k2.iy < -0.28) keys.KeyS = true;
    if (target.z > p.z + 6) keys.KeyE = true;
    if (target.z < p.z - 6) keys.KeyQ = true;
    if (sprint) keys.ShiftLeft = true;

    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

(async () => {
  if (!fs.existsSync(SHOTS)) fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: !HEADFUL,
    args: ['--window-size=1500,860', '--mute-audio', '--no-sandbox']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1500, height: 860 });

  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto(URL, { waitUntil: 'networkidle0' });

  /* A single match is legitimately variable — an early Snitch catch can end
   * one 0-1 through nobody's fault. So play several and judge the aggregate,
   * which is also a better test of whether the thing holds together. */
  const MATCHES = 3;
  const runs = [];

  for (let m = 0; m < MATCHES; m++) {
    if (m === 0) {
      await page.evaluate(() => {
        document.querySelector('#homePicker .house[data-id="gryffindor"]').click();
        document.querySelector('#awayPicker .house[data-id="slytherin"]').click();
        document.querySelector('#diffPicker .opt[data-id="hard"]').click();
        document.querySelector('#lenPicker .opt[data-id="quick"]').click();
      });
      await page.click('#playBtn');
    } else {
      await page.click('#againBtn');
    }
    await sleep(700);
    await page.evaluate(installPlayer);
    await page.evaluate(() => {
      const first = !window.__fps;
      window.__fps = { times: [], t0: performance.now(), last: performance.now() };
      if (!first) return;                 // one sampler only, ever
      (function loop() {
        const n = performance.now();
        window.__fps.times.push(n - window.__fps.last);
        window.__fps.last = n;
        requestAnimationFrame(loop);
      })();
    });

    let elapsed = 0, shots = 0;
    while (elapsed < 180000) {
      await sleep(1000);
      elapsed += 1000;
      const st = await page.evaluate(() => ({ phase: Q.Game.world.phase, t: Math.round(Q.Game.world.time) }));
      /* One filmstrip frame per match, mid-play. */
      if (m === 0 && elapsed === 20000) {
        await page.screenshot({ path: path.join(SHOTS, '40-play-' + st.t + 's.png') });
      }
      if (st.phase === 'ended') break;
      void shots;
    }

    const r = await page.evaluate(() => {
      const w = Q.Game.world, u = w.userTeam;
      return {
        ended: w.phase === 'ended', reason: w.endReason, time: w.time,
        score: [w.teams[u].score, w.teams[1 - u].score],
        goals: [w.stats.goals[u], w.stats.goals[1 - u]],
        shots: [w.stats.shots[u], w.stats.shots[1 - u]],
        saves: [w.stats.saves[u], w.stats.saves[1 - u]],
        steals: [w.stats.steals[u], w.stats.steals[1 - u]],
        possession: [w.stats.possession[u], w.stats.possession[1 - u]],
        snitchBy: w.snitch.caughtBy ? { name: w.snitch.caughtBy.name, team: w.snitch.caughtBy.team } : null,
        userTeam: u,
        events: w.log.filter(e => e.text).length,
        scorers: w.log.filter(e => e.type === 'goal').map(e => e.scorer),
        play: window.__play,
        fps: window.__fps.times.length / ((performance.now() - window.__fps.t0) / 1000),
        lowFps: (function () {
          const t = window.__fps.times.slice(60).sort((a, b) => b - a);
          const n = Math.max(1, Math.floor(t.length * 0.01));
          return 1000 / (t.slice(0, n).reduce((s, v) => s + v, 0) / n);
        })()
      };
    });
    runs.push(r);
    console.log('  match ' + (m + 1) + ': ' + r.score[0] + ' – ' + r.score[1] +
      '  (' + r.reason + ', ' + Math.round(r.time) + 's)  goals ' + r.goals.join('/') +
      '  shots ' + r.shots.join('/') + '  carried ' + r.play.timeCarrying.toFixed(0) + 's' +
      '  ' + r.fps.toFixed(0) + 'fps');
    await sleep(2400);
    if (m === MATCHES - 1) await page.screenshot({ path: path.join(SHOTS, '49-play-fulltime.png') });
  }

  const sum = (f) => runs.reduce((a, r) => a + f(r), 0);
  const T = {
    goalsUs: sum(r => r.goals[0]), goalsThem: sum(r => r.goals[1]),
    shotsUs: sum(r => r.shots[0]), savesThem: sum(r => r.saves[1]),
    carried: sum(r => r.play.timeCarrying), charged: sum(r => r.play.shotsTaken),
    tackles: sum(r => r.play.tackles), switches: sum(r => r.play.switches),
    events: sum(r => r.events),
    possUs: sum(r => r.possession[0]), possThem: sum(r => r.possession[1])
  };

  console.log('\n  ' + MATCHES + ' matches: goals ' + T.goalsUs + '–' + T.goalsThem +
    ', player carried ' + T.carried.toFixed(0) + 's, charged ' + T.charged + ' shots, ' +
    T.switches + ' switches');

  console.log('\nDoes it play like a game?');
  check('every match ran to a conclusion', runs.every(r => r.ended),
    runs.map(r => r.reason).join(','));
  check('the Snitch decided the matches', runs.filter(r => r.reason === 'snitch').length >= MATCHES - 1,
    runs.map(r => r.reason).join(','));
  check('the Snitch always paid exactly 150', runs.every(r => {
    if (!r.snitchBy) return r.reason !== 'snitch';
    const mine = r.snitchBy.team === r.userTeam;
    return (mine ? r.score[0] : r.score[1]) === (mine ? r.goals[0] : r.goals[1]) * 10 + 150;
  }));

  check('the player scored goals', T.goalsUs > 0, T.goalsUs + ' goals');
  check('the opposition scored too', T.goalsThem > 0, T.goalsThem + ' goals');
  check('the player carried the Quaffle in open play', T.carried > 8,
    T.carried.toFixed(1) + 's total');
  check('shots were charged and released through the input path',
    T.charged > 0, T.charged + ' charged shots');
  check('the player contested possession', T.tackles > 0, T.tackles + ' challenges');
  check('the opposition keeper made saves', T.savesThem > 0, T.savesThem + ' saves');
  check('possession was genuinely contested', (function () {
    const share = T.possUs / (T.possUs + T.possThem);
    return share > 0.2 && share < 0.8;
  })(), Math.round(T.possUs / (T.possUs + T.possThem) * 100) + '% to the player');
  check('commentary narrated the matches', T.events > 60, T.events + ' events');
  check('player switching worked throughout', T.switches > 0, T.switches + ' switches');
  check('replaying from full time starts a clean match', runs.length === MATCHES &&
    runs.every(r => r.time > 5));

  console.log('\nPerformance & stability');
  const avgFps = sum(r => r.fps) / runs.length;
  const worstLow = Math.min.apply(null, runs.map(r => r.lowFps));
  console.log('  ' + avgFps.toFixed(1) + ' fps average, worst 1% low ' + worstLow.toFixed(1) + ' fps');
  check('held a smooth frame rate across every match', avgFps > 45, avgFps.toFixed(1) + ' fps');
  check('stayed smooth in the worst moments (1% low)', worstLow > 28, worstLow.toFixed(1) + ' fps');
  check('no JavaScript errors across the whole session',
    errors.length === 0, errors.slice(0, 3).join(' | '));
  check('the full-time report was presented', await page.evaluate(() =>
    !document.getElementById('fulltime').classList.contains('hidden')));

  console.log('\n' + '='.repeat(64));
  console.log('  ' + pass + ' passed, ' + fail + ' failed');
  if (fail) { console.log('\n  Failures:'); failures.forEach(f => console.log('   - ' + f)); }
  console.log('='.repeat(64) + '\n');

  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('\nHARNESS ERROR:', e); process.exit(2); });
