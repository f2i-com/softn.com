#!/usr/bin/env node
/**
 * Build everything softn.com serves, into one `dist/` you can upload anywhere.
 *
 *   dist/            the landing page and app directory
 *   dist/demos/      the example .softn bundles — only with --with-demos, at the
 *                    root so `?open=/demos/x.softn`
 *                    resolves the same way from the site and from the runtime
 *   dist/softn-files/ a download page for those bundles — only with --with-demos
 *   dist/web/        the web runtime
 *   dist/builder/    the visual builder
 *   dist/studio/     the AI studio
 *   dist/game/       the 3D game editor
 *   dist/play/       the single-app shell: /play/<slug> is an app's own page,
 *                    rendered by the API with the app's configuration written
 *                    in, so the page fetches the bundle and nothing else first
 *   dist/shared/     what the site and the apps above are built into, once for
 *                    all of them: assets/, every script, stylesheet and font,
 *                    the ZIPP engine, the QR decoder and core's workers
 *                    (shared-assets.mjs), and container-runtime/, the web
 *                    container's Worker and engines
 *                    (container-runtime-assets.mjs). No build keeps an
 *                    assets/ folder of its own.
 *   dist/docs/       the documentation: static pages generated from
 *                    docs/content/softn-docs.json (docs/scripts/build-docs.mjs),
 *                    with sitemap-docs.xml and robots.txt beside index.html
 *   dist/api/        the directory API (PHP), executed by the host, never served
 *   dist/data/       the directory's state; starts out holding only the rules
 *                    that keep it unserved
 *   dist/.htaccess   Apache deployment rules, with nginx.conf.example and
 *                    DEPLOY.md alongside; both configs send the cross-origin
 *                    isolation headers on every response, which the runtime's
 *                    worker mode depends on
 *   dist/BUILD-INFO.json  what was built, from which revision
 *
 * The apps are built with a `VITE_BASE` matching where they land, which
 * is what makes their assets, their service worker scope and their own internal
 * routes agree with the directory they are served from.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { precompressTreeInParallel } from './precompress-assets.mjs';
import { dropMachineMaps, dropSourceMaps } from '../lib/build-paths.mjs';
import { buildSite as buildDocs } from '../../docs/scripts/build-docs.mjs';
import { repoRoot as root } from '../lib/paths.mjs';
import { npmCommand } from '../lib/npm.mjs';
import { collectSharedAssets, requireOneCopy, sharedNameOf } from './shared-assets.mjs';
import { placeSharedContainerRuntime } from './container-runtime-assets.mjs';
import { configureSiteExtensions, stageSiteUpdates } from './site-extensions.mjs';
import { stageEditorAssets } from './editor-assets.mjs';

const extendedSite = configureSiteExtensions(process.env, process.argv.slice(2));

// Stage a build beside a running preview without emptying the directory it serves.
const outputOption = process.argv.indexOf('--out-dir');
const outputArg = outputOption === -1 ? undefined : process.argv[outputOption + 1];
if (outputOption !== -1 && (!outputArg || outputArg.startsWith('--'))) {
  throw new Error('--out-dir needs the path of a new directory.');
}
const outDir = outputArg ? path.resolve(outputArg) : path.join(root, 'dist');
if (outputArg) {
  if (fs.existsSync(outDir)) throw new Error(`--out-dir needs a new directory. Already exists: ${outDir}`);
  fs.mkdirSync(path.dirname(outDir), { recursive: true });
  fs.mkdirSync(outDir);
}

// The landing page ships its three starters in /examples/. By default the
// public directory starts empty and fills with what its visitors publish.
// `--with-demos` (or SOFTN_WITH_DEMOS=1) fetches
// the pinned softn-Examples release, ships the bundles under /demos/ with a
// download page for them at /softn-files/, and lets the API seed the
// directory with them on first use — the shape softn.com itself deploys.
// `--demos-dir <folder>` ships a folder of that shape instead — an index.json
// beside its bundles and a thumbs/ of screenshots, the shape the softn-apps
// folder produces — without fetching anything.
const demosDirArg = (() => {
  const i = process.argv.indexOf('--demos-dir');
  return i >= 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : process.env.SOFTN_DEMOS_DIR ? path.resolve(process.env.SOFTN_DEMOS_DIR) : null;
})();
const withDemos = demosDirArg !== null || process.argv.includes('--with-demos') || process.env.SOFTN_WITH_DEMOS === '1';
// `--no-precompress` (or SOFTN_NO_PRECOMPRESS=1) leaves out the .br/.gz twins,
// for a build that is only served to tests: the browser journeys run against
// the topology server, which never sends a twin, and the twins are most of a
// site build's time. BUILD-INFO.json says so, and the packagers refuse such a
// dist (lib/build-info.mjs): what is deployed always has them.
const precompress = !process.argv.includes('--no-precompress') && process.env.SOFTN_NO_PRECOMPRESS !== '1';
// `--sourcemaps` (or SOFTN_SOURCEMAPS=1, `npm run build:site:dev`) builds the
// apps with source maps, for a development deployment whose stack traces read
// as the source. A production build has none (scripts/build/sourcemaps.mjs);
// BUILD-INFO.json says which, and the packagers refuse a build with maps
// unless asked for a development package.
const sourcemaps = process.argv.includes('--sourcemaps') || process.env.SOFTN_SOURCEMAPS === '1';
if (sourcemaps) process.env.SOFTN_SOURCEMAPS = '1';
else delete process.env.SOFTN_SOURCEMAPS;

const APPS = [
  { workspace: '@softn/web', dir: 'apps/softn-web', base: '/web/', into: 'web' },
  { workspace: '@softn/builder', dir: 'apps/softn-builder', base: '/builder/', into: 'builder' },
  { workspace: '@softn/studio', dir: 'apps/softn-studio', base: '/studio/', into: 'studio' },
  { workspace: '@softn/game-editor', dir: 'apps/softn-game', base: '/game/', into: 'game' },
];

// The single-app shell, the same build that ships on its own as the
// single-app hosting archive, here under /play/ for the directory to serve
// for every app in the catalogue. Not in APPS: it is no single-page app with
// routes of its own — /play/<slug> is a page the API renders, which the
// deep-link fallbacks for static hosts cannot stand in for — and the sample
// bundle and config the standalone build carries are stripped on the way.
const PLAY = { workspace: '@softn/single', dir: 'apps/softn-single', base: '/play/', into: 'play' };
const PLAY_STANDALONE_ONLY = ['app.softn', 'runtime.config.json', '.htaccess', 'softn.js', 'softn-page.js'];

const APACHE_CONFIG = String.raw`# SoftN static deployment for Apache 2.4+
# Keep this file beside index.html in the website document root.

DirectoryIndex index.html
Options -Indexes
# Deny .env and its variants in every directory, even without mod_rewrite
# or where a child .htaccess supplies its own rewrite rules.
<FilesMatch "(?i)^\.env">
  Require all denied
</FilesMatch>

# A 404 carries the site as its body: the site renders its not-found page for
# a path it has no page for, and the status is what a crawler, a link checker
# and a browser's history act on. The rewrite rules at the end decide which
# paths are the site's own and send the rest here.
ErrorDocument 404 /index.html

<IfModule mod_negotiation.c>
  Options -MultiViews
</IfModule>

<IfModule mod_mime.c>
  AddType text/javascript .mjs
  AddType application/wasm .wasm
  AddType application/manifest+json .webmanifest
  AddType application/octet-stream .softn
</IfModule>

<IfModule mod_headers.c>
  Header always set X-Content-Type-Options "nosniff"
  # Temporary editing pages set stricter policies in PHP. THE_REQUEST
  # retains the public path after the internal rewrite to api/index.php.
  Header always set Referrer-Policy "strict-origin-when-cross-origin" "expr=%{THE_REQUEST} !~ m#\s/+(?:agent|api/(?:agent|admin/(?:agent|oauth|mcp))|\.well-known/oauth-[a-z-]+)(?:[/\s?]|$)#"
  Header always set X-Frame-Options "SAMEORIGIN" "expr=%{THE_REQUEST} !~ m#\s/+(?:agent|api/(?:agent|admin/(?:agent|oauth|mcp))|\.well-known/oauth-[a-z-]+)(?:[/\s?]|$)#"

  # Cross-origin isolation, on every response. It puts the page in a process
  # of its own and makes SharedArrayBuffer available, which nothing shipped
  # uses today. credentialless rather than require-corp, so images and model
  # files fetched from other origins keep working without CORP headers. Here
  # and not in the API's PHP as well: a browser ignores a policy sent twice.
  Header always set Cross-Origin-Opener-Policy "same-origin"
  Header always set Cross-Origin-Embedder-Policy "credentialless"

  # Brief caching for unhashed static files. Vite's fingerprinted assets are
  # immutable; HTML, service workers, catalogues and bundles must revalidate.
  #
  # Each pattern tolerates a trailing .br/.gz because FilesMatch tests the file
  # Apache ends up serving, not the URL asked for: after the rewrite below picks
  # a precompressed twin, "app-8f3ac91b.wasm.br" has to match the same rule its
  # uncompressed original does, or every compressed asset silently drops out of
  # the immutable bucket and back to an hour.
  <FilesMatch "\.(?:css|js|mjs|map|wasm|woff2?|ttf|png|jpe?g|gif|webp|svg|ico)(?:\.(?:br|gz))?$">
    Header set Cache-Control "public, max-age=3600"
  </FilesMatch>
  #
  # A fingerprint is exactly what the builds write after the last hyphen: eight
  # characters (Vite, and the runtime's worker chunks) or twelve hexadecimal
  # ones (the documentation). "Eight or more" also read apple-touch-icon.png
  # and pwa-maskable-512x512.png as fingerprinted, so a changed icon did not
  # reach a returning browser for a year.
  <FilesMatch "-(?:[A-Za-z0-9_-]{8}|[0-9a-f]{12})\.(?:css|js|mjs|map|wasm|woff2?|ttf|png|jpe?g|gif|webp|svg)(?:\.(?:br|gz))?$">
    Header set Cache-Control "public, max-age=31536000, immutable"
  </FilesMatch>
  # The web container's files keep their names from release to release and are
  # told apart by their folder, which is named by the digest of what is in it.
  <FilesMatch "\.(?:js|mjs|wasm)(?:\.(?:br|gz))?$">
    Header set Cache-Control "public, max-age=31536000, immutable" "expr=%{REQUEST_URI} =~ m#/container-runtime/[0-9a-f]{12}/#"
  </FilesMatch>
  <FilesMatch "\.(?:html?|json|webmanifest|softn)(?:\.(?:br|gz))?$">
    Header set Cache-Control "no-cache, max-age=0, must-revalidate"
  </FilesMatch>
  Header set Cache-Control "no-store" "expr=%{REQUEST_URI} == '/zipp-updates/catalogue.json'"
  <FilesMatch "^(?:registerSW|sw|service-worker|coi)\.js(?:\.(?:br|gz))?$">
    Header set Cache-Control "no-cache, max-age=0, must-revalidate"
  </FilesMatch>
</IfModule>

<IfModule mod_deflate.c>
  AddOutputFilterByType DEFLATE text/html text/plain text/css text/javascript text/xml
  AddOutputFilterByType DEFLATE application/javascript application/json application/xml
  AddOutputFilterByType DEFLATE application/manifest+json application/wasm image/svg+xml
</IfModule>

<IfModule mod_headers.c>
  # Caches must not hand a brotli body to a client that did not ask for one.
  # The same optional twin suffix as the cache rules above, for the same reason.
  <FilesMatch "\.(?:css|js|mjs|map|wasm|svg|json|html?|txt|xml|md|ui|logic|webmanifest)(?:\.(?:br|gz))?$">
    Header append Vary Accept-Encoding
  </FilesMatch>
</IfModule>

<IfModule mod_rewrite.c>
  RewriteEngine On

  # The directory API: everything under /api/ is one PHP script. Before the
  # static rules, because /api/apps/x/bundle.softn has an extension and would
  # otherwise be refused as a missing asset.
  RewriteRule ^api(?:/.*)?$ api/index.php [QSA,L]

  # The directory's state — its database, every uploaded bundle, the config
  # with the admin key — is never served. The data/.htaccess says so too.
  RewriteRule ^data(?:/|$) - [R=404,L]

  # The operator updates this folder from the CLI. Only static pack files
  # and the public catalogue may be served from it.
  RewriteRule ^zipp-updates/.*\.(?:php[0-9]*|phtml|phar|cgi|pl|shtml)(?:[./]|$) - [R=404,L,NC]

  # A dot file or a dot folder is nobody's page, and "real files win" below
  # would serve it: .git/config, .env. /.well-known/ stays, for a certificate's
  # challenge. Nor is anything a copy of data/ or a backup leaves in this
  # folder, config.json with the admin key above all; the site ships no such
  # file. Only a real one: /web/app/~Notes.zip is an app's address.
  RewriteRule (?:^|/)\.(?!well-known(?:/|$)) - [R=404,L]
  # The homepage links to this one source archive generated by game-starters.
  RewriteCond %{REQUEST_FILENAME} -f
  RewriteRule ^examples/Skybound-Source\.zip$ - [END]
  RewriteCond %{REQUEST_FILENAME} -f
  RewriteRule (?:(?:^|/)config\.json|\.(?:bak|old|orig|save|sql|(?:sqlite3?|db)(?:-wal|-shm|-journal)?|tar|tar\.gz|tgz|zip))(?:\.(?:br|gz))?$ - [R=404,L,NC]

  # Directory, publish, other-formats and app pages come through the API so <meta> tags,
  # JSON-LD and pre-rendered semantic HTML reach browsers, unfurlers and crawlers
  # alike (including clients sending Accept: */* or no Accept header).
  RewriteRule ^apps/?$ api/index.php [QSA,L]
  RewriteRule ^publish/?$ api/index.php [L]
  RewriteRule ^runtimes/?$ api/index.php [L]
  RewriteRule ^agent/?$ api/index.php [L]
  RewriteRule ^\.well-known/(?:oauth-authorization-server|oauth-protected-resource(?:/api/admin/mcp)?)$ api/index.php [L]
  RewriteRule ^app/[^/]+/?$ api/index.php [L]

  # Dynamic XML sitemap of published public apps.
  RewriteRule ^sitemap-apps\.xml$ api/index.php [L]

  # An app's play page: the single-app shell under /play/ with the app's
  # configuration written in by the API. The shell's own files sit beside
  # those pages (/play/GLTFLoader-….js is a chunk, not an app), so a request
  # that names a real file is a file. The bare directory is nothing to look
  # at; the directory of apps is.
  RewriteRule ^play/?$ /apps [R=302,L]
  RewriteRule ^play/index\.html$ /apps [R=301,L]
  RewriteRule ^play/index\.html\.(?:br|gz)$ /apps [R=301,L]
  RewriteCond %{REQUEST_FILENAME} !-f
  RewriteRule ^play/(?!assets(?:/|$))[^/]+(?:/.*)?$ api/index.php [L]

  # Canonical app roots keep relative assets and service-worker scopes correct.
  # The target starts with a slash: a relative one here is a folder of the
  # server's own disk, and a redirect tells the browser its path.
  RewriteRule ^(web|builder|studio|game)$ /$1/ [R=308,L,NE]

  # /softn-files/ is a page of links to the bundles under /demos/; a bundle
  # linked at its old address there is found where it is.
  RewriteRule ^softn-files/([^/]+\.softn)$ /demos/$1 [R=301,L]
