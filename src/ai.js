/* ============================================================================
 * ai.js — Role-specific bot brains for chasers, beaters, keepers and seekers,
 * plus the autonomous flight logic for bludgers and the snitch.
 *
 * Every brain follows the same shape:
 *   1. Gated re-evaluation of MODE (throttled by the difficulty's reaction time)
 *   2. Continuous per-frame steering toward the mode's target
 *   3. A drive() call that turns "where I want to be" into thrust
 * ==========================================================================*/
(function (root) {
  'use strict';
  var Q = (root.Q = root.Q || {});
  var CFG = Q.CFG, U = Q.U;

  var AI = {};

  /* ===================================================================
   * Shared spatial helpers
   * =================================================================*/

  /* The hoop set a team is attacking (i.e. the opponent's goal). */
  function attackHoops(world, team) { return world.hoops[1 - team]; }
  function defendHoops(world, team) { return world.hoops[team]; }
  function attackX(world, team) { return attackHoops(world, team)[1].x; }
  function defendX(world, team) { return defendHoops(world, team)[1].x; }
  /* +1 if this team attacks toward increasing x. */
  function attackDir(team) { return team === 0 ? 1 : -1; }

  function teammates(world, p) { return world.teams[p.team].players; }
  function opponents(world, p) { return world.teams[1 - p.team].players; }

  function nearestOf(list, x, y, z, filter) {
    var best = null, bestD = Infinity;
    for (var i = 0; i < list.length; i++) {
      var o = list[i];
      if (filter && !filter(o)) continue;
      var dx = o.x - x, dy = o.y - y, dz = (o.z || 0) - z;
      var d = dx * dx + dy * dy + dz * dz;
      if (d < bestD) { bestD = d; best = o; }
    }
    return best;
  }

  /* Steering push away from incoming bludgers and, optionally, crowding. */
  function avoidance(world, p, opts) {
    opts = opts || {};
    var ax = 0, ay = 0, az = 0;

    for (var i = 0; i < world.bludgers.length; i++) {
      var b = world.bludgers[i];
      var dx = p.x - b.x, dy = p.y - b.y, dz = p.z - b.z;
      var d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      var danger = 150;
      /* A bludger already flying at us is scarier than an idle one. */
      var closing = (b.vx * -dx + b.vy * -dy) / Math.max(1, d);
      if (closing > 60) danger = 310;
      if (d < danger && d > 1) {
        var w = (1 - d / danger);
        w = w * w * 2.6;
        ax += (dx / d) * w;
        ay += (dy / d) * w;
        az += (dz / d) * w * 0.8;
      }
    }

    if (opts.spread) {
      var mates = teammates(world, p);
      for (var j = 0; j < mates.length; j++) {
        var m = mates[j];
        if (m === p) continue;
        var mx = p.x - m.x, my = p.y - m.y;
        var md = Math.sqrt(mx * mx + my * my);
        if (md < 130 && md > 1) {
          var mw = (1 - md / 130) * 0.85;
          ax += (mx / md) * mw;
          ay += (my / md) * mw;
        }
      }
    }
    return { x: ax, y: ay, z: az };
  }

  /* Fly toward a world point; returns nothing, drives the player. */
  function seek(world, p, tx, ty, tz, sprint, dt, avoidOpts) {
    var dx = tx - p.x, dy = ty - p.y;
    var av = avoidance(world, p, avoidOpts);
    dx += av.x * 220;
    dy += av.y * 220;

    var dz = (tz - p.z) / 45 + av.z * 0.8;
    var dist = Math.sqrt(dx * dx + dy * dy);

    /* Ease off the throttle when nearly there so bots don't jitter. */
    var arrive = dist < 60 ? dist / 60 : 1;
    p.drive(dx * arrive, dy * arrive, dz, sprint && dist > 110, dt);
  }

  /* How exposed a hoop is: bigger is better to shoot at. */
  function hoopOpenness(world, shooter, hoop) {
    var score = 100;
    var opps = opponents(world, shooter);
    var sx = shooter.x, sy = shooter.y, sz = shooter.z;
    var dx = hoop.x - sx, dy = hoop.y - sy, dz = hoop.z - sz;
    var len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1) return -999;
    var nx = dx / len, ny = dy / len, nz = dz / len;

    for (var i = 0; i < opps.length; i++) {
      var o = opps[i];
      if (o.isStunned()) continue;
      var ox = o.x - sx, oy = o.y - sy, oz = o.z - sz;
      var proj = ox * nx + oy * ny + oz * nz;
      if (proj < 10 || proj > len) continue;
      /* Perpendicular distance from the shot line. */
      var px = ox - nx * proj, py = oy - ny * proj, pz = oz - nz * proj;
      var perp = Math.sqrt(px * px + py * py + pz * pz);
      var block = o.role === 'keeper' ? 95 : 62;
      if (perp < block) {
        score -= (1 - perp / block) * (o.role === 'keeper' ? 85 : 45);
      }
    }
    /* Long range shots are worse. */
    score -= Math.max(0, len - 380) * 0.09;
    return score;
  }

  function bestHoop(world, shooter) {
    var hoops = attackHoops(world, shooter.team);
    var best = null, bestS = -Infinity;
    for (var i = 0; i < hoops.length; i++) {
      var s = hoopOpenness(world, shooter, hoops[i]);
      if (s > bestS) { bestS = s; best = hoops[i]; }
    }
    return { hoop: best, score: bestS };
  }

  /* Is this teammate a better option than carrying on myself? */
  function bestPass(world, carrier) {
    var mates = teammates(world, carrier);
    var dir = attackDir(carrier.team);
    var best = null, bestS = -Infinity;

    for (var i = 0; i < mates.length; i++) {
      var m = mates[i];
      if (m === carrier || m.isStunned()) continue;
      if (m.role === 'seeker') continue;
      if (m.role === 'keeper') continue;

      var d = U.dist3(carrier, m);
      if (d < 110 || d > 760) continue;

      var score = 0;
      /* Reward progress up the pitch. */
      score += (m.x - carrier.x) * dir * 0.16;
      /* Reward being open. */
      var marker = nearestOf(opponents(world, carrier), m.x, m.y, m.z, function (o) { return !o.isStunned(); });
      var markD = marker ? U.dist3(m, marker) : 500;
      score += Math.min(markD, 320) * 0.20;
      /* Penalise passes through traffic. */
      var lane = passLaneRisk(world, carrier, m);
      score -= lane * 55;
      /* Beaters are poor receivers. */
      if (m.role === 'beater') score -= 45;
      /* Mild preference for shorter, safer balls. */
      score -= Math.max(0, d - 420) * 0.07;

      if (score > bestS) { bestS = score; best = m; }
    }
    return { target: best, score: bestS };
  }

  /* 0 = clean lane, 1+ = heavily contested. */
  function passLaneRisk(world, from, to) {
    var opps = opponents(world, from);
    var dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    var len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1) return 0;
    var nx = dx / len, ny = dy / len, nz = dz / len;
    var risk = 0;
    for (var i = 0; i < opps.length; i++) {
      var o = opps[i];
      if (o.isStunned()) continue;
      var ox = o.x - from.x, oy = o.y - from.y, oz = o.z - from.z;
      var proj = ox * nx + oy * ny + oz * nz;
      if (proj < 20 || proj > len - 10) continue;
      var px = ox - nx * proj, py = oy - ny * proj, pz = oz - nz * proj;
      var perp = Math.sqrt(px * px + py * py + pz * pz);
      if (perp < 70) risk += (1 - perp / 70);
    }
    return risk;
  }

  /* Perpendicular distance of point `o` from the segment from→to. */
  function passLaneRiskPoint(from, to, o) {
    var dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    var len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1) return 9999;
    var nx = dx / len, ny = dy / len, nz = dz / len;
    var ox = o.x - from.x, oy = o.y - from.y, oz = o.z - from.z;
    var proj = ox * nx + oy * ny + oz * nz;
    if (proj < 10 || proj > len) return 9999;
    var px = ox - nx * proj, py = oy - ny * proj, pz = oz - nz * proj;
    return Math.sqrt(px * px + py * py + pz * pz);
  }

  /* Which of our own hoops is most threatened right now? */
  function threatenedHoop(world, team) {
    var hoops = defendHoops(world, team);
    var q = world.quaffle;
    var ref = q.holder || q;
    var best = hoops[1], bestD = Infinity;
    for (var i = 0; i < hoops.length; i++) {
      var d = U.dist3sq(ref, hoops[i]);
      if (d < bestD) { bestD = d; best = hoops[i]; }
    }
    return best;
  }

  /* Where an in-flight quaffle will cross a goal plane, or null. */
  function goalPlaneIntercept(q, planeX, dirIn) {
    if (q.holder) return null;
    var rel = planeX - q.x;
    if (rel * dirIn <= 0) return null;             // travelling away
    if (Math.abs(q.vx) < 40) return null;
    var t = rel / q.vx;
    if (t <= 0 || t > 2.2) return null;
    return {
      t: t,
      y: q.y + q.vy * t,
      z: q.z + q.vz * t - 0.5 * CFG.QUAFFLE.GRAVITY * t * t
    };
  }

  /* ===================================================================
   * CHASER
   * =================================================================*/
  function chaserBrain(world, p, dt) {
    var q = world.quaffle, d = world.diffOf(p), br = p.brain;

    if (p.reactT <= 0) {
      p.reactT = d.reaction * world.rng.range(0.7, 1.4);
      br.mode = decideChaserMode(world, p);
    }

    switch (br.mode) {
      case 'carry': chaserCarry(world, p, dt); break;
      case 'chase': chaserChase(world, p, dt); break;
      case 'support': chaserSupport(world, p, dt); break;
      default: chaserDefend(world, p, dt); break;
    }
    void q;
  }

  function decideChaserMode(world, p) {
    var q = world.quaffle;
    if (q.holder === p) return 'carry';
    if (!q.holder) {
      /* Am I my team's best claimant? */
      var mine = teammates(world, p);
      var myD = U.dist3(p, q);
      var better = 0;
      for (var i = 0; i < mine.length; i++) {
        var m = mine[i];
        if (m === p || m.isStunned() || m.role === 'keeper' || m.role === 'seeker') continue;
        if (U.dist3(m, q) < myD) better++;
      }
      /* Two players contest a loose ball; the rest hold shape. But if
       * nobody on the team is closer, go and get it however far it is —
       * otherwise a ball that squirts away sits there untouched. */
      if (better === 0) return 'chase';
      if (better < 2 && myD < 900) return 'chase';
      return q.lastHolder && q.lastHolder.team === p.team ? 'support' : 'defend';
    }
    return q.holder.team === p.team ? 'support' : 'defend';
  }

  function chaserCarry(world, p, dt) {
    var d = world.diffOf(p), br = p.brain;
    var dir = attackDir(p.team);
    var goalX = attackX(world, p.team);
    var pick = bestHoop(world, p);
    var hoop = pick.hoop;
    var goalDist = U.dist3(p, hoop);

    /* --- Shoot? --- */
    var shootRange = 300 + d.accuracy * 260;
    var canShoot = goalDist < shootRange && pick.score > 26 &&
                   (p.x - goalX) * dir < 0;               // must be on the right side
    if (canShoot && br.timer <= 0) {
      var urgency = U.clamp(1 - goalDist / shootRange, 0, 1);
      if (world.rng.chance(0.25 + urgency * 0.6 + (pick.score / 220))) {
        world.shoot(p, hoop);
        br.timer = 0.6;
        return;
      }
    }

    /* --- Pass? --- */
    var pressure = markPressure(world, p);
    var pass = bestPass(world, p);
    if (pass.target && br.timer <= 0) {
      var need = pressure > 0.55 ? 10 : 62;             // under pressure, offload
      if (pass.score > need && world.rng.chance(0.30 + d.accuracy * 0.45)) {
        world.pass(p, pass.target);
        br.timer = 0.45;
        return;
      }
    }
    if (br.timer > 0) br.timer -= dt;

    /* --- Otherwise: drive at goal through the emptiest channel. --- */
    var lane = openLaneY(world, p);
    var tx = p.x + dir * 320;
    var ty = U.lerp(p.y, lane, 0.6);
    var tz = U.lerp(p.z, hoop.z, 0.35);

    /* Steer around the closest defender. */
    var marker = nearestOf(opponents(world, p), p.x, p.y, p.z, function (o) {
      return !o.isStunned() && o.role !== 'keeper';
    });
    if (marker) {
      var md = U.dist3(p, marker);
      if (md < 170) {
        var side = U.sign(p.y - marker.y) || (world.rng.chance(0.5) ? 1 : -1);
        ty += side * (170 - md) * 1.5;
        tz += U.sign(p.z - marker.z) * 26;
      }
    }
    tx = U.clamp(tx, 160, CFG.PITCH.LENGTH - 160);
    ty = U.clamp(ty, 140, CFG.PITCH.WIDTH - 140);
    seek(world, p, tx, ty, tz, p.stamina > 35, dt, { spread: false });
  }

  /* How closely am I being marked? 0..1 */
  function markPressure(world, p) {
    var o = nearestOf(opponents(world, p), p.x, p.y, p.z, function (x) { return !x.isStunned(); });
    if (!o) return 0;
    var d = U.dist3(p, o);
    return U.clamp(1 - d / 170, 0, 1);
  }

  /* Pick the least crowded lateral channel ahead of the carrier. */
  function openLaneY(world, p) {
    var opps = opponents(world, p);
    var dir = attackDir(p.team);
    var best = CFG.PITCH.CENTER_Y, bestScore = -Infinity;
    for (var i = 0; i < 5; i++) {
      var y = 260 + (CFG.PITCH.WIDTH - 520) * (i / 4);
      var score = -Math.abs(y - p.y) * 0.25;
      for (var j = 0; j < opps.length; j++) {
        var o = opps[j];
        if (o.isStunned()) continue;
        if ((o.x - p.x) * dir < -40) continue;         // behind me, ignore
        var dy = Math.abs(o.y - y), dx = Math.abs(o.x - p.x);
        if (dx < 420) score -= Math.max(0, 200 - dy) * 0.45;
      }
      if (score > bestScore) { bestScore = score; best = y; }
    }
    return best;
  }

  function chaserChase(world, p, dt) {
    var q = world.quaffle;
    var lead = U.intercept(p, q, CFG.PLAYER.MAX_SPEED * p.spdMul * 1.15);
    seek(world, p, lead.x, lead.y, lead.z, true, dt, { spread: false });
  }

  function chaserSupport(world, p, dt) {
    var q = world.quaffle;
    var carrier = q.holder || q.lastHolder;
    var dir = attackDir(p.team);
    var goalX = attackX(world, p.team);

    var baseY = [0.28, 0.5, 0.72][p.slot % 3] * CFG.PITCH.WIDTH;
    var ahead = carrier ? carrier.x + dir * 250 : CFG.PITCH.CENTER_X;
    /* Don't run offside of the play; stay useful. */
    var tx = U.clamp(ahead, Math.min(goalX - dir * 520, goalX), Math.max(goalX - dir * 520, goalX));
    var ty = U.lerp(baseY, carrier ? carrier.y : CFG.PITCH.CENTER_Y, 0.28);

    /* Drift into space away from the nearest defender. */
    var marker = nearestOf(opponents(world, p), p.x, p.y, p.z, function (o) {
      return !o.isStunned() && o.role === 'chaser';
    });
    if (marker && U.dist3(p, marker) < 150) {
      ty += U.sign(p.y - marker.y) * 130;
    }
    ty = U.clamp(ty, 170, CFG.PITCH.WIDTH - 170);
    var tz = 70 + Math.sin(world.time * 0.5 + p.id) * 22;
    seek(world, p, tx, ty, tz, false, dt, { spread: true });
  }

  function chaserDefend(world, p, dt) {
    var q = world.quaffle, d = world.diffOf(p);
    var carrier = q.holder;
    var dirHome = -attackDir(p.team);
    var homeX = defendX(world, p.team);

    /* Closest defender to the carrier presses; the others cover. */
    if (carrier) {
      var mates = teammates(world, p);
      var myD = U.dist3(p, carrier), closer = 0;
      for (var i = 0; i < mates.length; i++) {
        var m = mates[i];
        if (m === p || m.role !== 'chaser' || m.isStunned()) continue;
        if (U.dist3(m, carrier) < myD) closer++;
      }

      if (closer === 0 && d.aggression > 0.35) {
        /* Press: cut off the angle to goal rather than chasing the body. */
        var hoop = threatenedHoop(world, p.team);
        var lead = U.intercept(p, carrier, CFG.PLAYER.SPRINT_SPEED * p.spdMul);
        var cx = U.lerp(lead.x, hoop.x, 0.16);
        var cy = U.lerp(lead.y, hoop.y, 0.16);
        seek(world, p, cx, cy, lead.z, true, dt, { spread: false });
        return;
      }
      /* Cover: mark a dangerous receiver. */
      var opps = opponents(world, p);
      var mark = null, bestS = -Infinity;
      for (var j = 0; j < opps.length; j++) {
        var o = opps[j];
        if (o === carrier || o.role !== 'chaser' || o.isStunned()) continue;
        var s = -U.dist3(p, o) * 0.5 + (o.x - homeX) * dirHome * -0.3;
        /* Don't double up on someone a team-mate already has. */
        for (var k = 0; k < mates.length; k++) {
          if (mates[k] !== p && mates[k].brain.markId === o.id) s -= 260;
        }
        if (s > bestS) { bestS = s; mark = o; }
      }
      if (mark) {
        p.brain.markId = mark.id;
        var gx = homeX, gy = threatenedHoop(world, p.team).y;
        /* Sit goal-side of my man. */
        var t = 0.30;
        seek(world, p,
          U.lerp(mark.x, gx, t), U.lerp(mark.y, gy, t), mark.z + 6,
          U.dist3(p, mark) > 200, dt, { spread: true });
        return;
      }
    }

    /* No carrier: hold a defensive shape in our own half. */
    p.brain.markId = -1;
    var slotY = [0.30, 0.5, 0.70][p.slot % 3] * CFG.PITCH.WIDTH;
    var restX = homeX + -dirHome * 620;
    seek(world, p, restX, slotY, 78, false, dt, { spread: true });
  }

  /* ===================================================================
   * KEEPER
   * =================================================================*/
  function keeperBrain(world, p, dt) {
    var q = world.quaffle, d = world.diffOf(p), br = p.brain;
    var hoops = defendHoops(world, p.team);
    var mid = hoops[1];
    var dirIn = attackDir(1 - p.team);   // direction shots come from

    /* If the keeper has the quaffle, clear it up the pitch fast. */
    if (q.holder === p) {
      var pass = bestPass(world, p);
      if (pass.target && pass.score > -30) { world.pass(p, pass.target); return; }
      seek(world, p, mid.x - dirIn * 220, p.y, 85, false, dt);
      return;
    }

    /* Shot incoming: read it and dive — but not before they've seen it.
     * The reaction delay is what makes a hard, early shot beat a keeper.
     * While still reading, they keep shadowing rather than freezing. */
    var hit = goalPlaneIntercept(q, mid.x, dirIn);
    if (hit && hit.t < 1.6) {
      if (br.readShot !== q.shotAt) {
        br.readShot = q.shotAt;
        /* Keepers are specialists: they read a shot faster than a
         * field player reads the run of play. */
        br.readDelay = d.reaction * 0.5 * world.rng.range(0.7, 1.4);
        /* One fixed error per shot, so a keeper commits to a guess
         * instead of homing in perfectly as the ball closes. */
        br.readErrY = world.rng.spread() * (1 - d.keeperSkill) * 120;
        br.readErrZ = world.rng.spread() * (1 - d.keeperSkill) * 70;
      }
      br.readDelay -= dt;
      if (br.readDelay <= 0) {
        seek(world, p, mid.x - dirIn * 22, hit.y + br.readErrY, hit.z + br.readErrZ, true, dt);
        return;
      }
      /* else: fall through to normal positioning while they react. */
    }

    /* Loose ball in our area: come and claim it. */
    if (!q.holder && Math.abs(q.x - mid.x) < 470 && q.z < 130) {
      seek(world, p, q.x, q.y, q.z, true, dt);
      return;
    }

    /* Otherwise: guard the whole goal, not one hoop.
     * Camping the most-threatened hoop looks decisive but is terrible
     * keeping — the chasers simply shoot at one of the other two. Sitting
     * near the centre keeps all three within a dive. */
    var threat = q.holder || q;
    var target = threatenedHoop(world, p.team);
    var bias = 0.42;                       // how far to lean toward the danger
    var ang = Math.atan2(threat.y - mid.y, threat.x - mid.x);
    var standOff = 45 + U.clamp(U.dist(threat.x, threat.y, mid.x, mid.y) * 0.04, 0, 45);

    var tx = mid.x + Math.cos(ang) * standOff;
    var ty = U.lerp(mid.y, target.y, bias) + Math.sin(ang) * standOff * 0.5;
    /* Never stray far from the goal line. */
    tx = U.clamp(tx, Math.min(mid.x, mid.x - dirIn * 165), Math.max(mid.x, mid.x - dirIn * 165));
    ty = U.clamp(ty, mid.y - 190, mid.y + 190);
    var tz = U.lerp(U.lerp(mid.z, target.z, bias), U.clamp(threat.z, 50, 128), 0.34);
    seek(world, p, tx, ty, tz, U.dist(p.x, p.y, tx, ty) > 130, dt);
  }

  /* ===================================================================
   * BEATER
   * =================================================================*/
  function beaterBrain(world, p, dt) {
    /* Defensive priority: a bludger bearing down on our quaffle carrier. */
    var q = world.quaffle;
    var protect = (q.holder && q.holder.team === p.team) ? q.holder : null;

    var target = null, bestScore = -Infinity;
    for (var i = 0; i < world.bludgers.length; i++) {
      var b = world.bludgers[i];
      var score = -U.dist3(p, b) * 0.5;
      if (protect && b.victim === protect) score += 320;
      if (b.victim && b.victim.team === p.team) score += 150;
      /* Don't have both beaters chase the same ball. */
      var mates = teammates(world, p);
      for (var j = 0; j < mates.length; j++) {
        if (mates[j] !== p && mates[j].role === 'beater' && mates[j].brain.markId === b.id) score -= 240;
      }
      if (score > bestScore) { bestScore = score; target = b; }
    }

    /* A bludger that is a long way off, or one nobody needs dealing with,
     * isn't worth abandoning your post for. Escort the play instead —
     * beaters who permanently orbit the bludgers turn the match into a
     * stun-fest and leave the pitch shapeless. */
    var chaseWorth = target && (
      U.dist3(p, target) < 430 ||
      (target.victim && target.victim.team === p.team)
    );
    if (!target || !chaseWorth) {
      escortPlay(world, p, dt);
      p.brain.markId = -1;
      return;
    }
    p.brain.markId = target.id;

    var dist = U.dist3(p, target);
    var v = pickBatVictim(world, p);

    /* In range, loaded, and holding a shot worth taking: swing.
     * Beaters who flail at anything in reach make the match a stun-fest,
     * so a swing needs a reachable victim roughly down-range. */
    if (dist < CFG.BLUDGER.BAT_RANGE && p.batCd <= 0 && v) {
      var vd = U.dist3(target, v);
      if (vd < CFG.BLUDGER.BAT_MAX_DIST) {
        /* Don't swing straight through a team-mate. */
        var friendlyFire = false;
        var mates = teammates(world, p);
        for (var f = 0; f < mates.length; f++) {
          if (mates[f] === p) continue;
          if (passLaneRiskPoint(target, v, mates[f]) < 55) { friendlyFire = true; break; }
        }
        if (!friendlyFire) { world.batBludger(p, target, v); return; }
      }
    }

    /* Approach the bludger from the side that lines up the best strike. */
    var lead = U.intercept(p, target, CFG.PLAYER.SPRINT_SPEED * p.spdMul);
    var apx = lead.x, apy = lead.y, apz = lead.z;
    if (v) {
      var ang = Math.atan2(lead.y - v.y, lead.x - v.x);
      var off = 44;
      apx = lead.x + Math.cos(ang) * off;
      apy = lead.y + Math.sin(ang) * off;
      apz = lead.z + U.sign(lead.z - v.z) * 10;
    }
    seek(world, p, apx, apy, apz, dist > 90, dt);
  }

  /* Beater holding station: flank the ball, ready to intervene. */
  function escortPlay(world, p, dt) {
    var q = world.quaffle;
    var ref = q.holder || q;
    var dir = attackDir(p.team);
    var side = p.slot === 0 ? -1 : 1;
    /* Sit just behind the ball on your wing, where a bludger will come. */
    var tx = U.clamp(ref.x - dir * 130, 220, CFG.PITCH.LENGTH - 220);
    var ty = U.clamp(ref.y + side * 240, 200, CFG.PITCH.WIDTH - 200);
    var tz = U.clamp(ref.z + 12, 45, 130);
    seek(world, p, tx, ty, tz, U.dist(p.x, p.y, tx, ty) > 260, dt, { spread: true });
  }

  function pickBatVictim(world, p) {
    var q = world.quaffle, s = world.snitch;
    var opps = opponents(world, p);
    var best = null, bestScore = -Infinity;
    for (var i = 0; i < opps.length; i++) {
      var o = opps[i];
      if (o.isStunned()) continue;
      var dist = U.dist3(p, o);
      var score = -dist * 0.25;
      if (q.holder === o) score += 420;                       // the carrier, always
      if (s.active && o.role === 'seeker') {
        var sd = U.dist3(o, s);
        if (sd < 400) score += 300 - sd * 0.4;                // stop the catch
      }
      if (o.role === 'keeper') score -= 150;
      if (dist > CFG.BLUDGER.BAT_MAX_DIST) score -= 600;      // out of realistic range
      if (score > bestScore) { bestScore = score; best = o; }
    }
    return best;
  }

  /* ===================================================================
   * SEEKER
   * =================================================================*/
  function seekerBrain(world, p, dt) {
    var s = world.snitch, d = world.diffOf(p);
    var skill = d.seekerSkill;

    if (!s.active) {
      /* Patrol high and wide, scanning. Stay out of the chasers' way. */
      p.brain.wander += dt * 0.32;
      var rx = CFG.PITCH.CENTER_X + Math.cos(p.brain.wander) * 520;
      var ry = CFG.PITCH.CENTER_Y + Math.sin(p.brain.wander * 1.31) * 420;
      seek(world, p, rx, ry, 118 + Math.sin(p.brain.wander * 2) * 20, false, dt);
      return;
    }

    var rival = nearestOf(opponents(world, p), s.x, s.y, s.z, function (o) { return o.role === 'seeker'; });
    var myD = U.dist3(p, s);
    var rivalD = rival ? U.dist3(rival, s) : 9999;

    if (!s.visible) {
      /* Snitch has vanished: circle its last known area, or shadow the rival. */
      var gx, gy, gz;
      if (rival && skill > 0.6 && rivalD < 500) {
        gx = rival.x; gy = rival.y; gz = rival.z;
      } else {
        p.brain.wander += dt * 0.6;
        gx = s.x + Math.cos(p.brain.wander) * 260;
        gy = s.y + Math.sin(p.brain.wander) * 260;
        gz = 110;
      }
      seek(world, p, gx, gy, gz, true, dt);
      return;
    }

    /* Visible: intercept. Skill sets how far ahead they read the flight. */
    var lead = U.intercept(p, s, CFG.PLAYER.SPRINT_SPEED * p.spdMul);
    var readT = lead.t * skill;
    var tx = s.x + s.vx * readT;
    var ty = s.y + s.vy * readT;
    var tz = s.z + s.vz * readT;

    /* Weaker seekers wobble off the line. */
    var noise = (1 - skill) * 90;
    p.brain.wander += dt * 3;
    tx += Math.cos(p.brain.wander) * noise;
    ty += Math.sin(p.brain.wander * 1.7) * noise;

    /* If clearly beaten to it, body-block the rival instead. */
    if (rival && rivalD < myD - 130 && rivalD < 260 && skill > 0.5 && world.rng.chance(0.7)) {
      var bx = U.lerp(rival.x, s.x, 0.5), by = U.lerp(rival.y, s.y, 0.5), bz = U.lerp(rival.z, s.z, 0.5);
      seek(world, p, bx, by, bz, true, dt);
      return;
    }

    seek(world, p, tx, ty, tz, true, dt);

    /* Close enough to lunge. */
    if (myD < CFG.SNITCH.CATCH_RANGE * 2.1 && world.rng.chance(0.4 + skill * 0.6)) {
      world.trySnitchCatch(p);
    }
  }

  /* ===================================================================
   * Public: per-player dispatch
   * =================================================================*/
  AI.updatePlayer = function (world, p, dt) {
    if (p.isStunned()) { p.drive(0, 0, 0, false, dt); return; }

    /* Restricted phases (kick-off, penalties) override normal roles. */
    if (world.phase === 'kickoff' || world.phase === 'goal' || world.phase === 'ended') {
      var home = world.homeSpot(p);
      seek(world, p, home.x, home.y, home.z, false, dt);
      return;
    }
    if (world.phase === 'penalty') {
      penaltyBrain(world, p, dt);
      return;
    }

    switch (p.role) {
      case 'chaser': chaserBrain(world, p, dt); break;
      case 'keeper': keeperBrain(world, p, dt); break;
      case 'beater': beaterBrain(world, p, dt); break;
      case 'seeker': seekerBrain(world, p, dt); break;
    }
  };

  function penaltyBrain(world, p, dt) {
    var pen = world.penalty;
    if (p === pen.shooter) {
      var q = world.quaffle;
      if (q.holder !== p) { seek(world, p, q.x, q.y, q.z, true, dt); return; }
      var pick = bestHoop(world, p);
      var goalDist = U.dist3(p, pick.hoop);
      if (goalDist < 340 || pen.timer > 5.5) {
        world.shoot(p, pick.hoop);
        return;
      }
      var dir = attackDir(p.team);
      seek(world, p, pick.hoop.x - dir * 300, U.lerp(p.y, pick.hoop.y, 0.5), pick.hoop.z, true, dt);
      return;
    }
    if (p === pen.keeper) { keeperBrain(world, p, dt); return; }
    /* Everyone else waits outside the area. */
    var home = world.homeSpot(p);
    seek(world, p, home.x, home.y, home.z, false, dt);
  }

  /* ===================================================================
   * BLUDGER — autonomous, malicious, team-agnostic
   * =================================================================*/
  AI.updateBludger = function (world, b, dt) {
    var B = CFG.BLUDGER;

    if (b.batted > 0) {
      /* Flying free from a beater's strike; just coast. */
      b.integrate(dt);
      return;
    }
    if (b.cooldown > 0) {
      b.vz += Math.sin(world.time * 1.7 + b.id) * 18 * dt;
      b.integrate(dt);
      return;
    }

    if (!b.victim || b.repick <= 0 || b.victim.isStunned()) {
      b.victim = pickVictim(world, b);
      b.repick = B.REPICK_TIME * world.rng.range(0.7, 1.4);
    }

    if (b.victim) {
      var lead = U.intercept(b, b.victim, B.HUNT_SPEED);
      var dx = lead.x - b.x, dy = lead.y - b.y, dz = lead.z - b.z;
      var n = U.norm2(dx, dy);
      b.vx += n.x * B.ACCEL * dt;
      b.vy += n.y * B.ACCEL * dt;
      b.vz += U.clamp(dz * 0.05, -1, 1) * B.ACCEL * 0.6 * dt;
      /* Under its own power it can never outrun a sprinting player. */
      U.capSpeed(b, B.HUNT_SPEED);
      b.vz = U.clamp(b.vz, -B.HUNT_SPEED, B.HUNT_SPEED);
    }
    b.integrate(dt);
  };

  function pickVictim(world, b) {
    var q = world.quaffle, s = world.snitch;
    var best = null, bestScore = -Infinity;
    for (var i = 0; i < world.players.length; i++) {
      var p = world.players[i];
      if (p.isStunned()) continue;
      var d = U.dist3(b, p);
      var score = 600 - d;
      if (q.holder === p) score += 500;
      if (s.active && p.role === 'seeker' && U.dist3(p, s) < 350) score += 380;
      if (p.role === 'beater') score -= 120;
      /* A bludger just batted by a team prefers that team's enemies. */
      if (b.batTeam >= 0 && p.team === b.batTeam) score -= 260;
      if (score > bestScore) { bestScore = score; best = p; }
    }
    return best;
  }

  /* ===================================================================
   * SNITCH — evasive, accelerating, occasionally invisible
   * =================================================================*/
  AI.updateSnitch = function (world, s, dt) {
    if (!s.active) return;
    var S = CFG.SNITCH, PT = CFG.PITCH;
    s.timer += dt;
    s.phaseT -= dt;
    s.wobble += dt;

    if (s.phaseT <= 0) {
      s.visible = !s.visible;
      s.phaseT = s.visible
        ? world.rng.range(S.VANISH_MIN, S.VANISH_MAX)
        : S.HIDDEN_TIME * world.rng.range(0.7, 1.3);
    }

    /* ---- Threat model ------------------------------------------------
     * Only a seeker can actually take it, so only a seeker makes it run.
     * Everyone else it simply slides around without burning its legs.  */
    var nd = Infinity;
    var crowdX = 0, crowdY = 0, crowdZ = 0;
    /* Repulsion from EVERY seeker, not just the closest — otherwise it
     * sprints away from one and straight into their opposite number. */
    var fleeX = 0, fleeY = 0, fleeZ = 0, seekerCount = 0;
    for (var i = 0; i < world.players.length; i++) {
      var p = world.players[i];
      var d = U.dist3(s, p);
      if (p.role === 'seeker') {
        if (d < nd) nd = d;
        if (d < S.FLEE_RADIUS * 1.5 && d > 1) {
          /* Inverse-square-ish: a seeker on your tail dominates the sum. */
          var fw = Math.pow(1 - Math.min(1, d / (S.FLEE_RADIUS * 1.5)), 2) + 0.05;
          fleeX += (s.x - p.x) / d * fw;
          fleeY += (s.y - p.y) / d * fw;
          fleeZ += (s.z - p.z) / d * fw;
          seekerCount++;
        }
      } else if (d < 170 && d > 1) {
        var w = (1 - d / 170) * 0.9;
        crowdX += (s.x - p.x) / d * w;
        crowdY += (s.y - p.y) / d * w;
        crowdZ += (s.z - p.z) / d * w;
      }
    }

    /* ---- Discrete jinks: a sharp turn every half-second or so.
     * A continuous sine-wave swerve just cancels its own escape speed;
     * a sudden change of line is what actually beats a pursuer.      ---- */
    if (s.jinkT === undefined) { s.jinkT = 0; s.jinkYaw = 0; s.jinkPitch = 0; s.heading = 0; }
    s.jinkT -= dt;
    if (s.jinkT <= 0) {
      s.jinkT = world.rng.range(0.45, 1.5);
      s.jinkYaw = world.rng.spread() * 1.15;
      s.jinkPitch = world.rng.spread() * 0.55;
    }

    /* ---- Desired heading ---- */
    var dx, dy, dz;
    var threatened = seekerCount > 0 && nd < S.FLEE_RADIUS;
    if (threatened) {
      var fm = Math.sqrt(fleeX * fleeX + fleeY * fleeY + fleeZ * fleeZ) || 1;
      var fx = fleeX / fm, fy = fleeY / fm, fz = fleeZ / fm;
      /* Rotate the escape line by the current jink. */
      var ca = Math.cos(s.jinkYaw), sa = Math.sin(s.jinkYaw);
      dx = fx * ca - fy * sa;
      dy = fx * sa + fy * ca;
      dz = fz + s.jinkPitch;
    } else {
      /* Unbothered: a slow, meandering cruise. */
      s.heading += (world.rng.spread() * 0.9 + Math.sin(s.timer * 0.31) * 0.5) * dt;
      dx = Math.cos(s.heading);
      dy = Math.sin(s.heading);
      dz = Math.sin(s.timer * 0.44) * 0.35;
    }

    /* Slide clear of any other players in the way. */
    dx += crowdX; dy += crowdY; dz += crowdZ * 0.6;

    /* ---- Wall & ceiling repulsion. Cornering it is how you catch it. --- */
    var edge = 260, wallW = 2.6;
    if (s.x < edge) dx += (1 - s.x / edge) * wallW;
    if (s.x > PT.LENGTH - edge) dx -= (1 - (PT.LENGTH - s.x) / edge) * wallW;
    if (s.y < edge) dy += (1 - s.y / edge) * wallW;
    if (s.y > PT.WIDTH - edge) dy -= (1 - (PT.WIDTH - s.y) / edge) * wallW;
    if (s.z < 55) dz += (55 - s.z) / 40;
    if (s.z > PT.CEILING - 20) dz -= (s.z - (PT.CEILING - 20)) / 30;

    /* Light jitter so its line is never perfectly readable. */
    dx += world.rng.spread() * 0.18;
    dy += world.rng.spread() * 0.18;
    dz += world.rng.spread() * 0.10;

    var m = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    dx /= m; dy /= m; dz /= m;

    /* ---- Speed: bolt instantly, settle slowly. ---- */
    if (s.speedCap === undefined) s.speedCap = S.DRIFT_SPEED;
    var want = s.desiredSpeed(nd);
    if (s.alertT > 0) { s.alertT -= dt; want = Math.max(want, s.topSpeed() * 0.92); }
    s.speedCap = U.damp(s.speedCap, want, want > s.speedCap ? 12 : 0.8, dt);

    /* Steer the velocity toward the target vector. Turning costs speed,
     * which is exactly what gives a well-positioned seeker their chance. */
    var turn = threatened ? 7.5 : 2.5;
    s.vx = U.damp(s.vx, dx * s.speedCap, turn, dt);
    s.vy = U.damp(s.vy, dy * s.speedCap, turn, dt);
    s.vz = U.damp(s.vz, dz * s.speedCap * 0.7, turn, dt);

    var sp = Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz);
    if (sp > s.speedCap) { var k = s.speedCap / sp; s.vx *= k; s.vy *= k; s.vz *= k; }

    s.integrate(dt);
  };

  /* Exported for tests + reuse by the HUD. */
  AI.helpers = {
    attackHoops: attackHoops, defendHoops: defendHoops, attackX: attackX,
    defendX: defendX, attackDir: attackDir, nearestOf: nearestOf,
    bestHoop: bestHoop, bestPass: bestPass, hoopOpenness: hoopOpenness,
    goalPlaneIntercept: goalPlaneIntercept, threatenedHoop: threatenedHoop,
    markPressure: markPressure, passLaneRisk: passLaneRisk
  };

  Q.AI = AI;
  if (typeof module !== 'undefined' && module.exports) module.exports = AI;
})(typeof globalThis !== 'undefined' ? globalThis : this);
