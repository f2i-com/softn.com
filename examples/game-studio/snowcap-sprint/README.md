# Snowcap Sprint

A snowboard race down three runs of one mountain: Larch Run in the morning, Raven Gully in the afternoon and Blue Hour at dusk, under lamps. Ride through the gates, jump off the kickers and take time off with tricks. Seven others race against you in three classes, and your best ride goes along as a ghost.

Open it in Game Studio with **Examples → Snowcap Sprint**. `npm run games:build -- snowcap-sprint` writes `dist/Snowcap-Sprint.softn` for the player and `dist/Snowcap-Sprint.game.json` for **Open project**.

## Play

| Action | Keyboard | Gamepad | Touch |
| --- | --- | --- | --- |
| Carve | A, D | Left stick | Stick |
| Tuck for speed, brake | W, S | Stick up, down | Stick up, down |
| Jump: hold to crouch, let go | Space | A | Jump |
| Spin in the air | A, D | Left stick | Stick |
| Backflip, front flip | S, W | Stick down, up | Stick down, up |
| Grab in the air | Hold Space | Hold A | Hold Jump |
| Back to the run | B | X | Reset |
| Another view | C | Y | View |
| Start the run again | R | | |
| Sound | M | | |

A missed gate adds two seconds. A trick takes time off when it is landed: more for more turns, a little for a grab, and less for the same trick again. Come down with the board along the slope, or you sit in the snow. Tuck where the run is straight, and carve early, before the gate.

- **Start the cup** rides all three runs. The times are added up.
- **Ride one run** is for learning it. A gold, silver or bronze time is kept with your best.
- **Rivals** are of the Village, Regional or World Cup class.

A game that runs late for a few seconds switches to a lighter picture by itself. The title screen has the setting.

## How it is made

Everything is written in code: the mountain, the trees, the rider, the sounds. There are no pictures or models from elsewhere, and the editor makes them in a worker when the example is opened.

| File | |
| --- | --- |
| `src/runs.js`, `src/course.js` | The runs as lines, their gates, kickers, nets and lamps, and who has passed what |
| `tools/mountain.mjs`, `src/slope.js` | The mountain around the runs, in eighteen terrain tiles, the range behind it, and its height for the script |
| `src/ground.js` | The shader of combed and fallen snow, rock, ledges and the woods far away |
| `src/ride.js` | A snowboard on its edge, on its base and in the air, the judge of the tricks, and a rider for the title screen |
| `src/rider.js`, `tools/rider.mjs` | The poses of the body, and its model with the board |
| `src/woods.js`, `tools/trees.mjs` | Four thousand spruces, with fewer corners far away |
| `src/scenery.js`, `tools/props.mjs` | Gates that bend, nets, banners, spectators, huts and a chairlift that runs |
| `src/ghost.js`, `src/tape.js` | Writes a ride down and plays it back, as the ghost and as the replay |
| `src/camera.js`, `src/snowfall.js`, `src/looks.js` | The cameras of the rider and the television, falling snow, and the light of the runs |
| `src/display.js`, `src/rivals.js`, `src/game.js` | The signs, the others and the cup |

The body, spray, tracks, sound, storage and the planting of many models come from `examples/game-studio/arcade`, which other examples use too.

`Snowcap-Sprint.js` is the bundled script. Build it again after a change in `src`; a test compares the two. `apps/softn-game/test/snowcapSprint.test.ts` rides every run through all its gates and plays a whole cup with the keys.
