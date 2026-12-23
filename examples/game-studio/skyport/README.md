# Skyport

A harbour above the clouds. You carry the last mail, and the airship does not wait. Run and jump over docks, ferries, lifts and the loads of cranes, hang on to cables, and from the afternoon on float with an umbrella. Eight stages go from ten past seven in the morning to a night storm.

Open it in Game Studio with **Examples → Skyport**. `npm run games:build -- skyport` writes `dist/Skyport.softn` for the player and `dist/Skyport.game.json` for **Open project**.

## Play

| Action | Keyboard | Touch | Gamepad |
| --- | --- | --- | --- |
| Run | Left and right arrow, or A and D | Left thumb | Left stick or cross |
| Jump, higher while held | Space, up arrow or W | Tap or hold the right side | A |
| Float, with an umbrella | Hold jump in the air | Hold the right side | Hold A |
| Let go, or drop through a dock | Down arrow or S | Pull the left thumb down | Down on the cross or stick |
| Pause | P or Esc | Two bars | Start |
| Start again | R or Backspace | In the pause | Y |
| Next stage, after the end | Enter | **Next stage** | A |
| Sound and music, sounds only, silence | N | Loudspeaker | X, on the title page |

- **An edge** that you nearly reach is one to hold on to. Run on or jump, and the courier climbs up.
- **A cable** carries whoever jumps up to it. Jump again to let go.
- **Lamps** are where you go on after a fall. The clock goes on too.
- **Stars** are for the time: one for being on board, three for a fast run.
- **Tokens**, three in each stage, open umbrellas in other colours. Every stage can be done with all three tokens and three stars in one run.
- **The paper dart** flies your best run, and each lamp says how far ahead of it you are.

On an upright phone the camera stands further away. A game that runs late for a few seconds switches to a lighter picture by itself. The star at the top changes it.

## How it is made

Everything is made in code: the rocks, the houses, the courier, the airships, the clouds, sounds and music. There are no pictures or models from elsewhere, and the editor makes them in a worker when the example is opened.

| File | |
| --- | --- |
| `src/levels.js` | The eight stages as lists of places: docks, rocks, ferries, lifts, cables, fans, tokens and lamps. A new stage is a new entry |
| `src/world.js` | How everything that one can stand on moves |
| `src/runner.js` | How somebody runs, jumps, holds on to an edge, rides a cable and floats |
| `src/run.js` | The rules: the clock, lamps, tokens, falls and the ship |
| `src/tapes.js` | One way through each stage. The title plays them, and the tests |
| `src/courier.js` | The poses of the courier, the scarf and the umbrella |
| `src/scene.js`, `src/looks.js`, `src/air.js` | What stands where, the light of the hour, and wind, rain and lightning |
| `src/camera.js`, `src/song.js` | The camera, and a waltz that gets faster when the ship is about to leave |
| `src/display.js`, `src/game.js` | The board with its falling letters, the controls and the pages |
| `tools/shaders.mjs` | Stone with grass and mist, the sea of clouds, and the clouds in the sky |
| `tools/parts.mjs`, `tools/rocks.mjs`, `tools/courier.mjs`, `tools/clouds.mjs`, `tools/sounds.mjs` | The models, the clouds and the sounds |
| `tools/solve.mjs` | Looks for a way through a stage, to prove that a new one can be done. It wrote `src/tapes.js` |

`../Ferry-Crossing.game.json` is a small crossing on the studio's own physics that shows a kinematic ferry and a motorized slider.

`Skyport.js` is the bundled script. Build it again after a change in `src`; a test compares the two. `apps/softn-game/test/skyport.test.ts` runs every stage and tries keys, fingers and a gamepad.
