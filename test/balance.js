/* Quick balance report — prints the numbers that decide whether the match
 * feels like Quidditch. Run after any tuning change:
 *   node test/balance.js [matches]
 */
'use strict';
var H = require('./harness');
var Q = H.Q;
var N = parseInt(process.argv[2] || '40', 10);
var diffs = ['easy', 'normal', 'hard', 'legendary'];
var houses = ['gryffindor', 'slytherin', 'ravenclaw', 'hufflepuff'];

function mean(a) { return a.reduce(function (s, v) { return s + v; }, 0) / (a.length || 1); }

var rows = [];
diffs.forEach(function (d) {
  var ws = [];
  for (var i = 0; i < N; i++) {
    ws.push(H.simulate({
      seed: 31337 + i * 977, difficulty: d,
      home: houses[i % 4], away: houses[(i + 2) % 4],
      timeLimit: 600, snitchDelay: Q.CFG.SNITCH.RELEASE_TIME
    }));
  }
  var g = mean(ws.map(function (w) { return w.stats.goals[0] + w.stats.goals[1]; }));
  var sh = mean(ws.map(function (w) { return w.stats.shots[0] + w.stats.shots[1]; }));
  var sv = mean(ws.map(function (w) { return w.stats.saves[0] + w.stats.saves[1]; }));
  var t = mean(ws.map(function (w) { return w.time; }));
  var hits = mean(ws.map(function (w) { return H.count(w, 'bludgerHit'); }));
  var bats = mean(ws.map(function (w) { return H.count(w, 'bat'); }));
  var passes = mean(ws.map(function (w) { return w.stats.passes[0] + w.stats.passes[1]; }));
  var steals = mean(ws.map(function (w) { return w.stats.steals[0] + w.stats.steals[1]; }));
  var fouls = mean(ws.map(function (w) { return w.stats.fouls[0] + w.stats.fouls[1]; }));
  var poss = mean(ws.map(function (w) {
    return (w.stats.possession[0] + w.stats.possession[1]) / w.time;
  }));
  var hunts = ws.filter(function (w) { return w.endReason === 'snitch'; })
                .map(function (w) { return w.time - w.snitchDelay; });
  rows.push({
    d: d, t: t, g: g, sh: sh, conv: sh ? g / sh : 0, sv: sv,
    gpm: g / (t / 60), spm: sh / (t / 60),
    hits: hits / (t / 60), bats: bats / (t / 60),
    passes: passes / (t / 60), steals: steals / (t / 60), fouls: fouls,
    poss: poss, hunt: mean(hunts), timeouts: ws.length - hunts.length
  });
});

function f(v, w, dp) { return v.toFixed(dp === undefined ? 1 : dp).padStart(w); }
console.log('\n' + N + ' matches per tier   (rates are per minute of match time)\n');
console.log('tier        len   goals  conv   sv   G/min  S/min  hit/m bat/m pass/m stl/m foul  poss  hunt  TO');
rows.forEach(function (r) {
  console.log(
    r.d.padEnd(11) +
    f(r.t, 5, 0) + 's' +
    f(r.g, 7) +
    f(r.conv * 100, 6, 0) + '%' +
    f(r.sv, 5) +
    f(r.gpm, 7, 2) +
    f(r.spm, 7, 2) +
    f(r.hits, 7, 2) +
    f(r.bats, 6, 2) +
    f(r.passes, 7, 1) +
    f(r.steals, 6, 2) +
    f(r.fouls, 6, 1) +
    f(r.poss * 100, 6, 0) + '%' +
    f(r.hunt, 6, 0) + 's' +
    String(r.timeouts).padStart(4)
  );
});
console.log('\nTargets: conv 25-45%, G/min 1.5-3.5, pass/m 12-25, poss 55-80%, hunt 20-60s, TO 0');
