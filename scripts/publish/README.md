# Submit a SoftN app from a local checkout

Use Node 24.19+ with this repository's dependencies installed. Run commands
from the repository root. This client uses the existing [directory API](../../apps/softn-api/README.md).
It never starts a server, runs project scripts or invokes Git. Every successful
submission makes the selected content public.

## Review and approve one upload

Replace the example origin with the exact HTTPS origin of a directory you
control. For a local PHP directory, HTTP on `localhost` or `127.0.0.1` also works.
Use a built `.softn` file or a directory containing a ready-to-run
`manifest.json` at its root. The shared inspector also supports a single
wrapping directory and zero-configuration HTML apps such as `index.html`.

```sh
npm run --silent publish:app -- --site https://directory.example --source ./dist/my-app.softn --thumbnail ./cover.png --name "My App" --category games --tags "puzzle,short"
```

The default is an offline dry run. The JSON response lists the destination,
operations, included paths, bundle and image hashes, metadata and an
`approvalId`. On create, `effectiveListing` previews the manifest defaults
and supplied overrides. The directory may resolve category aliases locally.
Review all files and permissions. The directory upload includes
all regular files except Git bookkeeping, `.DS_Store` and `node_modules`.
It does **not** interpret `.gitignore`. Use a clean staging folder. Hidden files,
links and common secret files are rejected. Local screening cannot detect all
secrets in application source or image metadata.

An agent must show the plan to the owner and get explicit approval for this
exact submission. A generated ID does not demonstrate consent. Only after
approval repeat the same command with the returned ID.

```sh
npm run --silent publish:app -- --site https://directory.example --source ./dist/my-app.softn --thumbnail ./cover.png --name "My App" --category games --tags "puzzle,short" --approve APPROVED_ID
```

Each ID is local, bound to the target, paths, payload hashes and metadata,
expires in 15 minutes and is consumed before sending. Changed plans require
fresh review. No redirects or automatic retries. On success use the returned
`slug`, `listing`, `play` and `thumbnail` URLs. A new upload without `--slug`
always creates a listing, even when the name already exists.

## Update a listing

Each example is a separate dry run. Repeat the relevant command with
`--approve APPROVED_ID` after fresh approval.

```sh
npm run --silent publish:app -- --site https://directory.example --slug my-app --source ./ready-app --notes "New level"
npm run --silent publish:app -- --site https://directory.example --slug my-app --thumbnail ./new-cover.webp
npm run --silent publish:app -- --site https://directory.example --slug my-app --description "A short puzzle game" --primary "#166534"
```

- A source creates a version. A thumbnail or metadata update alone leaves
  the version unchanged. Metadata fields are `--name`, `--description`,
  `--author`, `--category`, `--subcategory`, `--tags` and `--primary`.
  Version notes require a source.
- A bundle can include `"thumbnail": "assets/cover.png"` in its manifest.
  The path is relative to the bundle root. This works on initial uploads,
  version uploads and Git pushes. An explicit `--thumbnail` takes priority.
  Any declared asset must still be valid. Use PNG, JPEG, WebP or GIF up to
  2 MiB, 8192 pixels per side and 16 million pixels in total.
- An update with both a file and metadata sends the file first and patches
  only the supplied listing fields afterwards. These are separate requests.
  A nonzero exit returns a JSON error code and `completed` steps. On a timeout,
  partial success or `CHECK_LISTING_BEFORE_RETRY`, check the directory before
  approving any remaining operation. Repeating a create can duplicate a listing.

## Credentials and Git

The first upload returns a one-time edit key. The client stores it locally in
`~/.softn/publish/` under `savedKeyFile`, scoped by the origin and slug.
Keep a secure backup. The files are plaintext with owner-only permissions
on POSIX. On Windows use a private user profile with a restricted ACL.
`SOFTN_PUBLISH_HOME` can designate a private directory outside any Git
checkout or app source. A `CHECK_PRIVATE_STORAGE` error may identify a
recovery file there. Check it privately before undertaking further actions.

For an existing listing, a secret manager may inject `SOFTN_EDIT_KEY` with
`SOFTN_EDIT_SITE` (exact origin without a trailing slash) and
`SOFTN_EDIT_SLUG` (the public slug). The client checks both before sending
the key in an HTTPS request header. Remove those variables after use. Never
put keys in arguments, URLs, source, screenshots, agent conversations or logs.
No admin key is required.

The returned `git.commands` configures a push-only remote from the app's
own Git repository. Check the destination and existing remotes first. The
slug is the public username. Enter the edit key privately at Git's password
prompt. A push is a separate publication requiring its own approval. To
send only the latest checked-in tree and omit history, replace the final
`git push softn` with `git push softn "HEAD^{tree}:refs/heads/main"`.
Review the [Git remote documentation](../../apps/softn-api/README.md) before use.

## Test locally

`node --test scripts/publish/app.test.mjs` runs offline checks and starts
temporary loopback PHP directories for upload tests. The latter are skipped
when PHP is absent. These tests also run under `npm run test:scripts`.
