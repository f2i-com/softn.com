import { base64ToBytes, bytesToBase64 } from './worker-gpu-utils';

// Keep the decoded geometry/skin/animation buffer as a standard GLB. Never
// serialize live Three objects, GPU handles, skeletons or animation state.
const maxModel = 8 * 1024 * 1024;
const maxBytes = 32 * 1024 * 1024;
const maxEntries = 32;
const storeName = 'models';
const align = (n:number) => (n + 3) & ~3;

// Keep this lazy renderer chunk independent of the main worker bundle.
async function digest(bytes:Uint8Array<ArrayBuffer>) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, value => value.toString(16).padStart(2, '0')).join('');
}

interface RecordData { key:string; data:Blob; used:number; size:number; hits:number }
export interface StudioModelStore {
  get(key:string): Promise<RecordData | undefined>;
  put(record:RecordData): void;
  close(): void;
}

class BrowserModelStore implements StudioModelStore {
  private db?: IDBDatabase;
  private opening?: Promise<IDBDatabase | undefined>;
  private closed = false;

  private open() {
    return this.opening ??= new Promise<IDBDatabase | undefined>(resolve => {
      const request = indexedDB.open('softn-studio-models', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(storeName, {keyPath:'key'}).createIndex('recent', ['used','size']);
      };
      request.onsuccess = () => {
        const db = request.result;
        if (this.closed) { db.close(); resolve(undefined); return; }
        db.onversionchange = () => this.close();
        resolve(this.db = db);
      };
      request.onerror = request.onblocked = () => { this.closed = true; resolve(undefined); };
    });
  }

  async get(key:string) {
    const db = await this.open();
    if (!db || this.closed) return;
    return new Promise<RecordData | undefined>(resolve => {
      const request = db.transaction(storeName).objectStore(storeName).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(undefined);
    });
  }

  put(record:RecordData) {
    if (!this.db || this.closed) return;
    // One write transaction serializes eviction across tabs. Read index keys
    // only, without pulling every model into the renderer worker.
    const tx = this.db.transaction(storeName, 'readwrite');
    // Prevent storage quota or shutdown failures from surfacing as page errors.
    tx.onabort = event => event.stopPropagation();
    const store = tx.objectStore(storeName);
    store.put(record);
    const request = store.index('recent').openKeyCursor(null, 'prev');
    let count = 1, total = record.size;
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (cursor.primaryKey !== record.key) {
        const [, size] = cursor.key as number[];
        if (++count > maxEntries || (total += size) > maxBytes) store.delete(cursor.primaryKey);
      }
      cursor.continue();
    };
  }

  close() {
    this.closed = true;
    this.db?.close();
    this.db = undefined;
  }
}

