# Sinder on the Quay

Open [Sinder.game.json](Sinder.game.json) in Game Studio. Choose **Agent simulation** and **Start isolated simulation**. At tick zero the courier is at the origin. Sinder is three project units ahead. The straight camera points towards negative Z. The rail crosses the far edge of the quay.

1. Leave **forward** selected and advance 60 ticks. The courier walks for one simulated second at a target speed of two units per second. With acceleration in the 120 Hz physics solver the courier reaches Z = −1.975, about 1.025 units from Sinder.
2. Choose **Interact with sinder**. The message “Welcome to the quay!” appears once and `meet_sinder` joins the completed objectives. This disables the same interaction in normal play and in the action catalog.
3. Advance 120 more ticks forward. The capsule stops at Z ≈ −3.9052 against the rail at −4.2. Replay from seed 42. In ordinary rendered play, walk with **W** and use **E** in range.

## Reproduce from the repository root

```sh
npm ci
npm run build:packages
npm run e2e:install
npm test -w @softn/game
node apps/softn-game/scripts/build-agent-game.mjs
node --expose-gc examples/game-studio/sinder/verify.mjs
```

The export script writes `.cache/agent-check/Sinder.softn`. Open this local copy in the SoftN Web player and grant the desired scopes for that session. The SDK test reads [Sinder.replay.json](Sinder.replay.json) against the editable document's digest. Studio records the digest of the actual bundle it mounted. A replay belongs to its source and runtime build.

The browser check launches separate Chromium processes. One blocks GPU access, canvas contexts, animation frames and resize observers. The other uses a real WebGL2 context via SwiftShader. Both run the same physics, hooks, player and quest. The check compares 780 accepted ticks across the first walk, ten seeded replays and a collision run. It reports the first differing run, tick and field, with a tolerance of 0.0001 for positions and distances. Scripted input here exercises the SDK. Browser tool consent and the ZIPP player are separate integration tests.

## Sample local measurements

At checkout `7633b0c6` with the implementation applied, Chromium 153.0.8010.12 took 10.6 ms to prepare headless play and 4.6 ms for the first 60 ticks. The rendered WebGL2 process took 69.7 ms and 139.1 ms. No GPU-context or animation-frame requests occurred in the headless process. All 780 compared ticks matched and all ten replays matched their recorded hashes in both processes.

Node 24.19.0 took 10.68 ms to prepare the first run and used an additional 826,512 bytes of JavaScript heap after garbage collection. Ten batches of 600 ticks averaged 2,104 ticks/s including cooperative timer yields and receipt hashing. These single-run development measurements exclude browser launch, network, package loading, ZIPP setup and host authorisation. Heap differences depend on garbage collection and exclude native memory.
