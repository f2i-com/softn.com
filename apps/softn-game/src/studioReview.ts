import { AccessError, pair, type Access, type Authority, type Pairing, type StudioPurpose } from '@softn/runtime-shell/agentAccess';

export type Listing = { slug: string; description: string; author: string; category?: string };
type Review = {
  phase?: 'pairing' | 'paired' | 'staged' | 'pending_approval' | 'approved' | 'rejected' | 'published' | 'expired';
  pairing?: Pick<Pairing, 'code' | 'id' | 'expires'>;
  expires?: number;
  digest?: string;
  listing?: Listing;
  categories?: string[];
  message?: string;
  url?: string;
  version?: number;
};
type Staged = { slug: string; digest: string; sha256: string };
type Result = { approvalRequired?: boolean; digest: string; published?: boolean; version: number; slug: string };
const sha = /^[a-f0-9]{64}$/;

// Only this transport knows the directory credential and the draft digest.
// The proposal digest, bytes and listing are immutable once queued.
export function studioReview(lifetime: AbortSignal, changed: () => void, purpose: StudioPurpose = 'studio') {
  let access: Authority | undefined;
  let state: Review = {};
  let staged: Staged | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  lifetime.addEventListener('abort', () => clearTimeout(timer), {once:true});

  function update(next: Review) {
    if (!lifetime.aborted) {
      state = next;
      changed();
    }
  }

  function connect(abort?: AbortSignal) {
    // A WebMCP invocation ends as soon as it can show the pairing code.
    // Waiting for the separate owner's decision belongs to the Studio grant.
    const setup = new AbortController();
    const cancel = () => setup.abort();
    abort?.addEventListener('abort', cancel, {once:true});
    return new Promise<void>((resolve, reject) => {
      void pair(AbortSignal.any([lifetime, setup.signal]), ({code, id, expires}) => {
        abort?.removeEventListener('abort', cancel);
        update({phase:'pairing', pairing:{code, id, expires}});
        resolve();
      }, purpose).then(({connection, categories}) => {
        if (lifetime.aborted) return;
        access = connection;
        update({phase:'paired', expires:connection.expires, ...(categories && {categories})});
        timer = setTimeout(() => {
          if (state.phase !== 'published' && state.phase !== 'rejected')
            update({...state, phase:'expired', message:'Review access expired. Start a new session.'});
          setup.abort();
        }, Math.max(0, connection.expires * 1000 - Date.now()));
      }).catch(error => {
        abort?.removeEventListener('abort', cancel);
        update({message:error instanceof AccessError ? error.message : 'Could not connect to the directory.'});
        reject(error);
      });
    });
  }

  // Refresh only when asked. Checking a decision must never retry a write.
  // The dedicated session can have exactly one immutable proposal.
  async function refresh(abort?: AbortSignal) {
    if (!access || !state.phase || !['paired', 'staged', 'pending_approval', 'approved'].includes(state.phase)) return;
    const before = state;
    try {
      const {session} = await access.post<Access>('status', {}, abort);
      if (state !== before || !state.digest) return;
      const decision = session.activity.find(event => event.name === 'publish_version' &&
        event.slug === state.listing?.slug && (event.status === 'approved' || event.status === 'rejected'));
      if (decision?.status === 'approved') update({...state, phase:'approved'});
      if (decision?.status === 'rejected') update({...state, phase:'rejected'});
    } catch (error) {
      if (error instanceof AccessError && [401,403,410].includes(error.status)) {
        update({...state, phase:'expired', message:'Review access ended. Check with the owner.'});
      } else throw error;
    }
  }

  async function submit(listing: Listing, name: string, bytes: Uint8Array, digest: string, abort?: AbortSignal) {
    if (!access) throw new AccessError(403, 'Wait for the owner to grant access.');
    if (!staged) {
      const body = new FormData();
      body.append('bundle', new Blob([new Uint8Array(bytes)], {type:'application/octet-stream'}), 'project.softn');
      for (const [key, value] of Object.entries({...listing, name})) body.append(key, value);
      const receipt = await access.post<Staged>('studio', body, abort);
      lifetime.throwIfAborted();
      if (receipt.sha256 !== digest || receipt.slug !== listing.slug || !sha.test(receipt.digest)) {
        throw new AccessError(409, 'The staged file does not match the tested export. Stop and check the directory.');
      }
      staged = receipt;
      update({...state, phase:'staged', listing});
    } else if (JSON.stringify(listing) !== JSON.stringify(state.listing)) {
      throw new AccessError(409, 'Retry with the same listing.');
    }
    await propose(abort);
  }

  async function propose(abort?: AbortSignal) {
    if (!access || !staged || Date.now() >= access.expires * 1000) throw new AccessError(403, 'Review session expired.');
    const {slug, digest} = staged;
    // One server idempotency key. PHP rechecks the exact approval on retry
    // and replays a successful receipt if the response was interrupted.
    const {result} = await access.post<{result: Result}>('call', {
      name:'publish_version', requestId:'studio-' + digest, arguments:{slug, digest, expectedVersion:0},
    }, abort);
    lifetime.throwIfAborted();
    if (result.slug === slug && result.published && result.version === 1 && result.digest === digest) {
      update({...state, phase:'published', url:location.origin + '/play/' + slug, version:1});
    } else if (result.slug === slug && result.approvalRequired && sha.test(result.digest) &&
        (!state.digest || state.digest === result.digest)) {
      update({...state, phase:'pending_approval', digest:result.digest});
    } else throw new AccessError(409, 'Unexpected directory response. Check the owner console before retrying.');
  }

  return { connect, submit, confirm:propose, refresh, get state() { return state; } };
}
