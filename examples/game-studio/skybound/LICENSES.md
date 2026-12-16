# Asset licence and attribution

The project’s original code, artwork and sounds follow the SoftN repository’s Apache License 2.0. Keep LICENSE and NOTICE with copies. No commercial game assets, third-party character models, external samples, web fonts or remotely fetched art are used.

| Material | Source and rights |
| --- | --- |
| Courier, Mara, Oren, Tavi, Sinder, clothing, gestures and clips | Original geometry, vertex colours and motion keys in tools/actors.ts and paint.ts |
| Windship, steering wheel, repair items, symbols, bells, lens and props | Original models from tools/actors.ts and shots.ts. Shared templates in assets/*.prefab.json |
| Cliffs, woodwork, roofs, grain, paths, bridge, vegetation, mill, tower, clouds, waterfall, pennants, gulls, cloudfish, sky ray | Original mesh recipes and animation in tools/isles.ts, scenic.ts, world.ts, ornament.ts and src/atmosphere.ts |
| HDR sky, sun halo, cloud formations, contact shading and propeller wash | Original radiance function and geometry in tools/skylight.ts, animated in src/atmosphere.ts and src/game.ts |
| All glTF buffers and material data | Embedded in projects/*.game.json. Generated from the sources above with no external texture dependencies |
| Score and ambience | Original D–A–E arrangements. assets/music/quay.mp3, sail.mp3, drums.mp3, flute.mp3, chimes.mp3, tower.mp3, finale.mp3 and breeze.mp3 |
| Effects | Original synthesis. assets/music/arch.mp3, feather.mp3, sun.mp3, tune.mp3, clunk.mp3, foot.mp3, step.mp3, jump.mp3, meow.mp3, part.mp3, repair.mp3, talk.mp3 and wind.mp3 |
| Audio production | tools/compose.mjs synthesises the source waveforms and uses FFmpeg with libmp3lame for encoding. No encoder binary is included |
| UI | Original CSS and Unicode marks. Georgia, generic serif, system UI and monospace resolve on the player’s system. No font software is redistributed |
| Preview images, comparison and recording | Captures of consecutive builds of this project running in SoftN Web. tools/reel.mjs uses the original recordings of the quay, sail, drums, flute, tower and finale music. |

Studio and its embedded guest SDK are part of SoftN. Three.js is supplied by the player. The dependencies, runtime and tools retain their upstream notices in the SoftN distribution. See the repository licence inventory for runtime redistribution.
