/* Loads the game's source files into a Node global namespace so the
 * simulation can be exercised headlessly, exactly as the browser runs it. */
'use strict';
var path = require('path');
var SRC = path.join(__dirname, '..', 'src');

['config', 'util', 'entities', 'ai', 'engine'].forEach(function (f) {
  require(path.join(SRC, f + '.js'));
});

var Q = globalThis.Q;

/* Run one full match at a fixed timestep. Returns the finished world. */
function simulate(opts) {
  opts = opts || {};
  var world = new Q.World({
    seed: opts.seed || 1,
    difficulty: opts.difficulty || 'normal',
    home: opts.home || 'gryffindor',
    away: opts.away || 'slytherin',
    userTeam: opts.userTeam === undefined ? -1 : opts.userTeam,
    timeLimit: opts.timeLimit === undefined ? 480 : opts.timeLimit,
    snitchDelay: opts.snitchDelay === undefined ? 40 : opts.snitchDelay
  });
  var dt = opts.dt || 1 / 60;
  var maxSteps = Math.ceil((opts.maxTime || 900) / dt);
  var steps = 0;
  while (world.phase !== 'ended' && steps < maxSteps) {
    world.step(dt, opts.input || null);
    if (opts.onStep) opts.onStep(world, steps);
    steps++;
  }
  world.steps = steps;
  return world;
}

function finite(world) {
  var bad = [];
  function chk(label, o) {
    ['x', 'y', 'z', 'vx', 'vy', 'vz'].forEach(function (k) {
      if (o[k] !== undefined && !isFinite(o[k])) bad.push(label + '.' + k + '=' + o[k]);
    });
  }
  world.players.forEach(function (p, i) { chk('player' + i, p); });
  world.bludgers.forEach(function (b, i) { chk('bludger' + i, b); });
  chk('quaffle', world.quaffle);
  chk('snitch', world.snitch);
  return bad;
}

function count(world, type) {
  return world.log.filter(function (e) { return e.type === type; }).length;
}

module.exports = { Q: Q, simulate: simulate, finite: finite, count: count };
