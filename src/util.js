/* ============================================================================
 * util.js — math helpers, seeded RNG, small data structures.
 * Deterministic RNG lets the headless test harness replay identical matches.
 * ==========================================================================*/
(function (root) {
  'use strict';
  var Q = (root.Q = root.Q || {});

  var U = {};

  U.TAU = Math.PI * 2;

  U.clamp = function (v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); };
  U.lerp = function (a, b, t) { return a + (b - a) * t; };
  U.sign = function (v) { return v < 0 ? -1 : (v > 0 ? 1 : 0); };

  /* Frame-rate independent exponential smoothing. */
  U.damp = function (a, b, lambda, dt) {
    return U.lerp(a, b, 1 - Math.exp(-lambda * dt));
  };

  U.dist2 = function (ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay;
    return dx * dx + dy * dy;
  };
  U.dist = function (ax, ay, bx, by) { return Math.sqrt(U.dist2(ax, ay, bx, by)); };

  U.dist3 = function (a, b) {
    var dx = b.x - a.x, dy = b.y - a.y, dz = (b.z || 0) - (a.z || 0);
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  };
  U.dist3sq = function (a, b) {
    var dx = b.x - a.x, dy = b.y - a.y, dz = (b.z || 0) - (a.z || 0);
    return dx * dx + dy * dy + dz * dz;
  };

  U.angleTo = function (ax, ay, bx, by) { return Math.atan2(by - ay, bx - ax); };

  /* Shortest signed angular difference from a to b, in (-PI, PI]. */
  U.angleDelta = function (a, b) {
    var d = (b - a) % U.TAU;
    if (d > Math.PI) d -= U.TAU;
    if (d < -Math.PI) d += U.TAU;
    return d;
  };

  U.approachAngle = function (cur, target, maxStep) {
    var d = U.angleDelta(cur, target);
    if (Math.abs(d) <= maxStep) return target;
    return cur + U.sign(d) * maxStep;
  };

  /* Normalise a 2-vector in place-ish, returning {x,y}. */
  U.norm2 = function (x, y) {
    var m = Math.sqrt(x * x + y * y);
    if (m < 1e-6) return { x: 0, y: 0, m: 0 };
    return { x: x / m, y: y / m, m: m };
  };

  U.capSpeed = function (obj, max) {
    var m = Math.sqrt(obj.vx * obj.vx + obj.vy * obj.vy);
    if (m > max && m > 1e-6) {
      var s = max / m;
      obj.vx *= s; obj.vy *= s;
    }
    return obj;
  };

  /* ---- Mulberry32: tiny, fast, seedable PRNG ------------------------ */
  U.Rng = function Rng(seed) {
    this.s = (seed >>> 0) || 0x9e3779b9;
  };
  U.Rng.prototype.next = function () {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    var t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  U.Rng.prototype.range = function (a, b) { return a + this.next() * (b - a); };
  U.Rng.prototype.int = function (a, b) { return Math.floor(this.range(a, b + 1)); };
  U.Rng.prototype.pick = function (arr) { return arr[Math.floor(this.next() * arr.length)]; };
  U.Rng.prototype.chance = function (p) { return this.next() < p; };
  /* Roughly-gaussian noise in [-1,1] via the sum of three uniforms. */
  U.Rng.prototype.spread = function () {
    return (this.next() + this.next() + this.next()) / 1.5 - 1;
  };

  /* ---- Ring buffer used by the commentary feed ---------------------- */
  U.Feed = function Feed(max) {
    this.max = max || 6;
    this.items = [];
  };
  U.Feed.prototype.push = function (text, tone, time) {
    this.items.unshift({ text: text, tone: tone || 'info', t: time || 0, age: 0 });
    while (this.items.length > this.max) this.items.pop();
  };
  U.Feed.prototype.tick = function (dt) {
    for (var i = 0; i < this.items.length; i++) this.items[i].age += dt;
  };
  U.Feed.prototype.clear = function () { this.items.length = 0; };

  /* Format seconds as M:SS */
  U.clock = function (sec) {
    sec = Math.max(0, Math.floor(sec));
    var m = Math.floor(sec / 60), s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  };

  /* Lead a moving target: where to aim so a projectile of `speed` connects. */
  U.intercept = function (from, target, speed) {
    var dx = target.x - from.x, dy = target.y - from.y;
    var dz = (target.z || 0) - (from.z || 0);
    var tvx = target.vx || 0, tvy = target.vy || 0, tvz = target.vz || 0;
    var a = tvx * tvx + tvy * tvy + tvz * tvz - speed * speed;
    var b = 2 * (dx * tvx + dy * tvy + dz * tvz);
    var c = dx * dx + dy * dy + dz * dz;
    var t = 0;
    if (Math.abs(a) < 1e-4) {
      if (Math.abs(b) > 1e-4) t = -c / b;
    } else {
      var disc = b * b - 4 * a * c;
      if (disc >= 0) {
        var sq = Math.sqrt(disc);
        var t1 = (-b - sq) / (2 * a), t2 = (-b + sq) / (2 * a);
        t = Math.min(t1 < 0 ? Infinity : t1, t2 < 0 ? Infinity : t2);
        if (!isFinite(t)) t = 0;
      }
    }
    t = U.clamp(t, 0, 3);
    return {
      x: target.x + tvx * t,
      y: target.y + tvy * t,
      z: (target.z || 0) + tvz * t,
      t: t
    };
  };

  Q.U = U;
  if (typeof module !== 'undefined' && module.exports) module.exports = U;
})(typeof globalThis !== 'undefined' ? globalThis : this);
