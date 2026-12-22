# Temporary app editing in SoftN

Use the owner console to grant temporary access to a browser agent or a remote MCP client. Both use the same PHP permissions, drafts, version checks and approval queue. A link, an app testing grant and the [public submission form](AGENT_PUBLISHING.md) cannot authorize editing. The feature starts disabled.

## Configure the server

Deploy the PHP directory build with the updated API libraries, site assets and server routing rules. The static-only package cannot host the authorization server. Keep the existing private `data/` folder. No new daemon or database is required.

PHP reads the following settings from its server environment or a private `.env` file. For a site at `/var/www/html/softn.com`, the default file is `/var/www/html/softn.com/data/.env`. If you use `SOFTN_DATA_DIR`, the default file follows that directory. For a file outside the web root, set `SOFTN_AGENT_ENV_FILE` to an absolute path such as `/etc/softn/.env` in the PHP service environment. Restrict read access to the operator and PHP service.

```dotenv
SOFTN_AGENT_ORIGIN=https://softn.com
SOFTN_AGENT_PASSWORD=
```

Fill the blank with a unique, randomly generated password of 16–512 bytes. An empty or short value disables access. **Keep the password out of chat, URLs, command history, client-side Vite variables, source control and app files.** The origin must match the canonical HTTPS site including any nondefault port, with no path.

For a stored verifier, replace the password line with `SOFTN_AGENT_PASSWORD_HASH=` followed by a PHP Argon2id hash. Use only one credential setting. This Bash example reads a hidden password and passes it to PHP over stdin.

```bash
read -rs -p "New SoftN agent password " pw
printf '\n'
printf '%s' "$pw" | php -r 'echo password_hash(stream_get_contents(STDIN), PASSWORD_ARGON2ID), PHP_EOL;'
unset pw
```

The parser accepts one key per line, paired quotes and literal dollar signs. Put comments on separate lines. PHP process variables take precedence, including empty variables. If PHP-FPM clears the environment, use its pool configuration or the default file. Behind a reverse proxy, configure only trusted proxy addresses in the directory's `trustedProxies` setting. Forward Host, HTTPS scheme and Authorization. Verify that HTTP requests to `/data/`, dotfiles and API libraries are refused.

## Pair a browser agent

For a new game or web app, use [Studio agent](STUDIO_AGENT.md). Review allows one new listing and binds publication to a separate approval. Private checkpoint access uses another code. Choose the exact project when resuming, or name a new project. This shares its source and history with the requesting browser and lets it append checkpoints. It cannot change published apps. Neither Studio credential works as a general remote MCP token.

1. Give the agent `https://softn.com/agent?connect=1` after deploying your build. Ask it to choose **Request access** and tell you its pairing code and request ID.
2. Open `https://softn.com/agent` in a trusted browser or separate profile that the agent cannot control. Sign in yourself. Enter the eight-character code and compare the request ID. The request expires in two minutes.
3. Select exact apps or explicitly confirm all eligible apps, including future apps. Select permissions and a duration. Start with inspection and draft editing. Add publishing only if needed. Leave autonomous changes off for owner review.
4. Choose **Grant access**. The requesting tab proves possession of its random verifier and claims the grant once. The code alone cannot claim it. Keep the agent tab open. The workspace includes a manual tool selector and JSON form when WebMCP is unavailable.
5. Review pending operations in the owner console. Compare the diff and digest. Download the exact draft to inspect binary assets or truncated text in an isolated environment. Treat app source as untrusted content. Choose **Approve this change** or **Reject**. After approval the agent repeats the exact operation to complete it.
6. Choose **Revoke access** to end a session. **End access** and closing the workspace also request termination. If the browser loses its network connection, verify revocation in the owner console. Signing out of the owner console leaves existing grants independently revocable.

Try this prompt with a WebMCP agent.

> Request access and show me your pairing code and request ID. Wait for my grant. Call softn_list_apps and inspect the selected app. Stage a heading change with softn_edit_files. Show me the diff and digest. Stop before publishing or changing the listing.

## Connect remote MCP or ChatGPT