</IfModule>

# Prefer the .br/.gz twins the build wrote, AFTER all security refusals, API
# rewrites, and redirects above so a precompressed twin can never bypass them.
# Brotli at the quality used here is far too slow to run per request, so the win
# only exists if the file is already on disk: the engine alone is ~7.36 MB raw,
# ~2.5 MB gzipped and ~1.9 MB brotlied. mod_deflate above still covers anything
# without a twin.
#
# AddEncoding (with RemoveType .br .gz) labels the encoding and takes the
# content type from the extension underneath. Both modules are required: without
# mod_mime nothing labels the encoding, so the twin rewrite is nested inside it.
<IfModule mod_mime.c>
  RemoveType .br .gz
  AddEncoding br .br
  AddEncoding gzip .gz

<IfModule mod_rewrite.c>
  RewriteEngine On

  RewriteCond %{HTTP:Accept-Encoding} br
  RewriteCond %{REQUEST_FILENAME}\.br -f
  RewriteRule ^(.*)$ $1.br [QSA,L]

  RewriteCond %{HTTP:Accept-Encoding} gzip
  RewriteCond %{REQUEST_FILENAME}\.gz -f
  RewriteRule ^(.*)$ $1.gz [QSA,L]
</IfModule>
</IfModule>

<IfModule mod_rewrite.c>
  RewriteEngine On

  # Real files and directories always win.
  RewriteCond %{REQUEST_FILENAME} -f [OR]
  RewriteCond %{REQUEST_FILENAME} -d
  RewriteRule ^ - [END]

  # A missing asset is a real 404, never a successful HTML response. This also
  # protects extensionless files requested from known static directories.
  RewriteRule ^(?:assets|demos|softn-files|shared)(?:/|$) - [R=404,L]
  RewriteRule ^(?:web|builder|studio|game|play)/(?:assets|demos)(?:/|$) - [R=404,L]
  # Not /web/app/: that is an address in the runtime whatever it says, and an
  # app from a file is at ~<its name>, so "Notes v1.2" was lost on a reload.
  # What asks for one that is no browser navigation has its 404 below.
  RewriteCond %{REQUEST_URI} !^/web/app/
  RewriteCond %{REQUEST_URI} /[^/]*\.[^/]+$
  RewriteRule ^ - [R=404,L]

  # Only browser navigations receive an SPA shell. API/fetch requests with a
  # non-HTML Accept header therefore retain their proper 404 response too.
  RewriteCond %{HTTP_ACCEPT} text/html [NC]
  RewriteRule ^web(?:/.*)?$ web/index.html [END]

  RewriteCond %{HTTP_ACCEPT} text/html [NC]
  RewriteRule ^builder(?:/.*)?$ builder/index.html [END]

  RewriteCond %{HTTP_ACCEPT} text/html [NC]
  RewriteRule ^studio(?:/.*)?$ studio/index.html [END]

  RewriteCond %{HTTP_ACCEPT} text/html [NC]
  RewriteRule ^game(?:/.*)?$ game/index.html [END]

  # The site's own pages, and only those: the front door, the directory, an
  # app's page, the publish form and the page of other formats, with or without
  # a trailing slash (the query is not part of the match). Every other path is a 404 — with the
  # site as its body, per the ErrorDocument above, so the visitor sees the
  # not-found page and the response says not found. Until this rule named
  # the pages, every unknown path was a 200 that only looked like one.
  RewriteCond %{HTTP_ACCEPT} text/html [NC]
  RewriteRule ^(?:apps|app/[^/]+|publish|runtimes)?/?$ index.html [END]

  RewriteRule ^ - [R=404,L]
