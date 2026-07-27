<div align="center">

# 🧹 Quidditch: Pitch Masters

**A complete, playable Quidditch match in the browser.**
Seven a side, all four balls, and bots that actually play the game.

No build step. No dependencies. No server. Open `index.html` and play.

<img src="docs/media/gameplay.gif" width="720" alt="Quidditch gameplay — chasers attacking the hoops while bludgers fly">

*[▶ Watch the full clip with sound](docs/media/gameplay.mp4)*

</div>

---

## Play it

```bash
git clone https://github.com/Solomon-mithra/harry-potter-quidditch.git
cd harry-potter-quidditch
open index.html          # macOS  ·  'start' on Windows  ·  'xdg-open' on Linux
```

That's the whole install. It's plain ES5 in classic `<script>` tags, so it runs
straight off `file://`.

If your browser is strict about local files:

```bash
python3 -m http.server 8000
```

---

## What's in it

|  |  |
|---|---|
| **Quaffle through a hoop** | 10 points |
| **Catching the Golden Snitch** | 150 points — and the match ends |
| **Squad** | 3 Chasers · 2 Beaters · 1 Keeper · 1 Seeker |
| **Houses** | Gryffindor · Slytherin · Ravenclaw · Hufflepuff |
| **Difficulty** | First Year · House Team · Cup Final · World Cup |
| **Input** | Keyboard + mouse · gamepad · touch |

The Snitch is worth **fifteen goals**, so catching it effectively wins the match —
exactly as it does in the books, where losing despite the catch is famous
precisely because it almost never happens. Across 180 simulated matches the
biggest Quaffle lead anyone built against the eventual catcher was 100 points,
and the Snitch decided every one of them. The Quaffle game sets the scoreline and
the pressure; the Seekers settle it.

<img src="docs/media/goalmouth.png" width="49%" alt="Attacking the hoops with the shot locked on"> <img src="docs/media/stadium.png" width="49%" alt="Wide view of the full stadium">

---

## The bits that make it a game, not a demo

**The hoops are real rings in 3D space.** A goal counts only if the Quaffle
crosses the hoop's plane *inside the ring* — checked in height and width, against
the ball's swept path so a fast shot can't tunnel through. Altitude is a genuine
axis you fly on.

That's also why the camera is axonometric rather than top-down. A hoop is a circle
in the y–z plane; viewed straight down it collapses to a line and you could never
judge whether a shot was on target. Rotating the camera in yaw projects it to a
real ellipse you can see the Quaffle pass through.

**Every bot has a role-specific brain.** Chasers pick the least-guarded hoop and
the emptiest lane, and decide between carrying, passing and shooting under
pressure. Keepers guard all three hoops from a central position, with a reaction
delay and one committed guess per shot — camping the most-threatened hoop looks
decisive but is terrible keeping, because the chasers simply shoot at another one.
Beaters choose *who* to aim a Bludger at. Seekers read the Snitch's flight with
skill-scaled prediction, and will body-block a rival who is clearly going to beat
them to it.

**Difficulty describes the opposition only.** Your own team-mates always play at a
fixed competent standard, so turning the difficulty down never saddles you with a
team that can't catch.

**Bludgers are asymmetric on purpose.** Free-flying, one is slower than a
sprinting player and merely a nuisance. Struck by a Beater it becomes genuinely
dangerous — a hard hit stuns the rider and can shake the Quaffle loose, a glancing
one just knocks them off their line. That gap is why Beaters matter.

**Fouls are real.** Barging someone who *isn't* carrying the Quaffle is Blatching,
and it concedes a penalty shot: the taker against the keeper, everyone else pushed
back behind the play. The bots commit them too.

**The Snitch runs a proper escape.** It idles until a Seeker closes, then bolts
with discrete jinks rather than a smooth swerve — a continuous sine-wave weave
just cancels its own escape speed. It flees *every* Seeker, not just the nearest,
or it would sprint away from one and straight into the other. It vanishes
periodically, and tires late in a long hunt so the chase always resolves.

---

## Controls

### Keyboard & mouse

| | |
|---|---|
| `W` `A` `S` `D` | Fly (screen-relative) |
| `E` / `Space` | Climb |
| `Q` / `Ctrl` | Dive |
| `Shift` | Sprint — drains stamina |
| **Hold left mouse** | Charge a shot; release to fire |
| **Right mouse** / `F` | Pass toward the cursor |
| `G` | Tackle the carrier / swing your bat |
| `Tab` | Switch to the most useful player |
| `V` / `C` | Take your Seeker / Keeper |
| Wheel · `+` `-` | Zoom |
| `Esc` / `P` | Pause |

Aim near a hoop and the shot locks on to it.

### Touch & gamepad

