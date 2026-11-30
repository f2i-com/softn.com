const SAFE_DATA_ICON_RE =
  /^data:image\/(?:png|jpe?g|gif|webp|avif|x-icon|vnd\.microsoft\.icon|svg\+xml)(?:;charset=[a-z0-9-]+)?(?:;base64)?,/i;

/** Check whether an icon URI is a safe extracted image data URL or same-origin relative path. */
export function isSafeIconUrl(icon: string | undefined | null): icon is string {
  if (typeof icon !== 'string') return false;
  const trimmed = icon.trim();
  if (!trimmed || trimmed.length > 512 * 1024) return false;
  // eslint-disable-next-line no-control-regex -- reject control characters in icon URIs
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return false;
  if (SAFE_DATA_ICON_RE.test(trimmed)) {
    if (/^data:image\/svg\+xml/i.test(trimmed)) {
      const lower = trimmed.toLowerCase();
      if (/<script\b|<foreignobject\b|\bon[a-z]+\s*=|javascript:|https?:\/\//i.test(lower)) return false;
    }
    return true;
  }
  if (/^\/(?!\/)/.test(trimmed) || /^\.\.?\//.test(trimmed)) return true;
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
