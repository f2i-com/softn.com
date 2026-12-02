const SAFE_DATA_ICON_RE =
  /^data:image\/(?:png|jpe?g|gif|webp|avif|x-icon|vnd\.microsoft\.icon|svg\+xml)(?:;(?:charset=)?utf-?8)?(?:;base64)?,/i;
const SAFE_SVG_XMLNS_RE =
  /\bxmlns(?::[a-z0-9_-]+)?\s*=\s*(?:"http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink)"|'http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink)')/gi;
const UNSAFE_SVG_RE =
  /<(?:[\w-]+:)?(?:script|foreignobject|animate[a-z]*|set|handler|style|iframe|embed|object|base|meta|use)\b|<!(?:doctype|entity)\b|<\?xml-stylesheet\b|\bon[a-z]+\s*=|(?:java|vb)script:|https?:\/\/|&#|@import|\bdata:|url\(\s*['"]?(?!#)|["'(=]\s*\/\//i;
// eslint-disable-next-line no-control-regex -- reject NUL/control bytes and BOMs in decoded SVG
const UNSAFE_SVG_CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufeff]/;

function isSafeSvgPayload(raw: string): boolean {
  if (UNSAFE_SVG_CONTROL_RE.test(raw)) return false;
  const withoutStdNs = raw.replace(SAFE_SVG_XMLNS_RE, '');
  return !UNSAFE_SVG_RE.test(withoutStdNs);
}

function decodeSvgDataPayload(uri: string): string | null {
  const comma = uri.indexOf(',');
  if (comma < 0) return null;
  const header = uri.slice(0, comma).toLowerCase();
  const payload = uri.slice(comma + 1);
  try {
    if (header.includes(';base64')) {
      const bin = atob(payload.replace(/\s+/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) {
        return null;
      }
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    }
    return decodeURIComponent(payload);
  } catch {
    return null;
  }
}

/** Check whether an icon URI is a safe extracted image data URL or same-origin relative path. */
export function isSafeIconUrl(icon: string | undefined | null): icon is string {
  if (typeof icon !== 'string') return false;
  const trimmed = icon.trim();
  if (!trimmed || trimmed.length > 512 * 1024) return false;
  // eslint-disable-next-line no-control-regex -- reject control characters in icon URIs
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return false;
  if (SAFE_DATA_ICON_RE.test(trimmed)) {
    if (/^data:image\/svg\+xml/i.test(trimmed)) {
      const comma = trimmed.indexOf(',');
      const rawPayload = comma >= 0 ? trimmed.slice(comma + 1) : '';
      if (!isSafeSvgPayload(rawPayload)) return false;
      const decoded = decodeSvgDataPayload(trimmed);
      if (decoded === null || !isSafeSvgPayload(decoded)) return false;
    }
    return true;
  }
  if (!trimmed.includes('\\') && (/^\/(?![/\\])/.test(trimmed) || /^\.\.?\//.test(trimmed))) return true;
  return false;
}

/** Use the bundle's extracted image, never an external URL or executable document. */
export function installFavicon(icon?: string): () => void {
  const existing = document.querySelector<HTMLLinkElement>('link#application-icon');
  const link = existing ?? document.createElement('link');
  const previous = link.getAttribute('href');
  link.id = 'application-icon';
  link.rel = 'icon';
  const safeIcon = isSafeIconUrl(icon) ? icon : undefined;
  link.href = safeIcon ?? 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E';
  if (!existing) document.head.append(link);
  return () => {
    if (!existing) link.remove();
    else if (previous === null) link.removeAttribute('href');
    else link.setAttribute('href', previous);
  };
}