On a phone or tablet the game raises a virtual stick under your left thumb and
action pads under your right, and the HUD moves out of the way. Shots auto-aim at
the most open hoop. A connected gamepad works without setup.

<img src="docs/media/mobile.png" width="600" alt="Touch controls on a phone in landscape">

---

## Pixel art

Riders are painted pixel by pixel at load into small offscreen canvases and
blitted with image smoothing off, so they stay crisp and chunky at any zoom.

Six facings — profile, front three-quarter and back three-quarter, each mirrored —
so a rider visibly turns as they fly. You see their face coming toward you and the
back of their head flying away. House robe and trim per team, varied skin and hair
per player, and Beaters carry a visible bat.

<img src="docs/media/sprites.png" width="820" alt="Sprite sheet: six facings for each of the four houses, with and without a beater's bat">

---

## How it's built

```
src/config.js     every tunable constant, in one place
src/util.js       maths, seeded RNG, small helpers
src/entities.js   players and the four balls: state + integration only
src/ai.js         role-specific bot brains, plus Bludger and Snitch flight
src/engine.js     the match: rules, scoring, fouls, phases, statistics
src/sprites.js    procedurally painted pixel-art sprite sheets
src/render.js     canvas renderer and the axonometric projection
src/hud.js        scoreboard, radar, commentary, meters, touch pads
src/input.js      keyboard, mouse, gamepad, touch
src/audio.js      all sound synthesised with Web Audio — no asset files
src/main.js       menus, the fixed-timestep loop, the full-time report
```

~5,500 lines of source, ~1,700 lines of tests, zero runtime dependencies.

**The engine never touches the DOM.** `engine.js`, `ai.js` and `entities.js` run
unchanged under Node, which is how the simulation gets tested properly.

**All audio is synthesised** — crowd noise is filtered noise whose gain follows
the excitement of the match, effects are enveloped oscillators. Nothing to
download.

**The stadium is pre-rendered once.** Because the projection is linear and
orthographic, panning the camera is a translation and zooming is a uniform scale,
so the entire static pitch, terracing and crowd is baked into one offscreen layer
and blitted each frame.

---

## Tests

```bash
npm install     # puppeteer-core, for the browser suites only
npm test
```

```
PASS    Simulation (40 matches)      43 assertions
PASS    Browser                      48 assertions
PASS    Mobile / touch               16 assertions
PASS    Playthrough (3 matches)      17 assertions
```

The simulation suite runs **40 complete matches headlessly** and asserts on
*behaviour*, not on the absence of crashes: that goals arrive at a believable
rate, that shot conversion is contested rather than automatic, that possession
changes hands, that keepers make saves, that the Snitch is neither caught
instantly nor uncatchable, that fouls happen but aren't constant, that difficulty
actually scales, that the same seed replays identically, and that wildly variable
frame times don't corrupt anything.

That suite is what found the real bugs during development:

- Bludgers connecting **46 times a match**, which collapsed possession to nothing
- A Snitch caught **2 seconds** after release, ending matches before they started
- A loose Quaffle **nobody chased**, because it had drifted more than 900 units
  from every Chaser and each one assumed a team-mate would go
- Keepers **frozen mid-shot** by a reaction delay, pushing conversion to 75%
- A broken `isHuman` flag that left the AI quietly flying *your* player

`test/playthrough.test.js` answers the only question that really matters. It plays
three full matches through the **same input surface a person uses** — keys and
mouse into `Q.Game.input`, never into the engine — and checks that the player
scores, that the opposition scores back, that possession is contested, that the
Snitch pays exactly 150, and that the frame rate holds:

```
match 1: 20 – 150  (snitch, 50s)  goals 2/0  carried 6s
match 2: 50 – 180  (snitch, 64s)  goals 5/3  carried 19s
match 3: 40 – 210  (snitch, 98s)  goals 4/6  carried 18s
60 fps average, 1% low 47.5 fps
```

Other entry points:

```bash
npm run balance     # tuning report: conversion, goals/min, possession, hunt length
npm run sprites     # renders every sprite at 7x so the pixel art can be judged
npm run shots       # captures representative frames
```

<img src="docs/media/fulltime.png" width="820" alt="Full-time report with match statistics and star players">

---

## Multiplayer

Not built yet — the single-player game came first, deliberately. The groundwork is
there for it: the simulation is deterministic under a seed, steps at a fixed
timestep, and takes its input as a plain object, so it can be driven from a socket
as easily as from a keyboard.

---

## Licence

MIT — see [LICENSE](LICENSE).

Quidditch and the Hogwarts houses are creations of J.K. Rowling. This is an
unofficial, non-commercial fan project with no affiliation to, or endorsement by,
the rights holders.
