import { afterEach, describe, expect, it } from 'vitest';
import { strToU8, unzipSync, zipSync } from 'fflate';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountSoftNContainer } from '../src/index';

/**
 * Slim routes with nikic/fast-route, whose regular expressions use PCRE's verbs, extended mode
 * and recursion. An engine that lacks one of them answers every request of every Slim app with
 * a 500, and no other test here loads that router: ZIPP v0.0.52 did just that.
 */
const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENGINES = path.join(PKG_ROOT, 'dist', 'runtime', 'engines');
const DEMOS = path.resolve(PKG_ROOT, '..', '..', '..', 'apps', 'softn-web', 'public', 'demos');
const engine = (name: string): string => path.join(ENGINES, name);

async function boot(source: Uint8Array, appId: string): ReturnType<typeof mountSoftNContainer> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  return mountSoftNContainer(host, {
    source,
    appId,
    isolation: 'inline',
    permissionMode: 'deny',
    persistStorage: false,
    engineWasm: {
      lite: engine('zipp-javascript-lite.wasm'),
      javascript: engine('zipp-javascript.wasm'),
      typescript: engine('zipp-typescript.wasm'),
      php: engine('zipp-php.wasm'),
    },
    xdbWasm: engine('xdb-wasm.wasm'),
    xdbGlueUrl: engine('xdb-wasm.glue.js'),
  });
}

afterEach(() => {
  document.body.innerHTML = '';
});

// The patterns are fast-route 1.3's own (RouteParser/Std.php, DataGenerator/RegexBasedAbstract.php
// and GroupCountBased.php, the one Slim uses).
const ROUTER_PATTERNS = String.raw`<?php
const VARIABLE = <<<'REGEX'
\{
    \s* ([a-zA-Z_][a-zA-Z0-9_-]*) \s*
    (?:
        : \s* ([^{}]*(?:\{(?-1)\}[^{}]*)*)
    )?
\}
REGEX;
$groups = '~
    (?:
        \(\?\(
      | \[ [^\]\\\\]* (?: \\\\ . [^\]\\\\]* )* \]
      | \\\\ .
    ) (*SKIP)(*FAIL) |
    \(
    (?!
        \? (?! <(?![!=]) | P< | \' )
      | \*
    )
~x';
$route = '/user/{name}[/{id:[0-9]{1,3}}[/edit';
preg_match_all('~' . VARIABLE . '~x', $route, $found, PREG_OFFSET_CAPTURE | PREG_SET_ORDER);
preg_match('~^(?|/a/([^/]+)|/b/(\d+)()|/c/([^/]+)/(\d+)())$~', '/c/x/42', $matched);
header('Content-Type: application/json');
echo json_encode([
  'split' => preg_split('~' . VARIABLE . '(*SKIP)(*F) | \[~x', $route),
  'closing' => preg_match('~' . VARIABLE . '(*SKIP)(*F) | \]~x', '/x/{id:[0-9]+}'),
  'closingInTheMiddle' => preg_match('~' . VARIABLE . '(*SKIP)(*F) | \]~x', '/x]/y'),
  // What the router reads of each placeholder: where it begins, its text, its name and its pattern.
  'found' => array_map(fn ($set) => [$set[0][1], $set[0][0], $set[1][0], $set[2][0] ?? null], $found),
  'groups' => array_map(fn ($p) => preg_match($groups, $p), ['[0-9]+', '(a|b)', '(?:a|b)', '[(]', '\(', '(?<n>a)']),
  'matched' => $matched,
]);
`;

describe('the router of a Slim backend', () => {
  it('parses and matches routes as PHP does', async () => {
    const handle = await boot(
      zipSync({
        'manifest.json': strToU8(
          JSON.stringify({
            id: 'router-patterns',
            name: 'Router patterns',
            version: '1.0.0',
            engine: 2,
            main: 'index.html',
            backend: { runtime: 'php', entry: 'server/index.php', mode: 'api', routes: ['/api/'] },
          })
        ),
        'index.html': strToU8('<p>Router</p>'),
        'server/index.php': strToU8(ROUTER_PATTERNS),
      }),
      'router-patterns'
    );
    const answer = await handle.backendTransport!.fetch({ method: 'GET', path: '/api/', query: '', headers: {} });
    // What PHP 8.3 prints for the same file.
    expect(JSON.parse(new TextDecoder().decode(answer.body))).toEqual({
      split: ['/user/{name}', '/{id:[0-9]{1,3}}', '/edit'],
      closing: 0,
      closingInTheMiddle: 1,
      found: [
        [6, '{name}', 'name', null],
        [14, '{id:[0-9]{1,3}}', 'id', '[0-9]{1,3}'],
      ],
      groups: [0, 1, 0, 0, 0, 1],
      matched: ['/c/x/42', 'x', '42', ''],
    });
    handle.dispose();
  }, 30_000);

  // The example apps are downloaded (npm run fetch:demos), so a checkout may not have them; CI does.
  const demos = fs.existsSync(DEMOS)
    ? fs
        .readdirSync(DEMOS)
        .filter((name) => name.endsWith('.softn'))
        .map((name) => [name, new Uint8Array(fs.readFileSync(path.join(DEMOS, name)))] as const)
        .filter(([, bytes]) => 'server/public/index.php' in unzipSync(bytes, { filter: (file) => file.name === 'server/public/index.php' }))
    : [];
  it.skipIf(demos.length === 0)('answers in every example app that has a PHP backend', async () => {
    const wrong: string[] = [];
    for (const [name, bytes] of demos) {
      const handle = await boot(bytes, `demo-${name}`);
      for (const [address, status] of [['/api/session', 200], ['/api/no-such-route', 404]] as const) {
        const answer = await handle.backendTransport!.fetch({ method: 'GET', path: address, query: '', headers: {} });
        if (answer.status !== status) wrong.push(`${name} ${address}: ${answer.status} ${new TextDecoder().decode(answer.body).slice(0, 120)}`);
      }
      handle.dispose();
      document.body.innerHTML = '';
    }
    expect(wrong).toEqual([]);
  }, 120_000);
});
