// What dist/private is made of: the shell template index.php renders, the
// sample bundle and the sample configuration. Pure; assemble.mjs writes them.
import { zipSync, strToU8 } from 'fflate';
import { ENTRY_WATCH } from '../../../scripts/build/script-policy.mjs';

/**
 * The tags Vite wrote for the entry — its module script, its stylesheet,
 * any modulepreload — lifted out of the built page. Everything else in that
 * page is replaced by the template below, whose placeholders index.php
 * fills in per request.
 */
export function assetTags(html) {
  const tags = html.match(
    /<(?:script|link)\b[^>]*\b(?:src|href)="\.?\/?assets\/[^"]+"[^>]*>(?:<\/script>)?/g
  );
  if (!tags || !tags.some((tag) => tag.startsWith('<script')))
    throw Error('Built page has no entry script.');
  return tags.join('\n    ');
}

export const PLACEHOLDERS = [
  '{{LANG}}',
  '{{THEME}}',
  '{{BACKGROUND}}',
  '{{FOREGROUND}}',
  '{{DESCRIPTION_TAG}}',
  '{{TITLE}}',
  '{{ICON_TAG}}',
  '{{THEME_COLOR}}',
  '{{PWA_TAGS}}',
  '{{STRUCTURED_DATA}}',
  '{{BOOT_JSON}}',
  '{{LOADING_TEXT}}',
  '{{SSR_CONTENT}}',
];

export function shellTemplate(tags) {
  return `<!doctype html>
<html lang="{{LANG}}" data-theme="{{THEME}}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="{{THEME}}" />
    <meta name="theme-color" content="{{THEME_COLOR}}" />
    {{DESCRIPTION_TAG}}
    <title>{{TITLE}}</title>
    {{ICON_TAG}}
    {{PWA_TAGS}}
    {{STRUCTURED_DATA}}
    <style>
      html,
      body {
        margin: 0;
        background: {{BACKGROUND}};
        color: {{FOREGROUND}};
        font-family: system-ui;
      }
      #boot {
        min-height: 100dvh;
        display: grid;
        place-content: center;
        justify-items: center;
        gap: 16px;
      }
      .wheel {
        width: 32px;
        height: 32px;
        border: 3px solid color-mix(in srgb, currentColor 20%, transparent);
        border-top-color: currentColor;
        border-radius: 50%;
        animation: turn 0.8s linear infinite;
      }
      .softn-ssr {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        clip-path: inset(50%);
        white-space: nowrap;
        border: 0;
      }
      @media (scripting: none) {
        .wheel {
          display: none;
        }
        .softn-ssr {
          position: static;
          width: auto;
          height: auto;
          margin: 0 auto;
          overflow: visible;
          clip: auto;
          clip-path: none;
          white-space: normal;
          max-width: 52rem;
          padding: 24px;
          line-height: 1.55;
        }
      }
      @keyframes turn {
        to {
          transform: rotate(360deg);
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .wheel {
          animation: none;
        }
      }
    </style>
    <script id="softn-boot" type="application/json">{{BOOT_JSON}}</script>
    <script>${ENTRY_WATCH}</script>
    ${tags}
  </head>
  <body>
    <div id="root">
      <div id="boot" role="status">
        <span class="wheel" aria-hidden="true"></span><span>{{LOADING_TEXT}}</span>
      </div>
    </div>
    <div id="softn-ssr-view">{{SSR_CONTENT}}</div>
    <noscript>This application needs JavaScript enabled.</noscript>
  </body>
</html>
`;
}

/** The same welcome app apps/softn-single ships, so a fresh deployment shows something. */
export function sampleBundle() {
  return zipSync(
    {
      'manifest.json': strToU8(
        JSON.stringify({
          name: 'Welcome',
          version: '1.0.0',
          main: 'ui/main.ui',
          files: { ui: ['ui/main.ui'], logic: ['logic/main.logic'], assets: [], xdb: [] },
        })
      ),
      'permission.json': strToU8('{"permissions":{}}'),
      'logic/main.logic': strToU8(
        'let sampleClicks = 0\nfunction increment() { sampleClicks = sampleClicks + 1 }'
      ),
      'ui/main.ui': strToU8(
        '<logic src="../logic/main.logic" />\n<App><Box style={{display:"flex",flexDirection:"column",alignItems:"flex-start",gap:"16px",padding:"48px",maxWidth:"600px",margin:"auto"}}><Text style={{fontSize:"32px"}}>Welcome</Text><Text>Your application is ready.</Text><Button @click={increment}>{"Clicks: " + sampleClicks}</Button></Box></App>'
      ),
    },
    // A fixed stamp, so two builds ship the same sample byte for byte.
    { level: 6, mtime: new Date('2024-01-01T00:00:00Z') }
  );
}

