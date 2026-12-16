import { randomUUID, sha256Hex } from '@softn/bundle-format/crypto';
import { inspectBundle, type BundleInspection } from '@softn/bundle-format/inspect';
import { gitCommands, thumbnailUrl } from '@softn/bundle-format/publish';
import { MAX_THUMBNAIL_BYTES, thumbnailMime } from '@softn/bundle-format/thumbnail';
import type { HostTool } from '@softn/runtime-shell/webmcp';
import { ApiError, publish, type PublishFields, type Published } from './api';
import { isEditKey, rememberKey, type KeyStoreResult } from './keyStore';
import { MAX_FILE_BYTES } from './selection';

// The directory is a separate authority. These tools are never registered by
// the player, an application, a preview or a worker. No owner key is an input.
const inlineArchive = 8 * 1024 * 1024;
const lengths = {
  submissionId: 36, requestId: 96, name: 64, description: 600, author: 40,
  category: 96, subcategory: 96, tags: 256, notes: 400, html: 256 * 1024,
  bundleBase64: Math.ceil(inlineArchive / 3) * 4,
  thumbnailBase64: Math.ceil(MAX_THUMBNAIL_BYTES / 3) * 4,
};
type Submission = Partial<Record<keyof typeof lengths, string>> &
  { submissionId: string; requestId: string; name: string; category: string };
const required = ['submissionId', 'requestId', 'name', 'category'];
const failure = (code: string) => ({ ok: false as const, code });
type Phase = 'waiting' | 'checking' | 'pending_approval' | 'publishing' | 'published' | 'rejected' | 'outcome_unknown';
export interface Review {
  fields: PublishFields;
  inspection: BundleInspection;
  sha256: string;
  thumbnailSha256?: string;
  requestId: string;
}
export interface SubmissionView {
  phase: Phase;
  review?: Review;
  // This part is for the owner UI only. Never serialize this view to a tool.
  result?: Published;
  kept?: KeyStoreResult;
  message?: string;
}
interface Options {
  signal: AbortSignal;
  selected?: File;
  picture?: Blob;
  categories: { id: string; subcategories: string[] }[];
  changed(view: SubmissionView): void;
}

function fields(input: unknown, empty = false): Record<string, string> | null {
  if (typeof input !== 'object' || !input || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) return null;
  const values: Record<string, string> = Object.create(null);
  for (const key of Reflect.ownKeys(input)) {
    if (empty || typeof key !== 'string' || !Object.hasOwn(lengths, key)) return null;
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor?.enumerable || typeof descriptor.value !== 'string' ||
        descriptor.value.length > lengths[key as keyof typeof lengths]) return null;
    values[key] = descriptor.value;
  }
  return values;
}

function readSubmission(input: unknown): Submission | null {
  const data = fields(input);
  if (!data || !required.every(key => data[key]?.trim()) || !/^[a-zA-Z0-9._:-]+$/.test(data.requestId)) return null;
  if (data.html !== undefined && data.bundleBase64 !== undefined) return null;
  // Invisible controls in a proposed listing can disguise what is being approved.
  for (const key of ['name','author','description','notes','tags','category','subcategory']) {
    if (/[\p{Cc}\p{Cf}]/u.test((data[key] ?? '').replace(/[\n\r\t]/g, ''))) return null;
  }
  return data as Submission;
}

