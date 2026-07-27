/* ============================================================================
 * input.js — Keyboard + mouse, and optional gamepad. Produces the plain
 * input object the engine consumes, so the engine never touches the DOM.
 * ==========================================================================*/
(function (root) {
  'use strict';
  var Q = (root.Q = root.Q || {});
  var U = Q.U;

  var KEYMAP = {
    up: ['KeyW', 'ArrowUp'],
    down: ['KeyS', 'ArrowDown'],
    left: ['KeyA', 'ArrowLeft'],
    right: ['KeyD', 'ArrowRight'],
    climb: ['KeyE', 'Space'],
    dive: ['KeyQ', 'ControlLeft'],
    sprint: ['ShiftLeft', 'ShiftRight'],
    pass: ['KeyF'],
    action: ['KeyG'],
    cycle: ['Tab'],
    pause: ['Escape', 'KeyP'],
    zoomIn: ['Equal', 'NumpadAdd'],
    zoomOut: ['Minus', 'NumpadSubtract']
  };

  function Input(canvas) {
    this.canvas = canvas;
    this.keys = Object.create(null);
    this.pressed = Object.create(null);   // edge-triggered, cleared each frame
    this.mouse = { x: 0, y: 0, down: false, downEdge: false, upEdge: false, right: false };
    this.wheel = 0;
    this.enabled = true;
    this.gamepadIndex = null;
    this.lastAim = { x: 0, y: 0 };
    this.bind();
  }

  Input.prototype.bind = function () {
    var self = this;

    function code(e) { return e.code || e.key; }

    window.addEventListener('keydown', function (e) {
      var c = code(e);
      if (isGameKey(c)) e.preventDefault();
      if (!self.keys[c]) self.pressed[c] = true;
      self.keys[c] = true;
    });
    window.addEventListener('keyup', function (e) {
      var c = code(e);
      if (isGameKey(c)) e.preventDefault();
      self.keys[c] = false;
    });
    window.addEventListener('blur', function () {
      self.keys = Object.create(null);
      self.mouse.down = false;
    });

    this.canvas.addEventListener('mousemove', function (e) {
      var r = self.canvas.getBoundingClientRect();
      self.mouse.x = e.clientX - r.left;
      self.mouse.y = e.clientY - r.top;
    });
    this.canvas.addEventListener('mousedown', function (e) {
      e.preventDefault();
      if (e.button === 0) { self.mouse.down = true; self.mouse.downEdge = true; }
      if (e.button === 2) { self.mouse.right = true; }
    });
    window.addEventListener('mouseup', function (e) {
      if (e.button === 0 && self.mouse.down) { self.mouse.down = false; self.mouse.upEdge = true; }
      if (e.button === 2) self.mouse.right = false;
    });
    this.canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    this.canvas.addEventListener('wheel', function (e) {
      e.preventDefault();
      self.wheel += e.deltaY;
    }, { passive: false });

    window.addEventListener('gamepadconnected', function (e) { self.gamepadIndex = e.gamepad.index; });
    window.addEventListener('gamepaddisconnected', function () { self.gamepadIndex = null; });

    this.bindTouch();
  };

  /* ===================================================================
   * Touch: a virtual stick on the left, action pads on the right.
   * =================================================================*/
  Input.prototype.bindTouch = function () {
    var self = this;
    this.touch = {
      active: false,
      stick: { id: null, ox: 0, oy: 0, x: 0, y: 0, dx: 0, dy: 0 },
      buttons: {},        // name -> pointerId currently holding it
      edges: {}           // name -> true for one frame
    };

    function pos(t) {
      var r = self.canvas.getBoundingClientRect();
      return { x: t.clientX - r.left, y: t.clientY - r.top };
    }

    function onStart(e) {
      self.touch.active = true;
      for (var i = 0; i < e.changedTouches.length; i++) {
        var t = e.changedTouches[i], p = pos(t);
        var btn = self.hitButton(p.x, p.y);
        if (btn) {
          if (!self.touch.buttons[btn]) self.touch.edges[btn] = true;
          self.touch.buttons[btn] = t.identifier;
        } else if (self.touch.stick.id === null && p.x < self.canvas.clientWidth * 0.55) {
          self.touch.stick.id = t.identifier;
          self.touch.stick.ox = p.x; self.touch.stick.oy = p.y;
          self.touch.stick.x = p.x; self.touch.stick.y = p.y;
        }
      }
      e.preventDefault();
    }

    function onMove(e) {
      for (var i = 0; i < e.changedTouches.length; i++) {
        var t = e.changedTouches[i];
        if (t.identifier === self.touch.stick.id) {
          var p = pos(t);
          self.touch.stick.x = p.x; self.touch.stick.y = p.y;
          var dx = p.x - self.touch.stick.ox, dy = p.y - self.touch.stick.oy;
          var m = Math.sqrt(dx * dx + dy * dy);
          var max = 74;
          if (m > max) { dx *= max / m; dy *= max / m; m = max; }
          self.touch.stick.dx = dx / max;
          self.touch.stick.dy = dy / max;
        }
      }
      e.preventDefault();
    }

    function onEnd(e) {
      for (var i = 0; i < e.changedTouches.length; i++) {
        var id = e.changedTouches[i].identifier;
        if (id === self.touch.stick.id) {
          self.touch.stick.id = null;
          self.touch.stick.dx = 0; self.touch.stick.dy = 0;
        }
        Object.keys(self.touch.buttons).forEach(function (k) {
          if (self.touch.buttons[k] === id) delete self.touch.buttons[k];
        });
      }
      e.preventDefault();
    }

    ['touchstart'].forEach(function (n) { self.canvas.addEventListener(n, onStart, { passive: false }); });
    ['touchmove'].forEach(function (n) { self.canvas.addEventListener(n, onMove, { passive: false }); });
    ['touchend', 'touchcancel'].forEach(function (n) { self.canvas.addEventListener(n, onEnd, { passive: false }); });
  };

  /* Button layout — shared with the HUD so what you see is exactly what you
   * hit. Everything is clustered under the two thumbs and kept clear of the
   * scoreboard, radar and player panel, which the HUD moves out of the way
   * when touch is in use. */
  Input.prototype.buttonLayout = function () {
    var w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    var r = U.clamp(Math.min(w, h) * 0.078, 24, 44);
    var right = w - r * 1.5, bottom = h - r * 1.5;
    return [
      /* right thumb */
      { name: 'shoot', x: right, y: bottom, r: r * 1.22, label: 'SHOOT', tone: '#ffd75e' },
      { name: 'pass', x: right - r * 2.9, y: bottom - r * 0.5, r: r, label: 'PASS', tone: '#8ecbff' },
      { name: 'action', x: right - r * 0.5, y: bottom - r * 3.1, r: r, label: 'TACKLE', tone: '#8ef0a0' },
      { name: 'climb', x: right - r * 3.3, y: bottom - r * 2.9, r: r * 0.82, label: '▲', tone: '#c9b6ff' },
      { name: 'dive', x: right - r * 5.2, y: bottom - r * 1.5, r: r * 0.82, label: '▼', tone: '#c9b6ff' },
      /* left thumb */
      { name: 'sprint', x: r * 1.5, y: bottom, r: r * 0.95, label: 'DASH', tone: '#ff9c7a' },
      { name: 'cycle', x: r * 1.5, y: bottom - r * 2.6, r: r * 0.85, label: 'SWAP', tone: '#e6eef8' }
    ];
  };

  /* True once the player has actually used touch, so the HUD only rearranges
   * itself for a real touchscreen user. */
  Input.prototype.isTouch = function () { return !!(this.touch && this.touch.active); };

  Input.prototype.hitButton = function (x, y) {
    var list = this.buttonLayout();
    for (var i = 0; i < list.length; i++) {
      var b = list[i];
      var dx = x - b.x, dy = y - b.y;
      if (dx * dx + dy * dy <= (b.r * 1.25) * (b.r * 1.25)) return b.name;
    }
    return null;
  };

  var GAME_KEYS = null;
  function isGameKey(c) {
    if (!GAME_KEYS) {
      GAME_KEYS = Object.create(null);
      Object.keys(KEYMAP).forEach(function (k) {
        KEYMAP[k].forEach(function (code) { GAME_KEYS[code] = true; });
      });
    }
    return !!GAME_KEYS[c];
  }

  Input.prototype.held = function (action) {
    var list = KEYMAP[action];
    for (var i = 0; i < list.length; i++) if (this.keys[list[i]]) return true;
    return false;
  };
  Input.prototype.justPressed = function (action) {
    var list = KEYMAP[action];
    for (var i = 0; i < list.length; i++) if (this.pressed[list[i]]) return true;
    return false;
  };

  /* Build the engine-facing input for this frame. */
  Input.prototype.sample = function (world, rend) {
    var p = world.controlled;
    if (rend) rend.__input = this;
    var pad = this.gamepad();

    var t = this.touch;
    var touching = t && t.active;

    var sx = (this.held('right') ? 1 : 0) - (this.held('left') ? 1 : 0);
    var sy = (this.held('up') ? 1 : 0) - (this.held('down') ? 1 : 0);
    if (pad) { sx += pad.lx; sy += -pad.ly; }
    if (touching) { sx += t.stick.dx; sy += -t.stick.dy; }
    sx = U.clamp(sx, -1, 1); sy = U.clamp(sy, -1, 1);

    /* Screen-relative movement translated into world axes, so "up" on the
     * keyboard always means "up the screen" regardless of the projection. */
    var wdir = Q.proj.screenDirToWorld(sx, sy);

    var vert = (this.held('climb') ? 1 : 0) - (this.held('dive') ? 1 : 0);
    if (pad) vert += pad.rt - pad.lt;
    if (touching) vert += (t.buttons.climb !== undefined ? 1 : 0) - (t.buttons.dive !== undefined ? 1 : 0);
    vert = U.clamp(vert, -1, 1);

    /* Aim: mouse cursor projected onto the controlled player's altitude. */
    var aim = this.lastAim;
    if (p && rend) {
      if (touching) {
        /* No cursor on a touchscreen — aim at the best hoop to shoot at,
         * falling back to straight ahead. The lock-on then does the rest. */
        aim = this.touchAim(world, p);
      } else if (pad && (Math.abs(pad.rx) > 0.2 || Math.abs(pad.ry) > 0.2)) {
        var d = Q.proj.screenDirToWorld(pad.rx, -pad.ry);
        aim = { x: p.x + d.x * 420, y: p.y + d.y * 420 };
      } else {
        aim = rend.screenToWorld(this.mouse.x, this.mouse.y, p.z);
      }
      this.lastAim = aim;
    }

    var out = {
      dx: wdir.x, dy: wdir.y,
      vert: vert,
      sprint: this.held('sprint') || (pad && pad.sprint) ||
              (touching && t.buttons.sprint !== undefined),
      mx: aim.x, my: aim.y,
      shootHeld: this.mouse.down || (pad && pad.shoot) ||
                 (touching && t.buttons.shoot !== undefined),
      passPressed: this.mouse.right || this.justPressed('pass') || (pad && pad.passEdge) ||
                   (touching && !!t.edges.pass),
      actionPressed: this.justPressed('action') || (pad && pad.actionEdge) ||
                     (touching && !!t.edges.action)
    };
    if (touching && t.edges.cycle && world) world.cycleControl();

    /* Right mouse is a hold; convert to an edge so one click = one pass. */
    if (this.mouse.right && !this._rightWas) out.passPressed = true;
    else if (this.mouse.right) out.passPressed = this.justPressed('pass');
    this._rightWas = this.mouse.right;

    return out;
  };

  /* Where a touch player is aiming: the most open hoop if a shot makes
   * sense, otherwise wherever they're pointed. */
  Input.prototype.touchAim = function (world, p) {
    if (world && world.quaffle.holder === p && Q.AI) {
      var pick = Q.AI.helpers.bestHoop(world, p);
      if (pick && pick.hoop) {
        var dir = p.team === 0 ? 1 : -1;
        /* Only lock on once you're attacking the right way. */
        if ((pick.hoop.x - p.x) * dir > 0) return { x: pick.hoop.x, y: pick.hoop.y };
      }
    }
    return { x: p.x + Math.cos(p.facing) * 500, y: p.y + Math.sin(p.facing) * 500 };
  };

  Input.prototype.gamepad = function () {
    if (this.gamepadIndex === null || !navigator.getGamepads) return null;
    var g = navigator.getGamepads()[this.gamepadIndex];
    if (!g) return null;
    function dz(v) { return Math.abs(v) < 0.16 ? 0 : v; }
    var st = {
      lx: dz(g.axes[0] || 0), ly: dz(g.axes[1] || 0),
      rx: dz(g.axes[2] || 0), ry: dz(g.axes[3] || 0),
      lt: g.buttons[6] ? g.buttons[6].value : 0,
      rt: g.buttons[7] ? g.buttons[7].value : 0,
      shoot: g.buttons[0] && g.buttons[0].pressed,
      pass: g.buttons[2] && g.buttons[2].pressed,
      action: g.buttons[1] && g.buttons[1].pressed,
      cycle: g.buttons[3] && g.buttons[3].pressed,
      sprint: g.buttons[5] && g.buttons[5].pressed
    };
    st.passEdge = st.pass && !this._padPass;
    st.actionEdge = st.action && !this._padAction;
    st.cycleEdge = st.cycle && !this._padCycle;
    this._padPass = st.pass;
    this._padAction = st.action;
    this._padCycle = st.cycle;
    return st;
  };

  /* Call at the very end of each frame. */
  Input.prototype.endFrame = function () {
    this.pressed = Object.create(null);
    this.mouse.downEdge = false;
    this.mouse.upEdge = false;
    this.wheel = 0;
    if (this.touch) this.touch.edges = {};
  };

  Q.Input = Input;
  Q.KEYMAP = KEYMAP;
})(typeof globalThis !== 'undefined' ? globalThis : this);
