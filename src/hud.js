/* ============================================================================
 * hud.js — In-match overlay drawn in screen space on the same canvas:
 * scoreboard, clock, commentary feed, radar, stamina/power meters, the aim
 * reticle and the phase banners.
 * ==========================================================================*/
(function (root) {
  'use strict';
  var Q = (root.Q = root.Q || {});
  var CFG = Q.CFG, U = Q.U;

  function Hud() {
    this.goalBanner = 0;
    this.goalText = '';
    this.goalTeam = 0;
    this.bigBanner = 0;
    this.bigText = '';
    this.bigSub = '';
    this.time = 0;
  }

  Hud.prototype.announce = function (text, sub, dur) {
    this.bigText = text;
    this.bigSub = sub || '';
    this.bigBanner = dur || 2.4;
  };

  Hud.prototype.goal = function (text, team) {
    this.goalText = text;
    this.goalTeam = team;
    this.goalBanner = 3.0;
  };

  Hud.prototype.update = function (dt) {
    this.time += dt;
    if (this.goalBanner > 0) this.goalBanner -= dt;
    if (this.bigBanner > 0) this.bigBanner -= dt;
  };

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  Hud.prototype.draw = function (ctx, world, rend, input) {
    var W = rend.w, H = rend.h;
    ctx.save();
    ctx.setTransform(rend.dpr, 0, 0, rend.dpr, 0, 0);

    /* Everything scales with the smaller viewports so the HUD stays legible
     * on a phone without swallowing the pitch. */
    this.s = U.clamp(Math.min(W / 1280, H / 760), 0.58, 1);
    /* On touch the bottom corners belong to the thumbs, so the radar and the
     * player panel move up out of the way. */
    this.touchMode = !!(rend.__input && rend.__input.isTouch());

    this.drawScoreboard(ctx, world, W);
    this.drawRadar(ctx, world, W, H);
    this.drawPlayerPanel(ctx, world, rend, W, H);
    this.drawFeed(ctx, world, W, H);
    this.drawSnitchStatus(ctx, world, W, H);
    this.drawReticle(ctx, world, rend, input);
    this.drawBanners(ctx, world, W, H);
    this.drawOffscreenMarkers(ctx, world, rend, W, H);
    this.drawTouchControls(ctx, world, rend);

    ctx.restore();
  };

  /* ---- Touch pads ------------------------------------------------------ */
  Hud.prototype.drawTouchControls = function (ctx, world, rend) {
    var inp = rend.__input;
    if (!inp || !inp.touch || !inp.touch.active) return;
    var t = inp.touch;

    /* virtual stick */
    if (t.stick.id !== null) {
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(t.stick.ox, t.stick.oy, 74, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.beginPath();
      ctx.arc(t.stick.ox + t.stick.dx * 74, t.stick.oy + t.stick.dy * 74, 28, 0, Math.PI * 2);
      ctx.fill();
    }

    var p = world.controlled;
    var hasBall = p && world.quaffle.holder === p;
    inp.buttonLayout().forEach(function (b) {
      var down = t.buttons[b.name] !== undefined;
      /* Context: the tackle pad becomes a bat swing for beaters. */
      var label = b.label;
      if (b.name === 'action' && p && p.role === 'beater') label = 'SWING';
      if (b.name === 'shoot' && !hasBall) label = '—';

      ctx.globalAlpha = down ? 0.95 : (b.name === 'shoot' && !hasBall ? 0.3 : 0.6);
      ctx.fillStyle = 'rgba(8,12,18,0.6)';
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = b.tone;
      ctx.lineWidth = down ? 3.5 : 2;
      ctx.stroke();

      ctx.fillStyle = b.tone;
      ctx.font = 'bold ' + Math.round(b.r * 0.36) + 'px "Trebuchet MS", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, b.x, b.y);
      ctx.globalAlpha = 1;
    });
  };

  /* ---- Scoreboard ---------------------------------------------------- */
  Hud.prototype.drawScoreboard = function (ctx, world, W) {
    var a = world.teams[0].cfg, b = world.teams[1].cfg;
    var k = this.s;
    var bw = 420 * k, bh = 62 * k, bx = (W - bw) / 2, by = 10 * k;

    ctx.fillStyle = 'rgba(10,14,22,0.82)';
    roundRect(ctx, bx, by, bw, bh, 10 * k);
    ctx.fill();
    ctx.strokeStyle = 'rgba(212,175,90,0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    /* house colour flashes */
    ctx.fillStyle = a.primary;
    roundRect(ctx, bx, by, 8 * k, bh, 4 * k); ctx.fill();
    ctx.fillStyle = b.primary;
    roundRect(ctx, bx + bw - 8 * k, by, 8 * k, bh, 4 * k); ctx.fill();

    ctx.textBaseline = 'middle';
    ctx.font = 'bold ' + (15 * k).toFixed(1) + 'px "Trebuchet MS", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f2e3c0';
    ctx.fillText(a.short, bx + 20 * k, by + 22 * k);
    ctx.textAlign = 'right';
    ctx.fillText(b.short, bx + bw - 20 * k, by + 22 * k);

    ctx.font = 'bold ' + (30 * k).toFixed(1) + 'px "Trebuchet MS", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(world.teams[0].score + '  –  ' + world.teams[1].score, bx + bw / 2, by + 24 * k);

    ctx.font = (12 * k).toFixed(1) + 'px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillStyle = '#9fb0c4';
    var clock = world.timeLimit > 0
      ? U.clock(world.time) + ' / ' + U.clock(world.timeLimit)
      : U.clock(world.time);
    ctx.fillText(clock, bx + bw / 2, by + 48 * k);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#8fa0b4';
    ctx.font = (11 * k).toFixed(1) + 'px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillText(a.name, bx + 20 * k, by + 44 * k);
    ctx.textAlign = 'right';
    ctx.fillText(b.name, bx + bw - 20 * k, by + 44 * k);
    this.scoreBottom = by + bh;
  };

  /* ---- Commentary feed ------------------------------------------------ */
  var TONE = {
    goal: '#ffd75e', snitch: '#ffe9a0', shot: '#cfe3ff', save: '#8ef0c0',
    steal: '#8ef0a0', hit: '#ff9c7a', bat: '#ffc38a', foul: '#ff7b7b',
    end: '#ffffff', info: '#b9c6d6'
  };

  Hud.prototype.drawFeed = function (ctx, world, W, H) {
    var items = world.feed.items;
    ctx.font = '13px "Trebuchet MS", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var fade = U.clamp(1 - (it.age - 5) / 3, 0, 1);
      if (fade <= 0) continue;
      var y = H - 132 - i * 20;
      ctx.globalAlpha = fade * (i === 0 ? 1 : 0.72);
      ctx.fillStyle = 'rgba(8,12,18,0.6)';
      var tw = ctx.measureText(it.text).width;
      roundRect(ctx, 14, y - 10, tw + 20, 20, 5);
      ctx.fill();
      ctx.fillStyle = TONE[it.tone] || TONE.info;
      ctx.fillText(it.text, 24, y);
    }
    ctx.globalAlpha = 1;
    void W;
  };

  /* ---- Radar ---------------------------------------------------------- */
  Hud.prototype.drawRadar = function (ctx, world, W, H) {
    var PT = CFG.PITCH;
    var rw = 200, rh = rw * (PT.WIDTH / PT.LENGTH);
    var rx = W - rw - 16, ry = H - rh - 16;

    ctx.fillStyle = 'rgba(8,12,18,0.78)';
    roundRect(ctx, rx - 6, ry - 6, rw + 12, rh + 12, 8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(212,175,90,0.4)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = 'rgba(46,92,40,0.7)';
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.beginPath();
    ctx.moveTo(rx + rw / 2, ry); ctx.lineTo(rx + rw / 2, ry + rh);
    ctx.stroke();

    function px(x) { return rx + (x / PT.LENGTH) * rw; }
    function py(y) { return ry + (y / PT.WIDTH) * rh; }

    /* hoops */
    ctx.fillStyle = '#e8c665';
    world.hoops.forEach(function (set) {
      set.forEach(function (h) { ctx.fillRect(px(h.x) - 1.5, py(h.y) - 1.5, 3, 3); });
    });

    /* players */
    world.players.forEach(function (p) {
      var cfg = world.teams[p.team].cfg;
      ctx.fillStyle = cfg.primary;
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.lineWidth = 0.8;
      var r = p === world.controlled ? 4 : 2.6;
      ctx.beginPath();
      ctx.arc(px(p.x), py(p.y), r, 0, Math.PI * 2);
      ctx.fill();
      if (p === world.controlled) { ctx.strokeStyle = '#ffe27a'; ctx.lineWidth = 1.6; ctx.stroke(); }
      else if (p.role === 'seeker') { ctx.stroke(); }
    });

    /* balls */
    var q = world.quaffle;
    ctx.fillStyle = '#e07a4a';
    ctx.beginPath(); ctx.arc(px(q.x), py(q.y), 2.6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#111';
    world.bludgers.forEach(function (b) {
      ctx.beginPath(); ctx.arc(px(b.x), py(b.y), 2.2, 0, Math.PI * 2); ctx.fill();
    });
    if (world.snitch.active && world.snitch.visible) {
      ctx.fillStyle = '#ffe066';
      ctx.beginPath(); ctx.arc(px(world.snitch.x), py(world.snitch.y), 3, 0, Math.PI * 2); ctx.fill();
    }
  };

  /* ---- Controlled-player panel ---------------------------------------- */
  Hud.prototype.drawPlayerPanel = function (ctx, world, rend, W, H) {
    var p = world.controlled;
    if (!p) return;
    var bw = 236, bh = 84, bx = 16, by = H - bh - 16;

    ctx.fillStyle = 'rgba(8,12,18,0.8)';
    roundRect(ctx, bx, by, bw, bh, 9); ctx.fill();
    ctx.strokeStyle = 'rgba(212,175,90,0.4)';
    ctx.lineWidth = 1; ctx.stroke();

    var cfg = world.teams[p.team].cfg;
    ctx.fillStyle = cfg.primary;
    roundRect(ctx, bx, by, 6, bh, 3); ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 15px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillStyle = '#f2e3c0';
    ctx.fillText(p.name, bx + 16, by + 18);
    ctx.font = '11px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillStyle = '#93a4b8';
    ctx.fillText(CFG.ROLES[p.role].label + '  ·  #' + p.number, bx + 16, by + 34);

    /* stamina */
    this.meter(ctx, bx + 16, by + 46, bw - 32, 7, p.stamina / CFG.PLAYER.STAMINA_MAX,
      p.stamina < 25 ? '#e2643c' : '#5ad0ff', 'STAMINA');

    /* shot power (only while charging) or altitude */
    if (p.charging) {
      this.meter(ctx, bx + 16, by + 64, bw - 32, 7,
        p.chargeT / CFG.QUAFFLE.CHARGE_TIME, '#ffd75e', 'POWER');
    } else {
      this.meter(ctx, bx + 16, by + 64, bw - 32, 7,
        p.z / CFG.PITCH.CEILING, '#9d8cff', 'ALTITUDE');
    }
    void rend; void W;
  };

  Hud.prototype.meter = function (ctx, x, y, w, h, frac, color, label) {
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    roundRect(ctx, x, y, w, h, h / 2); ctx.fill();
    ctx.fillStyle = color;
    roundRect(ctx, x, y, Math.max(2, w * U.clamp(frac, 0, 1)), h, h / 2); ctx.fill();
    ctx.font = '9px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.textAlign = 'right';
    ctx.fillText(label, x + w, y - 4);
    ctx.textAlign = 'left';
  };

  /* ---- Snitch status --------------------------------------------------- */
  Hud.prototype.drawSnitchStatus = function (ctx, world, W, H) {
    var s = world.snitch;
    var text, color;
    if (s.caughtBy) return;
    if (!s.active) {
      var left = Math.max(0, world.snitchDelay - world.time);
      text = 'Snitch released in ' + U.clock(left);
      color = '#9fb0c4';
    } else if (s.visible) {
      text = '✦ SNITCH IN PLAY';
      color = '#ffe066';
    } else {
      text = '✦ Snitch has vanished';
      color = '#c9a94a';
    }
    ctx.font = 'bold 12px "Trebuchet MS", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    var tw = ctx.measureText(text).width;
    ctx.fillStyle = 'rgba(8,12,18,0.72)';
    roundRect(ctx, W / 2 - tw / 2 - 12, 82, tw + 24, 22, 6);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.fillText(text, W / 2, 93);
    void H;
  };

  /* ---- Aim reticle ----------------------------------------------------- */
  Hud.prototype.drawReticle = function (ctx, world, rend, input) {
    var p = world.controlled;
    if (!p || !input || input.mx === undefined) return;
    if (world.phase === 'ended') return;

    var s = rend.toScreen(input.mx, input.my, p.z);
    var hasBall = world.quaffle.holder === p;

    /* Snap indicator when a hoop is in range of the cursor. */
    var hoops = world.hoops[1 - p.team];
    var near = null, bd = Infinity;
    for (var i = 0; i < hoops.length; i++) {
      var d = U.dist(input.mx, input.my, hoops[i].x, hoops[i].y);
      if (d < bd) { bd = d; near = hoops[i]; }
    }
    if (hasBall && near && bd < 240) {
      var hs = rend.toScreen(near.x, near.y, near.z);
      ctx.strokeStyle = 'rgba(255,214,94,0.85)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.arc(hs.x, hs.y, 26 * rend.cam.zoom + 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      var ps = rend.toScreen(p.x, p.y, p.z);
      ctx.strokeStyle = 'rgba(255,214,94,0.28)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(ps.x, ps.y); ctx.lineTo(hs.x, hs.y); ctx.stroke();
    }

    ctx.strokeStyle = hasBall ? 'rgba(255,225,120,0.9)' : 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(s.x, s.y, 9, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s.x - 15, s.y); ctx.lineTo(s.x - 4, s.y);
    ctx.moveTo(s.x + 4, s.y); ctx.lineTo(s.x + 15, s.y);
    ctx.moveTo(s.x, s.y - 15); ctx.lineTo(s.x, s.y - 4);
    ctx.moveTo(s.x, s.y + 4); ctx.lineTo(s.x, s.y + 15);
    ctx.stroke();
  };

  /* ---- Off-screen markers for the ball and snitch ---------------------- */
  Hud.prototype.drawOffscreenMarkers = function (ctx, world, rend, W, H) {
    var targets = [];
    var q = world.quaffle;
    targets.push({ x: q.x, y: q.y, z: q.z, color: '#e07a4a', label: 'Q' });
    if (world.snitch.active && world.snitch.visible) {
      targets.push({ x: world.snitch.x, y: world.snitch.y, z: world.snitch.z, color: '#ffe066', label: '✦' });
    }
    var pad = 42;
    targets.forEach(function (t) {
      var s = rend.toScreen(t.x, t.y, t.z);
      if (s.x > pad && s.x < W - pad && s.y > pad && s.y < H - pad) return;
      var cx = W / 2, cy = H / 2;
      var dx = s.x - cx, dy = s.y - cy;
      var m = Math.max(Math.abs(dx) / (W / 2 - pad), Math.abs(dy) / (H / 2 - pad));
      var mx = cx + dx / m, my = cy + dy / m;
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(Math.atan2(dy, dx));
      ctx.fillStyle = t.color;
      ctx.beginPath();
      ctx.moveTo(12, 0); ctx.lineTo(-8, -8); ctx.lineTo(-8, 8);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    });
  };

  /* ---- Banners --------------------------------------------------------- */
  Hud.prototype.drawBanners = function (ctx, world, W, H) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (world.phase === 'kickoff') {
      var n = Math.ceil(world.phaseT);
      ctx.font = 'bold 90px "Trebuchet MS", system-ui, sans-serif';
      ctx.fillStyle = 'rgba(255,255,255,' + U.clamp(world.phaseT % 1, 0.25, 0.9) + ')';
      ctx.fillText(n > 0 ? String(n) : 'GO!', W / 2, H / 2 - 40);
    }

    if (this.goalBanner > 0) {
      var t = 1 - this.goalBanner / 3.0;
      var slide = U.clamp(t * 6, 0, 1) * (1 - U.clamp((t - 0.85) * 7, 0, 1));
      var cfg = world.teams[this.goalTeam].cfg;
      var by = H * 0.30;
      ctx.globalAlpha = slide;
      ctx.fillStyle = cfg.primary;
      ctx.fillRect(0, by - 40, W, 80);
      ctx.fillStyle = cfg.secondary;
      ctx.fillRect(0, by + 38, W, 4);
      ctx.fillRect(0, by - 42, W, 4);
      ctx.font = 'bold 44px "Trebuchet MS", system-ui, sans-serif';
      ctx.fillStyle = '#fff';
      ctx.fillText(this.goalText, W / 2, by);
      ctx.globalAlpha = 1;
    }

    if (this.bigBanner > 0) {
      var bt = U.clamp(this.bigBanner * 2, 0, 1);
      ctx.globalAlpha = bt;
      ctx.font = 'bold 40px "Trebuchet MS", system-ui, sans-serif';
      ctx.fillStyle = '#ffe066';
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      ctx.lineWidth = 6;
      ctx.strokeText(this.bigText, W / 2, H * 0.24);
      ctx.fillText(this.bigText, W / 2, H * 0.24);
      if (this.bigSub) {
        ctx.font = '16px "Trebuchet MS", system-ui, sans-serif';
        ctx.fillStyle = '#e6eef8';
        ctx.strokeText(this.bigSub, W / 2, H * 0.24 + 32);
        ctx.fillText(this.bigSub, W / 2, H * 0.24 + 32);
      }
      ctx.globalAlpha = 1;
    }

    if (world.phase === 'penalty' && world.penalty) {
      ctx.font = 'bold 18px "Trebuchet MS", system-ui, sans-serif';
      ctx.fillStyle = '#ff9c7a';
      ctx.fillText('PENALTY SHOT', W / 2, 138);
    }
  };

  Q.Hud = Hud;
})(typeof globalThis !== 'undefined' ? globalThis : this);
