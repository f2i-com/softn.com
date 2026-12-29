/**
 * What a language model spends its time in, as WebGPU kernels of its own.
 *
 * A decode step is one row through a stack of large matrices, and the general
 * kernels are built for the opposite shape: a 16x16 tile computes one useful
 * row in sixteen, a row's norm or softmax runs in a single invocation, and a
 * cache written "by arithmetic" (the protocol has no dynamic scatter) rewrites
 * and copies the whole cache to change one row of it. These are the same
 * operations laid out for that shape:
 *
 * - `rowKernel`: a few rows times a weight stored [N, K], as float32 or as the
 *   checkpoint's Q4_K or Q6_K blocks, decoded 64 values at a time; several
 *   products of one row side by side, or with the chain that reads them;
 * - `heads`: the norm, rotation and cache write of an attention's queries and
 *   keys in one dispatch;
 * - `rms`: RMSNorm (x / sqrt(mean(x^2) + eps) * weight) in one dispatch;
 * - `attention`: scores, scale, mask, softmax and the weighted sum of one
 *   attention in one dispatch, over only the columns the mask leaves open;
 * - `cache`: a carried cache's written rows, in place;
 * - `softmaxWide`: a long row's softmax spread over a workgroup;
 * - `tile`: a prompt's chunk of rows times a weight in its blocks;
 * - `take`: rows of a table still in its blocks (`take_rows`);
 * - `chooseToken`: the next token, chosen where the logits are (`next_token`).
 *
 * The graph is unchanged: `llmGroups` recognises these where a plan spells
 * them out in the protocol's own operations, and only where nothing else reads
 * the values in between.
 *
 * Their sums are not the one-at-a-time sums of the general kernels: a row is
 * summed in a fixed partition (which invocation adds which values never
 * depends on the device or on how many rows are computed together), so
 * results agree with the other backends within float32 tolerance rather than
 * bit for bit. So do a quantized weight and its decoded values, where these
 * kernels run: over blocks, one or two rows are summed before a scale is
 * applied (`SUMS`), and 16 or more run in `tile`s. Between the two, and with
 * `llm = false`, both give the same bits.
 */

/** Teams of invocations in a row kernel's workgroup, each with outputs of its own. */
const TEAMS = 2;
/**
 * Outputs an invocation works on side by side: four of a single product over
 * Q4_K. Of two products at once, or of a format that takes more to decode, four
 * are too much to hold (Qwen3 0.6B's gate and up, a step's 28: 229 us against 162).
 */
const colsFor = (formats, rows = 1) => rows === 1 && formats.length === 1 && formats[0] === 'q4_k' ? 4 : 2;
/**
 * The invocations that share an output's sum over K values: from 16 to 64, no
 * more than there are units of 64 to deal out, and as many as give a product
 * of N outputs about `BUSY` of them. More than fill the device only add up more
 * parts: 9728 outputs over 2560 values of Q4_K took 31 us on an RTX 5090 with
 * 48 of them to an output, and take 12 with 16.
 */
const BUSY = 40960;
const shareFor = (k, n) => Math.min(64, Math.max(16, Math.ceil(k / 1024) * 16), 16 * Math.max(1, Math.round(BUSY / n / 16)));
/** Workgroups for `n` outputs of a row kernel over `formats`. */
const groupsFor = (n, formats, rows) => Math.ceil(n / (TEAMS * colsFor(formats, rows)));
/** The same laid out within a device's limit, or null. */
export function rowGroups(n, formats, rows, limit) {
  const across = groupsFor(n, formats, rows), x = Math.min(across, limit), y = Math.ceil(across / x);
  return y > limit ? null : [x, y, 1];
}
const range = n => [...Array(n).keys()];
const sum4 = v => `((${v}.x + ${v}.y) + (${v}.z + ${v}.w))`;

/**
 * The 64 values of a weight row's unit `u`, by format: `head` reads what the
 * unit shares, then value vec4 `i` (0 to 7) of its first and second 32.
 * The decoders are src/quant.mjs's arithmetic exactly, two roundings a value.
 */
const UNITS = {
  f32: {
    type: 'vec4<f32>', fns: '',
    head: 'let at = (col * K + u * 64u) / 4u;',
    first: i => `B[at + ${i}]`, second: i => `B[at + 8u + ${i}]`,
  },
  // The same float32 weight stored [K, N]: four values of k, a row apart.
  plain: {
    type: 'f32', fns: 'fn four(at: u32, N: u32) -> vec4<f32> { return vec4<f32>(B[at], B[at + N], B[at + 2u * N], B[at + 3u * N]); }',
    head: 'let at = u * 64u * N + col;',
    first: i => `four(at + 4u * ${i} * N, N)`, second: i => `four(at + (32u + 4u * ${i}) * N, N)`,
  },
  q4_k: {
    type: 'u32',
    // The scales and minimums of sub-blocks 2p and 2p + 1, from the 12 bytes
    // they are packed in: (scale, scale, minimum, minimum). Their two bytes
    // are found by one shift of 0 or 16 and split by constant ones: with a
    // computed shift per sub-block, Direct3D's FXC misreads the fourth byte.
    fns: `const BYTES = vec4<u32>(0u, 8u, 16u, 24u);
fn scale_min(p: u32, a: u32, b: u32, c: u32) -> vec4<f32> {
  let half = (p & 1u) * 16u; let bytes = vec2<u32>(0u, 8u);
  let x = vec2<u32>(a >> half) >> bytes; let y = vec2<u32>(b >> half) >> bytes; let z = vec2<u32>(c >> half) >> bytes;
  if (p < 2u) { return vec4<f32>(vec4<u32>(x, y) & vec4<u32>(63u)); }
  return vec4<f32>((vec4<u32>(z, z >> vec2<u32>(4u)) & vec4<u32>(15u)) | ((vec4<u32>(x, y) >> vec4<u32>(2u)) & vec4<u32>(48u)));
}`,
    head: `let base = (col * (K / 256u) + u / 4u) * 36u; let p = u % 4u;
      let d = unpack2x16float(B[base]); let a = B[base + 1u]; let b = B[base + 2u]; let c = B[base + 3u];
      let m = scale_min(p, a, b, c);
      let s0 = d.x * m.x; let n0 = d.y * m.z; let s1 = d.x * m.y; let n1 = d.y * m.w; let at = base + 4u + 8u * p;`,
    word: i => `let w = B[at + ${i}];`,
    first: () => 's0 * vec4<f32>((vec4<u32>(w) >> BYTES) & vec4<u32>(15u)) - n0',
    second: () => 's1 * vec4<f32>((vec4<u32>(w >> 4u) >> BYTES) & vec4<u32>(15u)) - n1',
  },
  q6_k: {
    type: 'u32',
    // A block is 210 bytes, so every other one starts halfway through a word.
    fns: `const BYTES = vec4<u32>(0u, 8u, 16u, 24u);
fn word(at: u32, odd: bool) -> u32 {
  if (odd) { return (B[at] >> 16u) | (B[at + 1u] << 16u); }
  return B[at];
}
fn six(low: u32, high: u32) -> vec4<f32> {
  return vec4<f32>(vec4<i32>(((vec4<u32>(low) >> BYTES) & vec4<u32>(15u)) | (((vec4<u32>(high) >> BYTES) & vec4<u32>(3u)) << vec4<u32>(4u))) - vec4<i32>(32));
}`,
    head: `let first = (col * (K / 256u) + u / 4u) * 210u; let odd = (first & 2u) != 0u; let base = first / 4u;
      let half = (u % 4u) / 2u; let p = u % 2u;
      let d = select(unpack2x16float(B[base + 52u]).x, unpack2x16float(B[base + 52u]).y, odd);
      let sw = word(base + 48u + 2u * half + p, odd);
      let sc = d * vec4<f32>((vec4<i32>(vec4<u32>(sw) << vec4<u32>(24u, 16u, 8u, 0u))) >> vec4<u32>(24u));
      let at = base + 16u * half; let hi = base + 32u + 8u * half;`,
    word: i => `let l0 = word(at + ${i}, odd) >> (4u * p); let l1 = word(at + 8u + ${i}, odd) >> (4u * p); let h = word(hi + ${i}, odd) >> (4u * p);`,
    first: i => `select(sc.x, sc.y, ${i} > 3u) * six(l0, h)`,
    second: i => `select(sc.z, sc.w, ${i} > 3u) * six(l1, h >> 2u)`,
  },
};

/**
 * The same units for a sum of products, where only the sum has to be right: a
 * scale is of 16 or 32 values and a minimum of 32, so a unit adds up x times
 * the bare quants, and x, and applies them once:
 * sum(x * (s * q - m)) = s * sum(x * q) - m * sum(x).
 *
 * And the blocks are read 16 bytes at a time. How many reads a GPU can start is
 * as much of a limit as the bytes: the two cores of an AMD Radeon in a desktop
 * processor read 13 GB/s a word at a time, which is all the kernel got from it,
 * and 30 to 45 GB/s like this. Per token of Qwen3 0.6B there, 39 ms before
 * and 24 ms with both; on an RTX 5090 Q6_K gains and Q4_K is as it was.
 *
 * `open` reads what a unit shares (names end in `t`, for the product and the
 * column); `step`, value vec4 `n` of its first and second 32 as `lo` and `hi`;
 * `folds`, after which of them the sums `f` and `g` (of `lo`, `hi`) and `x`, `y`
 * (of the row itself) are complete, and `fold`, what they come to.
 */
