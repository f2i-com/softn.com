import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { centreOf, keepShadowRoots, openBundle, seeIn, textIn } from '../helpers/container';

test('convert a compressed Blender file and a multi-scene Godot archive through the project picker', async ({ page }) => {
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))), 'Requires WebGL 2.');
  const click = async (name: string) => page.getByRole('button', { name, exact: true }).click();
  const pick = async (type: string, button: string, path: string) => {
    await click('Project menu');
    await click('Import ' + type);
    const pending = page.waitForEvent('filechooser');
    await click(button);
    await (await pending).setFiles(resolve('examples/game-studio', path));
  };
  await pick('Blender', 'Choose .blend file', 'lighthouse.blend');
  await expect(page.getByText('84 objects')).toBeVisible();
  await expect(page.getByText('Scene camera',{exact:true})).toBeVisible();
  await click('Open converted scene');
  await expect(page.locator('.tree .row.child')).toHaveCount(84);
  await expect(page.getByRole('button', { name: 'Edit mesh', exact: true })).toBeVisible();
  await click('Scene settings');
  // A 50 mm lens, 36 mm sensor width and a 16:9 image yield 22.895° vertically.
  await expect(page.getByLabel('Vertical FOV value')).toHaveValue('22.895');
  await expect(page.getByLabel('Position Z',{exact:true})).toHaveValue('15');
  await pick('Godot', 'Choose ZIP or files', 'Marble-Drop.zip');
  await expect(page.getByText('4 bodies')).toBeVisible();
  const entry = page.getByLabel('Entry scene');
  await entry.selectOption({ index: 1 });
  await expect(page.getByText('1 body')).toBeVisible();
  await entry.selectOption({ index: 0 });
  await expect(page.getByText('4 bodies')).toBeVisible();
  await click('Open converted scene');
  await expect(page.locator('.tree .row.child')).toHaveCount(4);
  await click('Play');
  await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toBe('Scene preview');
});

test('convert a Blender armature and play a binary Godot script and shader through export', async ({ page }) => {
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))), 'Requires WebGL 2.');
  const click = async (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Project menu');
  await click('Import Blender');
  await page.getByRole('button', { name: /Try Sailboat/ }).click();
  await expect(page.getByText('1 rigged')).toBeVisible();
  await expect(page.getByText('2 shaded')).toBeVisible();
  await click('Open converted scene');
  await page.locator('button.node').filter({ hasText: 'Sunset sail' }).click();
  await click('Edit rig');
  await expect(page.getByLabel('Bone name')).toHaveValue('Foot');
  await click('Close dialog');
  await click('Project menu');
  await click('Import Godot');
  await page.getByRole('button', { name: /Try Crystal Isles/ }).click();
  await expect(page.getByLabel('Entry scene')).toHaveValue('Crystal-Isles/isles.scn');
  await expect(page.getByText('Script included')).toBeVisible();
  await expect(page.getByText('1 shaded')).toBeVisible();
  await click('Open converted scene');
  await click('Script');
  const editor = page.getByLabel('Game script');
  const script = await editor.inputValue();
  expect(script).toContain('self.rotation.y +=');
  // Instrument the generated callback so an unchanged transform or a plain
  // fallback material cannot pass by merely mounting the guest.
  await editor.fill(script.replace('    _process(dt);', `    const before = self.rotation.y;
    _process(dt);
    if (self.rotation.y !== before && self.material.fragmentShader.includes("gd_tint")) {
      document.getElementById("message").textContent = "Crystal moves";
    }`));
  await click('Play');
  await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toBe('Crystal moves');
  await click('Stop');
  const download = page.waitForEvent('download');
  await click('Share');
  await page.getByRole('button', { name: /^Download \.softn/ }).click();
  const file = await download;
  await openBundle(page, file.suggestedFilename(), await readFile(await file.path()));
  await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toBe('Crystal moves');
});

