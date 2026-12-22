/**
 * Takes the pictures the guides show from the tools themselves, following the steps the guides give:
 *
 *   SOFTN_E2E_URL=http://localhost:1420 node docs/scripts/capture-pictures.mjs [picture ...]
 *
 * It runs against `npm run dev` or a built site, and stops at a control that is not there, so a guide's
 * steps are walked each time. Requires Playwright Chromium. Builds use the checked-in pictures.
 */
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {loadDocument} from './validate.mjs';
import {actionHref} from './render.mjs';

const {chromium}=createRequire(new URL('../../e2e/package.json',import.meta.url))('@playwright/test');
const origin=process.env.SOFTN_E2E_URL||'http://localhost:1420';
const output=fileURLToPath(new URL('../assets/pictures/',import.meta.url));
const MAX_BYTES=40_000;
const only=process.argv.slice(2);
mkdirSync(output,{recursive:true});

const doc=await loadDocument();
const steps=doc.pages.find(page=>page.id==='first-app').sections.flatMap(section=>section.blocks).find(block=>block.type==='steps').items;
const browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
  const context=await browser.newContext({viewport:{width:1100,height:680},deviceScaleFactor:2,colorScheme:'light',reducedMotion:'reduce',acceptDownloads:true});
  // An app is drawn in a closed shadow tree, which a script could not look into.
  await context.addInitScript(()=>{
    const attach=Element.prototype.attachShadow;window.guideRoots=[];
    Element.prototype.attachShadow=function(options){const root=attach.call(this,options);window.guideRoots.push(root);return root;};
  });
  const press=(page,name)=>page.getByRole('button',{name,exact:true}).or(page.getByRole('tab',{name,exact:true})).first().click();
  const paper=await context.newPage();
  /** What is on the page, or a part of it in CSS pixels, as a WebP no larger than MAX_BYTES. */
  const save=async(page,name,clip,width=1200)=>{
    if(only.length&&!only.includes(name))return;
    await page.mouse.move(1,1);
    const png=await page.screenshot({clip,animations:'disabled',caret:'hide'});
    const webp=await paper.evaluate(async({png,width,max})=>{
      const image=await createImageBitmap(await (await fetch('data:image/png;base64,'+png)).blob());
      const canvas=new OffscreenCanvas(width,Math.round(width*image.height/image.width)),drawing=canvas.getContext('2d');
      drawing.imageSmoothingQuality='high';
      drawing.drawImage(image,0,0,canvas.width,canvas.height);
      for(let quality=.86;;quality-=.06){
        const blob=await canvas.convertToBlob({type:'image/webp',quality});
        if(blob.size>max&&quality>.4)continue;
        return {size:blob.size,height:canvas.height,data:btoa(Array.from(new Uint8Array(await blob.arrayBuffer()),byte=>String.fromCharCode(byte)).join(''))};
      }
    },{png:png.toString('base64'),width,max:MAX_BYTES});
    if(webp.size>MAX_BYTES)throw new Error(`${name} is ${webp.size} bytes`);
    writeFileSync(`${output}${name}.webp`,Buffer.from(webp.data,'base64'));
    console.log(`${name}.webp ${width}x${webp.height} ${(webp.size/1024).toFixed(1)} KB`);
  };
  /** Wait until some element, of the page or of the app in it, says just this. */
  const says=(page,text)=>page.waitForFunction(wanted=>[document,...window.guideRoots].some(root=>
    [...root.querySelectorAll('*')].some(el=>el.childElementCount===0&&el.textContent.trim()===wanted)),text,{timeout:60_000});

  // The first guide, step by step.
  const builder=await context.newPage();
  await builder.goto(origin+actionHref(doc,steps[0].action));
  await builder.getByRole('button',{name:'Download .softn',exact:true}).waitFor({timeout:60_000});
  await says(builder,'Water bottle');
  await builder.waitForTimeout(1500);
  await save(builder,'first-app-open',{x:0,y:48,width:1100,height:560});
  await builder.getByText('app.js',{exact:true}).first().click();
  const source=builder.getByRole('textbox',{name:/app\.js/}).first();
  await source.waitFor();
  await builder.waitForTimeout(800);
  const before=await source.inputValue();
  const at=before.indexOf('Water bottle');
  await source.evaluate((field,[from,to])=>{field.focus();field.setSelectionRange(from,to);},[at,at+'Water bottle'.length]);
  await save(builder,'first-app-edit',{x:0,y:96,width:740,height:300});
  await builder.keyboard.insertText('Two water bottles');
  await says(builder,'Two water bottles');
  await builder.waitForTimeout(1500);
  await save(builder,'first-app-preview',{x:296,y:102,width:796,height:460});
  await save(builder,'door-make',{x:296,y:141,width:796,height:497},720);
  await builder.setViewportSize({width:1100,height:640});
  await press(builder,'Download .softn');
  const dialog=builder.getByRole('dialog');
  await dialog.getByRole('button',{name:'Download .softn',exact:true}).waitFor();
  await builder.waitForTimeout(600);
  const box=await dialog.boundingBox();
  await save(builder,'first-app-download',{x:box.x-24,y:box.y-24,width:box.width+48,height:box.height+48},900);
  const downloading=builder.waitForEvent('download');
  await dialog.getByRole('button',{name:'Download .softn',exact:true}).click();
  const file=await (await downloading).path();

  const runtime=await context.newPage();
  await runtime.goto(origin+actionHref(doc,steps[4].action));
  await runtime.getByRole('heading',{name:'Try an example',exact:true}).waitFor();
  const choosing=runtime.waitForEvent('filechooser');
  await press(runtime,'Open a file');
  await (await choosing).setFiles({name:'TrailPack.softn',mimeType:'application/octet-stream',buffer:readFileSync(file)});
  await says(runtime,'Two water bottles');
  await runtime.waitForTimeout(2000);
  await save(runtime,'first-app-run',{x:0,y:0,width:1100,height:560});

  if(!only.length||only.includes('door-use')){
    const app=await context.newPage();
    await app.setViewportSize({width:640,height:400});
    await app.goto(origin+'/web/?open=/examples/RatioBar.softn');
    await says(app,'Ratio Bar');
    await app.waitForTimeout(2000);
    await save(app,'door-use',{x:0,y:0,width:640,height:400},720);
  }
  if(!only.length||only.includes('door-game')){
    const game=await context.newPage();
    await game.goto(origin+'/game/?example=maple-shrine');
    await game.locator('canvas').first().waitFor();
    await game.waitForTimeout(12_000);
    const view=await game.locator('canvas').first().boundingBox();
    const height=Math.min(320,view.height),width=height*1.6;
    await save(game,'door-game',{x:view.x+(view.width-width)/2,y:view.y+(view.height-height)/2,width,height},720);
  }
}finally{await browser.close();}