export const sampleConfig = `<?php
// softn-serve deployment settings. index.php reads this file on every request.
return [
    // Names the visitor's local records; keep it stable across updates of the
    // same application and use a different id for a different application.
    'id' => 'my-application',
    'title' => 'My application',
    // 'description' => 'Shown to search engines and link previews.',
    // 'lang' => 'en',
    // The archive. Keep it in this private directory, never in webroot.
    'bundle' => __DIR__ . '/app.softn',
    'theme' => 'dark',
    'loadingText' => 'Loading…',
    // 'prompt' shows the permission bar; 'preapproved' enables the declared
    // capabilities at once and requires the sha256 pin below.
    'permissionMode' => 'prompt',
    // 'sha256' => '<lowercase hex digest of app.softn>',
    // An operator-supplied permission declaration that replaces the bundle's.
    // 'permissions' => __DIR__ . '/permission.json',
    // Require the cookie index.php sets before serving source or entries.
    'viewerToken' => true,
    'tokenLifetime' => 43200,
    // Blank: generated into secret.key here. Set it when this directory is
    // read-only or several servers share one application.
    'secret' => '',
    // Entries never sent: exact paths, directories ('notes/') or globs ('*.md').
    'withhold' => [],
    // A v2 backend requires a choice. Without one the PHP host returns HTTP 503.
    // For a deployed server, set its same-origin base path. PHP filters backend
    // files and database settings. This takes precedence over browser execution.
    // 'backendUrl' => '/',
    // Only set this to true for a shareable v2 app with no backendUrl.
    // Every visitor can then save the backend code, settings and bundled data.
    'allowBrowserBackend' => false,
    // How long a browser may keep an entry it fetched.
    'cacheSeconds' => 3600,
    // Set to true to include sanitized server-rendered HTML from the app's
    // public UI entry in the initial document for SEO and View Source (respects
    // withhold rules; disabled by default for private deployments).
    // 'prerender' => false,
    // The installable app and link previews. true takes the defaults: the
    // placeholder icons in webroot/pwa-icons/, webroot/apple-touch-icon.png and
    // webroot/share.png (replace them with your own artwork), the title as the
    // app name, and a service worker for offline-capable installs. false turns
    // it all off. Or override some settings:
    // 'pwa' => [
    //     'shortName' => 'My app',            // up to 30 characters, shown under the icon
    //     'themeColor' => '#171821',          // #rrggbb; the browser chrome around the app
    //     'backgroundColor' => '#171821',     // #rrggbb; the splash screen behind the icon
    //     'display' => 'standalone',          // standalone, minimal-ui, fullscreen or browser
    //     'orientation' => 'any',             // any, natural, landscape or portrait
    //     'icons' => [['src' => 'pwa-icons/icon-512.png', 'sizes' => '512x512', 'type' => 'image/png', 'purpose' => 'any']],
    //     'appleTouchIcon' => 'apple-touch-icon.png', // or false
    //     'shareImage' => 'share.png',        // the link-preview picture, or false
    //     'shareImageWidth' => 1200, 'shareImageHeight' => 630,
    //     'siteUrl' => 'https://example.com', // the public address of this directory, for previews behind a proxy
    //     'serviceWorker' => true,
    // ],
];
`;

export const privateHtaccess = `# This directory is private. If it ends up under a document root anyway,
# nothing in it may be served.
<IfModule mod_authz_core.c>
    Require all denied
</IfModule>
<IfModule !mod_authz_core.c>
    Deny from all
</IfModule>
`;

/**
 * What a release archive's private/ holds, and nothing else: the built shell
 * template, the deny-all rules, and the sample bundle and configuration made
 * fresh here. Never the files dist/private has: assemble.mjs keeps an
 * operator's own bundle and configuration there on purpose (so a preview
 * runs their app), and a release packaged from that directory would ship
 * them, a `secret` or a private application included, to everyone who
 * downloads it.
 *
 * @param {Uint8Array} shellHtml the built dist/private/shell.html
 * @returns {Record<string, Uint8Array>}
 */
export function releasePrivateFiles(shellHtml) {
  return {
    '.htaccess': strToU8(privateHtaccess),
    'app.softn': sampleBundle(),
    'serve.config.php': strToU8(sampleConfig),
    'shell.html': shellHtml,
  };
}
