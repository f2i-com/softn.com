import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const WEBROOT = path.resolve(__dirname, '../dist/webroot');

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

describe('the zero-React private single-app build graph', () => {
  it('ships zero React, zero ReactDOM, zero @softn/components, and zero zxing_reader in dist/webroot/', () => {
    expect(fs.existsSync(WEBROOT), 'Build @softn/single-private first').toBe(true);
    const files = walkFiles(WEBROOT);
    const rels = files.map((f) => path.relative(WEBROOT, f).replace(/\\/g, '/'));

    expect(rels.some((r) => /vendor-react|react-dom/i.test(r))).toBe(false);
    expect(rels.some((r) => /zxing_reader/i.test(r))).toBe(false);

    const jsFiles = files.filter(
      (f) => f.endsWith('.js') && !f.includes(`${path.sep}container-runtime${path.sep}`) && !path.basename(f).startsWith('guest-react-vendor-')
    );
    for (const file of jsFiles) {
      const code = fs.readFileSync(file, 'utf8');
      expect(code, `${path.basename(file)} must not bundle host React`).not.toContain(
        '__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED'
      );
      expect(code, `${path.basename(file)} must not bundle classic SoftNRenderer`).not.toContain('[SoftNRenderer]');
    }
  });
});
