/**
 * Scalar definitions shared by every backend. The WASM, WGSL and GLSL kernels
 * implement these same formulas; this file is their JavaScript statement.
 *
 * erf has no native implementation in JavaScript, WGSL, GLSL ES or freestanding
 * C, so GELU is defined with one approximation everywhere: an odd Taylor series
 * (seven terms) for |z| < 0.5, and Numerical Recipes' erfc Chebyshev fit
 * (fractional error < 1.2e-7) above it. GELU is the exact-erf form
 * x*cdf(x) = 0.5*x*(1 + erf(x/sqrt(2))), not the tanh approximation. cdf takes its lower
 * tail from erfc directly, so tiny negative-side values keep their precision
 * instead of cancelling in 1 + erf.
 */
function erfSeries(z) { // odd series, |z| < 0.5
  const t = z * z;
  return z * (1.1283791670955126 + t * (-0.37612638903183754 + t * (0.11283791670955126 + t * (-0.026866170645131252 +
    t * (0.005223977625442188 + t * (-0.0008548327023450852 + t * 0.00012055332981789664))))));
}
function erfcFit(a) { // a >= 0.5
  const t = 1 / (1 + 0.5 * a);
  return t * Math.exp(-a * a - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 +
    t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
}
export function erf(x) {
  const a = Math.abs(x);
  if (a < 0.5) return erfSeries(x);
  const r = a >= 10 ? 1 : 1 - erfcFit(a);
  return x < 0 ? -r : x > 0 ? r : x;
}
/** Standard normal CDF: 0.5*(1 + erf(x/sqrt(2))). */
export function cdf(x) {
  const z = x * Math.SQRT1_2;
  if (Math.abs(z) < 0.5) return 0.5 + 0.5 * erfSeries(z);
  if (z >= 10) return 1;
  if (z <= -10) return 0;
  const c = 0.5 * erfcFit(Math.abs(z));
  return z > 0 ? 1 - c : c;
}
export const gelu = x => x * cdf(x);
/** d/dx gelu(x) = cdf(x) + x * pdf(x), pdf being the standard normal density. */
export const geluGrad = x => cdf(x) + x * 0.3989422804014327 * Math.exp(-0.5 * x * x);
/** Overflow-free logistic function. */
export const sigmoid = x => x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x));
/** ReLU keeps NaN, so a diverged value reaches the finite-readback check on every backend. */
export const relu = x => (x > 0 || x !== x) ? x : 0;

/**
 * The int16 quantisation `matmul_fixed` is defined by, stated once.
 *
 * Reads `k` floats from `src` at `at`, writes their int16 quants to `dst` at
 * `to`, and returns the float32 scale that turns a quant back into a value.
 * Every backend mirrors this line for line, because bit-identical results
 * depend on the quantisation and not on the accumulation -- integer addition
 * is associative, so once two backends agree on the quants they cannot
 * disagree on the sum.
 *
 * Three details carry that agreement:
 *
 *  - `floor(x + 0.5)`, not a rounding intrinsic. JavaScript's `Math.round`
 *    rounds a half away from zero and WGSL's `round` rounds it to even; those
 *    disagree on exactly the values a quantiser lands on most often. `floor`
 *    means the same thing in all four languages. The `+ 0.5` is exact here in
 *    float32 -- the operand is under 2^15 and float32 is exact to 2^24 -- so
 *    it makes no difference whether a backend adds in float32 or in double.
 *  - one division by the scale, correctly rounded. (GLSL ES allows 2 ULP on a
 *    divide, which is the one hazard in porting this to WebGL2; see
 *    docs/FIXED-POINT.md.)
 *  - a max taken with `>`, which skips a NaN in every language rather than
 *    propagating it in some and not others.
 *
 * 32767 and not 32768: the range is symmetric, so negating a tensor negates
 * its quants exactly, and no quant is the one value whose negation overflows.
 */
export const FIXED_QMAX = 32767;
export function quantizeRow(src, at, k, dst, to) {
  let mx = 0;
  for (let j = 0; j < k; j++) {
    const v = src[at + j] < 0 ? -src[at + j] : src[at + j];
    if (v > mx) mx = v;
  }
  // An all-zero row has no scale to derive. Its quants are zero and so is its
  // contribution, and returning zero here keeps that true without a branch at
  // the point of use -- a zero scale multiplies a zero accumulator.
  if (!(mx > 0)) { dst.fill(0, to, to + k); return 0; }
  const s = Math.fround(mx / FIXED_QMAX);
  for (let j = 0; j < k; j++) {
    const t = Math.floor(Math.fround(Math.fround(src[at + j] / s) + 0.5));
    // The clamp cannot trigger on finite data -- the largest magnitude in the
    // row is what set the scale -- but it is what makes the accumulator an
    // integer under every input, including the non-finite ones a divergent
    // graph can produce. A NaN is past neither bound and lands on the low one.
    dst[to + j] = t >= -FIXED_QMAX ? (t <= FIXED_QMAX ? t : FIXED_QMAX) : -FIXED_QMAX;
  }
  return s;
}

/**
 * `next_token`: one token from a row of logits, as a language model's host
 * would choose it. `settings`: temperature, top-k (1 to 256), top-p, repetition
 * penalty, and a draw from [0, 1). In that order of work: the tokens in
 * `recent` (values that are no token are empty places) have a positive logit
 * divided by the penalty and any other multiplied by it; the top-k highest are
 * kept, the lower id first among equals; of those, the fewest whose probability
 * reaches top-p; and the draw picks among what is left by softmax at the
 * temperature. A temperature of 0 takes the highest. -1 when a logit is not
 * finite.
 */
export function nextToken(logits, recent, [temperature, topK, topP, penalty, draw]) {
  for (let i = 0; i < logits.length; i++) if (!Number.isFinite(logits[i])) return -1;
  let scores = logits;
  if (penalty !== 1) {
    scores = Float32Array.from(logits);
    for (const id of new Set(recent)) if (Number.isInteger(id) && id >= 0 && id < scores.length) scores[id] = scores[id] > 0 ? scores[id] / penalty : scores[id] * penalty;
  }
  const count = temperature === 0 ? 1 : Math.max(1, Math.min(topK, 256, scores.length)), kept = [];
  for (let i = 0; i < scores.length; i++) {
    if (kept.length === count && scores[i] <= scores[kept[count - 1]]) continue;
    let at = kept.length;
    while (at > 0 && scores[kept[at - 1]] < scores[i]) at--;
    kept.splice(at, 0, i);
    if (kept.length > count) kept.pop();
  }
  if (count === 1) return kept[0];
  const best = scores[kept[0]];
  if (topP < 1) {
    const plain = kept.map(i => Math.exp(scores[i] - best)), total = plain.reduce((a, b) => a + b, 0);
    let sum = 0, n = 0;
    while (n < kept.length && (n === 0 || sum < topP * total)) sum += plain[n++];
    kept.length = n;
  }
  const weights = kept.map(i => Math.exp((scores[i] - best) / temperature));
  let pick = draw * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < kept.length; i++) { pick -= weights[i]; if (pick < 0) return kept[i]; }
  return kept[kept.length - 1];
}
