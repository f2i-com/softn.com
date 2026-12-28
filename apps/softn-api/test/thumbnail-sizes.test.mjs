/**
 * `?w=200`, `320`, `640` and `960` on an app's picture: a smaller copy made by GD when it
 * is first asked for, and the picture itself wherever a copy cannot be made.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { apiDir, pngDeclaring, runPhp, skip, startPhp, startServer } from './helpers/harness.mjs';

const canShrink = spawnSync('php', ['-r', 'exit(function_exists("imagecreatefromstring") && function_exists("imagewebp") ? 0 : 1);']).status === 0;
const skipGd = skip.skip || !canShrink ? { skip: skip.skip || 'this PHP has no GD with WebP, so the smaller pictures were not tested' } : skip;

const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
/** One chunk of a PNG. */
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), body, u32(zlib.crc32(body))]);
}

/** What GD writes for a script that leaves a picture in `$i` (and may print it itself). */
function drawn(script) {
  const made = spawnSync('php', ['-d', 'memory_limit=512M', '-r', script], { maxBuffer: 1 << 25 });
  assert.equal(made.status, 0, String(made.stderr));
  assert.ok(made.stdout.length > 100, 'GD drew nothing');
  return made.stdout;
}

/** A PNG of coloured waves in steps of three pixels, see-through on its left half; `flat` makes it one colour. */
function picture(width, height, { flat = false, seed = 1 } = {}) {
  const real = pngDeclaring(width, height);
  const raw = Buffer.alloc((width * 4 + 1) * height);
  if (!flat)
    for (let y = 0; y < height; y++)
      for (let x = 0, at = y * (width * 4 + 1) + 1; x < width; x++, at += 4) {
        const [col, row] = [Math.floor(x / 3), Math.floor(y / 3)];
        raw[at] = 128 + 120 * Math.sin((col * seed) / 30);
        raw[at + 1] = 128 + 120 * Math.sin(((col + row) * seed) / 23);
        raw[at + 2] = (col ^ row) & 31;
        raw[at + 3] = x < width / 2 ? 0 : 255;
      }
  // The header and the end are pngDeclaring's; only its empty data is replaced.
  return Buffer.concat([real.subarray(0, 33), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), real.subarray(-12)]);
}

