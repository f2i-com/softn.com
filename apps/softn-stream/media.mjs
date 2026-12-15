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

export async function streamFrames(page, browser, ws, { width, height, fps, transport }, stop) {
  const cdp = await page.context().newCDPSession(page);
  let video, lastFrame, busy = false, active = false, offered = false, answered = false;
  let lastSent = 0, negotiationTimeout;
  let fallback = transport === 'jpeg';
  const switchToJPEG = () => {
    if (fallback) return;
    clearTimeout(negotiationTimeout);
    fallback = true;
    active = false;
    const old = video;
    video = null;
    old?.close();
    if (transport === 'webrtc') stop(4011);
    else if (ws.readyState === 1) {
      ws.send(JSON.stringify({ type: 'jpeg' }));
      if (lastFrame) ws.send(Buffer.from(lastFrame, 'base64'));
    }
  };
  const send = async data => {
    busy = true;
    try {
      if (!active && transport !== 'webrtc') ws.send(Buffer.from(data, 'base64'));
      if (answered && video) await video.paint(data);
    } catch { switchToJPEG(); }
    finally { busy = false; }
  };
  // Keep only the latest frame. A slow viewer must not build up a replay queue.
  let dirty = false;
  cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    lastFrame = data;
    dirty = true;
  });
  await cdp.send('Page.startScreencast', {
    format:'jpeg', quality:88, maxWidth:width, maxHeight:height, everyNthFrame:1,
  });
  if (ws.readyState !== 1) return () => false;
  const ticker = setInterval(() => {
    if (ws.readyState !== 1 || ws.bufferedAmount > 512 * 1024) return;
    if (!lastFrame || busy || (!dirty && (!answered || Date.now() - lastSent < 800))) return;
    dirty = false;
    lastSent = Date.now();
    void send(lastFrame);
  }, Math.ceil(1000 / fps));
  ws.once('close', () => {
    clearInterval(ticker);
    clearTimeout(negotiationTimeout);
  });
  if (!fallback) {
    negotiationTimeout = setTimeout(switchToJPEG, 15000);
    encoder(browser, {width,height,fps}).then(result => {
      if (fallback || ws.readyState !== 1) return result.close();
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