const BYTE = `fn bytes(v: u32) -> vec4<f32> { return vec4<f32>((vec4<u32>(v) >> vec4<u32>(0u, 8u, 16u, 24u)) & vec4<u32>(255u)); }`;
const SUMS = {
  q4_k: {
    fns: '',
    // A block is nine vec4s: what its scales are packed in, then two for each 64 values.
    open: (B, t, col, p) => `let base${t} = (${col} * (K / 256u) + block) * 9u; let e${t} = ${B}[base${t}]; let d${t} = unpack2x16float(e${t}.x);
      let m${t} = scale_min_${p}(quarter, e${t}.y, e${t}.z, e${t}.w); let q${t}_0 = ${B}[base${t} + 1u + 2u * quarter]; let q${t}_1 = ${B}[base${t} + 2u + 2u * quarter];`,
    step: (B, t, n) => `let w = q${t}_${n >> 2}.${'xyzw'[n % 4]}; let lo = bytes(w & 0x0f0f0f0fu); let hi = bytes((w >> 4u) & 0x0f0f0f0fu);`,
    folds: [7],
    fold: (t, _, f, g, x, y) => `((d${t}.x * m${t}.x) * ${f} - (d${t}.y * m${t}.z) * ${x}) + ((d${t}.x * m${t}.y) * ${g} - (d${t}.y * m${t}.w) * ${y})`,
  },
  q6_k: {
    // A block is 210 bytes: the 16 bytes that start `off` halfwords into a vec4, from it and the next.
    fns: `fn slide(a: vec4<u32>, b: vec4<u32>, off: u32) -> vec4<u32> {
  let far = (off & 4u) != 0u; let s = select(a, vec4<u32>(a.zw, b.xy), far); let r = select(b.xy, b.zw, far);
  let one = (off & 2u) != 0u; let t = select(s, vec4<u32>(s.yzw, r.x), one); let l = select(r.x, r.y, one);
  return select(t, (t >> vec4<u32>(16u)) | (vec4<u32>(t.yzw, l) << vec4<u32>(16u)), (off & 1u) != 0u);
}`,
    open: (B, t, col, p) => `let first${t} = (${col} * (K / 256u) + block) * 105u; let off${t} = first${t} & 7u; let base${t} = first${t} / 8u;
      let half${t} = quarter / 2u; let low${t} = 4u * (quarter % 2u);
      ${range(5).map(i => `let v${t}_${i} = ${B}[base${t} + 4u * half${t} + ${i}u];`).join(' ')}
      ${range(3).map(i => `let c${t}_${i} = ${B}[base${t} + 8u + 2u * half${t} + ${i}u];`).join(' ')}
      let e${t} = ${B}[base${t} + 13u]; let sw${t} = slide(${B}[base${t} + 12u], e${t}, off${t})[quarter];
      let ends${t} = unpack2x16float(e${t}[off${t} / 2u]);
      let sc${t} = select(ends${t}.x, ends${t}.y, (off${t} & 1u) != 0u) * vec4<f32>((vec4<i32>(vec4<u32>(sw${t}) << vec4<u32>(24u, 16u, 8u, 0u))) >> vec4<u32>(24u));
      ${range(4).map(i => `let q${t}_${i} = (slide(v${t}_${i}, v${t}_${i + 1}, off${t}) >> vec4<u32>(low${t})) & vec4<u32>(0x0f0f0f0fu);`).join(' ')}
      ${range(2).map(i => `let h${t}_${i} = slide(c${t}_${i}, c${t}_${i + 1}, off${t}) >> vec4<u32>(low${t});`).join(' ')}`,
    step: (B, t, n) => `let h = h${t}_${n >> 2}.${'xyzw'[n % 4]};
      let lo = bytes(q${t}_${n >> 2}.${'xyzw'[n % 4]} | ((h << 4u) & 0x30303030u)); let hi = bytes(q${t}_${(n >> 2) + 2}.${'xyzw'[n % 4]} | ((h << 2u) & 0x30303030u));`,
    folds: [3, 7],
    fold: (t, k, f, g, x, y) => `sc${t}.${'xy'[k]} * (${f} - 32.0 * ${x}) + sc${t}.${'zw'[k]} * (${g} - 32.0 * ${y})`,
  },
};
const heldAs = format => SUMS[format] ? 'vec4<u32>' : UNITS[format].type;

/** WGSL `four(row, K, k)`: values k to k + 3 (k a multiple of 4) of row `row` of a weight stored as blocks. */
export function decodeFour(format) {
  const f = UNITS[format];
  return `${f.fns}
fn four(col: u32, K: u32, k: u32) -> vec4<f32> {
  let u = k / 64u; let i = (k % 32u) / 4u;
  ${f.head}
  ${f.word('i')}
  if (k % 64u < 32u) { return ${f.first('i')}; }
  return ${f.second('i')};
}
`;
}

/** A format's names, ending in `_<p>` for product `p` and `_<p>_<c>` for what differs by column, so that several live in one kernel. */
const own = (text, p, c) => text.replace(/(?<![.\w])(B|BYTES|word|six|four|scale_min)\b/g, `$1_${p}`)
  .replace(/(?<![.\w])(base|p|d|a|b|c|m|s0|n0|s1|n1|at|first|odd|half|sw|sc|hi|w|l0|l1|h)\b/g, c === undefined ? '$1' : `$1_${p}_${c}`)
  .replace(/(?<![.\w])col\b/g, c === undefined ? 'col' : `(col + ${c}u)`);
/**
 * [rows, K] times one or more weights stored [N, K] (or `plain`, [K, N]).
 * `share` invocations share an output: the row's units of 64 values are dealt
 * to them in turn, each adds up its units' products four lanes at a time, and
 * the parts are added in order. That partition depends on K and N alone, not on
 * how the products are put together below, so all of it agrees in bits. An invocation
 * does so for `colsFor` outputs side by side: reading the row is most of the
 * work (256 bytes of it for 36 of a Q4_K weight), and they share the reads.
 *
 * - `rows`: rows of A, each with outputs of its own.
 * - `beside`: the products one next to the other in one dispatch, each with
 *   its own N: the first `d.x` workgroups compute the first, up to `d.y` the
 *   second, the rest the third (sa: their N; sb: where each starts in its
 *   output). One that is `stored` goes into a held cache, where a -0 is
 *   stored as +0 (see CACHE_ROWS).
 * - `chain`: the elementwise chain that is all that reads the products,
 *   computed where each output is: `epilogue`, its statements at element `i`,
 *   read product `p` as `mmv<p>`; `extras` and `outputs` name its bindings,
 *   and `fns` is what it calls, `opaque` among it.
 *
 * A unit's loads are written out rather than looped over, so that they are
 * under way together. Per decode step of Qwen3 0.6B on an RTX 5090, all row
 * products: 1.24 ms an output at a time in a loop, 0.94 ms like this.
 */
function rowKernel({formats, share, stored = [], rows = 1, beside = false, chain = null}) {
  const COLS = colsFor(formats, rows), OUTPUTS = COLS * TEAMS;
  const all = range(formats.length), R = range(rows), C = range(COLS), size = share * TEAMS, slots = beside ? [0] : all;
  const type = {1: 'f32', 2: 'vec2<f32>', 4: 'vec4<f32>'}[COLS], lane = (v, c) => COLS === 1 ? v : `${v}.${'xyzw'[c]}`;
  /** One unit of each of `products` ([product, slot]), from one reading of the row. */
  const unit = products => {
    const kinds = [...new Set(products.map(([p]) => formats[p]).filter(f => SUMS[f]))], t = (p, c) => `_${p}_${c}`;
    return `${kinds.length ? 'let block = u / 4u; let quarter = u % 4u;' : ''}
      ${kinds.map(f => R.map(m => `var x${f}_${m} = vec4<f32>(0.0); var y${f}_${m} = vec4<f32>(0.0);`).join(' ')).join(' ')}
      ${products.map(([p]) => C.map(c => SUMS[formats[p]] ? `${SUMS[formats[p]].open(`B_${p}`, t(p, c), `(col + ${c}u)`, p)}
      ${R.map(m => `var f${t(p, c)}_${m} = vec4<f32>(0.0); var g${t(p, c)}_${m} = vec4<f32>(0.0);`).join(' ')}` : own(UNITS[formats[p]].head, p, c)).join('\n      ')).join('\n      ')}
      ${range(8).map(n => `{
        ${R.map(m => `let at_${m} = (${m}u * K + u * 64u) / 4u + ${n}u; let a0_${m} = A[at_${m}]; let a1_${m} = A[at_${m} + 8u];`).join(' ')}
        ${kinds.map(f => R.map(m => `x${f}_${m} = x${f}_${m} + a0_${m}; y${f}_${m} = y${f}_${m} + a1_${m};`).join(' ')).join(' ')}
        ${products.map(([p, s]) => C.map(c => {
          const sums = SUMS[formats[p]], f = UNITS[formats[p]];
          if (sums) return `{ ${sums.step(`B_${p}`, t(p, c), n)} ${R.map(m => `f${t(p, c)}_${m} = f${t(p, c)}_${m} + a0_${m} * lo; g${t(p, c)}_${m} = g${t(p, c)}_${m} + a1_${m} * hi;`).join(' ')} }`;
          return ['first', 'second'].map((half, h) => `{ let v = ${own(f[half](`${n}u`), p, c)}; ${R.map(m => `t${s}_${m}_${c} = t${s}_${m}_${c} + a${h}_${m} * v;`).join(' ')} }`).join(' ');
        }).join('\n        ')).join('\n        ')}
        ${products.map(([p, s]) => { const sums = SUMS[formats[p]], k = sums?.folds.indexOf(n) ?? -1; return k < 0 ? '' : C.map(c => R.map(m =>
          `t${s}_${m}_${c} = t${s}_${m}_${c} + (${sums.fold(t(p, c), k, `f${t(p, c)}_${m}`, `g${t(p, c)}_${m}`, `x${formats[p]}_${m}`, `y${formats[p]}_${m}`)});${n < 7 ? ` f${t(p, c)}_${m} = vec4<f32>(0.0); g${t(p, c)}_${m} = vec4<f32>(0.0);` : ''}`).join(' ')).join(' '); }).join('\n        ')}
        ${kinds.map(f => SUMS[f].folds.includes(n) && n < 7 ? R.map(m => `x${f}_${m} = vec4<f32>(0.0); y${f}_${m} = vec4<f32>(0.0);`).join(' ') : '').join(' ')}
      }`).join(' ')}`;
  };
  const units = body => `for (var u = li % ${share}u; u < units; u = u + ${share}u) {
      ${body}
    }`;
  const start = (slot, m) => `${(slot * rows) * size}u + ${m} * ${size}u + li - ${m}`;
  const write = chain ? C.map(c => `if (col + ${c}u < N) { let i = col + ${c}u; ${all.map(p => `let mmv${p} = opaque(${lane(`s${p}`, c)});`).join(' ')}
      ${chain.epilogue.join('\n      ')}
    }`) : beside ? all.map(p => `if (which == ${p}u) { ${C.map(c => `if (col + ${c}u < N) { let v = ${lane('s0', c)}; O${p}[P.sb[${p}] + col + ${c}u] = ${stored[p] ? 'select(v, 0.0, v == 0.0)' : 'v'}; }`).join(' ')} }`)
    : C.map(c => `if (col + ${c}u < N) { O0[m * N + col + ${c}u] = ${lane('s0', c)}; }`);
  return [['A:vec4<f32>', ...all.map(p => `B_${p}:${heldAs(formats[p])}`), ...(chain?.extras ?? [])], `${chain?.fns ?? ''}
${all.map(p => formats[p] === 'q6_k' ? '' : own(UNITS[formats[p]].fns, p)).join('\n')}
${formats.some(f => SUMS[f]) ? BYTE : ''}
${[...new Set(formats)].map(f => SUMS[f]?.fns ?? '').join('\n')}
var<workgroup> part: array<${type}, ${size * slots.length * rows}>;
@compute @workgroup_size(${size})
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let K = P.g.y; let units = K / 64u; var g = wg.x + wg.y * nwg.x;
  ${beside ? `var which = 0u; ${all.slice(1).map(p => `if (g >= P.d[${p - 1}]) { which = ${p}u; }`).join(' ')}
  if (which > 0u) { g = g - P.d[which - 1u]; } let N = P.sa[which];` : 'let N = P.g.z;'}
  let col = g * ${OUTPUTS}u + (li / ${share}u) * ${COLS}u;
  ${slots.map(s => R.map(m => C.map(c => `var t${s}_${m}_${c} = vec4<f32>(0.0);`).join(' ')).join(' ')).join(' ')}
  if (col < N) {
    ${beside ? all.map(p => `if (which == ${p}u) { ${units(unit([[p, 0]]))} }`).join(' else ') : units(unit(all.map(p => [p, p])))}
  }
  ${slots.map(s => R.map(m => `part[li + ${(s * rows + m) * size}u] = ${type}(${C.map(c => sum4(`t${s}_${m}_${c}`)).join(', ')});`).join(' ')).join(' ')}
  workgroupBarrier();
  let m = li % ${share}u;
  if (m < ${rows}u && col < N) {
    ${slots.map(s => `var s${s} = part[${start(s, 'm')}]; for (var j = 1u; j < ${share}u; j = j + 1u) { s${s} = s${s} + part[${start(s, 'm')} + j]; }`).join('\n    ')}
    ${write.join('\n    ')}
  }
}`, chain?.outputs ?? (beside ? all : [0]).map(p => `O${p}`)];
}
/** The kernel of a chain over one or two products of one row (see `rowKernel`). */
export const rowChain = (formats, share, chain) => rowKernel({formats, share, chain});

