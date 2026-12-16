# Skybound production log

Target the v1.0 brief at SoftN 868b714a8d30797d15f477c03fd646d613619776 (0.0.61 plus one commit, Node 24.19.0). No tracked AGENTS.md. Since v0.0.59 the game SDK and editor source changes concern resolution and viewport scheduling. Use this checkout's player and worker together.

- [x] Trace Wildlight, Amber Run, Cloud Post, Manta School, Snowcap Sprint, Studio guest, level validation and bundle pipeline. Editor Play and export both use the worker, game.js hooks and a bounded flat level state. Travel returns Promise<boolean>. Rotations are degrees in projects and radians in hooks. Parent owns XDB. Use Studio's bundleGame through Vite SSR.
- [x] Baseline clean install/build, SDK tests, editor Maple and Wildlight return.
- [x] M0. Export two minimal rooms. Measure keyboard helm, follow camera, prompt, flag, XDB write, reopen in child and return in Web. Keep capture.
- [x] M1. Assemble editable blockouts with stable IDs. Complete the whole route using deterministic quest, save, flight and traversal modules. Verify exported keyboard run.
- [x] M2. Replace blockouts with original scenery, actors, props and animation. Stage title, shots, audio, accessible HUD and touch. Review real captures and refine.
- [x] M3. Exercise failures, restart and creator re-export, renderer modes, timing and repeated trips. Package projects, prefabs, manifest, source, screenshots and build/test instructions. Integrate example and showcase locally. Report unverified targets explicitly.

The two project JSON files own transforms and materials after initial generation. Assembly only refreshes bundled scripts, backend and child bytes. Rebuild content explicitly into a fresh directory for art iteration. Never publish from the build.

## Release review

- [x] Baseline and M0. See BASELINE.md and the two short room recordings in the release evidence folder. The Web player restored flag 8, then returned it home.
- [x] M1. Completed the exported greybox on a clean save. Kept the original progress log and the blockout generator.
- [x] M2. Reviewed the moving camera and hero assets in Chromium. Corrected dock height, stair continuity, portrait framing, companion paths and small-screen controls. Confirmed the restored route and final Explore state.
- [x] M3. Verified exported play, five reopens, invalid child recovery, WebGPU and WebGL 2 timing, touch and focus, audio lifecycle, edited child replacement and local showcase. See REPORT.md for measurements and open risks.

## Second visual pass

- [x] Archive the prior release locally and compare the same camera positions in both builds.
- [x] Author the matching compass details, rigging, animated characters, tower, village, skies, hanging islands, weather, lighting, UI and close-up camera effects.
- [x] Add optional lens supersampling and fade undersampled contact shading on both backends. Check the two worker shaders in Chromium and run the SDK, editor, site and container tests.
- [x] Confirm a full assisted and unassisted run, five restores and the re-exported puzzle edit. Time visible feedback, record native draw calls, check worker heaps and live loops during ten round trips through the full artwork.
- [x] Record three 60-second windows at the quay, in flight and at the restored lens with the discrete and integrated GPUs. See REPORT.md and tests/graphics.md.
- [x] Refresh previews, showcase, release video and the offline slider for direct comparison.

## Further validation

- [ ] Meet the provisional desktop frame budget on a reference midrange machine. Test touch on a physical phone.
- [ ] Observe three new players to measure discovery time and tune the journey. No independent playtesters were available.
- [ ] Measure GPU memory during repeated full-art journeys. Check browsers beyond Chromium separately.