</IfModule>
`;

const NGINX_CONFIG = String.raw`# Install this file in nginx's http context (for example,
# /etc/nginx/sites-available/softn), then change server_name and root.

map $http_accept $softn_html_navigation {
    default      0;
    ~*text/html  1;
}

# The site's own pages: the front door, the directory, an app's page, the
# publish form and the page of other formats, with or without a trailing slash ($uri carries no query).
# Anything else the site has no page for, and answers 404.
map $uri $softn_site_page {
    default                                      0;
    ~^/(?:apps|app/[^/]+|publish|runtimes)?/?$   1;
}

# Keep the policies supplied by PHP for the owner and OAuth pages.
map $upstream_http_referrer_policy $softn_referrer_policy {
    "" "strict-origin-when-cross-origin";
    default "";
}
map $upstream_http_x_frame_options $softn_frame_options {
    "" "SAMEORIGIN";
    default "";
}

map "$sent_http_content_type|$uri" $softn_cache_control {
    default                                                        "public, max-age=3600";
    ~\|/zipp-updates/catalogue\.json$                              "no-store";
    # Dynamic PHP-FPM routes set their own Cache-Control; empty value suppresses Nginx add_header duplication.
    # Match HTML documents on /play/<slug> rather than static JS/WASM assets under /play/.
    ~\|/(?:api(?:/|$)|apps/?$|publish/?$|app/[^/]+/?$|sitemap-apps\.xml$) "";
    ~\|/(?:agent/?$|\.well-known/oauth-) "";
    ~^text/html\|/play/(?!assets(?:/|$))[^/]+(?:/.*)?$             "";
    ~^text/html                                                    "no-cache, max-age=0, must-revalidate";
    ~^application/(?:json|manifest\+json)                          "no-cache, max-age=0, must-revalidate";
    ~*\|.*/(?:registerSW|sw|service-worker|coi)\.js$               "no-cache, max-age=0, must-revalidate";
    ~*\|.*\.softn$                                                "no-cache, max-age=0, must-revalidate";
    # A fingerprint is exactly eight characters after the last hyphen, or twelve
    # hexadecimal ones: "eight or more" took apple-touch-icon.png for one. The
    # web container's files are told apart by their folder, named by a digest.
    "~\|.*-(?:[A-Za-z0-9_-]{8}|[0-9a-f]{12})\.(?:css|js|mjs|map|wasm|woff2?|ttf|png|jpe?g|gif|webp|svg)$"
                                                                   "public, max-age=31536000, immutable";
    "~\|.*/container-runtime/[0-9a-f]{12}/.+\.(?:js|mjs|wasm)$"    "public, max-age=31536000, immutable";
}