/**
 * `v`, reduced over a workgroup's `size` invocations into `into` for all of them.
 * The barrier after the last read is part of it: `array` is written again by
 * the next `share`, and without one a quick invocation overwrites the result
 * before a slow one has read it.
 */
const share = (array, size, value, combine, into) => `${array}[li] = ${value};
  workgroupBarrier();
  if (li < 16u) { var t = ${array}[li]; for (var j = li + 16u; j < ${size}u; j = j + 16u) { let y = ${array}[j]; t = ${combine('t', 'y')}; } ${array}[li] = t; }
  workgroupBarrier();
  if (li == 0u) { var t = ${array}[0]; for (var j = 1u; j < 16u; j = j + 1u) { let y = ${array}[j]; t = ${combine('t', 'y')}; } ${array}[0] = t; }
  workgroupBarrier();
  let ${into} = ${array}[0];
  workgroupBarrier();`;
const add = (a, b) => `${a} + ${b}`;
/** The larger, a NaN winning (as the softmax kernel's own maximum does). */
const larger = (a, b) => `select(${a}, ${b}, ${b} > ${a} || is_nan(${b}))`;

/**
 * RMSNorm of rows of `P.len` values (whole vec4s), a workgroup a row; f.x is
 * eps. `threads` depends on the row's length alone (`runRms`): one invocation
 * a vec4 where there are enough of them.
 */
const rmsNorm = threads => [['A', 'W'], `var<workgroup> T: array<f32, ${threads}>;
@compute @workgroup_size(${threads})
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let width = P.len / 4u; let row = wg.x + wg.y * nwg.x; let base = row * width;
  if (row >= P.n) { return; }
  var c = vec4<f32>(0.0);
  for (var i = li; i < width; i = i + ${threads}u) { let v = A[base + i]; c = c + v * v; }
  ${share('T', threads, sum4('c'), add, 'total')}
  let by = sqrt(total / f32(P.len) + P.f.x);
  for (var i = li; i < width; i = i + ${threads}u) { O[base + i] = (A[base + i] / by) * W[i]; }
}`, ['O'], {vec4: true}];
const rmsFor = width => `rms_${width > 512 ? 256 : 64}`;
/** An `rms` group: `rows` norms of `width` values. */
export const runRms = (gpu, {rows, width, eps}, hs, out) => gpu.dispatch(rmsFor(width), (u, f) => { u[0] = rows; u[3] = width; f[20] = eps; }, hs, out, 0, gpu.spread(rows));

/** softmax/log_softmax over rows of `P.len`, a workgroup a row. */
const SOFTMAX_WIDE = [['A'], `var<workgroup> T: array<f32, 64>;
@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let row = wg.x + wg.y * nwg.x; let base = row * P.len;
  if (row >= P.n) { return; }
  var m = A[base];
  for (var i = li; i < P.len; i = i + 64u) { let y = A[base + i]; m = ${larger('m', 'y')}; }
  ${share('T', 64, 'm', larger, 'top')}
  var c = 0.0;
  for (var i = li; i < P.len; i = i + 64u) { c = c + exp(A[base + i] - top); }
  ${share('T', 64, 'c', add, 'total')}
  if (P.mode == 1u) { let ls = log(total); for (var i = li; i < P.len; i = i + 64u) { O[base + i] = (A[base + i] - top) - ls; } }
  else { for (var i = li; i < P.len; i = i + 64u) { O[base + i] = exp(A[base + i] - top) / total; } }
}`];

/**
 * One attention: for query row r of head h, softmax(q . K[h, c] * scale +
 * mask[c]) over the open columns c, times V[h, c]. A workgroup a query row;
 * `columns` bounds the open columns (their weights live in workgroup memory).
 *
 * Params: d = (d0, d1, d2) the query rows' logical grid and w the rows a head
 * has; sa, sb, g = the grid's strides in Q (vec4s), Mask and the output
 * (vec4s); sa.w the pieces a row is in, sb.w the open columns; n, mode the
 * strides of a head and a column in K, op, len in V (vec4s); f.x the scale.
 */
function attention(columns, masked, dim, piece = false) {
  // Neighbouring invocations read neighbouring values: `parts` of them share a
  // column of keys, each every parts-th vec4 of it, and their sums meet in U, a
  // batch of columns at a time. (A column each would be 14 us of 23 on an RTX
  // 5090 with 300 columns open, against 4 for the values, read this way.)
  const parts = [8, 4, 2].find(n => dim % n === 0) ?? 1, batch = Math.min(256, 1024 / parts), each = range(dim / parts), mine = range(batch * parts / 256), ahead = range(8);
  const weight = c => piece ? `S[${c}]` : `(S[${c}] / total)`;
  return [['Q:vec4<f32>', 'K:vec4<f32>', 'V:vec4<f32>', ...(masked ? ['Mask:f32'] : [])], `var<workgroup> S: array<f32, ${columns}>;
var<workgroup> T: array<f32, 256>;
var<workgroup> U: array<f32, 1024>;
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  ${piece ? `let at = wg.x + wg.y * nwg.x; let row = at / P.sa.w; let first = (at % P.sa.w) * ${columns}u;` : 'let row = wg.x + wg.y * nwg.x;'}
  if (row >= P.d.x * P.d.y * P.d.z) { return; }
  let grid = vec3<u32>(row / (P.d.y * P.d.z), (row / P.d.z) % P.d.y, row % P.d.z);
  let q = dot(grid, P.sa.xyz); let mask = dot(grid, P.sb.xyz)${piece ? ' + first' : ''}; let out = ${piece ? `at * ${dim + 1}u + 1u` : 'dot(grid, P.g.xyz)'}; let head = row / P.d.w;
  let dim = ${dim}u; let open = ${piece ? `min(P.sb.w - first, ${columns}u)` : 'P.sb.w'}; let k0 = head * P.n${piece ? ' + first * P.mode' : ''}; let v0 = head * P.op${piece ? ' + first * P.len' : ''};
  var top = -3.4028234e38;
  let part = li % ${parts}u; ${each.map(n => `let q${n} = Q[q + part + ${n * parts}u];`).join(' ')}
  for (var b = 0u; b < open; b = b + ${batch}u) {
    // Every column of its own at once; one past the last is read at its place and not used.
    ${mine.map(m => `let c${m} = li / ${parts}u + ${m * 256 / parts}u; let at${m} = k0 + min(b + c${m}, open - 1u) * P.mode + part;`).join(' ')}
    ${mine.map(m => each.map(n => `let y${m}_${n} = q${n} * K[at${m} + ${n * parts}u];`).join(' ')).join('\n    ')}
    ${mine.map(m => `{ var a = y${m}_0; ${each.slice(1).map(n => `a = a + y${m}_${n};`).join(' ')} U[c${m} * ${parts}u + part] = ${sum4('a')}; }`).join('\n    ')}
    workgroupBarrier();
    if (li < ${batch}u && b + li < open) {
      var s = U[li * ${parts}u]; ${range(parts).slice(1).map(n => `s = s + U[li * ${parts}u + ${n}u];`).join(' ')}
      let y = s * P.f.x${masked ? ' + Mask[mask + b + li]' : ''};
      S[b + li] = y; top = ${larger('top', 'y')};
    }
    workgroupBarrier();
  }
  ${share('T', 256, 'top', larger, 'most')}
  var mine = 0.0;
  for (var c = li; c < open; c = c + 256u) { let e = exp(S[c] - most); S[c] = e; mine = mine + e; }
  ${share('T', 256, 'mine', add, 'total')}
  // Each output vec4 is summed by \`ways\` invocations, every ways-th column each.
  let ways = max(1u, 256u / dim); let way = li / dim; let j = li % dim;
  var a = vec4<f32>(0.0);
  if (way < ways) {
    var c = way;
    for (; c + 7u * ways < open; c = c + 8u * ways) {
      ${ahead.map(n => `let c${n} = c${n ? ` + ${n}u * ways` : ''}; let y${n} = ${weight(`c${n}`)} * V[v0 + c${n} * P.len + j];`).join(' ')}
      ${ahead.map(n => `a = a + y${n};`).join(' ')}
    }
    for (; c < open; c = c + ways) { a = a + ${weight('c')} * V[v0 + c * P.len + j]; }
  }
  U[li * 4u] = a.x; U[li * 4u + 1u] = a.y; U[li * 4u + 2u] = a.z; U[li * 4u + 3u] = a.w;
  workgroupBarrier();
  if (li < dim) {
    var s = vec4<f32>(U[li * 4u], U[li * 4u + 1u], U[li * 4u + 2u], U[li * 4u + 3u]);
    for (var w = 1u; w < ways; w = w + 1u) { let u = (li + w * dim) * 4u; s = s + vec4<f32>(U[u], U[u + 1u], U[u + 2u], U[u + 3u]); }
    O[out + li] = s;
  }${piece ? '\n  if (li == 0u) { O[out - 1u] = vec4<f32>(most, total, 0.0, 0.0); }' : ''}
}`, ['O'], {vec4: true}];
}
/**
 * A few rows over many columns keep only as many workgroups busy as there are
 * rows. So past `WHOLE` open columns each row is done in pieces of `PIECE`,
 * every one an attention of its own that leaves its highest score, the sum of
 * its weights against that and the weighted sum; joining them scales each by
 * what its highest score weighs against the row's. Sixteen rows over 230 columns
 * take 12 us either way on an RTX 5090, over 1,800 columns 56 whole and 20 in
 * pieces. More than `MOST_SPLIT` rows (a prompt's chunk) fill the device whole.
 */
