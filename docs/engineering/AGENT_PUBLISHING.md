# Publish a SoftN app with an agent

For a game designed and tested by a browser agent, see [Game Studio owner review](STUDIO_AGENT.md). It uses separate pairing and approval on the owner's device.

For a site owner's time-limited grant to edit existing apps, create drafts, update artwork or unpublish a listing, see [temporary editing via WebMCP and remote MCP](AGENT_EDITING.md). This page describes the independent submission and publisher workflows.

An app-testing grant never authorises a directory upload. The
[runtime bridge](AGENT_BRIDGE.md) works with an isolated application
session. Its `publish()` method refreshes observed state. A manifest,
guest script or game cannot grant access to the publisher.

## In SoftN Agent or Builder

Ask the assistant to check the app and prepare it for publication.
`prepare_publish({})` checks the project, then ties the offer to the
current in-memory files, project and completed run. If the project
changes, request a fresh review. Old chats cannot recreate a grant.

Choose **Review publishing** or open **Publish** yourself. Review the
archive and listing. Choose a thumbnail if desired. Submit a new app or
use an owned listing for a version. **Change only the picture** leaves the
current version in place. If the upload succeeded but the image failed,
use **Send the picture again**. Save the edit key privately. The model never
receives it as a tool result. A hosted FormLogic editor retains its site's
existing workflow.

## With ChatGPT or another WebMCP client

Use a secure, authorised directory with these changes installed. Cloud
browsers need a reachable test origin. A loopback URL on your computer
is normally accessible only to local clients. Never expose a development
server to the internet or put credentials in an agent conversation.

1. Open `/publish?agent=1`. The query expands the controls. It grants nothing.
2. For an existing archive, select one valid `.softn` in the normal form.
   Choose a picture there if desired. Otherwise the agent can supply both.
3. Choose **Enable agent submission** yourself. Check the connected
   indicator and keep this tab in the foreground. A framed page cannot
   start a grant. Try this request in your agent client.

> Check softn_submission_status. Prepare a new listing for the selected
> bundle with softn_submit_app. Use a category from the status result.
> Do not click approval controls or handle credentials. Wait for me to
> review the files. Once I approve, check the status and give me the
> published URL and version. Do not push to Git.

4. Inspect the listing, permissions, backend and thumbnail. Download the
   exact archive and check its contents. Compare the SHA-256 digest if
   you have a local copy. Everything in the archive may become public,
   including databases, scripts and image metadata. Discard unexpected
   proposals. To proceed, tick the acknowledgement and choose
   **Approve and publish**.
5. Check the public receipt. End agent access before copying or revealing
   the edit key. Keep a backup outside the app and its repository.

No WebMCP tool on the submission page approves, reveals keys, updates an existing listing, deletes
or runs Git. The UI checks for a trusted click. Browser automation can
simulate user input, so retain control during approval. A client with
independent mouse, keyboard or filesystem access requires separate trust.

### Tool contract

Call `softn_submission_status` with `{}`. Use the returned `submissionId`,
one category ID and optionally a subcategory slug from that category.
For an inline app, send the following to `softn_submit_app` after
substituting the two IDs.

```json
{
  "submissionId": "REPLACE_WITH_CURRENT_ID",
  "requestId": "hello-1",
  "name": "Hello Harbour",
  "category": "REPLACE_WITH_CATEGORY_ID",
  "author": "Harbour Workshop",
  "description": "A small local greeting.",
  "tags": "example,greeting",
  "html": "<!doctype html><title>Hello Harbour</title><h1>Welcome aboard</h1>"
}
```

- With `source: "selected"`, omit both `html` and `bundleBase64`. The
  archive is fixed for that session. The form accepts up to 64 MiB.
- Otherwise provide one of `html` (up to 262,144 UTF-16 code units,
  packaged as index.html) and `bundleBase64` (standard padded base64,
  up to 8 MiB decoded). Use the picker or CLI for larger apps.