test('edit an imported stack and node graph, reopen the source and run the evaluated result in ZIPP', async ({ page }) => {
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))), 'Requires WebGL 2.');
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const deck = () => page.locator('button.node').filter({ hasText: 'Deck' }).click();
  await click('Project menu');
  await click('Import Blender');
  await page.getByRole('button', { name: /Try Sailboat/ }).click();
  await expect(page.getByText('7 with modifiers')).toBeVisible();
  await expect(page.getByText('2 material graphs')).toBeVisible();
  await click('Open converted scene');
  await deck();
  await page.getByLabel('Count', { exact: true }).fill('5');
  await click('Edit mesh');
  await expect(page.getByText(/Control mesh · Face/)).toBeVisible();
  await click('Done');
  await click('Edit material nodes');
  const graph = page.getByRole('dialog');
  await graph.getByLabel('Add material node').selectOption('Time');
  await graph.getByLabel('Time output Seconds').dragTo(graph.getByLabel('Noise input Scale'));
  await expect(graph.locator('.mat-wires g')).toHaveCount(3);
  await expect(graph.locator('.mat-status')).toContainText('Compiled');
  await click('Color ramp output Color');
  await click('Noise input Scale');
  await expect(graph.locator('.mat-status')).toContainText('loop');
  await graph.getByLabel('Material preset').selectOption('Wave');
  await graph.getByRole('button', { name: 'Sphere', exact: true }).click();
  await expect(graph.locator('.mat-status')).toContainText('Compiled');
  await click('Apply material');
  await click('Project menu');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /Save project/ }).click();
  const source = await download;
  await click('Project menu');
  await click('New scene');
  await click('Empty');
  await click('Project menu');
  const open = page.waitForEvent('filechooser');
  await click('Open project');
  await (await open).setFiles({ name: 'edited.game.json', mimeType: 'application/json', buffer: await readFile(await source.path()) });
  await deck();
  await expect(page.getByLabel('Count', { exact: true })).toHaveValue('5');
  await click('Edit material nodes');
  await expect(graph.locator('.mat-wires g')).toHaveCount(3);
  await expect(graph.getByLabel('Time output Seconds')).toBeVisible();
  await click('Close dialog');
  await click('Script');
  await page.getByLabel('Game script').fill(`export function update(game) {
    const deck = game.project.nodes.find(n => n.name === 'Deck');
    const sail = game.project.nodes.find(n => n.name === 'Sunset sail');
    const state = game.animationState(sail.id);
    if (deck.mesh.faces.length === 60 && !deck.modifiers && !deck.shader.graph &&
        state.keys.length > 20 && state.playing && state.time > 0 &&
        game.objects.get(deck.id).material.fragmentShader.includes('time * vec3(2.0)')) {
      document.getElementById('message').textContent = 'Animated sail and deck';
    }
  }`);
  await click('Play');
  await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toBe('Animated sail and deck');
});

