# @softn/bundle-format

The `.softn` bundle contract shared by every SoftN surface: the archive
reader, the inspector, the `permission.json` declarations and the
page-to-page hand-off. No engine, no React, one dependency (`fflate`).

- `@softn/core` re-exports these modules under its previous paths
  (`@softn/core` root, `@softn/core/bundle`, `@softn/core/runtime`) and inlines
  the package into its published build, so consumers of core see no change.
- `@softn/site` imports them directly instead of keeping copies.

A change here changes the contract: keep every existing `.softn` file
opening exactly as before, and add a test that pins the behaviour.

`npm test -w @softn/bundle-format` runs this package's own tests: archives
no writer produces (`test/zip-hostile.test.ts`, written with the byte-level
writer in `test/craft.ts`), the inspector against the directory's limits, and
the declaration schema. The reader's other tests are core's
(`packages/@softn/core/test/bundle-*.test.ts`), which import these modules
through core's paths.

## Agent declaration

For optional, per-mount access use the `agent` member in the manifest or the packer options. Import `AgentManifest`, `inspectAgent`, `toolSchema` and the bounded JSON validators from `@softn/bundle-format/agent`. A declaration alone grants no capability. See the [v1 manifest and author guide](../../../docs/engineering/AGENT_BRIDGE.md#add-an-html-or-typescript-app).

## Directory thumbnails

Pass `thumbnail` to the builder or declare it at the top of the manifest.
It is a path from the archive root, including any asset folders. For example,
given a Uint8Array named `cover`, build and inspect a card as follows.

```ts
import { createBundle } from '@softn/bundle-format/builder';

const { bytes, inspection } = await createBundle({
  name: 'Hello Harbour', main: 'index.html', thumbnail: 'assets/cover.png',
}).addText('index.html', '<h1>Welcome aboard</h1>')
  .addBinary('assets/cover.png', cover)
  .build();
```

`inspection.thumbnailDataUrl` previews the declared image. The header checks
in `@softn/bundle-format/thumbnail` bound dimensions before preview. The
directory independently validates submissions. See [agent publishing](../../../docs/engineering/AGENT_PUBLISHING.md)
for Git updates, explicit overrides and ownership. After editing this contract,
rebuild core before testing web and site parity.
