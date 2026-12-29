import assert from 'node:assert/strict';
import test from 'node:test';
import { importCircles, noImportCirclesPlugin } from './import-circles.mjs';

const circles = (files) => importCircles(new Map(Object.entries(files))).map((circle) => circle.sort());

test('finds files that import each other, by whatever way round', () => {
  assert.deepEqual(circles({ page: ['scene', 'three'], scene: ['project', 'three'], project: ['engine'], engine: ['page'], three: [] }), [['engine', 'page', 'project', 'scene']]);
  assert.deepEqual(circles({ a: ['b'], b: ['a', 'c'], c: ['d'], d: ['c'] }).sort(), [['a', 'b'], ['c', 'd']]);
});

test('takes two ways to one file for what they are, and does not follow a file from elsewhere', () => {
  assert.deepEqual(circles({ page: ['left', 'right', 'https://example.org/x.js'], left: ['shared'], right: ['shared', 'left'], shared: [] }), []);
});

test('stops the build, and says which files', () => {
  const chunk = (fileName, imports, dynamicImports = []) => [fileName, { type: 'chunk', fileName, imports, dynamicImports }];
  const build = (...files) => noImportCirclesPlugin().generateBundle.call({ error: (why) => { throw new Error(why); } }, {}, Object.fromEntries([...files, ['page.css', { type: 'asset', fileName: 'page.css' }]]));
  assert.throws(() => build(chunk('scene.js', ['project.js']), chunk('project.js', ['scene.js'])), /import each other.*(scene\.js, project\.js|project\.js, scene\.js)/);
  // What is asked for later may well import the page that asks: the page has run by then.
  assert.doesNotThrow(() => build(chunk('page.js', [], ['later.js']), chunk('later.js', ['page.js'])));
});