test.describe('linked assets and physics', () => {
  test.beforeEach(async ({ page }) => {
    await keepShadowRoots(page);
    await page.goto('/game/');
    test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
      typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))), 'Requires WebGL 2.');
  });

  test('change the surface scatter seed in Mosslight Hollow and play the generated spots in ZIPP',async({page})=>{
    const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
    await click('Project menu');
    await click('Import Blender');
    await page.getByRole('button',{name:/Try Mosslight Hollow/}).click();
    await expect(page.getByText('2 with modifiers')).toBeVisible();
    await click('Open converted scene');
    const section=page.locator('.modifiers');
    await expect(section).toContainText(/2.508 result vertices/);
    await section.getByLabel('Seed',{exact:true}).fill('7');
    await expect(section).toContainText(/2.660 result vertices/);
    await click('Edit geometry graph');
    const panel=page.getByRole('dialog',{name:'Geometry Nodes'});
    await panel.getByRole('button',{name:/Poisson scatter geometry/}).click();
    await expect(panel.getByLabel('method mode')).toHaveValue('1');
    await expect(panel.getByLabel('Connect seed',{exact:true}).locator('option:checked')).toContainText('Seed');
    await click('Done');
    await click('Script');
    await page.getByLabel('Game script').fill(`export function update(game) {
      const spots=game.project.nodes.find(n=>n.name==='Amber freckles');
      if(!spots.modifiers && spots.mesh.vertices.length===2660 && spots.mesh.faces.length===3150 &&
          game.motionState().time>0) document.getElementById('message').textContent='Mosslight ready';
    }`);
    await click('Play');
    await expect.poll(()=>textIn(page,'#message'),{timeout:30000}).toBe('Mosslight ready');
  });

  test('sweep a curve and edit native Bézier handles in Celestial Loom before ZIPP playback', async ({page})=>{
    const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
    await click('Project menu');
    await click('Import Blender');
    await page.getByRole('button',{name:/Try Celestial Loom/}).click();
    await expect(page.getByText('4 with modifiers')).toBeVisible();
    await click('Open converted scene');
    await page.getByLabel('Beads',{exact:true}).fill('17');
    await expect(page.locator('.modifiers')).toContainText(/1.410 result vertices/);
    await page.locator('button.node').filter({hasText:'Meridian 0'}).click();
    await click('Edit geometry graph');
    const panel=page.getByRole('dialog',{name:'Geometry Nodes'});
    await panel.getByRole('button',{name:/Spline path/}).click();
    await expect(panel.locator('.gn-spline')).toBeVisible();
    await click('Split segment');
    await panel.getByLabel('Right handle Z',{exact:true}).fill('2.5');
    await expect(panel).toContainText('488 vertices');
    await click('Done');
    await click('Script');
    await page.getByLabel('Game script').fill(`export function update(game) {
      const wire=game.project.nodes.find(n=>n.name==='Aster helix');
      const arch=game.project.nodes.find(n=>n.name==='Meridian 0');
      if (!wire.modifiers && wire.mesh.vertices.length===1410 && arch.mesh.vertices.length===488 &&
          game.motionState().time>0) document.getElementById('message').textContent='Celestial curves ready';
    }`);
    await click('Play');
    await expect.poll(()=>textIn(page,'#message'),{timeout:30000}).toBe('Celestial curves ready');
  });

  test('edit a shared Geometry Nodes group in Coral Foundry and play its realized mesh in ZIPP', async ({ page }) => {
    const click = (name:string) => page.getByRole('button',{name,exact:true}).click();
    await click('Project menu');
    await click('Import Blender');
    await page.getByRole('button',{name:/Try Coral Foundry/}).click();
    await expect(page.getByText('4 with modifiers')).toBeVisible();
    await click('Open converted scene');
    await page.getByLabel('Petals',{exact:true}).fill('10');
    await expect(page.locator('.modifiers')).toContainText(/1.120 result vertices/);
    await click('Edit geometry graph');
    const panel=page.getByRole('dialog',{name:'Geometry Nodes'});
    await panel.getByLabel('Geometry group').selectOption({label:'Crown'});
    await panel.getByRole('button',{name:/Mesh circle/}).click();
    await panel.getByLabel('Connect count',{exact:true}).selectOption('');
    await panel.getByRole('spinbutton',{name:'count',exact:true}).fill('7');
    await expect(panel).toContainText('784 vertices');
    await click('Done');
    await click('Script');
    await page.getByLabel('Game script').fill(`export function update(game) {
      const flower=game.project.nodes.find(n=>n.name==='Anemone');
      if(!flower.modifiers && flower.mesh.vertices.length===784 && flower.mesh.faces.length===700) {
        document.getElementById('message').textContent='Two seven-petal crowns';
      }
    }`);
    await click('Play');
    await expect.poll(()=>textIn(page,'#message'),{timeout:30000}).toBe('Two seven-petal crowns');
  });

  test('edit a linked Blender array and keep the constrained rig on save and reload', async ({ page }) => {
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
    const select = (name: string) => page.locator('button.node').filter({ hasText: new RegExp('^' + name + '$') }).click();
    const save = async () => {
      await click('Project menu');
      const pending = page.waitForEvent('download');
      await page.getByRole('button', { name: /Save project/ }).click();
      return readFile(await (await pending).path());
    };
    await click('Project menu');
    await click('Import Blender');
    await page.getByRole('button', { name: /Try Windmill/ }).click();
    await expect(page.getByText(/constraints are live/)).toBeVisible();
    await click('Open converted scene');
    const original = JSON.parse((await save()).toString());
    await select('Hub');
    await page.getByLabel('Rotation Z', { exact: true }).fill('60');
    const bytes = await save();
    const after = JSON.parse(bytes.toString());
    for (const name of ['Blades','Timber','Tips']) {
      const matches = (node: { name: string }) => node.name === name;
      expect(after.nodes.find(matches).mesh.vertices).not.toEqual(original.nodes.find(matches).mesh.vertices);
    }
    await click('Project menu');
    await click('New scene');
    await click('Empty');
    await click('Project menu');
    const chooser = page.waitForEvent('filechooser');
    await click('Open project');
    await (await chooser).setFiles({ name: 'windmill.game.json', mimeType: 'application/json', buffer: bytes });
    await select('Blades');
    await expect(page.getByLabel('Object offset').locator('option:checked')).toHaveText('Hub');
    await click('Script');
    await page.getByLabel('Game script').fill(`export function update(game) {
      const ribbon = game.project.nodes.find(n => n.name === 'Ribbon');
      const pose = game.animationState(ribbon.id);
      if (pose.constraints.length >= 3 && pose.keys.length && pose.time > 0) document.getElementById('message').textContent = 'Ribbon plays';
    }`);
    await click('Play');
    await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toBe('Ribbon plays');
  });

  test('retarget a paused IK arm, key its weight and play the crane in ZIPP and in the exported game', async ({ page }) => {
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
    await click('Project menu');
    await click('Import Blender');
    await page.getByRole('button',{name:/Try Beacon/}).click();
    await expect(page.getByText('4 live constraints')).toBeVisible();
    await click('Open converted scene');
    await page.locator('button.node').filter({hasText:/^Arm$/}).click();
    await expect(page.getByLabel('Chain length')).toHaveValue('2');
    await expect(page.getByLabel('Target source').locator('option:checked')).toHaveText('Beacon');
    await click('Key weight · 0.00 s');
    await page.getByLabel('Weight value',{exact:true}).fill('0.9');
    await page.getByRole('slider',{name:'Timeline time'}).press('End');
    await page.getByLabel('Weight value',{exact:true}).fill('1');
    await expect(page.locator('.timeline-weight')).toHaveCount(1);
    await page.getByLabel('Weight value',{exact:true}).fill('0.1');
    await click('Clear keys');
    await click('Move target');
    await page.getByLabel('Position Y',{exact:true}).fill('2.5');
    const play = async () => {
      await expect.poll(() => textIn(page,'#message'),{timeout:30000}).toContain('Guide the beacon');
      await page.keyboard.down('ArrowDown');
      try { await expect.poll(() => textIn(page,'#message'),{timeout:15000}).toContain('Beacon online!'); }
      finally { await page.keyboard.up('ArrowDown'); }
    };
    await click('Play');
    await play();
    await click('Stop');
    const download = page.waitForEvent('download');
    await click('Share');
    await page.getByRole('button', { name: /^Download \.softn/ }).click();
    const file = await download;
    await openBundle(page, file.suggestedFilename(), await readFile(await file.path()));
    await play();
  });

  test('edit a nested shader, preview an intermediate output and export two packed textures', async ({ page }) => {
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
    await click('Project menu');
    await click('Import Blender');
    await page.getByRole('button', { name: /Try Orrery/ }).click();
    await expect(page.getByText('3 material graphs')).toBeVisible();
    await click('Open converted scene');
    await page.locator('button.node').filter({ hasText: 'Azure planet' }).click();
    await click('Edit material nodes');
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Select Voronoi node' }).click();
    await dialog.getByLabel('Scale', { exact: true }).fill('7');
    await dialog.getByLabel('Preview output').selectOption('Distance');
    await expect(dialog.locator('.mat-status')).toContainText('Voronoi');
    await click('Apply material');
    await page.locator('button.node').filter({ hasText: 'Ember moon' }).click();
    await click('Edit material nodes');
    await dialog.getByRole('button', { name: 'Select Image node' }).last().click();
    await expect(dialog.getByLabel('Texture slot')).toHaveValue('1');
    await expect(dialog.getByLabel(/Linear data/)).toBeChecked();
    await click('Apply material');
    await click('Script');
    await page.getByLabel('Game script').fill(`export function start(game) {
      const program = name => game.project.nodes.find(n => n.name === name).shader.program;
      const planet = program('Azure planet'), moon = program('Ember moon');
      if (planet.fragment.includes('studioBump(') && planet.fragment.includes('vec3(7.0)') &&
          moon.texture.width === 64 && moon.maps[0].linear && moon.fragment.includes('texture(imageMap1,')) {
        document.getElementById('message').textContent = 'Layers and maps';
      }
    }`);
    const pending = page.waitForEvent('download');
    await click('Share');
    await page.getByRole('button', { name: /^Download \.softn/ }).click();
    const file = await pending;
    await openBundle(page, file.suggestedFilename(), await readFile(await file.path()));
    await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toBe('Layers and maps');
  });

  test('render an imported Godot screen texture over the blue backdrop in ZIPP', async ({ page }) => {
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
    await click('Project menu');
    await click('Import Godot');
    const pending = page.waitForEvent('filechooser');
    await click('Choose ZIP or files');
    await (await pending).setFiles(resolve('apps/softn-game/test/fixtures/Screen-read.tscn'));
    await expect(page.getByText('1 shaded')).toBeVisible();
    await click('Open converted scene');
    await click('Play');
    await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toBe('Scene preview');

    // Both sample positions have blue geometry behind them. Only the centre
    // pane reads the red section of the screen from 26% of a viewport left.
    const { x, y } = await centreOf(page, '#view');
    const width = Math.round((await seeIn(page, '#view'))!.width * .2);
    const clip = { x: Math.floor(x), y: Math.floor(y), width, height: 1 };
    await expect.poll(async () => {
      const png = await page.screenshot({ clip, scale: 'css', type: 'png' });
      return page.evaluate(async bytes => {
        const bitmap = await createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: 'image/png' }));
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = 1;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        return [0, canvas.width - 1].map(column => {
          const [r,g,b] = ctx.getImageData(column, 0, 1, 1).data;
          if (r > 120 && g < 80 && b < 80) return 'red';
          if (b > 120 && g < 80 && r < 80) return 'blue';
          return [r,g,b];
        });
      }, Array.from(png));
    }, { timeout: 30000 }).toEqual(['red', 'blue']);
  });

  test('fire scene connections, a timer and mapped key events in a Godot binary scene', async ({ page }) => {
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
    await click('Project menu');
    await click('Import Godot');
    await page.getByRole('button', { name: /Try Signal Relay/ }).click();
    await expect(page.getByLabel('Entry scene')).toHaveValue('Signal-Relay/relay.scn');
    await click('Open converted scene');
    await click('Script');
    const editor = page.getByLabel('Game script');
    const script = await editor.inputValue();
    await editor.fill(script.replace('  prior = new Set(game.keys);', `  prior = new Set(game.keys);
      const read = name => game.objects.get(game.project.nodes.find(n => n.name === name).id);
      const ball = read('Receiver').position;
      document.getElementById('message').textContent = [ball.x,ball.y,read('Beacon').visible,game.keys.has('b')].join('/');`));
    await click('Play');
    await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toBe('-3/5/false/false');
    for (let x = -2; x <= 2; x++) {
      await page.keyboard.down('b');
      try { await expect.poll(() => textIn(page, '#message')).toBe([x,5,x === 2,true].join('/')); }
      finally { await page.keyboard.up('b'); }
      await expect.poll(() => textIn(page, '#message')).toBe([x,5,x === 2,false].join('/'));
    }
  });

  test('guide a marble to all five markers on the seven-part Tilting Board', async ({ page }) => {
    test.setTimeout(240_000);
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
    await click('Project menu');
    const chooser = page.waitForEvent('filechooser');
    await click('Open project');
    await (await chooser).setFiles(resolve('examples/game-studio/Tilting-Board.game.json'));
    await expect(page.getByText('Tilting Board', { exact: true }).first()).toBeVisible();
    await page.locator('button.node').filter({ hasText: 'Jade board' }).click();
    await expect(page.getByLabel('Collider parts').getByRole('button', { includeHidden: true })).toHaveCount(7);
    await click('Play');
    await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toContain('Tilt right');
    for (const [i, key] of ['d','w','a','w','d'].entries()) {
      await page.keyboard.down(key);
      // Without a graphics chip the marble rolls as slowly as its pictures come.
      try { await expect.poll(() => textIn(page, '#score'), { timeout: 40000 }).toContain((i+1) + ' / 5'); }
      finally { await page.keyboard.up(key); }
    }
    await expect.poll(() => textIn(page, '#message')).toContain('Garden cleared');
  });
});

