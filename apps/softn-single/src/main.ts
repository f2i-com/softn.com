import { mountSingleApp } from '@softn/single-shell/mount';
import type { ConfigSource } from '@softn/single-shell/loadContainer';
import '@softn/single-shell/style.css';

/**
 * A page rendered by a directory for one of its apps carries the app's
 * configuration in the document; a standalone deployment reads the file
 * beside its entry. Nothing else can choose the app: not the query string,
 * not the hash, not a message.
 */
function configSource(): ConfigSource {
  const inline = document.getElementById('softn-runtime-config');
  if (inline instanceof HTMLScriptElement && inline.type === 'application/json') {
    return { configUrl: location.origin + location.pathname, inline: inline.textContent ?? '' };
  }
  return {
    configUrl: new URL('runtime.config.json', new URL(import.meta.env.BASE_URL, document.baseURI))
      .href,
  };
}

mountSingleApp(document.getElementById('root')!, { source: configSource() });
