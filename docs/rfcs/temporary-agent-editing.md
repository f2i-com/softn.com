# Temporary access for an agent to edit SoftN apps

**Status** · Implemented with adjustments. See the [setup and API guide](../engineering/AGENT_EDITING.md) for the current contract. This design records the original proposal. The separate [agent submission flow](../engineering/AGENT_PUBLISHING.md) still requires the publisher to review and approve new listings.

The implementation supports an Argon2id hash or an operator-supplied password, downloads exact draft archives for isolated review, and discards permanent edit keys for new agent-created apps. An administrator can issue a replacement key separately. Draft review includes diffs and file access. The owner runs any interactive preview outside the management page.

## Owner experience

Give an agent the address of the editing page. It starts with no authority. The agent chooses **Request access** and sees a short pairing code. On a separate trusted device or browser profile, open the owner page directly and enter that code. Compare the challenge shown on both devices, verify the client and request, then authenticate and choose the exact grant.

For example, grant one agent 15 minutes to read and propose changes to the Skybound listing. Review a file diff, check the thumbnail and test a draft in an isolated preview. Approve that exact digest for publishing. The agent receives the new version and public URL. End access immediately or let it expire. An alternative grant permits publishing without another click for the selected apps. Show that choice prominently.

The pairing code identifies a pending request. It cannot authorize a session, and a link alone cannot claim an approved request. In the agent tab, generate a separate high-entropy private verifier and send only its SHA-256 challenge when starting. Exchange the verifier once, after approval, over HTTPS. Expire pending requests after two minutes and limit attempts. A forwarded link must never be sufficient to retrieve a session. Show the owner the session identifier, app selection, scopes, remaining time, recent activity and **Revoke** action.

## Authority and storage

- Disable the feature by default. Load `SOFTN_AGENT_PASSWORD_HASH` from the PHP process environment. A deployment can source it from a private server-side environment file outside the web root. Use PHP password hashing and verification with Argon2id. Never use a client-side Vite variable. Keep this credential independent of the existing directory admin key and per-app edit keys.
- Authenticate only on an isolated owner page over HTTPS. Apply strict same-origin checks, CSRF protection, frame denial, no-store, a restrictive content security policy, and rate limits before expensive verification. Do not load app code or register agent tools there.
- Issue an opaque random 256-bit session secret to the client runtime, retain only its digest on the server, and keep its value out of tool results, URLs, logs, source archives and browser storage. Use a short absolute expiry and an idle limit, with no silent renewal. Invalidate active sessions on credential rotation, configuration removal or revocation.
- Bind grants to a site, an explicit set of canonical app IDs and approved actions. A site-wide selection needs a separate warning and confirmation. Each new app joins its creator's grant only if authorised. A name, alias or category change cannot expand access.
- Check every operation server-side. Recheck expiry, revocation, scopes and expected revision immediately before committing, under coordinated locking. Record request IDs and content digests to deduplicate retries and reject conflicting reuse. Bound request sizes, draft storage, tool output, rates and in-flight work. Erase expired drafts. Keep an audit history of actors, operations, versions, timestamps and decisions without passwords, tokens, source or user data.

## Proposed operations

| Grant | Tools | Allowed effect |
| --- | --- | --- |
| Inspect | `list_apps`, `list_files`, `read_file` | Read permitted listing fields and bounded public bundle entries. |
| Draft | `edit_files`, `review_changes` | Add, replace or remove files in a temporary copy, then return the diff and proposed digest. |
| Create | `create_app` | Prepare a new application and listing. |
| Publish | `publish_version` | Commit a reviewed draft or use an explicitly delegated publishing grant. |
| Listing | `update_listing`, `set_thumbnail` | Update approved metadata and validated artwork. |
| Unpublish | `unpublish_app`, `restore_app` | Hide a listing and restore it without purging its folder. |

Run previews with fresh temporary storage, no site credentials and no live backend or external network access. Keep the preview in the existing application sandbox. Ending a grant stops subsequent operations. It cannot recall code already published or undo its effects.

The owner chooses the approval mode independently of the agent. Keep destructive purge, key rotation, changes to trust, hosting and storage policies, raw server paths, private records, SSH and shell execution outside the tool set. Separate publishing and unpublishing from drafting. Treat code and app descriptions as untrusted inputs that cannot modify permissions. Granting permission to publish code can affect users when they subsequently run it.

## Reuse the current directory

- Use the [directory API](../../apps/softn-api/index.php) and a dedicated authorization layer. Keep temporary credentials out of `Config::isAdmin`, `Apps::requireOwner`, Git passwords and storage endpoints. A new app's permanent edit key belongs in an owner-only handoff. An agent never sees it.
- Resolve an exact catalogue entry before touching an archive. Bind changes to the current version, bundle SHA-256 and listing revision. Reject stale drafts and show what changed. A linked app has no local bundle. An exported game can contain compiled assets without its editable Studio project.
- Reuse [Bundle](../../apps/softn-api/lib/bundle.php) validation, source listing, upload secret checks and thumbnail checks. Patch archive entries by validated bundle-relative names, never server filenames. Reject duplicate and ambiguous paths, traversal, links, protected entries and oversized or over-expanded archives. Preserve untouched files byte-for-byte. Require owner review for new permissions and backend changes.
- Start with ordinary browser-hosted apps. Block delegated code publication for trusted, hosted-backend or withheld-backend apps until a dedicated review flow protects private files, auto-granted permissions and existing data. Repack from the authoritative archive on the server. Replacing a full bundle with a public client-only download could discard its backend.
- For Git-managed apps, return a patch for review in the source repository and publish via the existing Git workflow. Publishing an ordinary bundle clears the current Git commit and tree marker. Never give the agent a permanent Git password as a workaround.
- Use [Apps](../../apps/softn-api/lib/apps.php) creation and versioning without admin bypass. Enforce the regular upload limits and storage-policy checks. For removal, use the existing hidden flag. [Catalogue purge](../../apps/softn-api/lib/catalog.php) can permanently retire the slug and remove the entire app directory.

## Client options

**Browser WebMCP** · Register only approved tools on a trusted management page using the existing SoftN host adapter. Hold the token in memory on that page. End access on expiry or revocation, unregister on navigation, and provide the same operations in a manual panel. No management tools in guest apps or the game runtime.

**Remote MCP** · Use the same server-side operations behind an HTTPS MCP resource with OAuth authorization, discovery, client binding, PKCE and resource-bound short-lived access tokens. The owner authenticates in their own browser. The client handles the token. The agent can work without keeping an editing tab open. No remote password tool. See the [MCP authorization specification](https://modelcontextprotocol.io/specification/latest/basic/authorization).

## Verification before enabling

Test in a disposable catalogue with two clients, unrelated apps, a trusted app, a hidden app, a withheld backend and saved data. Verify no access before owner approval, verifier theft resistance, single-use exchange, denied origin and frame attempts, expiration, concurrent revocation, stale edits and duplicate submissions. Check successful editing, preview isolation, thumbnail validation, approval of a specific digest, version history, unpublish and restore. Verify key, Git, storage and server administration routes reject the temporary credential. Confirm secret-free logs and no cross-session draft access.

Security references include the OWASP [password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) and [session management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) guides.