test('carry the capsule player of the ferry crossing over a ferry and a motorized slider', async ({ page }) => {
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))), 'Requires WebGL 2.');
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Project menu');
  const chooser = page.waitForEvent('filechooser');
  await click('Open project');
  await (await chooser).setFiles(resolve('examples/game-studio/Ferry-Crossing.game.json'));
  await expect(page.getByText('Ferry Crossing', { exact: true }).first()).toBeVisible();
  await click('Play');
  await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toContain('board the ferry');
  await page.keyboard.down('d');
  try {
    await expect.poll(() => textIn(page, '#score'), { timeout: 35000 }).toContain('3 / 4');
    await expect.poll(() => textIn(page, '#message'), { timeout: 25000 }).toContain('Space');
    await page.keyboard.down('Space');
    try { await expect.poll(() => textIn(page, '#score')).toContain('4 / 4'); }
    finally { await page.keyboard.up('Space'); }
  } finally { await page.keyboard.up('d'); }
});

test('exercise motorized flippers with the controls of the hinge table in ZIPP', async ({ page }) => {
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))), 'Requires WebGL 2.');
  const click = async (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Project menu');
  const chooser = page.waitForEvent('filechooser');
  await click('Open project');
  await (await chooser).setFiles(resolve('examples/game-studio/Hinge-Table.game.json'));
  await expect(page.getByRole('button', { name: 'Left flipper', exact: true })).toBeVisible();
  await click('Script');
  const editor = page.getByLabel('Game script');
  const script = await editor.inputValue();
  await editor.fill(script.replace('export function update(', 'function tableUpdate(') + `
export function update(game, dt) {
  tableUpdate(game, dt);
  if (game.keys.has("a") && Math.abs(game.physics.hingeAngle("left")) > 10) {
    document.getElementById("message").textContent = "Flipper raised";
  }
}`);
  await click('Play');
  await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toContain('Space to launch');
  await page.keyboard.down('Space');
  try { await expect.poll(() => textIn(page, '#message')).toBe('Left and right for the flippers'); }
  finally { await page.keyboard.up('Space'); }
  await page.keyboard.down('a');
  try { await expect.poll(() => textIn(page, '#message')).toBe('Flipper raised'); }
  finally { await page.keyboard.up('a'); }
  await page.keyboard.press('r');
  await expect.poll(() => textIn(page, '#score')).toContain('0/3 lit');
});

