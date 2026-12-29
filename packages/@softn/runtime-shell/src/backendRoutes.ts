/** Which paths an app's own backend answers, from `backend` in its manifest. */
interface Declared { routes?: unknown; mode?: unknown; runtime?: unknown }

export function backendRoutes({ routes, mode, runtime }: Declared): string[] {
  if (Array.isArray(routes) && routes.length > 0) return routes.filter((route): route is string => typeof route === 'string' && route.trim().length > 0);
  return (mode ?? (runtime === 'php' ? 'ssr' : 'api')) === 'ssr' ? ['/'] : ['/api/', '/ws'];
}

/** `path` may have a query. */
export function isBackendPath(routes: readonly string[], path: string): boolean {
  const clean = path.startsWith('/') ? path : `/${path}`;
  return routes.some((prefix) => {
    if (prefix === '/') return true;
    const norm = prefix.startsWith('/') ? prefix : `/${prefix}`;
    const bare = norm.endsWith('/') ? norm.slice(0, -1) : norm;
    return clean === bare || clean.startsWith(`${bare}/`) || clean.startsWith(`${bare}?`);
  });
}
