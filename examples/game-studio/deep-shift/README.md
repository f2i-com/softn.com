# Deep Shift · Echo Basin

The first truck brings iron. The second can wake the shelf. Cut the roads, manage your fleet and ship 60 structural plates. The evacuation lift then needs **20 spare kW for 15 continuous shift seconds**.

[![Deep Shift title over the working yard](cover.jpg)](https://softn.com/play/deep-shift)

## Open the game

- **[Play Deep Shift](https://softn.com/play/deep-shift)** or [view the game on SoftN](https://softn.com/app/deep-shift).
- **Play the export.** In [SoftN Web](http://localhost:1420/), choose **Open file** and select `examples/game-studio/deep-shift/dist/DeepShift.softn`. A current Chromium browser with graphics acceleration works well. The file runs in the SoftN container.
- **Edit in [Game Studio](http://localhost:1425/game/).** Use **Project menu → Open project** and select `examples/game-studio/deep-shift/DeepShift.game.json`. Press **Play**. Stop to edit, then use **Export** for another playable copy. Studio can reopen the `.softn` too.

For a fresh checkout, use the Node version in `.nvmrc`. From the repository root run `npm ci` and `npm run build:packages`. Start `npm run dev:game` and `npm run dev -w @softn/web` in separate terminals. Use the actual ports Vite prints if the defaults are occupied. No account, external asset server or FMS connection is needed.

## Play on a phone

Transfer the same `DeepShift.softn` to the phone, then use **Open file** in a SoftN player that supports Game Studio 3D. The localhost links above point to the development computer. No separate Android installation is required for the game.

- Portrait uses a bottom sheet. Turn sideways to put the inspector beside the mine. Tap a truck ID in Fleet to centre it and choose its assignment. Swipe up inside the panel for optional statistics.
- Tap the amber objective for the starter cut or use Dig. Tap neighbouring tiles to extend a cut, tap back along the stroke to undo, or drag. Two fingers discard the unconfirmed stroke and move the camera. Rotate with a completed preview open to keep it.
- The speed button cycles 1×, 2× and 4×. Open the route planner using Shelf, Routes or Fleet. Both routes show the cut time and expected disturbance.
- Smaller screens default to Mobile graphics. Under **Menu → Settings → Graphics**, switch to Full to restore fine rock detail and effects for this session. The initial shadow budget stays fixed. Graphics choices do not change the economy or save format.

[Portrait view](dist/portrait.png) · [Landscape dispatch](dist/landscape.png) · [Android WebView capture](dist/android-first-plate.png) · [Mobile result](dist/mobile-victory.png)

## First shift

1. Choose **Start Shift**. Drag across the two outlined blocks with **Dig**, or tap the amber objective to preview both. Confirm. The cutter takes three seconds per tile.
2. In **Fleet**, set H01 to **Auto**. Watch for four ore in the hopper, then a plate moving west along the belt. Tap machines to diagnose a stall.
3. Four plates buy H02. Saving six buys a +24 kW generator. Hired trucks start parked. Put them to work when you need them.
4. Open **Fleet → Route planner**. Iron A only yields 44 plates. For Iron B, a shortcut through the shelf saves distance. At 60% disturbance the crusher slows to half speed until the shelf settles to 30%. Cut **Quiet** to divert loaded traffic. If you assigned a truck to A explicitly, switch to B or Auto.
5. Tap **Lift** to adjust the eight-plate reserve or **Ship now**. At 60 shipped, check **Power**. Park the fleet and stop cutting, turn off the crusher, or supply extra power. Hold the reserve, then choose free play, a replay or a new seam.

## Controls

| Action | Desktop | Gamepad | Touch |
| --- | --- | --- | --- |
| Inspect and pan | I, click or drag | Left stick moves the marker and A selects. Right stick pans | Tap or drag |
| Zoom and rotate | Wheel, Q / E, Home to reset | Triggers, shoulder buttons, press the left stick to reset | Pinch, arrow and home buttons |
| Plan work | D for Dig, B for Build, F for Fleet | D-pad to a tool, then hold A and move the marker | Bottom tools, tap adjacent tiles or drag |
| Follow the hint | Click it | X | Tap it |
| Accept or discard a preview | Enter or Escape | X or B | Confirm or Cancel. A second finger discards the stroke. |
| Buttons and menus | Click | D-pad goes through them, A chooses, B goes back | Tap |
| Time | Space, 1 / 2 / 3 for 1× / 2× / 4× | View, Y for the next speed | Pause and speed controls |
| Options and saving | P or menu | Start | Menu |

With a gamepad a line under the hint says what its buttons do at the moment. Skip hints hides it. On a PlayStation controller A, B, X and Y are Cross, Circle, Square and Triangle, and View is Share. The mouse stays a pointer: it does not turn the view here.

You can queue orders while paused. Resume to apply them in order. On short displays scroll the inspector for extra controls. Use the close button if Studio handles Escape. Settings include mute, reduced motion, low detail and skipping hints.

## Saves

One private local XDB slot autosaves every 30 shift seconds, at victory and on **Save & Exit**. Wait for Resume to appear before closing. Reopen the same file in the same SoftN Web origin and browser profile. In Studio, stop and reopen the existing draft. Importing a new copy gives it fresh test storage. Exports contain the game and schema, never the current shift. If storage fails, play can continue and the menu offers **Retry save**. Damaged or incompatible saves are protected.

## Operate the mine without graphics

The same project and export support a fresh **Echo Basin** shift in the isolated agent runtime. In Game Studio open **Project menu → Agent simulation → Start isolated simulation**. On a supporting player, grant observation, interaction, simulation and reset for the local session. The agent cannot load or modify a player's saved mine. The headless shift starts directly in the mine and waits for commands.

Check `state.publicState` for the current hint, ore, trucks, queues, power and lift totals. This management game has no walking avatar. Select an available `role: "command"` entry in `state.nearby` and send its ID as the `target` of `game.interact`. In Studio use the corresponding **Interact with** button. Orders take effect on the next 100 ms shift tick. A new observation lists any pending orders.

1. Issue `cut_opening` and `assign_H01_auto`. Advance 366 game ticks at 1× for a 6.1 second opening cut.
2. Issue `speed_4` and advance 300 ticks. The first plate is now in stock. Issue `ship` to send it to the lift.
3. Issue `cut_quiet` and `standby_on`. Advance in batches of up to 600 game ticks until `terminal` is true. The final batch stops when 60 plates have shipped and the lift has held 20 spare kW for 15 seconds.
4. Reset to start over. Try `cut_short`, `buy_H02` and `assign_H02_B` once the purchase clears. Compare disturbance and production.

The controller supports the named routes, truck assignments, purchases, a generator site, shipment controls and the standard speeds. Freehand placement, saved shifts and camera controls use regular Play. Agent orders use the same simulation checks and shift clock as the HUD. See [the controller](src/agent.js) and [the browser test](tests/agent.mjs).

## Edit and rebuild

Run from `examples/game-studio/deep-shift` inside the SoftN checkout.

```sh
npm run build
npm test
node tests/agent.mjs
node tests/roundtrip.mjs
node tests/play.mjs web
node tests/persistence.mjs
node tests/mobile-layout.mjs
node tests/mobile.mjs
```

The agent check launches a local Studio server and Chromium with graphics disabled. The last five commands require the two hosts above and Playwright Chromium. See [the verification report](REPORT.md) for full test commands, measurements and remaining limits.

- `npm run build` refreshes the bundled hooks and XDB backend from `src/` and `backend/`, retains the saved scene, validates it and calls the checkout’s Studio exporter. Save Studio scene edits to `DeepShift.game.json` before building. Make lasting script and backend changes in the readable source files.
- `npm run author` **regenerates the entire scene**, including original glTF meshes, preview and WAV sounds from `tools/`. Back up hand edits first. The runtime binds to stable IDs. The map and road positions are governed by `src/scenario.js`.
- Generated exports, screenshots and measurements live in ignored `dist/`. A fresh checkout can recreate the game with `npm run build`. The handoff archive also includes selected captures.

## Known limits

Full-map testing averaged about 56 fps on the test desktop. Phone layouts were exercised in mobile Chromium and an Android 16 emulator. Physical mobile performance and speaker output remain unverified. Haulers can briefly overlap visually when deliveries coincide. This release covers Echo Basin and local seed challenges.
