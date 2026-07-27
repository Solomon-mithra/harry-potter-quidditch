/* ============================================================================
 * entities.js — Players and the four balls.
 * Pure state + integration. No rendering, no AI decisions.
 * ==========================================================================*/
(function (root) {
  'use strict';
  var Q = (root.Q = root.Q || {});
  var CFG = Q.CFG, U = Q.U;

  /* -------------------------------------------------------------------
   * Player
   * -----------------------------------------------------------------*/
  function Player(opts) {
    this.id = opts.id;
    this.team = opts.team;            // 0 | 1
    this.role = opts.role;            // chaser | beater | keeper | seeker
    this.name = opts.name;
    this.number = opts.number;
    this.slot = opts.slot;            // index within role group

    this.x = opts.x; this.y = opts.y; this.z = opts.z;
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.facing = opts.team === 0 ? 0 : Math.PI;

    this.stamina = CFG.PLAYER.STAMINA_MAX;
    this.stunT = 0;
    this.tackleCd = 0;
    this.catchCd = 0;
    this.batCd = 0;
    this.reactT = 0;                  // AI decision timer
    this.sprinting = false;
    this.isHuman = false;
    this.chargeT = 0;                 // human shot charge
    this.charging = false;

    /* AI scratch */
    this.brain = {
      target: { x: opts.x, y: opts.y, z: opts.z },
      mode: 'idle',
      timer: 0,
      markId: -1,
      /* Deterministic per-player phase offset — never Math.random(), or
       * seeded replays would stop matching. */
      wander: ((opts.id * 2.39996) % U.TAU),
      lastDecision: 0
    };

    /* Match stats */
    this.stats = { goals: 0, assists: 0, saves: 0, passes: 0, steals: 0, knocks: 0, catches: 0 };

    var prof = CFG.ROLES[this.role];
    this.spdMul = prof.speed;
    this.accMul = prof.accel;
    this.handling = prof.handling;
    this.stamMul = prof.stamina || 1;   // seekers burn less on a long chase
  }

  Player.prototype.reset = function (x, y, z) {
    this.x = x; this.y = y; this.z = z;
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.stunT = 0; this.tackleCd = 0; this.catchCd = 0; this.batCd = 0;
    this.chargeT = 0; this.charging = false;
    this.stamina = Math.max(this.stamina, CFG.PLAYER.STAMINA_MAX * 0.7);
  };

  Player.prototype.isStunned = function () { return this.stunT > 0; };

  /* Apply a desired direction + altitude. dirX/dirY need not be normalised. */
  Player.prototype.drive = function (dirX, dirY, dz, sprint, dt) {
    var P = CFG.PLAYER;
    var canSprint = sprint && this.stamina > P.STAMINA_MIN_SPRINT && !this.isStunned();
    this.sprinting = canSprint;

    var maxSpeed = (canSprint ? P.SPRINT_SPEED : P.MAX_SPEED) * this.spdMul;
    var accel = (canSprint ? P.SPRINT_ACCEL : P.ACCEL) * this.accMul;

    if (this.isStunned()) { accel = 0; }

    var n = U.norm2(dirX, dirY);
    if (n.m > 1e-4) {
      this.vx += n.x * accel * dt;
      this.vy += n.y * accel * dt;
      this.facing = U.approachAngle(this.facing, Math.atan2(n.y, n.x), 9 * dt);
    }

    /* drag */
    var d = Math.exp(-P.DRAG * dt);
    this.vx *= d; this.vy *= d;
    U.capSpeed(this, maxSpeed);

    /* vertical */
    var vt = U.clamp(dz, -1, 1) * P.VERT_SPEED * (this.isStunned() ? 0 : 1);
    this.vz = U.damp(this.vz, vt, 8, dt);

    /* stamina */
    if (canSprint) this.stamina -= P.STAMINA_DRAIN * this.stamMul * dt;
    else this.stamina += P.STAMINA_REGEN / this.stamMul * dt;
    this.stamina = U.clamp(this.stamina, 0, P.STAMINA_MAX);
  };

  Player.prototype.integrate = function (dt) {
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.z += this.vz * dt;

    var PT = CFG.PITCH, m = PT.MARGIN;
    /* Soft walls: bleed velocity and push back inside. */
    if (this.x < m) { this.x = m; this.vx = Math.abs(this.vx) * 0.3; }
    if (this.x > PT.LENGTH - m) { this.x = PT.LENGTH - m; this.vx = -Math.abs(this.vx) * 0.3; }
    if (this.y < m) { this.y = m; this.vy = Math.abs(this.vy) * 0.3; }
    if (this.y > PT.WIDTH - m) { this.y = PT.WIDTH - m; this.vy = -Math.abs(this.vy) * 0.3; }
    if (this.z < 14) { this.z = 14; this.vz = Math.max(0, this.vz); }
    if (this.z > PT.CEILING) { this.z = PT.CEILING; this.vz = Math.min(0, this.vz); }

    if (this.stunT > 0) this.stunT -= dt;
    if (this.tackleCd > 0) this.tackleCd -= dt;
    if (this.catchCd > 0) this.catchCd -= dt;
    if (this.batCd > 0) this.batCd -= dt;
    if (this.reactT > 0) this.reactT -= dt;
  };

  /* `severity` scales the stun: a glancing clip barely slows you, a full
   * beater's strike puts you out of the play. */
  Player.prototype.knock = function (fx, fy, power, severity) {
    this.stunT = CFG.PLAYER.STUN_TIME * (severity === undefined ? 1 : severity);
    var n = U.norm2(fx, fy);
    this.vx += n.x * power;
    this.vy += n.y * power;
    this.vz -= 30;
  };

  /* -------------------------------------------------------------------
   * Quaffle
   * -----------------------------------------------------------------*/
  function Quaffle() {
    this.x = CFG.PITCH.CENTER_X;
    this.y = CFG.PITCH.CENTER_Y;
    this.z = 70;
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.holder = null;      // Player or null
    this.lastHolder = null;
    this.lastPasser = null;  // for assists
    this.passTimer = 0;      // time since the pass, for assist credit
    this.spin = 0;
    this.live = true;        // false during goal resets
    this.ignore = null;      // player who just threw it
    this.ignoreT = 0;
  }

  Quaffle.prototype.reset = function (x, y, z) {
    this.x = x; this.y = y; this.z = z;
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.holder = null; this.lastHolder = null; this.lastPasser = null;
    this.ignore = null; this.ignoreT = 0; this.passTimer = 99;
  };

  Quaffle.prototype.throwTo = function (from, tx, ty, tz, speed, spreadRad, rng) {
    var dx = tx - from.x, dy = ty - from.y, dz = tz - from.z;
    var horiz = Math.sqrt(dx * dx + dy * dy);
    var ang = Math.atan2(dy, dx);
    if (spreadRad) ang += rng.spread() * spreadRad;

    /* Ballistic lift so the throw arrives at the target height. */
    var flight = Math.max(0.12, horiz / Math.max(1, speed));
    var vz = dz / flight + 0.5 * CFG.QUAFFLE.GRAVITY * flight;

    this.x = from.x + Math.cos(ang) * 24;
    this.y = from.y + Math.sin(ang) * 24;
    this.z = from.z;
    this.vx = Math.cos(ang) * speed;
    this.vy = Math.sin(ang) * speed;
    this.vz = U.clamp(vz, -420, 420);
    this.holder = null;
    this.lastHolder = from;
    this.ignore = from;
    this.ignoreT = CFG.PLAYER.CATCH_COOLDOWN;
    this.spin = 14;
  };

  Quaffle.prototype.integrate = function (dt) {
    if (this.holder) {
      /* Tucked under the carrier's arm, slightly ahead of them. */
      var h = this.holder;
      this.x = h.x + Math.cos(h.facing) * 16;
      this.y = h.y + Math.sin(h.facing) * 16;
      this.z = h.z - 4;
      this.vx = h.vx; this.vy = h.vy; this.vz = h.vz;
      this.spin = 6;
      if (this.passTimer < 90) this.passTimer += dt;
      return;
    }
    if (this.ignoreT > 0) { this.ignoreT -= dt; if (this.ignoreT <= 0) this.ignore = null; }
    if (this.passTimer < 90) this.passTimer += dt;

    var d = Math.exp(-CFG.QUAFFLE.DRAG * dt);
    this.vx *= d; this.vy *= d;
    this.vz -= CFG.QUAFFLE.GRAVITY * dt;

    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.z += this.vz * dt;
    this.spin += dt * 6;

    var PT = CFG.PITCH, m = 40;
    if (this.x < m) { this.x = m; this.vx = Math.abs(this.vx) * CFG.QUAFFLE.BOUNCE; }
    if (this.x > PT.LENGTH - m) { this.x = PT.LENGTH - m; this.vx = -Math.abs(this.vx) * CFG.QUAFFLE.BOUNCE; }
    if (this.y < m) { this.y = m; this.vy = Math.abs(this.vy) * CFG.QUAFFLE.BOUNCE; }
    if (this.y > PT.WIDTH - m) { this.y = PT.WIDTH - m; this.vy = -Math.abs(this.vy) * CFG.QUAFFLE.BOUNCE; }
    if (this.z < 8) {
      this.z = 8;
      this.vz = Math.abs(this.vz) * CFG.QUAFFLE.BOUNCE;
      this.vx *= 0.7; this.vy *= 0.7;
      if (Math.abs(this.vz) < 40) this.vz = 0;
    }
    if (this.z > PT.CEILING) { this.z = PT.CEILING; this.vz = -Math.abs(this.vz) * 0.4; }
  };

  /* -------------------------------------------------------------------
   * Bludger
   * -----------------------------------------------------------------*/
  function Bludger(id, x, y, z) {
    this.id = id;
    this.x = x; this.y = y; this.z = z;
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.victim = null;
    this.repick = 0;
    this.cooldown = 0;
    this.batted = 0;      // >0 while flying free from a beater's swing
    this.batTeam = -1;    // which team last hit it
    this.spin = 0;
  }

  Bludger.prototype.reset = function (x, y, z) {
    this.x = x; this.y = y; this.z = z;
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.victim = null; this.repick = 0; this.cooldown = 0.8; this.batted = 0;
  };

  Bludger.prototype.integrate = function (dt) {
    var B = CFG.BLUDGER;
    var d = Math.exp(-B.DRAG * dt);
    this.vx *= d; this.vy *= d; this.vz *= d;

    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.z += this.vz * dt;
    this.spin += dt * 10;

    var PT = CFG.PITCH, m = 50;
    if (this.x < m) { this.x = m; this.vx = Math.abs(this.vx) * 0.85; }
    if (this.x > PT.LENGTH - m) { this.x = PT.LENGTH - m; this.vx = -Math.abs(this.vx) * 0.85; }
    if (this.y < m) { this.y = m; this.vy = Math.abs(this.vy) * 0.85; }
    if (this.y > PT.WIDTH - m) { this.y = PT.WIDTH - m; this.vy = -Math.abs(this.vy) * 0.85; }
    if (this.z < 18) { this.z = 18; this.vz = Math.abs(this.vz) * 0.8; }
    if (this.z > PT.CEILING) { this.z = PT.CEILING; this.vz = -Math.abs(this.vz) * 0.8; }

    if (this.cooldown > 0) this.cooldown -= dt;
    if (this.repick > 0) this.repick -= dt;
    if (this.batted > 0) this.batted -= dt;
  };

  /* -------------------------------------------------------------------
   * Golden Snitch
   * -----------------------------------------------------------------*/
  function Snitch() {
    this.x = CFG.PITCH.CENTER_X;
    this.y = CFG.PITCH.CENTER_Y;
    this.z = 100;
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.active = false;    // released into play
    this.visible = false;   // currently showing (it flickers in and out)
    this.timer = 0;         // seconds since release
    this.phaseT = 0;        // countdown to next visible/hidden flip
    this.wobble = 0;
    this.caughtBy = null;
  }

  /* Released well clear of both seekers so nobody gets a gift catch. */
  Snitch.prototype.release = function (rng, players) {
    var S = CFG.SNITCH, PT = CFG.PITCH;
    this.active = true;
    this.visible = true;
    this.timer = 0;
    this.phaseT = rng.range(S.VANISH_MIN, S.VANISH_MAX);
    this.vx = this.vy = this.vz = 0;
    this.speedCap = S.SPEED_BASE;
    /* Startled burst: it bolts clear of the pitch on release rather than
     * idling into the first seeker that spots it. */
    this.alertT = S.ALERT_TIME;

    /* Sample candidate spots and take one that is a long way from every
     * seeker and not sitting inside the pack. Distance from a seeker is
     * what matters — a chaser nearby is merely inconvenient. */
    var best = null, bestScore = -Infinity;
    for (var i = 0; i < 80; i++) {
      var c = {
        x: rng.range(280, PT.LENGTH - 280),
        y: rng.range(230, PT.WIDTH - 230),
        z: rng.range(65, PT.CEILING - 15)
      };
      var seekGap = Infinity, otherGap = Infinity;
      for (var j = 0; players && j < players.length; j++) {
        var d = U.dist3(c, players[j]);
        if (players[j].role === 'seeker') seekGap = Math.min(seekGap, d);
        else otherGap = Math.min(otherGap, d);
      }
      var score = Math.min(seekGap, S.MIN_RELEASE_GAP * 1.6) +
                  Math.min(otherGap, 260) * 0.35;
      if (score > bestScore) { bestScore = score; best = c; }
      if (seekGap >= S.MIN_RELEASE_GAP && otherGap >= 200) break;
    }
    this.x = best.x; this.y = best.y; this.z = best.z;
  };

  /* Gets quicker as the hunt goes on, then tires — which guarantees the
   * chase resolves instead of running forever. */
  Snitch.prototype.topSpeed = function () {
    var S = CFG.SNITCH;
    var v = Math.min(S.SPEED_MAX, S.SPEED_BASE + this.timer * S.SPEED_GROWTH);
    if (this.timer > S.TIRE_AFTER) v -= (this.timer - S.TIRE_AFTER) * S.TIRE_RATE;
    return Math.max(S.DRIFT_SPEED, v);
  };

  /* How fast it wants to be going, given the nearest threat. */
  Snitch.prototype.desiredSpeed = function (threatDist) {
    var S = CFG.SNITCH;
    if (threatDist >= S.FLEE_RADIUS) return S.DRIFT_SPEED;
    var panic = 1 - threatDist / S.FLEE_RADIUS;
    return U.lerp(S.DRIFT_SPEED, this.topSpeed(), Math.pow(panic, 0.5));
  };

  Snitch.prototype.integrate = function (dt) {
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.z += this.vz * dt;
    this.wobble += dt * 12;

    var PT = CFG.PITCH, m = 70;
    if (this.x < m) { this.x = m; this.vx = Math.abs(this.vx); }
    if (this.x > PT.LENGTH - m) { this.x = PT.LENGTH - m; this.vx = -Math.abs(this.vx); }
    if (this.y < m) { this.y = m; this.vy = Math.abs(this.vy); }
    if (this.y > PT.WIDTH - m) { this.y = PT.WIDTH - m; this.vy = -Math.abs(this.vy); }
    if (this.z < 30) { this.z = 30; this.vz = Math.abs(this.vz); }
    if (this.z > PT.CEILING) { this.z = PT.CEILING; this.vz = -Math.abs(this.vz); }
  };

  Q.Player = Player;
  Q.Quaffle = Quaffle;
  Q.Bludger = Bludger;
  Q.Snitch = Snitch;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { Player: Player, Quaffle: Quaffle, Bludger: Bludger, Snitch: Snitch };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