/** The size a WebP says it is: a lossy one, or an extended one (with an alpha channel). */
function webpSize(b) {
  assert.equal(b.toString('latin1', 0, 4) + b.toString('latin1', 8, 12), 'RIFFWEBP');
  if (b.toString('latin1', 12, 16) === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
  return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
}

async function fixture(t, { ini = {}, config = {} } = {}) {
  const s = await startServer({ ini: { memory_limit: '128M', 'pcre.jit': '0', ...ini }, config, prefix: 'softn-pictures-' });
  t.after(() => s.stop());
  const admin = { 'X-Admin-Key': s.adminKey };
  const get = async (slug, query = '', headers = {}) => {
    const r = await fetch(`${s.base}/api/apps/${slug}/thumbnail${query}`, { headers });
    if (query.startsWith('.webp')) assert.equal(r.headers.get('set-cookie'), null);
    return { status: r.status, body: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type'), etag: r.headers.get('etag'), cache: r.headers.get('cache-control'), policy: r.headers.get('content-security-policy') };
  };
  const set = async (slug, bytes) => {
    const r = await s.api('POST', `/api/apps/${slug}/thumbnail`, { headers: admin, body: { thumbnailBase64: bytes.toString('base64') } });
    assert.equal(r.status, 200, r.text);
  };
  const app = async (name, bytes, opts) => {
    const { slug } = (await s.publish(name, opts)).app;
    if (bytes) await set(slug, bytes);
    return slug;
  };
  const copies = (slug) => {
    const dir = path.join(s.dataDir, 'apps', slug, 'backend-cache');
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith('picture-')).sort() : [];
  };
  return { ...s, get, set, app, copies, admin };
}

test('a picture is sent 200, 320, 640 or 960 pixels wide when asked, made once and kept with the app', skipGd, async (t) => {
  const s = await fixture(t);
  const original = picture(1280, 800);
  const slug = await s.app('Pictured', original);
  assert.deepEqual((await s.get(slug)).body, original);
  assert.deepEqual(s.copies(slug), [], 'nothing is made that nobody asked for');

  const whole = await s.get(slug);
  for (const [w, h] of [[200, 125], [320, 200], [640, 400], [960, 600]]) {
    const small = await s.get(slug, `?v=1&w=${w}`);
    assert.equal(small.status, 200);
    assert.equal(small.type, 'image/webp');
    assert.deepEqual(webpSize(small.body), [w, h]);
    assert.ok(small.body.length < original.length / 2, `${small.body.length} of ${original.length}`);
    assert.ok(small.body.includes('ALPH'), 'what was see-through still is');
    assert.equal(small.cache, 'public, max-age=600');
    assert.equal(small.policy, whole.policy);
    assert.notEqual(small.etag, whole.etag);
    assert.equal((await s.get(slug, `?w=${w}`, { 'If-None-Match': small.etag })).status, 304);
    const [file] = s.copies(slug).filter((f) => f.includes(`w${w}-q`));
    const made = fs.statSync(path.join(s.dataDir, 'apps', slug, 'backend-cache', file)).mtimeMs;
    assert.deepEqual((await s.get(slug, `?w=${w}`)).body, small.body);
    assert.equal(fs.statSync(path.join(s.dataDir, 'apps', slug, 'backend-cache', file)).mtimeMs, made, 'and it is not made again');
  }
  assert.equal(s.copies(slug).length, 4);
  // Those and no others: every other width would be one more file to make and keep.
  for (const query of ['?w=321', '?w=0320', '?w=1280', '?w=-320', '?w=', '?w[]=320', '?w=320px'])
    assert.deepEqual((await s.get(slug, query)).body, original, query);
  assert.equal(s.copies(slug).length, 4);
  // The page's own picture, which other sites fetch, stays the whole one.
  const page = await (await fetch(`${s.base}/app/${slug}`)).text();
  assert.match(page, new RegExp(`property="og:image" content="[^"]*/api/apps/${slug}/thumbnail\\?v=\\d+"`));
  assert.deepEqual(s.log, []);
});

test('a copy under an address of its own is kept for a day, by the browser and by a network that goes by a file\'s ending', skipGd, async (t) => {
  const s = await fixture(t);
  const slug = await s.app('Addressed', picture(1280, 800));
  const { thumbnail } = (await s.api('GET', `/api/apps/${slug}`)).json.app;
  const v = /\?v=(\d+)$/.exec(thumbnail)[1];
  const day = 'public, max-age=86400';
  const small = await s.get(slug, `.webp?v=${v}&w=320`);
  assert.deepEqual([small.status, small.type, small.cache], [200, 'image/webp', day]);
  assert.deepEqual((await s.get(slug, `?v=${v}&w=320`)).body, small.body, 'it is the same without the ending');
  assert.equal((await s.get(slug, `?v=${v}`)).cache, day, 'and so is the picture itself');
  // Any other address is asked again, for the picture may be another by then.
  for (const query of [`.webp?v=${v}1&w=320`, '.webp?w=320', `.webp?v[]=${v}&w=320`]) assert.equal((await s.get(slug, query)).cache, 'public, max-age=600', query);
  assert.equal((await s.get(slug, '.jpg?w=320')).status, 404);
  // One put in the folder by hand has an address of its own as well, and another under the same name is not kept under it.
  const byHand = await s.app('By hand', null);
  const file = path.join(s.dataDir, 'apps', byHand, 'thumb.png');
  fs.writeFileSync(file, picture(1280, 800, { seed: 2 }));
  const listed = async () => (await s.api('GET', `/api/apps/${byHand}`)).json.app;
  for (let i = 0; i < 50 && (await listed()).thumbnailKind !== 'image'; i++) await new Promise((r) => setTimeout(r, 200));
  const own = /\?v=(\d+)$/.exec((await listed()).thumbnail)[1];
  assert.equal((await s.get(byHand, `.webp?v=${own}&w=320`)).cache, day);
  fs.writeFileSync(file, picture(1280, 800, { seed: 4 }));
  assert.equal((await s.get(byHand, `.webp?v=${own}&w=320`)).cache, 'public, max-age=600');
  // The picture's file is gone: what stands in for it is not kept under the picture's address.
  const lost = await s.app('Lost', picture(1280, 800), { icon: { path: 'icon.svg', bytes: '<svg xmlns="http://www.w3.org/2000/svg"/>' } });
  const was = /\?v=(\d+)$/.exec((await s.api('GET', `/api/apps/${lost}`)).json.app.thumbnail)[1];
  fs.rmSync(path.join(s.dataDir, 'apps', lost, 'thumb.png'));
  for (const w of ['', '&w=320']) { const got = await s.get(lost, `?v=${was}${w}`); assert.deepEqual([got.type, got.cache], ['image/svg+xml', 'public, max-age=600'], w); }
  // The picture in place of a copy that cannot be made: this host may be given more.
  const moves = await s.app('Moves', Buffer.concat([Buffer.from('GIF89a'), Buffer.from([0, 5, 0, 5, 0, 0, 0, 0x3b])]));
  const whole = /\?v=(\d+)$/.exec((await s.api('GET', `/api/apps/${moves}`)).json.app.thumbnail)[1];
  assert.deepEqual([(await s.get(moves, `.webp?v=${whole}&w=320`)).type, (await s.get(moves, `.webp?v=${whole}&w=320`)).cache], ['image/gif', 'public, max-age=600']);
  assert.deepEqual(s.log, []);
});

test('a copy of another quality, from an earlier release, is not sent and does not stay', skipGd, async (t) => {
  const s = await fixture(t);
  const slug = await s.app('Older copies', picture(1280, 800));
  await s.get(slug, '?w=320');
  const dir = path.join(s.dataDir, 'apps', slug, 'backend-cache');
  const [now] = s.copies(slug);
  fs.renameSync(path.join(dir, now), path.join(dir, now.replace(/-q\d+/, '')));
  assert.equal((await s.get(slug, '?w=640')).type, 'image/webp');
  assert.deepEqual(s.copies(slug), [now.replace('w320', 'w640')]);
});

test('the small copies go when the picture is replaced and with the app, and are not exported', skipGd, async (t) => {
  const s = await fixture(t);
  const slug = await s.app('Replaced', picture(1280, 800));
  const before = await s.get(slug, '?w=320');
  await s.get(slug, '?w=640');
  const old = s.copies(slug);
  assert.equal(old.length, 2);

  const archive = path.join(s.root, 'export.zip');
  const exported = spawnSync('php', ['-d', 'error_log=', path.join(apiDir, 'backup.php'), 'export', archive, '--data', s.dataDir], { encoding: 'utf8' });
  assert.equal(exported.status, 0, exported.stderr);
  const names = fs.readFileSync(archive).toString('latin1');
  assert.ok(names.includes('thumb.png') && !names.includes('picture-w'), 'the export has the picture and not its copies');

  await s.set(slug, picture(1280, 800, { seed: 3 }));
  assert.deepEqual(s.copies(slug), [], 'a replaced picture leaves no small copy of itself behind');
  const after = await s.get(slug, '?w=320');
  assert.equal(after.type, 'image/webp');
  assert.notDeepEqual(after.body, before.body);
  assert.equal((await s.get(slug, '?w=320', { 'If-None-Match': before.etag })).status, 200);

  assert.equal((await s.api('DELETE', `/api/apps/${slug}`, { headers: s.admin, query: 'purge=1' })).status, 204);
  assert.ok(!fs.existsSync(path.join(s.dataDir, 'apps', slug)));
});

test('the picture itself is sent when a smaller one cannot be made or would lose something', skipGd, async (t) => {
  const s = await fixture(t);
  const same = async (what, bytes) => {
    const slug = await s.app(what, bytes);
    for (let i = 0; i < 2; i++) {
      const got = await s.get(slug, '?w=320');
      assert.equal(got.status, 200, what);
      assert.deepEqual(got.body, bytes, what);
      assert.equal(got.cache, 'public, max-age=600', what);
    }
    return slug;
  };
  await same('Narrow already', picture(320, 200));
  await same('Animated perhaps', Buffer.concat([Buffer.from('GIF89a'), Buffer.from([0, 5, 0, 5, 0, 0, 0, 0x3b])]));
  const animated = picture(1280, 800);
  await same('Animated png', Buffer.concat([animated.subarray(0, 33), Buffer.from([0, 0, 0, 8]), Buffer.from('acTL'), Buffer.from([0, 0, 0, 1, 0, 0, 0, 0]), Buffer.alloc(4), animated.subarray(33)]));
  // A 16-megapixel PNG takes 128 MB to decode, all this host has: PHP would stop with a fatal error.
  await same('Very large', picture(4000, 4000, { flat: true }));
  // One that says 1280 × 800 and holds nothing: tried once, and remembered.
  const broken = await same('Broken', pngDeclaring(1280, 800));
  assert.equal(s.copies(broken).length, 1);
  assert.equal(fs.statSync(path.join(s.dataDir, 'apps', broken, 'backend-cache', s.copies(broken)[0])).size, 0);
  // No picture, and an icon that is an SVG.
  assert.equal((await s.get(await s.app('Nothing'), '?w=320')).type, 'image/svg+xml');
  const icon = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640"><rect width="9" height="9"/></svg>';
  assert.equal((await s.get(await s.app('Drawn', null, { icon: { path: 'icon.svg', bytes: icon } }), '?w=320')).body.toString(), icon);
  assert.deepEqual(s.log, []);
});

test('a photo that says it is turned is not shown lying on its side', skipGd, async (t) => {
  const s = await fixture(t);
  const made = spawnSync('php', ['-r', '$i=imagecreatetruecolor(1000,600);for($x=0;$x<1000;$x++)imageline($i,$x,0,999-$x,599,$x*8000);imagejpeg($i,null,85);'], { maxBuffer: 1 << 24 });
  assert.equal(made.status, 0, String(made.stderr));
  const exif = (order, turn) => {
    const tiff = order === 'II' ? [0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, turn, 0, 0, 0, 0, 0, 0, 0] : [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0];
    return Buffer.concat([made.stdout.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, 8 + tiff.length]), Buffer.from('Exif\0\0', 'latin1'), Buffer.from(tiff), made.stdout.subarray(2)]);
  };
  const slug = await s.app('Photo', made.stdout);
  assert.equal((await s.get(slug, '?w=320')).type, 'image/webp');
  for (const [order, turn, type] of [['II', 1, 'image/webp'], ['MM', 1, 'image/webp'], ['II', 6, 'image/jpeg'], ['MM', 8, 'image/jpeg']]) {
    await s.set(slug, exif(order, turn));
    assert.equal((await s.get(slug, '?w=320')).type, type, `${order} ${turn}`);
  }
});

