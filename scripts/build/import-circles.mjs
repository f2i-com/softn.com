/**
 * Built files that import each other in a circle.
 *
 * One of them has to run before what it imports is there, and it gets `undefined` for it: no error and no warning, only
 * a page that is subtly wrong. Game Studio had one of thirteen files. The bundler made it because one `import()` of
 * @softn/game stood beside the ordinary imports of it, and the shader of its lens had the word "undefined" in it, so
 * bloom, fog and shadows in the corners did not draw. The way out is to import a module in one way only.
 */

/** The circles among `files`, a map from each file to the files it imports before it runs. A file is in one at most. */
export function importCircles(files) {
  const order = new Map(), lowest = new Map(), open = [], circles = [];
  const visit = (file) => {
    order.set(file, order.size);
    lowest.set(file, order.get(file));
    open.push(file);
    for (const next of files.get(file)) {
      if (!files.has(next)) continue;
      if (!order.has(next)) visit(next);
      if (open.includes(next)) lowest.set(file, Math.min(lowest.get(file), lowest.get(next)));
    }
    if (lowest.get(file) !== order.get(file)) return;
    const circle = open.splice(open.indexOf(file));
    if (circle.length > 1) circles.push(circle);
  };
  for (const file of files.keys()) if (!order.has(file)) visit(file);
  return circles;
}

/** Stops a build with such a circle in it. */
export function noImportCirclesPlugin() {
  return {
    name: 'softn-no-import-circles',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = new Map(Object.values(bundle).filter((file) => file.type === 'chunk').map((file) => [file.fileName, file.imports]));
      const circles = importCircles(files);
      if (circles.length > 0) this.error(`These built files import each other, so one of them runs before the others are there: ${circles.map((circle) => circle.join(', ')).join('; and ')}. Look for a module that is imported both with import() and without.`);
    },
  };
}
