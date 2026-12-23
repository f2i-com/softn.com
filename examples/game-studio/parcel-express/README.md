# Parcel Express

A night in a sorting centre. Parcels come out of tunnels and ride over belts to the sorters, and you turn the sorters so that every parcel reaches the lorry with its colour and shape. Robots take the full cages away and bring empty ones. The first shift has one sorter. The last one, on the morning before the holiday, has six, with three tunnels and parcels that nobody has addressed.

Open it in Game Studio with **Examples → Parcel Express**. `npm run games:build -- parcel-express` writes `dist/Parcel-Express.softn` for the player and `dist/Parcel-Express.game.json` for **Open project**.

## Play

| Action | Keyboard | Mouse and touch | Gamepad |
| --- | --- | --- | --- |
| Turn a sorter to its next way | Its number, 1 to 6 | Press its middle | A |
| Turn it to one way | Arrows or W, A, S, D | Press near that edge, or pull that way | Right stick or cross |
| Choose a sorter | Q and E, or its number | Press it | Left stick, LB and RB |
| Stop the tunnels | Hold Space | **Stop the tunnels** | X |
| Pause | P or Esc | Two bars | Start |
| Start again | R or Backspace | In the pause | In the pause |
| Next shift, after the end | Enter | **Next shift** | A |
| Sound and music, sounds only, silence | N | Loudspeaker | X, on the title page |

- **A row without a mistake** multiplies the points, up to five times. A mistake takes a part of the row and ten points.
- **Express parcels** have a red ring that runs out. In time, they bring 20 more points.
- **A cage without a mistake** brings 25 more when it is full. A chute is closed while a robot changes its cage.
- **Parcels without an address** must first pass the camera, which reads them.
- **The tunnels** can be stopped to clear the belts. If more than three parcels wait in one, the next goes to another hall and is lost.
- **Night without end** gets faster, and ends with the third mistake.

On an upright phone the camera looks along the hall, and small screens show a larger shape over each parcel. A game that runs late for a few seconds switches to a lighter picture by itself. The star at the top changes it.

## How it is made

Everything is made in code: the hall, the parcels, sounds and music. There are no pictures or models from elsewhere, and the editor makes them in a worker when the example is opened.

| File | |
| --- | --- |
| `src/levels.js` | The routes and the shifts. A hall is a drawing in letters: arrows are belts, stars are sorters, letters are chutes and digits are tunnels. A new shift is a new entry |
| `src/hall.js` | Reads such a drawing: rails, bends, the shortest way to every chute, and which way the floor moves at every point |
| `src/freight.js` | Parcels as boxes that the belts carry, that push each other and turn |
| `src/shift.js` | The rules: what comes when, cages, express, points and stars |
| `src/pilot.js` | Who works behind the title, and through all shifts in the tests |
| `src/layout.js`, `src/looks.js` | What stands where in a hall, the rubber of the belts as one surface, and the light of the night |
| `src/scene.js`, `src/camera.js` | The picture. The camera is as close as it can be with everything in it that matters |
| `src/song.js` | A band that plays all night. More of them join in as the row without a mistake grows |
| `src/display.js`, `src/game.js` | The labels, the controls and the pages |
| `tools/shaders.mjs` | Cardboard with tape, labels and stickers, plastic bags and presents in one shader, belts that run, the tops of the sorters, signs, and the floor |
| `tools/parts.mjs`, `tools/sounds.mjs` | The models and the sounds |

`../Split-Conveyor.game.json` is a small sorting game on the studio's own physics that shows surfaces that move.

`Parcel-Express.js` is the bundled script. Build it again after a change in `src`; a test compares the two. `apps/softn-game/test/parcelExpress.test.ts` works every shift and tries keys, a mouse, fingers and a gamepad.
