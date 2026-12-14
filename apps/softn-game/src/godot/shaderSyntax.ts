import { Color } from 'three';
import type { UniformInput } from '@softn/game';

// Use an independent counter for each supported loop. Even if a shader passes
// its own index to an inout helper, it cannot extend the loop's lifetime.
export function boundedLoops(source: string) {
  if (/\bgdLoop\d+\b/.test(source)) throw new Error('reserved loop name');
  const word = /\bfor\b/g;
  const header = /^for\s*\(\s*int\s+([A-Za-z_]\w*)\s*=\s*(-?\d+)\s*;\s*\1\s*(<=?|>=?)\s*(-?\d+)\s*;\s*(?:(\+\+|--)\s*\1|\1\s*(\+\+|--))\s*\)\s*\{/;
  let start = 0, output = '', id = 0, total = 0;
  for (let found = word.exec(source); found; found = word.exec(source)) {
    const match = header.exec(source.slice(found.index));
    if (!match) throw new Error('expected an integer for loop with constant bounds');
    const [, index, a, op, b, prefix, suffix] = match;
    const up = op.startsWith('<');
    const count = (up ? Number(b) - Number(a) : Number(a) - Number(b)) + Number(op.endsWith('='));
    if (up !== ((prefix || suffix) === '++') || Math.abs(Number(a)) > 100000 || Math.abs(Number(b)) > 100000 ||
        count < 0 || count > 64 || (total += count) > 128 || id >= 8) throw new Error('invalid or oversized shader loop');
    const bodyStart = found.index + match[0].length;
    let end = bodyStart, depth = 1;
    while (end < source.length && depth) {
      if (source[end] === '{') depth++;
      if (source[end++] === '}') depth--;
    }
    if (depth || /\bfor\b/.test(source.slice(bodyStart, end))) throw new Error('nested or unclosed shader loop');
    const counter = 'gdLoop' + id++;
    output += source.slice(start, found.index) + 'for (int ' + counter + ' = 0; ' + counter + ' < ' + count +
      '; ++' + counter + ') {\n  int ' + index + ' = ' + Number(a) + (up ? ' + ' : ' - ') + counter + ';\n' +
      source.slice(bodyStart, end);
    start = word.lastIndex = end;
  }
  return output + source.slice(start);
}

function components(raw: string) {
  return raw.split(',').map(field => {
    const value = field.trim();
    if (value === 'true' || value === 'false') return Number(value === 'true');
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?[uf]?$/.test(value)) throw new Error('expected a numeric uniform');
    const n = Number(value.replace(/[uf]$/, ''));
    if (!Number.isFinite(n)) throw new Error('invalid uniform');
    return n;
  });
}

// Studio exposes numbers and 2–4 component float vectors. Keep matrix
// columns editable as individual uniforms and reconstruct the typed value.
export function addUniform(uniforms: Record<string, UniformInput>, type: string, key: string, raw: string, color: boolean) {
  const name = 'gd_' + key;
  let header = '';
  function add(type: string, name: string, value: UniformInput) {
    if (Object.hasOwn(uniforms, name)) throw new Error('duplicate uniform ' + name);
    uniforms[name] = value;
    header += 'uniform ' + type + ' ' + name + ';\n';
  }
  let access = name;
  if (type === 'bool') {
    if (!['true', 'false', ''].includes(raw)) throw new Error('invalid boolean uniform');
    add(type, name, raw === 'true');
  } else if (/^(?:float|u?int)$/.test(type)) {
    const values = components(raw || '0');
    if (values.length !== 1) throw new Error('expected a scalar uniform');
    add(type, name, values[0]);
  } else if (/^mat[234]$/.test(type)) {
    const n = Number(type.slice(-1));
    const args = /^(mat[234]|Basis|Projection|Transform3D|Transform2D)\s*\((.*)\)$/s.exec(raw || type + '(1.0)');
    if (!args) throw new Error('expected a matrix literal');
    const values = components(args[2].replace(/\bvec[234]\s*\(([^()]*)\)/g, '$1'));
    const columns: string[] = [];
    for (let i = 0; i < n; i++) {
      const column = name + '_col' + i;
      const vector = Array.from({ length: n }, (_, row) => {
        if (values.length === 1) return row === i ? values[0] : 0;
        if (args[1] === 'Basis' && values.length === 9 && n === 3) return values[row * n + i];
        if (args[1] === 'Transform3D' && values.length === 12 && n === 4) {
          if (row === 3) return Number(i === 3);
          return i === 3 ? values[9 + row] : values[row * 3 + i];
        }
        if (args[1] === 'Transform2D' && values.length === 6 && n === 3) {
          return row === 2 ? Number(i === 2) : values[i * 2 + row];
        }
        if (values.length !== n * n) throw new Error('invalid matrix size');
        return values[i * n + row];
      });
      add('vec' + n, column, vector);
      columns.push(column);
    }
    access = type + '(' + columns.join(', ') + ')';
  } else {
    const n = Number(type.slice(-1));
    const args = /^(?:[iub]?vec[234]|Vector[234]i?|Color)\s*\(([^()]*)\)$/.exec(raw);
    const values = args ? components(args[1]) : raw ? [] : [0];
    if (values.length === 1) while (values.length < n) values.push(values[0]);
    if (n === 3 && raw.startsWith('Color') && values.length === 4) values.pop();
    if (values.length !== n) throw new Error('expected a literal ' + type + ' uniform');
    if (color && n >= 3) {
      const c = new Color().fromArray(values).convertSRGBToLinear();
      values.splice(0, 3, c.r, c.g, c.b);
    }
    add('vec' + n, name, values);
    if (!type.startsWith('vec')) access = type + '(' + name + ')';
  }
  return { header, access };
}
