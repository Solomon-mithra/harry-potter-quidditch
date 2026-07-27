/* ============================================================================
 * audio.js — All sound is synthesised with the Web Audio API. No asset files,
 * so the game runs from a bare folder with nothing to download.
 *
 * Crowd noise is filtered noise whose gain follows match excitement; effects
 * are short envelopes over oscillators and noise bursts.
 * ==========================================================================*/
(function (root) {
  'use strict';
  var Q = (root.Q = root.Q || {});
  var U = Q.U;

  function Audio() {
    this.ctx = null;
    this.enabled = true;
    this.master = null;
    this.crowdGain = null;
    this.excitement = 0.25;
    this.ready = false;
    this.musicGain = null;
    this.musicTimer = 0;
    this.musicStep = 0;
    this.musicOn = true;
  }

  Audio.prototype.init = function () {
    if (this.ready) return;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { this.enabled = false; return; }
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.55;
    this.master.connect(this.ctx.destination);

    /* ---- Crowd bed: pink-ish noise through a wandering band-pass ---- */
    var len = this.ctx.sampleRate * 4;
    var buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    var data = buf.getChannelData(0);
    var b0 = 0, b1 = 0, b2 = 0;
    for (var i = 0; i < len; i++) {
      var w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.0990460;
      b1 = 0.96300 * b1 + w * 0.2965164;
      b2 = 0.57000 * b2 + w * 1.0526913;
      data[i] = (b0 + b1 + b2 + w * 0.1848) * 0.16;
    }
    var src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    var bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 620;
    bp.Q.value = 0.7;

    this.crowdGain = this.ctx.createGain();
    this.crowdGain.gain.value = 0.0;

    src.connect(bp); bp.connect(this.crowdGain); this.crowdGain.connect(this.master);
    src.start();
    this.crowdFilter = bp;

    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = 0.0;
    this.musicGain.connect(this.master);

    this.ready = true;
  };

  Audio.prototype.resume = function () {
    this.init();
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  };

  Audio.prototype.setVolume = function (v) {
    this.init();
    if (this.master) this.master.gain.value = v;
  };

  /* ---- Primitive: an enveloped oscillator ---- */
  Audio.prototype.tone = function (opts) {
    if (!this.enabled || !this.ready) return;
    var c = this.ctx, t = c.currentTime;
    var o = c.createOscillator();
    var g = c.createGain();
    o.type = opts.type || 'sine';
    o.frequency.setValueAtTime(opts.f0, t);
    if (opts.f1 !== undefined) o.frequency.exponentialRampToValueAtTime(Math.max(1, opts.f1), t + opts.dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, opts.vol || 0.2), t + (opts.attack || 0.008));
    g.gain.exponentialRampToValueAtTime(0.0001, t + opts.dur);
    o.connect(g);
    g.connect(opts.dest || this.master);
    o.start(t);
    o.stop(t + opts.dur + 0.02);
  };

  /* ---- Primitive: a noise burst ---- */
  Audio.prototype.noise = function (opts) {
    if (!this.enabled || !this.ready) return;
    var c = this.ctx, t = c.currentTime;
    var dur = opts.dur || 0.2;
    var n = Math.floor(c.sampleRate * dur);
    var buf = c.createBuffer(1, n, c.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var s = c.createBufferSource();
    s.buffer = buf;
    var f = c.createBiquadFilter();
    f.type = opts.filter || 'bandpass';
    f.frequency.setValueAtTime(opts.f0 || 900, t);
    if (opts.f1) f.frequency.exponentialRampToValueAtTime(Math.max(30, opts.f1), t + dur);
    f.Q.value = opts.q || 1;
    var g = c.createGain();
    g.gain.value = opts.vol || 0.25;
    s.connect(f); f.connect(g); g.connect(this.master);
    s.start(t);
  };

  /* ---- Match events ------------------------------------------------- */
  Audio.prototype.event = function (type, data, world) {
    if (!this.enabled) return;
    this.init();
    switch (type) {
      case 'goal':
        this.excitement = 1;
        this.tone({ type: 'square', f0: 520, f1: 880, dur: 0.16, vol: 0.16 });
        this.tone({ type: 'square', f0: 660, f1: 1180, dur: 0.3, vol: 0.13, attack: 0.05 });
        this.whistle(0.12);
        this.roar(1.0);
        break;
      case 'shot':
        this.noise({ f0: 1600, f1: 500, dur: 0.16, vol: 0.16, filter: 'bandpass', q: 0.8 });
        this.excitement = Math.max(this.excitement, 0.62);
        break;
      case 'save':
        this.noise({ f0: 400, f1: 160, dur: 0.18, vol: 0.22, filter: 'lowpass' });
        this.tone({ type: 'triangle', f0: 240, f1: 150, dur: 0.14, vol: 0.12 });
        this.roar(0.5);
        break;
      case 'pass':
        this.noise({ f0: 2200, f1: 900, dur: 0.09, vol: 0.07 });
        break;
      case 'steal':
        this.tone({ type: 'sawtooth', f0: 300, f1: 520, dur: 0.1, vol: 0.1 });
        this.roar(0.35);
        break;
      case 'bat':
        this.tone({ type: 'square', f0: 180, f1: 70, dur: 0.09, vol: 0.2 });
        this.noise({ f0: 2600, f1: 700, dur: 0.09, vol: 0.16 });
        break;
      case 'bludgerHit':
        this.noise({ f0: 260, f1: 80, dur: 0.24, vol: 0.3, filter: 'lowpass' });
        this.tone({ type: 'sine', f0: 110, f1: 45, dur: 0.22, vol: 0.22 });
        this.roar(0.3);
        break;
      case 'foul':
        this.whistle(0.22);
        break;
      case 'penaltyStart':
        this.excitement = 0.85;
        break;
      case 'snitchRelease':
        this.tone({ type: 'sine', f0: 1200, f1: 2400, dur: 0.5, vol: 0.1 });
        this.tone({ type: 'sine', f0: 1800, f1: 3200, dur: 0.7, vol: 0.06, attack: 0.15 });
        this.excitement = 0.9;
        break;
      case 'snitch':
        this.excitement = 1;
        this.tone({ type: 'triangle', f0: 880, f1: 1760, dur: 0.5, vol: 0.18 });
        this.tone({ type: 'sine', f0: 1320, f1: 2640, dur: 0.8, vol: 0.12, attack: 0.1 });
        this.whistle(0.3);
        this.roar(1.4);
        break;
      case 'kickoff':
        this.whistle(0.16);
        this.excitement = 0.6;
        break;
      case 'matchEnd':
        this.whistle(0.5);
        this.roar(1.6);
        break;
    }
    void data; void world;
  };

  Audio.prototype.whistle = function (dur) {
    if (!this.ready) return;
    var c = this.ctx, t = c.currentTime;
    var o = c.createOscillator(), g = c.createGain(), lfo = c.createOscillator(), lg = c.createGain();
    o.type = 'sine';
    o.frequency.value = 2400;
    lfo.type = 'sine'; lfo.frequency.value = 32;
    lg.gain.value = 180;
    lfo.connect(lg); lg.connect(o.frequency);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.15, t + 0.02);
    g.gain.setValueAtTime(0.15, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); lfo.start(t);
    o.stop(t + dur + 0.02); lfo.stop(t + dur + 0.02);
  };

  Audio.prototype.roar = function (amount) {
    if (!this.ready) return;
    var t = this.ctx.currentTime;
    var g = this.crowdGain.gain;
    var cur = g.value;
    g.cancelScheduledValues(t);
    g.setValueAtTime(cur, t);
    g.linearRampToValueAtTime(Math.min(0.5, cur + 0.18 * amount), t + 0.12);
    g.linearRampToValueAtTime(this.baseCrowd || 0.05, t + 1.6 + amount * 0.8);
  };

  /* ---- Per-frame ambience ------------------------------------------- */
  Audio.prototype.update = function (world, dt) {
    if (!this.ready || !this.enabled) return;
    this.excitement = Math.max(0.2, this.excitement - dt * 0.25);

    /* Crowd swells when the ball is near a goal or the snitch is out. */
    var q = world.quaffle;
    var nearGoal = Math.min(
      Math.abs(q.x - Q.CFG.HOOP.POLE_X_LEFT),
      Math.abs(q.x - Q.CFG.HOOP.POLE_X_RIGHT)
    );
    var goalHeat = U.clamp(1 - nearGoal / 700, 0, 1);
    var snitchHeat = world.snitch.active && world.snitch.visible ? 0.4 : 0;
    var target = 0.035 + goalHeat * 0.06 + snitchHeat * 0.05 + this.excitement * 0.05;
    this.baseCrowd = target;

    var g = this.crowdGain.gain;
    g.value = U.damp(g.value, target, 1.4, dt);
    this.crowdFilter.frequency.value = U.damp(this.crowdFilter.frequency.value,
      520 + this.excitement * 700, 1.2, dt);

    /* Wind rush from the controlled player's speed. */
    var p = world.controlled;
    if (p) {
      var spd = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
      if (spd > 380 && Math.random() < dt * 3) {
        this.noise({ f0: 700 + spd, f1: 400, dur: 0.22, vol: 0.03, filter: 'bandpass', q: 0.5 });
      }
    }
  };

  /* ---- Menu music: a short modal loop on a soft triangle voice ------- */
  var MELODY = [0, 3, 7, 10, 12, 10, 7, 3, 5, 8, 12, 15, 12, 8, 5, 0];
  Audio.prototype.tickMusic = function (dt, on) {
    if (!this.ready) return;
    this.musicGain.gain.value = U.damp(this.musicGain.gain.value, on ? 0.12 : 0, 2, dt);
    if (!on) return;
    this.musicTimer -= dt;
    if (this.musicTimer > 0) return;
    this.musicTimer = 0.42;
    var n = MELODY[this.musicStep % MELODY.length];
    this.musicStep++;
    var f = 196 * Math.pow(2, n / 12);
    this.tone({ type: 'triangle', f0: f, dur: 0.9, vol: 0.09, attack: 0.06, dest: this.musicGain });
    if (this.musicStep % 4 === 1) {
      this.tone({ type: 'sine', f0: f / 2, dur: 1.4, vol: 0.07, attack: 0.1, dest: this.musicGain });
    }
  };

  Q.Audio = Audio;
})(typeof globalThis !== 'undefined' ? globalThis : this);
