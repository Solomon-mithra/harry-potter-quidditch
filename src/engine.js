/* ============================================================================
 * engine.js — The match simulation.
 *
 * Owns: world construction, the fixed-step update, ball physics interactions,
 * goal/foul/snitch rules, the match phase machine and statistics.
 * Runs identically in the browser and in Node (headless tests) — it never
 * touches the DOM.
 * ==========================================================================*/
(function (root) {
  'use strict';
  var Q = (root.Q = root.Q || {});
  var CFG = Q.CFG, U = Q.U, AI = Q.AI;
  var Player = Q.Player, Quaffle = Q.Quaffle, Bludger = Q.Bludger, Snitch = Q.Snitch;

  /* Shortest distance from point P to segment AB, in 3D. */
  function distPointSeg(px, py, pz, ax, ay, az, bx, by, bz) {
    var abx = bx - ax, aby = by - ay, abz = bz - az;
    var apx = px - ax, apy = py - ay, apz = pz - az;
    var ab2 = abx * abx + aby * aby + abz * abz;
    var t = ab2 < 1e-6 ? 0 : (apx * abx + apy * aby + apz * abz) / ab2;
    t = U.clamp(t, 0, 1);
    var cx = ax + abx * t - px, cy = ay + aby * t - py, cz = az + abz * t - pz;
    return Math.sqrt(cx * cx + cy * cy + cz * cz);
  }

  /* -------------------------------------------------------------------
   * World
   * -----------------------------------------------------------------*/
  function World(opts) {
    opts = opts || {};
    this.rng = new U.Rng(opts.seed || 1234567);
    this.diff = CFG.DIFFICULTY[opts.difficulty || 'normal'];
    this.difficultyKey = opts.difficulty || 'normal';
    this.userTeam = opts.userTeam === undefined ? 0 : opts.userTeam;   // -1 = spectate

    /* Difficulty describes the OPPOSITION. Your own team-mates always play
     * at a fixed, competent standard — turning the difficulty down should
     * not sabotage the players on your side. */
    this.diffs = [this.diff, this.diff];
    if (this.userTeam === 0 || this.userTeam === 1) {
      this.diffs[this.userTeam] = CFG.ALLY_SKILL;
      this.diffs[1 - this.userTeam] = this.diff;
    }
    this.timeLimit = opts.timeLimit === undefined ? CFG.MATCH.TIME_LIMIT : opts.timeLimit;
    this.snitchDelay = opts.snitchDelay === undefined ? CFG.SNITCH.RELEASE_TIME : opts.snitchDelay;

    var homeId = opts.home || 'gryffindor';
    var awayId = opts.away || 'slytherin';

    this.teams = [
      makeTeam(0, CFG.TEAMS[homeId]),
      makeTeam(1, CFG.TEAMS[awayId])
    ];
    this.players = this.teams[0].players.concat(this.teams[1].players);

    this.hoops = [buildHoops(CFG.HOOP.POLE_X_LEFT), buildHoops(CFG.HOOP.POLE_X_RIGHT)];

    this.quaffle = new Quaffle();
    this.bludgers = [];
    for (var i = 0; i < CFG.BLUDGER.COUNT; i++) {
      this.bludgers.push(new Bludger(i, CFG.PITCH.CENTER_X, CFG.PITCH.CENTER_Y + (i ? 200 : -200), 90));
    }
    this.snitch = new Snitch();

    this.time = 0;
    this.phase = 'kickoff';
    this.phaseT = CFG.MATCH.KICKOFF_DELAY;
    this.penalty = null;
    this.lastScorer = null;
    this.winner = null;
    this.endReason = '';

    this.feed = new U.Feed(6);
    this.log = [];                  // structured event log (tests read this)
    this.onEvent = null;            // hook: (type, data) => void
    this.effects = [];              // transient visual markers for the renderer

    this.controlled = null;
    this.autoSwitch = true;

    this.stats = {
      possession: [0, 0],
      shots: [0, 0],
      onTarget: [0, 0],
      saves: [0, 0],
      passes: [0, 0],
      steals: [0, 0],
      knocks: [0, 0],
      fouls: [0, 0],
      goals: [0, 0]
    };

    this.resetPositions();
    /* Must go through setControl — assigning `controlled` directly would
     * leave isHuman false and the bot brain would keep flying your player. */
    if (this.userTeam >= 0) this.setControl(this.pickControl(this.userTeam));
  }

  function makeTeam(index, cfg) {
    var t = { index: index, cfg: cfg, score: 0, players: [] };
    var counts = { chaser: 0, beater: 0, keeper: 0, seeker: 0 };
    for (var i = 0; i < CFG.SQUAD.length; i++) {
      var role = CFG.SQUAD[i];
      var slot = counts[role]++;
      t.players.push(new Player({
        id: index * 10 + i,
        team: index,
        role: role,
        slot: slot,
        name: cfg.roster[i % cfg.roster.length],
        number: i + 1,
        x: CFG.PITCH.CENTER_X, y: CFG.PITCH.CENTER_Y, z: 70
      }));
    }
    return t;
  }

  function buildHoops(x) {
    return CFG.HOOP.OFFSETS.map(function (o, i) {
      return { x: x, y: CFG.PITCH.CENTER_Y + o.dy, z: o.z, r: CFG.HOOP.RADIUS, index: i };
    });
  }

  /* Skill profile governing a given player's bot brain. */
  World.prototype.diffOf = function (p) { return this.diffs[p.team]; };

  /* ---- Formation ---------------------------------------------------- */
  World.prototype.homeSpot = function (p) {
    var f = CFG.FORMATION[p.role][p.slot % CFG.FORMATION[p.role].length];
    var fx = p.team === 0 ? f.x : 1 - f.x;
    var fy = p.team === 0 ? f.y : 1 - f.y;
    var z = p.role === 'seeker' ? 118 : (p.role === 'keeper' ? 92 : 74);
    return { x: fx * CFG.PITCH.LENGTH, y: fy * CFG.PITCH.WIDTH, z: z };
  };

  World.prototype.resetPositions = function () {
    for (var i = 0; i < this.players.length; i++) {
      var p = this.players[i];
      var h = this.homeSpot(p);
      p.reset(h.x, h.y, h.z);
      p.brain.mode = 'idle';
      p.brain.timer = 0;
      p.brain.markId = -1;
    }
    for (var b = 0; b < this.bludgers.length; b++) {
      this.bludgers[b].reset(
        CFG.PITCH.CENTER_X + (b === 0 ? -260 : 260),
        CFG.PITCH.CENTER_Y + (b === 0 ? -230 : 230),
        95
      );
    }
  };

  /* ---- Events -------------------------------------------------------- */
  World.prototype.emit = function (type, data) {
    data = data || {};
    data.type = type;
    data.time = this.time;
    this.log.push(data);
    if (data.text) this.feed.push(data.text, data.tone || 'info', this.time);
    if (this.onEvent) this.onEvent(type, data);
  };

  World.prototype.fx = function (kind, x, y, z, extra) {
    this.effects.push(Object.assign({ kind: kind, x: x, y: y, z: z, age: 0, life: 0.8 }, extra || {}));
    if (this.effects.length > 60) this.effects.shift();
  };

  /* ===================================================================
   * Ball actions (called by AI and by human input)
   * =================================================================*/
  World.prototype.shoot = function (p, hoop) {
    var q = this.quaffle;
    if (q.holder !== p) return false;

    var dist = U.dist3(p, hoop);
    var pressure = AI.helpers.markPressure(this, p);
    var skill = p.isHuman ? 0.94 : this.diffOf(p).accuracy;

    /* Aim error grows with range, pressure and poor handling. */
    var err = (1 - skill) * (0.055 + dist / 5200) * (1 + pressure * 0.9) / p.handling;
    var speedFrac = U.clamp(0.55 + dist / 900, 0.55, 1);
    var speed = U.lerp(CFG.QUAFFLE.SHOT_SPEED_MIN, CFG.QUAFFLE.SHOT_SPEED_MAX, speedFrac);

    var tz = hoop.z + this.rng.spread() * (1 - skill) * 46;
    q.throwTo(p, hoop.x, hoop.y, tz, speed, err, this.rng);
    q.shotBy = p;
    q.shotAt = this.time;
    q.shotTargetHoop = hoop;
    q.lastPasser = null;

    this.stats.shots[p.team]++;
    this.emit('shot', {
      team: p.team, player: p.name, dist: Math.round(dist),
      text: p.name + ' lets fly from ' + Math.round(dist / 10) + 'm!', tone: 'shot'
    });
    return true;
  };

  World.prototype.pass = function (p, target) {
    var q = this.quaffle;
    if (q.holder !== p || !target) return false;

    var lead = U.intercept(p, target, CFG.QUAFFLE.PASS_SPEED);
    var skill = p.isHuman ? 0.93 : this.diffOf(p).accuracy;
    var err = (1 - skill) * 0.06 / p.handling;
    var dist = U.dist3(p, target);
    var speed = U.clamp(CFG.QUAFFLE.PASS_SPEED * (0.7 + dist / 900), 420, 900);

    q.throwTo(p, lead.x, lead.y, lead.z + 6, speed, err, this.rng);
    q.lastPasser = p;
    q.passTimer = 0;
    q.shotBy = null;
    q.intendedReceiver = target;

    p.stats.passes++;
    this.stats.passes[p.team]++;
    this.emit('pass', { team: p.team, from: p.name, to: target.name });
    return true;
  };

  World.prototype.batBludger = function (beater, bludger, victim) {
    if (beater.batCd > 0) return false;
    if (U.dist3(beater, bludger) > CFG.BLUDGER.BAT_RANGE) return false;

    beater.batCd = CFG.BLUDGER.BAT_COOLDOWN;
    var acc = beater.isHuman ? 0.9 : this.diffOf(beater).batAccuracy;
    var lead = U.intercept(bludger, victim, CFG.BLUDGER.BAT_POWER);
    var dx = lead.x - bludger.x, dy = lead.y - bludger.y, dz = lead.z - bludger.z;
    var m = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    /* Beaters miss. A lot. If nearly every swing connected the pitch
     * would be permanently full of stunned players. */
    var spread = (1 - acc) * 0.62;
    var ang = Math.atan2(dy, dx) + this.rng.spread() * spread;

    var power = CFG.BLUDGER.BAT_POWER * (0.8 + acc * 0.35);
    bludger.vx = Math.cos(ang) * power;
    bludger.vy = Math.sin(ang) * power;
    bludger.vz = (dz / m) * power * 0.55 + this.rng.spread() * (1 - acc) * 90;
    bludger.batted = 1.1;
    bludger.cooldown = 0;
    bludger.batTeam = beater.team;
    bludger.victim = victim;
    bludger.repick = CFG.BLUDGER.REPICK_TIME;

    this.fx('bat', bludger.x, bludger.y, bludger.z);
    this.emit('bat', {
      team: beater.team, player: beater.name, target: victim.name,
      text: beater.name + ' clubs a Bludger at ' + victim.name + '!', tone: 'bat'
    });
    return true;
  };

  World.prototype.trySnitchCatch = function (p) {
    var s = this.snitch;
    if (!s.active || !s.visible || s.caughtBy) return false;
    if (p.role !== 'seeker' || p.isStunned()) return false;
    if (U.dist3(p, s) > CFG.SNITCH.CATCH_RANGE) return false;
    this.catchSnitch(p);
    return true;
  };

  World.prototype.catchSnitch = function (p) {
    var s = this.snitch;
    s.caughtBy = p;
    s.active = false;
    s.visible = false;
    p.stats.catches++;
    this.teams[p.team].score += CFG.SNITCH.POINTS;
    this.fx('snitchCatch', p.x, p.y, p.z, { life: 2.2 });
    this.emit('snitch', {
      team: p.team, player: p.name, points: CFG.SNITCH.POINTS,
      text: p.name + ' HAS CAUGHT THE SNITCH! +150 to ' + this.teams[p.team].cfg.name + '!',
      tone: 'snitch'
    });
    this.endMatch('snitch');
  };

  /* ---- Steals & fouls ------------------------------------------------ */
  World.prototype.tryTackle = function (p) {
    if (p.tackleCd > 0 || p.isStunned()) return false;
    p.tackleCd = CFG.PLAYER.TACKLE_COOLDOWN;

    var q = this.quaffle;
    var carrier = q.holder;

    /* Legal challenge: the carrier is in range. */
    if (carrier && carrier.team !== p.team && U.dist3(p, carrier) <= CFG.PLAYER.TACKLE_RANGE) {
      var attack = (p.isHuman ? 0.72 : 0.42 + this.diffOf(p).aggression * 0.32) * p.handling;
      var defend = 0.42 + carrier.handling * 0.4 + (carrier.isHuman ? 0.1 : this.diffOf(carrier).accuracy * 0.12);
      var chance = U.clamp(attack / (attack + defend), 0.12, 0.82);
      if (this.rng.chance(chance)) {
        this.giveQuaffle(p, 'steal');
        p.stats.steals++;
        this.stats.steals[p.team]++;
        this.fx('steal', p.x, p.y, p.z);
        this.emit('steal', {
          team: p.team, player: p.name, from: carrier.name,
          text: p.name + ' rips the Quaffle away from ' + carrier.name + '!', tone: 'steal'
        });
        return true;
      }
      /* Failed challenge just jostles them. */
      var n = U.norm2(carrier.x - p.x, carrier.y - p.y);
      carrier.vx += n.x * 120; carrier.vy += n.y * 120;
      this.fx('bump', carrier.x, carrier.y, carrier.z, { life: 0.4 });
      return false;
    }

    /* Illegal: barging someone who isn't carrying — that's a foul. */
    var victim = AI.helpers.nearestOf(this.teams[1 - p.team].players, p.x, p.y, p.z, function (o) {
      return !o.isStunned();
    });
    if (victim && U.dist3(p, victim) <= CFG.PLAYER.TACKLE_RANGE) {
      this.callFoul(p, victim, 'Blatching');
      return false;
    }
    return false;
  };

  World.prototype.callFoul = function (offender, victim, kind) {
    if (this.phase !== 'play') return;
    this.stats.fouls[offender.team]++;
    var n = U.norm2(victim.x - offender.x, victim.y - offender.y);
    victim.vx += n.x * 170; victim.vy += n.y * 170;

    this.emit('foul', {
      team: offender.team, player: offender.name, victim: victim.name, kind: kind,
      text: 'FOUL — ' + kind + ' by ' + offender.name + '. Penalty to ' +
        this.teams[1 - offender.team].cfg.name + '.',
      tone: 'foul'
    });
    this.startPenalty(1 - offender.team);
  };

  World.prototype.giveQuaffle = function (p, reason) {
    var q = this.quaffle;
    var prev = q.holder;
    if (prev === p) return;
    q.holder = p;
    q.lastHolder = p;
    q.ignore = null;
    q.ignoreT = 0;

    /* Assist bookkeeping. */
    if (q.lastPasser && q.lastPasser.team === p.team && q.lastPasser !== p && q.passTimer < 6) {
      p.lastPassFrom = q.lastPasser;
      p.lastPassT = this.time;
    } else if (reason !== 'catch-pass') {
      p.lastPassFrom = null;
    }
    q.lastPasser = null;

    /* A keeper gathering a live shot is a save. */
    if (q.shotBy && q.shotBy.team !== p.team && p.role === 'keeper' && this.time - q.shotAt < 4) {
      p.stats.saves++;
      this.stats.saves[p.team]++;
      this.stats.onTarget[1 - p.team]++;
      this.emit('save', {
        team: p.team, player: p.name,
        text: p.name + ' makes the save!', tone: 'save'
      });
      q.shotBy = null;
    }
    if (prev && prev.team !== p.team && reason === 'loose') {
      this.stats.steals[p.team]++;
    }
  };

  /* ===================================================================
   * Phase machine
   * =================================================================*/
  World.prototype.startPenalty = function (team) {
    this.phase = 'penalty';
    this.phaseT = 0;
    var dir = team === 0 ? 1 : -1;
    var goalX = team === 0 ? CFG.HOOP.POLE_X_RIGHT : CFG.HOOP.POLE_X_LEFT;
    var spotX = goalX - dir * CFG.MATCH.PENALTY_SPOT_INSET;

    /* Best available chaser takes it. */
    var takers = this.teams[team].players.filter(function (p) { return p.role === 'chaser' && !p.isStunned(); });
    if (!takers.length) takers = this.teams[team].players.filter(function (p) { return p.role === 'chaser'; });
    var shooter = takers[0];
    for (var i = 1; i < takers.length; i++) {
      if (takers[i].stats.goals > shooter.stats.goals) shooter = takers[i];
    }
    var keeper = this.teams[1 - team].players.filter(function (p) { return p.role === 'keeper'; })[0];

    shooter.reset(spotX, CFG.PITCH.CENTER_Y, 85);
    shooter.stunT = 0;
    keeper.reset(goalX - dir * 40, CFG.PITCH.CENTER_Y, 92);

    /* Everyone else is sent behind the play. */
    for (var j = 0; j < this.players.length; j++) {
      var p = this.players[j];
      if (p === shooter || p === keeper) continue;
      var h = this.homeSpot(p);
      var backX = goalX - dir * (CFG.MATCH.PENALTY_SPOT_INSET + 480);
      p.reset(U.clamp(backX + (p.team === team ? 0 : -dir * 120), 150, CFG.PITCH.LENGTH - 150), h.y, h.z);
    }

    this.quaffle.reset(shooter.x, shooter.y, shooter.z);
    this.quaffle.holder = shooter;
    this.quaffle.lastHolder = shooter;
    this.quaffle.shotBy = null;

    this.penalty = { team: team, shooter: shooter, keeper: keeper, timer: 0, resolved: false };

    if (this.userTeam >= 0) {
      this.setControl(this.userTeam === team ? shooter : keeper);
    }
    this.emit('penaltyStart', {
      team: team, shooter: shooter.name,
      text: 'Penalty shot: ' + shooter.name + ' versus ' + keeper.name + '.', tone: 'foul'
    });
  };

  World.prototype.endPenalty = function (reason) {
    if (this.phase !== 'penalty') return;
    this.penalty = null;
    if (this.phase !== 'goal' && this.phase !== 'ended') {
      this.phase = 'play';
    }
    this.emit('penaltyEnd', { reason: reason });
    if (this.userTeam >= 0 && this.autoSwitch) this.setControl(this.pickControl(this.userTeam));
  };

  World.prototype.scoreGoal = function (team, hoop) {
    var q = this.quaffle;
    var scorer = q.shotBy && q.shotBy.team === team ? q.shotBy
      : (q.lastHolder && q.lastHolder.team === team ? q.lastHolder : null);

    this.teams[team].score += CFG.MATCH.GOAL_POINTS;
    this.stats.goals[team]++;
    this.stats.onTarget[team]++;
    this.lastScorer = scorer;

    var text, ownGoal = false;
    if (scorer) {
      scorer.stats.goals++;
      text = 'GOAL! ' + scorer.name + ' scores for ' + this.teams[team].cfg.name + '!';
      if (scorer.lastPassFrom && this.time - scorer.lastPassT < 8 &&
          scorer.lastPassFrom.team === team && scorer.lastPassFrom !== scorer) {
        scorer.lastPassFrom.stats.assists++;
        text += ' Assist: ' + scorer.lastPassFrom.name + '.';
      }
    } else if (q.lastHolder && q.lastHolder.team !== team) {
      /* Put through their own hoops — it still counts for the other side. */
      ownGoal = true;
      scorer = q.lastHolder;
      text = 'Own goal! ' + q.lastHolder.name + ' puts it through their own hoop — ' +
             this.teams[team].cfg.name + ' benefit.';
    } else {
      text = 'GOAL for ' + this.teams[team].cfg.name + '!';
    }

    this.fx('goal', hoop.x, hoop.y, hoop.z, { life: 2.0, team: team });
    this.emit('goal', {
      team: team, scorer: scorer ? scorer.name : null, ownGoal: ownGoal, hoop: hoop.index,
      score: [this.teams[0].score, this.teams[1].score],
      text: text, tone: 'goal'
    });

    if (this.penalty) { this.penalty.resolved = true; this.penalty = null; }
    this.phase = 'goal';
    this.phaseT = CFG.QUAFFLE.RESET_DELAY;
    this.pendingRestartTeam = 1 - team;    // conceding team restarts
  };

  World.prototype.restartAfterGoal = function () {
    this.resetPositions();
    var team = this.pendingRestartTeam === undefined ? 0 : this.pendingRestartTeam;
    var keeper = this.teams[team].players.filter(function (p) { return p.role === 'keeper'; })[0];
    this.quaffle.reset(keeper.x, keeper.y, keeper.z);
    this.quaffle.holder = keeper;
    this.quaffle.lastHolder = keeper;
    this.quaffle.shotBy = null;
    this.phase = 'play';
    if (this.userTeam >= 0 && this.autoSwitch) this.setControl(this.pickControl(this.userTeam));
  };

  World.prototype.endMatch = function (reason) {
    if (this.phase === 'ended') return;
    this.phase = 'ended';
    this.phaseT = 0;
    this.endReason = reason;
    this.penalty = null;      // a whistle mid-penalty still ends the match
    var a = this.teams[0].score, b = this.teams[1].score;
    this.winner = a === b ? -1 : (a > b ? 0 : 1);
    this.emit('matchEnd', {
      reason: reason, score: [a, b], winner: this.winner,
      text: this.winner < 0 ? 'The match ends level, ' + a + '–' + b + '.'
        : this.teams[this.winner].cfg.name + ' win it, ' + Math.max(a, b) + '–' + Math.min(a, b) + '.',
      tone: 'end'
    });
  };

  /* ===================================================================
   * Human control
   * =================================================================*/
  World.prototype.setControl = function (p) {
    if (!p || p.team !== this.userTeam) return;
    if (this.controlled) this.controlled.isHuman = false;
    this.controlled = p;
    p.isHuman = true;
    p.charging = false;
    p.chargeT = 0;
  };

  /* Choose the most useful player on a team to hand to the user. */
  World.prototype.pickControl = function (team, exclude) {
    var q = this.quaffle, s = this.snitch;
    var list = this.teams[team].players;
    var best = null, bestScore = -Infinity;
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (p === exclude) continue;
      var score = 0;
      if (q.holder === p) score += 1000;
      score -= U.dist3(p, q) * 0.5;
      if (p.role === 'keeper') score -= 260;
      if (p.role === 'seeker') {
        score += s.active && s.visible ? 320 - U.dist3(p, s) * 0.25 : -320;
      }
      if (p.isStunned()) score -= 400;
      if (score > bestScore) { bestScore = score; best = p; }
    }
    return best;
  };

  World.prototype.cycleControl = function () {
    if (this.userTeam < 0) return;
    var list = this.teams[this.userTeam].players;
    var idx = list.indexOf(this.controlled);
    /* Prefer the next best candidate that isn't the current one. */
    var next = this.pickControl(this.userTeam, this.controlled);
    if (next) { this.setControl(next); return; }
    this.setControl(list[(idx + 1) % list.length]);
  };

  /* input: {mx,my (world aim), dx,dy (-1..1), vert, sprint, action,
   *         passHeld, shootHeld, shootReleased} */
  World.prototype.applyHumanInput = function (p, input, dt) {
    if (!p || !input) return;

    if (p.isStunned()) { p.drive(0, 0, 0, false, dt); return; }

    var frozen = this.phase === 'kickoff' || this.phase === 'goal' || this.phase === 'ended';
    if (frozen) {
      var h = this.homeSpot(p);
      var dx = h.x - p.x, dy = h.y - p.y;
      p.drive(dx, dy, (h.z - p.z) / 40, false, dt);
      return;
    }

    p.drive(input.dx, input.dy, input.vert, input.sprint, dt);

    /* Face the aim point when we have the ball or are lining something up. */
    if (input.mx !== undefined) {
      var aimAng = Math.atan2(input.my - p.y, input.mx - p.x);
      var n = U.norm2(input.dx, input.dy);
      if (this.quaffle.holder === p || n.m < 0.1) {
        p.facing = U.approachAngle(p.facing, aimAng, 12 * dt);
      }
    }

    var q = this.quaffle;
    var hasBall = q.holder === p;

    /* ---- Shooting: hold to charge, release to fire ---- */
    if (hasBall) {
      if (input.shootHeld) {
        p.charging = true;
        p.chargeT = Math.min(CFG.QUAFFLE.CHARGE_TIME, p.chargeT + dt);
      } else if (p.charging) {
        this.humanShoot(p, input);
        p.charging = false;
        p.chargeT = 0;
      }
      if (input.passPressed) {
        var mate = this.bestHumanPassTarget(p, input);
        if (mate) {
          this.pass(p, mate);
          p.charging = false; p.chargeT = 0;
          if (this.autoSwitch) this.pendingFollowPass = mate;
        }
      }
    } else {
      p.charging = false; p.chargeT = 0;
    }

    /* ---- Action key: context sensitive ---- */
    if (input.actionPressed) {
      if (p.role === 'beater') {
        var nearestB = null, nd = Infinity;
        for (var i = 0; i < this.bludgers.length; i++) {
          var d = U.dist3(p, this.bludgers[i]);
          if (d < nd) { nd = d; nearestB = this.bludgers[i]; }
        }
        if (nearestB && nd <= CFG.BLUDGER.BAT_RANGE) {
          var victim = this.humanBatVictim(p, input);
          if (victim) { this.batBludger(p, nearestB, victim); return; }
        }
      }
      if (!hasBall) this.tryTackle(p);
    }
  };

  World.prototype.humanShoot = function (p, input) {
    var hoops = AI.helpers.attackHoops(this, p.team);
    var aimX = input.mx, aimY = input.my;

    /* Aim assist: snap onto a hoop when the cursor is near one. */
    var target = null, bestD = Infinity;
    for (var i = 0; i < hoops.length; i++) {
      var d = U.dist(aimX, aimY, hoops[i].x, hoops[i].y);
      if (d < bestD) { bestD = d; target = hoops[i]; }
    }
    var charge = p.chargeT / CFG.QUAFFLE.CHARGE_TIME;
    var speed = U.lerp(CFG.QUAFFLE.SHOT_SPEED_MIN, CFG.QUAFFLE.SHOT_SPEED_MAX, charge);

    if (target && bestD < 240) {
      var dist = U.dist3(p, target);
      var err = (0.012 + dist / 16000) * (1 + AI.helpers.markPressure(this, p) * 0.8);
      /* A weak shot from range drops short — reward charging. */
      this.quaffle.throwTo(p, target.x, target.y, target.z, speed, err, this.rng);
      this.quaffle.shotTargetHoop = target;
    } else {
      /* Free aim: fire at the cursor, at roughly the player's own height. */
      var ang = Math.atan2(aimY - p.y, aimX - p.x);
      var far = 900;
      this.quaffle.throwTo(p, p.x + Math.cos(ang) * far, p.y + Math.sin(ang) * far,
        p.z + (input.aimZ || 0), speed, 0.015, this.rng);
      this.quaffle.shotTargetHoop = null;
    }
    this.quaffle.shotBy = p;
    this.quaffle.shotAt = this.time;
    this.quaffle.lastPasser = null;
    this.stats.shots[p.team]++;
    this.emit('shot', {
      team: p.team, player: p.name, human: true,
      text: p.name + ' shoots!', tone: 'shot'
    });
  };

  World.prototype.bestHumanPassTarget = function (p, input) {
    var aimAng = Math.atan2((input.my || p.y) - p.y, (input.mx || p.x) - p.x);
    var mates = this.teams[p.team].players;
    var best = null, bestS = -Infinity;
    for (var i = 0; i < mates.length; i++) {
      var m = mates[i];
      if (m === p || m.isStunned()) continue;
      var d = U.dist3(p, m);
      if (d < 70 || d > 900) continue;
      var ang = Math.atan2(m.y - p.y, m.x - p.x);
      var off = Math.abs(U.angleDelta(aimAng, ang));
      var s = -off * 300 - d * 0.15;
      if (m.role === 'keeper') s -= 200;
      if (m.role === 'seeker') s -= 260;
      s -= AI.helpers.passLaneRisk(this, p, m) * 90;
      if (s > bestS) { bestS = s; best = m; }
    }
    return best;
  };

  World.prototype.humanBatVictim = function (p, input) {
    var aimAng = Math.atan2((input.my || p.y) - p.y, (input.mx || p.x) - p.x);
    var opps = this.teams[1 - p.team].players;
    var best = null, bestS = -Infinity;
    for (var i = 0; i < opps.length; i++) {
      var o = opps[i];
      if (o.isStunned()) continue;
      var ang = Math.atan2(o.y - p.y, o.x - p.x);
      var off = Math.abs(U.angleDelta(aimAng, ang));
      var s = -off * 260 - U.dist3(p, o) * 0.2;
      if (this.quaffle.holder === o) s += 160;
      if (s > bestS) { bestS = s; best = o; }
    }
    return best;
  };

  /* ===================================================================
   * Main update
   * =================================================================*/
  World.prototype.step = function (dt, input) {
    if (dt <= 0) return;
    dt = Math.min(dt, 1 / 30);              // never let a hitch break physics

    if (this.phase === 'ended') {
      this.updateEffects(dt);
      this.feed.tick(dt);
      return;
    }

    this.time += dt;
    this.feed.tick(dt);

    /* ---- phase timers ---- */
    if (this.phase === 'kickoff') {
      this.phaseT -= dt;
      this.quaffle.x = CFG.PITCH.CENTER_X;
      this.quaffle.y = CFG.PITCH.CENTER_Y;
      this.quaffle.z = 78;
      this.quaffle.vx = this.quaffle.vy = this.quaffle.vz = 0;
      if (this.phaseT <= 0) {
        this.phase = 'play';
        this.quaffle.vz = 60;
        this.emit('kickoff', { text: 'The Quaffle is released — they\'re off!', tone: 'info' });
      }
    } else if (this.phase === 'goal') {
      this.phaseT -= dt;
      if (this.phaseT <= 0) this.restartAfterGoal();
    } else if (this.phase === 'penalty' && this.penalty) {
      var pen = this.penalty;
      pen.timer += dt;
      if (!pen.taken && this.quaffle.shotBy === pen.shooter) {
        pen.taken = true;
        pen.takenAt = this.time;
      }
      /* Once the shot has been taken, give it a moment to be saved,
       * scored or to run dead — then get back to open play. */
      if (pen.taken && this.time - pen.takenAt > 1.8) this.endPenalty('taken');
      else if (pen.timer > 11) this.endPenalty('timeout');
    }

    /* ---- snitch release ---- */
    if (!this.snitch.active && !this.snitch.caughtBy && this.time >= this.snitchDelay) {
      this.snitch.release(this.rng, this.players);
      this.emit('snitchRelease', {
        text: 'The Golden Snitch is loose!', tone: 'snitch'
      });
    }

    /* ---- brains + movement ---- */
    for (var i = 0; i < this.players.length; i++) {
      var p = this.players[i];
      if (p.isHuman && input && this.userTeam >= 0) {
        this.applyHumanInput(p, input, dt);
      } else {
        AI.updatePlayer(this, p, dt);
      }
      p.integrate(dt);
    }

    this.separatePlayers();

    /* ---- balls ---- */
    var q = this.quaffle;
    var pq = { x: q.x, y: q.y, z: q.z };
    q.integrate(dt);
    if (this.phase === 'play' || this.phase === 'penalty') {
      this.resolveQuaffle(pq, dt);
    }

    for (var b = 0; b < this.bludgers.length; b++) {
      var bl = this.bludgers[b];
      var pb = { x: bl.x, y: bl.y, z: bl.z };
      AI.updateBludger(this, bl, dt);
      if (this.phase === 'play') this.resolveBludger(bl, pb);
    }

    AI.updateSnitch(this, this.snitch, dt);
    this.resolveSnitch();

    /* ---- bot challenges ---- */
    if (this.phase === 'play') this.botChallenges(dt);

    /* ---- possession + clock ---- */
    if (q.holder) this.stats.possession[q.holder.team] += dt;

    if (this.timeLimit > 0 && this.time >= this.timeLimit && this.phase !== 'ended') {
      this.endMatch('time');
    }

    /* ---- deferred control switch after a human pass ---- */
    if (this.pendingFollowPass && q.holder === this.pendingFollowPass) {
      this.setControl(this.pendingFollowPass);
      this.pendingFollowPass = null;
    }

    this.updateEffects(dt);
  };

  World.prototype.updateEffects = function (dt) {
    for (var i = this.effects.length - 1; i >= 0; i--) {
      this.effects[i].age += dt;
      if (this.effects[i].age > this.effects[i].life) this.effects.splice(i, 1);
    }
  };

  /* Keep bodies from occupying the same air. */
  World.prototype.separatePlayers = function () {
    var R = CFG.PLAYER.RADIUS * 2;
    for (var i = 0; i < this.players.length; i++) {
      for (var j = i + 1; j < this.players.length; j++) {
        var a = this.players[i], b = this.players[j];
        var dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
        if (Math.abs(dz) > 26) continue;
        var d2 = dx * dx + dy * dy;
        if (d2 > R * R || d2 < 1e-6) continue;
        var d = Math.sqrt(d2);
        var push = (R - d) * 0.5;
        var nx = dx / d, ny = dy / d;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
        /* Shoulder-to-shoulder contact bleeds a little speed. */
        a.vx -= nx * 22; a.vy -= ny * 22;
        b.vx += nx * 22; b.vy += ny * 22;
      }
    }
  };

  /* ---- Quaffle: goals, catches, saves ------------------------------- */
  World.prototype.resolveQuaffle = function (prev, dt) {
    var q = this.quaffle;

    if (!q.holder) {
      /* Goal check first: a ball can pass through a hoop and be caught behind. */
      for (var side = 0; side < 2; side++) {
        var hoops = this.hoops[side];
        for (var h = 0; h < hoops.length; h++) {
          var hp = hoops[h];
          var relPrev = prev.x - hp.x, relNow = q.x - hp.x;
          if (relPrev === 0 || (relPrev > 0) === (relNow > 0)) continue;     // no crossing
          var t = relPrev / (relPrev - relNow);
          var cy = prev.y + (q.y - prev.y) * t;
          var cz = prev.z + (q.z - prev.z) * t;
          var dy = cy - hp.y, dz = cz - hp.z;
          if (dy * dy + dz * dz <= hp.r * hp.r) {
            /* Team that attacks this end gets the points. */
            var scoringTeam = side === 0 ? 1 : 0;
            this.scoreGoal(scoringTeam, hp);
            return;
          }
        }
      }

      /* A shot that missed: count it once. */
      if (q.shotBy && this.time - q.shotAt > 1.6) { q.shotBy = null; }

      /* Catch check — swept against the ball's path this frame. */
      var best = null, bestD = Infinity;
      for (var i = 0; i < this.players.length; i++) {
        var p = this.players[i];
        if (p.isStunned()) continue;
        if (q.ignore === p && q.ignoreT > 0) continue;
        var range = CFG.PLAYER.CATCH_RANGE * (p.role === 'keeper' ? 1.5 : 1);
        /* The intended receiver of a pass reaches a touch further. */
        if (q.intendedReceiver === p) range *= 1.25;
        var d = distPointSeg(p.x, p.y, p.z, prev.x, prev.y, prev.z, q.x, q.y, q.z);
        if (d <= range && d < bestD) { bestD = d; best = p; }
      }
      if (best) {
        var wasPass = q.lastPasser && q.lastPasser.team === best.team;
        this.giveQuaffle(best, wasPass ? 'catch-pass' : 'loose');
        q.intendedReceiver = null;
        this.fx('catch', best.x, best.y, best.z, { life: 0.35 });
      }
    }
    void dt;
  };

  /* ---- Bludgers: knocking players about ----------------------------- */
  World.prototype.resolveBludger = function (b, prev) {
    for (var i = 0; i < this.players.length; i++) {
      var p = this.players[i];
      if (p.isStunned()) continue;
      var d = distPointSeg(p.x, p.y, p.z, prev.x, prev.y, prev.z, b.x, b.y, b.z);
      if (d > CFG.PLAYER.RADIUS + CFG.BLUDGER.RADIUS + CFG.BLUDGER.HIT_RANGE) continue;
      if (b.cooldown > 0) continue;

      var speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
      if (speed < CFG.BLUDGER.MIN_HIT_SPEED) {
        /* Too slow to hurt — it just bounces off. */
        var bn = U.norm2(b.x - p.x, b.y - p.y);
        b.vx = bn.x * 180; b.vy = bn.y * 180;
        b.cooldown = 0.6;
        continue;
      }

      /* Beaters are used to taking a knock. */
      if (p.role === 'beater' && speed < 380 && this.rng.chance(0.55)) continue;

      var severity = U.clamp(speed / 560, 0.4, 1.25);
      p.knock(b.vx, b.vy, U.clamp(speed * 0.35, 90, 260), severity);
      b.cooldown = CFG.BLUDGER.COOLDOWN;
      b.batted = 0;
      b.victim = null;
      /* Bounce off. */
      var n = U.norm2(b.x - p.x, b.y - p.y);
      b.vx = n.x * speed * 0.45;
      b.vy = n.y * speed * 0.45;
      b.vz *= -0.3;

      var dropped = false;
      if (this.quaffle.holder === p && speed >= CFG.BLUDGER.DROP_SPEED) {
        var q = this.quaffle;
        q.holder = null;
        q.vx = p.vx * 0.5 + this.rng.range(-120, 120);
        q.vy = p.vy * 0.5 + this.rng.range(-120, 120);
        q.vz = 40;
        q.ignore = p;
        q.ignoreT = 0.5;
        dropped = true;
      }

      this.stats.knocks[b.batTeam >= 0 ? b.batTeam : (1 - p.team)]++;
      b.batTeam = -1;
      this.fx('hit', p.x, p.y, p.z, { life: 0.5 });
      this.emit('bludgerHit', {
        victim: p.name, team: p.team, dropped: dropped,
        text: p.name + (severity > 0.8 ? ' is smashed' : ' is clipped') + ' by a Bludger' +
              (dropped ? ' and loses the Quaffle!' : '!'),
        tone: 'hit'
      });
      return;
    }
  };

  /* ---- Snitch: automatic catch when a seeker reaches it -------------- */
  World.prototype.resolveSnitch = function () {
    var s = this.snitch;
    if (!s.active || !s.visible || s.caughtBy) return;
    for (var i = 0; i < this.players.length; i++) {
      var p = this.players[i];
      if (p.role !== 'seeker' || p.isStunned()) continue;
      if (U.dist3(p, s) <= CFG.SNITCH.CATCH_RANGE) { this.catchSnitch(p); return; }
    }
  };

  /* ---- Bots contesting the carrier ---------------------------------- */
  World.prototype.botChallenges = function (dt) {
    var q = this.quaffle;
    var carrier = q.holder;
    for (var i = 0; i < this.players.length; i++) {
      var p = this.players[i];
      if (p.isHuman || p.isStunned() || p.tackleCd > 0) continue;
      if (p.role === 'seeker') continue;

      if (carrier && carrier.team !== p.team && U.dist3(p, carrier) <= CFG.PLAYER.TACKLE_RANGE) {
        if (this.rng.chance(this.diffOf(p).aggression * dt * 4.8)) this.tryTackle(p);
        continue;
      }
      /* Rare mistimed challenge — this is where bot fouls come from.
       * Tuned for roughly one or two penalties in a full match. */
      if (p.role !== 'chaser' && p.role !== 'beater') continue;
      var victim = AI.helpers.nearestOf(this.teams[1 - p.team].players, p.x, p.y, p.z,
        function (o) { return !o.isStunned(); });
      if (victim && U.dist3(p, victim) <= CFG.PLAYER.TACKLE_RANGE) {
        if (this.rng.chance(0.055 * this.diffOf(p).aggression * dt)) {
          p.tackleCd = CFG.PLAYER.TACKLE_COOLDOWN;
          this.callFoul(p, victim, this.rng.chance(0.5) ? 'Blatching' : 'Cobbing');
          return;
        }
      }
    }
  };

  /* ---- Convenience for UI ------------------------------------------- */
  World.prototype.scoreLine = function () {
    return this.teams[0].score + ' – ' + this.teams[1].score;
  };
  World.prototype.timeLeft = function () {
    return this.timeLimit > 0 ? Math.max(0, this.timeLimit - this.time) : this.time;
  };
  World.prototype.topScorers = function (team) {
    return this.teams[team].players.slice().sort(function (a, b) {
      return (b.stats.goals * 3 + b.stats.assists * 2 + b.stats.saves + b.stats.catches * 5) -
             (a.stats.goals * 3 + a.stats.assists * 2 + a.stats.saves + a.stats.catches * 5);
    });
  };

  Q.World = World;
  Q.distPointSeg = distPointSeg;
  if (typeof module !== 'undefined' && module.exports) module.exports = { World: World };
})(typeof globalThis !== 'undefined' ? globalThis : this);