server {
    listen 80;
    listen [::]:80;
    server_name example.com;
    root /var/www/softn;
    index index.html;

    include /etc/nginx/mime.types;
    default_type application/octet-stream;
    charset utf-8;
    autoindex off;
    server_tokens off;
    absolute_redirect off;

    add_header X-Content-Type-Options "nosniff" always;
    add_header Cross-Origin-Opener-Policy "same-origin" always;
    add_header Cross-Origin-Embedder-Policy "credentialless" always;
    add_header Referrer-Policy $softn_referrer_policy always;
    add_header X-Frame-Options $softn_frame_options always;
    add_header Cache-Control $softn_cache_control;

    # A 404 carries the site as its body, which renders its not-found page;
    # the status stays 404 (no "=" here), which is what crawlers and link
    # checkers act on.
    error_page 404 /index.html;

    # The directory's state is never served. ^~ is what makes that so: nginx
    # prefers a regular expression to a plain prefix, and without it the rule
    # for ordinary files below answered /data/config.json, admin key and all.
    location = /data { return 404; }
    location ^~ /data/ { return 404; }
    location ~* ^/zipp-updates/.*\.(?:php[0-9]*|phtml|phar|cgi|pl|shtml)(?:[./]|$) { return 404; }

    # The directory API is PHP: hand /api/ to PHP-FPM. An address there is a
    # route, which serves no file, so it goes ahead of the refusals below.
    location ~ ^/api(/|$) {
        # What api/.user.ini gives PHP. nginx's own default is 1 MB, which
        # refuses most bundles and pushes before PHP hears of them.
        client_max_body_size 100m;
        fastcgi_pass unix:/run/php/php-fpm.sock;
        fastcgi_param SCRIPT_FILENAME $document_root/api/index.php;
        include fastcgi_params;
    }

    # nginx does not protect dot files automatically. Ahead of every rule that
    # serves a file, because the first regular expression that matches is the
    # one that answers. /.well-known/ stays, for a certificate's challenge.
    location ~ /\.(?!well-known(?:/|$)) { return 404; }

    # Only the archive generated for the homepage's source download is public.
    location = /examples/Skybound-Source.zip { try_files $uri =404; }

    # What a copy of data/ or a backup leaves in this folder, config.json with
    # the admin key above all. The site ships no such file.
    location ~* (?:/config\.json|\.(?:bak|old|orig|save|sql|(?:sqlite3?|db)(?:-wal|-shm|-journal)?|tar|tar\.gz|tgz|zip))(?:\.(?:br|gz))?$ { return 404; }

    # An app's page goes through the API so its <meta> tags, JSON-LD and
    # pre-rendered HTML are its own.
    location ~ ^/app/[^/]+/?$ {
        fastcgi_pass unix:/run/php/php-fpm.sock;
        fastcgi_param SCRIPT_FILENAME $document_root/api/index.php;
        include fastcgi_params;
    }
    # Temporary agent access and MCP authorization discovery.
    location ~ ^/(?:agent/?|\.well-known/(?:oauth-authorization-server|oauth-protected-resource(?:/api/admin/mcp)?))$ {
        fastcgi_pass unix:/run/php/php-fpm.sock;
        fastcgi_param SCRIPT_FILENAME $document_root/api/index.php;
        include fastcgi_params;
    }

    # Directory, publish, other-formats and app pages come through the API for SEO and View-Source SSR.
    location ~ ^/(?:apps|publish|runtimes)/?$ {
        fastcgi_pass unix:/run/php/php-fpm.sock;
        fastcgi_param SCRIPT_FILENAME $document_root/api/index.php;
        include fastcgi_params;
    }
    # Dynamic XML sitemap of published public apps.
    location = /sitemap-apps.xml {
        fastcgi_pass unix:/run/php/php-fpm.sock;
        fastcgi_param SCRIPT_FILENAME $document_root/api/index.php;
        include fastcgi_params;
    }
    # An app's play page: the single-app shell with the app written in by
    # the API. A real file under /play/ (the shell's own chunks) is a file.
    location = /play { return 302 /apps; }
    location = /play/ { return 302 /apps; }
    location = /play/index.html { return 301 /apps; }
    location ~ ^/play/index\.html\.(?:br|gz)$ { return 301 /apps; }
    location = /docs { return 301 /docs/; }
    location ~ ^/play/(?!assets(?:/|$))[^/]+(?:/.*)?$ {
        try_files $uri @softn_play;
    }
    location @softn_play {
        fastcgi_pass unix:/run/php/php-fpm.sock;
        fastcgi_param SCRIPT_FILENAME $document_root/api/index.php;
        include fastcgi_params;
    }

    # Serve the .br/.gz twins the build wrote in preference to compressing per
    # request: brotli at build quality is far too slow to run live, and it is
    # where the engine's 7.3MB becomes 1.8MB rather than the 2.1MB a live
    # brotli pass would manage. gzip_static is in the nginx of every
    # distribution and of nginx.org. brotli_static is the third-party
    # ngx_brotli module (on Debian and Ubuntu, the
    # libnginx-mod-http-brotli-static package), and nginx refuses to start on
    # a directive it does not know, so it waits here for that module to be
    # loaded: uncomment it then. Until then a browser that asks for brotli is
    # sent the .gz twin, and a file with no twin is gzipped on the fly.
    # brotli_static on;
    gzip_static on;

    gzip on;
    gzip_vary on;
    gzip_types text/plain text/css text/javascript text/xml application/javascript application/json
               application/xml application/manifest+json application/wasm image/svg+xml;

    # Configure TLS here, or terminate HTTPS at the reverse proxy/CDN.

    location = /web { return 308 /web/$is_args$args; }
    location = /builder { return 308 /builder/$is_args$args; }
    location = /studio { return 308 /studio/$is_args$args; }
    location = /game { return 308 /game/$is_args$args; }

    # /softn-files/ is a page of links to the bundles under /demos/; a bundle
    # linked at its old address there is found where it is. Before the .softn
    # location below, which would otherwise answer 404.
    location ~ ^/softn-files/[^/]+\.softn$ { rewrite ^/softn-files/([^/]+)$ /demos/$1 permanent; }

    # Force the MIME types that older distro mime.types files may omit.
    location ~* \.wasm$ {
        types { application/wasm wasm; }
        try_files $uri =404;
    }
    location ~* \.mjs$ {
        types { text/javascript mjs; }
        try_files $uri =404;
    }
    location ~* \.webmanifest$ {
        types { application/manifest+json webmanifest; }
        try_files $uri =404;
    }
    location ~* \.softn$ {
        types { application/octet-stream softn; }
        try_files $uri =404;
    }

    # Missing static files must stay 404s, including extensionless files in
    # asset/catalogue directories and ordinary files with an extension.
    location ~ ^/(?:assets|demos|softn-files|shared|web/(?:assets|demos)|builder/assets|studio/assets|game/(?:assets|demos)|play/assets)(?:/|$) {
        try_files $uri $uri/ =404;
    }
    location ~* /[^/]*\.[^/]+$ {
        try_files $uri =404;
    }

    # A rewrite, here and above, because it escapes what it repeats from the
    # address. A return does not: a line break in the address ended the
    # Location header, and what followed was a header of the visitor's.
    # A guide asked for without its trailing slash goes to its canonical URL
    # (Apache does this with DirectorySlash); the docs are real files, so
    # the general rules below serve them and 404 what is not there.
    location ~ ^/docs/[^/.]+$ { rewrite ^(.*)$ $1/ permanent; }
    # An address in the runtime whatever it says: an app from a file is at
    # ~<its name>, so "Notes v1.2" must not reach the rules for files above.
    location ^~ /web/app/ { try_files $uri @softn_web; }
    location /web/ { try_files $uri $uri/ @softn_web; }
    location /builder/ { try_files $uri $uri/ @softn_builder; }
    location /studio/ { try_files $uri $uri/ @softn_studio; }
    location /game/ { try_files $uri $uri/ @softn_game; }
    location / { try_files $uri $uri/ @softn_site; }

    location @softn_web {
        if ($softn_html_navigation = 0) { return 404; }
        try_files /web/index.html =404;
    }
    location @softn_builder {
        if ($softn_html_navigation = 0) { return 404; }
        try_files /builder/index.html =404;
    }
    location @softn_studio {
        if ($softn_html_navigation = 0) { return 404; }
        try_files /studio/index.html =404;
    }
    location @softn_game {
        if ($softn_html_navigation = 0) { return 404; }
        try_files /game/index.html =404;
    }
    location @softn_site {
        if ($softn_html_navigation = 0) { return 404; }
        if ($softn_site_page = 0) { return 404; }
        try_files /index.html =404;
    }
}
`;

const DEPLOY_GUIDE = `# Deploying SoftN

