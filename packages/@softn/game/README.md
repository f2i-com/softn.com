# SoftN Game Studio and 3D SDK

Build a 3D or 2D game in the browser at `/game/` on a SoftN site built from this checkout. The editor needs WebGL 2, and ZIPP uses a worker with OffscreenCanvas for Play. Play and exported games prefer WebGPU. Neither the creator nor the player needs Blender or Godot.

## Run the editor from source

From the repository root, use the Node version in `.nvmrc` and run the following commands. The first two prepare a fresh checkout.

```sh
npm ci
npm run build:packages
npm run dev:game
```

Open [Game Studio on localhost](http://localhost:1425/game/). The combined `npm run dev` gateway also serves `/game/`. The first visit opens **Maple Shrine**. Select **Play**, then hold W to run through the gate and collect your first coin. Collect all five to win. Use WASD or the arrows to move, Space to jump and R to restart. Touch devices have on-screen controls. **Stop** returns to the original scene.

## Agent simulation and manual play

Ordinary `mountGame(canvas, project, hooks)` and React `GameCanvas` still run in real time. To opt in, open **Agent simulation** and enable simulation in exports. The player must also grant each scope. Use disposable local state only. A live backend or a remotely linked level makes this preview unavailable. The [Sinder project and replay](../../../examples/game-studio/sinder/) show the complete flow.

For a local SDK test, run this ES module from the repository root after building the packages.

```js
import { createGameSession, replayGame } from '@softn/game'
import project from './examples/game-studio/sinder/Sinder.game.json' with { type: 'json' }

const session = createGameSession(project, {}, { mode: 'headless', clock: 'manual', seed: 42 })
try {
  await session.ready
  const move = await session.advance(60, ['forward'])
  if (move.state.nearby.some(n => n.id === 'sinder' && n.available)) {
    await session.perform('game.interact', { target: 'sinder' })
  }
  const recording = session.recording()
  console.log((await replayGame(session, recording)).objectives)
} finally {
  session.dispose()
}
```

The two manual modes run the same `Game` and hooks. Supply `{mode: 'rendered', clock: 'manual', canvas}` to draw after each command or `{mode: 'rendered', clock: 'realtime', canvas}` to follow the display. The headless mode requires manual time. It uses CPU transforms, authored glTF bind bounds, physics, navigation and scripts, skipping renderer construction, model draw meshes, particle drawing, terrain tiles, visual post-processing and automatic input. Set `requires` in session options for known dependencies on `gpu-readback`, `unmanaged-dom` or missing `collision-data`. These fail headless startup with `UNSUPPORTED_FEATURE`. Use the sandboxed player for untrusted code. This SDK accepts trusted hook functions and treats source in a project as inert data.

* Await `ready` for the initial script, physics and required scenery. An advance accepts 1–600 integer ticks at 60 Hz. Movement is camera-relative with `forward`, `backward`, `left` and `right`. `jump` fires once per command. The coordinate system is right-handed, Y up, in project units. Player rotation is XYZ Euler angles in radians.
* Read `ticksApplied`, `cancelled` and `state` after every command. A transition, terminal pickup or restart can stop a batch early. Level travel delegates to the existing `LevelSession`. The old run stops at `loading` and the host mounts the next level. Observe its new run before issuing commands.
* Use `session.pause()`, `session.resume()` or pass an `AbortSignal` as the third argument to `advance`. A batch yields every 30 ticks, releases input on every exit and runs no animation frames. A fresh `reset(seed)` constructs a new game. Pass a hook factory instead of an object to recreate script closures at reset. In Studio export `createHooks()` from the game script to supply the same factory.
* Add `interaction: {radius: 1.5, objective: 'meet_sinder', message: 'Welcome!'}` to a scenery node. An optional `requires` names a prerequisite objective, and `again: true` lets it be used more than once. Normal play uses **E** and the same availability check as `game.interact(targetId)`. For custom controllers implement `interactions(game)`, `use(game, targetId)` and `publicState(game)` to expose visible targets and a small, public JSON summary. Keep these reads pure. See the [Skybound controller](../../../examples/game-studio/skybound/src/game.ts).
* Games without a player object can implement `commands(game)` to return a list of orders such as `[{id:'ship',available:true}]`. They appear in `nearby` with `role:'command'` and omit position and distance. Only an explicit `game.interact` target can invoke `use(game, targetId)`. Return `true` from `terminal(game)` when a custom objective should end a manual run. See [Deep Shift](../../../examples/game-studio/deep-shift/src/agent.js).
* Use `game.random()`, `game.after(seconds, callback)` and `game.temporary` for seeded choices, simulated timers and disposable data. A session's recording contains up to 1,024 commands and their SHA-256 public state hashes. It excludes run IDs and wall time from comparison. Supply a verified `projectDigest` and `runtimeBuild` for a packaged script. Set `replayable: false` for uncontrolled inputs, external time or remote data. Script analysis is advisory. Manual replay verifies the project, build and each command's resulting tick and hash. Use `onTick` for per-tick differential testing.

## Explore the workspace

Open **Project menu → Browse examples** or press **Ctrl+K** (**⌘K** on Mac) from the scene. Search by name or feature. Try `cloth` for a soft body or `XDB` for a game that saves scores. Opening an example replaces the current scene. **Undo** restores your previous project.

Use **Search objects** to find an object by name, ID, type or role. Press **Enter** to select the first match and use **Jump to section** in the Inspector to go straight to its settings. On a phone, the buttons at either end of the tabs open the scene list and the Inspector. Tap the exposed viewport to close a panel.

Press **?** in the scene for shortcuts. **Ctrl+Enter** starts or stops play. In the **Backend** tab, press the same shortcut while editing a request body to send the test request.

## Build a game with the Studio agent

In Agent, choose **Game**, say what the game is and choose **Build it**. An idea such as “a 2D platformer” starts from a 2D scene. **More choices** has the language and, under **Best scores**, a database to keep them in. You get a playable starter even without an AI. Connect one in Agent for its edits. You can also import a Game Studio `.game.json` or `.softn` file.

Try asking the agent to “Make a dusk obstacle course. Place five coins along a winding path and add a finish gate. Save my best time in SQLite and check that the game runs.”

* The web agent uses `create_game` for a fresh project, `inspect_game` to find object IDs, and `edit_game` to place or change objects and settings. `upgrade_graphics` gives every object physically based materials and turns on the light, shadows and lens of a finished game without touching its rules. `model_object` builds an object from shapes, cuts and modifiers. `edit_sprites` and `build_level` draw 2D games. It can edit `game.js` or `game.ts` and the API files directly. Keep gameplay in those hooks. The editor builds `sdk.js` for ZIPP.
* Open **Game Studio** from Studio's toolbar or the mobile project menu to edit the scene visually. **Apply changes** returns the edits to the same project as one undo step. The embedded editor leaves your standalone draft alone. If the project changed elsewhere, save a copy from the game menu before closing.
* Use **Run** for the SoftN player or **Download .softn** to download a v2 container. The embedded visual editor expects Game Studio at `/game/` on the same site. In standalone development run `npm run dev:studio` and `npm run dev:game` on their default ports.

## Add an XDB SQLite backend

In Game Studio choose **Backend → Add backend**. Pick a JavaScript or TypeScript handler. For a starter game, leave score saving enabled to submit a score on victory. For a custom game, call the API from your own hooks.

```js
export async function win(game) {
  const response = await fetch('/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Player', score: game.totalScore }),
  });
  if (!response.ok) throw new Error('Could not save this score');
  const { scores } = await response.json();
  console.log(scores);
}
```

**Send request** tests the API. Use `GET /api/scores` to read the ten best results. The starter keeps each player's highest score. **Play** and the API tester share this project's test database. Use **Save game.db** to download a copy. Changing `backend/schema.sql` affects new databases. **Reset test data** replaces only the editor's test database. Opening another file starts a separate test session.

The SDK exports `createGameBackend('ts')` for `project.backend`. Game Studio packages the handler at `backend/index.ts` or `backend/index.js`, the SQL seed and the persistent `game.db` declaration. The player's first run creates its own database. Test scores are excluded. Linked levels use the home game's API and storage.

Local games store results per installation. A shared public leaderboard needs a hosted backend with authenticated players and server-side scoring. Downloadable games contain the backend source and seed, so keep secrets and private data out of them. The frontend accesses the API through ZIPP and cannot fetch the private handler or seed as assets.

For a checkpoint before travel, return `{ status: 200, headers: { 'X-SoftN-Flush': 'sqlite' }, json: { record } }` from the local backend after committing the transaction. The web container's persistent local transport waits for SQLite storage acknowledgement before resolving that successful response. Handle both a rejected fetch and a non-OK response before reporting success. A storage failure can leave the new revision in memory, so re-read before retrying. Normal responses keep asynchronous persistence. Ephemeral hosts, older players and remote servers provide no such storage guarantee. This option grants the frontend no database access.

## Play local sounds

### Without a script

Choose **Scene settings → Sounds → Import sounds**. WAV, MP3, Ogg, M4A and WebM files are recognised by their content. The bar shows how much of the 2 MiB is used. Play a clip with its button, or type over its name to rename it. A new name follows into the music, the objects and Logic, but not into your script. Removing a clip that is in use first lists where.

* **Music** repeats at its own volume for as long as the level is open. It goes on through a restart.
* Select an object and choose **Sound → Clip**. It plays when the game starts, or when the player collects, touches or uses the object. A sound that plays from the start can repeat. **Fades with distance** makes it silent at a distance from the player.
* In Logic, **Play sound** plays a clip once.

```ts
project.music = { clip: 'evening', volume: 0.5 }
lamp.sound = { clip: 'hum', on: 'start', loop: true, volume: 0.8, range: 12 }
coin.sound = { clip: 'ding', on: 'pickup', volume: 1 }
```

`on` is `start`, `pickup`, `touch` or `interact`. `range` is 0.5 to 1000 scene units, and the volume falls with the square of the distance. A scene can have 16 repeating sounds. A clip that is missing plays nothing. An object with a sound stays loaded in a streamed world. Sound never changes the simulation, so a replay without it gives the same result.

In your own page, pass `audio` in the hooks of `mountGame`: an object with `play(source, { volume, loop })` that resolves to `{ handle }`, `stop(handle)` and optional `setGain(handle, volume)`, `pause(handle)` and `resume(handle)`. A game without it is silent. Music and repeating sounds hold still in a pause and go on after it. Without `pause` and `resume` they run on silently.

### From a script

Store short clips in `project.sounds`, a map of up to 64 stable IDs to base64 audio data URLs (WAV, MPEG, Ogg, MP4 or WebM, 2 MiB total encoded text). Start each ID with a letter, then use letters, digits, underscores or hyphens up to 64 characters. Check format support on your target browser. The clips travel with the editable JSON, Play and linked exports. In a ZIPP hook:

```js
const audio = globalThis.softn.audio
audio.play(game.project.sounds.harbour, { loop: true, volume: 0.4 }).then(({ handle }) => {
  if (handle) audio.setGain?.(handle, 0.2)
})
```

Use `setGain(handle, value)` for one active sound and `setVolume(value)` for the master. Each clamps to 0–1. Older players can omit `setGain`. Blocked loops wait for the first key or pointer gesture. Call `audio.stop(handle)` to silence a loop without waiting for page teardown. `audio.pause?.(handle)` holds a sound where it is and `audio.resume?.(handle)` goes on from there. `audio.setRate?.(handle, rate)` plays one sound faster and higher or slower and lower, from 0.25 to 4: with the speed of the wheels, a loop of a motor revs.

## Play two linked levels

Choose **Project menu → Load Wildlight Trail → Play**. Hold W or ↑ down the trail. Once you have four lights, press Space to cross into Wildlight Ridge. Find four more, then press Space to return. The counter at home should read **8 lights**. **Load Wildlight Ridge** also opens the second scene by itself for editing.

### Build a game from Studio exports

1. Create the destination scene with its own player, spawn, camera and script. Use **Save project** to keep its editable source and **Share → Download .softn** to get the playable one.
2. Open the starting project. Under **Scene settings → Linked levels**, enter a unique lowercase ID such as `ridge`. Choose **Embed .softn** and select the destination file. Save and export the starting project. Both files now include the destination. Replacing the original export on disk won't update the embedded copy. Remove it and add the new file under the same ID.
3. In Play, use **Levels** to switch scenes. Turn off **Show Levels menu** to control access entirely from scripts. Reserve `home` for the starting scene. Every scene can reach any ID in the starting project's list. Links inside child files are ignored.

Only include trusted games. Studio runs each level's JavaScript or TypeScript hooks inside a fresh ZIPP page with the **parent's permissions and shared app storage**. One level runs at a time. The parent supplies the SDK and controls. Models, environment maps, world cells, visual graphs and level scripts come from the selected Studio export. The loader ignores child HTML, backends and permission declarations. Use this checkout's updated SoftN runtime and Studio exports. Only Game Studio games are supported.

```js
// Starting level
export function win(game) {
  game.travel('ridge', { keys: 2, hasMap: true })
}
```

```js
// Ridge's script
export function start(game) {
  if (game.stats.hasMap) game.speed += 1
}

export function update(game) {
  if (game.levelId === 'ridge' && game.keys.has('h')) game.travel('home')
}
```

The next scene receives `game.playerId`, `game.previousLevel`, `game.stats` and the cumulative `game.totalScore` before its start hook. The destination's Player object supplies the local appearance, collider and spawn. Use the same model or prefab in each level for a consistent character. Transfer abilities, health and inventory counts in stats. Speed, position, velocity, elapsed time and collected objects belong to the individual scene. Restart resets that scene's `game.score` and pickups. The incoming score and session stats survive. Returning to a scene starts it afresh. Closing the game ends the session.

`game.travel(id, patch)` takes a snapshot, merging the optional patch over the current stats. Use up to 128 finite numbers, booleans or strings of up to 512 characters each. The JSON snapshot is limited to 8,192 characters. Start stat names with a letter. While `game.loadingLevel` is true the simulation pauses. Rejected requests return false and leave the current scene running. Successful ZIPP transitions tear down the caller, so put continuation code in the destination's start hook. For your own JS or React host, provide a `GameHooks.session` with `id`, `levels`, optional incoming `state`, and `open(id, state)` to mount your next project. Pass the received state to its session.

### Load a level on demand

Publish a Studio `.softn` file at a public HTTPS endpoint that returns the original bytes directly. Allow cross-origin GET requests from the player without cookies or redirects. A static file host works. The [sample Node server](../../../examples/game-studio/level-server.mjs) serves only explicitly named files, listens on loopback and prints each path and SHA-256. Put an HTTPS reverse proxy in front of it for a public game.

```sh
node examples/game-studio/level-server.mjs examples/game-studio/dist/Wildlight-Ridge.softn
```

Under **Linked levels**, select **Load via HTTPS**, enter an ID and URL, and choose **Read fingerprint** on the exact local export or paste its SHA-256. Click **Link level**. The parent stores the link and fingerprint. It requests network permission for the host and downloads the level only on travel. A missing grant, changed file or failed fetch leaves the player in the original scene. A child that fails during startup can return the player to home. Republishing different bytes requires updating the fingerprint and exporting the parent again. Keep secrets out of links. Player stats travel within the app and are never sent by the loader.

The browser loader allows up to 24 destinations, 16 MiB per archive and 48 MiB of embedded archives combined. Host and local autosave quotas can be lower. Save the editable project to disk. The 20-second download timeout also applies to custom network adapters.

## Stream landscapes and animate weather

Open **Scene settings → Procedural landscape**. Pick meadow, alpine or autumn, then set a seed, tile size, resolution and focus. A 3×3 or 5×5 grid follows the player or camera and reuses tiles as it moves. The same deterministic field supplies ground collisions beyond the visible grid. The clearing sits at the origin. The optional trail follows Z at X = 0. Grass and trees use GPU instancing and wind deformation. They are decorative. Use authored objects for solid tree trunks and walkable navigation meshes.

```ts
import { createProject, createLandscape, landscapeHeight, createWeather } from '@softn/game'

const project = createProject('High country')
project.landscape = { ...createLandscape('alpine', 37), focus: 'player', trailWidth: 5 }
const ground = landscapeHeight(project.landscape, 0, -30)
project.weather = { ...createWeather('Rain'), wind: [2, 0, 0.4],
  cycle: { target: 'Snow', hold: 12, fade: 4 } }
```

**Scene settings → Weather** controls sunlight, fog, sky, rain, snow and gusts. Try Clear, Dawn, Mist, Rain, Snow, Storm or Dusk. Use `game.setWeather('Dusk', 2)` to blend over two seconds, `game.weatherState()` to inspect wind and progress, and `game.setWeather(null, 1)` to restore the base scene. Precipitation follows the camera and respects visible depth. It does not accumulate, detect roofs or simulate droplet impacts. A visible HDR background takes precedence over the sky colour. F3 reports terrain counts and includes particles before weather intensity masking.

## Animated character detail

Choose **Load Manta School → Play**, press F3 and use WASD or the arrows to swim through 30 animated rays. Under **Scene settings → Character detail** set the middle, far and offscreen animation rates. Defaults are 24, 10 and 3 samples per second. Zero offscreen holds the last pose, which may also freeze a visible shadow. Character detail follows automatic LOD unless overridden. Enable **Keep full detail** on an important character. Players and ragdolls already keep full detail.

Set `project.animationLOD = true` and `project.animationRates = { medium: 24, far: 10, offscreen: 3 }` for explicit control. Gameplay clocks, motion events and bone queries remain live between visual samples. Eligible indexed skins also use reduced geometry at a distance. Morph targets and unsupported layouts retain their original geometry. Identical glTF sources share one exported file. The ZIPP bridge sends changed pose rows. Inspect `game.animationStats` and `game.landscapeStats` in scripts or the F3 overlay in Play.

## Fly Cloud Post

Choose **Project menu → Load Cloud Post**. Hold D or → to fly right, use A or ← to reverse and press Space when the prompt says **Space to deliver**. Visit all six docks, then press R to try again.

Open **Scene settings → Environment** to adjust **World streaming**, **Automatic LOD** and **Occlusion culling**. Press F3 in Play to see cells arrive and retire. Select **Jet 0 → Particles → Collisions** to inspect how spray bounces off a brass sphere and the canal surface. The [Cloud Post project](../../../examples/game-studio/Cloud-Post.ts) builds 497 objects, of which 441 are spatially grouped across 29 cells.

## Try Snowcap Sprint

Open **Project menu → Load Snowcap Sprint** and press **Play**. Carve through the gates with A and D, tuck with W and brake with S. Hold Space before a kicker and let go at its lip. In the air A and D spin and W and S flip, and a landed trick takes time off. The [source](../../../examples/game-studio/snowcap-sprint/README.md) makes the mountain, the woods, the rider and the sounds in code.

### Draw one model many times

In Play and in a `.softn` file the player draws the models of the scene. `game.objects.get(id)` moves, turns and hides such a model, but a script finds no meshes inside it. To draw a hundred of one tree, read the model's own file from the game and make an `InstancedMesh`. The file is `models/<node id>.gltf`:

```js
const answer = await fetch('./models/' + (node.model.archiveId ?? node.id) + '.gltf')
const gltf = JSON.parse(await answer.text())
```

[`arcade/src/models.js`](../../../examples/game-studio/arcade/src/models.js) turns such a file into geometry and materials, and [`arcade/src/many.js`](../../../examples/game-studio/arcade/src/many.js) draws it at a list of places. Snowcap Sprint plants 4,000 trees this way.

## Explore Flutter Meadow

Save your working project first. In the menu beside the project name, choose **Load Flutter Meadow**. Press **Play** and collect five coins. Press **E** to bounce the red ball. The last coin launches the blue ball. Stop the game to edit the same scene.

| Try this | How it works |
| --- | --- |
| Reshape the pond | Select **Meadow → Sculpt terrain**. Drag in the viewport to raise, lower, smooth or flatten the ground. Each stroke is one undo step. The water intersects the terrain and the player follows its surface. Add a new height field from **Primitives → Terrain**. |
| Animate the butterfly | Select **Butterfly** and scrub its imported Flutter clip. Select **Custom pose** in the Clip menu. Choose a wing, click **Key pose** at 0 seconds, scrub to 1 second and edit **Pose rotation Z** to 45°. Return to 0° at 2 seconds. Drag diamonds in the timeline to retime keys. Press **Preview** to play the authored loop. |
| Launch an object | Select **Spring ball → Physics**. Change the mass, friction or bounce. Set a body to Static for a platform or Dynamic for a movable prop. Choose box, sphere or capsule collision and set starting velocity and spin. Set gravity and the flat ground under **Scene settings → Physics**. |
| Write a shader | Select **Lily pond → Material**. Try Toon, Water or Hologram, then Custom. Enter `mix(base, accent, 0.5 + 0.5 * sin(time + p.x * 12.0))` and choose **Apply shader**. A compiler error leaves the previous shader intact. The expression returns a linear RGB vec3. Other inputs are `p` (local position), `n` (view normal), `strength`, `light` and `rim`. |
| Change a rule | Open **Logic** and change **Key pressed** from E to a different key. Add nodes and drag an output to an input. Click a wire to disconnect it. Events include start, update, key press, pickup, contact and win. Conditions have two outputs. Actions control movement, visibility, impulses, animation and speed. An empty graph offers a Shift-to-sprint example. |

### Refresh the example pack from a checkout

After saving the editable projects to the example folders, run these commands at the repository root. The last command overwrites the generated `.softn` copies and verifies the resulting ZIP. It uses Studio's export module and does not execute the examples' scripts. Omit `--reexport` to verify and pack existing exports.

```sh
npm run demo:game
npm pack -w @softn/game --pack-destination examples/game-studio/dist
node examples/game-studio/prefabs.mjs
node examples/game-studio/pack.mjs --reexport
```

## Build a level

1. Open the menu beside the project name and choose **New scene**, or keep the open one. **Collect**, **Platformer** and **Explore** are small finished games to change. **Empty** has light and shadows and nothing else. Add a model or a primitive from **Assets**: **This game** has what the open game is made of, its own models, pictures and sounds with it, and **Ready-made** has models for any game. Click an object in the viewport or its name in the scene tree.
2. Drag to orbit, right-drag to pan and scroll to zoom. Q selects, W moves, E rotates, R scales and F frames the selection. Drag the colored handles or enter numbers in **Transform**. The magnet snaps moves and turns to the steps in the menu beside it, and scale to 0.1. The axes button turns the handles with the object.
3. Select **Primitives → Cube → Edit mesh**. The editor isolates the cube. Click a face, set **Amount** to 0.2, choose **Inset**, then **Extrude**. Choose a vertex in the dropdown to adjust its local coordinates. Select **Done** to return to the scene. Use **OBJ** to download the local mesh. **Import 3D** centers OBJ geometry and fits its longest dimension to one unit.
4. In **Gameplay**, make one object the **Player**. Set coins or other items to **Pickup** and obstacles to **Solid**. Without physics a Solid blocks the player from the side. A player who begins on top of one can walk over it, off it and onto others no higher than the feet. Picking another player changes the previous one to scenery. The eye icon also hides an object from play.
5. In **Scene settings**, adjust the background, sunlight, speed and movement radius. With nothing selected, the view shows that radius as a circle, the area the player cannot leave. Drag its knob to change it. In the camera menu above the viewport, choose **Use view for play** to save your current angle and zoom. **Reset game camera** restores automatic framing.
6. Open **Script** for JavaScript or TypeScript and press **Play** to run the changes. Ctrl+D duplicates a selection, Delete removes it and Ctrl+Z / Ctrl+Y undo and redo.

The standalone editor keeps one working copy in this browser's local storage. **Save project** (Ctrl+S) downloads an editable `.game.json`. **Share → Download .softn** produces a playable archive. SoftN Web's **Open file** and drop zone accept either. Use the exported archive for other SoftN players. Game Studio's **Open project** accepts both formats. It restores game data, models, linked levels, gameplay hooks and the standard backend. New exports also keep modifier stacks, rig data and prefab definitions in `studio-edit.json`. Keep the original source for older exports that only contain evaluated geometry. Use Studio to preserve any custom HTML, SDK, additional files or a different server layout.

With the editor open in two tabs, the first tab to save keeps the browser copy. The other tab stops saving and offers **Load the other version** or **Save this version** as a file. If this release cannot open the browser copy, the editor sets it aside unchanged and offers **Download it** until you remove it.

### Place and arrange objects

- Click an asset to put it on whatever is in the middle of the view, beside what already stands there. Drag it to put it under the pointer: on the ground, on top of an object or against a wall. On a touch screen, tap the asset and then the place.
- **End** drops the selection onto the surface below it, or lifts it out of the floor.
- Select several objects with **Ctrl** or **Shift** in the scene list or the view, with a **Shift**-drag over empty space in the view, or with **Ctrl+A**. Moving, turning, scaling, copying and deleting then apply to all of them, and one **Undo** takes all of it back. The Inspector lines them up or spaces them evenly.
- **Ctrl+C**, **Ctrl+X** and **Ctrl+V** also work between two projects. A copy keeps its links to objects copied with it. In another project, links to anything else are removed.
- Arrow keys move the selection by one step as seen on the screen. **Page Up** and **Page Down** move it up and down.
- **Ctrl+G** puts the selection in a folder of the scene list and **Ctrl+Shift+G** takes it out. A folder is only for the editor. It is saved as `group` on each object, with 1 to 80 characters, and the runtime ignores it.

The snap steps and the choice of axes belong to this browser and are not saved in the project.

### Check a game before playing

A warning sign beside **Play** appears when nobody can be steered, when a pickup lies outside the play area, or when the game camera sees none of your objects. It says what is wrong and offers a fix. **Play** works all the same, and the warnings are repeated in its console.

### Share a game

**Share** has four ways out of the editor. **Publish to SoftN** opens the publish page in a new tab with the game, its name and a 1280 × 800 picture from the game camera filled in. Nothing is public until you publish there. **Download .softn** saves the playable file. **Continue in Agent** and **Continue in Builder** open a separate copy, and **Play in Runtime** runs the finished game.

### Light a scene and frame a shot

Open **Import Blender → Try Moonlight Harbour**. Choose **Scene settings → Lights** and select **Harbour beam**. Click **Aim light**, then drag a coloured arrow in the 3D view. Change the cone's **Half angle** and **Soft edge**. Under **Environment**, lower **Bloom** to zero to compare the lamp silhouettes. **Fill** controls the rim and sky lights. **Distance fog** fades distant geometry toward the selected colour.

The SDK exposes up to eight editable lights in `project.lights`. The first two enabled directional or spot lights with `shadow: true` cast shadows. Positions and targets are world-space points. A zero range disables the cut-off. Point and spot lights use inverse-square attenuation. Change the live Three.js lights through `game.lights.get(id)` in a hook. The following settings use a cool spotlight with a warm background.

```ts
project.sun = 0
project.fill = 0.15
project.background = '#311e24'
project.fog = { color: '#311e24', density: 0.025 }
project.bloom = 0.4
project.lights = [{
  id: 'beam', name: 'Spotlight', type: 'spot', color: '#c9ebff',
  position: [2, 5, 2], target: [0, 0, 0], intensity: 42,
  angle: 32, penumbra: 0.4, range: 12, shadow: true,
}]
project.camera = { position: [7, 4, 12], target: [0, 1, 0], fov: 38 }
```

Save a viewport using **Camera view → Use view for play**, then change **Scene settings → Game camera → Projection**. Perspective uses vertical `fov` in degrees. Set `orthoHeight` to use a parallel view with that height in world units. Both support a saved `up` direction for roll. The game camera may be a Three.js PerspectiveCamera or OrthographicCamera. Check its type before using projection-specific properties.

Bloom spreads highlights over four scales in linear colour. It uses a half-float buffer where available, with an 8-bit fallback. The main image with bloom is capped at 2,097,152 pixels and the renderer skips bloom if the worker cannot reserve space. Leave `bloom` at zero for the lowest cost. Scene lights, shadows and fog apply to standard materials and newly compiled supported material nodes. Older saved GLSL retains its source. To regenerate a saved graph, open **Edit material nodes** and choose **Apply material**. For your own ShaderMaterial program, enable **Scene lights and fog uniforms** (`sceneLights: true`) and use the matching Three shader chunks.

#### Aim the sun and shade a larger world

Under **Scene settings → Environment**, **Sun height °** and **Sun direction °** set where the sun stands. The direction turns from +Z towards +X. **Sun colour** sets its light. While a scene has weather, the weather sets all three.

Sun shadows cover the 14 units around the centre of the scene until you choose **Shadows follow the view**. They then travel with the game camera. **Shadow distance** is how far from the camera they reach, from 5 to 150 units. The shadow map keeps its size, so a shorter distance gives sharper shadows. The covered area moves in whole shadow pixels, which keeps the edges still while the camera moves. Performance quality has a smaller map and covers half the distance. A new scene starts with a distance of 40.

```ts
project.sunDirection = { elevation: 30, azimuth: -60 }
project.sunColor = '#ffd9a0'
project.shadows = { distance: 60 }
```

A script may still move `game.sun`. Its shadows and the sun in a drawn sky follow. Leave these fields out to keep the light and shadows a project already has.

### Upgrade the look of a whole game

**Scene settings → Look → Upgrade the look** changes the light, materials, shadows and lens of every object at once. Rules, scripts, sizes and positions stay as they are, and one Undo takes it back. In code the same step is a pure function.

```js
import { upgradeRendering } from '@softn/game'

const { project: next, changes } = upgradeRendering(project, { style: 'realistic', time: 'golden' })
console.log(changes.join('\n'))
```

`style` is `realistic`, `cinematic`, `stylised` or `fast`. `time` is `day`, `golden`, `dusk`, `overcast`, `night` or `studio`; without it a scene keeps the sky it has. Pass `surfaces: false` to leave materials alone. Fog and mist follow the distance of the camera, so that what the player looks at stays clear.

An environment with `preset: 'sky'` lights the scene with the sky that is drawn, clouds included, in high dynamic range. Load a `.hdr` file under **Environment** to use a photograph instead.

### Choose a surface

A `surface` gives a primitive, a mesh, terrain or a ready-made model colour, normal, roughness and shade maps by name. They are drawn on the player's machine, so a project carries no picture files for them.

```js
wall.surface = { kind: 'brick', second: '#d8d0c4', size: 2, relief: 1.2 }
floor.surface = { kind: 'marble' }
floor.coat = 0.8        // a clear layer on top, 0 to 1
lamp.glow = 3           // light in its own colour, 0 to 20, which bloom picks up
```

`size` is how many units one repeat covers, `second` is the mortar, grout or rust, and `turn` lays boards the other way. The object's own `color`, `roughness` and `metalness` still apply. `surfaceKinds` lists the names. A landscape takes `ground` in the same way: `grass`, `soil`, `sand`, `gravel`, `snow`, `rock` or `stone`.

### Lens and colour

Under **Scene settings → Lens and colour**, choose **Cinema** for a filmic highlight curve or **Miniature** for a shallow depth of field. **Set focus** takes a single reading from an object's position relative to the game camera. **Focus distance** is measured along its view axis. **Sharp range ±** controls how far either side stays sharp. Use **Reset lens** to bypass the lens and grading pass.

```ts
project.lens = {
  filmic: true, exposure: -0.5, edges: 'fast',
  warmth: 0.1, contrast: 1.05, saturation: 1.1, vignette: 0.2,
  aperture: 12, focusDistance: 14, focusRange: 0.7
}
// In the update hook, after moving the camera
game.focusOn('Tug')
```

`game.setLens({ exposure: 0.5 })` changes the running scene. Pass `null` to bypass the effects. Restart restores the saved lens. Exposure is in stops and aperture sets a maximum blur radius of 0–24 pixels at 1080p. Blur and edge smoothing operate on the same linear colour and depth buffers as bloom. Depth comes from the visible surface, so transparent objects and occluded detail can blur differently from a path-traced render. On a GPU reservation failure, rendering falls back to the direct view.

**Edges** chooses how to smooth outlines once a scene uses bloom, occlusion or the lens. Without those effects the renderer smooths them by itself.

| Edges | `project.lens.edges` | What it does |
| --- | --- | --- |
| Off | leave it out | Draws one sample per pixel |
| Fast | `'fast'` | Softens the steps in the finished picture |
| Fine | `'fine'` | Draws four samples per pixel, which also keeps thin rails, wires and leaves whole |

| Temporal | `'temporal'` | Averages a run of pictures, each moved by part of a pixel. It steadies thin wires, shiny specks and the noise of the other effects |

Fine needs about 63 MB more graphics memory at 1600 × 900. Phones, Performance quality and a game without that memory to spare use Fast in its place. The editor chooses Fast when you turn on the first effect. Projects with `antialias: true` keep the filter they were made with.

The rest of the lens works best together with Temporal edges:

| Field of `project.lens` | What it does |
| --- | --- |
| `toneMapping` | `'filmic'`, `'aces'`, `'agx'` or `'neutral'`. How bright light turns into colour on the screen |
| `autoExposure` | 0 to 1. The picture adapts to its own brightness, as an eye does |
| `contactShadows`, `contactDistance` | Small shadows where things touch, and their reach in units |
| `motionBlur` | 0 to 1. The part of a frame the shutter stays open. Each object blurs with its own speed, and a cut of the camera blurs nothing |
| `sunScattering` | 0 to 5. How much of the sun the mist catches, with its shadows as shafts of light |
| `sharpen`, `grain`, `fringe` | 0 to 1 each |

These need WebGPU or WebGL 2 with float buffers. When graphics memory is short they are drawn in a smaller picture, and then with the plain lens. **Fast effects** in Performance quality keeps the light and leaves out the costly parts.

**Supersampling** in the lens panel renders the scene at up to 1.5 times the canvas resolution per axis. The panel shows what is left of that in the current window. The linear colour pass resolves fine details like cables and foliage back to the original size. Set `project.lens.supersample = true` to opt in. Edge smoothing works independently. WebGPU and WebGL 2 keep the existing 3,072 pixel side and 2,097,152 total pixel limits, so large canvases see little or no increase. Performance mode and automatic performance downgrades bypass supersampling. On smaller screens this can cost up to 2.25 times as many shaded pixels. Compare frame times with F3 before enabling it.

### Volumetric fog and screen reflections

Try [Lantern Vale](../../../examples/game-studio/Lantern-Vale.ts). Under **Scene settings → Lens and colour**, increase **Mist density** to scatter light along each camera ray. Set **Layer height** and **Height falloff** to keep mist near the ground. Zero falloff fills the volume uniformly. **Mist distance** limits integration in world units. **Scattering** controls the first three visible, active point or spot lights. The pass uses 16 steps and does not sample shadow maps.

**Reflections** controls a screen-space ray march with depth refinement. Set **Floor only** and enter the floor's world Y to restrict it to upward surfaces within 0.055 units. Otherwise all depth-writing surfaces receive the effect. Reflections can miss thin, hidden or offscreen geometry. For flat surfaces that need offscreen reflections, choose **Material → Shader → Mirror**. Use **Mirror face** to pick the reflecting side in local coordinates. Rotate the object to aim it. For floors use +Y, for walls facing the camera along Z use +Z. **Strength** mixes the reflected colour with the base and **Mirror blur** softens it. The planar camera clips objects behind the surface. The shader assumes a flat face on the local bounding box. Curved reflectors need a different approximation. Set **Environment → Occlusion** above zero to expose **Occlusion radius**. The depth pass works with perspective and orthographic cameras.

```ts
game.setLens({
  mist: 0.04, mistColor: '#665698', mistHeight: 0.4, mistFalloff: 0.58,
  mistDistance: 40, scattering: 1.75,
  reflections: 0.8, reflectionHeight: 0, reflectionDistance: 12, occlusionRadius: 1.1
})
```

### Reflections, sky lighting and particles

Choose **Project menu → Load Mirror Lake → Play**. Use WASD or arrows to sail through the three turquoise stars. In the editor select **Lake → Material** and compare **Reflection**, **Clarity** and **Strength**. These control the reflected image, how much of the scene shows through, and ripple distortion. The [scene source](../../../examples/game-studio/Mirror-Lake.ts) shows the complete setup.

Under **Scene settings → Environment**, pick a sky: **Clear day**, **Clouds**, **Sunset** or **Night**. It is drawn for every pixel, with a sun or moon where the light comes from, soft clouds and haze at the horizon. Water, mirrors and mist show the same sky. Choosing one also sets the sun, the fill light and the colour of existing fog. Adjust it with **Sky above**, **Horizon**, **Cloud amount** and **Cloud drift**. A dark **Sky above** brings out stars. Weather blends in its own colours and brings clouds along with rain and snow. Performance quality leaves out the clouds.

```ts
project.environment = {
  preset: 'sunset', intensity: 0.8, rotation: 0, background: true,
  sky: { style: 'clouds', zenith: '#2b3a73', horizon: '#f2a274', cover: 0.42, drift: 0.6 }
}
project.sunDirection = { elevation: 9, azimuth: -128 }
```

The style is `'clear'` or `'clouds'`. `cover` runs from 0 to 1 and `drift` from 0 to 5. All five fields are needed. A SoftN Runtime from before this sky shows the horizon colour in its place. The preset still lights the objects and fills their reflections. It turns by itself so that its sun matches the light. Without `sky` the preset itself is the background, as before.

For the light alone, try Alpine, Studio, Night or Sunset. **Show sky** switches the background independently of the light on objects. **Sky rotation** moves the light around the scene. **Occlusion** adds screen-space contact shadows based on the depth buffer. It can miss offscreen geometry. Start low and compare corners, feet and props.

WebGPU and WebGL 2 fade contact shadows as the projected **Occlusion radius** shrinks from six to three pixels in the scene texture. This prevents depth rounding from producing dark speckles on distant surfaces. The radius depends on the camera projection and render resolution. An orthographic camera keeps the same projected radius at every distance.

**Import HDR sky** reads a 2∶1 Radiance `.hdr` panorama up to 8192 × 4096 and 32 MB, with standard `-Y +X` orientation. Studio resamples in linear light to 512 × 256 RGBE. Keep the original for higher resolution. A playable export places the panorama in `environment.rgbe` for the ZIPP renderer. The editable project embeds the image. Presets are procedural. No environment downloads are needed.

**Load Lotus Falls** to see three pools at different heights. Enable **Reflect scene** on each Water material. Studio uses the top face of the object's local bounds and follows its tilt, translation and scale. Coplanar tiles share a reflection. Use a separate flat mesh for each surface. Screen-reading materials and transparent particles stay out of the reflection and refraction passes.

**Scene settings → Environment → Reflection planes** sets `project.reflectionPlanes` from 0 (off) to 8. The default is 4. The renderer prioritises large visible surfaces, caps the longest edge at 768 pixels and shares a two-megapixel budget across reflections. If GPU memory is tight it reduces resolution and can skip lower-priority planes. Each active plane renders another view of the scene. Water tiles and solid mirrors share the pool. Transparent objects, other mirrors and materials that sample the scene colour are excluded from the reflected views. Reduce this setting on slower devices.

Select an object and open **Particles**. Choose Fireflies, Sparks, Snow, Spray, Vortex, Nebula, Fireworks or Rain. Enter an exact count beside the slider. Set the seed to repeat a pattern across emitters or leave it on Auto for a stable pattern based on the object ID. Set the start and end colours and sizes to change the effect over each particle's lifetime.

- **Motion & wind** controls drift in local axes, drag, turbulence and rotation around local Y in radians per second.
- **Shape & light** includes disc, glow, star and streak shapes, alpha or additive blending, brightness and opacity.
- For a one-shot impact, enable **Single burst**, clear **Start active** and call `game.emit('impact')` on contact. Call `game.setEmitterEnabled(id, enabled)` to show or hide an emitter.

WebGPU draws camera-facing quads and WebGL 2 draws points. The shader computes motion from a seed and the clock. A stationary emitter with fixed settings sends only its time for animation. Emitters follow the source transform. They use visual sprites, with optional GPU collision surfaces and no persistent trails. Use up to 131,072 particles per emitter and 524,288 across a scene. Large overlapping sprites can consume substantial GPU time. Reduce size, count or overlap first.

#### GPU particle collisions

Expand **Particles → Collisions**. Choose **Add plane** for a floor or sloping surface, or **Add object** to use a scene box or sphere. Each emitter accepts up to four surfaces. **Bounce** controls the normal speed retained and **Friction** removes a fraction of the tangential speed. **Stick** holds the point at the impact and **Kill** hides it for the rest of its lifetime. A hidden box or sphere works as a proxy for a more complex surface.

```ts
const fountain = makeNode('cylinder', 'jet', {
  position: [0, 2, 0],
  particles: {
    ...createParticles('Spray'), seed: 42,
    collisions: [
      { type: 'object', target: 'bowl', bounce: .8, friction: .12 },
      { type: 'plane', normal: [0, 1, 0], height: 0, response: 'kill' }
    ]
  }
})
const bowl = makeNode('sphere', 'bowl', {position: [0, .6, 0], scale: [2, 1, 2]})
```

Planes use a normal and a signed distance from the world origin. Points collide when crossing from the positive side. Box and sphere tests use the current rotation and scale, including stretched spheres. The GPU traces the point centre from birth through bounded flight segments and can handle successive impacts. Moving colliders use their current pose for that replay. There is no per-frame position history or reaction force on rigid bodies. Extreme speeds, long lifetimes or many rapid impacts can exceed the 48-step budget. Keep collision-enabled counts modest and leave the surface list empty for simple effects. F3 counts submitted points before individual impacts or GPU clipping.

```ts
const stars = makeNode('sphere', 'impact', {
  particles: {
    ...createParticles('Fireworks'), disabled: true, seed: 42,
    color: '#fff1a6', endColor: '#ec4b8d', wind: [0.6, 0, 0],
    drag: 0.75, turbulence: 0.08, shape: 'streak', blend: 'additive'
  }
})
```

```ts
import { createParticles, createProject, createShader, makeNode } from '@softn/game'

const level = createProject('Spring')
level.environment = { preset: 'alpine', rotation: 20, intensity: 0.8, background: true }
level.occlusion = 0.6
level.nodes.push(makeNode('box', 'pool', {
  scale: [12, 0.1, 12], color: '#106581', shader: createShader('Water')
}))
level.nodes.push(makeNode('sphere', 'spring', {
  scale: [0.2, 0.2, 0.2], particles: createParticles('Spray')
}))
```

### Create and reuse a prefab

1. Select the object that should be the origin. Open **Project menu → Prefabs**, pick the remaining objects and choose **Create prefab**. Include modifier references, joint targets, wheel visuals and linked IK objects. Scene scripts, Logic and Motion tracks stay in the project.
2. Enter coordinates under **Place at** and select the library item to add a linked copy. To reposition a whole group, select a member, set the coordinates and use **Move this instance here**. Individual transform edits affect the selected part.
3. **Revert** restores one instance. **Apply to all** updates the template and replaces local edits on every copy, keeping their IDs and origin positions. **Unpack** detaches one copy. Deleting a member unpacks the remaining members. Undo restores the group.
4. Download a `.prefab.json` from the library and use **Import prefab** in another project. A `.game.json` retains its templates. The playable archive contains the placed objects with resolved relationships.

```ts
import { createPrefab, createProject, createRagdoll, instantiatePrefab } from '@softn/game'

const scene = createProject('Stunts')
const dummy = createPrefab('Stunt double', createRagdoll(), 'double')
scene.prefabs = [dummy]
scene.physics = { jointIterations: 9 }
scene.nodes.push(...instantiatePrefab(scene, dummy, [0, 4, 0]))
scene.nodes.push(...instantiatePrefab(scene, dummy, [2, 4, 0]))
```

### Bring in textured characters

Choose **Import 3D** and select one glTF 2.0 model. A self-contained `.glb` is easiest. For a separate `.gltf`, select its `.bin` and PNG, JPEG or WebP images in the same picker. Use distinct file names. Resources are embedded locally. The model keeps its glTF materials, skin and animation clips. Choose **Models → Butterfly** for an example without importing a file.

Use uncompressed geometry. The editor supports playback of imported clips and one editable set of pose tracks per model. Rotations interpolate as quaternions. Translation and scale interpolate linearly. Imported glTF models retain their materials and any existing skeleton. Use an editable mesh to build a new skeleton. OBJ supports positions and faces. Material shaders apply to studio shapes, terrain and editable meshes.

Projects support 512 objects and 100,000 polygon corners. Each editable mesh supports 8,192 vertices, 8,192 polygons and 32,768 corners. Each embedded glTF can use up to 16 MB after conversion, with 24 MB across models and shader textures. Prefabs share that budget, counting data the scene already holds once. An older project over it still opens, and accepts changes that do not add to it. **Save project** and **Export** refuse a file over 96 MB, or a prefab library over 64 MB in an export, because it could not be opened again. Each imported model supports 256 bones, 256 clips and 1,024 authored keys. A model can exceed browser local storage. Watch the save indicator and use **Save project** to keep a file copy.

### Combine shapes and hang parts together

Select the shape to keep, then others with Ctrl held. **Unite** makes one solid, **Cut** takes the others away, **Common** keeps what they share and **Join** puts them in one mesh as they are. The first shape keeps its name, place and material.

**Attached to** in the Inspector, or `attach: 'body'` in a project, makes an object follow another one, however deep the chain. A script can still move an attached part, which then keeps its new place on its parent. Players, pickups, terrain and objects with a physics body cannot be attached.

`modelFromParts` builds a mesh from written parts, for tools and agents.

```js
import { modelFromParts } from '@softn/game'

const mug = modelFromParts([
  { shape: 'lathe', profile: [[0, 0], [0.4, 0], [0.42, 1], [0.36, 1], [0.34, 0.08], [0, 0.08]], sides: 40 },
  { shape: 'tube', path: [[0.4, 0.8, 0], [0.7, 0.7, 0], [0.7, 0.35, 0], [0.4, 0.25, 0]], radius: 0.05 },
])
```

## Make a 2D game

Choose **New scene → 2D platformer**, **2D adventure**, **2D shooter** or **Empty 2D**. A project with `flat` is a 2D game: the world lies on X and Y, Z orders what is in front, and the camera looks straight at it.

* **Tiles.** Select the map, pick a tile in the Inspector and drag in the scene. **Shift** paints a block and the map grows where you paint outside it. Each tile may be solid, a platform open from below, a ladder, water, a spring, or hurt.
* **Sprites.** **Edit sprites** draws pixel frames or cuts an imported image into frames. The player shows the clips `idle`, `run`, `jump`, `fall`, `climb` and `swim` by themselves. From the top, `walk-up`, `walk-down` and `walk-side` come first.
* **Enemies and platforms.** Under **Gameplay**, choose what an object does when it is touched and whether it walks, flies there and back, or chases the player.
* **Rules.** **Scene settings → 2D game** has the jump, gravity, lives, camera, shots and lamps.

```js
import { createFlatProject, levelFromText } from '@softn/game'

const { nodes, sprites } = levelFromText({ rows: [
  '..........o.....',
  '.........---....',
  '.P....s.......F.',
  '################',
] })
const project = { ...createFlatProject('blank', 'Hop'), nodes, sprites, flat: { view: 'side', lives: 3, jumps: 2 } }
```

A character that has no meaning is refused, and the message lists the ones that have. In a script, `game.flat` holds the simulation.

```js
export function update(game) {
  const { flat, player } = game
  if (flat.grounded && flat.tileAt(player.position.x, player.position.y - 1) === '%') flat.setTile(player.position.x, player.position.y - 1, '.')
}
export function hurt(game) { game.flat.shake(0.8) }
export function defeat(game, node) { if (game.numbers.get('defeated') === 5) game.finish('win') }
```

`jump()`, `shoot(x, y)`, `hurt()` and `setCheckpoint(x, y)` do what their names say, and `vx`, `vy`, `grounded`, `climbing` and `swimming` tell how the player moves.

## Finish a game without a script

### Let the camera follow the player

Choose **Scene settings → Game camera → Camera**. **Fixed view** is the pose saved with **Use view for play**. The others keep the Player object in the picture.

| Choice | What it does |
| --- | --- |
| Behind the player | Stands behind the way the player faces and turns with it. Straight ahead and straight back leave the view alone. Walking sideways turns it in a wide arc. |
| Beside the player | Keeps one direction, set with **Direction**. Use it for a platformer or an angled view. |
| Above the player | Looks down. A distance of 0 looks straight down. |
| First person | Looks through the player's eyes. W and S walk, A and D turn. With **Look around** on under **Controls**, A and D step aside and the left and right arrows turn. The left stick always steps aside. The player's own model is left out of the picture. |

**Distance** and **Height** are in scene units, measured from the player's origin. **Smoothing** is the number of seconds the camera trails behind. **Avoid walls** brings the camera in front of a body or the ground that would hide the player. It needs a physics scene. **Look through it** shows the opening picture in the viewport. The up key always walks away from the camera.

Nothing has to be set up for these:

* What stands between the camera and the player shrinks out of the way and comes back a moment later, trees of a landscape included. It leaves the picture only. Rules, scripts and physics still have it. The first person view leaves everything in place.
* Over a landscape the camera stays above the ground and looks over hills.
* On a narrow screen the view opens up, so that a phone held upright shows at least 45 degrees from side to side. With a display, choose **Phone upright** under **Display → Screen** and look through the game camera to see it in the viewport. A fixed view keeps its own angle.

```ts
project.camera = {
  position: [8, 8.5, 15], target: [0, 0.3, 0], fov: 50,
  follow: { mode: 'behind', distance: 7, height: 2, smoothing: 0.15, avoidWalls: true }
}
```

`mode` is `behind`, `side`, `above` or `first-person`. `angle` in degrees belongs to `side` and `above`. `position` and `target` are still required. They are used when the scene has no player. Leave out `follow` for a fixed camera.

The camera starts in place on launch, on a restart and in a new level. It moves after physics, the script's `update` and the logic graph. A script that changes `game.camera` keeps it until the next restart. `game.followCamera({ mode: 'above' })` changes the view during play or takes the camera back, and `game.followCamera(null)` leaves it where it is. A first person view needs the Perspective projection.

### Look around, and play with a gamepad or a thumb

**Scene settings → Controls** lists what the keys and the buttons of a gamepad do in this project, the ones your Logic uses included.

* **Look around** turns a camera behind the player, or a first person view. The keys then walk where the camera looks: W and S along the view, A and D aside. In a first person view the left and right arrows turn, so that the keys alone are enough. The other cameras keep their direction.
  * With **Drag**, drag with a finger, or hold the mouse button and move.
  * With **Mouse moves the view**, a click in the game takes the mouse, and every movement turns the view. Escape gives the mouse back and pauses the game. A click goes on. While the mouse is free, the game says **Click to look around**. A finger still drags. Where a browser does not give the game the mouse, dragging works.
* **Gamepad** is on in every game. Turn it off for a game that a gamepad cannot play.
* **Touch stick** replaces the arrow buttons on a touch screen. The stick appears wherever the left thumb lands. Leaning it a little walks slowly.

```ts
project.controls = { look: 'lock', sensitivity: 1, invert: false, stick: true, gamepad: true }
```

`look` is `drag` or `lock`. `sensitivity` is 0.1 to 5, where 1 turns a third of a degree for each pixel of a drag. A mouse that is held turns by two fifths of that, and a gamepad's stick by up to 160° a second. `sensitivity` and `invert` change all three. Without `controls` the keys and the mouse work as before.

A script reads the keys, the stick, the mouse and a gamepad from `game.input`. `moveX` and `moveY` run from -1 to 1, with right and forward positive. `lookX` and `lookY` are the radians turned in this step. `held('jump')` is true while the key or the button is down, and `pressed('jump')` only in the step it went down. The actions are `left`, `right`, `forward`, `backward`, `jump` and `use`.

`device` is what the player used last: `keys`, `touch` or `gamepad`. `nameOf('jump')` is the name of the button for an action on it, such as `Space` or `A / Cross`. It also takes `move`, `look`, `drive`, `brake` and `restart`. Say what to do where that reads as well, and use the name where it does not. A script exports `device(game, device)` to write its line anew when the player changes over:

```js
const hint = game => game.say(game.input.nameOf('jump') + ' to launch');
export const start = hint, device = hint;
```

Both are for the display. A replay always reads `keys`, so nothing in the simulation may depend on them.

For a vehicle, `drive` runs from -1 to 1 with W and S, a stick or the right trigger, and `brake` from 0 to 1 with Space or the left trigger:

```js
export function update(game) {
  const { drive, moveX, brake } = game.input;
  game.physics.setVehicleInput('rover', drive, moveX, brake);
}
```

In your own page, call `game.input.stick(x, y)` and `game.input.look(dx, dy)` from your pointer events. The simulation reads them once per step. `mountGame` reads gamepads by itself, and its `pause()` and `resume()` stop the clock and go on. The `device(game, device)` hook of `mountGame` is the same as a script's.

| Gamepad | What it does |
| --- | --- |
| Left stick, d-pad | Walk. Half a lean walks at half the speed. In a first person view the stick walks sideways too. |
| Right stick | Turns a camera behind the player, or a first person view, with **Look around** off too. |
| A or Cross | Jump, like Space. Presses the button of a title, win or lose screen. |
| X or Square, B or Circle | Use an object, like E. |
| Triggers | Drive and brake through `game.input`. In a project with a vehicle they also press W and S. |
| LB or L1, RB or R1 | Shift, for Logic and scripts that read it. |
| Start | Pauses and goes on. Plays again when the game is over. In the pause, the d-pad chooses a button, A or Cross presses it, and B or Circle goes on. |

With a **Button** on the display, the d-pad chooses among the buttons and A or Cross presses the chosen one, which has an outline. The left stick walks.

Escape pauses a game too. The pause has **Go on** and, unless the project turns restarting off, **Restart**. It lists the controls for the keys, the touch screen or the gamepad, whichever was used last. A game also pauses when its window loses the focus and when the gamepad in use is disconnected. In Game Studio a second Escape stops the game.

Logic and scripts that read `game.keys` see these keys for as long as the button is held. They hear nothing of Start, View, Y or Triangle and pressed sticks. A script exports `gamepad(game, button)` for those: it is called once for each button that goes down in play, and returns `true` to keep that button from the game. The names are `south`, `east`, `west`, `north`, `left-shoulder`, `right-shoulder`, `left-trigger`, `right-trigger`, `select`, `start`, `left-stick`, `right-stick`, `up`, `down`, `left` and `right`.

All connected gamepads act as one. A browser shows a gamepad once a button on it has been pressed. One that the browser does not know has only its left stick, the four main buttons and Start. Headless sessions and replays read none.

### Show a score, a timer and a title screen

Choose **Scene settings → Display** and add an item. Pick its place on the 3 × 3 grid. Items at the same place stack in the order of the list. The viewport shows the display while you edit, in the screen shape you choose under **Screen**, with the touch buttons of a phone where they will be.

| Item | What it shows |
| --- | --- |
| Text | Your words. `{lives}` is replaced by the number called lives. |
| Score | The collected pickups, or a named number with an optional total. |
| Timer | The game time, or a count down. Add a **Timer** in Logic to act when it is over. |
| Bar | How full a named number is. A number starts at 0, so set it with **On start → Set number**. |
| Button | A button for a mouse, a finger or the keyboard. **Button pressed** in Logic answers it. |

A **Title screen** holds the game until the player presses its button. It is skipped when the player arrives from another level. The **Win screen** and **Lose screen** come up when the game ends, and their button starts again. Enter and Space press the button of the screen that is up.

What **On start** says and plays waits for the title screen's button. Music and repeating sounds do not wait. With a display, a message stays for five seconds of play.

```ts
project.hud = {
  items: [
    { id: 'coins', kind: 'score', at: 'top-left', text: 'Coins', number: 'coins', max: 10 },
    { id: 'clock', kind: 'timer', at: 'top-right', from: 90 },
    { id: 'health', kind: 'bar', at: 'top-left', text: 'Health', number: 'health', max: 100, color: '#ff7d6e' },
    { id: 'use', kind: 'button', at: 'bottom-right', text: 'Use' }
  ],
  title: { title: 'Lantern Walk', text: 'Light every lantern.', button: 'Play' },
  win: { title: 'You did it' }
}
```

An item has an `id`, a `kind` (`text`, `score`, `timer`, `bar`, `button`) and a place in `at`. `size` is the text height in pixels from 10 to 96, `color` is `#rrggbb` and `plain` leaves out the dark panel. A display holds up to 24 items. Every text is shown as typed, so tags have no effect. `restart: false` leaves out the Restart button.

With a display, the built-in `#score` line stays empty and `#message` clears itself after five seconds. A project without `hud` keeps both as they were. A script can export `press(game, button)` to answer a button and change numbers with `game.setNumber`. The display belongs to games from the Studio. A page that calls `mountGame` itself draws its own, with `hudText(item, game)` and `hudLevel(item, game)` for the values. An agent simulation has no display and cannot press its buttons.

### Rules in Logic

Open **Logic** and choose **Add node**. These blocks cover the parts of a game that used to need a script.

| Block | What it does |
| --- | --- |
| Button pressed | Fires when the player presses a button of the Display. |
| Player arrives | Fires each time the player comes within a distance of an object. A hidden object can mark a place. |
| Player falls below | Fires each time the player drops under a height. |
| On interact | Fires when the player uses an object that has **Interaction** turned on. |
| Timer | Fires after a number of seconds of game time, once or again and again. |
| On lose | Fires once, when the game is lost. |
| Number is… | Compares a named number and takes the True or False path. |
| By chance | Takes the True path this often. It draws from the game's own random numbers, so a replay repeats it. |
| Show message | Puts up to 200 characters on the message line. Tags show as typed. |
| Play sound | Plays a clip of the project once. |
| Particles | Gives one burst, or starts or stops an object's particles. |
| Wait | Goes on along the same path after some seconds. Up to 16 paths can wait at once. |
| Set number | Sets a named number or adds to it. |
| Win or lose | Ends the run. The first result counts until a restart. Pickups no longer count after it. |
| Restart | Starts the level again before the next step. |
| Go to level | Opens a linked level, or Home. |

A number has a name of up to 24 letters, digits, underscores or hyphens. It starts at 0, goes back on a restart and travels with the player between levels. After a win or a loss the player stops answering the keys. The world goes on, so **On lose → Wait → Restart** gives a second try. An agent's session goes on through such a restart as well. Wires still cannot form a loop. Use a repeating **Timer** instead.

In a physics scene the ground is a flat plane at height 0, also where nothing is drawn. For platforms with gaps to fall into, choose **Scene settings → Physics → Ground → Open space**, or set `project.physics.floor` to `null`. Then **Player falls below → Restart** or **→ Win or lose** answers a fall. In the file the block is `{ id, kind: 'fall', x, y, below: -5 }`, with a height from -10,000 to 10,000.

A script shares the same state. `game.numbers.get('lives')` reads a number and `game.setNumber('lives', 3)` writes one. `game.finish('lose')` ends the run, and `game.outcome` is `'win'`, `'lose'` or undefined. `game.say(text)` shows a message and `game.playSound(clip, volume)` plays a clip. A script can export `lose(game)`, `message(game, text)` and `sound(game, clip, volume)` to hear about them. In your own page, pass `message` in the hooks of `mountGame` to show the text, and `audio` to [play sounds](#play-local-sounds).

## Import a Blender or Godot project

Open the project menu and choose **Import Blender** or **Import Godot**. Use the included example or select local files. Review the object counts and conversion notes, then choose **Open converted scene**. A browser worker handles the conversion. No desktop tools or server uploads are required. Undo restores the previous scene during this session. **Save project** keeps a separate editable copy.

### Blender

**Object actions** import as a sampled scene clip in **Motion**. Studio combines supported object and parent transforms on visible meshes, including animated empty parents, Euler and quaternion rotations, scale and visibility. The keys represent flattened world transforms. Drivers, shape keys, object constraints and animated lights and cameras need rebuilding. Armature pose keys have their own controls.

**Geometry Nodes** are editable modifiers. Choose **Import Blender → Try Coral Foundry** and select **Anemone**. Reduce **Petals** from 14 to 10, then open **Edit geometry graph**. Select the **Crown** group and edit its connections. All calls to that definition change together. **New group** creates a reusable subgraph. **Copy graph from…** makes an independent copy of another object's graph.

The supported nodes include primitives, grids, mesh lines and circles, transforms, Set Position, individual face extrusion, Instance on Points, Realize Instances, Join Geometry and nested groups. Position, index, scalar and vector math and separate/combine XYZ can drive fields. Blender sockets use local Z up and rotations in radians. Studio graphs default to Y up. Keep each graph within 16 groups, 192 nodes and 32 inputs per group. A modifier result can have up to 8,192 vertices and 8,192 faces. Review import notes for skipped operations. Per-face materials and simulation zones need separate conversion.

Try [Mosslight Hollow](../../../examples/game-studio/Mosslight-Hollow.blend). On **Amber freckles** or **Moss**, adjust Seed, Density, Spacing and Size. Each random value is tied to a point ID. To start from your own mesh, add a Geometry Nodes modifier and choose **Replace with preset → Surface scatter**. The SDK equivalent is `createScatterGraph()`.

The importer and editor support Random and Poisson distribution on faces, Mesh to Points on vertices, edges, faces or corners, Points, point and face selection, Delete Geometry, Separate Geometry, ID and Set ID. Drive the results with Random Value, normals, face area, comparisons, boolean math, numeric switches, dot products, distance, length or vector alignment. Axis-angle, vector rotation, rotation composition and inversion can orient repeated instances. The limit is 8,192 candidate points per node before filtering. Poisson spacing uses a minimum-distance grid. Sample order and counts can differ from Blender. Normals are per polygon, and triangulation and edge order can vary.

Try [Celestial Loom](../../../examples/game-studio/Celestial-Loom.blend). On **Aster helix**, adjust Turns, Beads, Rise and Taper. Select **Meridian 0 → Edit geometry graph → Spline path** to move Bézier handles, split a segment or change radius and tilt. To start a new sweep, add a Geometry Nodes modifier and use **Replace with preset → Spiral sweep**.

Studio reads native poly and Bézier curves with round bevel or a leading Geometry Nodes modifier. The graph supports line, circle, spiral, star, rectangle, arc and Bézier primitives, trimming, reversal, cyclic curves, resampling, radius, tilt, curve-to-points, profile sweeps and spline parameter and tangent fields. Named numeric and vector point attributes live within a graph. Use literal names. Source mesh attributes, NURBS, taper objects and custom bevel objects need conversion. Compare twist, interpolation and caps with the source. Export realises the geometry for ZIPP. Keep the editable project to change the curve later.

```ts
import { createGeometryGraph, evaluateGeometryGraph, primitiveMesh } from '@softn/game'

const graph = createGeometryGraph()
graph.groups[0].parameters[0].value = 12
const ring = evaluateGeometryGraph(graph, primitiveMesh('box'))
```

**Save project** retains the graph. The exported `.softn` holds the realised polygon mesh so the game can load it without running a Blender evaluator.

**Blender NLA** imports stacked object, parent and armature motion. Try [Clockwork Carnival](../../../examples/game-studio/Clockwork-Carnival.blend) to scrub the eight-second ride and inspect the fixed camera focus. The importer evaluates nested meta strips, transitions between adjacent actions, solo and mute, repeats, reverse playback, time curves, fades and animated influence. Blend modes include Replace, Add, Subtract, Multiply and Combine.

The reader supports cycles, stepped interpolation, limits, generator and function generator curves, envelopes and supported strip modifiers. Check `Advanced-NLA.blend` and `Object-strips.blend` in the example pack for isolated cases. Studio samples the result into editable object and bone keys. Dense animation can lose detail. Bake noise modifiers and drivers before importing. Sound strips, linked actions and the original NLA stack layout do not transfer. Camera focus uses the saved distance or the initial focus object origin. The f-stop is converted to approximate screen-space blur.

Use **Try Sailboat** for a [Blender 5 example](../../../examples/game-studio/Sailboat.blend) with a three-bone sail and a procedural deck. The reader supports several Blender 3, 4 and 5 polygon layouts, including gzip and Zstandard files. It reconstructs ordinary world transforms and a camera pose. Large meshes and material groups can split into separate objects.

- **Modifiers** preserve an editable stack for supported meshes. Studio handles Array, Bevel, Mirror, Simple Deform, Cast, Screw, Weld, Displace, Smooth, Solidify, Subdivision Surface (Simple or Catmull-Clark) and Triangulate. Bevel uses one straight segment on closed meshes. Seams, masks and creases can differ. Array can use an offset object, fit a length and reuse evaluated meshes as caps. Mirror can use another object’s origin and axes. Skinning, mesh splits and sheared or reflected transforms can require baking the result. Check the conversion notes.
- **Lighting and cameras** use the active scene where available. The reader converts the lens, sensor fit and pixel aspect into vertical framing. Orthographic size, camera roll, sun, point and spot lights, constant world backgrounds, supported temperature and exposure, and direct compositor Fog Glow can transfer. Area lights become broad spots. Camera and light animation, lens shift, procedural skies, colour management and exact light intensity need review. [Moonlight Harbour](../../../examples/game-studio/Moonlight-Harbour.blend) shows the conversion. Earlier built-in Blender examples retain their original 32° Studio framing when loaded through the sample buttons. Opening their files directly uses the recorded lens. For image-based lighting, open **Try Solarium** or connect a packed equirectangular Radiance `.hdr` Environment Texture directly to World → Background. The importer reads static strength and supported Mapping Z rotation and reduces the sky to at most 512 × 256.
- **Armatures** retain the rest skeleton and up to four influences per vertex. Studio samples supported actions and NLA strips on a supported bound mesh into editable rotation, translation and scale keys. For layered actions it uses the first matching strip. Select **Sunset sail** and scrub the three-second loop, then use **Edit rig** to inspect weights. The reader supports legacy and layered actions up to 300 seconds and 1,024 pose keys per model. Curves and inherited scale can differ. spline IK, drivers, shape keys, standalone armatures, external libraries and Python need separate work. Skinned surfaces use base colour, metallic and roughness values. For additional baked clips use glTF.
- **Materials** expand supported nested shader groups into editable per-instance nodes. Principled, Diffuse, Glass, Glossy, Toon, Velvet, Transparent and Emission can feed Mix Shader and Add Shader. Other operations include Brick, Vector Rotate, Geometry, Vector Math, Map Range, Voronoi F1/F2, colour adjustments, Fresnel, Layer Weight, bump and tangent-space normals. Shared outputs are reused within an instance. Projected UVs, lighting, transparency, procedural textures and blend modes are approximations. Unsupported networks fall back to plain materials.

### Link geometry and import constrained poses

Choose **Import Blender → Try Windmill**. Set **Hub → Rotation Z** to 60 degrees. The three arrays on Blades, Timber and Tips follow the hub. Choose **Blades → Modifiers → Array** to switch the offset to **Local transform**. Unrepresented targets such as Blender empties keep their local reference frame. Removing an offset or mirror target freezes its frame. Removing a cap detaches it.

Choose **Fence** to change the fitted array length and inspect **Start cap** and **End cap**. Adjust the bevel on **Fence cap** to change both ends. Caps use the evaluated mesh in local coordinates and the array material. Studio rejects circular cap dependencies. Array welding is unsupported.

Select **Ribbon** and scrub the three-second animation. The **Live constraints** stack runs after the pose keys on each animation update. Try muting or moving an entry to see how Copy Rotation, Limit Rotation and Damped Track interact. The stack also supports Copy Location, Copy Scale, Copy Transforms (Replace), Limit Location and Limit Scale. Blender import orders supported bone dependencies and samples underlying pose channels and influence curves independently. Connected bones keep their head on the parent. Local, rig and world values on imported rules use the original Blender axes.

### Live IK and animation constraints

Open **Import Blender → Try Beacon**. Select **Arm → Live constraints → Move target**. Drag the cyan sphere in the viewport, even with playback paused. The four parts of the crane share that target. Press **Play** and use WASD or the arrow keys to place it on the illuminated pad. The sample adds [a short controller](../../../examples/game-studio/Beacon.js) to [the Blender scene](../../../examples/game-studio/Beacon.blend). Choosing the raw file imports the art and rig alone.

On a bound mesh, choose **Custom pose** if it has other clips. In **Live constraints** select the end bone under **Add to**, choose **Inverse kinematics** and click **Add**. Set the chain length including the selected bone. Choose a bone or scene object, edit a rig-space point or use **Create target object** to make a movable sphere. A pole guides the bend. **Influence** scales the rule. Click **Key weight**, move along the timeline and adjust **Weight** to animate the multiplier. Click a point on the curve to revisit a key. Edit the base pose in **Animation**.

For example, when a custom rig's first two bones form a limb and the scene contains an object with ID `goal`, a script can install the following rule. The time values are in seconds and the pole is in rig coordinates.

```js
export function start(game) {
  game.setAnimation('arm', {
    clip: -1, time: 0, duration: 2, playing: true, loop: false,
    constraints: [{
      type: 'ik', bone: 1, chain: 2, target: 'goal', pole: [0, 0, 2],
      weights: [[0, 0], [0.5, 1]],
    }],
  })
}
```

Move `game.objects.get('goal').position` in your update hook. Read the solved world-space tip with `game.bonePosition('arm', 1, true)` or omit the final argument for the head. Use `game.setConstraint('arm', 0, { influence: 0.5 })` for runtime changes. The SDK also exports `solvePose` for inspecting a pose without rendering.

- A model supports up to 64 ordered rules and 2,048 weight keys. Rig edits remap references by bone identity. Removing a target object removes dependent rules. Removing a pole reverts to automatic bending.
- IK preserves lengths by default. It solves free two-link chains analytically and uses iterative passes for longer or constrained chains up to 32 links. Set `maxStretch` from 1 to 10 and give each flexible link an `ikJoints` entry, for example `{ bone: 0, stretch: 0.8, lock: 3, limits: 4, min: [0,0,-83], max: [0,0,83] }`. X, Y and Z use mask bits 1, 2 and 4. Locks preserve the animated input. Limits are in degrees from the bind pose. Stretch applies beyond normal reach. Coupled limits, stiffness, shear, pole roll and orientation goals can differ from Blender.
- Choose **Import Blender → Try Sun Chaser → Sprout → Live constraints** to inspect a [working rig](../../../examples/game-studio/Sun-Chaser.blend). Its two shoots use `lockedTrack` to aim `axis` by rotating about `lockAxis`. Press Play, hold A for the first drop and D for the next two. The [controller](../../../examples/game-studio/Sun-Chaser.js) checks the solved tip. Try reducing **Max length** to 1 to see how it affects the game.
- Imported mesh targets can follow gameplay. Empties and unavailable objects use their saved world matrices until retargeted. Standalone object animation is omitted. glTF joint tips are inferred from the first bone child or local Y. Use **Custom pose** to solve constraints on inspected skins.

In the SDK, use `modifierReference(owner, target)` for a linked frame and `modifierPatch(control, items, nodes)` to evaluate the stack. Call `refreshModifierDependencies(nextNodes, previousNodes)` after an immutable scene edit to resolve dependent meshes in order. Studio does this automatically. Play and Export use the evaluated result.

### Edit a modifier stack and material

Try [Candy Tower](../../../examples/game-studio/Candy-Tower.blend) from **Import Blender**. **Left cane** combines twist and bend. **Berry ribbon** uses Screw, **Jelly bean 0** uses Cast and **Marshmallow** uses Weld and Displace. In the SDK these operations use `deform`, `screw`, `cast`, `weld` and `displace`. Displace supports constant local displacement. Vertex masks are omitted, and edge-only Screw profiles become polygon meshes with the operation applied.

1. In Sailboat, select **Deck → Modifiers → Array**. Adjust **Count**, toggle a modifier, reorder it with the arrows or add another. **Edit mesh** shows the original plank. Choose **Done** to recompute the whole deck. **Apply first** bakes the first operation into the source mesh. **Apply stack** keeps the visible result and clears the stack. Each stack holds up to 32 modifiers.
2. Select **Edit material nodes** on Deck or Bay. For a new primitive use **Create material nodes**. Drag a wire from an output to an input or click each socket in order. Click a wire to disconnect it. Select the colour ramp and adjust its stops. For an animated example choose **Moving bands** and compare the object and sphere previews.
3. Choose **Apply material**, then **Save project**. The project retains the control mesh, ordered modifiers, graph layout and rig. The exported `.softn` includes evaluated geometry, compiled material programs, skins and pose keys for the ZIPP player. Applying hand-edited GLSL replaces the graph on that object.

For a new surface choose the **Porcelain tiles** preset in the node editor. Change the brick dimensions and mortar, rotate the pattern and inspect the bump and glossy shading. Wave supports rings and bands with sine, saw and triangle profiles. Gradient has seven modes and Color ramp has five interpolations. Glossy is isotropic. Geometry exposes world positions and view-space directions.

### Refractive materials

Choose **Load Glass Reef → Diving lens → Edit material nodes** or apply the **Sea glass** preset to a primitive. On Glass, change IOR to control the bend, Thickness for the path length and Roughness for blur. Color controls how much light survives one world unit of travel. Normal changes the surface direction. Preview Reflectance to inspect Fresnel reflection. The Blender reader converts supported Glass, Refraction and transmitting Principled materials, including a connected Thickness input on Material Output.

Studio, the SDK and the updated ZIPP renderer share one linear, mipmapped view of the opaque scene per frame for these materials. The capture is capped at 1,048,576 pixels and 2,048 pixels on either side. It excludes transparent and screen-reading surfaces. Reflections use approximate lighting. Overlapping glass, off-screen objects and exact ray paths through solid meshes are outside this model. Glass falls back to tint and opacity if capture is unavailable.

For custom GLSL enable **Sample scene colour** or set `program.sceneColor = true`. Declare `uniform sampler2D softnSceneColor;`, `uniform vec2 softnViewport;` and `uniform float softnSceneReady;`. Sample at `gl_FragCoord.xy / softnViewport` when readiness is greater than 0.5. In a custom Three.js loop use `renderGameFrame(renderer, scene, camera)` and release the renderer with `disposeGameRenderer(renderer)`. Studio and `play` handle both for you.

Try **Import Blender → Try Orrery** for a larger graph. On **Azure planet → Edit material nodes**, use **Find node** to frame Voronoi. Set **Preview** to Distance to inspect the texture before shading. Select **Full material** to return. **Apply material** always saves the complete graph. Green sockets accept shader outputs. Connecting one to Material output overrides the built-in surface. Try the **Glazed cells** preset to make a new layered surface.

On **Ember moon**, the two Image nodes use different texture slots. Use sRGB for colour and **Linear data** for normal or roughness maps. Image nodes can reuse the same slot. A slot change affects all nodes using it.

Each material supports one Surface, up to 128 nodes, chains of up to 32 links and four packed image textures. Cycles are rejected. The SDK uses linear colour components. Recompute the shader with the latest vertices when changing mesh bounds.

```ts
import {
  createMaterialGraph, createModifier, makeNode, materialNode,
  materialShader, modifierPatch, primitiveMesh, setMaterialLink,
} from '@softn/game';

const array = createModifier('array');
array.count = 5;
const shape = modifierPatch(primitiveMesh('box'), [createModifier('bevel'), array]);
let graph = createMaterialGraph();
graph.nodes.push(materialNode('Noise', 'noise', 0, 220));
graph = setMaterialLink(graph, 'surface', 'Base color', { node: 'noise', port: 'Color' });
const deck = makeNode('mesh', 'deck', {
  ...shape, shader: materialShader(graph, shape.mesh.vertices),
});
```

### Godot

For **AnimationPlayer**, try [Orbit Works](../../../examples/game-studio/Orbit-Works.zip) under **Import Godot**. Compare `works.scn` with `works.tscn`. Open **Motion → Motion layer** to switch between the shuttle, dock and generator. Press Space at the prompt three times to dock the loads. [Star Port](../../../examples/game-studio/Star-Port.zip) demonstrates a single player.

The importer maps up to 16 players to independently timed graphs with a combined limit of 65,536 keys. It reads library names, position, rotation, scale and visibility, including supported legacy Spatial transforms. Parent motion, cubic and eased interpolation and supported Bézier curves are sampled into editable keys. Ping-pong clips include the return trip. Full-weight override layers replace earlier values for the channels they write. Check overlapping parent and child animation by eye. Bone transform tracks need unambiguous matching glTF joints. A standalone Skeleton3D, audio and compressed tracks need separate work.

**Animation layers** are available under **Motion → Layer mix**. Try [Signal Forge](../../../examples/game-studio/Signal-Forge.zip). Press Space on the green signal three times. Inspect **Input layers** on the blend and **Clip events** on the underlying clip. Studio reads Add2/3 and Blend2/3 track filters. Additive transforms use the first frame of the imported RESET clip when available. Channels without a reference fall back to the scene or bind pose. Reorder layers to change the evaluation order.

```ts
// Set on a motion graph before constructing the game.
graph.layer = {
  mode: 'additive', weight: 0.8,
  mask: [{ node: 'actor', channels: [], bones: [2, 3] }]
}
graph.clips[0].events = [{ time: 0.25, name: 'step', args: ['left'] }]

// In the game's script
export function motionEvent(game, event) {
  if (event.name === 'step') console.log(event.layer, event.clip, event.args)
}
```

Use `game.setMotionWeight(0.5, layerId)` to blend an independent layer or inspect `game.motionEvents()` for this update. Omitting a mask allows all tracks. An empty channel list targets bones alone. Events fire as playback crosses a marker. Seeks and muted layers skip delivery. Use up to 256 sorted markers per clip, eight scalar arguments per marker, 64 deliveries per clock and 128 per update. Imported method calls require supported translated handlers. Review the generated script if you change event names.

Try [Beacon Bay](../../../examples/game-studio/Beacon-Bay.zip) for a **Transition** with named inputs and a separate **TimeSeek** branch. Press D to aim right, then Space to signal. Aim left twice with A, signalling each time. Select **Motion** and inspect the Compass and Flash mixes.

```ts
// In a game hook. For a secondary animation layer pass the layer ID last.
game.setMotionInput('Beacon/Compass', 'East')
game.seekMotionInput('Beacon/Flash', 0.12)
const status = game.motionState()
const compass = status?.inputs['Beacon/Compass']
const flashSeconds = status?.times['Beacon/Flash']
```

A selector supports up to 32 inputs with individual clocks, reset and synchronisation, self-restart, auto-advance, loop breaking and interrupted crossfades. Fades are linear and limited to 60 seconds. Conversion notes flag custom curves. Seeking skips events in the jumped interval. A discrete 1D or 2D blend picks the nearest point and either restarts it or carries the previous playback time. Translated GDScript can request a transition by literal input name, compare current state names, read the current index or set a seek request.

Try [Neon Vault](../../../examples/game-studio/Neon-Vault.zip) for a masked additive **OneShot** with **TimeScale** inputs and a custom RESET pose. In Motion, use **Fire**, **Fade out** or **Abort**. In Play, hold S to slow the course and press Space on green. The SDK exposes `game.requestMotion(state, 'fire', layerId)`, with `'fadeOut'` and `'abort'` available, and `game.motionState(layerId)?.shots`. Omit the layer ID for the primary graph. A one-shot supports one action clip, linear fades and fixed repeat delays. Live time scaling supports forward speeds from 0 to 16. Negative speed, randomised restart delays and more complex action branches need adaptation.

**Godot 4 AnimationTree** supports nested state machines, BlendTree connections, Blend2, Blend3 and continuous 1D and 2D blend spaces. Choose **Import Godot → Try Sky Courier**. Open **Motion → Blend hierarchy** to inspect Cruise/Bank and Cruise/Updraft. Use **Nest blend** to insert a child mix. The meters show the combined contribution of each clip across branches. Play with A and D, then press Space at each ring to enter the Rush state.

A state's `clip` supplies the cycle length. Each point's `clip` in `blend` or `blend2D` can name a clip or another state. Use `motionInputs(graph, stateName)` for safe choices. Circular references are rejected. Each layer allows 32 levels, 32 points per mix, 128 states, 64 parameters and 256 transitions. Try the `Drift-Drive.scn` and `Drift-Bay.tscn` files in the pack to compare nested and single spaces.

The first active tree on each player starts automatically. Use `game.travelMotion('Rush')` to follow connected transitions by lowest total priority, breaking ties by edge count. An unreachable destination starts directly. Transitions support fades, exit times, synchronisation, manual travel and parameter conditions. Translated GDScript can read and set supported `parameters/…` paths, toggle `active` and call playback methods such as `travel`, `start` and `stop` with literal paths and state names.

Studio flattens nested machines into named states. Clips within a mix share a normalised phase. Custom triangles are rebuilt, grouped exits are approximate and the root End state is omitted. Reversed leaves, custom leaf timelines, unsupported filter combinations and expression transitions appear in the conversion notes. Review the retained clips when a tree cannot be represented.

Supported GDScript calls include `play` with a literal clip name and optional blend time, resume via `play()`, `pause`, `stop`, `seek`, `queue`, `clear_queue`, `has_animation` and `is_playing`. Use `speed_scale` (0–16), `assigned_animation`, `get_playing_speed()`, `get_current_animation_position()` and `get_current_animation_length()` to control or inspect playback. Translated controllers can react to `animation_started`, `animation_changed` and `animation_finished` and wait for supported signals with `await`. Check the conversion notes for omitted operations.

**WorldEnvironment** can load a referenced local `.hdr` panorama. Include the image in the project archive alongside the scene and resources. Studio approximates procedural sky colours, energy, yaw, ambient occlusion strength and radius, screen reflections and volumetric fog. Review the result under **Scene settings → Environment**. Camera attributes can set the sharp interval or physical focus distance. Studio maps supported tone mapping, brightness, contrast and saturation to **Lens and colour**. Exposure and blur are approximate.

Use **Try Crystal Isles** for a [Godot 4.5.1 example](../../../examples/game-studio/Crystal-Isles.zip). The binary and text entry scenes both use the floating crystal's script and shader. For your own project choose a folder or ZIP containing `project.godot`, scenes, resources, scripts, shaders and dependencies. The importer also accepts individual files. Pick the entry scene before opening.

- **Scenes** include text scenes and resources, plus supported Godot 3/4 `.scn` and `.res` binary records through format 6. RSRC and RSCC support uncompressed data, Zstandard, zlib and gzip. Unsupported variants and compression methods can prevent a file from opening. These are source projects. Exported PCKs, imported GPU buffers, arbitrary ArrayMesh payloads and compiled scripts are outside the reader.
- **Objects** include nested scenes, primitives, glTF and OBJ references, surface materials, cameras, lights, rigid bodies, areas and common collision settings. Capsule shapes, AnimatableBody3D and frozen kinematic bodies are supported. Studio preserves up to eight supported offset box, sphere and capsule shapes on a body with one visual. Multiple visuals can split the body. Check shape placement and scaled radii after import. Pin, hinge and slider joints need centred primitive bodies and a free dynamic endpoint. Sliders lock rotation and use Studio damping and restitution. Verify anchors, motors, damping, gravity, camera framing and collision bounds after import. Studio flattens transforms and uses one joint per dynamic body.
- **Materials** on Godot primitives and supported meshes include StandardMaterial3D, ORMMaterial3D and legacy SpatialMaterial. Local PNG, JPEG and WebP maps can feed editable albedo, normal, emission, occlusion, roughness and metallic inputs. Separate scalar maps can be packed to fit four image slots, each up to 512 pixels per side. UV1 tiling and offset, nearest sampling, clamping, unlit output and alpha masks are supported. Occlusion darkens the colour. Complex blends use approximations. Imported glTF uses its own materials.
- **Cameras and lighting** preserve vertical perspective or orthographic framing, roll, parent transforms and directional, omni and spot sources. Horizontal framing assumes 16:9. WorldEnvironment supports background, ambient energy, exponential distance fog and glow. Light falloff and shadow softness can differ. Use **Import Godot → Try Neon Run** to inspect the [text and binary versions](../../../examples/game-studio/Neon-Run.zip) of a night race. Press Space, then steer with A and D.
- **Motion** maps rigid-body linear and angular axis locks, plus StaticBody constant linear and angular velocity, into Studio physics. Animated surfaces, custom physics integration and Godot-specific solver tuning need review.
- **Scripts** translate a bounded subset of attached and embedded GDScript into JavaScript in **Script**. Supported callbacks include `_ready`, `_process`, `_physics_process`, `_input` and `_unhandled_input`. Scripts can control their own visual or reference named nodes with `$Path`, `get_node` and `@onready`. The translator handles exported numbers, branches, ternaries, numeric enums, `match`, scalar and vector operations, transforms, visibility, impulses, persistent forces, helper functions and multiline calls. Arrays and dictionaries support mutation and up to 64 homogeneous scalar or vector entries. Bounded loops over collections, ranges, child nodes and groups support `break` and `continue`. Child and group queries resolve at import for supported visual nodes. One plain-text Label can drive the message HUD. Recursion, arbitrary dynamic lookups, autoloads, C# and full UI scenes need manual work. The importer never executes the original script.
- **Inheritance** supports project-local `extends` with a relative path, a `res://` script path or a unique `class_name`. Inherited exports, signals and method overrides, `super()`, `super.method()` and `return await` are translated. Chains are limited to eight levels and controllers to 512 statements. General class instantiation and dynamic dispatch are unsupported.
- **Coroutines and tweens** support `await` on supported signals, timers, frame steps, helper calls and tween completion. Sequential and parallel property tweens animate position, rotation, rotation in degrees, scale and individual axes with linear, sine, quadratic or cubic transitions. Use named tween variables. Limits include 64 suspended calls and 64 concurrent tweens with up to 64 steps each. In **Import Godot → Try Echo Garden**, watch the pads, then play back the sequence with the left, right, up and right arrows. Press Space after the first win, then play right, up, right and left when prompted. [The project](../../../examples/game-studio/Echo-Garden.zip) contains text and binary scenes.
- **Signals and input** include direct scene connections, named handlers connected or disconnected from translated methods, custom signal arguments, Timer timeouts, body and area contact events, group checks and keyboard actions from `project.godot`. Try **Import Godot → Try Signal Relay**. The red ball crosses a sensor, a custom signal moves the gold ball up and a timer completes the lift. Tap **B** five times to reach the ring and light the beacon. Both scene formats run the same scripts. The two process callbacks run once per game update after physics. Key changes are sampled per update, timers fire at most once per update and synchronous deliveries are capped at 128 per update. Supported connections include `bind`, `unbind`, `CONNECT_ONE_SHOT` and `CONNECT_DEFERRED`, including simple binds and flags from text and binary scenes. Deferred signals and `call_deferred` on translated helpers share a queue of up to 128 calls per update after tweens. Calls queued during delivery wait until the next update. Reentrant signal delivery and arbitrary Callables are unsupported.
- **Shaders** convert embedded and referenced spatial shaders with vertex and fragment stages, common built-ins, world and camera transforms, scalar, vector and matrix uniforms, varyings, helper functions and up to four local image samplers. Supported screen reads include `hint_screen_texture`, `SCREEN_TEXTURE`, `SCREEN_UV`, `VIEWPORT_SIZE` and `textureLod`. Constant integer `for` loops support up to 64 iterations each within the translation budget. The editor exposes both GLSL stages and parameters prefixed with `gd_`. Matrix parameters use separate column vectors. Lighting and UVs may differ. Dynamic loops, preprocessor directives, custom light stages and depth or normal buffer reads need manual translation. When available, the worker checks compilation in WebGL 2 and replaces failed programs with a plain material. Only import trusted projects. Shaders use your GPU while editing, and translated gameplay runs in ZIPP on Play and in the exported game.

Input and expanded project data are capped at 128 MB with at most 4,096 supported Godot files. Individual binary resources are limited to 32 MB. The editor's object and geometry limits still apply. Review conversion notes and rebuild missing interactions in **Logic** or **Script**.

## Rig an editable mesh

1. Choose **Primitives → Sphere** or select an editable mesh, then click **Create rig**. A two-bone chain starts along the longest axis. Edit the names, add or remove bones and choose an earlier bone as a parent. A bone with no parent is a root.
2. Pick a joint, choose **Move head** or **Move tail** and drag the axes. The head is the rotation pivot. Numeric fields use local mesh coordinates. Drag empty space to orbit.
3. **Weights** shows the active bone's influence from blue to orange. Set weight and brush radius, then drag across the mesh. Alt-drag orbits. You can also choose a numbered vertex and set its influence exactly. Manual edits turn off automatic recalculation. **Auto weights** recomputes a distance-based blend of the nearest four bones.
4. Click **Bind skin**. In the Timeline select a bone, use **Key pose**, scrub to another time, then adjust **Pose rotation**, **Pose translation** or **Pose scale**. Translation offsets the local bind position. Scale multiplies the local bind scale. Select **Preview** to play. **Edit rig** revises the armature and retains keys on surviving joints. The glTF button downloads the skin in its bind pose. The editable project retains the authored animation and source mesh.

The SDK accepts up to 128 authored bones per rig. Bone endpoints are in mesh space, and parent indices precede children. Binding bakes the visible mesh and replaces the stack and procedural shader with a skin using the base material. Save a project copy first if you need to revise those settings later.

```ts
import { bindRig, createRig, makeNode, primitiveMesh } from '@softn/game';

const mesh = primitiveMesh('sphere');
const rig = createRig(mesh, 3, 1);
const actor = bindRig(makeNode('mesh', 'actor', { mesh }), rig);
actor.animation!.playing = true;
actor.animation!.keys = [
  { bone: 1, time: 0, rotation: [0,0,0] },
  { bone: 1, time: 1, rotation: [0,0,40], translation: [0,.1,0], scale: [1,1.1,1] },
  { bone: 1, time: 2, rotation: [0,0,0] },
];
```

## State machines, blends and root motion

Open **Load Trailrunner** and choose **Trail fox → Motion**. Select **Running** to edit how the speed parameter blends Trot and Dash. Choose a clip to scrub and edit its transform keys. Add states and transitions, set an optional normalized exit time and change the fade duration in seconds. Use **Copy bone keys** to add the selected model's authored pose track.

Each motion graph has its own playback clock. A state can select a clip, blend along a 1D axis or mix clips across a 2D plane. The reference clip defines cycle length. A transition can crossfade between states. Root motion extracts translation from an object or a root bone, with a selectable axis mask (X = 1, Y = 2, Z = 4). Local motion follows the actor's orientation. Use a single controller for the actor's movement to avoid adding automatic player speed or physics displacement twice. Root rotation extraction is unavailable.

**Load Compass Run → North star → Motion**. Use **Move points** to place up to 32 clips. Switch to **Test blend** and drag the preview cursor between the points to see the contributing clips and weights. Inside a triangle, the weights come from its three corners. Outside the hull the cursor samples the nearest edge. Collinear points blend along their line. The clips share a normalised playback phase.

For a custom state, supply `blend2D` in place of `blend`. The following example assumes clips named Idle, Right and Forward and parameters named strafe and forward.

```ts
const state = {
  name: 'Move', clip: 'Idle',
  blend2D: { x: 'strafe', y: 'forward', points: [
    { x: 0, y: 0, clip: 'Idle' },
    { x: 1, y: 0, clip: 'Right' },
    { x: 0, y: 1, clip: 'Forward' }
  ] }
}
```

Set the two values with `game.setMotionParameter('strafe', 0.25)` and `game.setMotionParameter('forward', 0.5)`. Inspect `game.motionState()?.weights` for the resulting clip names and weights.

```js
// In Trailrunner's Script tab
export function start(game) {
  game.playMotion('Running', 0.2)
}
export function update(game) {
  game.setMotionParameter('speed', game.keys.has('shift') ? 2 : 1)
}
```

`game.motionState()` reports the cursor, duration, playback flags, parameter values and any transition. Call `game.pauseMotion()`, `game.seekMotion(seconds)` and `game.playMotion()` to scrub and resume.

For an extra player use its stable `id` from `project.motionLayers` as the final argument to `playMotion(name, fade, id)`, `pauseMotion(id)`, `seekMotion(seconds, id)`, `setMotionSpeed(speed, id)`, `setMotionParameter(name, value, id)` or `motionState(id)`. Omit the ID for the main player. **Logic → Scene motion** also lets you target a layer.

## Explore Motion Lab

Choose **Load Motion Lab** and press **Play**. E pushes the pendulum, Space launches the spring and R resets the scene. The pad is a sensor. Open **Logic** to follow its contact event to an impulse, **Physics** on a moving ball to inspect its joint, or **Edit rig** on the pennant to explore a weighted mesh.

- Under **Physics**, select a dynamic body and expand **Joint**. A pivot holds two points together, distance maintains their separation, a rope sets a maximum and a spring pulls toward a rest length. Each dynamic body owns up to one joint. Attach it to a second body or the world. Connected bodies skip mutual collisions unless enabled. Deleting a target detaches its joints. Duplicates start unattached.
- Body anchors are offsets from the body's centre, expressed in local axes and measured in world units. Without a target, the target anchor is a world position. Rest length defaults to the initial separation. Spring defaults are 40 N/m stiffness and 5 N·s/m damping.
- **Response → Sensor** detects contacts without pushing. Select one of eight layers and set **Collision layers** on both bodies. Each mask must include the other body's layer. Ground and terrain use separate collision rules. Adjust linear and angular drag independently.

```ts
const bob = makeNode('sphere', 'bob', {
  position: [0,1,0],
  body: {
    type: 'dynamic', shape: 'sphere', velocity: [2,0,0], linearDamping: 0.1,
    layer: 1, mask: 255, continuous: true,
    joint: { type: 'rope', targetAnchor: [0,3,0], length: 2 },
  },
});
```

## Moving platforms

Open `Ferry-Crossing.game.json` from the example pack and choose **Play**. Hold D or the right arrow to board the ferry and ride the gold lift. Press Space to collect the high coin. Use A or the left arrow to return, and R to reset.

- **Pilot** uses a capsule along its local Y axis. The radius defaults to the smallest half-extent of the body. Set `capsuleRadius` in world units to override it. Capsules participate in contacts, sensors, sweeps, raycasts and sphere overlaps.
- **Cloud ferry** is a kinematic body. Velocity and spin move it without gravity or impulses. The player inherits the motion of the supporting platform. `support(id)` returns its object ID, `null` for the floor or `undefined` in the air.
- **Gold elevator** uses a slider. Its local axis defines the direction of travel. Limits and `sliderPosition(id)` use signed world distances relative to the target anchor. Motor speed is in world units per second. The default maximum force is 100 newtons.

```ts
const physics = game.physics;
const aboard = physics.support('pilot') === 'ferry';
physics.setVelocity('ferry', [aboard ? 1 : 0, 0, 0]);
const travel = physics.sliderPosition('lift') ?? 0;
physics.setMotor('lift', travel < 1.6 ? 2 : 0, 250);
```

## Resting contacts

Open `Resting-Loads.game.json` from the example pack and choose **Play**. Move the carriage with A and D, then press Space or Down to drop a load. Let each load settle before dropping the next. The controller reads impact impulse and waits for the boxes to sleep. Press R to retry.

Rotating box faces and ground contacts can supply several points per collision. The solver reuses recent impulses for stable stacks. **Scene settings → Physics → Box iterations** sets `physics.solverIterations` from 3 to 24, default 12. **Allow sleep** sets `body.canSleep`. Players, sensors, jointed and driven bodies stay active. Impulses and support motion wake connected resting bodies.

Use `game.physics.sleeping(id)` and `game.physics.wake(id)` when physics is active. `game.physics.contactsFor(id)` returns snapshots from the last fixed step. Events can include `point`, `pointCount` and `normalImpulse` in N·s. Other shapes and edge contacts can use a single point.

## Compound colliders

Open `Tilting-Board.game.json` from the example pack and choose **Play**. Follow the prompts with D, W, A, W and D to guide the pearl through all five markers. Change direction after collecting each marker. Select **Jade board → Physics → Collider → Compound** to inspect the seven shapes that move together. Select a numbered part to edit its size, offset and rotation. Add or duplicate parts up to a total of eight.

Custom colliders replace automatic visual bounds. Dimensions and offsets use world units along the local axes, independent of visual scale. Rotations use XYZ degrees. Capsule height includes both caps. Dynamic bodies use equal density across parts to compute their centre of mass and inertia. Overlapping regions count twice. A body pair produces one begin and end event. Use `colliderA` and `colliderB` on a contact or `collider` on a ray hit to identify the first relevant zero-based part.

```ts
const cart = makeNode('box', 'cart', {
  body: {
    type: 'dynamic', mass: 2, gravityScale: 0.6,
    colliders: [
      { shape: 'box', size: [1.5, 0.3, 1] },
      { shape: 'capsule', radius: 0.16, height: 1.2,
        offset: [0, 0.4, -0.4], rotation: [0, 0, 90] },
    ],
  },
});
```

Set `game.physics.paused = true` to hold a result pose while the camera, scripts and input keep running. Set it to `false` to resume from that pose. Physics skips the paused time and resumes automatically on restart. This controls the whole physics world, including vehicles and soft bodies.

In a game hook, `game.physics.setForce('cart', [4, 0, 0])` sets a sustained force in newtons. An optional third argument applies it at a world point. `game.physics.setTorque('cart', [0, 1, 0])` sets sustained torque in N·m. Set either vector to zero to stop that input. Restart clears the inputs. Body gravity scale defaults to 1 and can be negative.

## Moving surfaces

Open `Split-Conveyor.game.json` from the example pack and choose **Play**. Hold A or D to route each parcel to the matching chute. Release between parcels. The order is A, D, D, A. Inspect **Mint · parcel 1 → Physics** for the locks and **Split conveyor** for surface velocity. The [editable project](../../../examples/game-studio/Split-Conveyor.game.json) includes its controller.

Dynamic bodies support `lockLinearAxes` and `lockAngularAxes` as three booleans in world X, Y, Z order. For side-on motion, set `lockLinearAxes: [false,false,true]` and `lockAngularAxes: [true,true,false]`. Full `lockRotation` still locks all spin. `linearDampingAxes` and `angularDampingAxes` supply additional damping on each world axis in the range 0–100.

On static bodies set `surfaceVelocity` in world units per second and `surfaceAngularVelocity` in radians per second. Contact friction carries other bodies while the static geometry stays in place. For a moving platform whose geometry travels, use a kinematic body. In a game hook call `game.physics.setSurfaceVelocity('belt', [2,0,0])` or `game.physics.setSurfaceAngularVelocity('disc', [0,1,0])`. Inspect `surfaceVelocity(id, worldPoint)` for the combined speed at a contact and `surfaceAngularVelocity(id)` for spin.

## Choosing the renderer

Open **Scene settings → Environment → Play renderer**. The default **WebGPU preferred** applies to Play and exported games on the updated ZIPP runtime. Run on HTTPS or localhost. Check the renderer below the preview or press **F3** during play. A browser can provide a software WebGPU adapter. In that case Automatic resolution starts at 75% and shadow maps are capped at 512 pixels.

WebGPU renders water and mirrors from clipped cameras, sharing one offscreen image across coplanar tiles. Try **Mirror Lake**, then **Lotus Falls** for pools at different heights. In **Glass Reef** the lens reads the opaque scene colour. Screen-space reflections use visible depth and can miss hidden or grazing geometry. Use a planar mirror when an object behind the camera needs to appear in the reflection. Depth of field and lit mist use the same scene colour and depth buffers.

The worker translates supported Studio material graphs and shader expressions to WGSL. This includes common Principled, mapped textures, noise, glass, emission and screen reads. WebGPU lighting, roughness and transmission can look different from the GLSL versions. Unrecognised graphs or custom GLSL, unavailable adapters and device loss switch the same game to WebGL 2. F3 shows the reason. Choose **WebGL 2** to skip WebGPU setup or compare the lighting on both renderers. The editing viewport and direct browser calls to `mountGame` or React's `GameCanvas` outside ZIPP use WebGL 2.

For custom ZIPP bundles, set `project.renderer` to `'auto'` or `'webgl2'`. Import `studioRenderSettings` from `@softn/game` and write `JSON.stringify(studioRenderSettings(project))` to `studio-render.json` at the root of the archive. Studio writes this file on export. The worker uses it to start the renderer alongside the game, then checks the live scene as it changes. Only the worker owns the GPU device. The SDK's `frameTiming` hook reports the active `renderer` and optional `fallback` reason.

### Shader preparation across launches

After a game uses bloom, presentation, lens effects, cloth or GPU visibility, SoftN saves their variant names in a small IndexedDB plan. The next launch can compile those built-in pipelines asynchronously on the new device during startup. A first draw that arrives early uses the ordinary on-demand path. The visibility pass uses direct draws until its compute pipeline is ready. Lens-only views skip the four bloom textures. Switching every post effect off releases the offscreen targets.

A plan contains no shader source, compiled binaries or game data. SoftN keeps up to 64 plans per browser origin, scoped by the host to the app or draft, renderer URL and post-processing configuration. Reloading a saved draft keeps its identity. Opening a new copy gets a separate plan. Temporary gallery play and nested apps skip persistence. Container hosts can set `modelCacheScope: false` to disable persistence for both shader plans and model buffers. Storage failures do not prevent play.

The worker also keeps up to 48 generated shader modules per device, with a total limit of 524,288 characters of source. Identical WGSL can reuse a module after unloading and returning to a cell. Closing the player releases those handles. In F3, **warm hits** shows how many prewarmed pipelines the game has used on this launch. **Ready** shows how many are waiting for first use. **Module hits** shows how often the device reused the same shader module. The SDK exposes these counters in `frameTiming` under `shaderCache.warmPipelines`, `readyPipelines` and `moduleHits`.

## Checking frame time

An exported Studio script may define `export function frameTiming(frame)` for individual samples in Play and SoftN Web. Intervals are in milliseconds. F3 toggles the built-in overlay independently of the script callback. Omit the hook in a release that does not collect timings.

Press **F3** in Play or a freshly exported game to show or hide frame statistics. Each sample covers at least half a second. **p95** is the frame interval that 95% of updates meet or beat. **Peak** is the longest interval in that sample. **Over 25 ms** counts how many intervals exceeded 1.5 frames at a 60 Hz target. **Busiest tick** shows the largest sum of Update and Submit in that window, with its two components. The interval ends when a tick starts, so the longest interval and the busiest CPU tick can occur at different times. Resuming from a Studio pause or restarting the game excludes the gap from both game time and the measurements. **Update** includes scripts and simulation, including the **Physics** figure. **Submit** measures CPU time preparing and issuing draw commands. On the next line, **Cull** shows CPU visibility checks, **Draw list** includes level of detail and batching, and **Renderer** covers the renderer call, including ZIPP synchronisation. The SDK exposes these portions as `drawTiming.cull`, `drawTiming.list` and `drawTiming.renderer` on each frame timing sample. Restoring temporary draw state and rounding can cause small differences from the total. GPU rendering, presentation and scheduling can add time to the frame. In JavaScript or React, use the optional `frameTiming` game hook for individual samples in milliseconds. **Reused** counts updates for which the ZIPP renderer could keep the existing image on screen. FPS counts game updates including those frames.

**Scene settings → Environment → Play resolution** defaults to Automatic. Four consecutive slow frames or sustained uneven frame times reduce the drawing-buffer dimensions to 75% or 50%. Recovery tolerates occasional jitter. If a higher resolution immediately slows the game again, the player waits longer before retrying. Resuming play or restarting clears old timing samples. The camera framing, HTML controls and editor viewport keep their size. When the canvas itself changes size, the player preserves a scripted camera’s pose, field of view and zoom. Orthographic views keep their vertical span and horizontal centre. An untouched default camera still backs up in portrait mode. Choose Full, 75% or 50% to lock the scale, or set `project.renderScale` between 0.5 and 1.

**Play effects** works independently of resolution. Automatic and Performance draw just the outside of opaque standard, Toon and expression-shaded closed primitives, except for objects whose bounding sphere contains the camera at startup. Choosing sides once avoids recompiling those shaders during resolution changes. Choose Full when the camera will move inside objects or when you want original shadow and effect detail. Performance limits dynamic shadow maps to 512 pixels per side and uses fewer bloom, depth-of-field, contact shadow, reflection and mist samples. Automatic reduces this sampling only below full resolution. Set `project.playQuality` to `'full'` or `'performance'`, or omit it for Automatic. F3 shows the current mode.

Short keyboard and touch presses reach the next update even when released between display frames. For custom controls, call `game.setKey(' ', true)` on press and `game.setKey(' ', false)` on release. Call `game.clearInput()` when leaving the game. If you suspend a mounted SDK player in your own host, dispatch `new Event('softn:pause')` on its canvas before stopping the frame loop. That clears controls and resets the frame clock. Studio handles this automatically.

If physics dominates, inspect the number of moving bodies and constraint iterations. **Scene settings → Physics → Physics tick rate** controls the fixed timestep. The default is 120 Hz, up to 12 steps per frame. Stunt Lab and Puppet Lab select `physics.tickRate: 60` and three joint passes, halving the tick count for the same elapsed time. A larger step can change impacts and joint motion. Keep 120 Hz for stiff springs, fast collisions or precision-sensitive rigs. If update time stays low while frame time is high, compare Full and 50% resolution, then try fewer reflection planes or lighter lens effects. See the [benchmark guide](./bench/README.md) for browser and solver measurements and commands.

### Scheduling background work

**Scene settings → Environment → Adaptive frame budget** is on by default. Mounted games watch frame intervals and CPU time spent updating and submitting frames, even with F3 closed. They aim for 60 FPS, reducing the allowance for background tasks from 2 ms to as little as 0.35 ms on slow frames. The allowance rises gradually after healthy frames. This also works with a fixed render resolution. The physics tick rate, movement and collision rules stay the same.

Cleanup and cell loading share a starting time. The opening area gets at least 1.35 ms of scheduling allowance. When the background budget falls below 0.75 ms, the player reserves at least 1 ms from that shared start for required scenery. This keeps nearby cells progressing when previous draws have used the available frame time. Speculative loading and cleanup keep their smaller allowance.

During travel the player checks up to four available nearby cells, prioritising finished cells and giving a shorter job a turn every third update. A normal update can advance two stages with at most one new read, 32 newly built objects and one whole cell attached. A direction change cancels work outside the new loading area. During sustained load, the player checks for speculative work at least once every four frames. It also shortens background mesh simplification tasks. Time targets can be exceeded by an individual operation. F3 and `frameTiming` show the current allowance (`budgetMs`). Set `project.adaptiveBudget = false` to use the fixed scheduling limits.

### Preparing physics

**Scene settings → Physics → Asynchronous physics setup** is enabled by default. With at least 12 rigid bodies or any soft body, Play, exports, `mountGame` and React prepare the simulation in short tasks at startup and on restart. Tasks set up collision shapes, spatial trees, soft bodies, joints and vehicles. Scripts start after preparation, with the game clock at zero. Movement keys and touch controls still held when setup finishes are available on the first update. Taps released during setup are discarded. Cloth, rope and soft surfaces reuse their distance constraints on restart when the original transform, mode, stiffness and bend are unchanged. WebGPU cloth can reset its particle state in the existing buffers while the geometry and storage layout remain compatible. F3 reports how many tasks ran and the longest slice. A slice targets at most 2 ms and can overrun.

Use `hooks.physicsProgress` for approximate progress from 0 to 1. The initial `session.ready` promise resolves to true after the start hooks run, resolves to false on early disposal and rejects on a deferred startup error. Synchronous errors can still throw from `mountGame`. Use `game.preparingPhysics` during a restart and `game.physicsPreparation` for the latest timing. Waiting for all scenery is separate. Each accepted restart increments `game.runId`. A restart inside a pickup or collision callback ends that run’s update immediately.

```ts
const session = mountGame(canvas, project, {
  physicsProgress: value => showLoading(Math.round(value * 100))
})
if (await session.ready) {
  await session.game.worldReady()
}
```

For synchronous setup set `project.asyncPhysics = false`. Manually stepped `new Game(project)` sessions always prepare synchronously.

### Streaming a world

In **Scene settings → Environment**, enable **World streaming** and choose a cell width from 4 to 512 world units. The world is divided along X and Z. The radius is a count of neighbours in each direction. With a radius of two, the game requests up to a 5 × 5 square of nonempty cells, nearest first, with up to four concurrent reads. A one-cell retention margin avoids repeatedly loading the same area at a boundary. Set **Stream around** to Camera or Player. If there is no player, the camera supplies the location.

The editable document and editor retain the complete layout. In Play and exported games, `scene.json` contains resident nodes and the cell index. The game reads `world/<x>_<z>.json` from its own archive as needed. The archive downloads as a unit. Splitting cells reduces the live scene, geometry and guest parsing work. An in-memory SDK project without a cell index keeps synchronous access to its editable nodes.

**Incremental activation** is enabled by default for archived worlds in Studio Play, Runtime and `mountGame`. The first view waits for a complete scenery cell. The remaining cells appear over successive frames, with nearby cells requested first. A restart uses the same process, even when every starting cell is cached. The player aims for about 2 ms of activation work per update, stopping after four jobs, two cell attachments or 32 newly attached objects. Restoring a cached cell ends the update’s activation work so the renderer can prepare its draw buffers. A single cell always attaches as a unit and can exceed those targets. Keep high-detail scenery distributed across cells.

ZIPP can now decode large scenery files between frames on the game worker. New exports use whitespace to mark boundaries in the same JSON arrays that the editor and older players read. This covers cells with at least 64 nodes, 16,384 characters or meshes with more than 128 vertices or faces. Each callback checks the adaptive time budget between records or groups of 128 mesh rows. Plain scenery also runs object validation in groups of 16. Linked objects and meshes keep whole-cell resource checks. Older compact files still parse in a single operation on the worker, so re-export to get the smaller steps.

ZIPP prepares large static polygon meshes from archived cells in short callbacks on the game worker. A mesh qualifies at 256 vertices or 64 faces. One cell at a time can use this path for validation, triangulation, UVs, normals and bounds. Each callback checks the adaptive time budget between chunks and yields after at most 32 chunks. Turning away cancels obsolete work. An explicit `worldReady()` can finish required work synchronously, including while timers are paused.

Mounted games request their first archived cells after the start hooks choose the player or camera position. Read `game.activating` to tell whether the starting area is still loading. To wait for the full starting view, disable **Incremental activation** or set `project.streaming.incremental = false`. Manually stepped `new Game(project)` sessions keep their existing restart behaviour unless you explicitly set `incremental: true`. Always-loaded objects, scripts and physics stay resident.

**Incremental unloading** removes departing cells from rendering and object lookup immediately. Archived worlds then release ordinary static meshes and instance batches over subsequent updates, aiming for 16 meshes or 1 ms per update. Cancelled predictive builds of more than 16 objects use the same queue. The queue holds up to 256 meshes with 4 MiB of private buffers. Overflow, complex objects such as model hierarchies and scene teardown use immediate disposal. Shared geometry stays in its scene pool. Disable **Incremental unloading** or set `project.streaming.incrementalUnload = false` for synchronous cleanup.

During play the SDK looks one cell beyond the active radius in the direction of travel once the focus crosses the halfway mark. It can read a large cell in advance and prepares up to 128 objects across the approaching edge. These objects stay outside the live scene. Reversing direction or leaving the scene cancels obsolete work. Failed speculative reads can be retried when the cell becomes necessary.

**Predictive cache** is on by default in archived worlds. ZIPP can start loading one approaching static glTF model per update and hold up to four speculative templates with source files up to 1 MiB each. Larger models load on demand. On quiet updates the game prepares fresh copies of recently visited scenery, favouring the starting area. The scene retains at most 32 cells of source text (512 Ki characters total) and up to 256 detached objects with 4 MiB of unshared geometry. Live game changes to those objects disappear on unload. The cache is released when the scene closes.

Press F3 to see offline cells, ready objects and cumulative hits. These correspond to `game.worldStats.cachedCells`, `cachedObjects` and `cacheHits`. A hit means a required cell was restored from memory. Set `project.streaming.cache = false` to disable reuse and model prediction while keeping ordinary directional cell reads. Custom loaders and in-memory projects bypass this cache.

Each ordinary update can start a read, validate a cell, build objects, prepare rendering data or publish a complete cell. Construction yields after 32 objects or about 2 ms, whichever comes first. In ZIPP, cells with 64 or more objects also spread instance grouping, level of detail and occlusion setup across updates. The game sees all objects together once the cell is ready. A reversal discards unneeded work. If a script observes Three.js addition events, the game uses the ordinary attachment path so callbacks can change the objects. A single mesh, spatial split or final publication can still exceed the target. Keep high-detail scenery distributed across cells and allow extra radius for fast travel.

On ZIPP with WebGPU, the renderer prepares hidden particle bursts and unseen instanced scenery in the background. The SDK can send one detached polygon mesh per draw for early upload. The worker writes at most 256 KiB per task with a 2 ms target. It can queue 32 geometries. Only complete, unchanged vertex or index buffers are reused. Unsupported layouts, attributes above 4 MiB and early draws use the normal Three.js upload path. WebGL 2 keeps on-demand uploads. Re-export existing games to include the new SDK streaming code.

**Persistent models** work on both renderers. On a secure origin with IndexedDB and Web Crypto, the worker caches binary GLB data for self-contained glTF 2.0 models with a single embedded buffer. It verifies each hit against the game archive and creates fresh instances and animation state. The limit is 8 MiB per GLB, 32 entries and 32 MiB total per browser origin. Older entries are evicted first. An unsupported model, unavailable storage or slow read falls back to the ordinary loader. This cache does not replace downloading the game archive.

Each saved Studio draft has its own cache identity. Temporary previews and nested apps skip persistent caching. Runtime uses the app storage scope. Container hosts can disable persistence for models with `modelCacheScope: false`. The **Predictive cache** checkbox controls in-memory scenery reuse separately.

Static scenery can stream, including standard primitives, polygon meshes and static glTFs. Physics bodies, gameplay roles, terrain, navigation nodes, shaders, emitters, animation and collision targets stay loaded. Use **Gameplay → Always loaded** or `node.resident = true` on objects accessed by scripts, especially at startup, or on a large surface that spans many cells. Streaming uses the object's origin. Set the radius to cover the visible distance and likely camera motion. A streamed object's runtime changes disappear when its cell unloads. Look it up again by ID after returning.

```ts
project.streaming = {cellSize: 24, radius: 2, focus: 'camera'}
project.sharePrimitives = true
project.autoLOD = true
project.lodBias = 1
project.occlusionCulling = true
const { game } = mountGame(canvas, project)
game.camera.position.x = 144
game.updateWorld()       // automatic inside a normal game step
await game.worldReady()  // waits for required cells to finish loading and attaching
if (game.worldStats.errors) game.retryWorld()
```

For an indexed runtime scene in a JavaScript or React host, supply `hooks.loadWorldCell(path, cell, signal)` to return a promise of game nodes from your asset store. Pass the optional `signal` to `fetch` to cancel obsolete transfers where supported. Two-argument loaders continue to work. The SDK checks IDs and positions against the index and ignores stale results, including after disposal.

`game.worldStats.pending` counts required cells through publication. Neither this count nor `worldReady()` includes speculative work. Use `worldReady()` for explicit loading points such as a teleport. It completes required work without waiting for further game steps, so calling it every frame bypasses the play budget. Check `game.worldStats.errors` after it resolves and call `game.retryWorld()` to retry failed cells.

Keep the editable project as the source for further exports. Scripts should use `game.objects` to query live objects because `game.project.nodes` in an exported game contains only the resident definitions.

### Automatic level of detail

**Automatic LOD** and **Occlusion culling** default to on in a streamed project and off in other projects. Both can be set independently. LOD selects high, medium or low detail using projected size, including camera zoom and perspective depth. The changeover ranges straddle roughly 15% and 4% of the vertical view. Different thresholds moving in and out reduce flicker. Raise **Detail bias** to keep more detail or enable **Gameplay → Keep full detail** for an individual object.

Spheres, cylinders and cones use lower segment counts. CPU selection uses separate batches for the different levels. Dense static, plain polygon meshes use vertex clustering when it reduces triangle count. Clustering can lose thin features, so pin precision models at full detail. Terrain, skinned models, glTFs, custom shaders and deforming soft bodies keep their geometry. Mesh editing, physics and scripts keep the authored geometry. F3's **triangles saved** and high, medium and low counts cover CPU selection before hardware culling and additional passes.

With **GPU instancing**, **Automatic LOD** and **GPU visibility culling** enabled, ZIPP WebGPU selects detail for eligible spheres, cylinders and cones in the main view. Each shape shares one geometry containing all three levels. The visibility shader selects a level for each instance and places visible transforms and colours in the corresponding indirect draw. Per-object history preserves the changeover thresholds when siblings disappear or return. F3's **GPU LOD** and `frameTiming`'s `visibility.lodInstances` count submissions before culling. The game does not read back per-level counts. Pinned objects keep full detail. WebGL 2 and projects with GPU culling disabled keep CPU selection.

In ZIPP, the original polygon mesh remains visible while the game worker simplifies it in short timer callbacks. Each callback targets 2 ms and processes up to 2,048 faces or clustering operations. Up to 32 meshes can wait, with one active simplification at a time. Moving closer, editing or unloading a mesh cancels obsolete work. Manually rendered SDK scenes still simplify synchronously. F3 shows peak queue sizes during each sample. Read `game.worldStats.simplifying` and `game.worldStats.unloading` for current counts.

### Occlusion culling

Opaque standard box meshes, including rotated walls, provide occluding silhouettes. The renderer projects up to 12 covering walls from up to 36 eligible candidates. With three or more walls it groups their projections by screen column, so an object only checks walls that could cover its centre. It still tests the entire conservative bound before hiding anything. It only skips an object entirely behind a covering silhouette. Transparent surfaces, unsupported shapes and ambiguous cases stay visible. The pass preserves potential shadow casters and skips culling during active planar reflections. The separate **Occlusion** slider controls screen-space contact shading.

Use `game.worldStats` or `frameTiming({world})` to read high, medium and low counts (`near`, `medium`, `far`), `trianglesSaved`, `occluders`, `occluded`, total and loaded cells (`cells`, `loaded`), streamed `objects`, `pending` reads and `errors`. These are workload counters. Measure frame time too, particularly when few objects are hidden.

### GPU instancing

**Scene settings → Environment → GPU instancing** is on by default. Studio Play, exports, `mountGame` and React batch compatible groups of four or more opaque boxes, cylinders, cones or spheres with matching roughness and metalness. Each instance retains its transform, colour, visibility, scripts and physics. Groups are split along the longest axis of the original layout into batches of at most 64 instances for culling. A batch draws once per applicable pass. Shadows and reflections can require multiple passes.

In ZIPP, batches reuse vertex and index buffers for the same primitive and detail level. The scene pool holds at most ten geometries across cell unloads and restarts. Each live batch keeps its own colours and transforms. Modified geometry bypasses the pool.

When background work is allowed, ZIPP WebGPU checks up to eight new streamed batch members and prepares at most one new hidden batch per frame. For GPU detail selection, this prepares the shared geometry and instance buffers. For CPU selection, the projected size predicts which level to prepare. Hidden preparation leaves the first visible detail decision and F3 counts unchanged.

With **Incremental unloading** enabled, a ZIPP WebGPU scene can retain up to 32 idle instance batches (at most 152 KiB of matrix and colour data). A matching geometry, detail level and capacity can reuse these buffers when another cell appears. Each new owner writes its transforms and colours, resets bounds and replaces picking references. Switching to WebGL 2 or closing the scene releases idle batches. F3 and `game.instanceStats` show the number of reuses since startup (`reusedBatches`) and current idle count (`pooledBatches`).

**GPU visibility culling** is enabled by default in ZIPP WebGPU. For eligible opaque batches of at least four instances, a compute pass tests each transformed sphere against the main camera frustum. With **Occlusion culling** enabled, ZIPP also supplies the current opaque box silhouettes. The shader checks the depth and all edges of a covering wall before dropping an instance. Partly exposed objects remain visible. ZIPP still rejects distant streamed objects before creating detail levels and handles unbatched visibility. The GPU compacts visible transforms and colours and issues an indirect draw. This also covers Studio vegetation with wind. When the view, wall silhouettes, bounds, transforms and colours are unchanged, the renderer can reuse compacted instances and their indirect draw counts. A moving camera reuses unchanged source buffers. Each 64-lane workgroup can check four independent sets of up to 16 instances. F3 and `frameTiming` report eligible instances (`visibility.instances`), scheduled workgroups (`visibility.workgroups`), wall silhouettes supplied to the shader (`visibility.occluders`) and reused batches (`visibility.reused`). The separate **hidden** figure counts CPU omissions only. The player never reads visible counts back from the GPU.

The pass handles up to 8,192 instances and 128 batches. Batches prepared for GPU detail selection draw their full-detail range in shadow and reflection views, during pipeline warmup and on overflow. Other draws, shadows, reflection views, unsupported shaders and WebGL 2 use ordinary rendering, as do frames while the compute pipeline prepares. Set `project.gpuCulling = false` to compare. Occlusion behind solid walls is controlled separately.

The ZIPP bridge packs adjacent object updates and sends only changed position, rotation and scale fields. A visibility-only change needs no transform floats. Updating individual tints or transforms in an automatic batch can send just the changed ranges. Replacements, skipped versions and older hosts still receive full data where needed.

During play, the SDK chooses detail levels and groups instances in a single pass over visible scene children. Scripts retain the original mesh geometry while its instance draws at lower detail. Shared primitive attributes are checked once per pass. Replacing their buffers or marking them for update returns the affected meshes to individual drawing. The editor keeps separate meshes for direct editing. Custom shaders, terrain, imported meshes and skins draw individually. Replacing a mesh's material or geometry, attaching a child, switching to transparency or using a negative scale also takes it out of its batch. For unusual rendering hooks or direct vertex editing, set `project.instancing = false`. **Share primitive geometry** independently reduces memory for repeated shapes, which is useful for large levels. The 512-object limit does not guarantee that every combination of high-detail assets will fit in the guest heap.

When driving the SDK manually, use `renderGameFrame(renderer, game.scene, game.camera)` after stepping the game. `game.instanceStats` reports the most recent submission. F3 and the timing hook count submitted instances, nonempty batches and active particles before culling. The worker keeps unchanged instance buffers and updates changed matrix ranges. A smaller draw count helps most when draw submission is the limiting factor.

### Spatial partitioning

**Scene settings → Physics → Broad phase** controls how the engine finds possible collisions. Automatic selects separate bounding volume trees for fixed and moving bodies at 64 registered rigid bodies, including hidden bodies. Smaller scenes use sweep and prune. Use **Spatial tree** or **Sweep and prune** to compare the same scene. These choices retain the selected timestep, collision filters and exact shape tests.

```ts
project.instancing = true
project.sharePrimitives = true
project.physics = { ...project.physics, broadPhase: 'auto' } // 'tree' or 'sweep' also work
const running = mountGame(canvas, project, {
  frameTiming({ instances, batches, particles, spatial }) {
    // Sample these in a profiler. Logging every frame can affect timing.
    if (spatial.pairChecks > 10000) console.debug({ instances, batches, particles, spatial })
  }
})
const stats = running.game.physics.spatialStats()
```

`spatialStats()` reports the active mode, bodies, tree nodes, refits, rebuilds, pair checks, exact-test candidates, continuous sweep checks and query checks. Activity counters reset each fixed tick. Rebuilds accumulate until reset. The trees prune rigid, continuous and soft-body collision candidates and accelerate rays, wheel queries, overlaps and large sets of fluid volumes. External queries still check for direct transform edits. Terrain and the ground plane use separate tests. Many overlapping bodies can still create a quadratic number of contacts.

## Navigation meshes

Select **Load Lantern Vale**. In **Scene settings → Navigation**, turn on **Show navigation mesh**. Green tiles mark walkable polygons, and gold lines preview routes for agents with assigned targets. Press **Play** and tap D, A and S when prompted. The screen moves on each trip. Yuzu follows an updated path around the gardens.

1. Set the **Navigation role** of a box, terrain or editable mesh to **Walkable surface**. Use upward-facing polygons. Surfaces bake together in world coordinates.
2. Mark objects as **Obstacle**. A blocker follows an object's position, yaw and visibility. It uses the object's scale as its full box dimensions unless you enable **Custom blocker size**.
3. On a scenery object, choose **Agent**, assign a **Follow target** and set a speed. Adjust **Pivot lift** if the model origin sits above its feet. Use a kinematic body or leave the body unset. Choose **Script controlled** to assign a destination in code.

```ts
// World-space X, Y, Z. Destinations use the surface height.
const path = game.navigation.findPath([-4.6, 0, 2.6], [4.6, 0, -1.8])
const nearby = game.navigation.closestPoint([7.1, 0, 0], 2)
game.navigation.moveTo('Yuzu', 'East-spirit', { speed: 5 })
// A coordinate triple also works as the second argument.
const status = game.navigation.state('Yuzu')?.status
if (status === 'arrived') game.navigation.stop('Yuzu')
```

The editor bakes on changes. Export embeds the height and connectivity data. Call `bakeNavigationMesh(project)` for the static mesh or construct `new NavigationWorld(project)` for queries outside gameplay. The baker stores multiple walkable floors per XZ cell. It checks clearance under overhangs, removes steep slopes, erodes edges for the agent radius and joins adjacent surfaces across traversable steps and ramps. Set **Agent height** below the clearance under bridges. The footprint is limited to 16,384 cells with up to 16 stacked samples per column and 65,536 total entries, including padding. Increase cell size for large stacked scenes. Narrow passages and small holes can disappear at coarse resolutions.

Try [Prism Port](../../../examples/game-studio/Prism-Port.ts). Follow W, D and S to use two vertical links between overlapping decks. Place two objects over walkable tiles, set the first object's navigation role to **Level link** and choose **Link destination**. Uncheck **Allow return trips** for a directed route. Blue lines mark the authored endpoints. Links use baked tile centres. The agent moves in a straight line at its configured speed, including vertical distance. Keep that segment clear. Link traversal does not simulate a jump or a moving lift.

The agent uses A* and checks line of sight to simplify routes. Obstacle occupancy updates as boxes move. If a destination is blocked, `findPath` returns an empty path. A registered agent waits and retries when occupancy or the goal cell changes. Use `closestPoint` to explicitly snap a target. Start and goal heights select the closest surface in each column before blocker checks. The distance for `closestPoint` is three-dimensional. Agents do not avoid each other automatically.

## Cloth, ropes and deformable meshes

Try **Load Silk Sky**. In your own project, open **Scene settings → Physics → New soft body**. Add cloth, rope or a soft ball. Alternatively, select an editable scenery mesh without a rigid body and choose **Physics → Make deformable**. Click points in the pin editor to attach or release them. **Follow** attaches a pin to another object's transform. You can supply a local offset. Press **Play** to simulate.

```ts
import { createCloth, createRope, createSoftSurface } from '@softn/game'

const flag = createCloth('flag', 10, 7, 3, 2)
flag.softBody!.gpu = true
flag.position = [-3, 3, 0]
const line = createRope('line', 16, 3, 0.04)
line.position = [0, 4, 0]
const ball = createSoftSurface('ball')
ball.position = [3, 2, 0]
project.nodes.push(flag, line, ball)

// In a game hook
game.physics.setSoftWind('flag', [0, 0, 6])
game.physics.setSoftPin('line', 0, [0, 4, 0])
game.physics.setSoftPressure('ball', 1.15)
game.physics.softImpulse('ball', [0, 2, 0])
const point = game.physics.softPoint('line', 4)
const contacts = game.physics.softState('ball')?.contacts
```

### GPU cloth

Select a cloth mesh and enable **Use WebGPU for cloth** for decorative flags, banners and fabric. In **Silk Sky**, press F3 and look for **2 cloth meshes**. The GPU simulates the banners and writes positions and normals directly to their rendering buffers. The balloon and its two-way bell contacts still use the CPU. Check `game.physics.gpuClothCount` or `frameTiming`'s `gpuCloth` for the number of active GPU meshes.

Wind, pin targets, impulses, gravity, damping, floor friction and one-way collision against spheres, capsules and boxes work on the GPU. The cloth solver takes 120 substeps per second at either world tick rate. The worker supports up to eight GPU meshes with 2,048 points in total, up to 1,024 points and eight unmasked solid collider parts per mesh. Very dense or highly split meshes, terrain, procedural landscapes, self-collision, collisions between soft bodies and two-way impulses use CPU simulation. Use collision layers to limit the parts a cloth interacts with.

Keep gameplay cloth on the CPU when a script needs `softPoint` or `softState`. Those calls return `undefined` for GPU cloth to avoid waiting for a device readback. On a renderer switch, decorative cloth returns to its rest pose and continues on the CPU. Player state and the rest of the simulation persist.

Pass `null` to release a runtime pin. Pass a particle index to `softImpulse` to affect one point. Cloth and surfaces use vertex indices. A rope uses centreline samples. Volume and pressure require a closed mesh. Rigid bodies deflect particles by default. Enable **Physics → Push rigid bodies** on a deformable mesh to transfer normal and friction impulses and torque to dynamic bodies. Set **Total mass** and match the collision layer and masks on both bodies. Pinned points act as supports. Try hitting the spring-mounted bells in Silk Sky.

```ts
// Set before constructing the game. Mass includes pinned particles.
Object.assign(ball.softBody!, { twoWay: true, mass: 2.8, layer: 1 })
const hits = game.physics.softState('ball')?.reactions
// Each hit reports body, impulse, angularImpulse and normalImpulse.
```

Inspect reactions from the latest physics tick. **Self collision** separates non-adjacent particles. To collide two soft bodies, enable soft-body collision on both. Try a collision radius near half the point spacing. Thin surfaces and fast contacts can pass between samples.

Use up to 1,024 particles per body and 2,048 particles or 24,576 soft mesh corners across a scene. Smaller meshes and fewer constraint iterations reduce simulation cost in ZIPP.

## Buoyancy and currents

Choose **Load Duckling Bay → Lagoon → Physics**. A static or kinematic box with **Response → Water volume** acts as a sensor. Its top face sets the waterline. Give the box enough depth for submerged objects. The reflective Water shader is independent of this physics setting. Use [Duckling Bay](../../../examples/game-studio/Duckling-Bay.ts) to see both in one object.

```ts
pool.body = {
  type: 'static', shape: 'box', sensor: true,
  fluid: { density: 2, drag: 4, angularDrag: 4, current: [0.3, 0, 0] }
}
raft.body = { type: 'dynamic', shape: 'box', mass: 1 }
// After simulation starts
game.physics.setFluidCurrent(pool.id, [-0.4, 0, 0])
const wet = game.physics.fluidState(raft.id)
if (wet) console.log(wet.fraction, wet.volume, wet.center)
```

Density is mass per cubic world unit. A one-unit cube of mass 1 floats half-submerged at density 2. Lift acts at the displaced volume's centre and can roll a hull. Flow and drag use motion at that point. Sensors respect both collision masks. The state reports the dominant volume's ID as `fluid`. Adjacent pools share lift and overlapping pools prefer the larger contribution. Capsules and spheres crossing multiple walls use sampled columns. Compound parts count independently, including overlaps. Lift acceleration is capped at 200 units/s². The solver models rigid bodies in bounded fluid volumes. Surface waves are visual.

## Vehicles, ragdolls and breakable joints

**Load Dune Rally → Rally car** to inspect the chassis, wheel mount positions, travel, spring and damper rates, grip and motor settings. **Create wheel visuals** links scenery objects for missing tires. A wheel uses one suspension ray along the local down axis, so it cannot model full sidewall contacts. Forward is local −Z. Use `game.physics.setVehicleInput(id, throttle, steering, brake)` with throttle and steering from −1 to 1 and brake from 0 to 1. `vehicleState(id)` reports speed, steering and each wheel's pose, compression, load and support. A fifth value, the handbrake from 0 to 1, locks the wheels that do not steer, so the tail comes around. **Grip** on a wheel multiplies the grip of the vehicle: a little less at the back makes a car that slides, and less at the front one that runs wide. `game.physics.setVehicleGrip(id, share)` scales all of it for the ground under the car, for example 0.6 off the road, until restart.

**Load Stunt Lab** to inspect a breakaway harness. Set `body.joint.breakForce` in newtons or `breakTorque` in newton metres. A fixed-step reaction above the threshold releases the joint. Inspect `game.physics.jointState(id)` or trigger a release with `game.physics.breakJoint(id)`. Restart restores the joint. The `cone` joint supports swing and twist limits in degrees.

**Project menu → Prefabs → Add ragdoll** creates eleven editable rigid bodies with ten joints. The generator filters self-collision on layer 2. It creates a physics dummy independent of skinned armatures. Use at least nine joint iterations when tuning chains.

**Load Puppet Lab → Pip the courier → Physics → Skinned ragdoll → Auto-fit bodies**. Refit the thirteen drivers from the skin weights, then **Play**. Once Pip appears, launch with Space and steer with A and D. After landing, press Space to recover.

On a new skinned model, choose bones and **Generate ragdoll bodies** or link individual bones to dynamic bodies. Skin fitting uses weighted vertices and rest bone directions to fit primitives. Sparse data falls back to bone length. **Anatomical** uses names and rest geometry to recognise limb joints. Try **Cone only** for tails or unusual rigs. Adjust **Collider size**, choose a total mass and inspect the result with **Show physics bodies**. Check joints and clearances before play.

**Keep manual tuning** preserves edited shapes, masses, damping and joint settings on refit. Older bodies without fit history count as manually tuned. To replace their settings, clear it for one refit. **Inherit velocity** transfers animated movement on release. New bindings default to full transfer. Older projects default to zero.

Set **Physics weight** to 0 to begin animated. Each **Bone weight** scales its bone's physics contribution. For an editable rig the fitter reads painted weights directly. For an imported glTF, first read the skin in the editor.

```ts
const skin = owner.rig ? undefined : await readRagdollSkin(owner)
const result = createSkinnedRagdoll(owner, 'robot', undefined, { skin, totalMass: 16 })
owner.ragdoll = { ...result.ragdoll, weight: 0, inheritVelocity: 0.86 }
project.nodes.push(...result.bodies)
const next = refitSkinnedRagdoll(owner, project.nodes, { skin, size: 0.95, preserveEdits: true })
project.nodes = next.nodes
console.log(next.report)
```

```js
game.activateRagdoll(actorId, [0, 4, 0], 0.1)  // Release from the animated pose
// After landing, blend back into animation over half a second.
game.setRagdoll(actorId, 0, 0.5)
```

Pass a bone index as the fourth argument to `activateRagdoll` to target the impulse. Query `game.ragdollWeight(actorId)` and `game.bonePosition(actorId, index)` during play. Imported glTF bone clips have a sampling budget of 16,384 keys and 2,048 channels. Unsupported tracks, animated non-bone ancestors and oversized clips can cause a handoff from rest. Check the pose before tuning a fall.

## Hinge motors and physics queries

Open [the hinge table](../../../examples/game-studio/Hinge-Table.game.json) with **Project menu → Open project** and press **Play**. Space launches along the moving guide line. A and D or the left and right arrows move the flippers. Hit the bumpers seven times and light all three. Space launches again after a drain. R resets. **Motor Works** in the project menu is a whole pinball machine with [its own ball physics](../../../examples/game-studio/motor-works/README.md).

A **Hinge** joint constrains a freely rotating dynamic body to an axle. Its axis is local to that body at rest. Set optional stops in degrees relative to the rest pose, a target speed in radians per second and a maximum torque in N·m. Zero speed brakes the hinge. Omitting speed releases the motor.

```ts
const physics = game.physics;
physics.setMotor('left', game.keys.has('a') ? 11 : -8, 2400);
const degrees = physics.hingeAngle('left');
const hit = physics.raycast([0, 0.5, 1.35], [0, 0, -1], 10, {
  ignore: 'ball', ground: false,
});
const nearby = physics.overlapSphere([0, 0.5, 1.35], 1, { mask: 2 });
```

A ray returns the nearest hit with `id`, `point`, `normal`, `distance` and `sensor`, or `undefined`. Starting inside a body finds its exit. A ground-plane hit has a null ID. Sphere overlaps return collider IDs. Both queries check visible physics bodies with optional layer `mask`, `ignore` ID and `sensors` flag. Sensors are excluded by default. A ray also checks terrain triangles and the floor unless `ground` is false. Use `angularVelocity(id)` and `setAngularVelocity(id, [x,y,z])` for world-space spin in radians per second.

## Write a full shader

Select a primitive, editable mesh, terrain or built-in model, then **Material → Open GLSL editor**. The editor accepts complete vertex and fragment programs using Three.js ShaderMaterial conventions. Select GLSL ES 3.00 for explicit inputs and outputs, or Compatibility for older varying and fragment colour syntax. The renderer supplies the version directive, vertex attributes and matrices. Compile with Ctrl+Enter. Both stages must compile and link before **Apply program** can replace the current material.

Use the **Uniforms** tab for a JSON object such as `{"bands":7,"tint":"#52ffff","offset":[0.1,0.2]}`. Declare each value in the stages that use it. The editor maps numbers, booleans, hex colours and 2–4 element vectors to shader uniforms. The host supplies `time`, `strength`, `accent` and `pigment`. **Texture slot → Load texture** accepts PNG, JPEG or WebP, resized to a maximum dimension of 512 pixels. The four sampler2D names are `imageMap`, `imageMap1`, `imageMap2` and `imageMap3`. Use `samplerPatch(program, slot, texture)` with a zero-based slot to update SDK programs. `materialShader(graph, vertices, texture, speed, maps)` takes the first image separately and up to three additional images or null slots. Polygon meshes get generated box-projected UVs. **Blend**, **Depth write** and **Wire** control render state. Shaders run on the local GPU. Only open projects and compile code you trust.

Game Studio Play and export store shader maps with 16 KiB or more of base64 data in `textures/<id>.rgba`. The renderer worker decodes each distinct image once in slices during startup, alongside device setup. Samplers can share bytes and retain different colour spaces. Small maps and older exports still work inline. Re-export for the new loading path. Editable projects keep complete pixel data. In a packed game, `texture.rgba` is empty for a separate asset. If a script needs its base64 text, use `await fetch('./textures/' + texture.archiveId + '.rgba').then(r => r.text())` when `texture.archiveId !== undefined`.

In the SDK use `createShader('Program')` and edit its `program.vertex`, `program.fragment` and `program.uniforms` before creating the node. The same shader runs during browser preview and ZIPP playback. The simpler **Custom** option still accepts the single-expression format used by older projects.

## Debug visual scripts

In **Logic**, try a sprint graph or load an existing graph. Click the breakpoint marker on a node and choose **Debug**. When ZIPP pauses, inspect the current pins, branch and next node. **Step** advances one operation. **Resume** continues execution. Select a recent trace entry to inspect its values. **End debug** returns to editing. The trace retains 24 entries and the queue holds up to 128 operations. Breakpoints are local to the Logic session and excluded from exports. For scene animation, add **Scene motion** and choose Play, Pause, Resume or Stop.

## Script a game

For a custom controller set `game.manualPlayer = true` in `start`. This leaves the Player object and key sampling available and suppresses automatic movement, facing, height correction and jump. Physics bodies still simulate. Use a Player without a rigid body when setting its transform directly.

Set `game.paused = true` for a menu. Simulation time, motion, weather and physics stop advancing. The update hook still runs with delta zero so it can read keys and resume. Call `game.clearInput()` when changing modes. Restart clears both flags before calling `start`.

Set `game.loading = true` in `start` while your script reads files of its own, and `false` when the game can be played. Frames are long in that time. Without the flag they count as a slow computer, and play begins in a lower resolution.

The Script tab accepts an ES module. Each exported hook is optional. A selected object's stable ID appears at the bottom of the Script view. Object names can change independently.

```js
export function start(game) {
  game.speed = 4;
}

export function update(game, dt) {
  const gate = game.objects.get('gate');
  if (gate) gate.rotation.y += dt * 0.4;
}

export function collect(game, pickup) {
  game.speed += 0.25;
  document.getElementById('message').textContent = 'Found ' + pickup.name;
}

export function win(game) {
  game.jump();
}
```

- `start` runs on mount and restart. `dt` is elapsed seconds capped at 0.1. `game.time`, `game.score`, `game.won` and `game.keys.has('a')` expose state.
- `game.objects` maps IDs to Three.js objects. `game.player` is the active player's object when one is assigned. `game.scene` and `game.camera` give direct access to the live scene. Three.js rotations use radians. Saved XYZ rotations use degrees.
- `game.jump()` and `game.restart()` control play. The default controller updates the player's height and facing and spins pickups. Use the scenery role for fully scripted motion.
- Adding a body, terrain or world physics activates the fixed-step solver at 120 Hz by default. It handles oriented boxes, spheres, capsules, impulses, torque, friction, restitution, platforms and terrain heights. The player stays upright. Scenes without physics keep the original circular obstacles and pickup controller. Continuous checks sweep moving and rotating bodies for up to eight blocking impact rounds per tick. Angular sweeps are approximate. Fast translations also sweep the floor and terrain at each part’s bottom centre. Ground checks for rotation remain discrete, and an off-centre terrain edge can be missed.
- Use `game.physics.impulse('ball', [0, 6, 0])` to launch a body. An optional third argument applies the impulse at a world point. Also available are `velocity(id)`, `setVelocity(id, [x,y,z])` and `grounded(id)`. Export `contact(game, event)` to respond to `begin` and `end`. The event has `a`, `b` and `normal`. The ground can have a null ID.
- Read `game.animationState('butterfly')` and call `game.setAnimation('butterfly', { clip: 0, time: 0, playing: true, speed: 1.5 })` to play an imported clip. Clip indices start at zero. Use -1 to play the custom pose keys. Restart restores the project's playback settings.
- Script callbacks run before the corresponding Logic event. The graph supports 64 nodes and rejects cycles. Each frame event runs once per step, and movement and rotation along that path are scaled by the frame duration.

### More scripts, files and settings

A project can hold more than its game script. **Script** lists all of it: the settings, `game.js`, other scripts, and files such as models, pictures, sounds and tables. The same files stand in `project.files` by their path. They are part of undo, of the draft in this browser and of the exported `.softn`.

- **New script** adds a module. Import it with its path: `import { hello } from './scripts/script.js'`. **Runs first** runs a script before the game script without an import (`project.preload`).
- **Add files** takes any file. Read one by its path with `fetch('models/boat.glb')`. The Script tab shows pictures and `.glb` models, plays sounds and edits text. A model can be added to the scene as well.
- **Settings** are values to change without touching a script. Each has an ID, a value and optionally a name, a group, a help text, limits, a list of choices or a colour (`project.settings`). A script reads `game.settings.topSpeed`. They also appear in **Scene settings**.
- `ui/main.ui` and what lies in `ui/` and `logic/` are SoftN screens over the game. `screens.js` and `screens.css` are made from them at each Play and export, unless you wrote a `screens.js` of your own.
- The names that an export writes itself, such as `scene.json` and `sdk.js`, are taken. A game holds up to 4,000 files.

A game whose scene is scenery only and which has settings or scripts of its own opens on the Script tab, because its scripts build the world when it plays.

### Find a mistake

**Console**, under the game in Play, shows what your script prints with `console.log`, `console.warn` and `console.error`, and the errors it raises. Click `game.js:12` to open the Script tab at that line. A line printed again and again is shown once with a count, and the last 200 lines are kept.

An error before the first picture stops Play and offers to open the script. After that the game stays on screen and the console opens. An error inside a promise that nobody waits for is not reported, so `await` it in an async `start` or add a `catch`. **Frame times**, or **F3**, shows how long each part of a frame takes.

## Embed the SDK

`@softn/game` is a workspace package. Build with `npm run build -w @softn/game` or create a local tarball with `npm pack -w @softn/game`. The peer dependency is Three.js r170. React 18 or 19 is optional. Use the built ESM entry with a bundler or a module map. For example, size the canvas with CSS and pass it a project in JavaScript or TypeScript.

```ts
import { createGrove, makeNode, mountGame, type GameHooks } from '@softn/game';

const canvas = document.querySelector('canvas')!;
canvas.style.width = '100%';
canvas.style.height = '80vh';
const project = createGrove();
project.nodes.push(makeNode('sphere', 'sunstone', {
  position: [1, 0.7, 0], role: 'pickup', color: '#ffca61',
}));

const hooks: GameHooks = {
  collect(game) { document.title = String(game.score); },
};
const session = mountGame(canvas, project, hooks);
window.addEventListener('pagehide', () => session.dispose(), { once: true });
```

For React, keep the document stable across ordinary re-renders. Replacing it starts a fresh game. The component releases the renderer, listeners and animation frame on unmount. Run `npm run demo:game` to bundle [the TypeScript and React example](../../../examples/maple-shrine/App.tsx) as `examples/maple-shrine/dist/Maple-Shrine-React.softn`. Its [build script](../../../examples/maple-shrine/build.mjs) compiles JSX, bundles React and the SDK, and keeps Three.js external for the SoftN renderer.

```tsx
import { useState } from 'react';
import { createGrove } from '@softn/game';
import { GameCanvas } from '@softn/game/react';

export function Shrine() {
  const [project] = useState(createGrove);
  const [score, setScore] = useState(0);
  return <>
    <output>Coins {score}</output>
    <GameCanvas project={project} style={{ width: '100%', height: '75vh' }}
      hooks={{ start: () => setScore(0), collect: game => setScore(game.score) }} />
  </>;
}
```

In **Scene settings → Environment**, enable **Share primitive geometry** or set `project.sharePrimitives = true` to reuse vertex buffers for repeated spheres, boxes, cones and cylinders. Water boxes have a separate grid. Transforms, physics and materials remain independent. Leave this off for projects that edit geometry directly, or clone the geometry first with `mesh.geometry = mesh.geometry.clone()`. Imported meshes and terrain keep their own buffers. [Glass Reef](../../../examples/game-studio/Glass-Reef.ts) uses this option to draw 97 spheres from one geometry.

For a custom editor, `new GameScene(project, render)` creates a Three.js graph and calls `render` when a model loads. Call `sync(nextProject)` with immutable updates and `updateEffects(seconds)` on animation frames. For headless gameplay, use `new Game(project, hooks)`, call `restart()`, advance with `step(seconds)` and end with `dispose()`. Construct another Game when the set of roles changes. For modeling, combine `primitiveMesh`, `extrudeFace`, `insetFace`, `moveFace`, `moveVertex` and `meshGeometry`. Polygon indices are zero-based in the SDK.

An editor or browser application can load an embedded glTF with `const model = await inspectModel(source)`, then add `makeNode('gltf', 'hero', { model, animation: createAnimation(model) })`. Use `createTerrain`, `sculptTerrain`, `sampleTerrainHeight` and `createShader` for procedural scenes. In a custom ZIPP build use `const { scene, assets } = archiveScene(project)` at build time. Include the returned asset path and text pairs alongside `scene.json`, pass that scene to the SDK, keep `three` external and set the esbuild define `__SOFTN_GAME_GUEST__` to `'true'`. This keeps the glTF loader, texture decoding and skinning in the worker renderer.

## Constrained editor viewports

A host that has negotiated a WebGL 2 context for a specific canvas can pass
`createRenderer(canvas, false, { context, pixelRatio: 1 })`. Game Studio uses
this on touch devices. With no working context the editor can still show
object positions on a 2D map and run an opted-in agent simulation. See
[mobile recovery](../../../apps/softn-game/README.md#if-a-phone-cannot-start-3d).
The headless session never calls this renderer factory.

## Execution boundary

The editor renders trusted geometry directly. It validates an imported project before building the graph. The SDK treats project code as data and only runs callbacks supplied by the embedding application. In a normal web page the SDK runs in that page. To run a bundled React application in ZIPP, package its browser build as a [SoftN v2 Web Container](../../../README.md#softn-v2-web-app-containers).

Game Studio's **Play** mounts the same files as an exported `.softn` in a dedicated SoftN container worker. Only `main.js` differs: in the editor it also reports where a script stopped. The scene is JSON, hooks are a separate `game.js` or `game.ts` module, and `sdk.js` imports the host's `three` module. ZIPP runs the game code and SoftN's Three.js bridge handles GPU drawing. Play disables downloads, frames and nested apps. It uses ephemeral storage unless a backend is enabled. Remote levels request network permission for their declared hosts.

## Checks

```sh
npm run test -w @softn/game
npm run test -w @softn/game-editor
npm run build -w @softn/game-editor
```

After a site build with demos, run `npm run e2e -- game-studio` to exercise mesh editing, typed hooks, terrain, poses, shaders, visual logic, physics, scoring and opening the exported games in SoftN Web.