test('bind a new rig, key a joint and compile a full GLSL shader for ZIPP', async ({ page }) => {
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))), 'Requires WebGL 2.');
  const click = async (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Project menu');
  await click('New scene');
  await click('Empty');
  await click('Primitives');
  await click('Sphere');
  await click('Create rig');
  await click('Add bone');
  await page.getByLabel('Bone name').fill('Tip');
  await click('Weights');
  await page.getByLabel('Influence value').fill('0.35');
  await click('Bind skin');
  await expect(page.getByText('glTF 2.0 · 3 bones · 0 clips')).toBeVisible();
  await page.getByLabel('Bone', { exact: true }).selectOption('1');
  await click('Key pose');
  await page.getByLabel('Time (s) value').fill('1');
  await page.getByLabel('Pose rotation Z').fill('40');
  await click('Edit rig');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Tip', exact: true })).toBeVisible();
  await click('Bind skin');
  await click('Primitives');
  await click('Cube');
  await click('Open GLSL editor');
  const fragment = page.getByLabel('fragment source');
  await fragment.fill('void main(){ broken; }');
  await click('Compile');
  await expect(page.locator('.compiler-output')).toContainText('broken');
  await fragment.fill('out vec4 rgb; void main(){ rgb = vec4(0.1,0.9,0.4,1.0); }');
  await click('Apply program');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await click('Script');
  await page.getByLabel('Game script').fill(`export function start(game) {
    const pose = game.animationState('sphere1');
    const material = game.objects.get('box1').material;
    if (pose.keys.length === 2 && material.fragmentShader.includes('out vec4 rgb')) {
      document.getElementById('message').textContent = 'Rig and program loaded';
    }
  }`);
  await click('Play');
  await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toBe('Rig and program loaded');
  await click('Stop');
  const pending = page.waitForEvent('download');
  await click('Share');
  await page.getByRole('button', { name: /^Download \.softn/ }).click();
  const file = await pending;
  await openBundle(page, file.suggestedFilename(), await readFile(await file.path()));
  await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toBe('Rig and program loaded');
});

