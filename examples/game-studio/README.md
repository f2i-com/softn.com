# SoftN Game Studio examples

Try **Project menu → Load Amber Run · XDB**. Hold W or ↑ until the fox reaches the third coin under the gate, then D or → for the last two. A faster run earns more points. Restart to see your saved best score. Choose **Stop → Backend → Send request** to inspect the local leaderboard, edit the TypeScript API or download the SQLite file.

To work with an agent, import the editable `.game.json` or playable `.softn` in **Studio**. Connect a model, ask for an edit and use **Game Studio** in the toolbar to adjust the scene visually. See the SDK guide for the agent tools and backend API.

Open [Game Studio](http://localhost:1425/game/) from a running SoftN checkout. Save a copy of any current work before opening a different scene.

Press **F3** in Play to check the active renderer, frame time, physics and render scale. **Scene settings → Environment → Play renderer** defaults to WebGPU preferred on ZIPP. On HTTPS or localhost with a WebGPU adapter, try the reflections in Mirror Lake and Lotus Falls, then the magnifying lens in Glass Reef. F3 explains automatic fallbacks. Choose WebGL 2 to compare the same scene on both renderers.

In Silk Sky, F3 reports two GPU cloth meshes when the banners use WebGPU. The banners simulate at 120 Hz while the character and bell contacts run at 60 Hz on the CPU. Select a banner and toggle **Use WebGPU for cloth** to compare simulation costs. Leave this off for gameplay cloth that needs particle queries or two-way contact forces.

Choose **Scene settings → Environment → Play resolution** for Automatic, Full, 75% or 50%. **Play effects** controls shadow detail, back faces and effect sampling independently. Automatic skips back faces on eligible closed primitives and reduces shadow and effect sampling below full resolution.

The SDK batches compatible primitives in Play. Use **Scene settings → Environment → GPU instancing** to compare draws and **Scene settings → Physics → Broad phase** to compare collision search methods. F3 shows how many instances, batches, particles and bodies are active. Each batch can draw once per pass. Camera culling, shadows and reflections affect the final draw count.

## Start here

| Project menu | Play | Explore in Studio |
| --- | --- | --- |
| **Load Skybound** | Start a journey at Driftwood Quay. Ask Sinder for directions with Q, interact with E and read the route chart with C. | Inspect the ship and village. The [source project](skybound/README.md) includes the ZIPP hooks, local XDB journal and both editable islands. |
| **Load Bellspire** | Test the bell puzzle directly from its landing shelf. | Move a bell, export this island and replace the embedded `bellspire` archive in Skybound before exporting the parent. |
| **Load Offshore** | Hold W to paddle and press Space to stand up. A climbs the wave, D drops down and S stalls for the tube. | Select **Ocean** and open **Material → Open GLSL editor** to see the wave. The [source](offshore/README.md) makes the wave, the surfer and the sounds in code. |
| **Load Snowcap Sprint** | Carve with A and D through the gates, tuck with W and brake with S. Hold Space before a kicker and let go to jump. In the air A and D spin, W and S flip. | Select **Snow 1** and open **Material → Open GLSL editor** to see how the snow is combed. The [source](snowcap-sprint/README.md) makes the mountain, the trees and the rider in code. |
| **Load Motor Works** | Hold Space and let go to shoot the ball. A and D are the flippers. The job card says which shot builds the next part of the car. | Select **Playfield 1** and open **Material → Open GLSL editor** to see how the lamps shine through the artwork. The [source](motor-works/README.md) draws the table, the artwork and the sounds in code. |
| **Load Cargo Drop** | Move the crane with W, A, S and D and hoist with the up and down arrows. Lower the yellow frame onto a box to take it, set it on its place aboard and let go with Space. | Select **Container 1** and open **Material → Open GLSL editor** to see how one box becomes folded, painted and rusty steel. The [source](cargo-drop/README.md) makes the harbour, the crane and the sounds in code. |
| **Load Tilt Garden** | Lean the tray with the arrow keys or drag with the mouse. Light every stone lantern with the marble, then roll it to the stone ring. | Select **Ground 1** and open **Material → Open GLSL editor** to see how two small pictures become moss, stone and raked sand. The [source](tilt-garden/README.md) makes the gardens, the glass and the sounds in code. |
| **Load Parcel Express** | Click a sorter to turn it, or press its number. Send every parcel to the lorry with its colour and shape. | Select **Parcel** and open **Material → Open GLSL editor** to see how one box becomes cardboard, tape, a printed label or a present. The [source](parcel-express/README.md) makes the hall, the parcels and the sounds in code. |
| **Load Skyport** | Run with A and D and jump with Space, as long as you hold it. Reach the airship before it casts off. With an umbrella, hold Space in the air to float. | Select **Stone** and open **Material → Open GLSL editor** to see how rocks get their layers, grass and mist. The [source](skyport/README.md) makes the harbour, the courier, the clouds and the sounds in code. |
| **Load Wildlight Trail** | Hold W to gather four lights. Press Space to cross into Wildlight Ridge. Gather four more and return home with Space. | **Linked levels** embeds the ridge as its own Studio game. Press F3 to see resident tiles and vegetation. |
| **Load Wildlight Ridge** | Follow the snow trail with W. R restarts a standalone run. | Change the weather preset, wind and cycle. Try the alpine terrain seed and resolution controls. |
| **Load Manta School** | Swim through the rays with WASD or the arrows and find three sun pearls. Hold Space or the touch **Boost** button to swim faster. | Press F3 for character counts and skipped poses. Change the sampling rates in **Character detail**. |
| **Load Cloud Post** | Hold D to pilot the blimp and press Space at each gold dock. A reverses. Deliver six parcels. | Press F3 to watch LOD, hidden objects and loaded cells. Under **Jet 0 → Particles → Collisions**, try changing the sphere's response from Bounce to Stick. |
| **Import Blender → Try Mosslight Hollow** | Watch fireflies around the cottage. | Select **Amber freckles** or **Moss** and change Seed, Spacing and Density. Look at the surface scatter nodes. |
| **Import Godot → Try Beacon Bay** | Aim with D, A and A, pressing Space after each turn. | Open **Motion** and inspect the Compass selector and the independently timed Flash branch. |
| **Load Prism Port** | Press W to ascend, D to cross the gallery and S to return to the dock. | Turn on **Show navigation mesh** to see stacked decks. Select **West lift** to inspect a level link. The **Observatory mirror** reflects a planet behind the camera. |
| **Import Blender → Try Celestial Loom** | Watch the orrery turn. | Select **Aster helix** to adjust Beads and Turns, or **Meridian 0 → Edit geometry graph → Spline path** to move Bézier handles. |
| **Import Godot → Try Neon Vault** | Hold S to slow down. Tap Space on green to vault three gates. | Inspect the masked one-shot in **Motion** and try **Fire** and **Fade out**. |
| **Load Lantern Vale** | Tap D, A and S when prompted. Watch Yuzu find each spirit as the screen slides. | In **Scene settings → Navigation**, enable **Show navigation mesh**. Try changing **Lens and colour → Reflections** and **Mist density**. |
| **Load Silk Sky** | Hold A, D, then Space to ring the bells. | Inspect **Push rigid bodies** and **Total mass** under **Physics** to see how the soft ball moves the spring-mounted bells. |
| **Import Blender → Try Coral Foundry** | Inspect the underwater garden. | Select **Anemone** and change **Petals** from 14 to 10. Open **Edit geometry graph** and inspect the shared **Crown** group. |
| **Import Godot → Try Signal Forge** | Tap Space on green to temper three ingots. | Under **Motion**, inspect the additive layer, its channel mask and the timing of the clip events. |
| **Load Duckling Bay** | Hold D or Right to collect the three swimmers. Use W or S to steer. | Edit **Lagoon → Physics → Water volume** and try **Scene settings → Lens and colour**. |
| **Import Godot → Try Sky Courier** | Follow the steering prompts with D, A and D. Press Space at each ring to boost. | Open **Motion → Blend hierarchy**. Inspect Bank and Updraft, then follow the transition to Rush. |
| **Import Blender → Try Clockwork Carnival** | Watch the eight-second loop and the rising airship. | Select **Gondola 1** and scrub **Motion**. Try changing **Scene settings → Lens and colour → Focus distance**. |
| **Load Compass Run** | Guide the star to the lit corners. Hold W+D for northeast, then S, A and W for the next three bearings. | Select **North star → Motion** and move the cursor on the 2D blend plane. Adjust a point and check the clip weights. |
| **Load Lotus Falls** | Steer the pearl with A and D. Wait for **Aligned** and press Space to jump through each of the three rings. | Look at the three water levels. Try lowering **Scene settings → Environment → Reflection planes** to 1, then restore 3. |
| **Load Puppet Lab** | Once Pip appears on the platform, launch with Space. Steer with A and D. Press Space after landing to recover, even while the result pose is held. | Select **Pip the courier → Physics → Skinned ragdoll**. Use **Auto-fit bodies → Refit ragdoll bodies** to tune the thirteen drivers. Keep manual tuning enabled to preserve edits. |
| **Import Godot → Try Orbit Works** | Press Space each time **SPACE now** appears to dock three loads. | Switch between the main, dock and generator players in **Motion**. Compare the binary and text scenes. |
| **Import Blender → Try Solarium** | Inspect the highlights and reflections on the three spheres. | Rotate the sky under **Scene settings → Environment**. The Blender world contains a packed HDR panorama. |

Open `Object-strips.blend` through **Import Blender** to try NLA action strips on objects and bones. Studio samples the stack into editable animation keys. Inspect **Motion** for object keys and the rig timeline for poses. Try `Advanced-NLA.blend` for nested strips, transitions, curve modifiers and easing.

In **Import Godot → Choose ZIP or files**, select either `Drift-Bay.scn` or `Drift-Bay.tscn`. Open **Motion** to inspect the Steering blend space. Choose **Test blend** and drag toward Drive to see the skiff move. Choose **Move points** to reshape the blend. For a nested version, compare `Drift-Drive.scn` with `Drift-Drive.tscn`.

## Connect your own levels

Export a second game as a `.softn` and keep its editable project. In your first game open **Scene settings → Linked levels**. Give the destination an ID such as `ridge` and select **Embed .softn**. Export the first game to carry both scenes offline. Use **Levels** during Play or call `game.travel('ridge', { keys: 3 })` from a script. Disable **Show Levels menu** to require the scripted trigger. Each scene supplies its own Player and starting position. The next script sees `game.playerId`, `game.stats.keys`, `game.totalScore` and `game.previousLevel`. Travel back with `game.travel('home')`.

For remote loading, serve the second export over public HTTPS and choose **Load via HTTPS**. Use **Read fingerprint** on that exact file and then **Link level**. Only link code you trust. The parent grants the same permissions to all level scripts. Players must allow network access. Publish new bytes under a new fingerprint.

The pack includes `level-server.mjs`. From the extracted folder run `node level-server.mjs Wildlight-Ridge.softn`. It prints the path and SHA-256 and serves the specified public files on loopback port 8134. Put an HTTPS reverse proxy in front of it to try the linked game. See the SDK guide for limits and hosting requirements.

## Stream the Cloud Post city

The editable scene has 497 objects. Play keeps 56 loaded and streams the remaining 441 from 29 cells inside the game archive. The editor keeps the full layout for editing. Open **Scene settings → Environment** to change **Cell radius**, **Automatic LOD** or **Occlusion culling**. Under **Gameplay**, choose **Always loaded** for scenery a script uses across the city, or **Keep full detail** for geometry that needs to retain its shape.

Hold D to fly towards the next dock. The game reads ahead and builds the next block of scenery in small steps. Press F3 to see the active renderer and required cell counts. Turn back with A to cancel unnecessary loads. After the sixth delivery, press R and watch the cache hits as the starting cells return. In **Scene settings → Environment**, disable **Predictive cache** to compare a run without scenery reuse. Turn off **Incremental activation** separately to load the whole starting area together. With **Incremental unloading** enabled, departing meshes disappear immediately. Watch F3 for the peak cleanup queue, background budget and the count of WebGPU batches reused on the return trip. In Stunt Lab and Silk Sky, compare the physics setup slices in F3 with the cost of each running physics update. On WebGPU the player also prepares the delivery confetti and splash shaders before their first use.

The six fountains use GPU collisions against a globe and a world plane. Select **Jet 0**, open **Particles → Collisions** and adjust **Bounce** or **Friction**. Hidden boxes and spheres can also act as collision surfaces. These point effects do not push the scene's physics bodies.

## More projects to try

| Project menu | Play | Explore in Studio |
| --- | --- | --- |
| **Load Mirror Lake** | Sail through three glowing stars using WASD or arrows. | Select **Lake** to edit reflection and clarity. Adjust **Scene settings → Environment** or edit a paper lantern in **Prefabs**. |
| **Load Trailrunner** | Hold D or Right and Shift to collect all three suns and reach the flags. | Open **Trail fox → Motion**. Choose Running and change the blend between Trot and Dash. |
| **Load Dune Rally** | Drive three stages against the clock with W, S, A and D. Space is the handbrake. Read the road book at the top for the next bend. | Inspect **Rally car → Physics** for wheel links, travel, suspension and grip, and give the back wheels less grip for longer slides. |
| **Load Stunt Lab** | Press Space to release the harness. Nudge the dummy with A and D to land on the mat. The final pose holds when the limbs slow down. Press R to try again. | Pick the harness to adjust its breaking force or a thigh for cone and twist limits. |
| **Import Godot → Try Star Port** | Space launches the ship between docks. P pauses and resumes a flight. | Compare `port.scn` with `port.tscn` and inspect **Motion** and the translated animation signals in **Script**. |

Press R to restart a game. Try **Logic → Try a sprint** on a player scene, set a breakpoint on a node and choose **Debug** to step through the graph. The examples use the current SoftN renderer and ZIPP, with no local Blender or Godot installation required.

To inspect a small animated Blender hierarchy, open `Object-motion.blend` via **Import Blender**. Select Satellite and scrub **Motion** to see how its parent and local action combine. The original keyframes have been sampled into scene transforms.

## Reuse an object group

Unzip the pack. Open **Project menu → Prefabs → Import prefab**, choose a `.prefab.json` from `Prefabs`, then reopen **Prefabs**. Select a library item to place a linked copy at the displayed coordinates. Use **Apply to all**, **Revert** or **Unpack** to control which edits are shared.

The pack includes a paper lantern, mountain pine, star pickup, fountain, rally chassis, stunt double and Pip. The fountain uses a Spray emitter. Place the chassis origin about 0.83 units above a flat track and send driving input with `game.physics.setVehicleInput(id, throttle, steering, brake)`. It includes its four tires. `Rally-Chassis.game.json` is the small track that it was made on. Place the stunt double above the floor and set joint iterations to 9 or more. Pip starts with physics enabled. Set **Physics weight** to 0 for an animated start and release the skin with `game.activateRagdoll(id)`. See `prefabs.mjs` for the SDK code that creates these files and validates two instances of each.

## Lights, materials and moving surfaces

- **Import Blender → Try Moonlight Harbour** opens a coastal village with a lighthouse, cottages and a small sailboat. In **Scene settings → Lights**, pick **Harbour beam** and use **Aim light**. Toggle **Distance fog**, adjust **Bloom**, then compare perspective and orthographic projection under **Game camera**.
- **Import Godot → Try Neon Run** opens a night race. Press Space. Take the first ring in the middle, then use A, D, D, A and A to collect the remaining rings, releasing after each one. Select **Highway → Edit material nodes** to inspect the mapped road surface.
- Choose **Open project** and open `Split-Conveyor.game.json`, a small sorting game on the studio's own physics. Hold A or D to send a box to its matching chute. Release the key between loads. Press R to restart. Inspect **Split conveyor → Physics** to change the surface speed, or select a parcel to see its motion locks.

## Glass Reef

Choose **Load Glass Reef → Play**. Use WASD or arrows to centre the lens over each pearl and hold it there until the rim pulses and the pearl disappears. Press R to replay. Select **Diving lens → Edit material nodes** to adjust IOR, Thickness and Roughness. Try **Sea glass** on a new object. **Scene settings → Environment → Share primitive geometry** lets the 97 spheres share one set of vertex buffers. Leave this enabled for ZIPP Lite.

## Motion Lab

In the menu beside the project name, choose **Load Motion Lab**, then **Play**. Press E to swing the cradle, Space to launch the spring and R to reset. Stop to inspect the scene.

- Select **Wave pennant → Edit rig**. Try **Weights** and pick a bone to see its influence. Bind the skin to return to the timeline.
- Select **Plasma spring → Open GLSL editor**. Try changing the bands value in **Uniforms** and compile with Ctrl+Enter.
- Select **Trigger pad → Physics** and look at its sensor setting. The **Logic** graph links that contact to the spring impulse.

## Project imports

The original example files convert entirely in your browser. No Blender or Godot installation is needed.

- **Import Blender → Try Sun Chaser** opens `Sun-Chaser.blend` with `Sun-Chaser.js`. Hold A to catch the first drop, then D for the next two. On **Sprout → Live constraints** inspect the stretch, joint locks, angle limits and Locked Track controls.
- Open `Lenses.blend` from the pack to inspect glass and transmission, or import `Screen-read.tscn` through Godot to see a shader sample the red half of the background.
- **Import Blender → Try Beacon** opens `Beacon.blend` with a JavaScript controller. Select **Arm → Live constraints → Move target** and drag the cyan sphere to test reach. Press **Play** and use WASD or the arrows to lower the gripper onto the lit pad. Importing the raw Blender file gives you the art and rig. The controller is also available as `Beacon.js`.
- **Import Blender → Try Candy Tower** opens `Candy-Tower.blend`. Inspect Screw on **Berry ribbon**, Twist and Bend on **Left cane**, Cast on **Jelly bean 0**, and Weld and Displace on **Marshmallow**.
- Open `Inlay.blend` from the pack to inspect the linked Brick, Vector rotate, Geometry, Glass, Glossy, Toon and Velvet nodes. Try **Porcelain tiles** in the material preset menu to build a simpler surface.
- **Import Godot → Try Echo Garden** opens `Echo-Garden.zip`. Press **Play**, watch the flowers, then press **A D W D** in that order. After the first win, press Space. Watch the encore and play **D W D A** when prompted. The scripts use inheritance, bound and deferred signals, waits and property tweens.
- **Import Blender → Try Windmill** opens `Windmill.blend`. Select **Hub** and set its Z rotation to 60°. Blades, Timber and Tips follow the linked offset. Select **Fence** to inspect fitted arrays and mesh caps. Select **Ribbon** and scrub its constrained animation. Use **Live constraints** to adjust the rules and animate their weights.
- **Import Blender → Try Orrery** opens `Orrery.blend`. Select **Azure planet → Edit material nodes**. Use **Find node** to zoom in on Voronoi, change Scale and preview Distance. **Full material** restores the layered surface preview. On **Ember moon**, select the Image nodes to compare the colour and normal maps.
- **Import Godot → Try Signal Relay** opens `Signal-Relay.zip`. Press **Play**. The red ball triggers a sensor that lifts the gold ball in two steps. Tap **B** five times after it reaches the top to light the beacon. Look in **Script** for the translated signal handlers and timer. The ZIP contains both text and binary scenes.
- **Import Blender → Try Sailboat** opens `Sailboat.blend`. Select **Sunset sail** and scrub the three-second animation. **Edit rig** opens its three weighted bones. Select **Deck → Modifiers → Array** and change the plank count. **Edit mesh** works on the original plank. Choose **Done** to see the whole deck. Select **Edit material nodes** to change the wood’s colour ramp or switch to the animated **Moving bands** preset. Try **Bay** for a checker pattern.
- **Import Blender** also opens `Kite.blend` from the example pack. The legacy action demonstrates translation and scale keys as well as rotation. Scrub to one second and inspect the pose fields.
- **Import Godot → Try Crystal Isles** opens `Crystal-Isles.zip`. The text and binary versions of the 104-object scene use the same GDScript and spatial shader. **Script** shows the translated functions, bounded loop and child reference. Press **Play**, steer with the arrow keys and hold Space or Enter to spin faster.
- **Import Blender** opens `lighthouse.blend`, a compressed Blender 5 scene with 84 objects and a camera. The result uses editable meshes and simple materials.
- **Import Godot** opens `Marble-Drop.zip`. Choose the main scene to import the platform and three bouncing marbles. Select the marble subscene to import one body instead.

The import review lists conversions, approximations and skipped features. Review generated JavaScript and GLSL before running a project. Use projects from sources you trust.

## Resting Loads

Choose **Open project** and open `Resting-Loads.game.json`, a small stacking scene. Press **Play**. Move the carriage with A or D and press Space or Down to release a load. Wait for each load to settle before dropping the next. The score depends on how neatly you stack all three. See **Script** for the impact impulse and sleep checks.

## Tilting Board

Choose **Open project** and open `Tilting-Board.game.json`, a small board on the studio's own physics. Press **Play**. Use the arrow keys or WASD to roll the pearl through all five markers. Follow the prompts and change direction after each pickup. Press R to restart. Stop and select **Jade board → Physics → Collider** to inspect the seven collision shapes on a single moving board. Select a numbered part to adjust its dimensions, offset and rotation.

## Ferry Crossing

Choose **Open project** and open `Ferry-Crossing.game.json`, a small crossing on the studio's own physics. Press **Play**. Hold D or the right arrow to board the teal ferry, ride the gold lift and reach the far island. Jump with Space for the high coin. A or the left arrow takes you back for missed coins. R resets the game. Inspect **Pilot** for the capsule collider, **Cloud ferry** for the kinematic body and **Gold elevator** for the motorized slider.

## Hinge Table

Choose **Open project** and open `Hinge-Table.game.json`, a small pinball table on the studio's own physics. Press **Play**, time the white guide line and press Space to launch. Use A and D or the left and right arrows for the flippers. Light all three bumpers and land seven hits. Space relaunches after a drain. R resets the table.

Select **Left flipper → Physics → Joint** to edit its motor and angle limits. In **Script**, look for `raycast` to see how the guide line stops at the first collider and `overlapSphere` to see how a nearby ball raises the bumper rings.

## Using the example pack

Open the editable `.game.json` copies with **Open project**. Use **Open file** in the updated SoftN Web runtime to play the `.softn` archives. The `.tgz` file is the optional JavaScript, TypeScript and React SDK for developers. No package installation is required to use the browser editor.
