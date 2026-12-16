import { vp8Encoder } from './vp8.mjs';

// Encode a single guest target. The encoder has a separate, empty browser
// context and only ever sees rasterised frames, never the guest DOM or bundle.
async function offerVideo({ width, height, fps }) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', {alpha: false});
  const feed = canvas.captureStream(fps);
  const pc = new RTCPeerConnection({ iceServers: [] });
  const transceiver = pc.addTransceiver(feed.getVideoTracks()[0], {direction: 'sendonly'});
  transceiver.sender.track.contentHint = 'detail';
  window.answer = sdp => pc.setRemoteDescription({type: 'answer', sdp});
  window.paint = async data => {
    const image = new Image();
    image.src = 'data:image/jpeg;base64,' + data;
    await image.decode();
    ctx.drawImage(image, 0, 0, width, height);
  };
  await pc.setLocalDescription(await pc.createOffer());
  if (pc.iceGatheringState !== 'complete') {
    await new Promise(resolve => {
      pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') resolve(); };
      setTimeout(resolve, 2500);
    });
  }
  return pc.localDescription.sdp;
}

async function encoder(browser, settings) {
  const context = await browser.newContext({serviceWorkers:'block', acceptDownloads:false});
  try {
    const page = await context.newPage();
    await page.route('**/*', route => route.fulfill({contentType:'text/html', body:'<!doctype html><title>Encoder</title>'}));
    await page.goto('https://encoder.invalid/');
    const sdp = await page.evaluate(offerVideo, settings);
    return {
      sdp,
      paint: frame => page.evaluate(data => window.paint(data), frame),
      answer: value => page.evaluate(data => window.answer(data), value),
      close: () => context.close().catch(() => {}),
    };
  } catch (error) {
    await context.close().catch(() => {});
    throw error;
  }
}

const PUBLIC_BYTES_PER_SECOND = 750_000;
const PUBLIC_MAX_FRAME = 2 * PUBLIC_BYTES_PER_SECOND;