const PIECE = 128, WHOLE = 256, MOST_SPLIT = 64;
/**
 * The same pieces for `BAND` rows of one head at once, where a prompt's chunk has
 * that many: they share every read of a key and a value, which is what limits
 * a thousand rows. `Qs` holds their queries, `S` their scores, four rows a vec4.
 * (28 layers of a chunk of 64 tokens with 1,800 columns open: 7.8 ms a row at a
 * time, 2.1 ms like this. Written out for all eight rows it is no faster, and
 * takes half as long again to compile.)
 */
const BAND = 8;
function attentionBand(masked, dim) {
  const parts = [4, 2].find(n => dim % n === 0) ?? 1, batch = Math.min(PIECE, 256 / parts), each = range(dim / parts), R = range(BAND), X = 'xyzw';
  const ways = Math.floor(256 / dim), rowOf = r => `${'ab'[r >> 2]}.${X[r % 4]}`;
  const halves = (value, combine, into) => `U[li] = ${value};
  workgroupBarrier();
  if (li < 16u) { var t = U[li]; for (var j = li + 16u; j < ${2 * PIECE}u; j = j + 16u) { let y = U[j]; t = ${combine('t', 'y')}; } U[li] = t; }
  workgroupBarrier();
  if (li < 2u) { var t = U[li]; for (var j = li + 2u; j < 16u; j = j + 2u) { let y = U[j]; t = ${combine('t', 'y')}; } U[li] = t; }
  workgroupBarrier();
  let ${into}_a = U[0]; let ${into}_b = U[1];
  workgroupBarrier();`;
  return [['Q', 'K', 'V', ...(masked ? ['Mask:f32'] : [])], `fn cell(row: u32) -> vec3<u32> { return vec3<u32>(row / (P.d.y * P.d.z), (row / P.d.z) % P.d.y, row % P.d.z); }
fn nan4(v: vec4<f32>) -> vec4<bool> { return (bitcast<vec4<u32>>(v) & vec4<u32>(0x7fffffffu)) > vec4<u32>(0x7f800000u); }
var<workgroup> Qs: array<vec4<f32>, ${BAND * dim}>;
var<workgroup> S: array<vec4<f32>, ${2 * PIECE}>;
var<workgroup> U: array<vec4<f32>, 512>;
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let at = wg.x + wg.y * nwg.x; let row = at / P.sa.w * ${BAND}u; let piece = at % P.sa.w; let first = piece * ${PIECE}u;
  if (row >= P.d.x * P.d.y * P.d.z) { return; }
  let head = row / P.d.w; let open = min(P.sb.w - first, ${PIECE}u);
  let k0 = head * P.n + first * P.mode; let v0 = head * P.op + first * P.len;
  for (var e = li; e < ${BAND * dim}u; e = e + 256u) { Qs[e] = Q[dot(cell(row + e / ${dim}u), P.sa.xyz) + e % ${dim}u]; }
  ${masked ? `var m: array<u32, ${BAND}>; ${R.map(r => `m[${r}] = dot(cell(row + ${r}u), P.sb.xyz) + first;`).join(' ')}` : ''}
  workgroupBarrier();
  let part = li % ${parts}u;
  for (var b = 0u; b < open; b = b + ${batch}u) {
    if (li < ${batch * parts}u) {
      let k = k0 + min(b + li / ${parts}u, open - 1u) * P.mode + part;
      ${each.map(n => `let kv${n} = K[k + ${n * parts}u];`).join(' ')}
      for (var h = 0u; h < 2u; h = h + 1u) {
        let q = h * ${4 * dim}u + part;
        ${range(4).map(r => `var y${r} = Qs[q + ${r * dim}u] * kv0; ${each.slice(1).map(n => `y${r} = y${r} + Qs[q + ${r * dim + n * parts}u] * kv${n};`).join(' ')}`).join('\n        ')}
        U[li * 2u + h] = vec4<f32>(${range(4).map(i => sum4(`y${i}`)).join(', ')});
      }
    }
    workgroupBarrier();
    let c = b + li / 2u; let h = li % 2u;
    if (li < ${2 * batch}u) {
      var s = U[(li / 2u) * ${2 * parts}u + h]; ${range(parts).slice(1).map(n => `s = s + U[(li / 2u) * ${2 * parts}u + ${2 * n}u + h];`).join(' ')}
      s = s * P.f.x;
      if (c < open) { ${masked ? 's = s + vec4<f32>(Mask[m[h * 4u] + c], Mask[m[h * 4u + 1u] + c], Mask[m[h * 4u + 2u] + c], Mask[m[h * 4u + 3u] + c]);' : ''} } else { s = vec4<f32>(-3.4028234e38); }
      S[c * 2u + h] = s;
    }
    workgroupBarrier();
  }
  let used = li < 2u * open;
  ${halves('select(vec4<f32>(-3.4028234e38), S[li], used)', (a, b) => `select(${a}, ${b}, (${b} > ${a}) | nan4(${b}))`, 'most')}
  { var e = vec4<f32>(0.0); if (used) { e = exp(S[li] - select(most_a, most_b, li % 2u == 1u)); } S[li] = e; }
  ${halves('S[li]', add, 'total')}
  // Each output vec4 is summed by ${ways} invocations, every ${ways}th column each.
  let way = li / ${dim}u; let j = li % ${dim}u;
  ${R.map(r => `var a${r} = vec4<f32>(0.0);`).join(' ')}
  if (way < ${ways}u) {
    for (var c = way; c < open; c = c + ${4 * ways}u) {
      ${range(4).map(n => `let x${n} = V[v0 + min(c + ${n * ways}u, open - 1u) * P.len + j];`).join(' ')}
      ${range(4).map(n => `if (c + ${n * ways}u < open) { let a = S[(c + ${n * ways}u) * 2u]; let b = S[(c + ${n * ways}u) * 2u + 1u]; ${R.map(r => `a${r} = a${r} + ${rowOf(r)} * x${n};`).join(' ')} }`).join('\n      ')}
    }
  }
  var all = array<vec4<f32>, ${BAND}>(${R.map(r => `a${r}`).join(', ')});
  for (var r = 0u; r < ${BAND}u; r = r + 1u) {
    U[li] = all[r];
    workgroupBarrier();
    let out = ((row + r) * P.sa.w + piece) * ${dim + 1}u;
    if (li < ${dim}u) { var s = U[li]; ${range(ways).slice(1).map(w => `s = s + U[li + ${w * dim}u];`).join(' ')} O[out + 1u + li] = s; }
    if (li == 0u) { O[out] = vec4<f32>(select(most_a, most_b, r > 3u)[r % 4u], select(total_a, total_b, r > 3u)[r % 4u], 0.0, 0.0); }
    workgroupBarrier();
  }
}`, ['O'], {vec4: true}];
}
const attentionJoin = dim => [['A'], `@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let row = wg.x + wg.y * nwg.x; let pieces = P.sa.w; let base = row * pieces * ${dim + 1}u;
  if (row >= P.d.x * P.d.y * P.d.z) { return; }
  let out = dot(vec3<u32>(row / (P.d.y * P.d.z), (row / P.d.z) % P.d.y, row % P.d.z), P.g.xyz);
  var top = A[base].x;
  for (var p = 1u; p < pieces; p = p + 1u) { let y = A[base + p * ${dim + 1}u].x; top = ${larger('top', 'y')}; }
  var total = 0.0;
  for (var p = 0u; p < pieces; p = p + 1u) { let y = A[base + p * ${dim + 1}u]; total = total + exp(y.x - top) * y.y; }
  for (var j = li; j < ${dim}u; j = j + 64u) {
    var s = vec4<f32>(0.0);
    for (var p = 0u; p < pieces; p = p + 1u) { let at = base + p * ${dim + 1}u; s = s + exp(A[at].x - top) * A[at + 1u + j]; }
    O[out + j] = s / total;
  }
}`, ['O'], {vec4: true}];
/** An `attention` group: its query rows, over the columns this step's mask leaves open. */
export async function runAttention(gpu, g, hs, out, fed) {
  const quarter = v => v / 4, rows = g.grid[0] * g.grid[1] * g.grid[2], dim = g.dim / 4;
  const open = g.mask === null ? g.columns : gpu.once(fed(g.mask), `open ${g.columns}`, data => openColumns(data, g.columns));
  const pieces = g.pieces && (g.band || open > WHOLE) ? Math.ceil(open / PIECE) : 1;
  const fill = (u, f) => {
    u[0] = quarter(g.kStrides[0]); u[1] = quarter(g.kStrides[1]); u[2] = quarter(g.vStrides[0]); u[3] = quarter(g.vStrides[1]);
    u.set([...g.grid, g.rowsPerHead], 4); u.set([...g.qStrides.map(quarter), pieces], 8);
    u.set([...g.maskStrides, open], 12); u.set(g.oStrides.map(quarter), 16); f[20] = g.scale;
  };
  if (pieces === 1 && !g.band) { await gpu.dispatch(g.kernel, fill, hs, out, 0, gpu.spread(rows)); return; }
  const made = gpu.alloc(rows * pieces * (dim + 1) * 4);
  try {
    await gpu.dispatch(g.pieces[0], fill, hs, made, 0, gpu.spread(rows * pieces / (g.band ? BAND : 1)));
    await gpu.dispatch(g.pieces[1], fill, [made], out, 0, gpu.spread(rows));
  } finally { gpu.free(made); }
}

/**
 * The rows of a cache a step writes. `cache_rows` copies whole new rows
 * (g.x: where they start in the cache, sa.x a batch's stride there); a write
 * that is not plain one-hot rows runs the graph's own arithmetic on them,
 * cache * (1 - sum of the row's writes) + writes @ value (`cache_mix`). A -0
 * is stored as +0, as the next step's arithmetic would have made it.
 */
const CACHE_ROWS = [['V'], `@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>) {
  let i = gid.x + gid.y * nwg.x * 64u;
  if (i >= P.n) { return; }
  let v = V[P.g.y * (i / P.len) + P.g.z + i % P.len];
  O[P.g.x + (i / P.len) * P.sa.x + i % P.len] = select(v, vec4<f32>(0.0), v == vec4<f32>(0.0));
}`, ['O'], {vec4: true, threads: 64}];
/**
 * The queries and keys of one attention: RMSNorm of each head's row, turned by
 * its rotation (a [width, width] matrix; one a token), the keys straight into
 * the rows of their cache. The first `n` workgroups are the queries' rows, the
 * rest the keys', of which d.x to d.y are written. len: a row's vec4s; g.x,
 * g.y: query and key rows a token; g.z: from one token's rotation to the next;
 * g.w: where key row 0 would go in O1 (which may be before its start: u32
 * arithmetic wraps); f.x, f.y: each norm's eps.
 */
