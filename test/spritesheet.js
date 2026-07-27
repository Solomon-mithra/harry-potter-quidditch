/* Renders every sprite at 8x so the pixel art can actually be judged.
 *   node test/spritesheet.js
 */
'use strict';
const puppeteer = require('puppeteer-core');
const path = require('path');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = path.join(__dirname, '..', 'screenshots', '30-spritesheet.png');

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: true, args: ['--no-sandbox', '--mute-audio']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1500, height: 980 });
  await page.goto('http://localhost:8712/index.html', { waitUntil: 'networkidle0' });

  await page.evaluate(() => {
    const houses = Object.keys(Q.CFG.TEAMS);
    Q.Sprites.build(houses.map(h => Q.CFG.TEAMS[h]));

    document.body.innerHTML = '';
    document.body.style.cssText =
      'background:#2f6428;margin:0;padding:18px;font:13px "Trebuchet MS",sans-serif;color:#fff';

    const SCALE = 7;
    const dirNames = ['E', 'SE', 'SW', 'W', 'NW', 'NE'];

    const head = document.createElement('div');
    head.style.cssText = 'font-size:17px;font-weight:bold;margin-bottom:10px';
    head.textContent = 'Rider sprites — 6 facings per house (bottom row of each house: Beater with bat)';
    document.body.appendChild(head);

    houses.forEach((h, hi) => {
      const cfg = Q.CFG.TEAMS[h];
      const row = document.createElement('div');
      row.style.cssText = 'margin-bottom:14px';
      const label = document.createElement('div');
      label.style.cssText = 'font-weight:bold;color:' + (cfg.light || cfg.primary) + ';margin-bottom:3px';
      label.textContent = cfg.name;
      row.appendChild(label);

      [false, true].forEach(bat => {
        const strip = document.createElement('div');
        strip.style.cssText = 'display:flex;gap:8px;align-items:flex-end';
        for (let d = 0; d < 6; d++) {
          const wrap = document.createElement('div');
          wrap.style.cssText = 'text-align:center';
          const c = document.createElement('canvas');
          c.width = Q.Sprites.PW * SCALE;
          c.height = Q.Sprites.PH * SCALE;
          c.style.cssText = 'image-rendering:pixelated;background:rgba(0,0,0,.16);border-radius:3px';
          const g = c.getContext('2d');
          g.imageSmoothingEnabled = false;
          g.drawImage(Q.Sprites.rider(cfg.id, hi + d, d, bat), 0, 0, c.width, c.height);
          wrap.appendChild(c);
          const t = document.createElement('div');
          t.style.cssText = 'font-size:10px;opacity:.75';
          t.textContent = dirNames[d];
          wrap.appendChild(t);
          strip.appendChild(wrap);
        }
        row.appendChild(strip);
      });
      document.body.appendChild(row);
    });

    /* balls */
    const ballRow = document.createElement('div');
    ballRow.style.cssText = 'display:flex;gap:10px;align-items:flex-end;margin-top:6px';
    const balls = [['Quaffle', Q.Sprites.quaffle], ['Bludger', Q.Sprites.bludger],
                   ['Snitch 1', Q.Sprites.snitch[0]], ['Snitch 2', Q.Sprites.snitch[1]],
                   ['Snitch 3', Q.Sprites.snitch[2]]];
    balls.forEach(([name, img]) => {
      const wrap = document.createElement('div');
      wrap.style.textAlign = 'center';
      const c = document.createElement('canvas');
      c.width = img.width * SCALE; c.height = img.height * SCALE;
      c.style.cssText = 'image-rendering:pixelated;background:rgba(0,0,0,.16);border-radius:3px';
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.drawImage(img, 0, 0, c.width, c.height);
      wrap.appendChild(c);
      const t = document.createElement('div');
      t.style.cssText = 'font-size:10px;opacity:.75';
      t.textContent = name;
      wrap.appendChild(t);
      ballRow.appendChild(wrap);
    });
    document.body.appendChild(ballRow);
  });

  await new Promise(r => setTimeout(r, 400));
  await page.screenshot({ path: OUT, fullPage: true });
  console.log('sheet -> ' + OUT);
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