function decode(text: string, max: number) {
  if (!text.length || text.length % 4 !== 0 || /[^a-zA-Z0-9+/=]/.test(text)) throw Error('Invalid base64');
  const raw = atob(text);
  if (raw.length > max || btoa(raw) !== text) throw Error('Invalid file');
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; ++i) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function prepare(input: Submission, { selected, picture }: Options): Promise<Review> {
  const { category, subcategory, tags, notes, requestId } = input;
  const name = input.name.trim();
  // The directory treats empty fields and the string "0" as requests for
  // manifest defaults. Display exactly the text it will use before approval.
  if (name === '0' || /\p{C}/u.test(name)) throw Error('Invalid name');
  const optional = (s?: string) => s?.trim() && s.trim() !== '0' ? s.trim() : undefined;
  let description = optional(input.description);
  let author = optional(input.author);
  let archive: Uint8Array;
  if (selected) {
    if (input.html !== undefined || input.bundleBase64 !== undefined || selected.size > MAX_FILE_BYTES) throw Error('Selection changed');
    archive = new Uint8Array(await selected.arrayBuffer());
  } else if (input.html?.trim()) {
    const { createBundle } = await import('@softn/bundle-format/builder');
    const built = await createBundle({ name, description, author, category, engine: 2, main: 'index.html' })
      .addText('index.html', input.html).build({ fingerprint:false });
    archive = built.bytes;
  } else {
    archive = decode(input.bundleBase64 ?? '', inlineArchive);
  }
  const inspection = inspectBundle(archive);
  if (inspection.problem) throw Error('Invalid archive');
  description ??= inspection.description;
  author ??= optional(inspection.manifestAuthor) ?? 'Anonymous';
  if (author.length > lengths.author || description.length > lengths.description ||
      /\p{C}/u.test(author) || /\p{C}/u.test(description.replace(/[\n\r\t]/g, ''))) throw Error('Invalid listing');
  // Keep exactly the inspected bytes, even when a file changes on disk during review.
  const bundle = new File([archive as BlobPart], 'submission.softn', {type:'application/zip'});
  let thumbnail: Blob | undefined;
  let thumbnailSha256: string | undefined;
  if (picture || input.thumbnailBase64 !== undefined) {
    if (picture && (input.thumbnailBase64 !== undefined || picture.size > MAX_THUMBNAIL_BYTES)) throw Error('Invalid picture');
    const bytes = picture ? new Uint8Array(await picture.arrayBuffer()) : decode(input.thumbnailBase64!, MAX_THUMBNAIL_BYTES);
    const type = thumbnailMime(bytes);
    if (!type) throw Error('Invalid thumbnail');
    thumbnail = new Blob([bytes], {type});
    thumbnailSha256 = await sha256Hex(bytes);
  }
  return {
    requestId, inspection, sha256:await sha256Hex(archive), thumbnailSha256,
    fields:{ bundle, name, description, author, category, subcategory, tags, notes, thumbnail, hosting:'browser' },
  };
}

