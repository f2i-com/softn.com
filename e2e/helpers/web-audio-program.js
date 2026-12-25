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