test('one picture at a time is decoded for the whole directory, and nobody is kept waiting', skipGd, async (t) => {
  const s = await fixture(t);
  const original = picture(1280, 800);
  // The one being decoded is another app's.
  const slug = await s.app('Asked twice', original);
  const ready = path.join(s.root, 'held');
  const release = path.join(s.root, 'release');
  const holder = startPhp({ dataDir: s.dataDir, args: [ready, release], script: `
    $l = fopen($argv[1] . '/pictures.lock', 'c'); flock($l, LOCK_EX); touch($argv[2]);
    for ($i = 0; $i < 400 && !file_exists($argv[3]); $i++) { usleep(50000); clearstatcache(); }` });
  t.after(() => holder.process.kill());
  while (!fs.existsSync(ready)) await new Promise((r) => setTimeout(r, 20));
  const meanwhile = await s.get(slug, '?w=320');
  assert.ok(meanwhile.body.equals(original), 'the picture itself, at once');
  assert.equal(meanwhile.cache, 'public, no-cache', 'the next view asks again, and does not keep the large one for ten minutes');
  assert.equal(s.copies(slug).length, 0);
  fs.writeFileSync(release, '');
  await holder.done;
  assert.equal((await s.get(slug, '?w=320', { 'If-None-Match': meanwhile.etag })).type, 'image/webp');
  // Many at once, over the picture nobody has made yet: every answer is a whole picture.
  const all = await Promise.all(Array.from({ length: 8 }, (_, i) => s.get(slug, '?w=640&n=' + i)));
  for (const r of all) assert.ok(r.type === 'image/webp' ? webpSize(r.body)[0] === 640 : r.body.equals(original));
  assert.deepEqual(s.log, []);
});