test('edit a mesh, play through ZIPP and reopen the exported game in SoftN Web', async ({ page }) => {
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1, 1).getContext('webgl2'))),
    'The game editor requires WebGL 2 and the worker renderer needs OffscreenCanvas.');

  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Primitives').click();
  await button('Cube').click();
  await button('Edit mesh').click();
  await button('Extrude').click();
  await button('Inset').click();
  await expect(page.getByText('of 14', { exact: false })).toBeVisible();
  await button('Done').click();
  await page.getByLabel('Position X', { exact: true }).fill('3');
  await button('Script').click();
  await page.getByLabel('Script language').selectOption('ts');
  await page.getByLabel('Game script').fill(`export function start(game: any) {
    document.getElementById('message').textContent = game.objects.size + ' objects';
  }`);
  await button('Play').click();
  await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toBe('13 objects');
  await page.keyboard.down('w');
  try {
    await expect.poll(() => textIn(page, '#score')).toContain('1 / 5');
  } finally {
    await page.keyboard.up('w');
  }
  await button('Stop').click();
  const pending = page.waitForEvent('download');
  await button('Share').click();
  await page.getByRole('button', { name: /^Download \.softn/ }).click();
  const file = await pending;
  expect(file.suggestedFilename()).toBe('Maple Shrine.softn');
  await openBundle(page, file.suggestedFilename(), await readFile(await file.path()));
  await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toBe('13 objects');
  await expect.poll(() => textIn(page, '#score')).toContain('0 / 5');
});

