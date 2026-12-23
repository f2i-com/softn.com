# Dune Rally

A rally of three stages through one desert valley: a dry wash in the morning, a canyon in the afternoon and the dunes at dusk. A road book calls every bend before it comes. Seven others drive against you in three classes, and your best drive goes along as a ghost.

Open it in Game Studio with **Examples → Dune Rally**. `npm run games:build -- dune-rally` writes `dist/Dune-Rally.softn` for the player and `dist/Dune-Rally.game.json` for **Open project**.

## Play

| Action | Keyboard | Gamepad | Touch |
| --- | --- | --- | --- |
| Drive, brake and reverse | W, S | Right trigger, left trigger | Stick up, down |
| Steer | A, D | Left stick | Stick |
| Handbrake, for tight bends | Space | A | Handbrake |
| Back to the road | B | X | Reset |
| Another view | C | Y | View |
| Start the stage again | R | | |
| Sound | M | | |

The road book shows the next bend and the one after it. A number says how tight it is: 1 is a hairpin, 6 is nearly straight. Yellow sheets are the ones to brake for, and jumps. Brake before the bend, turn in, and pull the handbrake for a moment when the nose does not come around. The sand beside the road holds less and slows the car.

- **Start the rally** drives all three stages. The times are added up.
- **One stage** is for learning it. A gold, silver or bronze time is kept with your best.
- **Rivals** are Club, National or Works drivers.

A game that runs late for a few seconds switches to a lighter picture by itself. The title screen has the setting.

## How it is made

Everything is written in code: the valley, the car, the plants, the sounds. There are no pictures or models from elsewhere, and the editor makes them in a worker when the example is opened.

| File | |
| --- | --- |
| `src/routes.js`, `src/route.js` | The three roads as points, how fast each place can be driven, and the calls that follow from the bends |
| `tools/valley.mjs`, `src/terrain.js` | The valley around those roads, in sixteen terrain tiles, and its height for the script |
| `src/ground.js` | The shader of sand, ripples, gravel and layered rock |
| `src/car.js` | The car on SoftN's vehicle physics: steering help, grip of the ground, landings, and a driver for the title screen |
| `tools/car.mjs`, `tools/props.mjs` | The models of the car, rocks, plants, signs and mesas |
| `src/double.js` | Writes a drive down and plays it back, as the ghost and as the replay |
| `src/camera.js` | The driver's cameras and those of the television |
| `src/marks.js`, `src/lamps.js`, `src/scatter.js` | Tyre tracks, lamps, and what lies beside the roads |
| `src/display.js`, `src/rivals.js`, `src/looks.js`, `src/game.js` | The road book, the others, the light of the stages and the rally |

Dust, sound, storage and the words on the screen come from `examples/game-studio/arcade`, which other examples use too.

`Dune-Rally.js` is the bundled script. Build it again after a change in `src`; a test compares the two. `apps/softn-game/test/duneRally.test.ts` drives every stage to its end and plays a whole rally.
