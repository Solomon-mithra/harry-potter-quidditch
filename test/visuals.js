/* Captures representative frames so the look can be reviewed:
 * a goalmouth attack, a snitch chase, a bludger strike and a goal celebration.
 *   node test/visuals.js
 */
'use strict';
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const URL = 'http://localhost:8712/index.html';
const OUT = path.join(__dirname, '..', 'screenshots');
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: true,
    args: ['--window-size=1600,900', '--mute-audio', '--no-sandbox']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 900 });
  await page.goto(URL, { waitUntil: 'networkidle0' });
  await page.click('#playBtn');
  await sleep(1200);

  /* --- Goalmouth: your chaser bearing down on the far hoops --- */
  await page.evaluate(() => {
    const w = Q.Game.world;
    w.phase = 'play';
    const hoop = w.hoops[1][1];
    const me = w.teams[0].players.find(p => p.role === 'chaser');
    w.setControl(me);
    me.x = hoop.x - 430; me.y = hoop.y - 60; me.z = hoop.z - 6;
    w.quaffle.holder = me; w.quaffle.lastHolder = me;
    /* pull the defence into frame */
    w.teams[1].players.filter(p => p.role !== 'seeker').forEach((p, i) => {
      p.x = hoop.x - 200 + (i % 3) * 90;
      p.y = hoop.y - 200 + (i % 4) * 130;
      p.z = 60 + (i % 3) * 26;
    });
    w.teams[0].players.filter(p => p.role === 'chaser' && p !== me).forEach((p, i) => {
      p.x = hoop.x - 560; p.y = hoop.y + (i ? 210 : -230); p.z = 80;
    });
    Q.Game.rend.cam.tzoom = 1.05;
    Q.Game.rend.focusOn(w, 0, true);
    /* aim at the centre hoop so the lock-on indicator shows */
    const s = Q.Game.rend.toScreen(hoop.x, hoop.y, hoop.z);
    Q.Game.input.mouse.x = s.x; Q.Game.input.mouse.y = s.y;
    Q.Game.input.mouse.down = true;
  });
  await sleep(700);
  await page.screenshot({ path: path.join(OUT, '10-goalmouth.png') });

  /* --- Release the shot and catch the celebration --- */
  await page.evaluate(() => { Q.Game.input.mouse.down = false; });
  await sleep(900);
  await page.screenshot({ path: path.join(OUT, '11-goal-celebration.png') });

  /* --- Snitch chase, seeker's eye view --- */
  await page.evaluate(() => {
    const w = Q.Game.world;
    w.phase = 'play';
    w.snitchDelay = 0;
    if (!w.snitch.active) w.snitch.release(w.rng, w.players);
    w.snitch.visible = true;
    const seeker = w.teams[0].players.find(p => p.role === 'seeker');
    w.setControl(seeker);
    seeker.x = w.snitch.x - 150; seeker.y = w.snitch.y - 90; seeker.z = w.snitch.z - 12;
    const rival = w.teams[1].players.find(p => p.role === 'seeker');
    rival.x = w.snitch.x - 230; rival.y = w.snitch.y + 110; rival.z = w.snitch.z + 6;
    Q.Game.rend.cam.tzoom = 1.25;
    Q.Game.rend.focusOn(w, 0, true);
  });
  await sleep(600);
  await page.screenshot({ path: path.join(OUT, '12-snitch-chase.png') });

  /* --- Bludger strike --- */
  await page.evaluate(() => {
    const w = Q.Game.world;
    const beater = w.teams[0].players.find(p => p.role === 'beater');
    w.setControl(beater);
    const b = w.bludgers[0];
    b.x = beater.x + 40; b.y = beater.y + 20; b.z = beater.z;
    const victim = w.teams[1].players.find(p => p.role === 'chaser');
    victim.x = beater.x + 320; victim.y = beater.y + 60; victim.z = beater.z;
    beater.batCd = 0;
    w.batBludger(beater, b, victim);
    Q.Game.rend.cam.tzoom = 1.15;
    Q.Game.rend.focusOn(w, 0, true);
  });
  await sleep(250);
  await page.screenshot({ path: path.join(OUT, '13-bludger.png') });

  /* --- Wide tactical view --- */
  await page.evaluate(() => {
    const w = Q.Game.world;
    w.resetPositions();
    w.quaffle.reset(Q.CFG.PITCH.CENTER_X, Q.CFG.PITCH.CENTER_Y, 80);
    Q.Game.rend.cam.tzoom = 0.5;
    Q.Game.rend.focusOn(w, 0, true);
  });
  await sleep(800);
  await page.screenshot({ path: path.join(OUT, '14-wide.png') });

  console.log('captured -> ' + OUT);
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
