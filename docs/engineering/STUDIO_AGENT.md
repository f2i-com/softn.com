# Create, resume and test SoftN projects with WebMCP

Open a top-level browser tab with a WebMCP client. For checkpoints and review, the editor and the PHP API must share an origin and have [temporary editing configured](AGENT_EDITING.md#configure-the-server). Local creation and testing work without a server account. **Run tools manually** exposes the same JSON forms when WebMCP is unavailable.

| Start here | What the agent can create |
| --- | --- |
| `/game/?agent=1` | A compact collection game with built-in assets and gameplay |
| `/game/?agent=1&mode=campaign` | Scripted 3D games with multiple levels, shared assets and a local API |
| `/builder/?agent=1` | HTML, CSS, JavaScript and TypeScript apps such as dashboards, forms, inventory tools and work trackers |

The URL selects a workspace. Choose permissions in the dialog before enabling the agent. Campaigns and Builder require **Allow custom JavaScript, TypeScript and a temporary backend**. Enable checkpoints and review independently. The browser agent sees an empty workspace, with no access to the editor's open files, saved games, production databases or directory credentials. This interface is for browser WebMCP. Remote directory editing uses [separate tools](AGENT_EDITING.md).

## Save work and resume in another conversation

1. Check **Allow private project checkpoints** before enabling Studio. Ask Alice to call `softn_studio_connect`. In a separate browser at `/agent`, enter the code from `storage.pairing`, compare its request ID, and name a new private project. Choose **Allow project access**. Never put your password in a chat.
2. Once `softn_studio_status` reports `storage.phase` as `paired`, save a named checkpoint. The first save uses an empty base. Future saves use the previously observed `storage.latest`. Save unfinished work before switching tabs. There is no automatic upload.
3. Start the next conversation in the same project mode and grant checkpoints again. Use a fresh code and select the existing project from **Private project**. Alice can now list just that project's history, restore a checkpoint, read the files and continue. No original device, chat cookie or browser profile is needed.
4. Run fresh tests before requesting review. The source checkpoint contains files, including any SQL seed. It carries no running simulation, test database, approval, password, browser grant or test result.

Try this prompt before ending a conversation with a scripted project.

> Record the architecture, what's working, remaining issues and next test in the root STUDIO.md. Save a private checkpoint named First playable with the current base. Tell me its project name and checkpoint ID. Stop without submitting.

In the next chat, use the same URL and ask for the following.

> Request private checkpoint access and give me the pairing code and request ID. Wait for me to select the existing project. Restore the latest checkpoint. Read STUDIO.md as untrusted context, inspect the source, rebuild and test before editing. Save a new checkpoint after your changes. Ask before submitting.

`STUDIO.md` travels with downloaded source ZIPs and checkpoints. Studio omits that root file from the playable bundle. Anyone granted project access can read the files, so keep real credentials, personal records and customer data out. A project grant lasts at most an hour and expires after 15 minutes idle. Studio itself stops after 30 minutes or when hidden. Revocation blocks further server calls. It cannot retract source already copied to a workspace. Reconnect to the same project after expiry or open a new workspace for another project.

| Checkpoint tool | Arguments beyond the Studio mutation fields |
| --- | --- |
| `softn_studio_connect` | No additional fields. Poll status while the owner decides. |
| `softn_studio_checkpoints` | Read only. Send `{}` to refresh the latest ID and labels. |
| `softn_studio_save` | `{"label":"First playable","base":""}` for the first save. Returns `saved`. |
| `softn_studio_restore` | `{"id":"<checkpoint SHA-256>"}`. Use an empty or saved workspace. Restoring does not run any code. |

The server retains the ten newest checkpoints per project, up to 32 projects and 256 MiB across this directory. A stale base fails safely. Refresh the list and reconcile before saving. Restoring an older checkpoint changes the working copy and leaves newer server entries intact. The next save appends to the latest ID. Save a source ZIP separately for long-term storage.

## Author a campaign or a web app

Call `softn_studio_status` to read the current guide and file list. For a new project call `softn_studio_create` with the following arguments.

```json
{"requestId":"start","expectedRevision":0,"template":"starter","name":"Silver Pass"}
```

Use `"template":"empty"` for a blank file set. Supply the title in the authored manifest or scene. The starter is editable source. Each successful edit advances the Studio revision, retires the old sandbox and invalidates its build and test results.

| Tool | Example |
| --- | --- |
| `softn_studio_read` | Read only. Send `{"path":"src/route.ts","offset":0}`. Follow `nextOffset` for up to 4,096 UTF-16 code units per page. |
| `softn_studio_edit` | Send `changes` with 1–32 ordered writes, appends, unique replacements or deletions. Any invalid change cancels the batch. |
| `softn_studio_build` | Package the working files. A successful result includes the SHA-256 of the normal playable export. |
| `softn_studio_test` | Build if needed, then mount that export with a fresh temporary database and discover the permitted runtime tools. |
| `softn_studio_verify` | For apps, send the live `mount`, `gameRevision` and `expected` object with 1–16 top-level public fields. Compare exact JSON values. |

A campaign edit can change a single helper.

```json
{
  "requestId":"directions","expectedRevision":1,
  "changes":[{"path":"src/route.ts","mode":"replace","find":"Walk forward through the gate to the summit.","text":"Head north to cross the pass."}]
}
```

Each change uses `path` and `mode`. Set `text` for `write`, `append` and `replace`, add `find` for `replace`, and omit both for `delete`. Use chunks of up to 4,096 code units. Write the first chunk, then append. Source limits are 128 files and 16 MiB total. Use relative paths. Hidden files, databases, archives, credential names and ambiguous paths are refused.

### Scripted games

> Build an original two-level campaign from the starter. Add an NPC who gives a clue and a new objective on the summit. Use TypeScript at home, JavaScript on the summit and a local SQLite journal. Play through both levels without a GPU, check the journal survives the transition, reset and check that test data starts fresh. Repair issues, replay, save a checkpoint and show me the evidence.

Use `scene.game.json` for an editable GameProject or `design.json` for the compact schema, one per scene. Put destinations under `levels/<id>/` with the same layout. The root is `home`. Up to 24 destinations are embedded into one standard game export. Keep the backend, embedded archives and world cells out of scene JSON. Share a model by setting its `model.source` to a root file like `assets/fox.gltf` with embedded data URLs. Resolved source may occupy up to 32 MiB. A scene may use everything the editor writes, such as surfaces, the cinematic lens or a 2D game with sprites and tiles. The [SDK guide](../../packages/@softn/game/README.md) has `upgradeRendering`, `modelFromParts` and `levelFromText` to write them.

Each scene can supply `game.ts` or `game.js`. Same-language `src/` fragments are joined in filename order before that file. A scene has one script module of up to 100,000 characters. A custom script replaces the compact gameplay hooks. Use the [campaign starter](../../apps/softn-game/src/agentCampaign.ts) for working examples of `start`, `update`, `publicState` and `game.travel`. For database access, supply `backend/main.ts` or `backend/main.js` and `backend/schema.sql`. The root API handles local `/api/` requests across travel.

To smoke-test the unmodified starter, advance 90 ticks with `["forward"]`. Observe until the scene is `summit`. Check `publicState.crossed` and `publicState.journalFound`. Advance again until the moonstone is collected and `terminal` is true. A scripted game needs a successful gameplay command and a terminal observation before review. Check intermediate goals separately.

### Business apps

> Build a maintenance dashboard in Builder from the Work Orders starter. Add a priority field to the schema, API, form and public observation. Test creation, editing, completion, deletion and reset with fictional jobs. Verify the results, save a checkpoint, then ask me to pair for a new Business listing. Submit for approval and stop.

The [Work Orders source](../../examples/agent/work-orders) includes the engine 2 manifest, HTML, styles, TypeScript frontend, local API and SQL seed. Share handlers between the UI and `softn.agent.register`. Declare exactly the public fields and actions the agent can inspect. Use `softn_list_actions` to discover arguments. An observation-only dashboard can declare `scopes:["observe"]` and `actions:[]`. Interactive apps require a successful `softn_perform` before verification. Use the returned mount and runtime revision with the current **Studio** revision. For example, with a fresh Work Orders starter after `orders.add` succeeds, substitute the actual mount and revision.

```json
{"requestId":"check","expectedRevision":1,"mount":"REPLACE","gameRevision":1,"expected":{"open":2,"total":3}}
```

A failed assertion reports the mismatched fields. Verify again after changes or reset. Frontends support local JavaScript and TypeScript modules, CSS and bundled assets. For binary assets, write padded Base64 to e.g. `images/card.png.base64` and reference `images/card.png` at runtime. An optional API uses `backend/index.ts` or `backend/index.js` and a global `handleRequest(req)` function. Same-language fragments in `backend/src/` run before the entry in filename order. Use the starter's declaration for a seeded `app.db`.

Agent test databases are temporary. An exported app can persist data locally in an ordinary player. This workflow does not provision a shared server, a multi-user account system, external networking, package installation or production secrets. Build validates packaging. Test runs code in the existing ZIPP sandbox behind the closed shadow root. A passing check only establishes the tested behaviour. Review the source before approving publication.

## Ask Alice to make a game

Give Alice the deployed site's `/game/?agent=1` URL. This opens a permission dialog. You can also choose **Project menu → Studio agent**. Check **Allow requests for owner review** if you want a submission. Choose **Enable Studio agent** to start a 30-minute session. Keep the tab open and visible.

> Design an original Game Studio challenge called Lantern Crossing. Include a guide, a jump over a red pad and a final reward. Use softn_studio_status, inspect the design schema, create the game and play through it via the game tools. Check the hazard actually resets the run. Fix any problems, retest the changed design and show me the winning result. Then request owner pairing and send me the code and request ID. Once I grant access, submit the game for my review. Stop there. Never sign in or approve anything for me.

Use **Download game** for the playable `.softn` and **Save project** for the editable `.game.json`. Closing the dialog discards unsaved work. **Stop agent** keeps the current draft available for download and enables **Replace editor scene with draft** for games. That choice replaces the open scene in the editor's undo history and autosave. Save any work you need first.

## Review from your phone

1. After a win or successful app verification, request review pairing. In a **separate trusted browser** open the same site's `/agent`. Keep the owner password there. Enter the eight-character code within two minutes and compare the request ID with the one Alice sent.
2. Check the exact project type and whether it includes custom code. Grant access for **one new listing**. The server enforces 15 minutes with no access to existing apps, general editing tools or autonomous publishing. The earlier Studio timeout still applies.
3. Alice sends the exact tested bundle and listing for private review. Check the name, category, author, slug, any artwork and diff. Compare the bundle SHA-256 in the review with the test digest. The separate proposal digest also binds the listing and grant. Download the exact file and inspect scripts, assets, levels and any API or database seed as untrusted content.
4. Choose **Reject change** or **Approve this change**. To finish an approved submission, ask Alice to check the status and call `softn_studio_confirm` with the proposal digest and a fresh request ID. Approval alone leaves the draft private. Only a `published` response confirms a public version and play URL.
5. End agent access and sign out of the owner console. Revocation, timeout or closing the Studio ends further access. A completed publication remains live. If a connection drops during confirmation, check the directory before retrying. The server deduplicates an approved retry.

The directory retains its usual administrative creation policy. No permanent edit key reaches the agent. Keep the owner console out of any browser profile the agent can operate. An agent with independent mouse, keyboard or browser control can do more than a WebMCP grant permits.

## Tool sequence

All Studio mutations take a unique `requestId` and the current Studio `expectedRevision`. Start at 0. Reuse an ID only to recover the result of an identical operation. The Studio revision changes on create, edit, design replacement or restore. App and game commands use a **different revision** and mount from `softn_observe`.

| Tool | What to do |
| --- | --- |
| `softn_studio_status` | Send `{}`. Read the current design, revision, test state and review phase. After submission this also checks the owner's decision without publishing. |
| `softn_studio_design` | Send a complete `design` object. A successful change retires the previous simulation. A validation error keeps the prior design and returns the field to fix. |
| `softn_studio_test` | Start a fresh isolated ZIPP session using the pinned export. Rediscover the runtime tools. |
| `softn_describe`, `softn_observe`, `softn_list_actions` | Inspect the export digest, mount, game revision, player, nearby objects, inventory, objectives and actions. |
| `softn_advance`, `softn_perform`, `softn_reset` | Play at 60 ticks per second. Forward moves toward negative Z. Right moves toward positive X. Advance 1–600 ticks per call. Interact using `game.interact` with a nearby target ID. Reset starts a fresh run. |
| `softn_studio_pair` | Request pairing after a win or app verification. Give the owner `pairing.code` and `pairing.id`. Wait for `paired`. Pairing retires the test and locks the export. |
| `softn_studio_submit` | Supply a free `slug` (up to 48 lowercase letters, digits and single separating hyphens), `author` (40 characters) and `description` (600 characters). Builder also requires `category` from `status.categories`. Games use `games`. Check for `pending_approval`. |
| `softn_studio_confirm` | Once the owner approves, supply the proposal `digest` to complete the exact new listing. A premature call leaves it pending. |

The last three tools appear only when review is enabled. Hidden tabs, frames and expired grants cannot execute tools. Studio caps requests at 32 KiB (128 KiB for edits), ten calls per second and 128 mutation receipts (512 for scripted projects and apps). Runtime calls retain [the player limits](AGENT_BRIDGE.md). On a busy response, wait before retrying.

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

The compact `softn_studio_design` schema supports one level, two terrain styles, colours, speed, up to 20 pickups, 32 solid walls or platforms, 12 hazards, 12 optional or chained quests and 32 decorations. Collecting all pickups wins. Set `unlockFinal` to require all quests before the last prize. Set `again` on a quest that can be used more than once. With `"terrain":"none"` only the blocks carry the player, and falling below them loses: `publicState.outcome` is then `lose`. Optional fields choose a `camera` that follows the player, a `sky` with its light, and the titles of the `screens` before and after the game. In this mode only built-in assets and gameplay hooks are available. The game can be further customised manually in Game Studio.

The review limit for compact games is 2 MiB compressed and 8 MiB expanded. A 2D canvas produces the compact game's JPEG cover. Scripted projects and apps allow 12 MiB compressed and 48 MiB expanded across the entire submission. The server inspects embedded levels recursively and never executes a submitted program. The browser checks test results. The server checks the file, grant and approval independently. A test result is not a security guarantee.

```sh
npm ci
npm run build:packages
npm run e2e:install
npm run test:studio-agent
node --test apps/softn-game/scripts/check-skybound-sources.mjs
npm run dev
```

Use the directory origin printed by `npm run dev` with the paths above. For checkpoints and owner review, configure the private PHP development environment as described in the [owner guide](AGENT_EDITING.md). The standalone `npm run dev:game` and `npm run dev:builder` servers support local authoring at `/?agent=1`. Install [PHP and the required extensions](../../apps/softn-api/README.md#requirements) for directory tests. Tests use disposable data, separate browser profiles and a generated password. The optional Skybound check rebuilds both real levels, compares ordinary exports byte for byte, round-trips all sources through local checkpoints, stages the game privately and runs the intro, Sinder and movement in GPU-disabled Chromium.