- If `selectedThumbnail` is false, optionally include `thumbnailBase64`.
  Supply raw standard base64 without a data URL prefix. An agent cannot
  replace a picture the owner already selected.
- Optional `subcategory`, `tags` and `notes` are strings. Follow the
  registered schema. Additional fields, local paths, remote fetches,
  keys and hosting settings are outside the contract.
- `pending_approval` means the file is local. Only `published` confirms
  publication. The receipt includes public page, play and thumbnail URLs, slug,
  version, picture kind, a warning flag and Git commands without a password.
- Repeating the identical request returns the existing status.
  Changed content with the same ID gives `ID_CONFLICT`. One new
  browser-hosted app can be proposed per grant. Use a new grant after
  discarding. There are five preparation attempts and ten calls per second.
- On `rejected`, read the owner's error. On `outcome_unknown`, check
  the directory before doing anything else. The request may have succeeded.
  Approved uploads time out after two minutes. There is no automatic retry.

Stop, navigation, losing foreground visibility or 15 minutes end access.
Stopping cannot undo an approved request. Keep the page open to receive
the key. If WebMCP is unavailable, choose **Return to form**. The regular
form works without WebMCP. Build with `VITE_SOFTN_AGENT=0` to hide the
directory entry point.

## From a local checkout or CI

With Node 24.19+ and dependencies installed, this command only prepares
a local plan. Use a built archive or a clean app directory.

```sh
npm run --silent publish:app -- --site https://softn.com --source ./dist/app.softn --thumbnail ./cover.png
```

Review the destination, operations, files, effective listing, hashes and
permissions. An approval ID binds the reviewed content. It does not prove
consent. After explicit authorisation for that destination and content,
repeat with `--approve <approvalId>` using the returned value. Each plan
is valid once for 15 minutes. An omitted slug creates a new listing.
Use `--slug <existing-slug>` for updates. The CLI never pushes Git changes.
See the [CLI guide](../../scripts/publish/README.md) for private credential
storage, environment variables, partial failures and examples.

## Include a thumbnail in a bundle or Git push

Commit the image inside the app. A minimal ready-to-run project has this
`manifest.json`, a real `index.html` and `assets/cover.png`.

```json
{
  "name": "Hello Harbour",
  "version": "1.0.0",
  "main": "index.html",
  "thumbnail": "assets/cover.png"
}
```

Use an exact path from the bundle root. The default limits for PNG, JPEG,
GIF and WebP are 2 MiB, 8,192 pixels per side and 16 million pixels total.
A 16:10 card works well. Explicit uploads take precedence. Every declared
picture must still validate. With neither source, updates keep the current
picture and new listings fall back to the icon or placeholder. Leaving the
declaration in place means a later version will use that bundled asset again.

After publication, check existing remotes, then use the Git instructions
for the returned slug inside the app repository. The first five commands
configure a push-only remote. The separate final command publishes and
requires its own approval. Enter the edit key privately at Git's password
prompt. The slug is the username. Keep the key out of commands and URLs.
A normal Git push may transmit earlier history even though the directory
retains only the published tree. Use
`git push softn "HEAD^{tree}:refs/heads/main"` for a tree-only update.
The directory does not support clone or pull. See the
[directory API guide](../../apps/softn-api/README.md) for Git limits,
multipart and JSON uploads, secret checks and cache revisions.

## Local verification

```sh
npm ci
npm run build:packages
npm run e2e:install
npm run test:publish
npm test -w @softn/api
npm test -w @softn/site
npm test -w @softn/editor-shared
```

The [browser test](../../examples/agent/submission.mjs) uses a temporary
loopback PHP directory and Chromium's native experimental WebMCP registry.
It checks consent, duplicate requests, an actual image, the public receipt
and cleanup. The fallback test masks WebMCP. The API's Git tests push
with the Git executable against a disposable directory. Install PHP with
the required extensions and Git for those paths. Studio tests use a
scripted provider. These checks cannot establish support in a particular
deployed ChatGPT client.
