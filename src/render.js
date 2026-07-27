/* ============================================================================
 * render.js — Canvas 2D renderer.
 *
 * Projection: axonometric (rotated orthographic). The world is 3D — x along
 * the pitch, y across it, z altitude — and every point is projected through a
 * fixed yaw + elevation. That matters for more than looks: a goal hoop is a
 * ring in the y-z plane, and under a plain top-down projection it would
 * collapse to a line. With yaw it projects to a genuine ellipse you can see
 * the Quaffle pass through.
 *
 * Because the projection is linear and orthographic, panning the camera is a
 * translation in projected space and zooming is a uniform scale — which lets
 * the entire static pitch be pre-rendered once into an offscreen layer and
 * blitted each frame.
 * ==========================================================================*/
(function (root) {
  'use strict';
  var Q = (root.Q = root.Q || {});
  var CFG = Q.CFG, U = Q.U;

  /* Yaw and elevation are chosen so the goal rings project to a usefully
   * FAT ellipse. A shallow yaw makes the ring collapse toward a sliver and
   * you cannot judge whether a shot is on line. */
  var YAW = 32 * Math.PI / 180;
  var ELEV = 42 * Math.PI / 180;
  var cosA = Math.cos(YAW), sinA = Math.sin(YAW);
  var sinE = Math.sin(ELEV), cosE = Math.cos(ELEV);

  /* ---- Projection --------------------------------------------------- */
  function projX(x, y) { return x * cosA + y * sinA; }
  function projY(x, y, z) { return x * sinA * sinE - y * cosA * sinE - z * cosE; }
  function depthOf(x, y, z) { return x * sinA * cosE - y * cosA * cosE + z * sinE; }

  /* Inverse: screen point -> world ground point at a given altitude. */
  function unproject(sx, sy, z) {
    var b = sy + z * cosE;
    var det = -sinE;
    return {
      x: (sx * (-cosA * sinE) - sinA * b) / det,
      y: (cosA * b - sinA * sinE * sx) / det
    };
  }

  /* Direction of a world heading, in screen space. */
  function headingToScreen(f) {
    var dx = Math.cos(f), dy = Math.sin(f);
    return Math.atan2(dx * sinA * sinE - dy * cosA * sinE, dx * cosA + dy * sinA);
  }

  /* Convert a screen-space input vector into world XY. */
  function screenDirToWorld(ix, iy) {
    /* iy is "up the screen" positive. */
    return {
      x: ix * cosA + iy * -sinA,
      y: ix * sinA + iy * cosA
    };
  }

  /* ===================================================================
   * Renderer
   * =================================================================*/
  function Renderer(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cam = { x: 0, y: 0, zoom: CFG.CAMERA.ZOOM_DEFAULT, tx: 0, ty: 0,
                 tzoom: CFG.CAMERA.ZOOM_DEFAULT, shake: 0 };
    this.pitchLayer = null;
    this.crowdSeed = 20250726;
    this.time = 0;
    this.dpr = 1;
    this.flash = 0;
    this.flashColor = '#fff';
    this.buildPitchLayer();
  }

  Renderer.prototype.resize = function (w, h, dpr) {
    this.dpr = dpr || 1;
    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.w = w; this.h = h;
  };

  /* ---- Static pitch layer ------------------------------------------- */
  Renderer.prototype.buildPitchLayer = function () {
    var PT = CFG.PITCH;
    var pad = 620;                       // room for stands and sky beyond
    var corners = [];
    for (var i = 0; i < 8; i++) {
      var x = (i & 1) ? PT.LENGTH + pad : -pad;
      var y = (i & 2) ? PT.WIDTH + pad : -pad;
      var z = (i & 4) ? 260 : 0;
      corners.push({ x: projX(x, y), y: projY(x, y, z) });
    }
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    corners.forEach(function (c) {
      minX = Math.min(minX, c.x); maxX = Math.max(maxX, c.x);
      minY = Math.min(minY, c.y); maxY = Math.max(maxY, c.y);
    });

    var cw = Math.ceil(maxX - minX), ch = Math.ceil(maxY - minY);
    var cv = (typeof document !== 'undefined')
      ? document.createElement('canvas') : null;
    if (!cv) return;
    cv.width = cw; cv.height = ch;
    var g = cv.getContext('2d');

    this.layerOx = -minX;
    this.layerOy = -minY;
    var ox = this.layerOx, oy = this.layerOy;

    function P(x, y, z) { return [projX(x, y) + ox, projY(x, y, z) + oy]; }
    function poly(pts, fill, stroke, lw) {
      g.beginPath();
      for (var i = 0; i < pts.length; i++) {
        var p = P(pts[i][0], pts[i][1], pts[i][2] || 0);
        if (i === 0) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]);
      }
      g.closePath();
      if (fill) { g.fillStyle = fill; g.fill(); }
      if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw || 3; g.stroke(); }
    }

    var rng = new U.Rng(this.crowdSeed);

    /* --- Surrounding ground --- */
    poly([[-pad, -pad], [PT.LENGTH + pad, -pad],
          [PT.LENGTH + pad, PT.WIDTH + pad], [-pad, PT.WIDTH + pad]], '#1d2f1a');

    /* --- Stands: four raked banks of colour around the pitch --- */
    this.drawStands(g, P, rng);

    /* --- Playing surface, mown in stripes --- */
    var stripes = 16;
    for (var s = 0; s < stripes; s++) {
      var x0 = PT.LENGTH * (s / stripes), x1 = PT.LENGTH * ((s + 1) / stripes);
      poly([[x0, 0], [x1, 0], [x1, PT.WIDTH], [x0, PT.WIDTH]],
        s % 2 ? '#3f7a33' : '#376e2c');
    }

    /* Subtle turf texture */
    g.globalAlpha = 0.05;
    for (var t = 0; t < 900; t++) {
      var tx = rng.range(0, PT.LENGTH), ty = rng.range(0, PT.WIDTH);
      var p = P(tx, ty, 0);
      g.fillStyle = rng.chance(0.5) ? '#000' : '#dfffcf';
      g.fillRect(p[0], p[1], 2, 2);
    }
    g.globalAlpha = 1;

    /* --- Markings --- */
    var LINE = 'rgba(255,255,255,0.72)';
    poly([[0, 0], [PT.LENGTH, 0], [PT.LENGTH, PT.WIDTH], [0, PT.WIDTH]], null, LINE, 5);
    /* halfway */
    g.beginPath();
    var a = P(PT.CENTER_X, 0, 0), b = P(PT.CENTER_X, PT.WIDTH, 0);
    g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]);
    g.strokeStyle = LINE; g.lineWidth = 5; g.stroke();

    /* centre circle + spot */
    this.groundCircle(g, P, PT.CENTER_X, PT.CENTER_Y, 210, LINE, 5);
    this.groundCircle(g, P, PT.CENTER_X, PT.CENTER_Y, 14, LINE, 5, true);

    /* scoring areas: a semicircle in front of each set of hoops */
    [CFG.HOOP.POLE_X_LEFT, CFG.HOOP.POLE_X_RIGHT].forEach(function (hx) {
      this.groundCircle(g, P, hx, PT.CENTER_Y, 420, LINE, 5);
      this.groundCircle(g, P, hx, PT.CENTER_Y, 120, 'rgba(255,255,255,0.35)', 4);
    }, this);

    /* penalty spots */
    [CFG.HOOP.POLE_X_LEFT + CFG.MATCH.PENALTY_SPOT_INSET,
     CFG.HOOP.POLE_X_RIGHT - CFG.MATCH.PENALTY_SPOT_INSET].forEach(function (px) {
      this.groundCircle(g, P, px, PT.CENTER_Y, 12, LINE, 4, true);
    }, this);

    this.pitchLayer = cv;
  };

  Renderer.prototype.groundCircle = function (g, P, cx, cy, r, style, lw, fill) {
    g.beginPath();
    for (var i = 0; i <= 48; i++) {
      var th = i / 48 * Math.PI * 2;
      var p = P(cx + Math.cos(th) * r, cy + Math.sin(th) * r, 0);
      if (i === 0) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]);
    }
    if (fill) { g.fillStyle = style; g.fill(); }
    else { g.strokeStyle = style; g.lineWidth = lw; g.stroke(); }
  };

  /* Four raked banks of terracing. Each bank is built as a stack of steps
   * rising away from the pitch, so the rake reads as depth rather than as a
   * flat dark band, with a packed crowd on every tier. */
  Renderer.prototype.drawStands = function (g, P, rng) {
    var PT = CFG.PITCH;
    var inset = 160, depth = 430, height = 250;
    var TIERS = 12;
    var houseColors = ['#a5252a', '#2f9c4a', '#3f63b8', '#e0b64a'];

    var banks = [
      { a: [-inset, -inset], b: [PT.LENGTH + inset, -inset], out: [0, -depth], near: true },
      { a: [PT.LENGTH + inset, PT.WIDTH + inset], b: [-inset, PT.WIDTH + inset], out: [0, depth] },
      { a: [-inset, PT.WIDTH + inset], b: [-inset, -inset], out: [-depth, 0] },
      { a: [PT.LENGTH + inset, -inset], b: [PT.LENGTH + inset, PT.WIDTH + inset], out: [depth, 0] }
    ];

    banks.forEach(function (bank, bi) {
      var ax = bank.a[0], ay = bank.a[1], bx = bank.b[0], by = bank.b[1];
      var ox2 = bank.out[0], oy2 = bank.out[1];

      function at(t, u, z) {
        return P(U.lerp(ax, bx, t) + ox2 * u, U.lerp(ay, by, t) + oy2 * u, z);
      }
      function quad(t0, t1, u0, u1, z0, z1, fill) {
        var p1 = at(t0, u0, z0), p2 = at(t1, u0, z0),
            p3 = at(t1, u1, z1), p4 = at(t0, u1, z1);
        g.beginPath();
        g.moveTo(p1[0], p1[1]); g.lineTo(p2[0], p2[1]);
        g.lineTo(p3[0], p3[1]); g.lineTo(p4[0], p4[1]);
        g.closePath();
        g.fillStyle = fill;
        g.fill();
      }

      /* Retaining wall at the pitch edge. */
      quad(0, 1, 0, 0, 0, 34, '#1a1610');

      for (var tier = 0; tier < TIERS; tier++) {
        var u0 = tier / TIERS, u1 = (tier + 1) / TIERS;
        var z0 = 34 + height * u0, z1 = 34 + height * u1;
        /* riser (vertical face) then tread (the step itself) */
        quad(0, 1, u0, u0, z0, z1, tier % 2 ? '#332720' : '#3a2d24');
        quad(0, 1, u0, u1, z1, z1, '#241c16');

        /* crowd along this tier */
        var seats = 88;
        for (var i = 0; i < seats; i++) {
          if (!rng.chance(0.86)) continue;
          var t = (i + rng.range(0.15, 0.85)) / seats;
          var pp = at(t, U.lerp(u0, u1, 0.55), z1 + 10);
          var shade = 0.62 + u1 * 0.3;
          g.globalAlpha = shade;
          g.fillStyle = houseColors[(bi + (rng.chance(0.55) ? 0 : 1) + (rng.chance(0.25) ? 2 : 0)) % 4];
          g.fillRect(pp[0] - 2.2, pp[1] - 6, 4.4, 7);      // body
          g.fillStyle = 'rgba(246,222,192,' + (0.72 * shade) + ')';
          g.fillRect(pp[0] - 1.6, pp[1] - 10, 3.2, 3.4);   // head
          g.globalAlpha = 1;
        }
      }

      /* Top rail and roof lip. */
      var r1 = at(0, 1, 34 + height), r2 = at(1, 1, 34 + height);
      g.beginPath(); g.moveTo(r1[0], r1[1]); g.lineTo(r2[0], r2[1]);
      g.strokeStyle = '#0f0d09'; g.lineWidth = 9; g.stroke();

      /* Pennant poles along the back of the bank. */
      for (var f = 0; f <= 6; f++) {
        var ft = f / 6;
        var base = at(ft, 1, 34 + height);
        var top = at(ft, 1, 34 + height + 130);
        g.beginPath(); g.moveTo(base[0], base[1]); g.lineTo(top[0], top[1]);
        g.strokeStyle = '#7a613c'; g.lineWidth = 4; g.stroke();
        g.fillStyle = houseColors[(bi * 3 + f) % 4];
        g.beginPath();
        g.moveTo(top[0], top[1]);
        g.lineTo(top[0] + 34, top[1] + 10);
        g.lineTo(top[0], top[1] + 24);
        g.closePath(); g.fill();
      }
    });
  };

  /* ===================================================================
   * Camera
   * =================================================================*/
  Renderer.prototype.focusOn = function (world, dt, snap) {
    var target = world.controlled || world.quaffle.holder || world.quaffle;
    /* Look slightly ahead of the action. */
    var lx = target.x + (target.vx || 0) * CFG.CAMERA.LOOKAHEAD;
    var ly = target.y + (target.vy || 0) * CFG.CAMERA.LOOKAHEAD;
    var lz = target.z || 0;

    var px = projX(lx, ly), py = projY(lx, ly, lz);
    if (snap) { this.cam.x = px; this.cam.y = py; }
    else {
      this.cam.x = U.damp(this.cam.x, px, CFG.CAMERA.LERP, dt);
      this.cam.y = U.damp(this.cam.y, py, CFG.CAMERA.LERP, dt);
    }
    this.cam.zoom = U.damp(this.cam.zoom, this.cam.tzoom, 4, dt);
    if (this.cam.shake > 0) this.cam.shake = Math.max(0, this.cam.shake - dt * 2.2);
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 2.4);
  };

  Renderer.prototype.toScreen = function (x, y, z) {
    var z0 = this.cam.zoom;
    return {
      x: (projX(x, y) - this.cam.x) * z0 + this.w / 2,
      y: (projY(x, y, z) - this.cam.y) * z0 + this.h / 2
    };
  };

  Renderer.prototype.screenToWorld = function (sx, sy, z) {
    var z0 = this.cam.zoom;
    return unproject((sx - this.w / 2) / z0 + this.cam.x,
                     (sy - this.h / 2) / z0 + this.cam.y, z || 0);
  };

  /* ===================================================================
   * Frame
   * =================================================================*/
  Renderer.prototype.draw = function (world, dt) {
    var ctx = this.ctx;
    this.time += dt;
    var W = this.w, H = this.h;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    /* sky */
    var sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#16233d');
    sky.addColorStop(0.45, '#2c4468');
    sky.addColorStop(1, '#43607f');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    var shakeX = 0, shakeY = 0;
    if (this.cam.shake > 0) {
      var m = this.cam.shake * 9;
      shakeX = (Math.sin(this.time * 61) + Math.sin(this.time * 37)) * m;
      shakeY = (Math.cos(this.time * 53) + Math.sin(this.time * 43)) * m;
    }
    ctx.save();
    ctx.translate(shakeX, shakeY);

    /* pitch layer */
    var z0 = this.cam.zoom;
    if (this.pitchLayer) {
      ctx.save();
      ctx.translate(W / 2 - this.cam.x * z0, H / 2 - this.cam.y * z0);
      ctx.scale(z0, z0);
      ctx.drawImage(this.pitchLayer, -this.layerOx, -this.layerOy);
      ctx.restore();
    }

    /* --- collect drawables and depth sort --- */
    var items = [];
    var self = this;

    world.hoops.forEach(function (set, side) {
      set.forEach(function (h) {
        items.push({ d: depthOf(h.x, h.y, h.z), fn: function () { self.drawHoop(world, h, side); } });
      });
    });

    /* shadows first — they sit on the ground and never occlude */
    this.drawShadows(world);

    world.players.forEach(function (p) {
      items.push({ d: depthOf(p.x, p.y, p.z), fn: function () { self.drawPlayer(world, p); } });
    });
    world.bludgers.forEach(function (b) {
      items.push({ d: depthOf(b.x, b.y, b.z), fn: function () { self.drawBludger(b); } });
    });
    var q = world.quaffle;
    items.push({ d: depthOf(q.x, q.y, q.z), fn: function () { self.drawQuaffle(q); } });
    if (world.snitch.active && world.snitch.visible) {
      var s = world.snitch;
      items.push({ d: depthOf(s.x, s.y, s.z), fn: function () { self.drawSnitch(s); } });
    }

    items.sort(function (a, b) { return a.d - b.d; });
    for (var i = 0; i < items.length; i++) items[i].fn();

    this.drawEffects(world);
    ctx.restore();

    if (this.flash > 0) {
      ctx.globalAlpha = this.flash * 0.5;
      ctx.fillStyle = this.flashColor;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }
  };

  /* ---- Shadows ------------------------------------------------------- */
  Renderer.prototype.drawShadows = function (world) {
    var ctx = this.ctx;
    var self = this;
    function shadow(e, r) {
      var s = self.toScreen(e.x, e.y, 0);
      var alt = U.clamp(1 - (e.z || 0) / CFG.PITCH.CEILING, 0.18, 1);
      ctx.globalAlpha = 0.32 * alt;
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.ellipse(s.x, s.y, r * self.cam.zoom * (0.6 + alt * 0.5),
        r * self.cam.zoom * (0.6 + alt * 0.5) * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    world.players.forEach(function (p) { shadow(p, 22); });
    world.bludgers.forEach(function (b) { shadow(b, 12); });
    shadow(world.quaffle, 10);
    if (world.snitch.active && world.snitch.visible) shadow(world.snitch, 7);
    ctx.globalAlpha = 1;
  };

  /* ---- Hoops --------------------------------------------------------- */
  Renderer.prototype.drawHoop = function (world, h, side) {
    var ctx = this.ctx, z0 = this.cam.zoom;
    var base = this.toScreen(h.x, h.y, 0);
    var top = this.toScreen(h.x, h.y, h.z - h.r);

    /* pole */
    var grad = ctx.createLinearGradient(base.x, base.y, top.x, top.y);
    grad.addColorStop(0, '#5c4a2a');
    grad.addColorStop(1, '#b9964f');
    ctx.strokeStyle = grad;
    ctx.lineWidth = Math.max(2, 9 * z0);
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(top.x, top.y);
    ctx.stroke();

    /* base plinth */
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(base.x, base.y, 16 * z0, 8 * z0, 0, 0, Math.PI * 2);
    ctx.fill();

    /* ring: project points around the circle in the y-z plane */
    var pts = [];
    for (var i = 0; i <= 40; i++) {
      var th = i / 40 * Math.PI * 2;
      pts.push(this.toScreen(h.x, h.y + Math.cos(th) * h.r, h.z + Math.sin(th) * h.r));
    }
    /* Slight glow when this hoop is being aimed at. */
    var live = world.quaffle.shotTargetHoop === h && !world.quaffle.holder;
    ctx.beginPath();
    for (var k = 0; k < pts.length; k++) {
      if (k === 0) ctx.moveTo(pts[k].x, pts[k].y); else ctx.lineTo(pts[k].x, pts[k].y);
    }
    if (live) {
      ctx.strokeStyle = 'rgba(255,235,150,0.55)';
      ctx.lineWidth = Math.max(4, 15 * z0);
      ctx.stroke();
    }
    ctx.strokeStyle = '#e8c665';
    ctx.lineWidth = Math.max(2.5, 8 * z0);
    ctx.stroke();
    ctx.strokeStyle = '#8d6a26';
    ctx.lineWidth = Math.max(1, 3 * z0);
    ctx.stroke();
    void side;
  };

  /* ---- Players -------------------------------------------------------
   * Pixel-art sprites: one of six facings, blitted with smoothing off so
   * the art stays chunky. Everything around the sprite (trail, selection
   * ring, nameplate, stun stars) is still drawn procedurally.            */
  Renderer.prototype.drawPlayer = function (world, p) {
    var S = Q.Sprites;
    if (S && S.ready) return this.drawPlayerSprite(world, p);
    return this.drawPlayerVector(world, p);
  };

  /* Quantise the blit scale so sprite pixels stay near-square. */
  function pixelScale(zoom) {
    var s = zoom * 1.55;
    return Math.max(1, Math.round(s * 2) / 2);
  }

  Renderer.prototype.drawPlayerSprite = function (world, p) {
    var ctx = this.ctx, z0 = this.cam.zoom, S = Q.Sprites;
    var s = this.toScreen(p.x, p.y, p.z);
    var team = world.teams[p.team].cfg;
    var isUser = p === world.controlled;

    var ang = headingToScreen(p.facing);
    var dir = S.dirFor(ang);
    var sheet = S.rider(team.id, p.number - 1, dir, p.role === 'beater');
    if (!sheet) return this.drawPlayerVector(world, p);

    /* speed trail */
    var spd = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
    if (spd > 200) {
      var t = U.clamp((spd - 200) / 320, 0, 1);
      ctx.strokeStyle = p.sprinting ? 'rgba(255,214,140,' + (0.30 * t) + ')'
                                    : 'rgba(210,235,255,' + (0.18 * t) + ')';
      ctx.lineWidth = 13 * z0 * t;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      var back = this.toScreen(p.x - p.vx * 0.13, p.y - p.vy * 0.13, p.z - p.vz * 0.13);
      ctx.lineTo(back.x, back.y);
      ctx.stroke();
      ctx.lineCap = 'butt';
    }

    /* selection ring + altitude tether under the player you control */
    if (isUser) {
      var g = this.toScreen(p.x, p.y, 0);
      ctx.strokeStyle = 'rgba(255,225,120,0.9)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(g.x, g.y, 26 * z0, 13 * z0, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,225,120,0.28)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(g.x, g.y); ctx.lineTo(s.x, s.y); ctx.stroke();
    }

    var k = pixelScale(z0);
    var bob = Math.round(Math.sin(this.time * 6 + p.id) * 1.4) * k;
    var w = S.PW * k, h = S.PH * k;
    /* Snap to whole device pixels — half-pixel blits reintroduce blur. */
    var dx = Math.round(s.x - S.CX * k);
    var dy = Math.round(s.y - S.CY * k) + bob;

    var prevSmooth = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;

    /* A stunned rider flickers and tilts. */
    if (p.isStunned()) {
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(Math.sin(this.time * 22) * 0.22);
      ctx.globalAlpha = 0.55 + 0.45 * Math.abs(Math.sin(this.time * 16));
      ctx.drawImage(sheet, Math.round(-S.CX * k), Math.round(-S.CY * k), w, h);
      ctx.globalAlpha = 1;
      ctx.restore();
    } else {
      ctx.drawImage(sheet, dx, dy, w, h);
    }

    /* the Quaffle, tucked under the carrying arm */
    if (world.quaffle.holder === p && S.quaffle) {
      var qk = k * 0.85;
      var side = (dir === 3 || dir === 2 || dir === 4) ? -1 : 1;
      ctx.drawImage(S.quaffle,
        Math.round(s.x + side * 7 * k - 7 * qk),
        Math.round(s.y - 3 * k - 7 * qk) + bob,
        14 * qk, 14 * qk);
    }
    ctx.imageSmoothingEnabled = prevSmooth;

    /* stunned stars */
    if (p.isStunned()) {
      ctx.fillStyle = '#ffe266';
      for (var i = 0; i < 3; i++) {
        var a2 = this.time * 7 + i * 2.09;
        ctx.beginPath();
        ctx.arc(s.x + Math.cos(a2) * 12 * z0, s.y - 26 * z0 + Math.sin(a2) * 4 * z0,
          2.4 * z0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    this.drawNamePlate(world, p, s, isUser);
  };

  Renderer.prototype.drawNamePlate = function (world, p, s, isUser) {
    var ctx = this.ctx, z0 = this.cam.zoom;
    if (z0 <= 0.5 && !isUser) return;
    ctx.font = Math.max(9, 11 * z0) + 'px "Trebuchet MS", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    var y = s.y - 30 * z0;
    ctx.strokeText(p.name, s.x, y);
    ctx.fillStyle = isUser ? '#ffe27a'
      : (world.teams[p.team].cfg.light || (p.team === 0 ? '#ffd9d9' : '#d9ffe4'));
    ctx.fillText(p.name, s.x, y);
  };

  /* Fallback vector rider, used if the sprite sheets are unavailable. */
  Renderer.prototype.drawPlayerVector = function (world, p) {
    var ctx = this.ctx, z0 = this.cam.zoom;
    var s = this.toScreen(p.x, p.y, p.z);
    var team = world.teams[p.team].cfg;
    var sc = z0 * 1.0;
    var ang = headingToScreen(p.facing);
    var isUser = p === world.controlled;

    /* speed trail */
    var spd = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
    if (spd > 200) {
      var t = U.clamp((spd - 200) / 320, 0, 1);
      ctx.strokeStyle = p.sprinting ? 'rgba(255,214,140,' + (0.28 * t) + ')'
                                    : 'rgba(210,235,255,' + (0.18 * t) + ')';
      ctx.lineWidth = 12 * sc * t;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      var back = this.toScreen(p.x - p.vx * 0.13, p.y - p.vy * 0.13, p.z - p.vz * 0.13);
      ctx.lineTo(back.x, back.y);
      ctx.stroke();
      ctx.lineCap = 'butt';
    }

    /* selection ring under the player you control */
    if (isUser) {
      var g = this.toScreen(p.x, p.y, 0);
      ctx.strokeStyle = 'rgba(255,225,120,0.9)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(g.x, g.y, 26 * z0, 13 * z0, 0, 0, Math.PI * 2);
      ctx.stroke();
      /* tether so you can find yourself when high up */
      ctx.strokeStyle = 'rgba(255,225,120,0.28)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(g.x, g.y); ctx.lineTo(s.x, s.y); ctx.stroke();
    }

    var bob = Math.sin(this.time * 6 + p.id) * 1.2 * sc;

    /* Broom: drawn along the heading, tucked under where the rider sits. */
    ctx.save();
    ctx.translate(s.x, s.y + 3 * sc + bob);
    ctx.rotate(ang);

    /* shaft */
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#7d5628';
    ctx.lineWidth = Math.max(1.8, 4.2 * sc);
    ctx.beginPath();
    ctx.moveTo(-20 * sc, 0);
    ctx.lineTo(20 * sc, -2 * sc);
    ctx.stroke();
    /* highlight along the top of the shaft */
    ctx.strokeStyle = 'rgba(220,178,110,0.75)';
    ctx.lineWidth = Math.max(0.8, 1.5 * sc);
    ctx.beginPath();
    ctx.moveTo(-16 * sc, -1.2 * sc);
    ctx.lineTo(18 * sc, -3 * sc);
    ctx.stroke();

    /* bristle bundle, swept back into a tapered fan */
    ctx.fillStyle = '#b98a3f';
    ctx.beginPath();
    ctx.moveTo(-19 * sc, -2.6 * sc);
    ctx.lineTo(-33 * sc, -6 * sc);
    ctx.lineTo(-36 * sc, 0);
    ctx.lineTo(-33 * sc, 6 * sc);
    ctx.lineTo(-19 * sc, 2.6 * sc);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(120,84,32,0.9)';
    ctx.lineWidth = Math.max(0.6, 1 * sc);
    for (var i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(-20 * sc, i * 1.8 * sc);
      ctx.lineTo(-34 * sc, i * 5 * sc);
      ctx.stroke();
    }
    /* binding */
    ctx.strokeStyle = '#5a3d1c';
    ctx.lineWidth = Math.max(1, 2.2 * sc);
    ctx.beginPath();
    ctx.moveTo(-18 * sc, -3 * sc);
    ctx.lineTo(-18 * sc, 3 * sc);
    ctx.stroke();
    ctx.lineCap = 'butt';

    ctx.restore();

    /* rider drawn upright (billboard) so it always reads clearly */
    ctx.save();
    ctx.translate(s.x, s.y + bob);

    var lean = U.clamp(spd / 500, 0, 1);
    /* cloak */
    ctx.fillStyle = team.primary;
    ctx.beginPath();
    ctx.moveTo(-4 * sc, -2 * sc);
    ctx.quadraticCurveTo(-16 * sc - lean * 12 * sc, -6 * sc, -20 * sc - lean * 16 * sc, 6 * sc);
    ctx.quadraticCurveTo(-10 * sc, 4 * sc, -2 * sc, 4 * sc);
    ctx.closePath();
    ctx.fill();

    /* body */
    ctx.fillStyle = team.primary;
    ctx.strokeStyle = team.secondary;
    ctx.lineWidth = Math.max(0.8, 1.6 * sc);
    ctx.beginPath();
    ctx.ellipse(0, -6 * sc, 6.5 * sc, 9 * sc, -lean * 0.35, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();

    /* head */
    ctx.fillStyle = '#e8c39a';
    ctx.beginPath();
    ctx.arc(1.5 * sc, -17 * sc, 4.6 * sc, 0, Math.PI * 2);
    ctx.fill();
    /* hair */
    ctx.fillStyle = '#2b1d12';
    ctx.beginPath();
    ctx.arc(1.5 * sc, -18.6 * sc, 4.6 * sc, Math.PI * 1.05, Math.PI * 2.1);
    ctx.fill();

    /* role badge */
    var badge = { chaser: '#ffffff', beater: '#ff9a3c', keeper: '#5ad0ff', seeker: '#ffe14d' }[p.role];
    ctx.fillStyle = badge;
    ctx.beginPath();
    ctx.arc(-6 * sc, -9 * sc, 2.4 * sc, 0, Math.PI * 2);
    ctx.fill();

    /* beater's bat */
    if (p.role === 'beater') {
      ctx.strokeStyle = '#8a5a2d';
      ctx.lineWidth = Math.max(1.4, 3.4 * sc);
      var swing = p.batCd > CFG.BLUDGER.BAT_COOLDOWN - 0.22 ? -1.1 : 0.25;
      ctx.save();
      ctx.translate(7 * sc, -8 * sc);
      ctx.rotate(swing);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(14 * sc, 0); ctx.stroke();
      ctx.restore();
    }

    /* carrying the quaffle */
    if (world.quaffle.holder === p) {
      ctx.fillStyle = '#c1502a';
      ctx.strokeStyle = '#7d2f14';
      ctx.lineWidth = Math.max(0.8, 1.4 * sc);
      ctx.beginPath();
      ctx.arc(8 * sc, -4 * sc, 5.4 * sc, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
    }

    /* stunned stars */
    if (p.isStunned()) {
      ctx.fillStyle = '#ffe266';
      for (var k = 0; k < 3; k++) {
        var a2 = this.time * 7 + k * 2.09;
        ctx.beginPath();
        ctx.arc(Math.cos(a2) * 11 * sc, -25 * sc + Math.sin(a2) * 4 * sc, 2.1 * sc, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();

    /* name plate */
    if (z0 > 0.5 || isUser) {
      ctx.font = Math.max(9, 11 * z0) + 'px "Trebuchet MS", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      var label = p.name;
      ctx.strokeText(label, s.x, s.y - 30 * z0);
      ctx.fillStyle = isUser ? '#ffe27a' : (p.team === 0 ? '#ffd9d9' : '#d9ffe4');
      ctx.fillText(label, s.x, s.y - 30 * z0);
    }
  };

  /* ---- Balls --------------------------------------------------------- */
  Renderer.prototype.drawQuaffle = function (q) {
    if (q.holder) return;                 // drawn tucked under the carrier
    var ctx = this.ctx, z0 = this.cam.zoom, S = Q.Sprites;
    var s = this.toScreen(q.x, q.y, q.z);

    if (S && S.ready) {
      var k = pixelScale(z0) * 1.15;
      var w = 14 * k;
      var sm = ctx.imageSmoothingEnabled;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(S.quaffle, Math.round(s.x - w / 2), Math.round(s.y - w / 2), w, w);
      ctx.imageSmoothingEnabled = sm;
      return;
    }

    var r = 11 * z0 * 1.1;

    var g = ctx.createRadialGradient(s.x - r * 0.35, s.y - r * 0.4, r * 0.15, s.x, s.y, r);
    g.addColorStop(0, '#e07a4a');
    g.addColorStop(1, '#8f3416');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(s.x, s.y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(60,20,8,0.9)';
    ctx.lineWidth = Math.max(1, 1.6 * z0);
    ctx.stroke();
    /* seam */
    ctx.beginPath();
    ctx.ellipse(s.x, s.y, r * 0.85, r * 0.32, q.spin, 0, Math.PI * 2);
    ctx.stroke();
  };

  Renderer.prototype.drawBludger = function (b) {
    var ctx = this.ctx, z0 = this.cam.zoom;
    var s = this.toScreen(b.x, b.y, b.z);
    var r = 14 * z0 * 1.05;
    var spd = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);

    /* motion streak when it's really moving */
    if (spd > 300) {
      var back = this.toScreen(b.x - b.vx * 0.09, b.y - b.vy * 0.09, b.z - b.vz * 0.09);
      ctx.strokeStyle = 'rgba(255,90,60,' + U.clamp((spd - 300) / 400, 0, 1) * 0.45 + ')';
      ctx.lineWidth = r * 1.5;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(back.x, back.y); ctx.lineTo(s.x, s.y); ctx.stroke();
      ctx.lineCap = 'butt';
    }

    if (Q.Sprites && Q.Sprites.ready) {
      var k = pixelScale(z0) * 1.25;
      var bw = 16 * k;
      var sm = ctx.imageSmoothingEnabled;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(Q.Sprites.bludger, Math.round(s.x - bw / 2), Math.round(s.y - bw / 2), bw, bw);
      ctx.imageSmoothingEnabled = sm;
      return;
    }

    var g = ctx.createRadialGradient(s.x - r * 0.4, s.y - r * 0.45, r * 0.1, s.x, s.y, r);
    g.addColorStop(0, '#6b7280');
    g.addColorStop(1, '#14171c');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(s.x, s.y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = spd > 380 ? 'rgba(255,120,80,0.9)' : 'rgba(0,0,0,0.8)';
    ctx.lineWidth = Math.max(1, 2 * z0);
    ctx.stroke();
    /* rivets */
    ctx.fillStyle = 'rgba(180,190,200,0.55)';
    for (var i = 0; i < 4; i++) {
      var a = b.spin + i * 1.57;
      ctx.beginPath();
      ctx.arc(s.x + Math.cos(a) * r * 0.5, s.y + Math.sin(a) * r * 0.5, r * 0.13, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  Renderer.prototype.drawSnitch = function (sn) {
    var ctx = this.ctx, z0 = this.cam.zoom;
    var s = this.toScreen(sn.x, sn.y, sn.z);
    var r = Math.max(4, 9 * z0);
    var pulse = 0.75 + Math.sin(this.time * 9) * 0.25;

    /* halo so it's findable across a big pitch */
    var g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, r * 7);
    g.addColorStop(0, 'rgba(255,226,120,' + (0.55 * pulse) + ')');
    g.addColorStop(0.4, 'rgba(255,200,60,0.16)');
    g.addColorStop(1, 'rgba(255,190,40,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(s.x, s.y, r * 7, 0, Math.PI * 2); ctx.fill();

    if (Q.Sprites && Q.Sprites.ready) {
      var frame = Math.floor(sn.wobble * 6) % 3;
      var k = pixelScale(z0) * 1.1;
      var sw = 20 * k;
      var sm = ctx.imageSmoothingEnabled;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(Q.Sprites.snitch[frame],
        Math.round(s.x - sw / 2), Math.round(s.y - sw / 2), sw, sw);
      ctx.imageSmoothingEnabled = sm;
      return;
    }

    /* wings */
    var flap = Math.sin(sn.wobble * 2.6) * 0.9;
    ctx.fillStyle = 'rgba(255,255,235,0.75)';
    [-1, 1].forEach(function (dir) {
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(dir * (0.5 + flap * 0.5));
      ctx.beginPath();
      ctx.ellipse(dir * r * 1.9, -r * 0.5, r * 1.9, r * 0.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });

    /* body */
    var bg = ctx.createRadialGradient(s.x - r * 0.3, s.y - r * 0.35, r * 0.1, s.x, s.y, r);
    bg.addColorStop(0, '#fff6c9');
    bg.addColorStop(1, '#d8a11c');
    ctx.fillStyle = bg;
    ctx.beginPath(); ctx.arc(s.x, s.y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#8c6512';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  };

  /* ---- Effects ------------------------------------------------------- */
  Renderer.prototype.drawEffects = function (world) {
    var ctx = this.ctx, z0 = this.cam.zoom;
    for (var i = 0; i < world.effects.length; i++) {
      var e = world.effects[i];
      var t = e.age / e.life;
      var s = this.toScreen(e.x, e.y, e.z);

      if (e.kind === 'goal') {
        var team = world.teams[e.team].cfg;
        for (var k = 0; k < 3; k++) {
          var rr = (t * 1.1 + k * 0.15) * 220 * z0;
          if (rr <= 0) continue;
          ctx.strokeStyle = (k % 2 ? team.secondary : team.primary);
          ctx.globalAlpha = Math.max(0, 1 - t) * 0.7;
          ctx.lineWidth = 5 * z0;
          ctx.beginPath(); ctx.arc(s.x, s.y, rr, 0, Math.PI * 2); ctx.stroke();
        }
      } else if (e.kind === 'hit') {
        ctx.globalAlpha = Math.max(0, 1 - t);
        ctx.strokeStyle = '#ff9c5b';
        ctx.lineWidth = 3.5 * z0;
        for (var j = 0; j < 8; j++) {
          var a = j * 0.785 + t * 2;
          var r0 = 12 * z0 + t * 40 * z0, r1 = r0 + 16 * z0;
          ctx.beginPath();
          ctx.moveTo(s.x + Math.cos(a) * r0, s.y + Math.sin(a) * r0 * 0.6);
          ctx.lineTo(s.x + Math.cos(a) * r1, s.y + Math.sin(a) * r1 * 0.6);
          ctx.stroke();
        }
      } else if (e.kind === 'bat') {
        ctx.globalAlpha = Math.max(0, 1 - t);
        ctx.strokeStyle = '#ffe9a8';
        ctx.lineWidth = 4 * z0;
        ctx.beginPath();
        ctx.arc(s.x, s.y, (16 + t * 34) * z0, 0.6, 3.2);
        ctx.stroke();
      } else if (e.kind === 'snitchCatch') {
        ctx.globalAlpha = Math.max(0, 1 - t);
        for (var m = 0; m < 14; m++) {
          var aa = m * 0.449 + t * 3;
          var rad = t * 300 * z0;
          ctx.fillStyle = '#ffe066';
          ctx.beginPath();
          ctx.arc(s.x + Math.cos(aa) * rad, s.y + Math.sin(aa) * rad * 0.6,
            Math.max(1, 5 * z0 * (1 - t)), 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (e.kind === 'catch' || e.kind === 'steal' || e.kind === 'bump') {
        ctx.globalAlpha = Math.max(0, 1 - t) * 0.8;
        ctx.strokeStyle = e.kind === 'steal' ? '#8ef0a0' : '#ffffff';
        ctx.lineWidth = 2.5 * z0;
        ctx.beginPath();
        ctx.arc(s.x, s.y, (10 + t * 30) * z0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  };

  Q.Renderer = Renderer;
  Q.proj = {
    x: projX, y: projY, depth: depthOf, unproject: unproject,
    headingToScreen: headingToScreen, screenDirToWorld: screenDirToWorld,
    YAW: YAW, ELEV: ELEV
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