This directory is the complete static release. Upload its **contents** to one
website document root so that this file sits beside \`index.html\`; keep the
directory layout intact and make sure your upload includes the hidden
\`.htaccess\` file.

## The directory API (PHP)

\`/api/\` is the app directory: the catalogue, uploads, comments, ratings,
remixes and each published app's own database. It is plain PHP (8.1 or newer)
with folder discovery and JSON catalogue metadata. Optional app databases use
SQLite. It keeps every piece of state as files under \`data/\`, so the
host needs no database server and no accounts.

What it needs from the host:

- PHP 8.1+ with the \`zip\`, \`zlib\` and \`mbstring\` extensions, and \`pdo_sqlite\`
  for apps that keep records on the server. All are standard on cPanel hosts;
  a stock Debian or Ubuntu PHP needs \`mbstring\` added (\`php-mbstring\`).
  Without \`zip\`, \`zlib\` or \`mbstring\`, \`/api/health\` answers 503 and says which.
- \`data/\` writable by PHP. Upload it with the site and, if the first request
  to \`/api/health\` says it is not writable, give it write permission (0775 or
  0777 on shared hosting).
- Upload limits large enough for a bundle: \`api/.user.ini\` asks for 64 MB on
  PHP-FPM and CGI hosts. A mod_php host reads \`php_value\` from .htaccess
  instead; if publishing a large bundle fails, raise \`upload_max_filesize\`
  and \`post_max_size\` wherever this host takes them.

On first use the API writes \`data/config.json\` — which holds the site's
**admin key**${withDemos ? ' — and publishes the example bundles into the directory' : ''}. Keep that file
private (it is, by the rules above) and use the key to moderate: approve or
rename suggested categories, hide apps, remove comments. Back the directory up
by copying \`data/\` to somewhere outside the document root, because the copy
holds the same key; move it by copying it; reset it by emptying it.

## Adding apps

You can also add apps directly: create \`data/apps/<slug>/\` and copy a
\`.softn\` bundle into it. The next catalogue request discovers it and creates
\`app.json\` beside it for listing details, play counts, comments and ratings.
Bundle inspection uses a disposable cache under \`data/cache/\`. PHP serializes
updates with filesystem locks and replaces JSON files atomically; all workers
must share the same filesystem with working locks and atomic renames.

When upgrading an existing installation, back up and preserve its \`data/\`
directory and stop old PHP workers before switching versions. The first request
imports \`directory.sqlite\` into the app JSON files, leaving the original
database as a backup. See \`api/README.md\` for migration and metadata details.

${
  withDemos
    ? 'The directory starts with the example apps. '
    : 'The directory starts empty. '
}Anyone can add one: drop \`.softn\` files onto any page of the site, or open
\`/publish\`. Several files at once publish as a batch, named and described
from their manifests. No account: publishing hands back an edit key, and the
key is what updates or removes the listing later.

Visitors may publish ten apps an hour. The site owner is not held to that:
paste the admin key from \`data/config.json\` into the batch form, or send it
as the \`X-Admin-Key\` header, to publish any number at once — a fresh install
takes a whole folder of bundles in one drop.

The example apps that softn.com shows are published as \`.softn\` downloads
with every softn-Examples release (https://github.com/f2i-com/softn-Examples/releases);
download the ones you want and drop them on the site.

Publishing from a script: \`POST /api/apps\` with the bundle as a multipart
field, as the raw body, or as base64 in JSON. \`GET /api\` lists the routes.

## Playing apps, and trusting them

Play on the site goes to \`/play/<slug>\`: the single-app shell under
\`play/\`, which the API serves with the app's configuration written into the
page — the bundle's version-addressed URL and digest, and the endpoints the
app reports to and stores through. The page fetches the bundle and nothing
else before the app is on screen; the full runtime with its launcher and tabs
is still at \`/web/app/<slug>\`. Both routes need PHP: on a host without it,
Play falls to the runtime.

An app runs with every capability it declares withheld until the visitor
presses Allow on the bar above it. To run one of your own apps without that
bar, mark it trusted: open the app's \`data/apps/<slug>/app.json\` and add
\`"trusted": true\` to its \`app\` object —

    "app": { "slug": "snake-game", "name": "Snake", "trusted": true, ... }

— and its play page grants what its \`permission.json\` declares from the
start, the way a preapproved single-app deployment does. No request can set
that key, so trust is yours alone to give; remove it, or set \`false\`, to
take it back. Edit the file with the API stopped, as \`data/README.txt\`
says. The listing reports it as \`trusted\`, and the app's page on the site
says so.

## Apache / cPanel

The included \`.htaccess\` is ready for Apache 2.4. The host must permit
\`AllowOverride AuthConfig FileInfo Indexes Options\` (or \`AllowOverride All\`) and enable
\`mod_rewrite\` and \`mod_mime\`;
\`mod_headers\` and \`mod_deflate\` add the supplied security, cache and
compression rules when available.

## Compression

The build writes \`.br\` and \`.gz\` twins beside every compressible file.
They exist because the quality worth having cannot be afforded per request: the
zipp engine is ~7.36 MB raw, ~2.5 MB gzipped, and ~1.9 MB at the brotli quality used
here -- 10s to produce against 0.1s for a live-quality pass (2.1MB), which is
why it is spent once at build time rather than per request. Serving the twin
costs the server nothing.

Browsers ask for brotli only over HTTPS. Over plain HTTP (a site on an
intranet address, say) they ask for gzip, and the \`.gz\` twins are what they
are sent; keep both.

Apache serves them through the supplied rewrite, which needs \`mod_rewrite\`
and \`mod_mime\`: without \`mod_mime\` the rewrite is skipped entirely,
deliberately, because a compressed body served without \`Content-Encoding\` is
not a file any browser can read. nginx serves the \`.gz\` twins with
\`gzip_static\`, which every distribution's nginx has. The \`.br\` twins need
the third-party \`ngx_brotli\` module (on Debian and Ubuntu, the
\`libnginx-mod-http-brotli-static\` package): once it is loaded, uncomment
\`brotli_static on;\` in \`nginx.conf.example\`. nginx refuses to start on a
directive it does not know, so the line ships commented out. Either way,
anything with no twin still falls back to compressing live.

Bundles are left alone: a \`.softn\` is a ZIP, so a second pass would spend CPU
to produce a slightly larger file.

## Optional: the poker table authority

Texas Hold'em's online table is a separate process — softn-server running
the bundle's own server logic — which this static release does not include.
Without it the app still plays solo, with bots, and over peer-to-peer sync.
To offer online tables, run the process and proxy a path of the site to it;
the recipe is \`docs/engineering/hosting-the-poker-authority.md\` in the repository.

## nginx

nginx ignores \`.htaccess\`. Copy \`nginx.conf.example\` into nginx's HTTP
configuration, change its \`server_name\` and \`root\`, then validate and reload:

    sudo nginx -t
    sudo systemctl reload nginx

Add TLS in nginx or at your hosting proxy/CDN. HTTPS is required for service
workers, browser permissions and cross-origin isolation outside localhost.

Keep the \`location\` lines for \`/data\` as they are. nginx prefers a regular
expression to a plain prefix, so \`location /data/\` without its \`^~\` serves
the admin key.

## What is included

- \`/\` — landing site
- \`/web/\` — browser runtime
- \`/play/\` — the single-app shell; \`/play/<slug>\` is where an app plays
- \`/builder/\` — visual builder
- \`/studio/\` — AI studio
- \`/game/\` — Game Studio, the 3D game editor
- \`/examples/\` — the editable Vanilla JavaScript, React, and Vue starters plus the standalone and multi-game ZIPP-Flash demo bundles on the landing page
- \`/shared/\` — what the site and the apps above are built into, kept once for all of them: \`/shared/assets/\` holds every script, stylesheet and font, the ZIPP engine, the QR decoder and the runtime's workers (no app has an \`assets/\` folder of its own), and \`/shared/container-runtime/\` the web container's files (its Worker and the smaller ZIPP engines it runs plain web apps on)
${withDemos ? '- `/demos/` — the example bundles the live site links to\n- `/softn-files/` — a page of download links for those bundles\n' : ''}- \`/docs/\` — the documentation: static pages, readable without JavaScript, with \`sitemap-docs.xml\` and \`robots.txt\` at the root
- \`/api/\` — the directory API (PHP + SQLite) and \`/data/\` — its state, never served

\`BUILD-INFO.json\` records the exact SoftN revision, whether the source tree had
uncommitted changes, and the Zipp revision/hash used by the browser runtime.

After upload, open each app and refresh a deep link. A request for a nonexistent
asset such as \`/shared/assets/missing.js\` must return 404, not an HTML page. A
path the site has no page for, such as \`/nothing-here\`, must answer 404 too —
with the site's own not-found page as the body; only \`/\`, \`/apps\`,
\`/app/<slug>\`, \`/publish\` and \`/runtimes\` are the site's pages. Some demo networking or AI
features may need their separately configured service or provider, but the
website and browser apps themselves are static.

Then ask for what must never be served. Each of these must answer 403 or 404,
never 200, whichever server you use:

    for path in data/config.json data/README.txt .git/config .env; do
      curl -s -o /dev/null -w "%{http_code} /$path\\n" "https://your.site/$path"
    done
`;

function run(args, env) {
  console.log(`\n> npm ${args.join(' ')}`);
  const [command, commandArgs, options] = npmCommand(args);
  execFileSync(command, commandArgs, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env }, ...options });
}

function copyDir(from, to) {
  const relative = path.relative(from, to);
  if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) {
    throw new Error(`Cannot copy a directory into itself. Choose an --out-dir outside ${from}.`);
  }
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dest);
    else if (entry.isFile()) fs.copyFileSync(src, dest);
  }
}