/** A single submission per explicit grant. Approval is never a tool. */
export function createSubmission(options: Options) {
  const submissionId = randomUUID();
  let view: SubmissionView = {phase:'waiting'};
  let fingerprint: string | undefined;
  let attempts = 0;
  let calls = 0;
  let start = performance.now();
  const {signal, categories} = options;
  const href = location.href;
  const active = () => !signal.aborted && !document.hidden && window.top === window && href === location.href;
  function change(next: SubmissionView) {
    view = next;
    if (!signal.aborted || next.phase === 'published' || next.phase === 'rejected' || next.phase === 'outcome_unknown') options.changed(view);
  }
  function status() {
    const {phase, review, result} = view;
    const slug = result?.app.slug;
    const commands = slug && gitCommands(slug, location.origin);
    return {
      ok:true, submissionId, phase, requiresUserApproval:true,
      source:options.selected ? 'selected' : 'provide_html_or_bundleBase64',
      selectedThumbnail:!!options.picture,
      ...(phase === 'waiting' ? { categories } : {}),
      ...(review && {requestId:review.requestId, sha256:review.sha256}),
      ...(slug && commands && result && {
        slug, version:result.app.version, page:location.origin + '/app/' + slug,
        play:location.origin + '/play/' + slug, gitCommands:commands,
        thumbnail:thumbnailUrl(location.origin,slug,result.app.thumbnail),
        thumbnailKind:result.app.thumbnailKind, warning:!!result.warning,
      }),
      ...(phase === 'outcome_unknown' && {code:'OUTCOME_UNKNOWN',ok:false}),
      ...(phase === 'rejected' && {code:'REJECTED',ok:false}),
    };
  }
  function guard(abort?: AbortSignal) {
    if (!active()) return failure('REVOKED');
    if (abort?.aborted) return failure('CANCELLED');
    if (performance.now() - start >= 1000) { start = performance.now(); calls = 0; }
    if (++calls > 10) return failure('BUSY');
  }
  const tools: HostTool[] = [{
    name:'softn_submission_status', readOnly:true,
    description:'Check this new app submission, category IDs and public receipt. Only published means it is live. Never request an edit key.',
    inputSchema:{type:'object',properties:{},additionalProperties:false},
    async execute(input, abort) {
      return guard(abort) ?? (fields(input, true) ? status() : failure('INVALID_INPUT'));
    },
  }, {
    name:'softn_submit_app', readOnly:false,
    description:'Submit one public browser app for human review. Use the selected file, or provide html or bundleBase64. Optional thumbnailBase64 is a raw PNG, JPEG, GIF or WebP. Do not include secrets. Wait for the owner to approve publication. Never attempt to approve it yourself.',
    inputSchema:{type:'object',additionalProperties:false,required,
      properties:Object.fromEntries(Object.entries(lengths).map(([k,maxLength]) => [k, {type:'string',maxLength}]))},
    async execute(input, abort) {
      const denied = guard(abort);
      if (denied) return denied;
      const data = readSubmission(input);
      if (!data) return failure('INVALID_INPUT');
      if (data.submissionId !== submissionId) return failure('WRONG_MOUNT');
      if (!categories.some(c => c.id === data.category && (!data.subcategory || c.subcategories.includes(data.subcategory)))) return failure('INVALID_CATEGORY');
      if (view.phase === 'checking') return failure('BUSY');
      // Admission closes synchronously. Concurrent or delayed requests cannot replace a reviewed file.
      const prior = view;
      if (prior.phase !== 'waiting' && prior.review?.requestId !== data.requestId) return failure('SESSION_LIMIT');
      if (prior.phase === 'waiting' && ++attempts > 5) return failure('SESSION_LIMIT');
      if (prior.phase === 'waiting') change({phase:'checking'});
      try {
        const hash = await sha256Hex(new TextEncoder().encode(JSON.stringify(data, Object.keys(data).sort())));
        if (!active()) return failure('REVOKED');
        if (fingerprint) return hash === fingerprint ? status() : failure('ID_CONFLICT');
        const review = await prepare(data, options);
        if (!active()) return failure('REVOKED');
        if (abort?.aborted) { change({phase:'waiting'}); return failure('CANCELLED'); }
        fingerprint = hash;
        change({phase:'pending_approval',review});
        return status();
      } catch {
        if (active() && prior.phase === 'waiting') change({phase:'waiting',message:'The proposed archive or image failed validation. Check the file format and size.'});
        return failure('INVALID_INPUT');
      }
    },
  }];
  async function approve() {
    if (!active() || view.phase !== 'pending_approval' || !view.review) return;
    const review = view.review;
    change({phase:'publishing',review});
    // Independent of tool lifetime. Once the owner has approved, revoking
    // agent access must not lose ownership of an upload already in progress.
    const upload = new AbortController();
    const deadline = setTimeout(() => upload.abort(), 120_000);
    try {
      const result = await publish(review.fields, upload.signal);
      if (!result.app?.slug || !isEditKey(result.editKey)) throw Error('Missing receipt');
      // A user-approved upload may finish after navigation. Preserve ownership
      // even then, but never send the key, server text or raw response to a tool.
      const kept = rememberKey(result.app.slug, result.editKey);
      change({phase:'published',review,result,kept});
    } catch (error) {
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
        change({phase:'rejected',review,message:error.message});
      } else {
        change({phase:'outcome_unknown',review,message:'The upload could not be confirmed. Check the directory before publishing again.'});
      }
    } finally {
      clearTimeout(deadline);
    }
  }
  return { tools, approve };
}
