import { DEFAULT_URLS, resolveSiteUrls } from '@softn/brand';

// The header, directory cards and recovery links must point at the same
// products, including when each Vite app runs on a different port.
export const productUrls = resolveSiteUrls({
  dev: import.meta.env.DEV, baseUrl: import.meta.env.BASE_URL, env: import.meta.env,
}).PRODUCT_URLS ?? DEFAULT_URLS;

export const appDetailsBase = productUrls.home.replace(/\/+$/, '') + '/app/';