function requireDir(dir, what) {
  if (!fs.existsSync(dir)) throw new Error(`${what} did not produce ${path.relative(root, dir)}`);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * A download page for the public catalogue's exact bundle set, at
 * /softn-files/, for people who want the portable application files rather
 * than the website. It links to the bundles under /demos/: a copy of them
 * here was another 21 MB of every deployment. The catalogue is
 * authoritative: stale sizes, unsafe names and unlisted files fail the build
 * instead of silently producing an ambiguous release.
 */
function writeBundleDownloads(from) {
  const cataloguePath = path.join(from, 'index.json');
  const catalogue = JSON.parse(fs.readFileSync(cataloguePath, 'utf8'));
  if (!Array.isArray(catalogue) || catalogue.length === 0) {
    throw new Error('The demo catalogue must contain at least one .softn bundle');
  }

  const destination = path.join(outDir, 'softn-files');
  fs.mkdirSync(destination, { recursive: true });

  const names = new Set();
  for (const item of catalogue) {
    const name = item && item.file;
    if (
      typeof name !== 'string' ||
      path.basename(name) !== name ||
      !name.toLowerCase().endsWith('.softn') ||
      names.has(name.toLowerCase())
    ) {
      throw new Error(`Invalid or duplicate bundle name in demos/index.json: ${String(name)}`);
    }
    names.add(name.toLowerCase());

    const source = path.join(from, name);
    if (!fs.existsSync(source) || !fs.statSync(source).isFile()) {
      throw new Error(`The canonical bundle is missing: ${path.relative(root, source)}`);
    }
    const actualSize = fs.statSync(source).size;
    if (item.size !== actualSize) {
      throw new Error(`${name} is ${actualSize} bytes but demos/index.json declares ${item.size}`);
    }
  }

  const unlisted = fs
    .readdirSync(from, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.softn'))
    .map((entry) => entry.name)
    .filter((name) => !names.has(name.toLowerCase()));
  if (unlisted.length) {
    throw new Error(`Unlisted .softn bundles in the public demo directory: ${unlisted.join(', ')}`);
  }

  const downloadLinks = catalogue
    .map((item) => {
      const file = escapeHtml(encodeURIComponent(item.file));
      const label = escapeHtml(typeof item.name === 'string' ? item.name : item.file);
      const description = escapeHtml(typeof item.description === 'string' ? item.description : 'SoftN application bundle');
      const size = `${(item.size / (1024 * 1024)).toFixed(2)} MiB`;
      return `      <li><a href="../demos/${file}" download>${label}</a><span>${description} · ${size}</span></li>`;
    })
    .join('\n');
  fs.writeFileSync(
    path.join(destination, 'index.html'),
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>SoftN application bundles</title>
    <style>
      :root { color-scheme: light dark; font: 16px/1.5 system-ui, sans-serif; }
      body { max-width: 52rem; margin: 0 auto; padding: 2rem 1rem 4rem; }
      h1 { line-height: 1.15; }
      ul { display: grid; gap: .75rem; padding: 0; list-style: none; }
      li { padding: 1rem; border: 1px solid #8886; border-radius: .75rem; }
      a { display: block; font-size: 1.1rem; font-weight: 700; }
      span { display: block; margin-top: .25rem; opacity: .78; }
    </style>
  </head>
  <body>
    <h1>SoftN application bundles</h1>
    <p>Download any complete, portable <code>.softn</code> application below.</p>
    <ul>
${downloadLinks}
    </ul>
    <p><a href="../">Back to softn.com</a></p>
  </body>
</html>
`,
  );
  fs.writeFileSync(
    path.join(destination, 'README.txt'),
    `SoftN application bundles\n` +
      `=========================\n\n` +
      `index.html links to every bundle of the site's catalogue, each one a\n` +
      `complete, portable SoftN app. The bundles and the catalogue\n` +
      `(index.json) are under /demos/, where the launcher and shared links\n` +
      `open them from.\n`
  );

  return catalogue.length;
}

/**
 * The guides under dist/docs/, the docs sitemap, and a robots.txt that names
 * it. The generator owns only the files it wrote (its manifest sits beside
 * index.html as .softn-docs-build.json) and refuses to touch anything else,
 * so it never overwrites the site; the site had no robots.txt before, so
 * this one is written whole and keeps the directory's state out of crawlers.
 */
async function writeDocumentation() {
  const result = await buildDocs({ outDir, writeIntegration: false });
  if (!fs.existsSync(path.join(outDir, 'docs', 'index.html'))) throw new Error('The documentation build produced no docs/index.html');
  if (!fs.existsSync(path.join(outDir, 'sitemap-docs.xml'))) throw new Error('The documentation build produced no sitemap-docs.xml');
  fs.writeFileSync(
    path.join(outDir, 'sitemap.xml'),
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      `  <sitemap><loc>${result.origin}/sitemap-docs.xml</loc></sitemap>`,
      `  <sitemap><loc>${result.origin}/sitemap-apps.xml</loc></sitemap>`,
      '</sitemapindex>',
      '',
    ].join('\n'),
  );
  fs.writeFileSync(
    path.join(outDir, 'robots.txt'),
    [
      'User-agent: *',
      'Allow: /api/apps/',
      'Allow: /api/apps$',
      'Allow: /api/apps?',
      'Allow: /api/categories',
      'Disallow: /data/',
      'Disallow: /api/apps/*/bundle.softn',
      'Disallow: /api/apps/*/source',
      'Disallow: /api/apps/*/backend/',
      'Disallow: /api/apps/*/storage',
      'Disallow: /api/apps/*/runs',
      'Disallow: /api/git/',
      'Disallow: /api/admin/',
      'Disallow: /api/',
      '',
      `Sitemap: ${result.origin}/sitemap.xml`,
      `Sitemap: ${result.origin}/sitemap-docs.xml`,
      `Sitemap: ${result.origin}/sitemap-apps.xml`,
      '',
    ].join('\n'),
  );
  fs.writeFileSync(
    path.join(outDir, 'llms.txt'),
    [
      '# SoftN',
      '',
      '> Single-file (.softn) sandboxed web applications — run standard HTML, React, Vue, TypeScript, or SoftN .ui frontends paired with sandboxed PHP, JS/TS, Rust, or Python backends and SQLite in a browser WebAssembly Worker or multi-user server.',
      '',
      '## Key URLs',
      `- [Home](${result.origin}/): Overview, featured demos, and interactive sandbox architecture.`,
      `- [Apps Directory](${result.origin}/apps): Public catalogue of runnable .softn apps with View-Source SSR previews.`,
      `- [Documentation](${result.origin}/docs/): Guides on Web Containers, hosting, sandboxing, .ui markup, FormLogic, and AI publishing.`,
      `- [Web Runtime](${result.origin}/web/): Browser runtime for opening and running .softn bundles offline.`,
      `- [Visual Builder](${result.origin}/builder/): Visual editor for building and exporting .softn apps.`,
      `- [SoftN Agent](${result.origin}/studio/): Code & AI workspace for authoring .softn bundles.`,
      `- [Game Studio](${result.origin}/game/) for modelling and testing 3D .softn games.`,
      `- [Publish](${result.origin}/publish): Publish a .softn bundle to the directory.`,
      `- [Other formats](${result.origin}/runtimes): Flash, Excel, Access, .NET and Android files running in the browser.`,
      '',
      '## Machine-Readable Indexes',
      `- Docs sitemap: ${result.origin}/sitemap-docs.xml`,
      `- Apps sitemap: ${result.origin}/sitemap-apps.xml`,
      `- Public directory API: ${result.origin}/api/apps`,
      `- Categories API: ${result.origin}/api/categories`,
      '',
    ].join('\n'),
  );
  return result;
}
function writeDeploymentFiles() {
  fs.writeFileSync(path.join(outDir, '.htaccess'), APACHE_CONFIG);
  fs.writeFileSync(path.join(outDir, 'nginx.conf.example'), NGINX_CONFIG);
  const updates = extendedSite ? '\n\n' + fs.readFileSync(path.join(root, 'docs/engineering/ZIPP_UPDATER.md'), 'utf8') : '';
  fs.writeFileSync(path.join(outDir, 'DEPLOY.md'), DEPLOY_GUIDE + updates);
}

function writeBuildInfo() {
  const sourceDate = process.env.SOURCE_DATE_EPOCH;
  const builtAt = sourceDate
    ? new Date(Number.parseInt(sourceDate, 10) * 1000).toISOString()
    : new Date().toISOString();
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
  const dirty = Boolean(
    execFileSync('git', ['status', '--porcelain'], {
      cwd: root,
      encoding: 'utf8',
    }).trim(),
  );
  const zipp = JSON.parse(
    fs.readFileSync(path.join(root, 'packages/@softn/core/wasm-zipp/SOURCE.json'), 'utf8'),
  );
  fs.writeFileSync(
    path.join(outDir, 'BUILD-INFO.json'),
    `${JSON.stringify(
      {
        formatVersion: 1,
        builtAt,
        softn: { revision, dirty },
        // How many example bundles ship in this build; 0 is the default
        // release shape, and the smoke test reads it to know what to expect.
        examples: { bundled: bundleCount },
        precompressed: precompress,
        sourcemaps,
        zipp,
      },
      null,
      2,
    )}\n`,
  );
}

// The example bundles come from the pinned softn-Examples release, verified
// against the pins in apps/softn-web/public/demos/index.json.
if (withDemos && demosDirArg === null) run(['run', 'fetch:demos']);

// The apps import @softn/core, @softn/components and @softn/container from dist/, so those have
// to exist before any app build starts.
run(['run', 'build:core']);
run(['run', 'build:components']);
run(['run', 'build', '-w', '@softn/container'], { SOFTN_SITE_EXTENSION_UPDATES: extendedSite ? '1' : '0' });

// Each build refers to what it emits (its scripts, stylesheets and fonts, the
// engine, core's workers beside their chunk) in the one folder they are
// gathered into below once the builds are in place (shared-assets.mjs), and to
// the web container's files in the one folder written below for all of them
// (container-runtime-assets.mjs).
const SHARED_ASSETS = '/shared/assets/';
const SHARED_CONTAINER_RUNTIME = '/shared/container-runtime/';
for (const app of [...APPS, PLAY]) {
  run(['run', 'build', '-w', app.workspace], {
    VITE_BASE: app.base,
    SOFTN_SHARED_ASSETS: SHARED_ASSETS,
    SOFTN_SHARED_CONTAINER_RUNTIME: SHARED_CONTAINER_RUNTIME,
    ...(app === PLAY ? { SOFTN_PLAY_STANDALONE: '1' } : {}),
  });
}

// The guides come first: this checks their content before the site, which links to them, is built. They are
// generated again below, into the finished site.
console.log('\n> docs (validate)');
await buildDocs({ outDir: path.join(root, 'docs/dist') });

// The site links to the apps by path, not by localhost port. Its fonts and
// React are the apps' own, so what it builds goes to the shared folder too.
const SITE_ENV = {
  VITE_WEB_URL: '/web',
  VITE_BUILDER_URL: '/builder',
  VITE_STUDIO_URL: '/studio',
  VITE_GAME_URL: '/game',
  SOFTN_SHARED_ASSETS: SHARED_ASSETS,
  SOFTN_SHARED_CONTAINER_RUNTIME: SHARED_CONTAINER_RUNTIME,
};
run(['run', 'build', '-w', '@softn/site'], SITE_ENV);

// The front page is drawn into index.html, so that it is there before its script is. In the same
// environment: its links and its pictures' addresses are the ones the build above gave them.
console.log('\n> front page (draw it into index.html)');
execFileSync(process.execPath, [path.join(root, 'scripts/build/prerender-home.mjs')], { cwd: root, stdio: 'inherit', env: { ...process.env, ...SITE_ENV } });

if (!outputArg) {
  const state = path.join(outDir, 'data');
  if (fs.existsSync(state) && fs.readdirSync(state).some((name) => !['.htaccess', 'README.txt'].includes(name))) {
    throw new Error('dist/data contains local app data. Build with --out-dir <new-directory> to keep the running site intact.');
  }
  const installedUpdates = path.join(outDir, 'zipp-updates');
  if (fs.existsSync(installedUpdates) && fs.readdirSync(installedUpdates).some(name => !['catalogue.json', 'config.json'].includes(name))) {
    throw new Error('dist/zipp-updates contains installed releases. Build with --out-dir <new-directory> to preserve the running site.');
  }
  fs.rmSync(outDir, { recursive: true, force: true });
}

const siteDist = path.join(root, 'apps/softn-site/dist');
requireDir(siteDist, 'The site build');
copyDir(siteDist, outDir);

for (const app of APPS) {
  const appDist = path.join(root, app.dir, 'dist');
  requireDir(appDist, `The ${app.workspace} build`);
  copyDir(appDist, path.join(outDir, app.into));
}

// The play shell, without the sample app and config that make the standalone
// build runnable on its own: here every page is one the API renders, and a
// stray /play/app.softn would be a bundle nobody published.
{
  const playDist = path.join(root, PLAY.dir, 'dist');
  requireDir(playDist, `The ${PLAY.workspace} build`);
  copyDir(playDist, path.join(outDir, PLAY.into));
  for (const name of PLAY_STANDALONE_ONLY) fs.rmSync(path.join(outDir, PLAY.into, name), { force: true });
  if (!fs.existsSync(path.join(outDir, PLAY.into, 'index.html'))) throw new Error('The play shell has no index.html');
}

{
  // The web container's Worker and the engines core does not carry: one folder,
  // named by the digest of what is in it, which every app above was built to
  // ask. First, while each app's scripts are still its own to read: an app
  // built to keep a folder of its own is refused here.
  const runtime = placeSharedContainerRuntime(outDir, ['', ...[...APPS, PLAY].map((app) => app.into)], SHARED_CONTAINER_RUNTIME);
  if (extendedSite) stageSiteUpdates(root, outDir, runtime.url);
  // '' is the site's own build, at the root.
  const kept = collectSharedAssets(outDir, ['', ...[...APPS, PLAY].map((app) => app.into)], SHARED_ASSETS);
  requireOneCopy(kept.names);
  if (!kept.names.some((name) => name.startsWith('zipp_wasm_bg-'))) throw new Error('No app shipped the ZIPP engine to share');
  if (!kept.names.some((name) => name.startsWith('core-runtime/'))) throw new Error("No app shipped core's workers to share");
  // Emit a compact manifest beside play/index.html so Pages::play() avoids per-request scandir()
  // and can emit exact <link rel="modulepreload"> / WASM preloads for v2 Web Container apps.
  const fullEngineName = kept.names.find((name) => /^zipp_wasm_bg-.*\.wasm$/.test(name));
  // The play shell's own @softn/container/mount chunk, read from its build's manifest. Every
  // app that runs web containers leaves a mount-<hash>.js here, and the first of them by name
  // was what the hint named: in one build the runtime's 134-byte facade, which the play page
  // never loads, while the shell's own 110 KB chunk went without its preload.
  const playManifest = path.join(outDir, PLAY.into, '.vite', 'manifest.json');
  const parsedPlayManifest = fs.existsSync(playManifest)
    ? JSON.parse(fs.readFileSync(playManifest, 'utf8'))
    : null;
  const mountChunkName = parsedPlayManifest
    ? sharedNameOf(parsedPlayManifest, /(?:^|\/)container\/dist\/mount\.js$/)
    : null;
  const legacyUiChunkName = parsedPlayManifest
    ? sharedNameOf(parsedPlayManifest, /(?:^|\/)container\/dist\/legacy-ui-[^/]+\.js$/)
    : null;
  if (mountChunkName && !kept.names.includes(mountChunkName)) throw new Error(`The play shell's mount chunk ${mountChunkName} is not in ${SHARED_ASSETS}`);
  if (legacyUiChunkName && !kept.names.includes(legacyUiChunkName)) throw new Error(`The play shell's legacy-ui chunk ${legacyUiChunkName} is not in ${SHARED_ASSETS}`);
  const sharedBase = `/${SHARED_ASSETS.replace(/^\/+|\/+$/g, '')}/`;
  const playRuntimeManifest = {
    runtimeBase: `${runtime.url.replace(/\/?$/, '/')}engines/`,
    wasmKernelUrl: `${runtime.url.replace(/\/?$/, '/')}pkg/softn_wasm_bg.wasm`,
    legacyUiChunkUrl: legacyUiChunkName ? `${sharedBase}${legacyUiChunkName}` : null,
    fullEngineUrl: fullEngineName ? `${sharedBase}${fullEngineName}` : null,
    containerMountUrl: mountChunkName ? `${sharedBase}${mountChunkName}` : null,
    // This player reads `needs` in its configuration (Pages::play).
    takesNeeds: true,
  };
  fs.writeFileSync(path.join(outDir, PLAY.into, 'runtime-manifest.json'), JSON.stringify(playRuntimeManifest) + '\n');
  // Strip Vite build manifests from the assembled site root so workspace paths aren't deployed.
  for (const sub of ['', ...APPS.map((app) => app.into), PLAY.into]) {
    fs.rmSync(path.join(outDir, sub, '.vite'), { recursive: true, force: true });
  }
  console.log(`\nWhat the site and its apps built, once: ${kept.names.length} files in ${SHARED_ASSETS} (the builds held ${kept.copies} between them)`);
  console.log(`The web container's ${runtime.files.length} files, once: ${runtime.url}`);
}

// With the examples: the bundles, once, at the root, where every `?open=`
// link on the landing page points and the directory API seeds from. The
// runtime's build carries none (its public/demos/ is the dev server's
// launcher catalogue), and the download page at /softn-files/ links here.
// Without them the archive holds no bundle.
const demos = demosDirArg ?? path.join(root, 'apps/softn-web/public/demos');
if (withDemos) {
  requireDir(demos, demosDirArg ? 'The --demos-dir folder' : 'The runtime');
  if (!fs.existsSync(path.join(demos, 'index.json'))) throw new Error(`${demos} has no index.json`);
  copyDir(demos, path.join(outDir, 'demos'));
}
if (fs.existsSync(path.join(outDir, 'web', 'demos'))) throw new Error('dist/web/demos/ exists: the runtime build is meant to leave out its dev catalogue');

// The directory API travels with the site: the PHP under apps/softn-api goes
// to dist/api, and dist/data — its state — starts out holding only the rules
// that keep it unserved. Nothing in api/ or data/ is precompressed: PHP is
// executed, not served, and the data is not ours to touch.
function copyDirectoryApi() {
  const apiSrc = path.join(root, 'apps/softn-api');
  requireDir(apiSrc, 'The directory API');
  const apiDest = path.join(outDir, 'api');
  fs.mkdirSync(apiDest, { recursive: true });
  for (const entry of fs.readdirSync(apiSrc, { withFileTypes: true })) {
    // bench/ holds development benchmarks and their results, not the API.
    if (['test', 'node_modules', 'package.json', 'data', 'bench'].includes(entry.name) || /^\.env(?:\.|$)/i.test(entry.name)) continue;
    if (!extendedSite && entry.name === 'update-zipp.php') continue;
    const src = path.join(apiSrc, entry.name);
    const dest = path.join(apiDest, entry.name);
    if (entry.isDirectory()) copyDir(src, dest);
    else if (entry.isFile()) fs.copyFileSync(src, dest);
  }
  const dataDest = path.join(outDir, 'data');
  fs.mkdirSync(dataDest, { recursive: true });
  for (const name of ['.htaccess', 'README.txt']) {
    fs.copyFileSync(path.join(apiSrc, 'data', name), path.join(dataDest, name));
  }
}

// Apache-2.0 section 4(a) says a distributed copy must carry the licence, and
// dist/ IS the distributed copy — uploading it is the act of distributing.
// Third-party terms are generated separately from the exact dependency graph.
function copyProjectLicences() {
  for (const name of ['LICENSE', 'NOTICE']) {
    fs.copyFileSync(path.join(root, name), path.join(outDir, name));
  }
}

/**
 * Make a shared deep link survive a static host.
 *
 * `/web/app/Notes` is a route inside the runtime, not a file on disk. The
 * service worker binds a navigation route, so it works for anyone who has been
 * here before — and 404s for exactly the person a shared link is for. Both
 * conventions below are written because they are inert on hosts that do not use
 * them: Netlify and Cloudflare read `_redirects` and never reach the 404, GitHub
 * Pages ignores `_redirects` and serves `404.html`, and a plain file server
 * ignores both and still works from the second visit onwards.
 */
function writeDeepLinkFallbacks() {
  const apps = APPS.map((a) => a.into);

  fs.writeFileSync(
    path.join(outDir, '_redirects'),
    `${apps.map((a) => `/${a}/*  /${a}/index.html  200`).join('\n')}\n/api/*  /api/index.php  200\n/apps  /index.html  200\n/app/:slug  /index.html  200\n/publish  /index.html  200\n/runtimes  /index.html  200\n/*  /index.html  404\n`,
  );

  // GitHub Pages hands this file the original URL, so it forwards the path to
  // the app that owns it; the app puts the address back before first paint.
  fs.writeFileSync(
    path.join(outDir, '404.html'),
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>SoftN</title>
    <meta name="robots" content="noindex" />
    <script>
      (function () {
        var apps = ${JSON.stringify(apps)};
        // Already forwarded once and still nothing here: stop, or this loops.
        if (location.search.indexOf('softn-restore=') !== -1) {
          location.replace('/');
          return;
        }
        var path = location.pathname;
        var owner = apps.filter(function (a) {
          return path === '/' + a || path.indexOf('/' + a + '/') === 0;
        })[0];
        var target = owner ? '/' + owner + '/' : '/';
        // Nothing to restore for the app root itself.
        if (path === target) {
          location.replace(target);
          return;
        }
        location.replace(target + '?softn-restore=' + encodeURIComponent(path + location.search));
      })();
    </script>
  </head>
  <body></body>
</html>
`,
  );

  return apps.length;
}

/**
 * Write .br and .gz twins beside everything worth compressing.
 *
 * Done at build time because the quality that makes this worthwhile cannot be
 * afforded per request: the zipp engine is ~7.36 MB raw (~2.5 MB gzipped and
 * ~1.9 MB at brotli quality 11 vs. ~2.1 MB under a live pass).
 * Paying that once here is the difference between the last two figures.
 *
 * Skipped: anything already compressed, which for a .softn is the whole point —
 * they are ZIP archives, and a second pass costs CPU to produce a slightly
 * larger file. Small files are skipped because the win is smaller than a TCP
 * segment, and any twin that fails to beat 95% of the original is discarded
 * rather than shipped as dead weight the server has to stat.
 */
async function precompressAssets() {
  const stats = await precompressTreeInParallel(outDir);
  const mb = (n) => (n / 1024 / 1024).toFixed(2) + 'MB';
  console.log(
    `\nPrecompressed ${stats.scanned} files (${stats.written} twins written; ${stats.reused} identical files reused)\n` +
      `  raw ${mb(stats.raw)}  ->  gzip ${mb(stats.gzip)}  ->  brotli ${mb(stats.brotli)}`
  );
  return stats;
}

function countFiles(dir) {
  let n = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) n += countFiles(path.join(dir, entry.name));
    else if (entry.isFile()) n += 1;
  }
  return n;
}

copyProjectLicences();
copyDirectoryApi();
// The public core archive compares its entries to the complete output tree.
// Omit the editor directory entirely for that build, even the empty catalogue.
if (extendedSite) stageEditorAssets({ outDir: path.join(outDir, 'editors') });
const bundleCount = withDemos ? writeBundleDownloads(demos) : 0;
writeDeepLinkFallbacks();
writeDeploymentFiles();
const docsResult = await writeDocumentation();
console.log(`
Documentation: ${docsResult.pages} guides, ${docsResult.files} files under ${docsResult.basePath}`);
run(['run', 'licenses:site', '--', '--out-dir', outDir]);
writeBuildInfo();
// Before the twins are made. The service workers' maps name the temporary
// file workbox bundled each worker from and the checkout's own path in every
// import; the apps' maps, relative to the build, stay for reading error
// reports (lib/build-paths.mjs, and package-site.mjs refuses what is left).
if (sourcemaps) {
  for (const map of dropMachineMaps(outDir, root)) console.log(`Left out ${map}: it names paths on this machine`);
} else {
  // Nothing the apps build writes a map without --sourcemaps; this keeps a
  // map anything else left (a copied tree, a stale output) out of production.
  for (const map of dropSourceMaps(outDir)) console.log(`Left out ${map}: a production build carries no source maps`);
}
if (precompress) await precompressAssets();
else console.log('\nNo .br/.gz twins (--no-precompress): this dist is for tests, and the packagers refuse it.');

console.log(`\nBuilt ${countFiles(outDir)} files into ${outDir}`);
console.log('  dist/           landing page');
if (withDemos) {
  console.log(`  dist/demos/     the example .softn bundles (${bundleCount} apps)`);
  console.log('  dist/softn-files/ a download page for them');
} else {
  console.log('  The public directory starts empty. Use --with-demos to seed it.');
}
console.log('  dist/play/      the single-app shell; /play/<slug> is an app\'s play page, rendered by the API');
console.log('  dist/api/       the directory API (PHP + folder JSON); dist/data/ its state');
console.log('  dist/.htaccess, nginx.conf.example, DEPLOY.md');
console.log('  dist/BUILD-INFO.json');
if (precompress) console.log('  *.br / *.gz     precompressed twins for brotli_static / gzip_static');
console.log('  dist/LICENSE, NOTICE, THIRD-PARTY-NOTICES.txt, THIRD-PARTY-INVENTORY.json');
for (const app of APPS) console.log(`  dist/${app.into}/`.padEnd(18) + app.workspace);
