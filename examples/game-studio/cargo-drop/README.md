# Cargo Drop

You drive the crane of a harbour. The load swings on its ropes, the ship leans to the side where you set it down, and at the end of the time the ship sails with or without its boxes. Three shifts take you from a calm morning over a windy evening to a night of rain. After that there are the rafts: stack five boxes on each, for as long as you can.

Open it in Game Studio with **Examples → Cargo Drop**. `npm run games:build -- cargo-drop` writes `dist/Cargo-Drop.softn` for the player and `dist/Cargo-Drop.game.json` for **Open project**.

## Play

| Action | Keyboard | Gamepad | Touch |
| --- | --- | --- | --- |
| Along the quay and out to sea | W, A, S, D | Left stick | Stick |
| Hoist and lower | Up and Down, or E and Q | Right stick or triggers | Round buttons |
| Let go | Space, Enter | A | Yellow button |
| Slowly | Shift | Shoulder buttons | Lean the stick a little |
| Another view: quay, cabin, along the ship | C | Y | View |
| Sound | N | | |

- **Taking a box.** Lower the yellow frame onto it. It takes hold by itself when it stands on it.
- **The plan.** The white sheet shows the three bays of the ship from behind, with the sea on the left. The yellow place is the next one. A box beside its place pays half.
- **The instrument.** The white outline is where the load belongs, the yellow one where it hangs. Below it stands how far there is to go.
- **Pay.** A quick move, a place hit exactly and a soft landing pay more, and every clean move in a row adds a tenth, up to a half. Knocks, a hard landing and lost boxes cost.
- **Trouble.** Wind pushes light boxes further than heavy ones. The tank must not be knocked. Rain comes with swell, and the ship moves under the load.
- **Rafts.** Set each box flush on the last one. A raft tips to the side of its load, and the higher the stack, the more. The third lost box ends the game.
- **Three classes.** Trainee, Driver and Master differ in how long a load swings, how strong the gusts are and how much time and pay there is.

A game that runs late for a few seconds switches to a lighter picture by itself. The title screen has the setting.

## How it is made

Everything is made in code: the harbour, the containers with their names, the sounds and the music. There are no pictures or models from elsewhere, and the editor makes them in a worker when the example is opened.

| File | |
| --- | --- |
| `src/harbour.js` | Where everything is, in metres. The physics, the models and the shaders all read it |
| `src/crane.js` | Trolley, hoist and ropes. A hanging box is a rigid body that gets the speed its ropes would give it; what it hits is left to the physics of the studio |
| `src/stow.js` | Boxes, trucks, the ship that leans and the rafts. A box is a loose body while it hangs or falls, and part of the ship while it is locked |
| `src/shifts.js`, `src/rules.js` | The plans of the three ships, the classes, pay, damage and the rafts |
| `src/pilot.js` | The driver on the title page, who also works whole shifts in the tests |
| `src/paint.js` | The shader that turns one box into folded, painted, rusty and wet steel |
| `src/sea.js`, `src/quay.js` | Water that mirrors the ship and the lamps, and asphalt with rails, markings and puddles |
| `src/scene.js`, `src/weather.js` | Ropes, wheels, gulls, rain, the glow of lamps, and the marks that help to aim |
| `src/looks.js`, `src/view.js` | The light of the three shifts, and the views |
| `src/display.js`, `src/game.js` | The plan, the instrument and the title, the keys and the scenes |
| `tools/parts.mjs`, `tools/art.mjs`, `tools/sounds.mjs` | The models, the names on the boxes, and the sounds |

`../Resting-Loads.game.json` is a small stacking scene that shows resting contacts and sleep.

`Cargo-Drop.js` is the bundled script. Build it again after a change in `src`; a test compares the two. `apps/softn-game/test/cargoDrop.test.ts` works every shift, fills a raft, loses three boxes and plays with keys, thumbs and a gamepad.
