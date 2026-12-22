# @softn/editor-shared

Builder and Studio share these project and workspace tools.

- `webStarters` supplies what a new project can start from. `STARTER_APPS` is
  the three finished apps of `examples/offline-web-apps`, each with its picture;
  `createStarterApp(id)` returns the editable source of one as path/content
  pairs. `createWebStarter(id, options)` writes a small app in JavaScript,
  React or Vue under a name of its own. React and Vue projects include their
  own local production library. The editors build those libraries with
  `starterVendorsPlugin()` and cache them for offline creation.

## Publishing from Agent and Builder

Both editors use `PublishModal` to check the generated archive and submit a
new listing or a version through `directPublish`. The trusted editor sends
requests only to its own directory API and refuses redirects. Edit keys stay
in the browser's directory key store and are hidden by default. Keep a backup
outside the project, especially if the browser cannot save the key.

In Agent, ask to publish the current app to SoftN. The `prepare_publish` tool
takes no arguments and checks the current project. Once the run finishes,
choose **Review publishing** in chat. The offer expires if the files change.
Select the listing and confirm the public upload in the dialog. The tool
receives no credentials and cannot submit the form. FormLogic-hosted editors
keep their own save workflow.

Choose a PNG, JPEG, WebP or GIF as the listing's picture. An explicit selection
overrides the preview from `manifest.thumbnail`. On an existing listing,
**Change only the picture** changes the image without creating another version.
If a new listing succeeds but its picture fails to save, **Send the picture again**
keeps the listing and edit key intact.

The Git instructions appear after publication and when choosing an existing
listing. Copy the setup into a repository with `manifest.json` at its root.
Check the remote and committed files before running `git push softn`. Use
the edit key at Git's password prompt. A committed thumbnail can be named in
the manifest with `"thumbnail": "assets/card.png"`.

## Other shared tools

- `handoff` — staging a bundle for the runtime or the publish page and
  handing back the address that claims it (desktop builds export instead;
  another-origin receivers are refused before staging).
- `remoteOpen` — fetching a bundle from a same-origin `?open=` link, bound
  to the workspace it was started for: redirect-origin check, bounded read,
  body cancelled and result dropped when the workspace moved on.
- `useModalFocus` — keyboard ownership for a modal: initial focus, Tab
  trap, Escape closes, focus returns to the opener.
- `hostedEditor` — the private channel FormLogic drives an embedded editor
  through. `apps/shared/hostedEditor.ts` re-exports it: FormLogic's
  `build-app-editors.mjs` checks that path exists, so it stays. AI requests
  carry text to every host; to a host that announced `aiTools: 1` in
  `formlogic-editor-connect` they may also carry `tools` and structured
  messages and get tool calls back (`requestHostedAIReply`). An editor with an
  agent (Studio) also announces `agentRuns: 1`: a host that answers it may
  open the editor with a `brief` for the agent (`readHostedBrief`) and hears
  how the agent is doing (`reportHostedAgentStatus`). Any host may name its
  own save button with `saveLabel` on `open`; the editors' buttons that save
  back to it then say the same (`hostedSaveLabel`, `useHostedSaveLabel`), and
  may say which AI answers the editor's requests with `aiLabel` on `open`
  (`hostedAiLabel`, `subscribeHostedAiLabel`). The wire is described in
  `docs/engineering/FORMLOGIC_INTEGRATION.md`.

Each editor keeps a thin module with its own signature on top of these
(`apps/softn-builder/src/utils/handoff.ts`, `apps/softn-studio/src/lib/handoff.ts`,
and the `openRemoteBundle` in each), so call sites and tests are unchanged.