export async function streamFrames(page, browser, ws, config, stop, signal) {
  const { width, height } = config;
  const isPublic = Boolean(config.publicOrigin);
  const transport = isPublic ? 'jpeg' : config.transport;
  const fps = isPublic ? Math.min(ws.vp8 ? 24 : 15, config.fps) : config.fps;
  const interval = Math.ceil(1000 / fps);
  const maxQueued = (isPublic ? 128 : 512) * 1024;
  if (ws.readyState !== 1 || signal?.aborted) return () => false;
  const cdp = await page.context().newCDPSession(page);
  let video, lastFrame, busy = false, active = false, offered = false, answered = false;
  let lastSent = 0, negotiationTimeout, disposed = false;
  // The session can abort during CDP startup before the interval exists.
  let ticker = null, nextPacket;
  let credit = PUBLIC_BYTES_PER_SECOND, lastRefill = Date.now();
  const planPacket = () => {
    if (disposed || resizing || !ws.vp8 || busy || !dirty || nextPacket || ws.bufferedAmount > maxQueued) return;
    const due = Math.max(0, interval - (Date.now() - lastSent));
    nextPacket = setTimeout(() => {
      nextPacket = undefined;
      tick();
    }, due);
  };
  let publicEncoder, generation = 0, resizing = false;
  let dimensions = { width, height, fps };
  const jpegOnly = () => {
    if (disposed) return;
    ws.vp8 = false;
    clearTimeout(nextPacket);
    if (!ticker) ticker = setInterval(tick, Math.ceil(1000 / Math.min(15, fps)));
    publicEncoder?.close();
    publicEncoder = undefined;
    dirty = true;
  };
  let fallback = transport === 'jpeg';
  const switchToJPEG = () => {
    if (disposed || fallback) return;
    clearTimeout(negotiationTimeout);
    fallback = true;
    active = false;
    answered = false;
    const old = video;
    video = null;
    old?.close();
    if (transport === 'webrtc') stop(4011);
    else if (ws.readyState === 1) {
      ws.send(JSON.stringify({ type: 'jpeg' }));
      dirty = true;
    }
  };
  // The encoder sees one frame at a time. A slow connection accumulates no
  // history and the next encoded picture uses the latest capture.
  const compress = async (data, epoch) => {
    if (!publicEncoder) {
      const encoder = await vp8Encoder(browser, dimensions);
      if (disposed || epoch !== generation || !ws.vp8) return encoder.close();
      publicEncoder = encoder;
    }
    const packet = await publicEncoder.encode(data);
    if (disposed || epoch !== generation || !ws.vp8) return;
    const bytes = Buffer.from(packet.data, 'base64');
    if (!bytes.length || bytes.length > PUBLIC_MAX_FRAME) return jpegOnly();
    credit -= bytes.length;
    ws.sendVideo(bytes, packet.key);
  };
  const send = async data => {
    busy = true;
    try {
      if (isPublic && ws.vp8) {
        const epoch = generation;
        try { await compress(data, epoch); }
        catch { if (!disposed && epoch === generation && ws.vp8) jpegOnly(); }
        return;
      }
      if (!active && transport !== 'webrtc') ws.send(Buffer.from(data, 'base64'));
      // Closing the encoder during fallback can reject a paint already in flight.
      if (answered && video) await video.paint(data).catch(switchToJPEG);
    } catch { stop(4010); }
    finally { busy = false; if (ws.vp8) planPacket(); }
  };
  // Keep only the latest frame. A slow viewer must not build up a replay queue.
  let dirty = false;
  const onFrame = ({ data, sessionId }) => {
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    if (isPublic && Buffer.byteLength(data, 'base64') > PUBLIC_MAX_FRAME) return stop(4010);
    if (resizing) return;
    lastFrame = data;
    dirty = true;
    if (isPublic && ws.vp8) planPacket();
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearInterval(ticker);
    clearTimeout(nextPacket);
    ws.off('drain', planPacket);
    clearTimeout(negotiationTimeout);
    ws.off('close', dispose);
    ws.off('jpeg', jpegOnly);
    publicEncoder?.close();
    signal?.removeEventListener('abort', dispose);
    cdp.off('Page.screencastFrame', onFrame);
    void cdp.detach().catch(() => {});
    lastFrame = undefined;
    video?.close();
  };
  if (ws.readyState !== 1 || signal?.aborted) {
    dispose();
    return () => false;
  }
  ws.once('close', dispose);
  if (isPublic && ws.vp8) {
    ws.once('jpeg', jpegOnly);
    ws.on('drain', planPacket);
  }
  signal?.addEventListener('abort', dispose, { once: true });
  cdp.on('Page.screencastFrame', onFrame);
  const capture = () => cdp.send('Page.startScreencast', {
    format: 'jpeg', quality: isPublic ? 78 : 88,
    maxWidth: dimensions.width, maxHeight: dimensions.height, everyNthFrame: 1,
  });
  try {
    await capture();
  } catch (error) {
    dispose();
    throw error;
  }
  if (disposed) return () => false;
  function tick() {
    if (disposed || resizing || ws.readyState !== 1 || ws.bufferedAmount > maxQueued) return;
    const now = Date.now();
    if (ws.vp8 && now - lastSent < interval) return planPacket();
    if (!lastFrame || busy || (!dirty && (!answered || now - lastSent < 800))) return;
    if (isPublic) {
      // One second of credit. A larger JPEG can borrow against the next
      // second so even a detailed final frame can reach a paused viewer.
      const bytes = Buffer.byteLength(lastFrame, 'base64');
      credit = Math.min(PUBLIC_BYTES_PER_SECOND,
        credit + Math.max(0, now - lastRefill) * PUBLIC_BYTES_PER_SECOND / 1000);
      lastRefill = now;
      // Predicted frames spend their actual size after compression.
      if (ws.vp8) {
        if (credit <= 0) {
          nextPacket = setTimeout(() => {
            nextPacket = undefined;
            tick();
          }, 1 + Math.ceil(-credit * 1000 / PUBLIC_BYTES_PER_SECOND));
          return;
        }
      } else {
        if (credit < Math.min(bytes, PUBLIC_BYTES_PER_SECOND)) return;
        credit -= bytes;
      }
    }
    dirty = false;
    lastSent = now;
    void send(lastFrame);
  }
  if (!ws.vp8) ticker ??= setInterval(tick, interval);
  if (isPublic) {
    const control = () => false;
    control.resize = async (w, h) => {
      if (disposed) return;
      resizing = true;
      generation++;
      lastFrame = undefined;
      dirty = false;
      ws.resetFrames?.();
      const old = publicEncoder;
      publicEncoder = undefined;
      await Promise.all([cdp.send('Page.stopScreencast'), old?.close()]);
      if (disposed) return;
      dimensions = { width: w, height: h, fps };
      resizing = false;
      await capture();
    };
    return control;
  }
  if (!fallback) {
    negotiationTimeout = setTimeout(switchToJPEG, 15000);
    encoder(browser, {width,height,fps}).then(result => {
      if (disposed || fallback || ws.readyState !== 1) return result.close();
      video = result;
      offered = true;
      ws.send(JSON.stringify({type:'offer',sdp:video.sdp}));
    }).catch(switchToJPEG);
  }
  return message => {
    // Late signalling may already be in flight when negotiation times out.
    if (fallback && offered && ['answer', 'playing'].includes(message.type)) return true;
    if (message.type === 'fallback') { switchToJPEG(); return true; }
    if (message.type === 'playing' && answered && !fallback) {
      clearTimeout(negotiationTimeout);
      active = true;
      return true;
    }
    if (message.type === 'answer' && offered && !answered && video && typeof message.sdp === 'string' &&
        message.sdp.length < 15000 && message.sdp.startsWith('v=0')) {
      answered = true;
      video.answer(message.sdp).catch(switchToJPEG);
      return true;
    }
    return false;
  };
}
