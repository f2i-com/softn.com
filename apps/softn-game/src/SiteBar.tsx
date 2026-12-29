import { useSyncExternalStore } from 'react';
import { ProductBar, resolveSiteUrls } from '@softn/brand';

const { SITE_URL, PRODUCT_URLS } = resolveSiteUrls({ dev: import.meta.env.DEV && !import.meta.env.VITE_GAME_URL, env: import.meta.env });
export const home = SITE_URL.replace(/\/*$/, '/');

/** The bar every part of the site has. Not for an editor inside Builder or Agent, where it is around the frame. */
export const SiteBar = () => <ProductBar current="game" urls={PRODUCT_URLS}/>;

/** Where style.css leaves the bar out: a phone on its side needs the height for the scene. */
const low = '(max-height: 540px)';
function watch(changed: () => void) {
  const media = matchMedia(low);
  media.addEventListener('change', changed);
  return () => media.removeEventListener('change', changed);
}
export const useLowWindow = () => useSyncExternalStore(watch, () => matchMedia(low).matches);
