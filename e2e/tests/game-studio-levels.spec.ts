import { makeNode } from '../../packages/@softn/game/src/project';
import { createHash } from 'node:crypto';
import { strToU8,zipSync } from 'fflate';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { clickButtonIn, keepShadowRoots, textIn } from '../helpers/container';

const click=(page:Page,name:string)=>page.getByRole('button',{name,exact:true}).click();
const message=(page:Page)=>expect.poll(()=>textIn(page,'#message'),{timeout:45000});
const score=(page:Page)=>expect.poll(()=>textIn(page,'#score'),{timeout:60000});

test.beforeEach(async({page})=>{
  test.setTimeout(210000);
  await keepShadowRoots(page);
  await page.goto('/game/');
  test.skip(!await page.evaluate(()=>Boolean(document.createElement('canvas').getContext('webgl2') &&
    typeof OffscreenCanvas!=='undefined' && new OffscreenCanvas(1,1).getContext('webgl2'))),'Requires WebGL 2.');
});

test('two Wildlight scenes transfer progress and restart at their own spawns',async({page})=>{
  await click(page,'Project menu');
  await click(page,'Load Wildlight Trail');
  await expect(page.getByText('Wildlight Trail',{exact:true}).first()).toBeVisible();
  await click(page,'Scene settings');
  await page.locator('summary').filter({hasText:'Linked levels'}).click();
  await expect(page.getByRole('button',{name:'Remove level ridge'})).toBeVisible();
  await click(page,'Play');
  await message(page).toContain('Follow the lights');
  await page.keyboard.press('F3');
  await expect.poll(()=>textIn(page,'#frame-times'),{timeout:30000}).toContain('grass clumps');
  for(const count of [4,8]) {
    await page.keyboard.down('w');
    try {await score(page).toContain(count+' lights');}
    finally {await page.keyboard.up('w');}
    await page.keyboard.press('Space');
    await score(page).toContain(count===4?'Ridge':'Trail');
    await score(page).toContain(count+' lights');
    await score(page).toContain('0 / 4');
  }
});

test('character detail is measured inside ZIPP',async({page})=>{
  await click(page,'Project menu');
  await click(page,'Load Manta School');
  await expect(page.getByText('Manta School',{exact:true}).first()).toBeVisible();
  await click(page,'Play');
  await message(page).toContain('sun pearls');
  await page.keyboard.press('F3');
  await expect.poll(()=>textIn(page,'#frame-times'),{timeout:30000}).toMatch(/Characters.*[1-9]\d* medium.*poses skipped/);
});

test('link a typed Studio export over HTTPS, deny early access, reject tampering and retry',async({page})=>{
  async function open(name:string,code:string) {
    const project={version:1,name,language:'ts',background:'#273745',sun:2.15,speed:3.5,radius:4.45,nodes:[],code};
    await click(page,'Project menu');
    const choose=page.waitForEvent('filechooser');
    await click(page,'Open project');
    await (await choose).setFiles({name:'level.game.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
    await expect(page.getByRole('button',{name:'Project menu'})).toContainText(name);
  }
  await open('Summit',`export function start(game:any) {
    document.getElementById('message').textContent=[game.levelId,game.stats.gems,game.totalScore,game.previousLevel,game.playerId].join('/');
  }`);
  const pending=page.waitForEvent('download');
  await page.getByRole('button',{name:'Share',exact:true}).click();
  await page.getByRole('button',{name:/^Download \.softn/}).click();
  const bytes=await readFile(await (await pending).path());
  await open('Landing',`export function start(game:any) {
    game.score=11;game.stats.gems=7;document.getElementById('message').textContent='Enter';
  }`);
  await click(page,'Scene settings');
  await page.locator('summary').filter({hasText:'Linked levels'}).click();
  await page.getByLabel('Level source').selectOption('remote');
  const url='https://levels.example.com/stage.softn';
  await page.getByLabel('Level URL').fill(url);
  const choose=page.waitForEvent('filechooser');
  await click(page,'Read fingerprint');
  await (await choose).setFiles({name:'summit.softn',mimeType:'application/octet-stream',buffer:bytes});
  await expect(page.getByLabel('Level SHA-256')).toHaveValue(createHash('sha256').update(bytes).digest('hex'));
  await click(page,'Link level');
  let calls=0;
  await page.route(url,async route=>{
    calls++;
    await route.fulfill({status:200,body:calls===1?Buffer.from('tampered'):bytes,
      headers:{'access-control-allow-origin':'*','content-type':'application/octet-stream'}});
  });
  await click(page,'Play');
  await message(page).toBe('Enter');
  const travel=async()=>{
    await clickButtonIn(page,'Levels');
    await expect.poll(()=>page.evaluate(()=>((window as unknown as {__softnRoots:ShadowRoot[]}).__softnRoots)
      .some(r=>r.querySelector('#destinations button')?.getBoundingClientRect().width))).toBeTruthy();
    await clickButtonIn(page,'Summit');
  };
  await travel();
  await expect.poll(()=>textIn(page,'#level-error')).toContain('Allow network');
  expect(calls).toBe(0);
  await clickButtonIn(page,'Allow');
  await travel();
  await expect.poll(()=>textIn(page,'#level-error')).toContain('SHA-256 mismatch');
  await message(page).toBe('Enter');
  await travel();
  await message(page).toBe('summit/7/11/home/player');
  expect(calls).toBe(2);
});

test('restore the player at home if a linked script throws after asynchronous physics setup',async({page})=>{
  const base={version:1,background:'#273745',sun:2.15,speed:3.5,radius:4.45,nodes:[]};
  const bytes=zipSync({
    'manifest.json':strToU8('{"engine":2}'),'sdk.js':strToU8(''),
    'scene.json':strToU8(JSON.stringify({...base,name:'Broken',
      nodes:Array.from({length:25},(_,i)=>makeNode('box','block-'+i,{body:{type:'static'},position:[i,0,1]}))})),
    'game.js':strToU8("export function start(){throw new Error('Missing quest')}"),
  });
  const project={...base,name:'Recovery',levels:[{id:'broken',name:'Broken',bundle:Buffer.from(bytes).toString('base64')}],
    code:`export function start(game){
      document.getElementById('message').textContent=game.stats.food===3?'Player recovered':'At camp';
      game.stats.food=3;
    }`};
  await click(page,'Project menu');
  const choose=page.waitForEvent('filechooser');
  await click(page,'Open project');
  await (await choose).setFiles({name:'recovery.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await expect(page.getByRole('button',{name:'Project menu'})).toContainText('Recovery');
  await click(page,'Play');
  await message(page).toBe('At camp');
  await clickButtonIn(page,'Levels');
  await expect.poll(()=>page.evaluate(()=>((window as unknown as {__softnRoots:ShadowRoot[]}).__softnRoots)
    .some(r=>r.querySelector('#destinations button')?.getBoundingClientRect().width))).toBeTruthy();
  await clickButtonIn(page,'Broken');
  await message(page).toBe('Player recovered');
  await expect.poll(()=>textIn(page,'#level-error')).toContain('Returned home');
});
