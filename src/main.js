/* ============================================================================
 * main.js — Application shell: menu flow, the fixed-timestep game loop,
 * pause/resume, and the full-time report.
 * ==========================================================================*/
(function (root) {
  'use strict';
  var Q = (root.Q = root.Q || {});
  var CFG = Q.CFG, U = Q.U;

  var FIXED_DT = 1 / 120;          // physics step
  var MAX_FRAME = 0.25;            // never simulate more than this per frame

  var Game = {
    world: null,
    rend: null,
    hud: null,
    input: null,
    audio: null,
    running: false,
    paused: false,
    accum: 0,
    last: 0,
    screen: 'menu',
    settings: {
      home: 'gryffindor',
      away: 'slytherin',
      difficulty: 'normal',
      length: 'standard',
      sound: true,
      music: true,
      autoSwitch: true
    }
  };

  var LENGTHS = {
    quick: { label: 'Quick', snitch: 45, limit: 300, note: 'Snitch out at 0:45' },
    standard: { label: 'Standard', snitch: 75, limit: 480, note: 'Snitch out at 1:15' },
    long: { label: 'Full Match', snitch: 150, limit: 900, note: 'Snitch out at 2:30' }
  };

  /* ---- Settings persistence ------------------------------------------- */
  var STORE_KEY = 'quidditch.settings.v1';

  function loadSettings() {
    try {
      var raw = window.localStorage.getItem(STORE_KEY);
      if (!raw) return;
      var saved = JSON.parse(raw);
      Object.keys(Game.settings).forEach(function (k) {
        if (saved[k] !== undefined && typeof saved[k] === typeof Game.settings[k]) {
          Game.settings[k] = saved[k];
        }
      });
      /* Guard against a stale save naming a house or option that no longer exists. */
      if (!CFG.TEAMS[Game.settings.home]) Game.settings.home = 'gryffindor';
      if (!CFG.TEAMS[Game.settings.away]) Game.settings.away = 'slytherin';
      if (Game.settings.home === Game.settings.away) Game.settings.away =
        Object.keys(CFG.TEAMS).filter(function (k) { return k !== Game.settings.home; })[0];
      if (!CFG.DIFFICULTY[Game.settings.difficulty]) Game.settings.difficulty = 'normal';
      if (!LENGTHS[Game.settings.length]) Game.settings.length = 'standard';
    } catch (e) { /* private mode / disabled storage — defaults are fine */ }
  }

  function saveSettings() {
    try { window.localStorage.setItem(STORE_KEY, JSON.stringify(Game.settings)); }
    catch (e) { /* ignore */ }
  }

  /* =================================================================== */
  function $(id) { return document.getElementById(id); }
  function show(id) { $(id).classList.remove('hidden'); }
  function hide(id) { $(id).classList.add('hidden'); }

  /* ---- Menu construction --------------------------------------------- */
  function buildTeamPicker(containerId, key) {
    var el = $(containerId);
    el.innerHTML = '';
    Object.keys(CFG.TEAMS).forEach(function (id) {
      var t = CFG.TEAMS[id];
      var b = document.createElement('button');
      b.className = 'house';
      b.dataset.id = id;
      b.style.setProperty('--house', t.primary);
      b.style.setProperty('--trim', t.secondary);
      b.innerHTML =
        '<span class="crest">' + t.crest + '</span>' +
        '<span class="hname">' + t.name + '</span>' +
        '<span class="hmotto">' + t.motto + '</span>';
      b.addEventListener('click', function () {
        Game.settings[key] = id;
        /* Never let both sides be the same house. */
        var other = key === 'home' ? 'away' : 'home';
        if (Game.settings[other] === id) {
          var ids = Object.keys(CFG.TEAMS).filter(function (x) { return x !== id; });
          Game.settings[other] = ids[0];
        }
        refreshPickers();
      });
      el.appendChild(b);
    });
  }

  function refreshPickers() {
    ['homePicker', 'awayPicker'].forEach(function (pid, i) {
      var key = i === 0 ? 'home' : 'away';
      Array.prototype.forEach.call($(pid).children, function (b) {
        b.classList.toggle('sel', b.dataset.id === Game.settings[key]);
        b.classList.toggle('taken', b.dataset.id === Game.settings[i === 0 ? 'away' : 'home']);
      });
    });
    Array.prototype.forEach.call($('diffPicker').children, function (b) {
      b.classList.toggle('sel', b.dataset.id === Game.settings.difficulty);
    });
    Array.prototype.forEach.call($('lenPicker').children, function (b) {
      b.classList.toggle('sel', b.dataset.id === Game.settings.length);
    });
    saveSettings();
    $('matchupLine').textContent =
      CFG.TEAMS[Game.settings.home].name + '  vs  ' + CFG.TEAMS[Game.settings.away].name;
  }

  function buildOptionPicker(containerId, options, key) {
    var el = $(containerId);
    el.innerHTML = '';
    options.forEach(function (o) {
      var b = document.createElement('button');
      b.className = 'opt';
      b.dataset.id = o.id;
      b.innerHTML = '<strong>' + o.label + '</strong><em>' + o.note + '</em>';
      b.addEventListener('click', function () {
        Game.settings[key] = o.id;
        refreshPickers();
      });
      el.appendChild(b);
    });
  }

  /* ---- Match lifecycle ------------------------------------------------ */
  function startMatch() {
    var s = Game.settings;
    var len = LENGTHS[s.length];

    Game.world = new Q.World({
      seed: (Date.now() ^ (Math.random() * 0xffffffff)) >>> 0,
      difficulty: s.difficulty,
      home: s.home,
      away: s.away,
      userTeam: 0,
      timeLimit: len.limit,
      snitchDelay: len.snitch
    });
    Game.world.autoSwitch = s.autoSwitch;

    /* Pixel sheets are per-house, so rebuild when the matchup changes. */
    if (Q.Sprites && Game.spriteKey !== s.home + '|' + s.away) {
      Q.Sprites.build([CFG.TEAMS[s.home], CFG.TEAMS[s.away]]);
      Game.spriteKey = s.home + '|' + s.away;
    }

    Game.hud = new Q.Hud();
    Game.world.onEvent = onWorldEvent;

    Game.rend.cam.tzoom = CFG.CAMERA.ZOOM_DEFAULT;
    Game.rend.focusOn(Game.world, 0, true);

    Game.screen = 'match';
    hide('menu'); hide('fulltime'); hide('pause');
    show('hudLayer');
    Game.paused = false;
    Game.accum = 0;
    Game.last = performance.now();

    Game.audio.resume();
    Game.hud.announce(
      CFG.TEAMS[s.home].name + ' vs ' + CFG.TEAMS[s.away].name,
      'You are ' + CFG.TEAMS[s.home].name + ' — ' + CFG.DIFFICULTY[s.difficulty].name, 3.2);
  }

  function onWorldEvent(type, data) {
    if (Game.settings.sound) Game.audio.event(type, data, Game.world);

    if (type === 'goal') {
      var t = Game.world.teams[data.team].cfg;
      Game.hud.goal((data.ownGoal ? 'OWN GOAL — ' : 'GOAL!  ') + t.name.toUpperCase(), data.team);
      Game.rend.cam.shake = 0.6;
      Game.rend.flash = data.team === Game.world.userTeam ? 0.5 : 0.25;
      Game.rend.flashColor = t.secondary;
    } else if (type === 'snitch') {
      Game.hud.announce('THE SNITCH IS CAUGHT!', data.player + ' takes it — +150', 4);
      Game.rend.cam.shake = 1.0;
      Game.rend.flash = 0.8;
      Game.rend.flashColor = '#ffe066';
    } else if (type === 'snitchRelease') {
      Game.hud.announce('THE GOLDEN SNITCH IS LOOSE', 'Press V to take your Seeker', 3.2);
    } else if (type === 'foul') {
      Game.hud.announce('FOUL — ' + data.kind, data.player + ' penalised', 2.4);
    } else if (type === 'bludgerHit') {
      if (Game.world.controlled && data.victim === Game.world.controlled.name) {
        Game.rend.cam.shake = 0.5;
      }
    } else if (type === 'matchEnd') {
      setTimeout(showFullTime, 1600);
    }
  }

  /* ---- Full-time report ------------------------------------------------ */
  function showFullTime() {
    var w = Game.world;
    Game.screen = 'fulltime';
    hide('hudLayer');

    var a = w.teams[0], b = w.teams[1];
    var youWon = w.winner === w.userTeam;
    var result = w.winner < 0 ? 'A DRAW'
      : (youWon ? 'YOU WIN' : w.teams[w.winner].cfg.name.toUpperCase() + ' WIN');

    $('ftResult').textContent = result;
    $('ftResult').className = w.winner < 0 ? 'draw' : (youWon ? 'win' : 'loss');
    $('ftScore').innerHTML =
      '<span style="color:' + (a.cfg.light || a.cfg.primary) + '">' + a.cfg.name + '</span>' +
      ' <b>' + a.score + ' – ' + b.score + '</b> ' +
      '<span style="color:' + (b.cfg.light || b.cfg.primary) + '">' + b.cfg.name + '</span>';
    $('ftReason').textContent = w.endReason === 'snitch'
      ? (w.snitch.caughtBy.name + ' caught the Snitch for ' + w.teams[w.snitch.caughtBy.team].cfg.name +
         ' after ' + U.clock(w.time))
      : 'Full time after ' + U.clock(w.time);

    /* Team comparison table */
    var rows = [
      ['Goals', w.stats.goals[0], w.stats.goals[1]],
      ['Shots', w.stats.shots[0], w.stats.shots[1]],
      ['Saves', w.stats.saves[0], w.stats.saves[1]],
      ['Passes', w.stats.passes[0], w.stats.passes[1]],
      ['Turnovers won', w.stats.steals[0], w.stats.steals[1]],
      ['Bludger hits', w.stats.knocks[0], w.stats.knocks[1]],
      ['Fouls', w.stats.fouls[0], w.stats.fouls[1]],
      ['Possession', pct(w.stats.possession[0], w.stats.possession[1]),
                     pct(w.stats.possession[1], w.stats.possession[0])]
    ];
    function pct(x, y) { return (x + y > 0 ? Math.round(x / (x + y) * 100) : 50) + '%'; }

    var html = '<div class="statrow head"><span>' + a.cfg.short + '</span><em></em><span>' +
               b.cfg.short + '</span></div>';
    rows.forEach(function (r) {
      html += '<div class="statrow"><span>' + r[1] + '</span><em>' + r[0] + '</em><span>' + r[2] + '</span></div>';
    });
    $('ftStats').innerHTML = html;

    /* Star players */
    var stars = w.players.slice().sort(function (x, y) { return score(y) - score(x); }).slice(0, 5);
    function score(p) {
      return p.stats.goals * 3 + p.stats.assists * 2 + p.stats.saves * 1.5 +
             p.stats.catches * 8 + p.stats.steals * 1 + p.stats.knocks * 0.5;
    }
    var sh = '';
    stars.forEach(function (p) {
      var bits = [];
      if (p.stats.catches) bits.push('caught the Snitch');
      if (p.stats.goals) bits.push(p.stats.goals + ' goal' + (p.stats.goals > 1 ? 's' : ''));
      if (p.stats.assists) bits.push(p.stats.assists + ' assist' + (p.stats.assists > 1 ? 's' : ''));
      if (p.stats.saves) bits.push(p.stats.saves + ' save' + (p.stats.saves > 1 ? 's' : ''));
      if (p.stats.steals) bits.push(p.stats.steals + ' steal' + (p.stats.steals > 1 ? 's' : ''));
      if (!bits.length) bits.push(CFG.ROLES[p.role].label);
      sh += '<li><span class="dot" style="background:' + (w.teams[p.team].cfg.light || w.teams[p.team].cfg.primary) + '"></span>' +
            '<b>' + p.name + '</b> <em>' + bits.join(', ') + '</em></li>';
    });
    $('ftStars').innerHTML = sh;

    show('fulltime');
  }

  /* ---- Pause ----------------------------------------------------------- */
  function togglePause() {
    if (Game.screen !== 'match') return;
    Game.paused = !Game.paused;
    if (Game.paused) show('pause'); else { hide('pause'); Game.last = performance.now(); }
  }

  /* ---- Loop ------------------------------------------------------------ */
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(MAX_FRAME, (now - Game.last) / 1000);
    Game.last = now;
    if (!isFinite(dt) || dt < 0) dt = 0;

    Game.audio.tickMusic(dt, Game.settings.music && Game.screen !== 'match');

    if (Game.screen !== 'match') return;
    var world = Game.world, rend = Game.rend, hud = Game.hud;

    var inp = Game.input.sample(world, rend);

    if (!Game.paused && world.phase !== 'ended') {
      /* Fixed-step physics keeps behaviour identical regardless of frame
       * rate — the same reason the headless tests are reproducible. */
      Game.accum += dt;
      var steps = 0;
      while (Game.accum >= FIXED_DT && steps < 12) {
        world.step(FIXED_DT, inp);
        Game.accum -= FIXED_DT;
        steps++;
      }
      if (steps >= 12) Game.accum = 0;      // fell behind; drop the backlog
    } else if (world.phase === 'ended') {
      world.step(dt, null);                 // keeps effects and the feed alive
    }

    handleHotkeys(world, rend);

    rend.focusOn(world, dt, false);
    rend.draw(world, dt);
    hud.update(dt);
    hud.draw(rend.ctx, world, rend, inp);

    if (Game.settings.sound) Game.audio.update(world, dt);

    Game.input.endFrame();
  }

  function handleHotkeys(world, rend) {
    var i = Game.input;
    if (i.justPressed('pause')) togglePause();
    if (i.justPressed('cycle')) world.cycleControl();
    if (i.pressed['KeyV']) {
      /* Jump straight to your Seeker — the single most useful switch. */
      var seeker = world.teams[world.userTeam].players.filter(
        function (p) { return p.role === 'seeker'; })[0];
      if (seeker) world.setControl(seeker);
    }
    if (i.pressed['KeyC']) {
      var keeper = world.teams[world.userTeam].players.filter(
        function (p) { return p.role === 'keeper'; })[0];
      if (keeper) world.setControl(keeper);
    }
    if (i.justPressed('zoomIn')) rend.cam.tzoom = U.clamp(rend.cam.tzoom * 1.15, CFG.CAMERA.ZOOM_MIN, CFG.CAMERA.ZOOM_MAX);
    if (i.justPressed('zoomOut')) rend.cam.tzoom = U.clamp(rend.cam.tzoom / 1.15, CFG.CAMERA.ZOOM_MIN, CFG.CAMERA.ZOOM_MAX);
    if (i.wheel) {
      rend.cam.tzoom = U.clamp(rend.cam.tzoom * (i.wheel > 0 ? 0.92 : 1.08),
        CFG.CAMERA.ZOOM_MIN, CFG.CAMERA.ZOOM_MAX);
    }
    var pad = i.gamepad();
    if (pad && pad.cycleEdge) world.cycleControl();
  }

  /* ---- Boot -------------------------------------------------------------*/
  function resize() {
    var w = window.innerWidth, h = window.innerHeight;
    Game.rend.resize(w, h, Math.min(2, window.devicePixelRatio || 1));
  }

  function boot() {
    var canvas = $('game');
    Game.rend = new Q.Renderer(canvas);
    Game.input = new Q.Input(canvas);
    Game.audio = new Q.Audio();
    resize();
    window.addEventListener('resize', resize);

    buildTeamPicker('homePicker', 'home');
    buildTeamPicker('awayPicker', 'away');
    buildOptionPicker('diffPicker', Object.keys(CFG.DIFFICULTY).map(function (k) {
      return { id: k, label: CFG.DIFFICULTY[k].name, note: CFG.DIFFICULTY[k].blurb };
    }), 'difficulty');
    buildOptionPicker('lenPicker', Object.keys(LENGTHS).map(function (k) {
      return { id: k, label: LENGTHS[k].label, note: LENGTHS[k].note };
    }), 'length');
    loadSettings();
    $('soundToggle').checked = Game.settings.sound;
    $('musicToggle').checked = Game.settings.music;
    $('switchToggle').checked = Game.settings.autoSwitch;
    Game.audio.enabled = Game.settings.sound;
    refreshPickers();

    $('playBtn').addEventListener('click', function () {
      Game.audio.resume();
      startMatch();
    });
    $('resumeBtn').addEventListener('click', togglePause);
    $('quitBtn').addEventListener('click', backToMenu);
    $('againBtn').addEventListener('click', startMatch);
    $('menuBtn').addEventListener('click', backToMenu);
    $('helpBtn').addEventListener('click', function () { $('controls').classList.toggle('open'); });
    $('closeHelp').addEventListener('click', function () { $('controls').classList.remove('open'); });

    $('soundToggle').addEventListener('change', function (e) {
      Game.settings.sound = e.target.checked;
      Game.audio.enabled = e.target.checked;
      saveSettings();
    });
    $('musicToggle').addEventListener('change', function (e) {
      Game.settings.music = e.target.checked;
      saveSettings();
    });
    $('switchToggle').addEventListener('change', function (e) {
      Game.settings.autoSwitch = e.target.checked;
      if (Game.world) Game.world.autoSwitch = e.target.checked;
      saveSettings();
    });

    Game.last = performance.now();
    requestAnimationFrame(frame);
  }

  function backToMenu() {
    Game.screen = 'menu';
    Game.paused = false;
    hide('pause'); hide('fulltime'); hide('hudLayer');
    show('menu');
    var ctx = Game.rend.ctx;
    ctx.setTransform(Game.rend.dpr, 0, 0, Game.rend.dpr, 0, 0);
    ctx.clearRect(0, 0, Game.rend.w, Game.rend.h);
  }

  Q.Game = Game;
  Q.boot = boot;

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
