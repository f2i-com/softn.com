// Read the exact bytes reviewed and subsequently uploaded without invoking a
// project's build, package manager, git hooks or application code.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { zipSync } from 'fflate';
import { thumbnailMime, MAX_THUMBNAIL_BYTES } from '@softn/bundle-format/thumbnail';
import { isUnsafeEntryName, openBundleArchive } from '@softn/bundle-format/zip';

// Node 24 strips TypeScript but, unlike Vite, requires file extensions. Limit
// this resolver to the inspector's own imports, only while loading that module.
const inspector = import.meta.resolve('@softn/bundle-format/inspect');
const hooks = registerHooks({
  resolve(id, context, next) {
    if (context.parentURL === inspector && /^\.\/[a-z-]+$/.test(id)) id += '.ts';
    return next(id, context);
  },
});
const { inspectEntries, unwrapSingleContainerRoot } = await import(inspector).finally(() => hooks.deregister());

const MiB = 1024 * 1024;
const MAX_ARCHIVE = 64 * MiB;
const MAX_TOTAL = 128 * MiB;
const MAX_FILES = 4000;
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export class PublishError extends Error {}
export function check(condition, code) {
  if (!condition) throw new PublishError(code);
}

// Extra local protections before sending anything to the directory. The
// server also checks secrets, permissions, file types, image dimensions etc.
const privateName = /^(?:softn-edit-keys.*\.json|_netrc|id_(?:rsa|dsa|ecdsa|ed25519|xmss)(?:_sk)?|.*\.(?:pem|key|ppk|p12|pfx|jks|keystore|kdbx))$/i;
export function publicText(text) {
  check(!/(?:^|[^0-9a-f])[a-f0-9]{40}(?![0-9a-f])|https?:\/\/[^\s/]*@|[\u202a-\u202e\u2066-\u2069]/i.test(text), 'UNSAFE_PUBLIC_TEXT');
  return text;
}

function checkName(name) {
  publicText(name);
  check(!isUnsafeEntryName(name) && !name.includes('\\') && name.length <= 1024, 'UNSAFE_PATH');
  for (const part of name.split('/')) {
    check(!part.startsWith('.') && !privateName.test(part) && !/^(node_modules|__proto__)$/i.test(part), 'PRIVATE_FILE');
  }
}

function checkContent(bytes) {
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(4096, bytes.length)).toString();
  check(!/"format"\s*:\s*"softn-edit-keys"|-----BEGIN [A-Z0-9 ]*PRIVATE KEY|PuTTY-User-Key-File-/i.test(head), 'PRIVATE_FILE');
  const key = process.env.SOFTN_EDIT_KEY;
  check(!key || !Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).includes(key), 'PRIVATE_FILE');
}

function read(file, limit) {
  const stat = fs.lstatSync(file);
  check(stat.isFile() && stat.size <= limit, 'UNSAFE_OR_OVERSIZE_FILE');
  const bytes = fs.readFileSync(file);
  check(bytes.length === stat.size, 'SOURCE_CHANGED');
  return bytes;
}

function directory(root) {
  const files = Object.create(null);
  let remaining = MAX_TOTAL, count = 0;
  function walk(prefix) {
    check(prefix.length <= 1024, 'UNSAFE_PATH');
    for (const name of fs.readdirSync(path.join(root, prefix)).sort()) {
      if (/^(?:\.git|\.gitignore|\.gitattributes|\.DS_Store|node_modules)$/i.test(name)) continue;
      const relative = prefix + name;
      checkName(relative);
      const file = path.join(root, relative);
      const stat = fs.lstatSync(file);
      check(!stat.isSymbolicLink() && ++count <= MAX_FILES, 'UNSAFE_OR_TOO_MANY_FILES');
      if (stat.isDirectory()) walk(relative + '/');
      else {
        files[relative] = read(file, Math.min(MAX_ARCHIVE, remaining));
        remaining -= files[relative].length;
      }
    }
  }
  walk('');
  // Sorted paths and a fixed local ZIP timestamp keep the approval valid
  // across invocations. Materialize exactly one archive per invocation.
  return zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) });
}

function thumbnail(bytes) {
  checkContent(bytes);
  const type = thumbnailMime(bytes);
  check(type, 'INVALID_IMAGE');
  return { sha256: digest(bytes), bytes: bytes.length, type };
}

