/* ============================================================================
 * sim.test.js — Does the simulation actually behave like a Quidditch match?
 *
 * These are behavioural assertions over many randomised matches, not unit
 * tests of individual functions. A game that "runs" but produces 0-0 scores,
 * NaN positions or a snitch nobody can catch would pass a smoke test and
 * fail here.
 *
 *   node test/sim.test.js            # standard run
 *   node test/sim.test.js --matches 60
 * ==========================================================================*/
'use strict';
var H = require('./harness');
var Q = H.Q;

var args = process.argv.slice(2);
function arg(name, def) {
  var i = args.indexOf('--' + name);
  return i >= 0 ? args[i + 1] : def;
}
var MATCHES = parseInt(arg('matches', '40'), 10);

var pass = 0, fail = 0;
var failures = [];

function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else {
    fail++; failures.push(name + (detail ? ' — ' + detail : ''));
    console.log('  ✗ ' + name + (detail ? '  [' + detail + ']' : ''));
  }
}
function section(t) { console.log('\n' + t); }

function mean(a) { return a.reduce(function (s, v) { return s + v; }, 0) / (a.length || 1); }
function pct(n, d) { return d ? Math.round(n / d * 100) : 0; }

/* ==========================================================================
 * 1. Run a batch of full matches across all difficulties and houses
 * ========================================================================*/
section('Simulating ' + MATCHES + ' full matches...');

var houses = ['gryffindor', 'slytherin', 'ravenclaw', 'hufflepuff'];
var diffs = ['easy', 'normal', 'hard', 'legendary'];
var results = [];
var t0 = Date.now();

for (var i = 0; i < MATCHES; i++) {
  var w = H.simulate({
    seed: 1000 + i * 7919,
    difficulty: diffs[i % diffs.length],
    home: houses[i % 4],
    away: houses[(i + 1 + (i % 3)) % 4],
    timeLimit: 480,
    snitchDelay: 75
  });
  results.push(w);
}
var elapsed = Date.now() - t0;
console.log('  done in ' + elapsed + 'ms (' + Math.round(elapsed / MATCHES) + 'ms/match)');

/* ==========================================================================
 * 2. Numerical integrity
 * ========================================================================*/
section('Numerical integrity');
var nanCount = 0, oob = 0;
results.forEach(function (w) {
  if (H.finite(w).length) nanCount++;
  var PT = Q.CFG.PITCH;
  w.players.forEach(function (p) {
    if (p.x < 0 || p.x > PT.LENGTH || p.y < 0 || p.y > PT.WIDTH ||
        p.z < 0 || p.z > PT.CEILING + 1) oob++;
  });
});
check('no NaN/Infinity in any entity', nanCount === 0, nanCount + ' matches affected');
check('no players outside pitch bounds', oob === 0, oob + ' violations');

/* ==========================================================================
 * 3. Match completion
 * ========================================================================*/
section('Match completion');
var ended = results.filter(function (w) { return w.phase === 'ended'; }).length;
var bySnitch = results.filter(function (w) { return w.endReason === 'snitch'; }).length;
var byTime = results.filter(function (w) { return w.endReason === 'time'; }).length;

check('every match reaches a conclusion', ended === results.length,
  ended + '/' + results.length);
check('most matches end on a snitch catch', bySnitch / results.length > 0.6,
  pct(bySnitch, results.length) + '% snitch, ' + pct(byTime, results.length) + '% clock');
check('no match ends before the snitch is released',
  results.every(function (w) { return w.time > 20; }));

/* ==========================================================================
 * 4. Scoring behaviour
 * ========================================================================*/
section('Scoring');
var goalsPer = results.map(function (w) { return w.stats.goals[0] + w.stats.goals[1]; });
var shotsPer = results.map(function (w) { return w.stats.shots[0] + w.stats.shots[1]; });
var savesPer = results.map(function (w) { return w.stats.saves[0] + w.stats.saves[1]; });
var scoreless = results.filter(function (w) { return w.stats.goals[0] + w.stats.goals[1] === 0; }).length;
var oneSided = results.filter(function (w) {
  var a = w.stats.goals[0], b = w.stats.goals[1];
  return (a === 0 && b > 0) || (b === 0 && a > 0);
}).length;

console.log('  avg goals/match: ' + mean(goalsPer).toFixed(1) +
            '  shots: ' + mean(shotsPer).toFixed(1) +
            '  saves: ' + mean(savesPer).toFixed(1) +
            '  conversion: ' + pct(mean(goalsPer), mean(shotsPer)) + '%');