test('a picture that is not cheap to decode is sent as it is, and is never decoded', skipGd, async (t) => {
  // A stranger's 120 KB took a PHP process for a minute at every view, and a 1.8 MB one took 1.8 GB of memory.
  const s = await fixture(t, { ini: { memory_limit: '256M' } });
  const progressive = drawn('$i=imagecreatetruecolor(4000,4000);imageinterlace($i,true);imagejpeg($i,null,75);');
  const last = progressive.subarray(progressive.lastIndexOf(Buffer.from([0xff, 0xda])), -2);
  const lossless = drawn('$i=imagecreatetruecolor(1280,800);for($x=0;$x<1280;$x++)imageline($i,$x,0,1279-$x,799,$x*8000);imagewebp($i,null,IMG_WEBP_LOSSLESS);');
  assert.equal(lossless.toString('latin1', 12, 16), 'VP8L');
  const head = pngDeclaring(1280, 800);
  for (const [what, bytes] of [
    ['A JPEG of 2,000 scans', Buffer.concat([progressive.subarray(0, -2), ...Array(1990).fill(last), progressive.subarray(-2)])],
    ['A PNG that inflates to 500 MB', Buffer.concat([head.subarray(0, 33), chunk('IDAT', zlib.deflateSync(Buffer.alloc(500_000_000))), head.subarray(-12)])],
    ['A lossless WebP', lossless],
    ['A PNG cut short', picture(1280, 800).subarray(0, -20)],
  ]) {
    const slug = await s.app(what, bytes);
    const begun = performance.now();
    const got = await s.get(slug, '?w=320');
    const ms = performance.now() - begun;
    assert.ok(got.body.equals(bytes), what);
    assert.equal(got.cache, 'public, max-age=600', what);
    assert.ok(ms < 1500, `${what} took ${Math.round(ms)} ms`);
    const [note, ...more] = s.copies(slug);
    assert.deepEqual(more, []);
    assert.equal(fs.statSync(path.join(s.dataDir, 'apps', slug, 'backend-cache', note)).size, 0, what);
  }
  assert.deepEqual(s.log, []);
});

