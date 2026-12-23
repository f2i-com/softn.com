# Offshore

A surfing game on three breaks. Paddle for a wave, stand up, climb and drop along its face, ride inside the tube and leave over the top before it closes out. Five judges score every wave, and the best two of three count against two other surfers.

Open it in Game Studio with **Examples → Offshore**. `npm run games:build -- offshore` writes `dist/Offshore.softn` for the player and `dist/Offshore.game.json` for **Open project**.

## Play

| Action | Keyboard | Gamepad | Touch |
| --- | --- | --- | --- |
| Paddle | W | Left stick up | Stick up |
| Stand up | Space | A | Stand up |
| Climb the wave, drop down | A, D | Left stick | Stick |
| Pump for speed, stall for the tube | W, S | Left stick up, down | Stick up, down |
| Air, at the lip with speed | Space | A | Jump |
| Another camera, sound | C, M | Y | |

- **Sandbar**, 2 m. Soft and slow, for learning turns.
- **The Ledge**, 3 m. Two long tubes on a good wave.
- **Outer Reef**, 5 m, at sundown.

Turns count for more when they are fast, high on the face and unlike the one before. A tube counts for its length, once you come out of it. Your best heat on each break is kept in the browser.

A game that runs late for a few seconds switches to a lighter picture by itself. The title screen has the setting.

## How it is made

Everything is written in code: the wave, the surfer, the coast, the foam, the sounds. There are no pictures or models from elsewhere, and the editor makes them in a worker when the example is opened.

| File | |
| --- | --- |
| `src/profile.js` | The shape of a breaking wave: a slice for every moment from swell to white water |
| `src/wave.js`, `src/ocean.js` | The same table read by the script, which the board rides on, and by the shader that draws the sea |
| `src/ride.js`, `src/lineup.js` | The board: speed from the drop, turns, airs, tubes and falls |
| `src/skeleton.js`, `src/body.js`, `src/rider.js` | The surfer's bones and poses |
| `src/wake.js`, `src/spray.js` | Foam behind the board, spray and drops |
| `src/judge.js`, `src/breaks.js` | Scores, and the three breaks with their light and their plan of a wave |
| `src/camera.js`, `src/hud.js`, `src/sound.js`, `src/game.js` | Cameras, the display, sound and the heat |
| `tools/` | Makes the models, textures, sounds and the project |

`Offshore.js` is the bundled script. Build it again after a change in `src`; a test compares the two. The browser tests of the lens and `apps/softn-game/test/offshore.test.ts` cover the rest: that every break can be surfed to its end, that the board stays in the water, and that the wave that is drawn is the wave that is ridden.
