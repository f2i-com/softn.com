# Tilt Garden

A wooden tray lies on a veranda, with a garden in it. You lean the tray, and a glass marble rolls through moss, over red bridges and lotus leaves, along a bamboo maze, down terraces and across thin ice. There are eight gardens, two for each season, and the last one is lit only by the lanterns you light.

Open it in Game Studio with **Examples → Tilt Garden**. `npm run games:build -- tilt-garden` writes `dist/Tilt-Garden.softn` for the player and `dist/Tilt-Garden.game.json` for **Open project**.

## Play

| Action | Keyboard | Mouse and touch | Gamepad |
| --- | --- | --- | --- |
| Lean the tray | Arrows or W, A, S, D | Press anywhere and drag | Left stick |
| Lean it a little | A short press, or Shift | Drag a little | Half the way |
| Start again | R | Round arrow | Y |
| All gardens | H or Esc | Three strips | B |
| Next garden, after the end | Enter, Space | Next garden | A |
| Sound and music, sounds only, silence | N | Loudspeaker | X, on the title page |

- **Lanterns.** Roll close to a stone lantern to light it. When all of them burn, the stone ring is open and ends the garden.
- **In the water.** The marble comes back to the lantern it lit last. The clock goes on.
- **Three moons** has no lanterns. Three marbles have to rest in three hollows at the same time, and gusts of wind come over the sand.
- **Things that move.** Rafts carry the marble, lotus leaves sink under it after a while, tipping bamboo opens and closes the way, a drum throws it, and thin ice breaks under who stays on it.
- **Medals and blossoms.** Gold, silver and bronze go by the time. Every garden but one hides three blossoms, and one that is found stays found. Medals and blossoms count as points, and points bring new marbles. The next ones wait in the dish beside the tray.
- **The firefly** flies the way of your best run.
- **The whole year** is all eight gardens in a row, with one time.

A game that runs late for a few seconds switches to a lighter picture by itself. The star at the top changes it.

## How it is made

Everything is made in code: gardens, trees, glass, sounds and music. There are no pictures or models from elsewhere, and the editor makes them in a worker when the example is opened.

| File | |
| --- | --- |
| `src/boards.js` | The eight gardens as lists: paths, ponds, hills, fences, lanterns, what moves, and the times for medals. A new garden is a new entry |
| `src/ground.js` | The height and the kind of the ground at every point, from the list of a garden |
| `src/marble.js` | How a marble rolls: on moss, stone, sand and ice, against walls, on what carries it, and against other marbles |
| `src/things.js` | Bridges, rafts, leaves, turnstiles, tipping bamboo, drums, thin ice and wind |
| `src/play.js` | The rules: lanterns, blossoms, hollows, falling in, medals |
| `src/pilot.js` | Who plays behind the title, and through all eight gardens in the tests |
| `src/dress.js` | Where plants, rocks and fences stand |
| `src/looks.js` | The light of the seasons, and the seven marbles |
| `src/scene.js`, `src/camera.js` | The picture. The tray stays level in it and the room turns, so the marble needs only one way to be reckoned |
| `src/song.js` | Music that is never the same twice, from a scale of five for each season |
| `src/tape.js` | The best run, ten places a second |
| `src/display.js`, `src/game.js` | The paper strips and the pages, the controls and the scenes |
| `tools/shaders.mjs` | Moss, stone, gravel, raked sand, snow and ice in one shader, water with ripples, glass with ribbons inside, and wood |
| `tools/parts.mjs`, `tools/art.mjs`, `tools/sounds.mjs` | The models, the pictures that tell the shader what is where, and the sounds |

`../Tilting-Board.game.json` is a small board on the studio's own physics that shows compound colliders.

`Tilt-Garden.js` is the bundled script. Build it again after a change in `src`; a test compares the two. `apps/softn-game/test/tiltGarden.test.ts` plays every garden for gold and tries keys, thumbs and a gamepad.