const HEADS = [['Q', 'K', 'W0', 'W1', 'R'], `var<workgroup> T: array<f32, 128>;
var<workgroup> N: array<vec4<f32>, 128>;
@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let width = P.len; let at = wg.x + wg.y * nwg.x; let key = at >= P.n; let row = select(at, at - P.n, key);
  if (key && (row < P.d.x || row >= P.d.y)) { return; }
  let base = row * width; var v = vec4<f32>(0.0);
  if (li < width) { if (key) { v = K[base + li]; } else { v = Q[base + li]; } }
  let c = v * v;
  ${share('T', 128, sum4('c'), add, 'total')}
  let by = sqrt(total / f32(width * 4u) + select(P.f.x, P.f.y, key));
  if (li < width) { if (key) { v = (v / by) * W1[li]; } else { v = (v / by) * W0[li]; } }
  N[li] = v;
  workgroupBarrier();
  let ways = 128u / width; let way = li / width; let j = li % width;
  let turn = (row / select(P.g.x, P.g.y, key)) * P.g.z + j;
  var a = vec4<f32>(0.0);
  if (way < ways) {
    for (var i = way; i < width; i = i + ways) {
      let x = N[i]; let r = turn + i * 4u * width;
      a = a + x.x * R[r] + x.y * R[r + width] + x.z * R[r + 2u * width] + x.w * R[r + 3u * width];
    }
  }
  workgroupBarrier();
  N[li] = a;
  workgroupBarrier();
  if (li < width) {
    var s = N[li];
    for (var w = 1u; w < ways; w = w + 1u) { s = s + N[li + w * width]; }
    if (key) { O1[P.g.w + base + li] = select(s, vec4<f32>(0.0), s == vec4<f32>(0.0)); } else { O0[base + li] = s; }
  }
}`, ['O0', 'O1'], {vec4: true}];
const CACHE_MIX = [['W', 'V'], `@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>) {
  let i = gid.x + gid.y * nwg.x * 64u;
  if (i >= P.n) { return; }
  // Elements of [batch, rows (g.x from g.y), width (len)]; g.z writes a row, sa.x a batch's cache values.
  let e = i % P.len; let r = P.g.y + (i / P.len) % P.g.x; let b = i / (P.len * P.g.x);
  var written = 0.0; var fresh = 0.0;
  for (var t = 0u; t < P.g.z; t = t + 1u) {
    let w = W[r * P.g.z + t]; written = written + w; fresh = fresh + w * V[(b * P.g.z + t) * P.len + e];
  }
  let at = b * P.sa.x + r * P.len + e;
  O[at] = O[at] * (1.0 - written) + fresh;
}`, ['O'], {threads: 64}];

/** Whole rows of a [N = g.x, K = g.y] table in its blocks, by the index I. */
const take = format => [['B:u32', 'I'], `${decodeFour(format)}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>) {
  let i = gid.x + gid.y * nwg.x * 64u;
  if (i >= P.n / 4u) { return; }
  let k = (i * 4u) % P.g.y; let row = u32(clamp(i32(I[(i * 4u) / P.g.y]), 0, i32(P.g.x) - 1));
  let v = four(row, P.g.y, k);
  for (var j = 0u; j < 4u; j = j + 1u) { O[i * 4u + j] = v[j]; }
}`, ['O'], {threads: 256}];

/**
 * `next_token` in four dispatches, none of which sorts the vocabulary. The
 * logits (n of them) are dealt to g.x groups, at least as many as are wanted:
 *
 * 1. `choose_max`: each group's highest, W;
 * 2. `choose_cut`: the K-th highest of those, T. K groups have a logit as high,
 *    so nothing below T is among the K highest logits;
 * 3. `choose_list`: the logits at or above T, C -- about K of them, as the
 *    groups interleave;
 * 4. `choose_pick`: those in order, then the nucleus, the softmax and the draw.
 *
 * A device adds and exponentiates in float32 where kernel-math.mjs's
 * `nextToken` does in double, so a draw within a rounding of the border between
 * two tokens may fall on the other one.
 */
const LISTED = 1024, KEPT = 256, GROUPS = 1024;
/** What every step reads: a logit (A) after the penalty on recent tokens (R), under the settings X. */
const SCORE = `
const HIGHEST = 3.4028234e38;
fn score(i: u32) -> f32 {
  let a = A[i];
  if (X[3] == 1.0) { return a; }
  for (var r = 0u; r < P.len; r = r + 1u) { if (R[r] == f32(i)) { return select(a * X[3], a / X[3], a > 0.0); } }
  return a;
}`;
const WANTED = 'fn wanted() -> u32 { if (X[0] == 0.0) { return 1u; } return clamp(u32(max(X[1], 0.0)), 1u, min(P.n, 256u)); }';
const CHOOSE = {
  choose_max: [['A', 'R', 'X'], `${SCORE}
var<workgroup> T: array<f32, 64>;
@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  var m = -HIGHEST;
  for (var i = wg.x + li * P.g.x; i < P.n; i = i + 64u * P.g.x) {
    // A logit that is not finite is marked by the highest value there is.
    let y = select(score(i), HIGHEST, (bitcast<u32>(A[i]) & 0x7fffffffu) >= 0x7f7fffffu);
    m = select(m, y, y > m);
  }
  ${share('T', 64, 'm', (a, b) => `select(${a}, ${b}, ${b} > ${a})`, 'top')}
  if (li == 0u) { W[wg.x] = top; }
}`, ['W']],
  choose_cut: [['W', 'X:f32'], `const HIGHEST = 3.4028234e38;
${WANTED}
// How many of the groups 4q to 4q + 3 rank before group i, whose highest is w.
fn before(q: u32, w: f32, i: u32) -> u32 {
  let y = W[q]; let j = vec4<u32>(4u * q) + vec4<u32>(0u, 1u, 2u, 3u);
  let ahead = (y > vec4<f32>(w)) | ((y == vec4<f32>(w)) & (j < vec4<u32>(i)));
  return dot(select(vec4<u32>(0u), vec4<u32>(1u), ahead & (j < vec4<u32>(P.g.x))), vec4<u32>(1u));
}
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i == 0u) { atomicStore(&C[0], 0u); }
  if (i >= P.g.x) { return; }
  let w = W[i / 4u][i % 4u]; var rank = 0u;
  for (var q = 0u; 4u * q < P.g.x; q = q + 4u) { rank = rank + before(q, w, i) + before(q + 1u, w, i) + before(q + 2u, w, i) + before(q + 3u, w, i); }
  if (rank == wanted() - 1u) { O[0] = w; }
  if (rank == 0u) { O[1] = select(0.0, 1.0, w == HIGHEST); }
}`, ['O:f32', 'C:atomic<u32>'], {vec4: true}],
  choose_list: [['A', 'R', 'X', 'T'], `${SCORE}
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>) {
  let i = flat(gid, nwg);
  if (i >= P.n || T[1] != 0.0) { return; }
  if (score(i) >= T[0]) { let at = atomicAdd(&C[0], 1u); if (at < ${LISTED}u) { atomicStore(&C[at + 1u], i); } }
}`, ['C:atomic<u32>']],
  choose_pick: [['A', 'R', 'X', 'T', 'C:u32'], `${SCORE}
${WANTED}
var<workgroup> S: array<f32, ${LISTED}>;
var<workgroup> best: array<u32, ${KEPT}>;
@compute @workgroup_size(256)
fn main(@builtin(local_invocation_index) li: u32) {
  let listed = C[0]; let n = min(listed, ${LISTED}u); let want = wanted();
  for (var a = li; a < n; a = a + 256u) { S[a] = score(C[a + 1u]); }
  workgroupBarrier();
  for (var a = li; a < n; a = a + 256u) {
    var rank = 0u;
    for (var b = 0u; b < n; b = b + 1u) { rank = rank + select(0u, 1u, S[b] > S[a] || (S[b] == S[a] && C[b + 1u] < C[a + 1u])); }
    if (rank < want) { best[rank] = a; }
  }
  workgroupBarrier();
  if (li != 0u) { return; }
  if (T[1] != 0.0) { O[0] = -1.0; return; }
  if (listed > ${LISTED}u || n < want) { O[0] = -2.0; return; }
  let top = S[best[0]]; var kept = want;
  if (X[2] < 1.0) {
    var total = 0.0; for (var i = 0u; i < want; i = i + 1u) { total = total + exp(S[best[i]] - top); }
    var sum = 0.0; kept = 0u;
    while (kept < want && (kept == 0u || sum < X[2] * total)) { sum = sum + exp(S[best[kept]] - top); kept = kept + 1u; }
  }
  var at = 0u;
  if (kept > 1u) {
    var total = 0.0; for (var i = 0u; i < kept; i = i + 1u) { total = total + exp((S[best[i]] - top) / X[0]); }
    var pick = X[4] * total;
    for (at = 0u; at < kept - 1u; at = at + 1u) { pick = pick - exp((S[best[at]] - top) / X[0]); if (pick < 0.0) { break; } }
  }
  O[0] = f32(C[best[at] + 1u]);
}`],
};

/** Runs a `next_token` node on `gpu`, the WebGPU backend. */
export async function chooseToken(gpu, n, [logits, recent, settings], out) {
  const groups = Math.min(GROUPS, n.values), scratch = [groups, 2, LISTED + 1].map(size => gpu.alloc(size)), [W, T, C] = scratch;
  const fill = u => { u[0] = n.values; u[3] = n.recent; u[16] = groups; };
  try {
    await gpu.dispatch('choose_max', fill, [logits, recent, settings], W, 0, [groups, 1, 1]);
    await gpu.dispatch('choose_cut', fill, [W, settings], [T, C], 0, [Math.ceil(groups / 256), 1, 1]);
    await gpu.dispatch('choose_list', fill, [logits, recent, settings, T], C, n.values);
    await gpu.dispatch('choose_pick', fill, [logits, recent, settings, T, C], out, 0, [1, 1, 1]);
  } finally { for (const h of scratch) gpu.free(h); }
}

/** Open columns an attention kernel is compiled for: a power of two, 256 up. */
const columnsFor = context => { let c = 256; while (c < context) c *= 2; return c; };
/** Workgroup memory of `attention(columns)`: its scores, and T and U. */
const attentionBytes = columns => columns * 4 + 256 * 4 + 256 * 16;

/** The kernels of a group or operation of this file that its plan does not name (`warm`). */
export const kernelsOf = (kind, item) => kind === 'rms' ? [rmsFor(item.width)] : kind === 'heads' ? ['heads'] : kind === 'cache' ? ['cache_rows'] :
  kind === 'next_token' ? Object.keys(CHOOSE) : [];
