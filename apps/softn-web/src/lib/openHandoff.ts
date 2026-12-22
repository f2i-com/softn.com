import { describeHandoffFailure, handoffIdFrom, takeBundleHandoff } from '@softn/bundle-format/handoff';
import { localArchiveName, localBundleBytes } from './localBundle';

/** Claim one local file using the launch URL captured before route canonicalisation. */
export async function openHandoff(search: string) {
  const { id } = handoffIdFrom(search, 'runtime');
  const result = await takeBundleHandoff(id, 'runtime');
  if (!result.ok) throw new Error(describeHandoffFailure(result.reason, 'runtime'));
  const { name, bytes, from, remixOf } = result.handoff;
  if (from === 'site') {
    return { data: await localBundleBytes(name, bytes), fileName: localArchiveName(name) };
  }
  return { data: bytes, fileName: `${name || 'app'}.softn`, remixOf };
}
