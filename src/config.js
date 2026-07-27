/* ============================================================================
 * config.js — All tunable constants for Quidditch: Pitch Masters
 * Loaded as a classic script (browser) or required (Node headless tests).
 * ==========================================================================*/
(function (root) {
  'use strict';
  var Q = (root.Q = root.Q || {});

  var CFG = {
    /* ---- Pitch geometry (world units ~= "feet") ---------------------- */
    PITCH: {
      LENGTH: 2400,        // x axis, goal to goal
      WIDTH: 1400,         // y axis, sideline to sideline
      CEILING: 150,        // max altitude
      FLOOR: 0,            // ground
      MARGIN: 90,          // out-of-bounds soft wall inset from edge
      CENTER_X: 1200,
      CENTER_Y: 700
    },

    /* ---- Goal hoops: three per end, centre hoop is the tallest ------- */
    HOOP: {
      RADIUS: 40,          // ring radius the quaffle must pass through
      POLE_X_LEFT: 210,    // team A defends this end
      POLE_X_RIGHT: 2190,  // team B defends this end
      OFFSETS: [
        { dy: -170, z: 78 },
        { dy: 0, z: 108 },
        { dy: 170, z: 78 }
      ]
    },

    /* ---- Flight model ----------------------------------------------- */
    PLAYER: {
      ACCEL: 1500,         // units/s^2 horizontal thrust
      MAX_SPEED: 330,
      SPRINT_SPEED: 470,
      SPRINT_ACCEL: 2100,
      DRAG: 2.4,           // velocity damping per second
      VERT_SPEED: 150,     // climb / dive rate
      RADIUS: 20,
      STAMINA_MAX: 100,
      STAMINA_DRAIN: 26,   // per second sprinting
      STAMINA_REGEN: 15,   // per second not sprinting
      STAMINA_MIN_SPRINT: 8,
      STUN_TIME: 1.15,     // seconds knocked out of control by a bludger
      TACKLE_RANGE: 54,
      TACKLE_COOLDOWN: 0.85,
      CATCH_RANGE: 34,     // quaffle pickup radius
      CATCH_COOLDOWN: 0.35 // after throwing you can't instantly re-grab
    },

    /* ---- Quaffle ----------------------------------------------------- */
    QUAFFLE: {
      RADIUS: 11,
      GRAVITY: 210,        // units/s^2 downward while loose
      DRAG: 0.55,
      SHOT_SPEED_MIN: 570,
      SHOT_SPEED_MAX: 1030,
      PASS_SPEED: 700,
      CHARGE_TIME: 0.9,    // seconds to reach full power
      BOUNCE: 0.45,
      RESET_DELAY: 1.6     // pause after a goal before restart
    },

    /* ---- Bludgers ----------------------------------------------------
     * A free-roaming bludger is a nuisance you can outfly (HUNT_SPEED is
     * below a player's sprint). A bludger struck by a beater is genuinely
     * dangerous. That asymmetry is what makes beaters matter.            */
    BLUDGER: {
      COUNT: 2,
      RADIUS: 14,
      HUNT_SPEED: 300,     // top speed while hunting under its own power
      MAX_SPEED: 700,      // absolute cap (only reached when batted)
      ACCEL: 300,
      DRAG: 0.35,
      HIT_RANGE: 6,        // tolerance on top of the two radii
      MIN_HIT_SPEED: 260,  // slower than this and it just bumps you
      DROP_SPEED: 400,     // impact speed needed to dislodge the Quaffle
      REPICK_TIME: 2.6,    // how often it re-evaluates its victim
      COOLDOWN: 4.2,       // after striking, it drifts before re-hunting
      BAT_RANGE: 58,       // beater swing reach
      BAT_POWER: 585,
      BAT_COOLDOWN: 3.6,
      BAT_MAX_DIST: 560    // beaters won't swing at a target further than this
    },

    /* ---- Golden Snitch ------------------------------------------------
     * It idles slowly until a seeker closes inside FLEE_RADIUS, then bolts
     * at a speed that grows through the match. Seekers are marginally
     * faster than a fresh snitch but are limited by stamina, so hunts are
     * won on cornering and on the snitch's blind spells, not raw pace.   */
    SNITCH: {
      RADIUS: 8,
      RELEASE_TIME: 75,    // seconds into the match before it appears
      DRIFT_SPEED: 175,    // lazy cruising when nobody is near
      SPEED_BASE: 520,     // flee speed at release (just over a seeker's sprint)
      SPEED_GROWTH: 1.3,   // +units/s of top speed per second alive
      SPEED_MAX: 640,
      TURN_JITTER: 5.5,
      FLEE_RADIUS: 620,
      CATCH_RANGE: 26,
      POINTS: 150,
      ALERT_TIME: 3.0,     // startled burst of speed straight after release
      TIRE_AFTER: 55,      // seconds of hunt before it starts to flag
      TIRE_RATE: 4.5,      // units/s of top speed lost per second after that
      MIN_RELEASE_GAP: 750, // it never appears on top of anybody
      VANISH_MIN: 9,       // it periodically disappears to keep it fair
      VANISH_MAX: 16,
      HIDDEN_TIME: 3.5
    },

    /* ---- Match rules -------------------------------------------------- */
    MATCH: {
      GOAL_POINTS: 10,
      TIME_LIMIT: 480,     // seconds; 0 = unlimited (snitch decides)
      FOUL_PENALTY_DELAY: 1.2,
      PENALTY_SPOT_INSET: 640,
      KICKOFF_DELAY: 2.0
    },

    /* ---- Camera ------------------------------------------------------- */
    CAMERA: {
      VIEW_W: 1280,
      VIEW_H: 720,
      LERP: 4.5,
      LOOKAHEAD: 0.35,
      ZOOM_MIN: 0.48,
      ZOOM_MAX: 1.5,
      ZOOM_DEFAULT: 0.86
    },

    /* ---- Difficulty tiers -------------------------------------------
     * These describe the OPPOSITION only. Your own bot team-mates always
     * use ALLY_SKILL below, so picking an easier tier never saddles you
     * with a team that can't catch.                                     */
    DIFFICULTY: {
      easy: {
        name: 'First Year', blurb: 'Sloppy marking, generous keeping.',
        reaction: 0.42, accuracy: 0.58, speed: 0.86,
        aggression: 0.5, seekerSkill: 0.55, keeperSkill: 0.66, batAccuracy: 0.45
      },
      normal: {
        name: 'House Team', blurb: 'A proper school side. Punishes mistakes.',
        reaction: 0.26, accuracy: 0.74, speed: 0.95,
        aggression: 0.7, seekerSkill: 0.72, keeperSkill: 0.82, batAccuracy: 0.65
      },
      hard: {
        name: 'Cup Final', blurb: 'Tight defence, ruthless in front of the hoops.',
        reaction: 0.16, accuracy: 0.86, speed: 1.0,
        aggression: 0.85, seekerSkill: 0.85, keeperSkill: 0.90, batAccuracy: 0.8
      },
      legendary: {
        name: 'World Cup', blurb: 'Professionals. You will have to earn it.',
        reaction: 0.09, accuracy: 0.94, speed: 1.05,
        aggression: 0.95, seekerSkill: 0.94, keeperSkill: 0.95, batAccuracy: 0.9
      }
    },

    /* Fixed skill profile for the bots on the player's own side. */
    ALLY_SKILL: {
      name: 'Team-mate', reaction: 0.20, accuracy: 0.80, speed: 1.0,
      aggression: 0.78, seekerSkill: 0.78, keeperSkill: 0.85, batAccuracy: 0.74
    },

    /* ---- Per-role attribute profiles --------------------------------- */
    ROLES: {
      chaser: { speed: 1.00, accel: 1.00, handling: 1.00, label: 'Chaser' },
      beater: { speed: 0.94, accel: 1.05, handling: 0.80, label: 'Beater' },
      keeper: { speed: 0.97, accel: 1.12, handling: 0.92, label: 'Keeper' },
      seeker: { speed: 1.10, accel: 1.08, handling: 0.85, stamina: 0.55, label: 'Seeker' }
    },

    /* ---- Formation slots (fraction of pitch, own-half relative) ------- */
    FORMATION: {
      chaser: [
        { x: 0.42, y: 0.30 },
        { x: 0.46, y: 0.50 },
        { x: 0.42, y: 0.70 }
      ],
      beater: [
        { x: 0.30, y: 0.36 },
        { x: 0.30, y: 0.64 }
      ],
      keeper: [{ x: 0.10, y: 0.50 }],
      seeker: [{ x: 0.34, y: 0.50 }]
    }
  };

  /* ---- Houses ------------------------------------------------------- */
  CFG.TEAMS = {
    gryffindor: {
      id: 'gryffindor', name: 'Gryffindor', short: 'GRY',
      primary: '#7f0909', secondary: '#ffc500', trim: '#d3a625', light: '#e05a52',
      crest: '🦁', motto: 'Daring, nerve and chivalry',
      roster: ['Potter', 'Weasley', 'Johnson', 'Bell', 'Spinnet', 'Wood', 'Weasley II']
    },
    slytherin: {
      id: 'slytherin', name: 'Slytherin', short: 'SLY',
      primary: '#0d6217', secondary: '#c0c0c0', trim: '#aaaaaa', light: '#43c264',
      crest: '🐍', motto: 'Cunning folk use any means',
      roster: ['Malfoy', 'Flint', 'Pucey', 'Montague', 'Warrington', 'Bletchley', 'Bole']
    },
    ravenclaw: {
      id: 'ravenclaw', name: 'Ravenclaw', short: 'RAV',
      primary: '#0e1a40', secondary: '#946b2d', trim: '#5d5d5d', light: '#7ba3e8',
      crest: '🦅', motto: 'Wit beyond measure',
      roster: ['Chang', 'Davies', 'Bradley', 'Chambers', 'Inglebee', 'Samuels', 'Page']
    },
    hufflepuff: {
      id: 'hufflepuff', name: 'Hufflepuff', short: 'HUF',
      primary: '#ecb939', secondary: '#372e29', trim: '#726255', light: '#f0c855',
      crest: '🦡', motto: 'Just and loyal, unafraid of toil',
      roster: ['Diggory', 'Smith', 'Cadwallader', 'Summerby', 'Applebee', 'Rickett', 'Stebbins']
    }
  };

  /* Squad layout: index -> role. 3 chasers, 2 beaters, 1 keeper, 1 seeker. */
  CFG.SQUAD = ['chaser', 'chaser', 'chaser', 'beater', 'beater', 'keeper', 'seeker'];

  Q.CFG = CFG;
  if (typeof module !== 'undefined' && module.exports) module.exports = CFG;
})(typeof globalThis !== 'undefined' ? globalThis : this);