/** The kernel called `name`, compiled into source when first asked for, or undefined. */
export function llmKernel(name) {
  const row = /^row_(f32|plain|q4_k|q6_k)_(\d+)_(\d+)$/.exec(name);
  if (row) return rowKernel({formats: [row[1]], rows: Number(row[2]), share: Number(row[3])});
  const piece = /^attention_piece_(\d+)(_open)?$/.exec(name), join = /^attention_join_(\d+)$/.exec(name);
  if (piece) return attention(PIECE, !piece[2], Number(piece[1]), true);
  if (join) return attentionJoin(Number(join[1]));
  const band = /^attention_band_(\d+)(_open)?$/.exec(name);
  if (band) return attentionBand(!band[2], Number(band[1]));
  const attend = /^attention_(\d+)_(\d+)(_open)?$/.exec(name);
  if (attend) return attention(Number(attend[1]), !attend[3], Number(attend[2]));
  if (name.startsWith('tile_q')) return tile(name.slice(5));
  if (name.startsWith('take_')) return take(name.slice(5));
  const beside = /^rows_(\d+):(.+)$/.exec(name);
  if (beside) { const parts = beside[2].split(' '); return rowKernel({formats: parts.map(f => f.replace('>', '')), stored: parts.map(f => f.endsWith('>')), beside: true, share: Number(beside[1])}); }
  if (Object.hasOwn(CHOOSE, name)) return CHOOSE[name];
  if (name === 'rms_64' || name === 'rms_256') return rmsNorm(Number(name.slice(4)));
  return {tile_join: TILE_JOIN, softmax_wide: SOFTMAX_WIDE, cache_rows: CACHE_ROWS, cache_mix: CACHE_MIX, heads: HEADS}[name];
}

/**
 * The most rows `rowKernel` takes. Per token on an RTX 5090, a 1024x3072 Q4_K
 * matmul: one row 5 us (the 16x16 tile 28), two 9, eight 31 -- where the
 * tile, staging each value once for sixteen rows, is ahead from four on.
 */
/**
 * [M, K] times a weight still in its blocks, for the many rows of a prompt's
 * chunk: 16 rows by 64 outputs a workgroup, four of each an invocation. A slab
 * of 128 values of K of the rows is staged in workgroup memory with the sums
 * the scales need (see `SUMS`), and a weight goes from its block to registers,
 * where one decoding serves four rows and one read of a row four outputs.
 *
 * Workgroups that need the same weights follow one another (x counts rows),
 * for a small device's caches hold little more than one of them reads. A
 * large one mostly waits instead, for the slabs of a workgroup come one after
 * the other: where a product has few tiles, K is dealt out to several (z), and
 * `tile_join` adds their sums up in order. A chunk of 64 tokens of Qwen3 0.6B
 * takes the Radeon built into a desktop Ryzen 380 ms, and took 505 with tiles
 * of 32 by 32 that staged the decoded weights too; an RTX 5090 is as fast.
 * (Its four steps written out take twice as long to compile, and are no faster.)
 */
const TILE = {rows: 16, cols: 64}, PART = 128, TEAMS_OF_ROWS = TILE.rows / 4, FOUR = range(4);
/** Four values of each of four rows, `at` in the slab, times the quants `quant(c)` of the columns c, into `into<r>`. */
const tileStep = (into, at, quant) => `{ let at = (${at}) * ${TILE.rows}u + team; let b = mat4x4<f32>(${FOUR.map(c => `bytes(${quant(c)})`).join(', ')});
          ${FOUR.map(r => `${into}${r} = ${into}${r} + As[at + ${r * TEAMS_OF_ROWS}u] * b;`).join(' ')} }`;
const tileSums = FOUR.map(r => `var f${r} = vec4<f32>(0.0); var g${r} = vec4<f32>(0.0);`).join(' ');
const columns = value => `vec4<f32>(${FOUR.map(value).join(', ')})`;
/** What an invocation does for its four columns, from `first` on, over the slab `part`: `t<r>` gets row r's sums. */
const TILED = {
  q4_k: `${FOUR.map(c => `let base${c} = ((first + ${c}u) * (K / 256u) + part / 2u) * 9u; let e${c} = B[base${c}]; let d${c} = unpack2x16float(e${c}.x);`).join('\n    ')}
    for (var q = 0u; q < 2u; q = q + 1u) {
      let quarter = (part % 2u) * 2u + q; ${tileSums}
      for (var h = 0u; h < 2u; h = h + 1u) {
        ${FOUR.map(c => `var w${c} = B[base${c} + 1u + 2u * quarter + h];`).join(' ')}
        for (var n = 0u; n < 4u; n = n + 1u) {
        ${tileStep('f', '16u * q + 4u * h + n', c => `w${c}.x & 0x0f0f0f0fu`)}
        ${tileStep('g', '16u * q + 4u * h + n + 8u', c => `(w${c}.x >> 4u) & 0x0f0f0f0fu`)}
        ${FOUR.map(c => `w${c} = w${c}.yzwx;`).join(' ')} }
      }
      ${FOUR.map(c => `let m${c} = scale_min(quarter, e${c}.y, e${c}.z, e${c}.w);`).join(' ')}
      let s0 = ${columns(c => `d${c}.x * m${c}.x`)}; let n0 = ${columns(c => `d${c}.y * m${c}.z`)};
      let s1 = ${columns(c => `d${c}.x * m${c}.y`)}; let n1 = ${columns(c => `d${c}.y * m${c}.w`)};
      ${FOUR.map(r => `{ let at = 2u * q * ${TILE.rows}u + team + ${r * TEAMS_OF_ROWS}u; let x = Xs[at]; let y = Xs[at + ${TILE.rows}u];
        t${r} = t${r} + ((s0 * f${r} - n0 * (x.x + x.y)) + (s1 * g${r} - n1 * (y.x + y.y))); }`).join('\n      ')}
    }`,
  q6_k: `let half = part % 2u;
    ${FOUR.map(c => `let first${c} = ((first + ${c}u) * (K / 256u) + part / 2u) * 105u; let off${c} = first${c} & 7u; let base${c} = first${c} / 8u;
    let e${c} = B[base${c} + 13u]; let sw${c} = slide(B[base${c} + 12u], e${c}, off${c}); let ends${c} = unpack2x16float(e${c}[off${c} / 2u]);
    let d${c} = select(ends${c}.x, ends${c}.y, (off${c} & 1u) != 0u); var c${c} = B[base${c} + 8u + 2u * half];`).join('\n    ')}
    for (var h = 0u; h < 2u; h = h + 1u) {
      ${FOUR.map(c => `let n${c} = B[base${c} + 9u + 2u * half + h]; let h${c} = slide(c${c}, n${c}, off${c}); c${c} = n${c};`).join('\n      ')}
      for (var q = 0u; q < 2u; q = q + 1u) {
        ${FOUR.map(c => `let a${c} = base${c} + 4u * half + 2u * q + h; var l${c} = slide(B[a${c}], B[a${c} + 1u], off${c}); var u${c} = h${c} >> vec4<u32>(2u * q);`).join('\n        ')}
        ${tileSums}
        for (var n = 0u; n < 4u; n = n + 1u) {
        ${tileStep('f', '8u * q + 4u * h + n', c => `(l${c}.x & 0x0f0f0f0fu) | ((u${c}.x << 4u) & 0x30303030u)`)}
        ${tileStep('g', '8u * q + 4u * h + n + 16u', c => `((l${c}.x >> 4u) & 0x0f0f0f0fu) | (u${c}.x & 0x30303030u)`)}
        ${FOUR.map(c => `l${c} = l${c}.yzwx; u${c} = u${c}.yzwx;`).join(' ')} }
        let up = 24u - 8u * (2u * q + h);
        ${range(2).map(i => `let s${i} = ${columns(c => `d${c} * f32(bitcast<i32>(sw${c}[2u * half + ${i}u] << up) >> 24u)`)};`).join('\n        ')}
        ${FOUR.map(r => `{ let at = q * ${TILE.rows}u + team + ${r * TEAMS_OF_ROWS}u; t${r} = t${r} + (s0 * (f${r} - 32.0 * Xs[at][h]) + s1 * (g${r} - 32.0 * Xs[at + ${2 * TILE.rows}u][h])); }`).join('\n        ')}
      }
    }`,
};
const tile = format => [['A:vec4<f32>', 'B:vec4<u32>'], `${format === 'q4_k' ? UNITS.q4_k.fns : SUMS.q6_k.fns}
${BYTE}
// Vec4 k of the slab for row r at [k][r % 4][r / 4], so that rows read together lie next to each other; sums of 16 values likewise, in pairs.
var<workgroup> As: array<vec4<f32>, ${TILE.rows * PART / 4}>;
var<workgroup> Xs: array<vec2<f32>, ${TILE.rows * PART / 32}>;
@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let M = P.g.x; let K = P.g.y; let N = P.g.z; let row = wg.x * ${TILE.rows}u; let line = li / 4u; let on = li % 4u;
  let team = li / 16u; let top = row + team * 4u; let first = wg.y * ${TILE.cols}u + (li % 16u) * 4u;
  ${FOUR.map(r => `var t${r} = vec4<f32>(0.0);`).join(' ')}
  for (var part = wg.z; part * ${PART}u < K; part = part + nwg.z) {
    workgroupBarrier();
    if (row + line < M) {
      let begin = ((row + line) * K + part * ${PART}u) / 4u + on * 8u; let spot = line / 4u + (line % 4u) * ${TEAMS_OF_ROWS}u;
      ${range(8).map(n => `let a${n} = A[begin + ${n}u];`).join(' ')}
      ${range(8).map(n => `As[(on * 8u + ${n}u) * ${TILE.rows}u + spot] = a${n};`).join(' ')}
      let x = (a0 + a1) + (a2 + a3); let y = (a4 + a5) + (a6 + a7);
      Xs[on * ${TILE.rows}u + spot] = vec2<f32>(${sum4('x')}, ${sum4('y')});
    }
    workgroupBarrier();
    if (top < M && first < N) {
    ${TILED[format]}
    }
  }
  if (first < N) {
    ${FOUR.map(r => `if (top + ${r}u < M) { let o = wg.z * P.sa.x + (top + ${r}u) * N + first; ${FOUR.map(c => `if (first + ${c}u < N) { O[o + ${c}u] = t${r}[${c}]; }`).join(' ')} }`).join('\n    ')}
  }
}`];
/** The parts of a `tile` product (P.len of them, P.n outputs each, whole vec4s), added in order. */
const TILE_JOIN = [['A'], `@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let i = (wg.x + wg.y * nwg.x) * 64u + li; let each = P.n / 4u;
  if (i >= each) { return; }
  var s = A[i];
  for (var p = 1u; p < P.len; p = p + 1u) { s = s + A[p * each + i]; }
  O[i] = s;
}`, ['O'], {vec4: true}];
/** The workgroups a product is dealt out to at least, if it has the length, and the most pieces of K for that. */
const ENOUGH = 512, MOST_PIECES = 8;
/** How a product over blocks is dealt out in tiles, or null where its rows do not fill one. */
export function tilePlan(n, limit) {
  if (!n.bQuant || n.batch !== 1 || n.m < TILE.rows) return null;
  const across = [Math.ceil(n.m / TILE.rows), Math.ceil(n.n / TILE.cols)];
  // As many pieces as make enough workgroups of it, a power of two.
  const pieces = Math.min(MOST_PIECES, 2 ** Math.ceil(Math.log2(Math.max(1, ENOUGH / (across[0] * across[1])))));
  const groups = [...across, Math.min(pieces, Math.ceil(n.k / PART))];
  return groups.some(g => g > limit) ? null : {kernels: [`tile_${n.bQuant.dtype}`, 'tile_join'], parts: groups[2], groups};
}
export async function runTiles(gpu, n, {kernels, parts, groups}, refs, out) {
  const each = Math.ceil(n.size / 4) * 4, made = gpu.alloc(each * parts);
  try {
    await gpu.dispatch(kernels[0], u => {u[16] = n.m; u[17] = n.k; u[18] = n.n; u[8] = each;}, refs, made, 0, groups);
    await gpu.dispatch(kernels[1], u => {u[0] = each; u[3] = parts;}, [made], out, 0, gpu.spread(Math.ceil(each / 256)));
  } finally { gpu.free(made); }
}
const MOST_ROWS = 2;
/**
 * How `rowKernel` runs a matmul whose weight is stored [N, K] (`transB`) or
 * [K, N], or null where the square tiles do: a row or two, K in whole units
 * of 64. Which of the two depends on the product's size alone, never on how
 * the weight is stored or what is fused, so all of those agree in bits.
 */