// Studio exports glTF 2.0 with data URIs. Only replace a single, embedded
// buffer. URI resolution for side files and multi-buffer assets stays with
// the standard loader. The JSON chunk retains materials, skins and clips.
function layout(source:string) {
  const model = JSON.parse(source);
  if (model?.asset?.version !== '2.0' || !Array.isArray(model.buffers) || model.buffers.length !== 1 ||
      model.images?.some((image:{uri?:string}) => image.uri && !/^data:image\//i.test(image.uri))) return;
  const buffer = model.buffers[0];
  const length = buffer?.byteLength;
  if (!Number.isSafeInteger(length) || length < 1 || length > maxModel ||
      typeof buffer.uri !== 'string' || !/^data:application\/(octet-stream|gltf-buffer);base64,/i.test(buffer.uri)) return;
  const encoded:string = buffer.uri.slice(buffer.uri.indexOf(',') + 1);
  if (encoded.length !== Math.ceil(length / 3) * 4) return;
  delete buffer.uri;
  const json = new TextEncoder().encode(JSON.stringify(model));
  const jsonSize = align(json.byteLength), binSize = align(length);
  const size = 28 + jsonSize + binSize;
  if (size > maxModel) return;
  const header = new Uint8Array(28 + jsonSize);
  const view = new DataView(header.buffer);
  view.setUint32(0, 0x46546c67, true); // glTF
  view.setUint32(4, 2, true);
  view.setUint32(8, size, true);
  view.setUint32(12, jsonSize, true);
  view.setUint32(16, 0x4e4f534a, true); // JSON
  header.set(json, 20);
  header.fill(32, 20 + json.byteLength, 20 + jsonSize);
  view.setUint32(20 + jsonSize, binSize, true);
  view.setUint32(24 + jsonSize, 0x004e4942, true); // BIN
  return { header, encoded, length, size };
}
type Layout = NonNullable<ReturnType<typeof layout>>;

// A digest in the same database as a cached payload cannot authenticate
// it. Verify both chunks directly against the current game's source. A
// malformed cache entry must never supply its own URLs or scene metadata.
async function verify(record:RecordData, spec:Layout) {
  if (!(record.data instanceof Blob) || record.data.size !== spec.size) return;
  const glb = await record.data.arrayBuffer();
  const bytes = new Uint8Array(glb);
  for (let i=0; i<spec.header.length; i++) if (bytes[i] !== spec.header[i]) return;
  const end = spec.header.length + spec.length;
  for (let i=end; i<bytes.length; i++) if (bytes[i] !== 0) return;
  const data = bytes.subarray(spec.header.length, end);
  const encoded = (data as {toBase64?():string}).toBase64?.() ?? bytesToBase64(data);
  return encoded === spec.encoded ? glb : undefined;
}

function pack({header,encoded,length,size}:Layout) {
  const data = (Uint8Array as unknown as {fromBase64?(s:string):Uint8Array}).fromBase64?.(encoded)
    ?? base64ToBytes(encoded);
  if (data.length !== length) return;
  const glb = new Uint8Array(size);
  glb.set(header);
  glb.set(data, header.length);
  return glb.buffer;
}

/** The archive is always authoritative. A failed, slow or disabled cache
 * cannot prevent an ordinary load. Only persist after a successful parse. */
export class StudioModelCache {
  private closed = false;
  constructor(private scope:string, private store:StudioModelStore = new BrowserModelStore()) {}

  private async prepare(bytes:Uint8Array<ArrayBuffer>, source:string) {
    const hash = await digest(bytes);
    const key = 'v1:' + await digest(new TextEncoder().encode(this.scope + '\0' + hash));
    if (this.closed) return;
    const spec = layout(source);
    if (!spec) return;
    const found = await this.store.get(key);
    if (this.closed) return;
    const cached = found && await verify(found, spec);
    const glb = cached ?? pack(spec);
    if (!glb) return;
    return { glb, key, existing:cached ? found : undefined };
  }

  async load<T>(bytes:Uint8Array<ArrayBuffer>, parse:(payload:string | ArrayBuffer)=>Promise<T | null>) {
    const source = new TextDecoder().decode(bytes);
    if (this.closed) return null;
    if (!globalThis.crypto?.subtle || bytes.length > 16 * 1024 * 1024) return parse(source);
    let timer:ReturnType<typeof setTimeout> | undefined;
    const prepared = await Promise.race([
      this.prepare(bytes, source).catch(() => undefined),
      new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 100); }),
    ]);
    clearTimeout(timer);
    if (this.closed) return null;
    if (!prepared) return parse(source);
    const { glb, key, existing } = prepared;
    const result = await parse(glb).catch(() => null);
    if (result === null) return this.closed ? null : parse(source);
    if (!this.closed) {
      try {
        this.store.put({ key, used:Date.now(), size:glb.byteLength, hits:existing ? existing.hits+1 : 0,
          data:existing?.data ?? new Blob([glb], {type:'model/gltf-binary'}) });
      } catch { /* quota or database errors cannot invalidate live resources */ }
    }
    return result;
  }

  dispose() {
    this.closed = true;
    this.store.close();
  }
}
