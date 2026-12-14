# Flash Arcade

These four SWFs run in the ZIPP-Flash player. The homepage opens Brick Breaker first. In the Flash Arcade bundle, choose **Dual** to load a second game in its own worker.

| Game | How to play |
| --- | --- |
| Brick Breaker | Tap or press Space to take over from the demo. Drag or use the arrow keys to aim the paddle. Break several crystals in one return for a combo. |
| Starfield Shooter | Tap or press Space to start. Line up with the falling meteors. The ship fires automatically. Keep the chain going for up to 8× points. |
| Vector Clock | Tap Toggle Turbo or press Space to alternate between UTC and accelerated time. |
| Starweave | Tap to scatter the stars. Drag to move their orbit. The original AS3Particles.softn filename still works. |

## Rebuild the examples

From the repository root, run `node examples/flash-arcade/build.mjs --publish` to package the checked-in SWFs, artwork and shell into the five files under `apps/softn-site/public/examples/`. This command only writes local files.

To change the games, edit the ActionScript and vector artwork in `games/`. The two arcade games share `arcade.as`. The Flash Studio compiler is needed only for recompiling SWFs. The scripts look in the sibling checkout's `zipp-flash/web` by default. Set `ZIPP_FLASH_WEB` to another built web directory if needed.

```sh
node examples/flash-arcade/build.mjs --compile-games --publish
node examples/flash-arcade/games/build-games.mjs --check
node examples/flash-arcade/games/particles.mjs --check
node --test examples/flash-arcade/games/games.test.mjs examples/flash-arcade/games/particles.test.mjs
```

The player tests use the ZIPP-Flash WASM build when available. The homepage checks in `e2e/tests/runtime-extensions.spec.ts` use a combined site with the installed runtime packs.