// Match the listing defaults in Apps::create and Text::clean. Category aliases
// are resolved by the target directory. An upload to /versions does not apply
// manifest metadata to an existing listing.
function listing(result, manifest, metadata) {
  function clean(text = '', limit = 64, multiline = false) {
    const value = text.replace(/\r\n?/g, '\n').replace(/\p{C}/gu, ch => multiline && /[\t\n]/.test(ch) ? ch : '').trim();
    return publicText(Array.from(value).slice(0, limit).join(''));
  }
  const supplied = value => value && value !== '0' ? value : undefined;
  const primary = metadata.primary || manifest.config?.theme?.primary;
  const [category, sub] = (metadata.category || '').split('/', 2).map(part => part.trim());
  const raw = metadata.tags || '';
  let tags = raw.split(',');
  if (raw.trimStart().startsWith('[')) {
    try {
      const decoded = JSON.parse(raw);
      if (Array.isArray(decoded)) tags = decoded.filter(item => typeof item === 'string');
    } catch { /* The directory treats invalid JSON as a comma-separated list. */ }
  }
  tags = tags.map(tag => clean(tag, 24).toLowerCase().replace(/[^a-z0-9][^a-z0-9-]*/g, '-').replace(/^-+|-+$/g, ''));
  return {
    name: supplied(clean(metadata.name)) ?? clean(result.name),
    description: supplied(clean(metadata.description, 600, true)) ?? clean(result.description, 600, true),
    author: supplied(clean(metadata.author, 40)) ?? supplied(clean(result.manifestAuthor, 40)) ?? 'Anonymous',
    primary: typeof primary === 'string' && /^#[0-9a-f]{6}$/i.test(primary.trim()) ? primary.trim().toLowerCase() : null,
    category: category || 'other', subcategory: category && (metadata.subcategory?.trim() || sub) || null,
    tags: [...new Set(tags.filter(Boolean))].slice(0, 8),
  };
}

export function prepare({ source, thumbnail: image, slug, metadata = {} }) {
  let bundle, bundleBytes, imageBytes, picture, effectiveListing;
  if (image) {
    imageBytes = read(image, MAX_THUMBNAIL_BYTES);
    picture = { ...thumbnail(imageBytes), from: 'multipart' };
  }
  if (source) {
    const folder = fs.lstatSync(source).isDirectory();
    check(folder || /\.softn$/i.test(source), 'EXPECTED_SOFTN_OR_DIRECTORY');
    bundleBytes = folder ? directory(source) : read(source, MAX_ARCHIVE);
    check(bundleBytes.length <= MAX_ARCHIVE, 'BUNDLE_TOO_LARGE');
    const archive = openBundleArchive(bundleBytes);
    check(!archive.unsafeNames().length && !archive.backslashNames().length && !archive.nonUtf8Names().length, 'UNSAFE_PATH');
    const files = archive.names();
    check(archive.recordCount() <= MAX_FILES && files.reduce((n, f) => n + archive.declaredSize(f), 0) <= MAX_TOTAL, 'BUNDLE_TOO_LARGE');
    files.forEach(checkName);
    const entries = archive.readAll();
    entries.forEach(checkContent);
    const result = inspectEntries(entries);
    check(!result.problem, 'BUNDLE_INSPECTION_FAILED');
    const resolved = unwrapSingleContainerRoot(entries);
    const json = resolved.get('manifest.json');
    // A zero-config HTML entry is valid without a manifest. The inspector
    // infers its title and version using the runtime's entry selection.
    const manifest = json ? JSON.parse(new TextDecoder().decode(json).replace(/^\uFEFF/, '')) : {};
    if (!slug) effectiveListing = listing(result, manifest, metadata);
    bundle = {
      sha256: digest(bundleBytes), bytes: bundleBytes.length, files,
      name: publicText(result.name), version: publicText(result.version),
      capabilities: result.capabilities,
      warnings: result.report.filter(item => item.level === 'warn').length,
    };
    if (!image && manifest.thumbnail != null) {
      check(resolved.has(manifest.thumbnail), 'MISSING_MANIFEST_THUMBNAIL');
      picture = { ...thumbnail(resolved.get(manifest.thumbnail)), from: manifest.thumbnail };
    }
  }
  return { bundleBytes, imageBytes, bundle, picture, effectiveListing };
}
