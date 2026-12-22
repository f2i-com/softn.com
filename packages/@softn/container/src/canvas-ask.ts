/**
 * What a canvas answers at once, asked of one of the Worker's own that nobody draws on: how
 * wide a text is, whether a point is in a path, how a browser writes a colour. The app's
 * canvas is on the page, a thread away, and its side has no fonts and no geometry.
 *
 * Nothing here is more than the app sees of its own page already (a text's width is the size
 * of a <span> with it).
 */
import { base64ToBytes, resolveVfsPath } from './archive';
import { replayCanvasCommands } from './canvas-replay';
import { extractFontFaces } from './css-policy';
import { canvasPropertyAllowed } from './host-policy';
import type { Canvas2DCmd } from './types';

/** What of a text's metrics the app is given, in the order guest-canvas-and-ext.ts names them. */
const METRICS = [
  'width', 'actualBoundingBoxLeft', 'actualBoundingBoxRight', 'fontBoundingBoxAscent', 'fontBoundingBoxDescent', 'actualBoundingBoxAscent',
  'actualBoundingBoxDescent', 'emHeightAscent', 'emHeightDescent', 'hangingBaseline', 'alphabeticBaseline', 'ideographicBaseline',
] as const;

const PATH_COMMANDS = new Set(['moveTo', 'lineTo', 'arc', 'arcTo', 'ellipse', 'rect', 'roundRect', 'quadraticCurveTo', 'bezierCurveTo', 'closePath', 'save', 'restore', 'transform', 'setTransform']);

type Six = [number, number, number, number, number, number];

export class CanvasAsk {
  private ctx: OffscreenCanvasRenderingContext2D | null | undefined;
  private fontsLoading = 0;

  /** The answer, or null where this browser gives a Worker no canvas. */
  answer(what: string, about: string, more: string): unknown {
    const ctx = this.fresh();
    if (!ctx) return null;
    if (what === 'measure') return this.measure(ctx, JSON.parse(about) as [string[], unknown[]], more);
    if (what === 'in') return this.isIn(ctx, JSON.parse(about) as [Six, Six, number, number, CanvasFillRule, unknown[] | null], JSON.parse(more) as Canvas2DCmd[]);
    if (what === 'say') return this.written(ctx, about, more);
    return null;
  }

  /**
   * The app's own fonts, for the Worker's canvases: a text is measured in the font the page
   * draws it in. They are read as the app starts, from its files; until they are, a text is
   * measured in the next font it names, as in a browser.
   */
  loadFonts(texts: Readonly<Record<string, string>>, files: Readonly<Record<string, Uint8Array>>): void {
    const fonts = (globalThis as { fonts?: { add(face: FontFace): unknown } }).fonts;
    if (typeof FontFace !== 'function' || !fonts) return;
    for (const [path, text] of Object.entries(texts)) {
      if (!/\.(?:css|html?)$/i.test(path) || !/@font-face/i.test(text)) continue;
      const css = /\.css$/i.test(path) ? text : [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((found) => found[1]).join('\n');
      for (const rule of extractFontFaces(css).matchAll(/\{([^}]*)\}/g)) this.loadFont(fonts, rule[1], path, files);
    }
  }

  private loadFont(fonts: { add(face: FontFace): unknown }, rule: string, path: string, files: Readonly<Record<string, Uint8Array>>): void {
    const said = (name: string) => new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*((?:"[^"]*"|'[^']*'|\\([^)]*\\)|[^;])*)`, 'i').exec(rule)?.[1].trim();
    const family = said('font-family')?.replace(/^(["'])(.*)\1$/, '$2');
    if (!family) return;
    try {
      const file = [...(said('src') ?? '').matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi)]
        .map(([, , address]) => /^data:/i.test(address) ? base64ToBytes(/;base64,(.*)$/is.exec(address)?.[1] ?? '') : files[resolveVfsPath(address, path) ?? ''])
        .find((bytes) => bytes instanceof Uint8Array && bytes.length > 0);
      if (!file) return;
      const face = new FontFace(family, file.slice().buffer as ArrayBuffer, {
        style: said('font-style'), weight: said('font-weight'), stretch: said('font-stretch'), unicodeRange: said('unicode-range'),
      });
      this.fontsLoading++;
      face.load().then((loaded) => void fonts.add(loaded), () => undefined).finally(() => { this.fontsLoading--; });
    } catch {
      // A rule the browser would not take either.
    }
  }

  /** The canvas, as new: whatever was left of the last question is gone. */
  private fresh(): OffscreenCanvasRenderingContext2D | null {
    if (this.ctx === undefined) {
      try {
        this.ctx = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true }) : null;
      } catch {
        this.ctx = null;
      }
    } else if (this.ctx) this.ctx.canvas.width = 1;
    return this.ctx;
  }

  private measure(ctx: OffscreenCanvasRenderingContext2D, [names, values]: [string[], unknown[]], text: string): Array<number | null> {
    names.forEach((name, i) => {
      if (canvasPropertyAllowed(name, values[i])) (ctx as unknown as Record<string, unknown>)[name] = values[i];
    });
    const metrics = ctx.measureText(text) as unknown as Record<string, number | undefined>;
    const said: Array<number | null> = METRICS.map((name) => metrics[name] ?? null);
    // One more than there are: not to be kept, a font is on its way.
    if (this.fontsLoading > 0) said.push(null);
    return said;
  }

  private isIn(ctx: OffscreenCanvasRenderingContext2D, [from, now, x, y, rule, pen]: [Six, Six, number, number, CanvasFillRule, unknown[] | null], steps: Canvas2DCmd[]): boolean {
    ctx.setTransform(...from);
    replayCanvasCommands(ctx, steps.filter((step) => PATH_COMMANDS.has(step[0])), () => null);
    ctx.setTransform(...now);
    if (!pen) return ctx.isPointInPath(x, y, rule);
    ctx.lineWidth = Number(pen[0]);
    ctx.lineCap = pen[1] as CanvasLineCap;
    ctx.lineJoin = pen[2] as CanvasLineJoin;
    ctx.miterLimit = Number(pen[3]);
    ctx.setLineDash(pen[4] as number[]);
    ctx.lineDashOffset = Number(pen[5]);
    return ctx.isPointInStroke(x, y);
  }

  /** A colour or a font as the browser writes it; false for one it does not take. */
  private written(ctx: OffscreenCanvasRenderingContext2D, name: string, value: string): string | false {
    const prop = name === 'font' ? 'font' : 'fillStyle';
    const [one, two] = prop === 'font' ? ['11px serif', '12px serif'] : ['#010203', '#030201'];
    ctx[prop] = one;
    ctx[prop] = value;
    const said = String(ctx[prop]);
    if (said !== one) return said;
    // It is what was there before, or it was not taken.
    ctx[prop] = two;
    ctx[prop] = value;
    return ctx[prop] === one ? one : false;
  }
}
