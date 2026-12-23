# Motor Works

A pinball machine about building cars. Every job on the card is a different shot: twelve bumpers for the engine, the spinner for the wheels, four drop targets for the gearbox, both ramps for the exhaust and two loops for the paint. Take each finished part to the garage. With five of them the car is complete, and you drive it with four balls on the table.

Open it in Game Studio with **Examples → Motor Works**. `npm run games:build -- motor-works` writes `dist/Motor-Works.softn` for the player and `dist/Motor-Works.game.json` for **Open project**.

## Play

| Action | Keyboard | Gamepad | Touch |
| --- | --- | --- | --- |
| Left flipper | A, Left, Z | Left trigger | Left half of the table |
| Right flipper | D, Right, M, / | Right trigger | Right half of the table |
| Plunger: hold and let go | Space, S, Down, Enter | A | Hold the right half |
| Nudge | W, Up, Q, E | Stick up | Nudge |
| Another view | C | Y | View |
| Sound | N | | |

- **Garage.** It fits the part that is ready. At other times it has a small gift from the toolbox.
- **Full shift.** The three OIL targets light the lock. The second locked ball starts a multiball: shoot the ramps in turn for jackpots, then the garage for the super jackpot.
- **Lanes.** All three raise the bonus, up to five times. The flippers move their lights along. The blinking one is the skill shot.
- **Kickback.** The left outer lane throws one ball back. The OIL targets light it again.
- **Tilt.** Three nudges in a short time switch the flippers off and take the bonus.
- **Extra ball** at 600,000 points.

A game that runs late for a few seconds switches to a lighter picture by itself. The title screen has the setting.

## How it is made

Everything is made in code: the artwork, the models, the sounds and the music. There are no pictures or models from elsewhere, and the editor makes them in a worker when the example is opened.

| File | |
| --- | --- |
| `src/table.js` | The table as lines: walls, lanes, ramps, targets and flippers. The physics, the models and the artwork all read it |
| `src/play.js` | The balls. They move 600 steps a second, so a fast one cannot pass through a flipper. Also the player who shows the game on the title page |
| `src/rules.js` | Jobs, locks, jackpots, bonus, ball save and tilt |
| `src/inserts.js`, `src/lamps.js` | The lamps under the playfield, and when each is lit |
| `src/wood.js` | Shaders of the varnished playfield with its lamps, the chrome ball, the glass of the back box and the floor |
| `src/dots.js`, `src/panel.js` | The dot display, 128 by 32, and what it shows |
| `src/machine.js`, `src/camera.js` | Everything that moves, the lights, and the views |
| `src/display.js`, `src/game.js` | The job card and title, the keys and the scenes |
| `tools/art.mjs` | Draws the playfield and the back glass from the shapes and letters of `../arcade/tools/ink.mjs` |
| `tools/parts.mjs`, `tools/sounds.mjs` | The models and the sounds |

The balls have their own physics here, because a pinball needs smaller steps than a whole scene does. `../Hinge-Table.game.json` is a small table on the physics of the studio, with hinge motors for flippers.

`Motor-Works.js` is the bundled script. Build it again after a change in `src`; a test compares the two. `apps/softn-game/test/motorWorks.test.ts` tries every shot with the flippers, builds a car and plays whole games.
