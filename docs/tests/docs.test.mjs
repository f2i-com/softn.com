import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir,mkdtemp,writeFile,mkdir,rm,stat,symlink,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadDocument,validateDocument} from '../scripts/validate.mjs';
import {renderBlock,renderPage,routeFor,jsonForHtml,actionHref} from '../scripts/render.mjs';
import {buildSite,guidePictures,KIT_ROOT} from '../scripts/build-docs.mjs';
import {createPreviewServer} from '../scripts/serve.mjs';

const doc=await loadDocument();
const schema=JSON.parse(await readFile(join(KIT_ROOT,'content/softn-docs.schema.json'),'utf8'));
const modified=fn=>{const d=structuredClone(doc);fn(d);return d;};
async function temporary(fn){const root=await mkdtemp(join(tmpdir(),'softn-docs-'));try{return await fn(root);}finally{await rm(root,{recursive:true,force:true});}}

test('all 37 pages validate with one index and six navigation groups',()=>{
  assert.equal(doc.pages.length,37);assert.equal(doc.navigation.length,6);assert.equal(doc.pages.filter(p=>!p.slug).length,1);
});
test('the Game Studio guide and getting started links open the local products',()=>{
  const game=doc.pages.find(p=>p.id==='game-studio');
  assert.equal(routeFor(doc,game),'/docs/game-studio/');
  const guide=renderPage(doc,game,{css:'/docs/style.css',js:'/docs/script.js'});
  assert.match(guide,/href="\/studio\/">Agent<\/a>/);
  const agent=doc.pages.find(p=>p.id==='studio');
  assert.equal(routeFor(doc,agent),'/docs/studio/');
  assert.equal(agent.title,'SoftN Agent');
  assert.match(guide,/href="\/game\/">Game Studio<\/a>/);
  assert.match(guide,/href="\/game\/"[^>]*>Open Game Studio<\/a>/);
  const start=doc.pages.find(p=>p.id==='getting-started');
  const links=start.sections[0].blocks.find(block=>block.type==='links');
  assert.deepEqual(new Set(links.items.map(item=>item.href)),new Set(['/apps','/builder/','/studio/','/game/','/web/']));
  for(const href of ['//example.org','/unknown-product/','javascript:alert(1)']){
    const bad=modified(d=>d.pages.find(p=>p.id==='game-studio').sections[0].blocks[0].items[0].href=href);
    assert.throws(()=>validateDocument(bad,schema),/validation failed/);
  }
});
test('duplicate routes are rejected',()=>assert.throws(()=>validateDocument(modified(d=>d.pages[1].slug=d.pages[2].slug),schema),/duplicate slug/));
test('missing related-page references are rejected',()=>assert.throws(()=>validateDocument(modified(d=>d.pages[0].relatedPageIds.push('does-not-exist')),schema),/unknown page/));
test('missing source references are rejected',()=>assert.throws(()=>validateDocument(modified(d=>d.pages[0].sourceIds.push('missing-source')),schema),/unknown source/));
test('unknown content block types are rejected',()=>assert.throws(()=>validateDocument(modified(d=>d.pages[0].sections[0].blocks.push({type:'raw-html',html:'<p>Unsupported</p>'})),schema),/content shape/));
test('unknown JSON fields fail instead of silently disappearing',()=>assert.throws(()=>validateDocument(modified(d=>d.pages[0].typo='example'),schema),/unknown property/));
test('navigation includes each page exactly once',()=>assert.throws(()=>validateDocument(modified(d=>d.navigation[0].pageIds.pop()),schema),/every page exactly once/));
test('duplicate section anchors are rejected',()=>assert.throws(()=>validateDocument(modified(d=>d.pages[1].sections[1].id=d.pages[1].sections[0].id),schema),/duplicate id/));
test('invalid calendar dates are rejected',()=>assert.throws(()=>validateDocument(modified(d=>d.pages[0].updatedAt='2026-02-30'),schema),/invalid date/));
test('route traversal and executable URL schemes are rejected',()=>{
  assert.throws(()=>validateDocument(modified(d=>d.pages[1].slug='../other'),schema),/invalid format/);
  assert.throws(()=>validateDocument(modified(d=>d.sources[0].url='javascript:alert(1)'),schema),/HTTP\(S\)/);
});
test('misaligned table rows are rejected',()=>{
  const bad=modified(d=>{const p=d.pages.find(p=>p.id==='components');p.sections[1].blocks[0].rows[0].pop();});
  assert.throws(()=>validateDocument(bad,schema),/table width mismatch/);
});
test('HTML, code and script-closing sequences are escaped',()=>{
  assert.equal(renderBlock({type:'paragraph',text:'Use <img src=x> and `a < b`.'},doc),'<p>Use &lt;img src=x&gt; and <code>a &lt; b</code>.</p>');
  assert.ok(!jsonForHtml({text:'</script><script>alert(1)</script>'}).includes('</script>'));
  const block=renderBlock({type:'code',language:'html',code:'<b>hello</b>',caption:'Literal source'},doc);
  assert.ok(block.includes('&lt;b&gt;hello&lt;/b&gt;'));
});
test('each document has content, a unique canonical and one h1 without executing JavaScript',()=>{
  const canonicals=new Set();
  for(const page of doc.pages){
    const html=renderPage(doc,page,{css:'/docs/style.css',js:'/docs/script.js'});
    assert.equal((html.match(/<h1\b/g)||[]).length,1);
    assert.ok(html.includes(`<h1 id="article-title">`));
    assert.ok(html.includes('id="section-'+page.sections[0].id+'"'));
    const canonical=html.match(/rel="canonical" href="([^"]+)"/)[1];
    assert.equal(canonical,doc.site.origin+routeFor(doc,page));canonicals.add(canonical);
    const data=JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]);
    assert.equal(data['@graph'][1]['@type'],'BreadcrumbList');
  }
  assert.equal(canonicals.size,doc.pages.length);
});
test('every link into this repository names a file that exists in the checkout',async()=>{
  const links=[...JSON.stringify(doc).matchAll(/https:\/\/github\.com\/f2i-com\/softn\.com\/(?:blob|tree)\/main\/([^"\\#?]+)/g)].map(m=>m[1]);
  assert.ok(links.length>0);
  for(const rel of new Set(links))await assert.doesNotReject(access(join(KIT_ROOT,'..',rel)),`${rel} is linked from the documentation but is not in the repository`);
});
test('no code block carries a stray trailing comma or joined command',()=>{
  for(const page of doc.pages)for(const section of page.sections)for(const block of section.blocks){
    if(block.type!=='code')continue;
    assert.ok(!/localhost:\d+,\s*$/m.test(block.code),`${page.id}/${section.id}: stray comma`);
  }
});
/** What an app puts on the screen: its sources without their comments and tests. */
async function screenText(app){
  const root=join(KIT_ROOT,'../apps',app,'src');
  const files=(await readdir(root,{recursive:true})).filter(name=>/\.tsx?$/.test(name)&&!/\.test\./.test(name));
  const texts=await Promise.all(files.map(name=>readFile(join(root,name),'utf8')));
  return texts.join('\n').replace(/\/\*[\s\S]*?\*\//g,'').replace(/^\s*\/\/.*$/gm,'');
}
const firstGuide=doc.pages.find(page=>page.id==='first-app');
const guideSteps=firstGuide.sections[0].blocks.find(block=>block.type==='steps').items;
test('every control the first guide names is on the screen the step is on',async()=>{
  const screens={Builder:await screenText('softn-builder'),Runtime:await screenText('softn-web')};
  let on='';const named=[];
  for(const step of guideSteps){
    if(step.action)on=step.action.product;
    for(const [,name] of step.text.matchAll(/“([^”]+)”/g)){
      named.push(name);
      const written=new RegExp(`[>'"\`]\\s*${name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}\\s*[<'"\`]`);
      assert.match(screens[on],written,`the guide says “${name}”, which ${on} does not show`);
    }
  }
  assert.ok(named.length>=6,'the guide quotes the controls it asks for');
});
test('the first guide is five steps on the app the front page offers',async()=>{
  assert.equal(guideSteps.length,5);
  // As the front page's own link to it is made (apps/softn-site/src/lib/examples.ts).
  const [open]=guideSteps;
  assert.equal(actionHref(doc,open.action),`/builder/?open=${encodeURIComponent('/examples/TrailPack.softn')}`);
  await access(join(KIT_ROOT,'../apps/softn-site/public/examples/TrailPack.softn'));
  // Step 2 names a line of its source.
  const [,line,was]=guideSteps[1].text.match(/On line (\d+), change `([^`]+)`/);
  const source=(await readFile(join(KIT_ROOT,'../examples/offline-web-apps/vanilla/app.js'),'utf8')).split(/\r?\n/);
  assert.ok(source[line-1].includes(`'${was}'`),`line ${line} of app.js is ${source[line-1]}`);
});
test('every picture is used, is there, is small and says what it shows',async()=>{
  const used=new Set();
  const see=value=>{if(!value||typeof value!=='object')return;if(typeof value.file==='string'&&typeof value.alt==='string'){used.add(value.file);assert.ok(value.alt.length>15,`${value.file} says what it shows`);}Object.values(value).forEach(see);};
  see(doc.pages);
  const pictures=await guidePictures();
  assert.deepEqual([...used].sort(),[...pictures.keys()].sort());
  for(const step of guideSteps)assert.ok(step.picture,`“${step.title}” has a picture`);
  for(const name of used){
    const {size}=await stat(join(KIT_ROOT,'assets/pictures',`${name}.webp`));
    assert.ok(size<=40*1024,`${name}.webp is ${size} bytes`);
  }
});
test('the guides use the words the apps use',()=>{
  const old=/universal player|SoftN Web(?!\w| Container)|vanilla js|import a bundle|export bundle|jump to\b|permission bar/i;
  const found=[];
  const read=(value,at)=>{if(typeof value==='string'){const m=value.match(old);if(m)found.push(`${at}: ${m[0]}`);}else if(value&&typeof value==='object')for(const [key,item] of Object.entries(value))read(item,`${at}/${item?.id??key}`);};
  read(doc.site,'site');read(doc.pages,'');read(doc.sources.map(source=>source.title),'sources');
  assert.deepEqual(found,[]);
});
test('making an app starts at the guide: its link is one that can be seen, and comes before the tool',()=>{
  const home=doc.pages.find(page=>page.sections.some(section=>section.blocks.some(block=>block.type==='doors')));
  const html=renderPage(doc,home,{css:'/docs/style.css',js:'/docs/script.js'});
  const doors=[...html.matchAll(/<div class="door-tools">(.*?)<\/div>/g)].map(match=>[...match[1].matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map(link=>[link[2],link[1]]));
  assert.equal(doors.length,3);
  assert.deepEqual(doors[1],[['Start the guide','/docs/first-app/'],['Make one with AI','/studio/']]);
  for(const [label] of doors.flat())assert.doesNotMatch(label,/^or\b/i);
});
test('a tool a guide opens is in a new tab and says so',()=>{
  const html=renderPage(doc,firstGuide,{css:'/docs/style.css',js:'/docs/script.js',pictures:new Map(guideSteps.map(step=>[step.picture.file,{href:'/docs/_assets/x.webp',width:10,height:5}]))});
  const link=html.match(/<a[^>]*href="\/builder\/\?open=[^>]*>.*?<\/a>/)[0];
  assert.match(link,/target="_blank"/);assert.match(link,/rel="[^"]*noopener/);assert.match(link,/opens in a new tab/);
  const unknown=modified(d=>{d.pages.find(p=>p.id==='first-app').sections[0].blocks.find(b=>b.type==='steps').items[0].action.product='Elsewhere';});
  assert.throws(()=>validateDocument(unknown,schema),/validation failed/);
});
test('build preserves an existing homepage and site sitemap',()=>temporary(async root=>{
  await writeFile(join(root,'index.html'),'original homepage');await writeFile(join(root,'sitemap.xml'),'original sitemap');
  const result=await buildSite({outDir:root,writeIntegration:false});
  assert.equal(result.pages,doc.pages.length);assert.equal(await readFile(join(root,'index.html'),'utf8'),'original homepage');
  assert.equal(await readFile(join(root,'sitemap.xml'),'utf8'),'original sitemap');
  const map=await readFile(join(root,'sitemap-docs.xml'),'utf8');assert.equal((map.match(/<url>/g)||[]).length,doc.pages.length);
}));
test('two builds are deterministic',()=>temporary(async root=>{
  await buildSite({outDir:root,writeIntegration:false});
  const first=await readFile(join(root,'docs/index.html'),'utf8');const manifest=await readFile(join(root,'.softn-docs-build.json'),'utf8');
  await buildSite({outDir:root,writeIntegration:false});
  assert.equal(await readFile(join(root,'docs/index.html'),'utf8'),first);assert.equal(await readFile(join(root,'.softn-docs-build.json'),'utf8'),manifest);
}));
test('existing unmanaged docs are not overwritten',()=>temporary(async root=>{
  await mkdir(join(root,'docs'));await writeFile(join(root,'docs/index.html'),'existing documentation');
  await assert.rejects(buildSite({outDir:root,writeIntegration:false}),/unmanaged file/);
  assert.equal(await readFile(join(root,'docs/index.html'),'utf8'),'existing documentation');
}));
test('renamed pages remove only previously generated files',()=>temporary(async root=>{
  await buildSite({outDir:root,writeIntegration:false});await writeFile(join(root,'keep.txt'),'keep');
  const changed=modified(d=>d.pages.find(p=>p.id==='builder').slug='visual-builder');
  await buildSite({doc:changed,outDir:root,writeIntegration:false});
  await assert.rejects(access(join(root,'docs/builder/index.html')));
  await access(join(root,'docs/visual-builder/index.html'));assert.equal(await readFile(join(root,'keep.txt'),'utf8'),'keep');
}));
test('custom origin and nested docs base path are supported',()=>temporary(async root=>{
  await buildSite({outDir:root,origin:'https://docs.example.com',basePath:'/learn/docs/',writeIntegration:false});
  const html=await readFile(join(root,'learn/docs/builder/index.html'),'utf8');
  assert.ok(html.includes('https://docs.example.com/learn/docs/builder/'));assert.ok(html.includes('href="/learn/docs/"'));
}));
test('symlink output directories are refused',()=>temporary(async root=>{
  const real=join(root,'real');await mkdir(real);const link=join(root,'link');await symlink(real,link,'junction'); // a junction needs no privilege on Windows; the type is ignored elsewhere
  await assert.rejects(buildSite({outDir:link,writeIntegration:false}),/symlink/);
}));
test('source directories cannot be build targets',async()=>await assert.rejects(buildSite({outDir:join(KIT_ROOT,'content'),writeIntegration:false}),/source directory/));
test('unsafe previous manifests are refused',()=>temporary(async root=>{
  await writeFile(join(root,'.softn-docs-build.json'),JSON.stringify({tool:'softn-docs-kit',basePath:'/docs/',files:['../outside.txt']}));
  await assert.rejects(buildSite({outDir:root,writeIntegration:false}),/Unsafe path/);
}));
test('preview serves HTML, trailing-slash redirects and real 404 responses',()=>temporary(async root=>{
  await buildSite({outDir:root,writeIntegration:false});
  const server=createPreviewServer(root);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const base=`http://127.0.0.1:${server.address().port}`;
    const ok=await fetch(base+'/docs/builder/');assert.equal(ok.status,200);assert.match(await ok.text(),/<h1/);
    const redirect=await fetch(base+'/docs/builder',{redirect:'manual'});assert.equal(redirect.status,308);assert.equal(redirect.headers.get('location'),'/docs/builder/');
    assert.equal((await fetch(base+'/docs/does-not-exist/')).status,404);
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}));