test('animate a textured model, edit GLSL, launch a body from Logic and replay the archive', async ({ page }) => {
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas !== 'undefined' && new OffscreenCanvas(1, 1).getContext('webgl2'))),
    'WebGL 2 and worker OffscreenCanvas are required.');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const choose = async (id: string) => page.locator('button.node[title="' + id + '"]').click();
  await button('Project menu').click();
  await button('Load Flutter Meadow').click();
  await choose('butterfly');
  await expect(page.getByText('glTF 2.0 · 3 bones · 1 clip')).toBeVisible();
  await page.getByLabel('Clip', { exact: true }).selectOption('-1');
  await page.getByLabel('Bone', { exact: true }).selectOption('1');
  await button('Key pose').click();
  await page.getByLabel('Time (s) value').fill('1');
  await page.getByLabel('Pose rotation Z').fill('-65');
  await choose('pond');
  await page.getByLabel('Shader', { exact: true }).selectOption('Custom');
  await page.getByLabel('Colour expression').fill('missing()');
  await button('Apply shader').click();
  await expect(page.locator('.glsl-error')).toBeVisible();
  await page.getByLabel('Colour expression').fill('vec3(1., 0.3, 0.8)');
  await button('Apply shader').click();
  await expect(page.locator('.glsl-error')).toHaveCount(0);
  await choose('meadow');
  await button('Sculpt terrain').click();
  const canvas = page.locator('.canvas-frame canvas');
  const { width, height } = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: width * .5, y: height * .52 } });
  await button('Done sculpting').click();
  await button('Logic').click();
  await page.locator('.logic-params label').filter({ hasText: 'Key' }).locator('select').selectOption('p');
  await button('Script').click();
  await page.getByLabel('Game script').fill(`let launched = false;
export function update(game) {
  const state = game.animationState('butterfly');
  // Hold the ball at rest until input. Otherwise an impulse of 6 can arrive
  // during free fall at -5 and never reach the launch threshold on a slow GPU.
  if (!game.keys.has('p') && !launched) game.physics.setVelocity('ball', [0, 0, 0]);
  if (game.keys.has('p') && game.physics.velocity('ball')[1] > 3) launched = true;
  const shader = game.objects.get('pond').material.fragmentShader;
  if (state.keys.length === 2 && state.keys[1].rotation[2] === -65 &&
      shader.includes('vec3(1., 0.3, 0.8)') && game.physics.active) {
    document.getElementById('message').textContent = launched ? 'Launched' : 'Ready';
  }
}`);
  await button('Play').click();
  await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toBe('Ready');
  await page.keyboard.down('p');
  try {
    await expect.poll(() => textIn(page, '#message')).toBe('Launched');
  } finally { await page.keyboard.up('p'); }
  await button('Stop').click();
  const pending = page.waitForEvent('download');
  await button('Share').click();
  await page.getByRole('button', { name: /^Download \.softn/ }).click();
  const file = await pending;
  expect(file.suggestedFilename()).toBe('Flutter Meadow.softn');
  await openBundle(page, file.suggestedFilename(), await readFile(await file.path()));
  await expect.poll(() => textIn(page, '#message'), { timeout: 30000 }).toBe('Ready');
  await expect.poll(() => textIn(page, '#score')).toContain('0 / 5');
});
