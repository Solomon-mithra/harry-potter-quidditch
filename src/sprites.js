/* ============================================================================
 * sprites.js — Procedurally painted pixel-art sprite sheets.
 *
 * Every rider is drawn onto a small offscreen canvas at one pixel per pixel,
 * then blitted with image smoothing OFF, so the art stays crisp and chunky at
 * any zoom instead of turning into blurry vectors.
 *
 * Six facings per team, at 60 degrees apart:
 *
 *        4 NW   5 NE          up-screen  = back view  (hood, no face)
 *          \    /
 *   3 W ---- + ---- 0 E       sideways   = profile
 *          /    \
 *        2 SW   1 SE          down-screen= front view (face visible)
 *
 * The three right-facing views are hand-placed; W/SW/NW are exact mirrors,
 * which keeps the set consistent and halves the pixel-pushing.
 * ==========================================================================*/
(function (root) {
  'use strict';
  var Q = (root.Q = root.Q || {});

  var PW = 30, PH = 24;               // sprite grid, in art pixels
  var CX = 15, CY = 13;               // where the rider sits in that grid
  var DIRS = 6;

  /* ---- Colour helpers ------------------------------------------------ */
  function hex2rgb(h) {
    h = h.replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function rgb2hex(c) {
    return '#' + c.map(function (v) {
      v = Math.max(0, Math.min(255, Math.round(v)));
      return (v < 16 ? '0' : '') + v.toString(16);
    }).join('');
  }
  function shade(hexColor, f) {
    var c = hex2rgb(hexColor);
    if (f >= 1) return rgb2hex(c.map(function (v) { return v + (255 - v) * (f - 1); }));
    return rgb2hex(c.map(function (v) { return v * f; }));
  }
  /* Perceived brightness, used to pick a readable outline. */
  function lum(hexColor) {
    var c = hex2rgb(hexColor);
    return (c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114) / 255;
  }

  var SKINS = ['#e8bd94', '#d29a6f', '#a9713f', '#7a4d28', '#f0cdaa'];
  var HAIRS = ['#241a12', '#4a2c14', '#6b4a24', '#1a1a1e', '#8a6a2c', '#a83c1c'];

  function palette(teamCfg, playerIndex) {
    var robe = teamCfg.primary;
    var trim = teamCfg.secondary;
    return {
      robe: robe,
      robeLit: shade(robe, 1.35),
      robeDark: shade(robe, 0.58),
      trim: trim,
      trimDark: shade(trim, 0.65),
      skin: SKINS[playerIndex % SKINS.length],
      skinDark: shade(SKINS[playerIndex % SKINS.length], 0.78),
      hair: HAIRS[(playerIndex * 3 + 1) % HAIRS.length],
      /* A pale house always needs a dark outline and vice versa. */
      line: lum(robe) > 0.45 ? '#2a1d10' : '#120d08',
      wood: '#8a5f2c',
      woodLit: '#b98a3f',
      bristle: '#caa25c',
      bristleDark: '#8e6c33',
      glove: '#4a3524',
      bat: '#9a6a30'
    };
  }

  /* ===================================================================
   * Painting primitives — everything lands on the integer pixel grid.
   * =================================================================*/
  function Painter(ctx) { this.g = ctx; }
  Painter.prototype.px = function (x, y, w, h, c) {
    if (!c) return;
    this.g.fillStyle = c;
    this.g.fillRect(x | 0, y | 0, w | 0, h | 0);
  };
  /* Filled ellipse rasterised onto the pixel grid — no anti-aliasing. */
  Painter.prototype.blob = function (cx, cy, rx, ry, c) {
    for (var y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (var x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        var dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.px(x, y, 1, 1, c);
      }
    }
  };
  Painter.prototype.line = function (x0, y0, x1, y1, c, thick) {
    thick = thick || 1;
    var steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (var i = 0; i <= steps; i++) {
      var t = steps ? i / steps : 0;
      this.px(Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t), thick, thick, c);
    }
  };

  /* ===================================================================
   * The broom. It runs UNDER the rider so the figure reads as seated on
   * it — the seat is always the sprite origin (CX, CY).
   * =================================================================*/
  function paintBroom(p, pal, view) {
    /* Tail and tip offsets from the seat, per facing. */
    var geo = {
      side:  { tail: [-13, 2], tip: [12, 0] },   // horizontal
      front: { tail: [-11, -1], tip: [11, 4] },  // handle dips toward us
      back:  { tail: [-11, 4], tip: [11, -1] }   // handle rises away
    }[view];

    var ax = CX + geo.tail[0], ay = CY + geo.tail[1];
    var bx = CX + geo.tip[0], by = CY + geo.tip[1];

    /* shaft: a dark core with a lit upper edge */
    p.line(ax, ay, bx, by, pal.wood, 2);
    p.line(ax, ay - 1, bx, by - 1, pal.woodLit, 1);
    /* tip knob */
    p.px(bx, by - 1, 2, 3, pal.woodLit);

    /* bristles: a wedge fanning out from the tail */
    var dx = ax - bx, dy = ay - by;
    var m = Math.sqrt(dx * dx + dy * dy) || 1;
    dx /= m; dy /= m;
    var nx = -dy, ny = dx;
    for (var i = -2; i <= 2; i++) {
      var len = 6 - Math.abs(i);
      p.line(ax + nx * i * 0.6, ay + ny * i * 0.6,
             ax + dx * len + nx * i * 1.6, ay + dy * len + ny * i * 1.6,
             i === 0 ? pal.bristle : pal.bristleDark, 1);
    }
    /* whipping cord where the bristles are bound on */
    p.px(ax - 1, ay - 2, 2, 5, pal.trimDark);
  }

  /* ===================================================================
   * Riders. Proportions matter more than detail at this size: a clear
   * head, a narrow torso and thin arms reading against the broom beats
   * a big soft mass of robe.
   * =================================================================*/

  /* --- Profile: travelling across the screen ------------------------- */
  function paintSide(p, pal) {
    /* cloak: a narrow banner streaming behind, not a lump */
    p.px(CX - 5, CY - 6, 3, 6, pal.robeDark);
    p.px(CX - 8, CY - 6, 3, 5, pal.robeDark);
    p.px(CX - 11, CY - 5, 3, 3, pal.robeDark);
    p.px(CX - 13, CY - 4, 2, 2, pal.robeDark);
    p.px(CX - 8, CY - 6, 3, 1, pal.trim);

    /* legs folded along the shaft */
    p.px(CX - 1, CY, 5, 2, pal.robeDark);
    p.px(CX + 3, CY + 1, 2, 1, pal.line);          // boot

    /* torso, leaning forward over the handle */
    p.px(CX - 2, CY - 7, 5, 7, pal.robe);
    p.px(CX + 1, CY - 7, 2, 6, pal.robeLit);
    p.px(CX - 2, CY - 1, 5, 1, pal.robeDark);
    /* house sash */
    p.px(CX - 2, CY - 5, 5, 1, pal.trim);
    p.px(CX - 2, CY - 4, 5, 1, pal.trimDark);

    /* arm out to the handle */
    p.px(CX + 2, CY - 6, 2, 2, pal.robe);
    p.px(CX + 4, CY - 5, 2, 2, pal.robe);
    p.px(CX + 6, CY - 4, 2, 2, pal.glove);

    /* neck, so the head sits ON the shoulders rather than beside them */
    p.px(CX + 1, CY - 8, 2, 1, pal.skinDark);

    /* head in profile, stacked above the torso */
    p.px(CX, CY - 12, 4, 4, pal.skin);
    p.px(CX + 1, CY - 9, 3, 1, pal.skinDark);      // jaw
    p.px(CX + 3, CY - 11, 1, 1, pal.line);         // eye
    p.px(CX + 4, CY - 10, 1, 1, pal.skin);         // nose
    /* hair: a close cap plus a short streak, never a long horizontal
     * smear — that reads as a body lying flat instead of sitting up. */
    p.px(CX - 1, CY - 13, 5, 2, pal.hair);
    p.px(CX - 2, CY - 12, 1, 2, pal.hair);
    p.px(CX - 4, CY - 12, 2, 1, pal.hair);

    outline(p, pal);
  }

  /* --- Front three-quarter: flying toward the viewer ------------------ */
  function paintFront(p, pal) {
    /* cloak behind the shoulders, so it sits high and narrow */
    p.px(CX - 7, CY - 7, 14, 4, pal.robeDark);
    p.px(CX - 8, CY - 6, 2, 3, pal.robeDark);
    p.px(CX + 6, CY - 6, 2, 3, pal.robeDark);

    /* knees straddling the shaft */
    p.px(CX - 5, CY - 1, 3, 3, pal.robeDark);
    p.px(CX + 2, CY - 1, 3, 3, pal.robeDark);

    /* torso square to us */
    p.px(CX - 3, CY - 7, 6, 7, pal.robe);
    p.px(CX - 2, CY - 7, 2, 5, pal.robeLit);
    p.px(CX - 3, CY - 1, 6, 1, pal.robeDark);
    /* robe fastening down the middle + collar */
    p.px(CX, CY - 6, 1, 6, pal.trim);
    p.px(CX - 3, CY - 7, 6, 1, pal.trimDark);

    /* both arms out to the grips */
    p.px(CX - 5, CY - 5, 2, 2, pal.robe);
    p.px(CX - 7, CY - 3, 2, 2, pal.robe);
    p.px(CX - 8, CY - 1, 2, 2, pal.glove);
    p.px(CX + 3, CY - 5, 2, 2, pal.robe);
    p.px(CX + 5, CY - 3, 2, 2, pal.robe);
    p.px(CX + 6, CY - 1, 2, 2, pal.glove);

    /* head and face */
    p.px(CX - 2, CY - 12, 5, 5, pal.skin);
    p.px(CX - 2, CY - 8, 5, 1, pal.skinDark);
    p.px(CX - 1, CY - 10, 1, 1, pal.line);         // eyes
    p.px(CX + 1, CY - 10, 1, 1, pal.line);
    /* fringe */
    p.px(CX - 3, CY - 13, 7, 2, pal.hair);
    p.px(CX - 3, CY - 11, 1, 2, pal.hair);
    p.px(CX + 3, CY - 11, 1, 2, pal.hair);

    outline(p, pal);
  }

  /* --- Back three-quarter: flying away up the screen ------------------ */
  function paintBack(p, pal) {
    /* cloak billows toward the camera — a taper, not a slab, so the
     * silhouette still narrows to shoulders and a head above it */
    p.px(CX - 5, CY - 2, 10, 3, pal.robeDark);
    p.px(CX - 3, CY + 1, 6, 2, pal.robeDark);
    p.px(CX - 1, CY + 3, 2, 1, pal.robeDark);
    p.px(CX - 6, CY - 2, 1, 2, pal.robeDark);
    p.px(CX + 5, CY - 2, 1, 2, pal.robeDark);

    /* back and shoulders */
    p.px(CX - 3, CY - 9, 6, 6, pal.robe);
    p.px(CX - 3, CY - 9, 6, 1, pal.robeLit);
    /* a dark hem stops the back and the cloak merging into one oval */
    p.px(CX - 3, CY - 3, 6, 1, pal.line);
    /* house band across the shoulders and a number panel */
    p.px(CX - 4, CY - 8, 8, 1, pal.trim);
    p.px(CX - 2, CY - 6, 4, 3, pal.trimDark);

    /* arms reaching forward and away — lit along the top edge so they
     * separate from the body instead of melting into it */
    p.px(CX - 5, CY - 7, 2, 2, pal.robe);
    p.px(CX - 5, CY - 7, 2, 1, pal.robeLit);
    p.px(CX - 7, CY - 6, 2, 2, pal.robe);
    p.px(CX - 7, CY - 6, 2, 1, pal.robeLit);
    p.px(CX - 8, CY - 5, 2, 2, pal.glove);
    p.px(CX + 3, CY - 7, 2, 2, pal.robe);
    p.px(CX + 3, CY - 7, 2, 1, pal.robeLit);
    p.px(CX + 5, CY - 6, 2, 2, pal.robe);
    p.px(CX + 5, CY - 6, 2, 1, pal.robeLit);
    p.px(CX + 6, CY - 5, 2, 2, pal.glove);

    /* neck, then the back of the head — hair only, no face from here */
    p.px(CX - 1, CY - 10, 3, 1, pal.skinDark);
    p.px(CX - 2, CY - 14, 5, 4, pal.hair);
    p.px(CX - 3, CY - 13, 1, 3, pal.hair);
    p.px(CX + 3, CY - 13, 1, 3, pal.hair);
    p.px(CX - 1, CY - 14, 3, 1, shade(pal.hair, 1.35));   // highlight

    outline(p, pal);
  }

  /* A cheap 4-neighbour outline pass: any transparent pixel touching a solid
   * one becomes the outline colour. Gives the whole set a clean silhouette. */
  function outline(p, pal) {
    var g = p.g;
    var img = g.getImageData(0, 0, PW, PH);
    var d = img.data;
    var edge = hex2rgb(pal.line);
    function solid(x, y) {
      if (x < 0 || y < 0 || x >= PW || y >= PH) return false;
      return d[(y * PW + x) * 4 + 3] > 8;
    }
    var out = [];
    for (var y = 0; y < PH; y++) {
      for (var x = 0; x < PW; x++) {
        if (solid(x, y)) continue;
        if (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1)) {
          out.push([x, y]);
        }
      }
    }
    for (var i = 0; i < out.length; i++) {
      var o = (out[i][1] * PW + out[i][0]) * 4;
      d[o] = edge[0]; d[o + 1] = edge[1]; d[o + 2] = edge[2]; d[o + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }

  /* Beater's bat: a short handle and a distinctly heavier head, raised
   * ready to swing. Painted after the outline so it sits clearly on top. */
  function paintBat(p, pal, view) {
    var g = { side: [CX + 5, CY - 7], front: [CX + 6, CY - 4], back: [CX + 6, CY - 7] }[view];
    var hx = g[0], hy = g[1];
    /* handle, angled up and back */
    for (var i = 0; i < 5; i++) {
      p.px(hx + i, hy - i, 2, 2, '#120d08');
      p.px(hx + i, hy - i, 1, 1, pal.bat);
    }
    /* club head */
    var tx = hx + 4, ty = hy - 6;
    p.px(tx - 1, ty - 1, 5, 5, '#120d08');
    p.px(tx, ty, 3, 3, pal.bat);
    p.px(tx, ty, 2, 1, shade(pal.bat, 1.4));
    p.px(tx + 1, ty + 2, 2, 1, shade(pal.bat, 0.7));
  }

  /* ===================================================================
   * Sheet construction
   * =================================================================*/
  function makeCanvas(w, h) {
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }

  /* Views for facings 0..5, and whether that facing is mirrored. */
  var VIEW = ['side', 'front', 'front', 'side', 'back', 'back'];
  var MIRROR = [false, false, true, true, true, false];

  function buildRider(teamCfg, playerIndex, dir, withBat) {
    var pal = palette(teamCfg, playerIndex);
    var view = VIEW[dir];
    var cv = makeCanvas(PW, PH);
    var g = cv.getContext('2d');
    var p = new Painter(g);

    paintBroom(p, pal, view);
    if (view === 'side') paintSide(p, pal);
    else if (view === 'front') paintFront(p, pal);
    else paintBack(p, pal);
    if (withBat) paintBat(p, pal, view);

    if (!MIRROR[dir]) return cv;

    var m = makeCanvas(PW, PH);
    var mg = m.getContext('2d');
    mg.imageSmoothingEnabled = false;
    mg.translate(PW, 0);
    mg.scale(-1, 1);
    mg.drawImage(cv, 0, 0);
    return m;
  }

  /* ---- Balls, in the same pixel idiom ------------------------------- */
  function buildQuaffle() {
    var s = 14, cv = makeCanvas(s, s), g = cv.getContext('2d'), p = new Painter(g);
    p.blob(s / 2, s / 2, 6, 6, '#8f3416');
    p.blob(s / 2 - 1, s / 2 - 1, 5, 5, '#c1502a');
    p.blob(s / 2 - 1.5, s / 2 - 2, 3, 2.5, '#e07a4a');
    p.px(2, 6, 10, 1, '#6d2610');
    p.px(6, 2, 1, 10, '#6d2610');
    p.px(4, 3, 1, 1, '#f4b48c');
    outlineRaw(g, s, s, '#3a1408');
    return cv;
  }

  function buildBludger() {
    var s = 16, cv = makeCanvas(s, s), g = cv.getContext('2d'), p = new Painter(g);
    p.blob(s / 2, s / 2, 7, 7, '#14171c');
    p.blob(s / 2 - 1, s / 2 - 1, 5.5, 5.5, '#3a4149');
    p.blob(s / 2 - 2, s / 2 - 2.5, 2.5, 2, '#6b7280');
    /* rivets */
    [[4, 4], [11, 4], [4, 11], [11, 11]].forEach(function (r) {
      p.px(r[0], r[1], 1, 1, '#9aa4b0');
    });
    outlineRaw(g, s, s, '#05070a');
    return cv;
  }

  /* Three flap frames. The wings are kept small and swept so the sprite
   * still reads as a golden ball with wings, not a white dash. */
  function buildSnitch(frame) {
    var s = 20, c = s / 2;
    var cv = makeCanvas(s, s), g = cv.getContext('2d'), p = new Painter(g);
    /* wing tip height above the body, per frame: up, level, down */
    var lift = [-3, 0, 2][frame];

    for (var side = -1; side <= 1; side += 2) {
      /* a short tapered wing: two stubby segments rather than a long blob */
      p.px(c + side * 4 - (side < 0 ? 2 : 0), c - 2 + lift * 0.5, 2, 3, 'rgba(255,252,232,0.92)');
      p.px(c + side * 6 - (side < 0 ? 2 : 0), c - 3 + lift, 2, 3, 'rgba(238,230,200,0.88)');
      p.px(c + side * 7 - (side < 0 ? 1 : 0), c - 3 + lift, 1, 2, 'rgba(214,200,160,0.8)');
    }

    /* body: a fat golden sphere with a highlight */
    p.blob(c, c, 4, 4, '#7a5510');
    p.blob(c, c, 3.2, 3.2, '#c9930f');
    p.blob(c - 0.6, c - 0.8, 2.2, 2, '#f0c43a');
    p.px(c - 2, c - 3, 2, 1, '#fff6c9');
    /* the engraved band around the middle */
    p.px(c - 4, c, 8, 1, '#8c6512');

    outlineRaw(g, s, s, '#4a3306');
    return cv;
  }

  function outlineRaw(g, w, h, color) {
    var img = g.getImageData(0, 0, w, h), d = img.data;
    var e = hex2rgb(color);
    function solid(x, y) {
      if (x < 0 || y < 0 || x >= w || y >= h) return false;
      return d[(y * w + x) * 4 + 3] > 8;
    }
    var out = [];
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      if (solid(x, y)) continue;
      if (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1)) out.push([x, y]);
    }
    out.forEach(function (o) {
      var i = (o[1] * w + o[0]) * 4;
      d[i] = e[0]; d[i + 1] = e[1]; d[i + 2] = e[2]; d[i + 3] = 255;
    });
    g.putImageData(img, 0, 0);
  }

  /* ===================================================================
   * Public API
   * =================================================================*/
  var Sprites = {
    PW: PW, PH: PH, CX: CX, CY: CY, DIRS: DIRS,
    riders: null,    // riders[teamKey][playerIndex][dir][batFlag]
    quaffle: null,
    bludger: null,
    snitch: null,
    ready: false
  };

  /* Which of the six facings a screen-space angle falls into. */
  Sprites.dirFor = function (screenAngle) {
    var TAU = Math.PI * 2;
    var a = ((screenAngle % TAU) + TAU) % TAU;
    return Math.round(a / (TAU / DIRS)) % DIRS;
  };

  Sprites.build = function (teamCfgs) {
    if (typeof document === 'undefined') return;
    Sprites.riders = {};
    teamCfgs.forEach(function (cfg) {
      var perPlayer = [];
      for (var pi = 0; pi < 7; pi++) {
        var perDir = [];
        for (var d = 0; d < DIRS; d++) {
          perDir.push([buildRider(cfg, pi, d, false), buildRider(cfg, pi, d, true)]);
        }
        perPlayer.push(perDir);
      }
      Sprites.riders[cfg.id] = perPlayer;
    });
    Sprites.quaffle = buildQuaffle();
    Sprites.bludger = buildBludger();
    Sprites.snitch = [buildSnitch(0), buildSnitch(1), buildSnitch(2)];
    Sprites.ready = true;
  };

  Sprites.rider = function (teamId, playerIndex, dir, withBat) {
    var t = Sprites.riders && Sprites.riders[teamId];
    if (!t) return null;
    return t[playerIndex % t.length][dir][withBat ? 1 : 0];
  };

  Q.Sprites = Sprites;
})(typeof globalThis !== 'undefined' ? globalThis : this);