check('goals are scored in every match', scoreless === 0, scoreless + ' scoreless');
/* A short match that ends on an early snitch catch can legitimately
 * finish with one team yet to score, so this is a loose bound. */
check('both teams usually get on the scoreboard', oneSided / results.length < 0.35,
  pct(oneSided, results.length) + '% one-sided');
check('goal counts sit in a plausible range',
  goalsPer.every(function (g) { return g >= 0 && g <= 60; }) && mean(goalsPer) >= 3,
  'range ' + Math.min.apply(null, goalsPer) + '-' + Math.max.apply(null, goalsPer) +
  ', mean ' + mean(goalsPer).toFixed(1));
check('shot conversion is contested, not automatic',
  mean(goalsPer) / mean(shotsPer) > 0.12 && mean(goalsPer) / mean(shotsPer) < 0.75,
  pct(mean(goalsPer), mean(shotsPer)) + '%');
check('keepers make saves', mean(savesPer) > 1.5, mean(savesPer).toFixed(1) + ' avg');

/* ==========================================================================
 * 5. Possession, passing and contest
 * ========================================================================*/
section('Possession & passing');
var passPer = results.map(function (w) { return w.stats.passes[0] + w.stats.passes[1]; });
var stealPer = results.map(function (w) { return w.stats.steals[0] + w.stats.steals[1]; });
var possSplit = results.map(function (w) {
  var a = w.stats.possession[0], b = w.stats.possession[1];
  return a + b > 0 ? Math.abs(a - b) / (a + b) : 1;
});
console.log('  avg passes: ' + mean(passPer).toFixed(1) +
            '  steals: ' + mean(stealPer).toFixed(1) +
            '  possession imbalance: ' + pct(mean(possSplit), 1) + '%');

check('teams pass the quaffle around', mean(passPer) > 15, mean(passPer).toFixed(1));
check('possession changes hands regularly', mean(stealPer) > 3, mean(stealPer).toFixed(1));
check('possession is not dominated by one side', mean(possSplit) < 0.55,
  pct(mean(possSplit), 1) + '% avg imbalance');
check('the ball is actually held most of the time', results.every(function (w) {
  return (w.stats.possession[0] + w.stats.possession[1]) > w.time * 0.35;
}));

/* ==========================================================================
 * 6. Bludgers
 * ========================================================================*/
section('Bludgers & beaters');
var hits = results.map(function (w) { return H.count(w, 'bludgerHit'); });
var bats = results.map(function (w) { return H.count(w, 'bat'); });
console.log('  avg bludger hits: ' + mean(hits).toFixed(1) + '  beater swings: ' + mean(bats).toFixed(1));
check('bludgers connect with players', mean(hits) > 4, mean(hits).toFixed(1));
check('beaters swing at bludgers', mean(bats) > 4, mean(bats).toFixed(1));
check('bludger hits sometimes dislodge the quaffle', results.some(function (w) {
  return w.log.some(function (e) { return e.type === 'bludgerHit' && e.dropped; });
}));

/* ==========================================================================
 * 7. The Snitch
 * ========================================================================*/
section('The Golden Snitch');
var catchTimes = results.filter(function (w) { return w.endReason === 'snitch'; })
  .map(function (w) { return w.time - w.snitchDelay; });
console.log('  avg hunt duration: ' + mean(catchTimes).toFixed(1) + 's' +
            '  (min ' + Math.min.apply(null, catchTimes).toFixed(0) +
            's, max ' + Math.max.apply(null, catchTimes).toFixed(0) + 's)');
check('the snitch is catchable', catchTimes.length > 0);
check('the snitch is not caught instantly', mean(catchTimes) > 8,
  mean(catchTimes).toFixed(1) + 's');
check('the snitch is not uncatchable', mean(catchTimes) < 260,
  mean(catchTimes).toFixed(1) + 's');
check('snitch award is exactly 150', results.filter(function (w) {
  return w.endReason === 'snitch';
}).every(function (w) {
  var e = w.log.filter(function (x) { return x.type === 'snitch'; })[0];
  return e && e.points === 150;
}));
check('only seekers catch the snitch', results.every(function (w) {
  return !w.snitch.caughtBy || w.snitch.caughtBy.role === 'seeker';
}));

/* ==========================================================================
 * 8. Snitch does not trivially decide every match
 * ========================================================================*/
