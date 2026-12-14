# ZIPP memory lifecycle

## Building long strings on ZIPP v0.0.49

On 14 December 2026 we ran the two released JavaScript Lite modules under
Node.js 24.19 on Windows. Each run used a fresh WebAssembly instance. Each
of 220 calls built two 10,000-character strings, appending one character at
a time to the first and prepending to the second. The guest held all 440
strings in an array. We measured before reading their contents because a
read can flatten a string. Both runs returned a total length of 4,400,000.

| Lite release | Guest heap estimate growth | Linear memory capacity growth |
| --- | ---: | ---: |
| v0.0.48 | 342,345,725 bytes | 552,861,696 bytes |
| v0.0.49 | 16,199,972 bytes | 25,952,256 bytes |

The numbers describe this string-building workload. They cannot predict
overall game memory, GPU allocations or frame rate. The automated test
below runs a shorter version against the shipped JavaScript/Python module,
checks the guest heap growth and verifies the full output.

## Engine disposal

The original measurement below was checked on 12 September 2026 against ZIPP v0.0.17, revision
`127477bd667eaf264a403ebd41c617b857574de2`, the engine then committed to SoftN. The installed
engine's own release and revision are in `packages/@softn/core/wasm-zipp/SOURCE.json`.

The 110 MB / 200-engine figure in ZIPP's HANDOFF.md is the historical **B306**
measurement. **B313** subsequently made the compiled Program owned and reclaimable
in all profiles, including safe-sandbox. The fix is commit
[`88d7e7dd`](https://github.com/f2i-com/zipp.org/commit/88d7e7dd), already included
in v0.0.17. The lifecycle regression checks also pass with the locally built
JavaScript/Python v0.0.18 artifact at revision
`2f5c4c8d5295b15b57beb894dd16dca3f4ff01ce` (14 September 2026).

The current engine distinguishes active engine usage from disposal totals.

| Resource | Current lifecycle |
| --- | --- |
| Initial compiled Program and VM state | Freed when the engine is disposed/freed. The B306 leak is fixed. |
| Definitions from dynamic compilation, including host eval | Freed with the engine. The instance tracks cumulative disposal totals in `disposedDynamic*`. |

SoftN's worker runtime terminates its Worker during cleanup. The main-thread
adapter shares an instance within its JavaScript realm. Each new engine
starts with fresh per-engine limits. The instance counters keep growing
across app lifetimes, even when the allocator reuses the freed memory.

The adapter calls `Engine.dispose()` before `free()` to record the disposal.
The wrapper is freed even if explicit teardown throws.

Run the focused downstream integration measurement against the real shipped WASM:

```sh
npm run test -w @softn/core -- test/zipp-lifecycle.test.ts --silent=false
```

The check runs 200 create/init/call/dispose cycles without eval and another 200
with one host eval per engine, validating results and disposal counters. On this
v0.0.17 checkout it reported zero retained dynamic-function bytes in the first case and
164,000 bytes in the second. These are different workloads from B306's two dynamic
compilations per engine and are not a like-for-like performance comparison.

WASM memory capacity and process RSS are logged separately. Capacity need not
shrink after allocations are freed; RSS also includes Node, V8, compilation and
allocator overhead. Neither figure alone proves a live-allocation leak. The tests
deliberately do not assert that process memory returns to its starting value.