test('GD is given the picture alone, without the text, profiles and other things a file may hold', skipGd, async (t) => {
  const s = await fixture(t);
  const plain = picture(1280, 800);
  const text = zlib.deflateSync(Buffer.alloc(4_000_000, 65), { level: 9 });
  const more = Buffer.concat([
    ...Array(20).fill(chunk('zTXt', Buffer.concat([Buffer.from('Comment\0\0'), text]))),
    chunk('iTXt', Buffer.concat([Buffer.from('Comment\0\x01\0\0\0'), text])),
    chunk('iCCP', Buffer.concat([Buffer.from('p\0\0'), text])),
  ]);
  const png = Buffer.concat([plain.subarray(0, 33), more, plain.subarray(33, -12), more, plain.subarray(-12)]);
  const lossy = drawn('$i=imagecreatetruecolor(1280,800);for($x=0;$x<1280;$x++)imageline($i,$x,0,1279-$x,799,$x*8000);imagewebp($i,null,60);');
  assert.equal(lossy.toString('latin1', 12, 16), 'VP8 ');
  const part = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32LE(data.length);
    return Buffer.concat([Buffer.from(type), length, data, Buffer.alloc(data.length & 1)]);
  };
  const canvas = Buffer.from([0x2c, 0, 0, 0, 0xff, 4, 0, 0x1f, 3, 0]);
  const parts = Buffer.concat([Buffer.from('WEBP'), part('VP8X', canvas), part('ICCP', Buffer.alloc(3001, 7)), lossy.subarray(12), part('EXIF', Buffer.alloc(5000, 7)), part('XMP ', Buffer.alloc(5000, 7))]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(parts.length);
  const webp = Buffer.concat([Buffer.from('RIFF'), size, parts]);

  for (const [name, bytes, bare] of [['p.png', png, plain], ['w.webp', webp, lossy]]) {
    fs.writeFileSync(path.join(s.root, name), bytes);
    const r = runPhp({ dataDir: s.dataDir, args: [path.join(s.root, name)], script: 'echo base64_encode(Images::shrinkable(file_get_contents($argv[2]), 320)["bytes"]);' });
    assert.ok(Buffer.from(r.stdout, 'base64').equals(bare), name + r.stderr);
    // The page still gets its smaller copy of it.
    const got = await s.get(await s.app(name, bytes), '?w=320');
    assert.equal(got.type, 'image/webp');
    assert.deepEqual(webpSize(got.body), [320, 200]);
  }
  assert.deepEqual(s.log, []);
});

test('a file is judged by what it is, not by its name', skipGd, async (t) => {
  const s = await fixture(t);
  const slug = await s.app('Renamed', picture(1280, 800));
  const file = path.join(s.dataDir, 'apps', slug, 'thumb.png');
  for (const [bytes, type] of [
    [Buffer.concat([Buffer.from('GIF89a'), Buffer.from([0, 5, 0x20, 3, 0, 0, 0, 0x3b])]), 'image/png'],
    [drawn('$i=imagecreatetruecolor(1280,800);for($x=0;$x<1280;$x++)imageline($i,$x,0,1279-$x,799,$x*8000);imagewebp($i,null,60);'), 'image/webp'],
    [Buffer.from('no picture at all'), 'image/png'],
  ]) {
    fs.writeFileSync(file, bytes);
    const got = await s.get(slug, '?w=320');
    assert.equal(got.status, 200);
    assert.equal(got.type, type);
    if (type === 'image/png') assert.ok(got.body.equals(bytes));
  }
  assert.deepEqual(s.log, []);
});