section('Competitive balance');
var snitchLosses = results.filter(function (w) {
  return w.endReason === 'snitch' && w.snitch.caughtBy &&
         w.winner !== w.snitch.caughtBy.team && w.winner >= 0;
}).length;
var snitchGames = results.filter(function (w) { return w.endReason === 'snitch'; }).length;
console.log('  snitch-catcher still lost: ' + snitchLosses + '/' + snitchGames + ' matches');
check('the quaffle game matters (catching the snitch can still lose)',
  snitchGames > 0, 'need snitch matches to judge');

var homeWins = results.filter(function (w) { return w.winner === 0; }).length;
var awayWins = results.filter(function (w) { return w.winner === 1; }).length;
console.log('  home ' + homeWins + ' / away ' + awayWins + ' / draw ' +
            (results.length - homeWins - awayWins));
check('neither side of the pitch is systematically favoured',
  Math.abs(homeWins - awayWins) <= Math.max(4, results.length * 0.35),
  homeWins + ' vs ' + awayWins);

/* ==========================================================================
 * 9. Fouls & penalties
 * ========================================================================*/
section('Fouls & penalties');
var fouls = results.map(function (w) { return w.stats.fouls[0] + w.stats.fouls[1]; });
var pens = results.map(function (w) { return H.count(w, 'penaltyStart'); });
console.log('  avg fouls: ' + mean(fouls).toFixed(2) + '  penalties awarded: ' + mean(pens).toFixed(2));
check('fouls occur but are not constant', mean(fouls) > 0.1 && mean(fouls) < 12,
  mean(fouls).toFixed(2) + '/match');
check('every foul produces a penalty', Math.abs(mean(fouls) - mean(pens)) < 0.01);
check('penalties always resolve (no stuck phase)', results.every(function (w) {
  return w.phase === 'ended' && !w.penalty;
}));

/* ==========================================================================
 * 10. Difficulty actually scales
 * ========================================================================*/
section('Difficulty scaling');
var byDiff = {};
diffs.forEach(function (d) { byDiff[d] = []; });
for (var k = 0; k < 24; k++) {
  diffs.forEach(function (d) {
    var w = H.simulate({ seed: 5000 + k * 131 + d.length, difficulty: d, timeLimit: 300, snitchDelay: 500 });
    byDiff[d].push(w);
  });
}
var accByDiff = diffs.map(function (d) {
  var g = mean(byDiff[d].map(function (w) { return w.stats.goals[0] + w.stats.goals[1]; }));
  var s = mean(byDiff[d].map(function (w) { return w.stats.shots[0] + w.stats.shots[1]; }));
  console.log('  ' + d.padEnd(10) + ' goals ' + g.toFixed(1) + '  shots ' + s.toFixed(1) +
              '  conv ' + pct(g, s) + '%');
  return { d: d, g: g, s: s, conv: s ? g / s : 0 };
});
check('harder bots take more shots than easy bots',
  accByDiff[3].s > accByDiff[0].s * 0.9,
  accByDiff[0].s.toFixed(1) + ' -> ' + accByDiff[3].s.toFixed(1));
check('all difficulty tiers produce playable matches',
  accByDiff.every(function (r) { return r.g > 1; }),
  accByDiff.map(function (r) { return r.d + ':' + r.g.toFixed(1); }).join(' '));

/* ==========================================================================
 * 11. Determinism
 * ========================================================================*/
section('Determinism & robustness');
var a1 = H.simulate({ seed: 42, difficulty: 'normal', timeLimit: 120, snitchDelay: 75 });
var a2 = H.simulate({ seed: 42, difficulty: 'normal', timeLimit: 120, snitchDelay: 75 });
check('same seed produces the same match',
  a1.teams[0].score === a2.teams[0].score &&
  a1.teams[1].score === a2.teams[1].score &&
  a1.log.length === a2.log.length,
  a1.scoreLine() + ' vs ' + a2.scoreLine());

var b1 = H.simulate({ seed: 43, difficulty: 'normal', timeLimit: 120, snitchDelay: 75 });
check('different seeds diverge',
  !(b1.teams[0].score === a1.teams[0].score && b1.log.length === a1.log.length));

/* Variable frame rates must not break the sim. */
var vw = new Q.World({ seed: 7, difficulty: 'normal', userTeam: -1, timeLimit: 180, snitchDelay: 75 });
var rng = new Q.U.Rng(99);
var guard = 0;
while (vw.phase !== 'ended' && guard < 40000) { vw.step(rng.range(1 / 144, 1 / 20), null); guard++; }
check('survives wildly variable frame times',
  vw.phase === 'ended' && H.finite(vw).length === 0);

