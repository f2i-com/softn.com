// Isolated Chromium context. Only compressed screenshots enter this page,
// never the guest origin, DOM, cookies, application or session references.
async function setup({ width, height, fps }) {
  const config = {
    codec: 'vp8', width, height, framerate: fps,
    bitrate: Math.min(4_200_000, Math.max(900_000, Math.round(width * height * 3.4))),
    latencyMode: 'realtime', bitrateMode: 'variable',
  };
  if (!globalThis.VideoEncoder || !(await globalThis.VideoEncoder.isConfigSupported(config)).supported) return false;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { alpha: false });
  let packet, index = 0, failed = false;
  const encoder = new globalThis.VideoEncoder({
    output(chunk) {
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      packet = { data: bytes.toBase64(), key: chunk.type === 'key' };
    },
    error() { failed = true; },
  });
  encoder.configure(config);
  window.encode = async jpeg => {
    packet = null;
    const blob = new Blob([Uint8Array.fromBase64(jpeg)], { type: 'image/jpeg' });
    const bitmap = await createImageBitmap(blob);
    let frame;
    try {
      const timestamp = Math.round(index * 1e6 / fps);
      if (bitmap.width === width && bitmap.height === height) {
        frame = new globalThis.VideoFrame(bitmap, { timestamp });
      } else {
        ctx.drawImage(bitmap, 0, 0, width, height);
        frame = new globalThis.VideoFrame(canvas, { timestamp });
      }
      encoder.encode(frame, { keyFrame: index++ % (fps * 4) === 0 });
    } finally {
      frame?.close();
      bitmap.close();
    }
    await encoder.flush();
    if (failed || !packet) throw Error('No encoded frame');
    return packet;
  };
  return true;
}

export async function vp8Encoder(browser, dimensions) {
  const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
  const close = () => context.close().catch(() => {});
  try {
    const page = await context.newPage();
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Encoder</title>' }));
    await page.goto('https://encoder.invalid/');
    if (!await page.evaluate(setup, dimensions)) throw Error('VP8 unavailable');
    return {
      encode: jpeg => page.evaluate(data => window.encode(data), jpeg),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
