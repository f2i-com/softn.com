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
  const fps = isPublic ? Math.min(15, config.fps) : config.fps;
  const maxQueued = (isPublic ? 128 : 512) * 1024;
  if (ws.readyState !== 1 || signal?.aborted) return () => false;
  const cdp = await page.context().newCDPSession(page);
  let video, lastFrame, busy = false, active = false, offered = false, answered = false;
  let lastSent = 0, negotiationTimeout, disposed = false;
  // The session can abort during CDP startup before the interval exists.
  let ticker = null;
  let credit = PUBLIC_BYTES_PER_SECOND, lastRefill = Date.now();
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
  const send = async data => {
    busy = true;
    try {
      if (!active && transport !== 'webrtc') ws.send(Buffer.from(data, 'base64'));
      // Closing the encoder during fallback can reject a paint already in flight.
      if (answered && video) await video.paint(data).catch(switchToJPEG);
    } catch { stop(4010); }
    finally { busy = false; }
  };
  // Keep only the latest frame. A slow viewer must not build up a replay queue.
  let dirty = false;
  const onFrame = ({ data, sessionId }) => {
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    if (isPublic && Buffer.byteLength(data, 'base64') > PUBLIC_MAX_FRAME) return stop(4010);
    lastFrame = data;
    dirty = true;
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearInterval(ticker);
    clearTimeout(negotiationTimeout);
    ws.off('close', dispose);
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
  signal?.addEventListener('abort', dispose, { once: true });
  cdp.on('Page.screencastFrame', onFrame);
  try {
    await cdp.send('Page.startScreencast', {
      format:'jpeg', quality:isPublic ? 78 : 88, maxWidth:width, maxHeight:height, everyNthFrame:1,
    });
  } catch (error) {
    dispose();
    throw error;
  }
  if (disposed) return () => false;
  ticker = setInterval(() => {
    if (ws.readyState !== 1 || ws.bufferedAmount > maxQueued) return;
    const now = Date.now();
    if (!lastFrame || busy || (!dirty && (!answered || now - lastSent < 800))) return;
    if (isPublic) {
      // One second of credit. A larger JPEG can borrow against the next
      // second so even a detailed final frame can reach a paused viewer.
      const bytes = Buffer.byteLength(lastFrame, 'base64');
      credit = Math.min(PUBLIC_BYTES_PER_SECOND,
        credit + Math.max(0, now - lastRefill) * PUBLIC_BYTES_PER_SECOND / 1000);
      lastRefill = now;
      if (credit < Math.min(bytes, PUBLIC_BYTES_PER_SECOND)) return;
      credit -= bytes;
    }
    dirty = false;
    lastSent = now;
    void send(lastFrame);
  }, Math.ceil(1000 / fps));
  if (isPublic) return () => false;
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