export function rowPlan(n, transB, limit) {
  if (n.batch !== 1 || n.k % 64 !== 0 || n.m > MOST_ROWS) return null;
  const format = n.bQuant ? n.bQuant.dtype : transB ? 'f32' : 'plain', share = shareFor(n.k, n.n), groups = rowGroups(n.n, [format], n.m, limit);
  return groups && {kernel: `row_${format}_${n.m}_${share}`, share, groups};
}

/**
 * Products of one row that the row kernels run anyway, together where the first
 * of them stands -- a session has its weights from the start -- or, where a
 * weight only comes later, the last, if what reads the others comes after that. A product only a `cache` group reads
 * goes straight into the cache (`stores`), which nothing reads before then.
 */
export function rowsTogether(plan, {live, session, consumers, outputs, groups, elided}, rowsFor, buffers) {
  const nodes = plan.nodes, root = plan.root, taken = new Set(groups.flatMap(g => [g.id, ...g.exposed])), byRow = new Map();
  for (const n of nodes) {
    if (n.op !== 'matmul' || !live[n.id] || taken.has(n.id) || elided.has(n.id) || n.m !== 1 || nodes[root[n.b]].op !== 'input' || !rowsFor(n)) continue;
    // (Only what is shared out alike on its own: together or not, the same bits.)
    const key = `${root[n.a]} ${n.k} ${shareFor(n.k, n.n)}`;
    if (!byRow.has(key)) byRow.set(key, []);
    byRow.get(key).push(n);
  }
  for (const all of byRow.values()) for (let at = 0; at + 1 < all.length; at += 3) {
    const set = all.slice(at, at + 3).slice(0, (buffers - 1) >> 1);
    if (set.length < 2) continue;
    const last = set[set.length - 1].id, at0 = session || set.every(n => root[n.b] < set[0].id);
    if (!at0 && !set.every(n => consumers[n.id].every(([c]) => c > last))) continue;
    const anchor = at0 ? set[0].id : last;
    const stores = set.map(n => outputs.has(n.id) ? null : groups.find(g => g.kind === 'cache' && root[g.refs[2]] === n.id && g.batch === 1 && g.writes === 1 &&
      g.width === n.n && consumers[n.id].every(([c]) => c === g.value)) ?? null);
    for (const g of stores) if (g) { groups.splice(groups.indexOf(g), 1); elided.add(g.id); }
    groups.push({kind: 'rows', id: anchor, parts: set, stores, kernel: `rows_${shareFor(set[0].k, set[0].n)}:${set.map((n, p) => formatOf(n) + (stores[p] ? '>' : '')).join(' ')}`,
      held: stores.map(g => g && g.input), refs: [set[0].a, ...set.map(n => n.b), ...stores.flatMap(g => g ? g.refs.slice(0, 2) : [])], exposed: set.map((n, p) => stores[p]?.id ?? n.id)});
    for (const n of set) if (n.id !== anchor) elided.add(n.id);
  }
}
/** The row kernels' name for how a matmul's weight is held. */
export const formatOf = n => n.bQuant ? n.bQuant.dtype : n.transposed ? 'f32' : 'plain';
/**
 * What a step writes of the `cache` group `g`, if that is whole new rows its
 * value can be computed straight into; otherwise its value is computed on its
 * own and `gpu.cacheRows` does the rest.
 */
const straight = (gpu, g, fed) => { const w = gpu.written(g, fed); return w?.plain ? w : null; };
/** A `rows` group: workgroups for the outputs of each of `parts`. `held`: the caches some go into. */
export async function runRows(gpu, item, hs, held, fed) {
  const {parts, stores} = item, ends = [], at = [0, 0, 0], sizes = parts.map(n => n.n), outs = []; let groups = 0;
  const formats = parts.map(formatOf);
  for (const n of sizes) ends.push(groups += groupsFor(n, formats, 1));
  const own = [], later = [];
  try {
    parts.forEach((n, p) => {
      const rows = stores[p] && straight(gpu, stores[p], fed);
      if (rows) { at[p] = rows.first * n.n; outs.push(held[p]); return; }
      const h = gpu.alloc(n.size); own.push(h); outs.push(h);
      if (stores[p]) later.push([p, h]);
    });
    await gpu.dispatch(item.kernel, u => { u.set(ends, 4); u.set(sizes, 8); u.set(at, 12); u[17] = parts[0].k; }, hs.slice(0, 1 + parts.length), outs, 0, gpu.spread(groups));
    for (const [p, h] of later) {
      const write = hs[1 + parts.length + 2 * stores.slice(0, p).filter(Boolean).length + 1];
      await gpu.cacheRows(stores[p], [null, write, h], held[p], fed);
      outs[p] = held[p]; own.splice(own.indexOf(h), 1); gpu.free(h);
    }
  } catch (error) { for (const h of own) gpu.free(h); throw error; }
  return outs;
}
/** A `heads` group (HEADS): the turned queries, and the cache the turned keys go into. */
export async function runHeads(gpu, item, hs, [cache], fed) {
  const {query, keys, store, width} = item, rows = straight(gpu, store, fed), out = gpu.alloc(query.size), value = rows ? null : gpu.alloc(keys.size);
  try {
    await gpu.dispatch('heads', (u, f) => {
      const a = keys.m, step = width / 4;
      u[0] = query.size / width; u[3] = step;
      u[4] = rows ? rows.from * a : 0; u[5] = rows ? (rows.from + rows.last - rows.first) * a : keys.size / width;
      u[16] = query.m; u[17] = a; u[18] = query.bBatchStride / 4; u[19] = rows ? (rows.first - rows.from) * a * step : 0;
      f[20] = item.eps[0]; f[21] = item.eps[1];
    }, hs.slice(0, 5), [out, value ?? cache], 0, gpu.spread((query.size + keys.size) / width));
    if (value) await gpu.cacheRows(store, [null, hs[6], value], cache, fed);
  } catch (error) { gpu.free(out); throw error; } finally { if (value) gpu.free(value); }
  return [out, cache];
}

/**
 * The language-model groups of a plan (see fusion.mjs for what a group is).
 * `at(id)` is the node that computes `id`'s storage, `only(id, by)` that
 * nothing but node `by` reads it.
 */
