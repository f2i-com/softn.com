/** How the harnesses here sum up what they measured, and what they say of where it was measured. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { repoRoot } from '../lib/paths.mjs';

const numbers = (values) => values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);

/** By nearest rank, so a p90 of five runs is a run that happened, not one worked out between two. */
export function quantile(values, q) {
  const xs = numbers(values);
  return xs.length === 0 ? null : xs[Math.min(xs.length - 1, Math.max(0, Math.ceil(q * xs.length) - 1))];
}

/** Below this many samples a p90 or p95 is one of the slowest few runs, and says little of the rest. */
export const FEW_SAMPLES = 20;

export function stats(values) {
  const xs = numbers(values);
  if (xs.length === 0) return null;
  return { median: quantile(xs, 0.5), p90: quantile(xs, 0.9), p95: quantile(xs, 0.95), min: xs[0], max: xs.at(-1), n: xs.length, few: xs.length < FEW_SAMPLES };
}

/**
 * By how much the median went up or down. A few samples say so only when every one of them is on
 * the same side of every one from before; otherwise it is as likely to be the computer.
 */
export function change(before, after) {
  if (!before || !after || before.median === 0) return '';
  if ((before.few || after.few) && before.min <= after.max && after.min <= before.max) return before.median === after.median ? 'same' : 'not clear';
  const by = (after.median / before.median - 1) * 100;
  return Math.abs(by) < 3 ? 'same' : `${by > 0 ? '+' : '−'}${Math.abs(by).toFixed(0)}%`;
}

/** The machine and the source, with nothing in it that names a person or a folder. */
export function machine() {
  const git = (...args) => {
    const said = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
    return said.status === 0 ? said.stdout.trim() : null;
  };
  return {
    package: JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version,
    git: { revision: git('rev-parse', '--short', 'HEAD'), branch: git('rev-parse', '--abbrev-ref', 'HEAD'), dirty: git('status', '--porcelain') !== '' },
    node: process.version,
    os: `${os.platform()} ${os.release()}`,
    cpu: os.cpus()[0]?.model?.trim() ?? null,
    cores: os.cpus().length,
    memoryGb: Math.round(os.totalmem() / 1024 ** 3),
  };
}