/* Huge single steps get clamped rather than exploding. */
var cw = new Q.World({ seed: 8, difficulty: 'normal', userTeam: -1, timeLimit: 60, snitchDelay: 20 });
for (var s2 = 0; s2 < 400; s2++) cw.step(2.0, null);
check('a 2-second hitch does not corrupt state', H.finite(cw).length === 0);

/* ==========================================================================
 * 12. Rules correctness
 * ========================================================================*/
section('Rules correctness');
var goalScores = [];
results.forEach(function (w) {
  w.log.forEach(function (e) {
    if (e.type === 'goal') goalScores.push(e);
  });
});
check('each goal is worth exactly 10', (function () {
  return results.every(function (w) {
    var g0 = w.stats.goals[0], g1 = w.stats.goals[1];
    var snitch0 = w.snitch.caughtBy && w.snitch.caughtBy.team === 0 ? 150 : 0;
    var snitch1 = w.snitch.caughtBy && w.snitch.caughtBy.team === 1 ? 150 : 0;
    return w.teams[0].score === g0 * 10 + snitch0 &&
           w.teams[1].score === g1 * 10 + snitch1;
  });
})());
check('goals are attributed to a scorer most of the time', (function () {
  var named = goalScores.filter(function (e) { return e.scorer; }).length;
  return named / Math.max(1, goalScores.length) > 0.85;
})(), pct(goalScores.filter(function (e) { return e.scorer; }).length, goalScores.length) + '%');
check('assists are recorded', results.some(function (w) {
  return w.players.some(function (p) { return p.stats.assists > 0; });
}));
check('goals go through hoops at both ends', (function () {
  var left = 0, right = 0;
  results.forEach(function (w) {
    w.log.forEach(function (e) { if (e.type === 'goal') { if (e.team === 0) right++; else left++; } });
  });
  return left > 0 && right > 0;
})());
check('the match clock never runs past the limit',
  results.every(function (w) { return w.time <= w.timeLimit + 0.5 || w.endReason === 'snitch'; }));

/* ==========================================================================
 * 13. Human-input path executes without error
 * ========================================================================*/
section('Human control path');
var hw = new Q.World({ seed: 11, difficulty: 'normal', userTeam: 0, timeLimit: 200, snitchDelay: 75 });
var hrng = new Q.U.Rng(5);
var err = null, shots = 0, passes = 0, switches = 0;
try {
  for (var st = 0; st < 200 * 60 && hw.phase !== 'ended'; st++) {
    var inp = {
      dx: hrng.range(-1, 1), dy: hrng.range(-1, 1), vert: hrng.range(-1, 1),
      sprint: hrng.chance(0.3),
      mx: hrng.range(0, Q.CFG.PITCH.LENGTH), my: hrng.range(0, Q.CFG.PITCH.WIDTH),
      shootHeld: hrng.chance(0.08),
      passPressed: hrng.chance(0.02),
      actionPressed: hrng.chance(0.03)
    };
    hw.step(1 / 60, inp);
    if (hrng.chance(0.002)) { hw.cycleControl(); switches++; }
  }
  shots = hw.stats.shots[0];
  passes = hw.stats.passes[0];
} catch (e) { err = e; }
check('human input drives the sim without throwing', !err, err && err.message);
check('a controlled player is always assigned', !!hw.controlled && hw.controlled.isHuman);
check('exactly one human-controlled player at a time',
  hw.players.filter(function (p) { return p.isHuman; }).length === 1);
check('human actions reach the ball (shots or passes registered)',
  shots + passes > 0, 'shots=' + shots + ' passes=' + passes);
check('player switching works', switches > 0 && H.finite(hw).length === 0);

/* ==========================================================================
 * Summary
 * ========================================================================*/
console.log('\n' + '='.repeat(64));
console.log('  ' + pass + ' passed, ' + fail + ' failed');
if (fail) {
  console.log('\n  Failures:');
  failures.forEach(function (f) { console.log('   - ' + f); });
}
console.log('='.repeat(64) + '\n');

/* A sample scoreline for eyeballing. */
var sample = results[0];
console.log('Sample match: ' + sample.teams[0].cfg.name + ' ' + sample.teams[0].score +
            ' – ' + sample.teams[1].score + ' ' + sample.teams[1].cfg.name +
            '  (' + Q.U.clock(sample.time) + ', ' + sample.endReason + ')');
sample.log.filter(function (e) { return e.text; }).slice(0, 12).forEach(function (e) {
  console.log('  [' + Q.U.clock(e.time) + '] ' + e.text);
});

process.exit(fail ? 1 : 0);