test('no lock is held while a picture is decoded, the note is there before, and what is decoded once is not decoded again', skipGd, async (t) => {
  // The decoding held storage.lock, which a purge waits for with the catalogue's: one slow picture stopped the whole directory.
  const s = await fixture(t, { ini: { memory_limit: '512M' } });
  // Sixteen megapixels of sixteen bits a colour take about a second.
  const [w, h] = [4000, 4000];
  const rows = Buffer.alloc((w * 8 + 1) * h, 7);
  for (let y = 0; y < h; y++) rows[y * (w * 8 + 1)] = 4;
  const head = Buffer.concat([u32(w), u32(h), Buffer.from([16, 6, 0, 0, 0])]);
  const slow = Buffer.concat([pngDeclaring(1, 1).subarray(0, 8), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);

  // While one is decoded: which locks are free, and what the app's folder says of it. Then the folder is taken away, or not.
  const during = async (slug, then) => {
    const probe = startPhp({ dataDir: s.dataDir, args: [slug, then], script: `
      $dir = "$argv[1]/apps/$argv[2]"; $seen = []; $busy = fopen("$argv[1]/pictures.lock", 'c');
      echo "ready\\n";
      for ($until = microtime(true) + 20; microtime(true) < $until; usleep(500)) {
        if (flock($busy, LOCK_EX | LOCK_NB)) { flock($busy, LOCK_UN); if ($seen !== []) break; continue; }
        clearstatcache();
        $notes = glob("$dir/backend-cache/picture-w*.webp") ?: [];
        if ($notes === [] || $seen !== []) continue;
        // The note is written, and the catalogue let go a moment later.
        usleep(50000);
        foreach (['catalog', 'storage'] as $name) { $l = fopen("$argv[1]/$name.lock", 'c'); $seen[$name] = flock($l, LOCK_EX | LOCK_NB); fclose($l); }
        $seen['note'] = filesize($notes[0]); $seen['decoding'] = !flock($busy, LOCK_EX | LOCK_NB);
        if ($argv[3] === 'remove') $seen['removed'] = rename($dir, "$argv[1]/.retired-$argv[2]");
      }
      echo json_encode($seen);` });
    await new Promise((resolve) => probe.process.stdout.once('data', resolve));
    const got = await s.get(slug, '?w=320');
    return [got, JSON.parse((await probe.done).out.replace('ready', ''))];
  };

  const kept = await s.app('Kept', slow);
  const [small, seen] = await during(kept, 'keep');
  assert.deepEqual(seen, { catalog: true, storage: true, note: 0, decoding: true });
  assert.deepEqual(webpSize(small.body), [320, 320]);
  assert.deepEqual((await s.get(kept, '?w=320')).body, small.body, 'and it is kept');

  const gone = await s.app('Gone', slow);
  const [last, then] = await during(gone, 'remove');
  assert.deepEqual(then, { catalog: true, storage: true, note: 0, decoding: true, removed: true });
  assert.equal(last.status, 200);
  assert.ok(!fs.existsSync(path.join(s.dataDir, 'apps', gone)), 'a removed app has no folder made for its picture');

  // A process that died in the decoder leaves the note, and the picture is not tried again.
  const died = await s.app('Died', picture(1280, 800));
  const cache = path.join(s.dataDir, 'apps', died, 'backend-cache');
  await s.get(died, '?w=320');
  fs.writeFileSync(path.join(cache, s.copies(died)[0]), '');
  for (let i = 0; i < 2; i++) assert.equal((await s.get(died, '?w=320')).type, 'image/png');
  assert.equal(fs.statSync(path.join(cache, s.copies(died)[0])).size, 0);
  assert.deepEqual(s.log, []);
});

test('a host without GD sends the picture it has', skip, async (t) => {
  const s = await fixture(t, { ini: { disable_functions: 'imagecreatefromstring,imagewebp' } });
  const original = picture(1280, 800);
  const slug = await s.app('No GD', original);
  for (const w of [320, 640]) {
    const got = await s.get(slug, `?w=${w}`);
    assert.equal(got.status, 200);
    assert.equal(got.type, 'image/png');
    assert.equal(got.cache, 'public, max-age=600');
    assert.deepEqual(got.body, original);
  }
  assert.deepEqual(s.copies(slug), []);
  assert.deepEqual(s.log, []);
});
