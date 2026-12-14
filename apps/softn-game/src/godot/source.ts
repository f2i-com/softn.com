import { unquote, type Entry, type Files } from './text';

// Godot stores source as either a referenced file or a quoted string resource.
// Text scenes also allow literal newlines inside that string.
export function sourceText(entry: Entry | undefined, files: Files, key: string) {
  if (!entry) throw new Error('missing source resource');
  if (entry.path && !/\.(?:gd|gdshader|shader)$/i.test(entry.path)) throw new Error('unsupported file ' + entry.path);
  const bytes = entry.path && files.get(entry.path);
  const raw = entry.props[key];
  if (bytes) {
    if (bytes.length > 65536) throw new Error('source exceeds 64 KB');
    return new TextDecoder().decode(bytes);
  }
  if (typeof raw !== 'string' || raw.length > 65536) throw new Error('missing or oversized source');
  return unquote(raw.replace(/\r?\n/g, '\\n').replace(/\t/g, '\\t'));
}
