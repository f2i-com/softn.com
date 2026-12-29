import {check, integer} from './common.mjs';

export function seededRandom(seed = 1) {
  integer(seed, 0, 0xffffffff, 'Sampling seed'); let state = seed >>> 0;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
}
/** That a sampler's settings are ones it can follow. */
export function checkSampling({temperature = 0, topK = 0, topP = 1, repetitionPenalty = 1}) {
  check(Number.isFinite(temperature) && temperature >= 0 && temperature <= 100, 'SAMPLING', 'Invalid temperature');
  check(Number.isFinite(topP) && topP > 0 && topP <= 1, 'SAMPLING', 'top-p is above zero and at most one');
  check(Number.isFinite(repetitionPenalty) && repetitionPenalty >= 1 && repetitionPenalty <= 4,
    'SAMPLING', 'A repetition penalty is between one and four');
  integer(topK, 0, 2 ** 31, 'topK');
}
/**
 * One token from a row of logits.
 *
 * Four controls, applied in the order llama.cpp applies them, because the order
 * changes the answer: a repetition penalty, then top-k, then top-p, then
 * temperature. Every default is inert -- no penalty, no truncation, greedy --
 * so a caller that asks for nothing gets the most likely token, which is what
 * an oracle comparison wants.
 *
 * `recent` is the token ids to penalise, usually the tail of what has been
 * produced so far. The penalty is the CTRL form: divide a positive logit,
 * multiply a negative one, so a token already used has to be *more* likely
 * than before to be chosen again. It applies to greedy decoding too, which is
 * the case that needs it most -- taking the most likely token every time is
 * exactly how a small model ends up saying "yes, again, again, again".
 */
export function sampleLogits(logits, {temperature = 0, topK = 0, topP = 1,
    repetitionPenalty = 1, recent = null, random = Math.random} = {}) {
  check(logits.length > 0, 'SHAPE', 'Empty logits');
  checkSampling({temperature, topK, topP, repetitionPenalty});
  integer(topK, 0, logits.length, 'topK');
  let best = 0;
  for (let i = 0; i < logits.length; i++) {
    const value = logits[i];
    if (!Number.isFinite(value)) check(false, 'NUMBER', 'Non-finite logits');
    if (value > logits[best]) best = i;
  }

  // Penalise what has already been said. The caller's array is never touched.
  let scores = logits;
  if (repetitionPenalty !== 1 && recent && recent.length) {
    scores = Float32Array.from(logits);
    const seen = new Set();
    for (const id of recent) {
      integer(id, 0, logits.length - 1, 'Recent token id');
      if (seen.has(id)) continue;
      seen.add(id);
      scores[id] = scores[id] > 0 ? scores[id] / repetitionPenalty : scores[id] * repetitionPenalty;
    }
    best = 0;
    for (let i = 1; i < scores.length; i++) if (scores[i] > scores[best]) best = i;
  }
  if (temperature === 0) return best;

  // Neither cut sorts the vocabulary: that is 152 thousand entries for the
  // few dozen that are kept.
  let indices = topK > 0 && topK < scores.length ? highest(scores, topK) : Int32Array.from(scores, (_, i) => i);

  if (topP < 1) {
    // The smallest set of most likely tokens whose probability reaches topP.
    // Sorted here even when top-k did not, because a prefix of an unsorted
    // list is not a nucleus. Measured before temperature, which comes last:
    // a nucleus taken from the tempered distribution would shrink as the
    // temperature fell, and that is a different sampler.
    const plain = Float64Array.from(indices, i => Math.exp(scores[i] - scores[best]));
    const total = plain.reduce((a, b) => a + b, 0);
    // In order, but only among those above a cut that falls until enough are.
    let kept, cumulative, cut = 2 ** -10;
    do {
      const order = [];
      for (let at = 0; at < plain.length; at++) if (plain[at] >= cut) order.push(at);
      order.sort((a, b) => plain[b] - plain[a] || indices[a] - indices[b]);
      kept = []; cumulative = 0;
      for (const at of order) {
        kept.push(indices[at]);
        cumulative += plain[at] / total;
        if (cumulative >= topP) break;
      }
      cut = cut > 2 ** -40 ? cut / 1024 : 0;
    } while (cumulative < topP && kept.length < plain.length);
    indices = kept;
  }

  // Subtract before dividing: even a tiny positive temperature cannot overflow
  // the maximum logit to +Infinity. Negative differences may underflow to -Inf.
  const probs = Float64Array.from(indices, i => Math.exp((scores[i] - scores[best]) / temperature));

  const sum = probs.reduce((a, b) => a + b, 0), r = random();
  check(Number.isFinite(r) && r >= 0 && r < 1, 'SAMPLING', 'Random source must return [0,1)');
  let pick = r * sum;
  for (let i = 0; i < indices.length; i++) { pick -= probs[i]; if (pick < 0) return indices[i]; }
  return indices[indices.length - 1];
}

/** The `count` highest of `scores`, highest first and the lower id first among
 * equals: a heap with the last of them at its root, which most ids never enter. */
function highest(scores, count) {
  const heap = new Int32Array(count), after = (a, b) => scores[a] < scores[b] || (scores[a] === scores[b] && a > b);
  const sink = id => {
    let at = 0;
    for (;;) {
      let child = 2 * at + 1;
      if (child >= count) break;
      if (child + 1 < count && after(heap[child + 1], heap[child])) child++;
      if (!after(heap[child], id)) break;
      heap[at] = heap[child]; at = child;
    }
    heap[at] = id;
  };
  for (let id = 0; id < count; id++) {
    let at = id;
    for (let up; at > 0 && after(id, heap[up = (at - 1) >> 1]); at = up) heap[at] = heap[up];
    heap[at] = id;
  }
  for (let id = count; id < scores.length; id++) if (after(heap[0], id)) sink(id);
  return heap.sort((a, b) => scores[b] - scores[a] || a - b);
}