Use a client with Streamable HTTP, OAuth authorization code, PKCE and dynamic client registration. On a ChatGPT account and workspace that support custom MCP connections, add `https://softn.com/api/admin/mcp` as the server and choose OAuth. Use a reachable HTTPS test origin first. See [OpenAI MCP authentication](https://developers.openai.com/apps-sdk/build/auth/) for client registration and callback settings.

Start the connection in the client. On the SoftN consent page verify the site, client ID and exact callback domain. A client supplies its own display name. Enter comma-separated canonical app slugs or confirm all apps. Choose scopes, duration and approval mode. Enter the password on the trusted SoftN page. The client redeems a one-time code using its verifier and handles the resulting bearer token. The owner can close the browser after authorization and return to `/agent` for review and revocation.

| Purpose | Address |
| --- | --- |
| MCP tools | `/api/admin/mcp` |
| Protected resource metadata | `/.well-known/oauth-protected-resource/api/admin/mcp` and `/.well-known/oauth-protected-resource` |
| Authorization server metadata | `/.well-known/oauth-authorization-server` |
| Client registration | `/api/admin/oauth/register` |
| Authorization and exchange | `/api/admin/oauth/authorize` and `/api/admin/oauth/token` |

The [MCP authorization flow](https://modelcontextprotocol.io/specification/latest/basic/authorization) uses the service scope `softn:agent`, exact callback matching with the loopback IP port exception, resource binding, S256 PKCE, single-use codes and registered client authentication. Each grant has narrower app and operation scopes. [Streamable HTTP](https://modelcontextprotocol.io/specification/latest/basic/transports/streamable-http) uses JSON responses without a persistent SSE stream. There is no refresh token. Reauthorize after expiry. Registration records expire after 30 days. Clients requiring only static tokens or remote client metadata documents need another registration mode.

## Permissions and tool calls

Remote MCP uses the names below. Browser WebMCP and the manual form add `softn_` to each name. Discovery lists only granted tools. PHP rechecks the session and permissions on every call.

| Grant | Tools | Effect |
| --- | --- | --- |
| `read` | `list_apps`, `list_files`, `read_file` | Inspect permitted listings, revisions and archive entries. |
| `draft` | `edit_files`, `review_changes` | Add, replace and remove files in a private draft. |
| `create` | `create_app` | Stage a new listing and app with an unused slug. |
| `publish` | `publish_version` | Commit an authorized draft as a new app or version. |
| `listing` | `update_listing`, `set_thumbnail` | Update metadata and validated artwork. |
| `unpublish` | `unpublish_app`, `restore_app` | Hide and restore a listing while preserving the folder, versions and saved data. |

Draft, listing and unpublish grants include inspection. To create new apps only, select no existing apps and grant create, draft and publish. New apps join that grant. The generated permanent edit key is discarded. An administrator can issue a replacement later through the existing publisher key rotation API.

### Change existing files

Call `list_apps` with `{}`, then `list_files` and `read_file`. Follow `nextOffset` for subsequent pages. Text is UTF-8 and binary content uses standard base64. Pass the following example to `edit_files` for an app named `harbour` at version 3 with those files. Each entry supplies an entire replacement, a new file or a removal.

```json
{
  "slug": "harbour",
  "expectedVersion": 3,
  "requestId": "harbour-edit-1",
  "files": [
    {"path":"index.html","text":"<!doctype html><title>Harbour</title><h1>Welcome aboard</h1>"},
    {"path":"old-banner.txt","remove":true}
  ]
}
```

Ask `review_changes` for `{"slug":"harbour"}` and use `draft:true` on file reads. Send the returned **draft digest** to `publish_version` as `digest` with the same slug, expected version and optional notes. An `approvalRequired:true` response supplies a separate **operation digest** for owner review. After approval retry the original arguments, including the draft digest. Inspect the resulting version before reporting success.

### Create an app

Use `create_app` with this input, then follow the review process with expected version 0.

```json
{
  "slug":"harbour-demo",
  "name":"Harbour Demo",
  "category":"tools",
  "files":[{"path":"index.html","text":"<!doctype html><title>Harbour</title><h1>Harbour Demo</h1>"}]
}
```

Listing tools need `slug`, `expectedVersion` and the latest `revision` from `list_apps`. Supply `fields` for metadata or `base64` for a thumbnail. Refresh a changed version before restaging. Use `replaceDraft:true` to restart from the live bundle. Give each mutation a unique request ID. Retrying the same ID and content returns a receipt for a completed operation. The manual form supplies the ID.

## Limits and security

- Owner login lasts 15 minutes. Grants last 15 minutes, 1 hour or 4 hours with a 15-minute idle limit. Polling status does not renew access. The directory allows 16 concurrent sessions, 4 drafts per session, 120 calls per minute and 256 distinct mutation requests per grant.
- The default JSON limit is 256 KiB including the protocol envelope. Base64 consumes extra space. Reads return up to 48 KiB at a time. Large assets may require the normal publisher. Draft storage permits 16 MiB plus room for one existing base archive, bounded by the directory bundle limit.
- Temporary credentials are random. The private `data/agent-access/` folder holds digests, pending changes, receipts, drafts and bounded history. The directory backup omits it and `data/.env`. A restore keeps the server's own `data/.env`, and with `--force` removes the grants. The activity log shows the base version for a publication approval and the resulting version for a completed publication. Ended sessions retain up to 50 activity events each for the ten most recent sessions for up to seven days. Expiry is enforced on access and cleanup runs on the next grant transaction.
- The directory keeps up to 256 registered MCP clients for 30 days each. Registration needs no password, so at the limit a new client replaces one you have never approved.
- Pairing requests (64 at a time), consent forms, registered clients and the counts of attempts are kept in tables that anyone's request can fill. A full table drops the oldest entry of the network that holds the most, an IPv4 /24 or an IPv6 /48, so a flood pushes out its own entries and not yours. A pairing you have granted and a client you have approved stay. Ten wrong passwords in five minutes stop an address, and a hundred stop its network.
- Rotating the password invalidates grants and pending OAuth credentials on the next transaction. To shut down, revoke sessions and clear the setting. Choose a fresh credential before re-enabling. Revocation prevents later work. It cannot undo a completed change or interrupt a commit already holding the lock.
- Trusted, externally linked, server-hosted and withheld-backend apps are excluded. Backend and permission changes require review even in autonomous mode. No purge, unrestricted backend execution, server filesystem or database tools are exposed. Session credentials cannot authorize ordinary administrator, publisher, Git or storage operations.
- Git-managed apps support draft review. Apply reviewed changes in the source repository and use the [Git publishing workflow](AGENT_PUBLISHING.md). Direct publication is blocked to preserve commit and tree history. An exported game may contain compiled code without the original Studio project.

## Local verification

Use Node 24, the [directory PHP prerequisites](../../apps/softn-api/README.md) and Playwright Chromium. Tests create disposable catalogues.

```sh
npm ci
npm run build:packages
npm run e2e:install
npm run test:agent-editing
npm run build -w @softn/site
node apps/softn-site/scripts/check-agent-editing.mjs --production
npm test -w @softn/api
```

The optional SDK check installs into an ignored cache without changing production dependencies. It opens Chromium for OAuth and listens on a temporary loopback callback.

```sh
npm install --prefix .cache/softn-mcp-check --ignore-scripts --no-save --package-lock=false @modelcontextprotocol/sdk@1.32.2
node --test examples/agent/remote-editing.mjs
```

For interactive testing, build a new directory with `npm run build:site -- --out-dir .cache/my-test-directory --no-precompress`. Add its own `data/.env` and omit the origin only for this loopback test. From the repository root run `php -S 127.0.0.1:1420 -t .cache/my-test-directory apps/softn-api/router.php`. Use separate profiles at `http://127.0.0.1:1420/agent` and `http://127.0.0.1:1420/agent?connect=1`. Keep test storage independent of production.

If login fails, check the credential settings, exact origin, TLS forwarding and write access to private storage. For missing OAuth discovery, check the well-known routes and Authorization header forwarding. If a browser cannot discover tools, check the grant and foreground tab, then try the manual workspace.
