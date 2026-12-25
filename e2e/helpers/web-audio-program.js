/**
 * One program run twice: in the browser itself, and in SoftN. Each check gives a line, and
 * both must give the same (web-audio.spec.ts). A sound is compared by its loudness and by a few
 * of its samples, rendered and not played.
 */
const results = {};
const checks = [];
const check = (name, fn) => checks.push([name, fn]);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (x) => Math.round(x * 1000) / 1000;
const sound = (buffer) => Array.from({ length: buffer.numberOfChannels }, (_, ch) => {
  const data = buffer.getChannelData(ch);
  let sum = 0;
  for (const one of data) sum += one * one;
  return [Math.sqrt(sum / data.length), data[100], data[Math.floor(data.length / 2)], data[data.length - 7]].map(round).join();
}).join(' ');
const refused = (fn) => { try { fn(); return 'fine'; } catch (error) { return error.name; } };
const offline = (channels, length, rate = 48000) => new OfflineAudioContext(channels, length, rate);
/** A sine of a second or so, as the bytes of a sound file. */
const wav = (seconds, rate = 44100) => {
  const n = Math.round(rate * seconds), view = new DataView(new ArrayBuffer(44 + n * 2));
  const text = (at, words) => [...words].forEach((one, i) => view.setUint8(at + i, one.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) view.setInt16(44 + i * 2, Math.sin(i / 9) * 20000, true);
  return view.buffer;
};

check('what a node says of itself', () => {
  const c = offline(1, 128), g = c.createGain();
  return [g instanceof GainNode, g instanceof AudioNode, g instanceof EventTarget, g.connect(c.destination) === c.destination, g.context === c, g.numberOfInputs, g.channelCount, g.channelCountMode, String(g), c.destination.numberOfOutputs, c.state].join();
});
// The build shortens names in its own code: an app reads the ones it knows.
check('what things are called', () => {
  const c = offline(1, 128);
  return document.createElement('audio').constructor.name.endsWith('Element') + [c, c.createGain(), c.createGain().gain, c.createBuffer(1, 1, 48000), new Blob([]), new URL('https://a.example/'), new Event('x'), new Headers()].map((one) => one.constructor.name).join();
});
check('an envelope', async () => {
  const c = offline(2, 24000), o = new OscillatorNode(c, { type: 'sawtooth', frequency: 110 }), g = c.createGain();
  g.gain.setValueAtTime(0, 0); g.gain.linearRampToValueAtTime(1, 0.1); g.gain.exponentialRampToValueAtTime(0.01, 0.4);
  o.connect(g).connect(c.destination); o.start(0.01); o.stop(0.45);
  return sound(await c.startRendering());
});
check('a value that nears another, and a curve', async () => {
  const c = offline(2, 9600), a = c.createConstantSource(), b = c.createConstantSource(), m = c.createChannelMerger(2);
  a.offset.setTargetAtTime(0, 0.05, 0.02); b.offset.setValueCurveAtTime(new Float32Array([0, 1, 0.25, 0.5]), 0.02, 0.1);
  a.connect(m, 0, 0); b.connect(m, 0, 1); m.connect(c.destination); a.start(); b.start();
  return sound(await c.startRendering());
});
check('samples of its own through a filter', async () => {
  const c = offline(2, 9600), b = c.createBuffer(2, 4800, 48000), s = c.createBufferSource(), f = c.createBiquadFilter();
  for (let ch = 0; ch < 2; ch++) { const data = b.getChannelData(ch); for (let i = 0; i < data.length; i++) data[i] = Math.sin(i * i * 0.001 * (ch + 1)); }
  s.buffer = b; s.loop = true; s.playbackRate.value = 1.5; f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 3;
  s.connect(f).connect(c.destination); s.start(0, 0.01);
  return sound(await c.startRendering()) + s.buffer.duration;
});
check('delay, panner, shaper, compressor', async () => {
  const c = offline(2, 9600), o = c.createOscillator(), d = c.createDelay(0.5), p = c.createStereoPanner(), k = c.createDynamicsCompressor(), w = c.createWaveShaper();
  o.type = 'square'; d.delayTime.value = 0.03; p.pan.value = -0.4; k.threshold.value = -40; w.curve = new Float32Array([-1, -0.2, 0, 0.2, 1]);
  o.connect(w); w.connect(d); d.connect(p); o.connect(p); p.connect(k); k.connect(c.destination); o.start();
  return sound(await c.startRendering());
});
check('a room, and a place in it', async () => {
  const c = offline(2, 9600), b = c.createBuffer(1, 1200, 48000), v = c.createConvolver(), o = c.createOscillator(), p = c.createPanner();
  b.copyToChannel(Float32Array.from({ length: 1200 }, (_, i) => Math.exp(-i / 200) * Math.cos(i)), 0);
  v.buffer = b; p.setPosition(-5, 0, 1); c.listener.setOrientation(1, 0, 0, 0, 1, 0);
  o.connect(v); v.connect(p); p.connect(c.destination); o.start();
  return sound(await c.startRendering());
});
check('one tone that moves another, and one of its own shape', async () => {
  const c = offline(1, 9600), o = c.createOscillator(), m = c.createOscillator(), g = c.createGain();
  m.setPeriodicWave(c.createPeriodicWave(new Float32Array([0, 0.5, 0.2]), new Float32Array([0, 0.1, 0.7])));
  m.frequency.value = 5; g.gain.value = 80; m.connect(g); g.connect(o.frequency); o.connect(c.destination); o.start(); m.start();
  return sound(await c.startRendering()) + m.type;
});
check('what a filter does to a tone', () => ['lowpass', 'highpass', 'bandpass', 'lowshelf', 'highshelf', 'peaking', 'allpass'].map((type) => {
  const f = offline(1, 128).createBiquadFilter(), sizes = new Float32Array(3), turns = new Float32Array(3);
  f.type = type; f.frequency.value = 1200; f.Q.value = 2; f.gain.value = 6;
  f.getFrequencyResponse(new Float32Array([100, 1000, 9000]), sizes, turns);
  return [...sizes, ...turns].map(round).join();
}).join(' '));
check('disconnect', async () => {
  const c = offline(1, 1000), a = c.createConstantSource(), b = c.createConstantSource(), g = c.createGain();
  a.connect(g); b.connect(g); g.connect(c.destination); a.connect(c.destination); a.disconnect(g); b.offset.value = 0.25; a.start(); b.start();
  return sound(await c.startRendering());
});
check('what it says no to', () => {
  const c = offline(1, 128), o = c.createOscillator(), b = c.createBufferSource(), gain = () => c.createGain().gain;
  return [
    () => o.stop(), () => { o.start(); o.start(); }, () => c.createOscillator().start(-1), () => c.createGain().connect(offline(1, 128).destination),
    () => gain().exponentialRampToValueAtTime(0, 1), () => { gain().value = NaN; }, () => gain().setValueAtTime(1, -1), () => gain().setTargetAtTime(1, 0),
    () => c.createBuffer(1, 0, 48000), () => { b.buffer = c.createBuffer(1, 1, 48000); b.buffer = c.createBuffer(1, 1, 48000); },
    () => c.createGain().connect({}), () => new GainNode(), () => c.createGain().connect(c.destination, 3), () => { c.createAnalyser().fftSize = 100; }, () => new AudioNode(), () => { o.type = 'custom'; },
  ].map(refused).join();
});
check('a sound file', async () => {
  const c = offline(1, 128, 44100);
  let called = 0;
  const buffer = await c.decodeAudioData(wav(0.1), () => { called++; });
  return [sound(buffer), buffer.length, buffer.numberOfChannels, called].join();
});
check('one that is none', () => offline(1, 128).decodeAudioData(new ArrayBuffer(40)).then(() => 'read', (error) => error.name + (error instanceof DOMException)));
// What plays now is not the same twice: whether it is as it should be.
check('a context that runs, waits and is closed', async () => {
  const c = new AudioContext(), o = c.createOscillator(), g = c.createGain();
  await c.resume();
  const from = c.currentTime;
  g.gain.value = 0.001; o.connect(g).connect(c.destination);
  const ended = new Promise((resolve) => { o.onended = (event) => resolve(event.type + (event.target === o)); });
  o.start(); o.stop(c.currentTime + 0.3);
  const seen = [await ended, c.currentTime > from];
  await c.suspend(); seen.push(c.state); const held = c.currentTime; await wait(100); seen.push(c.currentTime === held);
  await c.resume(); seen.push(c.state); await c.close(); seen.push(c.state, await c.resume().catch((error) => error.name));
  return seen.join();
});
check('what is heard at a point, and blocks a script fills', async () => {
  const c = new AudioContext(), a = c.createAnalyser(), p = c.createScriptProcessor(1024, 0, 1), data = new Float32Array(2048);
  await c.resume();
  p.onaudioprocess = (event) => event.outputBuffer.getChannelData(0).fill(0.5);
  p.connect(a); a.connect(c.createGain()).connect(c.destination);
  let heard = 0;
  for (let i = 0; i < 60 && heard < 5; i++) { await wait(50); a.getFloatTimeDomainData(data); if (data[1000] === 0.5) heard++; }
  p.disconnect(); await c.close();
  return heard;
});
check('what is taken back, set now, and filled late', async () => {
  const c = new AudioContext(), gains = Array.from({ length: 4 }, () => c.createGain()), [p, q, r, s] = gains.map((one) => one.gain);
  await c.resume();
  for (const one of gains) { const k = c.createConstantSource(); k.connect(one).connect(c.createGain()).connect(c.destination); k.start(); }
  const from = c.currentTime;
  for (const one of [p, q]) { one.setValueAtTime(0, from); one.linearRampToValueAtTime(1, from + 0.8); }
  // A ramp with nothing before it goes from where it is when it is asked for.
  s.linearRampToValueAtTime(0, from + 0.8);
  r.setValueAtTime(0.75, c.currentTime); r.value = 0.25;
  await wait(400);
  const near = (x) => x > 0.2 && x < 0.85, seen = [near(p.value), near(s.value), r.value];
  p.cancelScheduledValues(c.currentTime); p.setValueAtTime(p.value, c.currentTime); p.linearRampToValueAtTime(0, c.currentTime + 4);
  q.cancelScheduledValues(0);
  seen.push(near(p.value), near(q.value));
  await wait(300);
  seen.push(near(p.value), near(q.value));
  await c.close();
  const o = offline(1, 1000), late = o.createBuffer(1, 1000, 48000), src = o.createBufferSource();
  src.buffer = late; late.getChannelData(0).fill(0.5); src.connect(o.destination); src.start();
  return seen.join() + sound(await o.startRendering());
});
check('contexts closed twice, and many of them', async () => {
  const all = Array.from({ length: 5 }, () => new AudioContext()), name = (promise) => promise.then(() => 'done', (error) => error.name);
  const said = await Promise.all(all.flatMap((c) => [name(c.close()), name(c.close()), name(c.resume())]));
  const c = new AudioContext();
  await c.resume();
  const seen = [...new Set(said.filter((_, at) => at % 3 > 0)), said[0], c.state];
  await c.close();
  return seen.join();
});
check('new Audio(), as a library that plays sound uses it', async () => {
  const el = new Audio(), log = [];
  el.src = URL.createObjectURL(new Blob([wav(0.5)], { type: 'audio/wav' }));
  const there = new Promise((resolve) => el.addEventListener('canplaythrough', resolve, { once: true }));
  el.preload = 'auto'; el.load(); await there;
  log.push(el instanceof HTMLAudioElement, el instanceof Audio, el.canPlayType('audio/wav') !== '', el.canPlayType('audio/nothing'), el.duration, el.paused, typeof el.oncanplaythrough);
  el.currentTime = 0.2; el.volume = 0.1;
  const over = new Promise((resolve) => el.addEventListener('ended', resolve, { once: true }));
  await el.play(); log.push(el.paused, el.currentTime >= 0.19); await over; log.push(el.ended, el.volume);
  return log.join();
});
check('a sound that is only given something to play', async () => {
  const address = URL.createObjectURL(new Blob([wav(0.4)], { type: 'audio/wav' }));
  const there = (give) => new Promise((resolve) => { const el = new Audio(); el.oncanplaythrough = () => resolve([el.duration, el.paused, el.readyState]); give(el); });
  const all = [await there((el) => { el.src = address; }), await there((el) => el.setAttribute('src', address)), await there((el) => { const s = document.createElement('source'); s.src = address; el.appendChild(s); })];
  // As many as a game plays in a while: a browser gives a page only so many players.
  const short = URL.createObjectURL(new Blob([wav(0.01)], { type: 'audio/wav' }));
  let played = 0;
  for (let i = 0; i < 60; i++) await Promise.all(Array.from({ length: 5 }, async () => { const el = new Audio(short); el.volume = 0; const over = new Promise((resolve) => { el.onended = resolve; }); await el.play(); await over; played++; }));
  return [...all, played].join();
});
check('suspended and at once resumed, and a tremolo for more notes than there are at a time', async () => {
  const c = new AudioContext();
  await c.resume(); void c.suspend(); await c.resume(); await wait(200);
  const log = [c.state]; await c.close();
  const o = new OfflineAudioContext(1, 48000, 48000), shake = o.createConstantSource(), depth = o.createGain();
  depth.gain.value = 0.25; shake.connect(depth); shake.start();
  for (let i = 0; i < 100; i++) { const note = o.createConstantSource(), g = o.createGain(); g.gain.value = 0; depth.connect(g.gain); note.connect(g).connect(o.destination); note.start(i / 100); note.stop((i + 1) / 100); }
  const data = (await o.startRendering()).getChannelData(0);
  return [...log, ...[0.105, 0.505, 0.995].map((at) => round(data[Math.round(at * 48000)]))].join();
});
check('the parts of a link, set', () => {
  const a = document.createElement('a');
  a.href = 'https://a.example/x y/b.mp3?q=1#top';
  a.pathname = (a.pathname + a.hash).split('/').map(encodeURIComponent).join('/');
  a.hash = ''; a.search = '?z'; a.port = '81';
  return a.href;
});
check('an element that is moved plays on, one that nobody keeps too', async () => {
  const box = document.createElement('div'), address = URL.createObjectURL(new Blob([wav(3)], { type: 'audio/wav' }));
  document.body.insertAdjacentHTML('beforeend', '<div id="from"><audio id="moved" loop></audio></div>');
  const el = document.getElementById('moved'), log = [];
  el.src = address; el.volume = 0.1; el.addEventListener('emptied', () => log.push('emptied'));
  await el.play(); await wait(200);
  const c = new AudioContext(), a = c.createAnalyser(), data = new Float32Array(2048);
  await c.resume();
  (() => { const kept = new Audio(address), g = c.createGain(); g.gain.value = 0.5; c.createMediaElementSource(kept).connect(g).connect(a).connect(c.destination); void kept.play(); })();
  for (let i = 0; i < 30; i++) { await wait(20); log.length < 1000 && Array.from({ length: 2000 }, () => ({ i })); }
  let top = 0;
  for (let i = 0; i < 40 && top < 0.25; i++) { await wait(20); a.getFloatTimeDomainData(data); top = Math.max(top, ...data); }
  document.body.append(box); const { currentTime } = el;
  const seen = [Math.round(top * 10) / 10, currentTime > 0.1, el.paused];
  el.pause(); await c.close();
  return [...seen, ...log].join();
});
check('elements, by themselves and through a context', async () => {
  const c = new AudioContext(), address = URL.createObjectURL(new Blob([wav(1)], { type: 'audio/wav' })), data = new Float32Array(2048);
  await c.resume();
  const loudest = async (el) => {
    const a = c.createAnalyser();
    c.createMediaElementSource(el).connect(a).connect(c.destination);
    await el.play();
    let top = 0;
    for (let i = 0; i < 40 && top < 0.55; i++) { await wait(20); a.getFloatTimeDomainData(data); top = Math.max(top, ...data); }
    return Math.round(top * 10) / 10;
  };
  const apart = document.createElement('audio'), shown = document.createElement('audio'), log = [];
  apart.src = address; shown.src = URL.createObjectURL(new Blob([wav(0.2)], { type: 'audio/wav' })); document.body.append(shown);
  const seen = [await loudest(new Audio(address)), await loudest(apart)];
  apart.pause(); seen.push(apart.paused, apart.ended, round(apart.duration));
  for (const type of ['play', 'playing', 'pause']) shown.addEventListener(type, () => log.push(type));
  const over = new Promise((resolve) => { shown.onended = () => resolve('ended'); });
  shown.volume = 0.5; await shown.play(); seen.push(shown.paused, await over, log.join('+'), shown.paused, shown.ended, shown.volume);
  await c.close();
  return seen.join();
});

const run = async () => {
  for (const [name, fn] of checks) {
    try { results[name] = String(await Promise.race([fn(), wait(15000).then(() => 'not finished')])); } catch (error) { results[name] = `${error.name}: ${error.message}`; }
  }
  document.getElementById('answers').textContent = JSON.stringify(results);
};