export function llmGroups(plan, {live, session, consumers, outputs, groups, elided, beside = true}, storage) {
  const nodes = plan.nodes, root = plan.root, at = id => nodes[root[id]];
  const taken = new Set(groups.flatMap(g => [g.id, ...g.exposed]));
  const only = (id, by) => !outputs.has(root[id]) && consumers[root[id]].every(([c]) => c === by);
  const usable = n => live[n.id] && !n.alias && !taken.has(n.id) && !elided.has(n.id);
  const push = (group, inside) => { groups.push(group); taken.add(group.id); for (const id of inside) elided.add(id); };
  /** A binary node's operands as [scalar constant's value, the other's id], or null. */
  const withConstant = n => {
    const value = id => { const c = at(id); return c.op === 'full' && c.size === 1 ? c.value : null; };
    if (n.mode === 'bScalar' || (n.mode === 'same' && n.size === 1)) { const v = value(n.b); if (v !== null) return [v, n.a]; }
    if (n.mode === 'aScalar' || (n.mode === 'same' && n.size === 1)) { const v = value(n.a); if (v !== null) return [v, n.b]; }
    return null;
  };

  // ---- RMSNorm: mul(div(x, sqrt(add(mean(mul(x, x), last axis), eps))), weight)
  const rms = n => {
    if (n.op !== 'mul' || n.mode === 'aScalar' || n.mode === 'bScalar') return false;
    for (const [left, right] of [[n.a, n.b], [n.b, n.a]]) {
      const div = at(left), weight = at(right), width = nodes[n.id].shape[nodes[n.id].shape.length - 1];
      if (div.op !== 'div' || width % 4 !== 0 || weight.size !== width || div.size !== n.size || !only(left, n.id)) continue;
      const root2 = at(div.b), eps = root2.op === 'sqrt' && only(div.b, div.id) ? at(root2.a) : null;
      const plus = eps?.op === 'add' && only(root2.a, root2.id) ? withConstant(eps) : null;
      const mean = plus ? at(plus[1]) : null;
      if (mean?.op !== 'mean' || mean.whole || mean.len !== width || mean.inner !== 1 || !only(plus[1], eps.id)) continue;
      const square = at(mean.refs[0]), x = root[div.a];
      if (square.op !== 'mul' || root[square.a] !== x || root[square.b] !== x || !only(mean.refs[0], mean.id)) continue;
      if (div.size % width !== 0 || nodes[div.a].size !== div.size || mean.size !== div.size / width) continue;
      push({kind: 'rms', id: n.id, rows: n.size / width, width, eps: plus[0], refs: [div.a, right], exposed: [n.id]},
        [div.id, root2.id, eps.id, mean.id, square.id]);
      return true;
    }
    return false;
  };

  // ---- A carried cache written at the rows a fed one-hot column marks:
  // add(mul(cache, keep), matmul(write, value)), keep = 1 - write (or, for
  // several columns, 1 - write @ ones), carried straight back into `cache`.
  const keeps = (id, write) => {
    const n = at(id);
    if (n.op !== 'sub') return false;
    const one = at(n.a);
    if (one.op !== 'full' || one.size !== 1 || one.value !== 1) return false;
    if (root[n.b] === write.id) return write.shape[1] === 1;
    const all = at(n.b);
    return all.op === 'matmul' && !all.transposed && root[all.a] === write.id && at(all.b).op === 'full' && at(all.b).value === 1 && all.n === 1;
  };
  const cache = n => {
    if (!session || n.op !== 'add' || n.mode !== 'same') return false;
    for (const [kept, fresh] of [[n.a, n.b], [n.b, n.a]]) {
      const mul = at(kept), put = at(fresh);
      if (mul.op !== 'mul' || put.op !== 'matmul' || put.transposed || put.bQuant || !only(kept, n.id) || !only(fresh, n.id)) continue;
      const write = at(put.a);
      if (write.op !== 'input' || write.carry !== undefined || write.shape.length !== 2 || put.m !== write.shape[0] || put.k !== write.shape[1]) continue;
      if (put.aBatchStride !== 0 && put.batch !== 1) continue;
      for (const [held, keep] of [[mul.a, mul.b], [mul.b, mul.a]]) {
        const input = at(held);
        if (input.op !== 'input' || input.carry === undefined || input.size !== n.size || !keeps(keep, write) || !only(held, mul.id)) continue;
        // keep broadcasts as [rows, 1] against [.., rows, width].
        const s = nodes[mul.id].shape, k = nodes[keep].shape;
        if (s.length < 2 || s[s.length - 2] !== put.m || s[s.length - 1] !== put.n || k[k.length - 1] !== 1 || k[k.length - 2] !== put.m || nodes[keep].size !== put.m) continue;
        const into = plan.outputs.filter(o => root[o.id] === n.id).map(o => o.name);
        const readers = nodes.filter(c => c.op === 'input' && c.carry !== undefined && into.includes(c.carry));
        if (readers.length !== 1 || readers[0].id !== input.id) continue;
        push({kind: 'cache', id: n.id, input: input.id, write: write.id, rows: put.m, writes: put.k, width: put.n, batch: put.batch,
          value: put.id, held: [input.id], refs: [held, put.a, put.b], exposed: [n.id]}, [mul.id, put.id]);
        return true;
      }
    }
    return false;
  };

  // ---- Attention: matmul(softmax(matmul(q, K) [* scale] + mask), V), and the
  // permutes that only lay out its operands and result.
  const gridOf = (strides, dims) => strides.slice(0, 3).every((s, i) => dims[i] === 1 || s % 4 === 0);
  const attend = n => {
    if (n.op !== 'matmul' || n.transposed || n.bQuant) return false;
    const soft = at(n.a);
    if (soft.op !== 'softmax' || soft.cols !== n.k || !only(n.a, n.id)) return false;
    const inside = [soft.id];
    let from = soft.refs[0], by = soft.id, scale = 1, mask = null, plus = at(from);
    if (plus.op === 'add' && !plus.aScalar && !plus.bScalar && only(from, by)) {
      const wide = nodes[plus.a].size === plus.size ? [plus.a, plus.b, plus.bStrides] : nodes[plus.b].size === plus.size ? [plus.b, plus.a, plus.aStrides] : null;
      if (!wide || plus.dims[3] !== n.k || wide[2][3] !== 1) return false;
      mask = {ref: wide[1], strides: wide[2], dims: plus.dims}; inside.push(plus.id); from = wide[0]; by = plus.id;
    }
    const times = at(from);
    if (times.op === 'mul' && only(from, by)) {
      const c = withConstant(times);
      if (!c) return false;
      scale = c[0]; inside.push(times.id); from = c[1]; by = times.id;
    }
    const score = at(from);
    if (score.op !== 'matmul' || score.transposed || score.bQuant || !only(from, by)) return false;
    // score: [heads, rows, dim] @ [heads, dim, columns]; n: [heads, rows, columns] @ [heads, columns, dim].
    const heads = score.batch, rows = score.m, dim = score.k, columns = score.n;
    if (n.batch !== heads || n.m !== rows || n.k !== columns || n.n !== dim || dim % 4 !== 0 || dim > 1024) return false;
    if (heads > 1 && (score.aBatchStride === 0 || score.bBatchStride === 0 || n.bBatchStride === 0 || n.aBatchStride === 0)) return false;
    inside.push(score.id);
    // Keys and values, read where they lie: a head's column is `dim` consecutive values.
    const keyView = at(score.b), key = keyView.op === 'permute' || keyView.op === 'transpose' ? keyView : null;
    if (!key || key.dims[1] !== heads || key.dims[2] !== dim || key.dims[3] !== columns || (dim > 1 && key.srcStrides[2] !== 1)) return false;
    const kStrides = [key.srcStrides[1], key.srcStrides[3]];
    const valueView = at(n.b), value = valueView.op === 'permute' && valueView.dims[1] === heads && valueView.dims[2] === columns &&
      valueView.dims[3] === dim && valueView.srcStrides[3] === 1 ? valueView : null;
    const vStrides = value ? [value.srcStrides[1], value.srcStrides[2]] : [columns * dim, dim];
    if ([...kStrides, ...vStrides].some(s => s % 4 !== 0)) return false;
    // The query rows' logical grid: the mask's, or the permutes' around them.
    const query = at(score.a), laid = query.op === 'permute' && query.dims[3] === dim && query.srcStrides[3] === 1 && only(score.a, score.id) ? query : null;
    const after = consumers[n.id].length === 1 && !outputs.has(n.id) ? nodes[consumers[n.id][0][0]] : null;
    const put = after?.op === 'permute' && usable(after) && after.dims[3] === dim && after.srcStrides[3] === 1 ? after : null;
    const total = heads * rows;
    // `put`'s own dims are the output's; its source grid is what it reads.
    const putGrid = put && (() => {
      const src = nodes[put.a].shape, padded = [...Array(4 - src.length).fill(1), ...src];
      const own = [0, 0, 0, 1]; for (let d = 2, s = dim; d >= 0; d--) { own[d] = s; s *= put.dims[d]; }
      const shift = 4 - src.length, strides = [0, 0, 0];
      put.perm.forEach((p, d) => { if (p + shift < 3) strides[p + shift] = own[d + shift]; });
      return {dims: padded, strides};
    })();
    const grids = [mask && {dims: mask.dims, strides: mask.strides}, laid && {dims: laid.dims, strides: laid.srcStrides}, putGrid];
    const grid = grids.find(Boolean)?.dims.slice(0, 3) ?? [1, heads, rows];
    if (grid[0] * grid[1] * grid[2] !== total) return false;
    const plain = [grid[1] * grid[2] * dim, grid[2] * dim, dim], same = g => g.dims.slice(0, 3).every((d, i) => d === grid[i]);
    if (grids.some(g => g && !same(g))) return false;
    const qStrides = laid ? laid.srcStrides.slice(0, 3) : plain, oStrides = putGrid ? putGrid.strides : plain;
    if (!gridOf(qStrides, grid) || !gridOf(oStrides, grid)) return false;
    const size = columnsFor(columns);
    if (attentionBytes(size) > storage) return false;
    for (const [view, by2] of [[key, score.id], [value, n.id]]) if (view && only(view.id, by2)) inside.push(view.id);
    if (laid) inside.push(laid.id);
    if (put) inside.push(n.id);
    const id = put ? put.id : n.id;
    const band = total > MOST_SPLIT && rows % BAND === 0 && dim / 4 <= 32;
    const pieces = band || (total <= MOST_SPLIT && columns > WHOLE) ? [`attention_${band ? 'band' : 'piece'}_${dim / 4}${mask ? '' : '_open'}`, `attention_join_${dim / 4}`] : null;
    push({kind: 'attention', id, kernel: `attention_${size}_${dim / 4}${mask ? '' : '_open'}`, pieces, band, grid, rowsPerHead: rows, dim, columns, scale,
      size: n.size, kStrides, vStrides, qStrides, oStrides, maskStrides: mask ? mask.strides.slice(0, 3) : [0, 0, 0], mask: mask?.ref ?? null,
      refs: [laid ? laid.refs[0] : score.a, key.refs[0], value ? value.refs[0] : n.b, ...(mask ? [mask.ref] : [])], exposed: [id]}, inside);
    return true;
  };
  for (const n of nodes) if (usable(n)) rms(n) || cache(n) || attend(n);
  if (!beside) return;

  // ---- Queries and keys: each normalised and turned by the same rotation, the
  // keys then written into their cache (HEADS). One group where that write
  // stands, if what reads the queries comes after it.
  const turned = [];
  for (const n of nodes) {
    if (!usable(n) || n.op !== 'matmul' || n.transposed || n.bQuant || n.k !== n.n || n.k > 512 || outputs.has(n.id)) continue;
    const norm = groups.find(g => g.kind === 'rms' && g.id === root[n.a]);
    if (!norm || norm.width !== n.k || n.size !== norm.rows * norm.width || !only(n.a, n.id) || (n.batch > 1 && n.aBatchStride !== n.m * n.k) || n.bBatchStride % 4 !== 0) continue;
    const [reader] = consumers[n.id], store = groups.find(g => g.kind === 'cache' && root[g.refs[2]] === n.id);
    const stored = store && consumers[n.id].every(([c]) => c === store.value) && store.batch === 1 && store.width === n.m * n.n && store.writes === n.batch;
    if (reader) turned.push({n, norm, store: stored ? store : null});
  }
  for (const k of turned) {
    if (!k.store) continue;
    const q = turned.find(t => !t.store && !t.used && root[t.n.b] === root[k.n.b] && t.n.k === k.n.k && t.n.batch === k.n.batch && t.n.bBatchStride === k.n.bBatchStride &&
      t.n.id < k.store.id && consumers[t.n.id].every(([c]) => c > k.store.id));
    if (!q) continue;
    q.used = true;
    for (const g of [q.norm, k.norm, k.store]) groups.splice(groups.indexOf(g), 1);
    push({kind: 'heads', id: k.store.id, query: q.n, keys: k.n, store: k.store, width: k.n.k, eps: [q.norm.eps, k.norm.eps], held: [k.store.input],
      refs: [q.norm.refs[0], k.norm.refs[0], q.norm.refs[1], k.norm.refs[1], q.n.b, ...k.store.refs.slice(0, 2)], exposed: [q.n.id, k.store.id]},
      [q.norm.id, k.norm.id, q.n.id, k.n.id]);
  }
}

/**
 * How many leading columns of an additive mask can weigh anything: past them
 * every row masks (by 1e8 or more, against which a softmax over scores of any
 * ordinary size gives exactly zero). All of them when some row masks everything.
 */
export function openColumns(mask, columns) {
  if (!mask) return columns;
  let open = 0;
  for (let row = 0; row < mask.length; row += columns) {
    let c = columns;
    while (c > 0 && mask[row + c - 1] <= -1e8) c--;
    if (c === 0) return columns;
    if (c > open) open = c;
  }
  return open;
}

/**
 * The rows [first, last) a write [rows, writes] touches, and whether they are
 * plain: consecutive rows each taking the next column's value whole (`from`
 * the first of those columns).
 */
export function writtenRows(write, rows, writes) {
  let first = -1, last = -1, plain = true, from = 0;
  for (let r = 0; r < rows; r++) {
    let hit = -1, any = false;
    for (let t = 0; t < writes; t++) {
      const w = write[r * writes + t];
      if (w === 0) continue;
      if (any || w !== 1) plain = false;
      any = true; hit = t;
    }
    if (!any) continue;
    if (first < 0) { first = r; from = hit; } else if (r !== last || hit !== from + (r - first)) plain = false;
    last = r + 1;
  }
  return first < 0 ? null : {first, last, plain, from};
}
