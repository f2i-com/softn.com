# Create, playtest and submit a game with a browser agent

Use Game Studio in a top-level browser tab with a WebMCP client. For directory review, the site must serve Game Studio and the PHP API on the same origin and have [temporary editing configured](AGENT_EDITING.md#configure-the-server). Local design and testing work without a server account. A manual form can invoke the same tools when the browser has no WebMCP provider.

## Ask Alice to make a game

Give Alice the deployed site's `/game/?agent=1` URL. This opens a permission dialog. You can also choose **Project menu → Studio agent**. Check **Allow requests for owner review** if you want a submission. Choose **Enable Studio agent** to start a 30-minute session. Keep the tab open and visible.

> Design an original Game Studio challenge called Lantern Crossing. Include a guide, a jump over a red pad and a final reward. Use softn_studio_status, inspect the design schema, create the game and play through it via the game tools. Check the hazard actually resets the run. Fix any problems, retest the changed design and show me the winning result. Then request owner pairing and send me the code and request ID. Once I grant access, submit the game for my review. Stop there. Never sign in or approve anything for me.

Use **Download game** for the playable `.softn` and **Save project** for the editable `.game.json`. Neither requires pairing. The draft stays in memory. Closing the dialog discards it. **Stop agent** keeps the current design available for download and enables **Replace editor scene with draft**. That choice replaces the open scene in the editor's undo history and autosave. Save any work you need first.

## Review from your phone

1. After a winning test, the agent can request a pairing code. In a **separate trusted browser** open the same site's `/agent`. Keep the owner password there. Enter the eight-character code within two minutes and compare the request ID with the one Alice sent.
2. Check that the client is **Game Studio** and the offer is for **one new game**. Grant access. The server enforces 15 minutes with no access to existing apps, no general editing tools and no autonomous publishing. The earlier Studio timeout still applies.
3. Alice sends the exact tested bundle, generated cover and listing for private review. Check the name, author, slug, artwork and diff. Compare the bundle SHA-256 in the review with the playtest digest. The separate proposal digest also binds the listing and grant. Download the exact file for inspection and handle its scripts as untrusted content.
4. Choose **Reject change** or **Approve this change**. To finish an approved submission, ask Alice to check the status and call `softn_studio_confirm` with the proposal digest and a fresh request ID. Approval alone leaves the game private. Only a `published` response confirms a public version and play URL.
5. End agent access and sign out of the owner console. Revocation, timeout or closing the Studio ends further access. A completed publication remains live. If a connection drops during confirmation, check the directory before retrying. The server deduplicates an approved retry.

The directory retains its usual administrative creation policy. No permanent edit key reaches the agent. Keep the owner console out of any browser profile the agent can operate. An agent with independent mouse, keyboard or browser control can do more than a WebMCP grant permits.

## Tool sequence

All Studio mutations take a unique `requestId` and the current Studio `expectedRevision`. Start at 0. Reuse an ID only to recover the result of an identical operation. A revision changes on a successful design replacement. Game commands use a **different revision** and mount from `softn_observe`.

| Tool | What to do |
| --- | --- |
| `softn_studio_status` | Send `{}`. Read the current design, revision, test state and review phase. After submission this also checks the owner's decision without publishing. |
| `softn_studio_design` | Send a complete `design` object. A successful change retires the previous simulation. A validation error keeps the prior design and returns the field to fix. |
| `softn_studio_test` | Start a fresh isolated ZIPP session using the pinned export. Rediscover the six normal player tools. |
| `softn_describe`, `softn_observe`, `softn_list_actions` | Inspect the export digest, mount, game revision, player, nearby objects, inventory, objectives and actions. |
| `softn_advance`, `softn_perform`, `softn_reset` | Play at 60 ticks per second. Forward moves toward negative Z. Right moves toward positive X. Advance 1–600 ticks per call. Interact using `game.interact` with a nearby target ID. Reset starts a fresh run. |
| `softn_studio_pair` | Request pairing after a win. Give the owner `pairing.code` and `pairing.id`. Wait for `paired`. Pairing locks further design changes. |
| `softn_studio_submit` | Supply an unused `slug` (up to 48 lowercase letters, digits and single separating hyphens), `author` (40 characters) and `description` (600 characters). The export supplies the title. Check for `pending_approval`. |
| `softn_studio_confirm` | Once the owner approves, supply the proposal `digest` to complete the exact new Games listing. A premature call leaves it pending. |

The last three tools only appear when review requests are enabled. Hidden tabs, frames and expired grants cannot execute tools. Studio caps JSON at 32 KiB, ten calls per second and 128 mutation receipts. Game calls retain [the player limits](AGENT_BRIDGE.md). On a busy response, wait before retrying.

## A working game

Send this to `softn_studio_design` or paste it into **Run tools manually**. For the decorated version, use [the complete design](../../examples/game-studio/lantern-crossing/design.json) as the value of `design`.

```json
{
  "requestId": "lantern-1",
  "expectedRevision": 0,
  "design": {
    "name": "Lantern Crossing",
    "pickups": [{"id":"star","x":0,"z":-3}],
    "quests": [{"id":"keeper","kind":"lantern","x":1,"z":0,"message":"Leap over the red pad!"}],
    "unlockFinal": true,
    "hazards": [{"id":"lava","x":0,"z":-1.7,"width":2,"depth":0.35}]
  }
}
```

Call `softn_studio_test` with `{"requestId":"test-1","expectedRevision":1}`. Observe, then use the returned mount and game revision in `softn_perform`.

```json
{"requestId":"talk","mount":"REPLACE","expectedRevision":0,"action":"game.interact","args":{"target":"keeper"}}
```

Use the new game revision from the interaction in `softn_advance`.

```json
{"requestId":"leap","mount":"REPLACE","expectedRevision":1,"ticks":90,"inputs":["forward","jump"]}
```

Expect `terminal: true` and `star` in inventory. A run that touches the red pad restarts. Check `publicState.lastHazard`, interact again and adjust the jump. To practise repairing a game, add a tall wall across the path, verify that forward motion stops and revise its height or placement. Run a new test after every edit.

## Scope and local checks

The authoring schema supports one 3D level with a player, two terrain styles, colours, speed, up to 20 pickups, 32 solid walls or platforms, 12 hazards, 12 optional or chained quests and 32 decorations. Collecting all pickups wins. Set `unlockFinal` to require all quests before the last prize appears. The compiler uses built-in assets and trusted gameplay hooks. The tool accepts no scripts, backend, external assets, file paths or editor project reads. The game can be further customised manually in Game Studio.

The browser checks for a win on the current export. A playtest demonstrates one successful path. The server validates the archive and approval independently, and owners should inspect the submitted code. The server limits a Studio upload to 2 MiB compressed and 8 MiB expanded. With a 2D canvas, Studio renders the actual scene in software for the bundled JPEG cover.

```sh
npm ci
npm run build:packages
npm run e2e:install
npm run test:studio-agent
npm run dev
```

Use the local directory origin printed by `npm run dev` and append `/game/?agent=1`. For local owner review, configure the private PHP development environment as described in the [owner guide](AGENT_EDITING.md). The standalone `npm run dev:game` server is sufficient for local creation and play. The test suite uses disposable data, two browser profiles and a generated password. Install [PHP and the required extensions](../../apps/softn-api/README.md#requirements) for directory tests. It never needs production credentials.
