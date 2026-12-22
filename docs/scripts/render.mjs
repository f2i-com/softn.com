/** All content is escaped; authored HTML and executable content blocks are unsupported. */
export const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const e = escapeHtml;

/**
 * The SoftN mark, the same drawing @softn/brand's Mark.tsx makes: coral
 * brackets for the language, a mint dot for the thing that runs, on a tile
 * of the theme's raised ground. Inline so the page needs no script for it.
 */
const MARK = '<svg width="22" height="22" viewBox="0 0 32 32" role="img" aria-label="SoftN"><rect class="softn-mark-ground" width="32" height="32" rx="8.7"/><path class="softn-mark-bracket" d="M9 11.5 5.5 16 9 20.5" fill="none" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path class="softn-mark-bracket" d="M23 11.5 26.5 16 23 20.5" fill="none" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><circle class="softn-mark-dot" cx="16" cy="16" r="2.8"/></svg>';

/** Sun and moon, as in @softn/brand's ThemeToggle; the script shows the one for the theme the reader can switch to. */
const THEME_ICONS = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><g data-theme-icon="dark"><circle cx="8" cy="8" r="3.25" stroke="currentColor" stroke-width="1.4"/><path d="M8 1.4v1.6M8 13v1.6M14.6 8H13M3 8H1.4M12.67 3.33l-1.13 1.13M4.46 11.54l-1.13 1.13M12.67 12.67l-1.13-1.13M4.46 4.46 3.33 3.33" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></g><path data-theme-icon="light" d="M13.5 9.6A5.9 5.9 0 0 1 6.4 2.5a5.9 5.9 0 1 0 7.1 7.1Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';

/**
 * Runs before first paint so a light-mode reader never sees the dark ground
 * flash. The key and the rule are the ones every SoftN app's index.html
 * carries (packages/@softn/brand/src/theme.ts, PRE_PAINT_SCRIPT); a page
 * with no JavaScript renders dark, as designed.
 */
const PRE_PAINT_SCRIPT = `(function(){var theme='dark';try{var stored=localStorage.getItem('softn.site.theme');if(stored==='light'||stored==='dark'){theme=stored;}else if(window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches){theme='light';}}catch(e){}document.documentElement.setAttribute('data-theme',theme);var meta=document.querySelector('meta[name="theme-color"]');if(meta)meta.setAttribute('content',theme==='light'?'#f4f6f9':'#101317');})();`;
export const inline = value => String(value).split(/(`[^`\n]+`)/g).map(part => part.startsWith('`') && part.endsWith('`') ? `<code>${e(part.slice(1,-1))}</code>` : e(part)).join('');
export const routeFor = (doc, page) => `${doc.site.basePath}${page.slug ? page.slug + '/' : ''}`;

const GITHUB = '<svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>';

/**
 * The product bar, the markup of @softn/brand's ProductBar.tsx and ProductMenu.tsx
 * (bar.css and menu.css draw both). The menu is a <details>, so it opens without a
 * script; docs.js adds Escape and the press outside.
 */
function productBar(doc,isIndex) {
  const {site}=doc,labels=site.labels,docs=labels.docsShort??labels.docs,here=isIndex?'page':'true';
  const sections=[...(site.products??[]),{label:docs,href:site.basePath,line:labels.docsLine??labels.docs,here}];
  const current=s=>s.here?` aria-current="${s.here}"`:'';
  const row=(s,extra='')=>`<li><a href="${e(s.href)}"${extra}${current(s)}><strong>${e(s.label)}</strong><span>${e(s.line)}</span></a></li>`;
  const github=`${site.name} on GitHub`,away=' target="_blank" rel="noopener noreferrer"';
  return `<nav class="softn-bar" data-sticky="true" aria-label="SoftN"><div class="softn-bar-inner"><a class="softn-bar-mark" href="${e(site.homeHref)}" aria-label="${e(site.name)} home">${MARK}<span>${e(site.wordmark??site.name)}</span></a><span class="softn-bar-here">${e(docs)}</span><div class="softn-bar-links">${sections.map(s=>`<a href="${e(s.href)}"${current(s)}>${e(s.label)}</a>`).join('')}</div><button class="softn-theme-toggle theme-toggle" type="button" hidden aria-label="Switch theme" data-to-light="Switch to light mode" data-to-dark="Switch to dark mode">${THEME_ICONS}</button><a class="softn-bar-repo" href="${e(site.repositoryHref)}"${away} aria-label="${e(github)}" title="${e(github)}">${GITHUB}</a><details class="softn-menu"><summary>Menu</summary><ul class="softn-menu-list">${sections.map(s=>row(s)).join('')}${row({href:site.repositoryHref,label:'GitHub',line:`${site.name}’s source code`},away)}</ul></details></div></nav>`;
}
const lookup = (doc,id) => doc.pages.find(page => page.id === id);
const hrefFor = (doc,id) => routeFor(doc,lookup(doc,id));
export const jsonForHtml = value => JSON.stringify(value).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');

function card(doc,page) {
  return `<a class="doc-card" href="${e(routeFor(doc,page))}"><strong>${e(page.title)}</strong><span>${e(page.summary)}</span></a>`;
}
const LANGUAGES = {softn:'SoftN',javascript:'JavaScript',typescript:'TypeScript',json:'JSON',sh:'Shell',text:'Text',python:'Python',php:'PHP',sql:'SQL',rust:'Rust',html:'HTML',css:'CSS'};
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const longDate = value => { const [y,m,d]=value.split('-').map(Number); return `${d} ${MONTHS[m-1]} ${y}`; };
/** An action names a product, not its address, so that a development server can say where the product is. */
export const actionHref = (doc,action) => doc.site.products.find(p=>p.label===action.product).href+(action.query??'');
/** A tool opened from a guide gets a tab of its own: the next step is still to be read. */
const actionLink = (doc,action,extra='') => `<a class="action${extra}" href="${e(actionHref(doc,action))}" target="_blank" rel="noopener">${e(action.label)}<span class="away" aria-hidden="true">↗</span><span class="unseen"> (${e(doc.site.labels.newTab)})</span></a>`;
/** `pictures` says where the build put each file and how big it is, so the page does not move when it arrives. */
function picture(doc,item,assets,lazy=true) {
  const at=assets?.pictures?.get(item.file)??{href:`${doc.site.basePath}_assets/${item.file}.webp`};
  return `<img class="picture" src="${e(at.href)}"${at.width?` width="${at.width}" height="${at.height}"`:''} alt="${e(item.alt)}"${lazy?' loading="lazy"':''} decoding="async">`;
}
export function renderBlock(block,doc,assets) {
  switch (block.type) {
    case 'actions': return `<p class="actions">${block.items.map((item,i)=>actionLink(doc,item,i?'':' first')).join(' ')}</p>`;
    case 'picture': return `<figure class="shot">${picture(doc,block,assets)}${block.caption?`<figcaption>${inline(block.caption)}</figcaption>`:''}</figure>`;
    case 'doors': return `<div class="doors">${block.items.map(item=>`<div class="door"><a class="door-main" href="${e(hrefFor(doc,item.pageId))}">${picture(doc,item.picture,assets,false)}<strong>${e(item.title)}</strong><span>${e(item.text)}</span></a><div class="door-tools">${item.start?`<a href="${e(hrefFor(doc,item.pageId))}">${e(item.start)}</a>`:''}<a href="${e(actionHref(doc,item.action))}">${e(item.action.label)}</a></div></div>`).join('')}</div>`;
    case 'paragraph': return `<p>${inline(block.text)}</p>`;
    case 'code': return `<figure class="code-block"><div class="code-toolbar"><span>${e(LANGUAGES[block.language]??block.language)}</span><button class="copy-code" type="button" hidden data-copied="${e(doc.site.labels.copied)}" data-failed="${e(doc.site.labels.copyFailed)}">${e(doc.site.labels.copy)}</button></div><pre tabindex="0"><code class="language-${e(block.language)}">${e(block.code)}</code></pre><figcaption>${inline(block.caption)}</figcaption></figure>`;
    case 'list': { const tag=block.ordered?'ol':'ul'; return `<${tag}>${block.items.map(item=>`<li>${inline(item)}</li>`).join('')}</${tag}>`; }
    case 'table': return `<div class="table-scroll${block.columns.length>2?' table-wide':''}" tabindex="0" role="region" aria-label="${e(block.caption)}"><table><caption>${e(block.caption)}</caption><thead><tr>${block.columns.map(col=>`<th scope="col">${inline(col)}</th>`).join('')}</tr></thead><tbody>${block.rows.map(row=>`<tr>${row.map((cell,i)=>`<td data-label="${e(block.columns[i].replace(/`/g,''))}">${inline(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    case 'callout': return `<aside class="callout ${e(block.tone)}" aria-label="${e(block.title)}"><strong>${e(block.title)}</strong><p>${inline(block.text)}</p></aside>`;
    case 'steps': return `<ol class="steps">${block.items.map(item=>`<li><h3>${inline(item.title)}</h3><p>${inline(item.text)}</p>${item.action?`<p class="actions">${actionLink(doc,item.action,' first')}</p>`:''}${item.picture?picture(doc,item.picture,assets):''}</li>`).join('')}</ol>`;
    case 'cards': return `<div class="doc-cards">${block.pageIds.map(id=>card(doc,lookup(doc,id))).join('')}</div>`;
    case 'definitions': return `<dl class="definitions">${block.items.map(item=>`<div><dt>${inline(item.term)}</dt><dd>${inline(item.description)}</dd></div>`).join('')}</dl>`;
    case 'links': return `<ul class="reference-links">${block.items.map(item=>`<li><a href="${e(item.href)}" rel="noopener noreferrer">${e(item.label)}</a><p>${e(item.description)}</p></li>`).join('')}</ul>`;
    default: throw new Error(`Unsupported block type: ${block.type}`);
  }
}

export function navigation(doc,current) {
  return `<nav aria-label="${e(doc.site.labels.navigation)}">${doc.navigation.map(group=>`<div class="nav-group"><p>${e(group.title)}</p><ul>${group.pageIds.map(id=>{const page=lookup(doc,id);return `<li><a href="${e(routeFor(doc,page))}"${current===id?' aria-current="page"':''}>${e(page.title)}</a></li>`;}).join('')}</ul></div>`).join('')}</nav>`;
}
export function searchEntry(page) {
  let text = page.title + '\n' + page.summary;
  const sections = [];
  for (const section of page.sections) {
    // Offsets let the browser link to a matching section without shipping
    // a second copy of the guide in the search index.
    sections.push({id: section.id, title: section.title, start: text.length + 1});
    const texts = [section.title];
    for(const b of section.blocks) {
      if(b.text) texts.push(b.text);
      if(b.title) texts.push(b.title);
      if(b.code) texts.push(b.code);
      if(b.caption) texts.push(b.caption);
      if(b.columns) texts.push(...b.columns,...b.rows.flat());
      for(const item of b.items??[]) texts.push(typeof item==='string'?item:[item.title,item.text,item.term,item.label,item.description,item.start,item.action?.label].filter(Boolean).join(' '));
    }
    text += '\n' + texts.join('\n');
  }
  return {text, sections};
}
export function plainText(page) {
  return searchEntry(page).text;
}
export function renderPage(doc,page,assets) {
  const labels=doc.site.labels,route=routeFor(doc,page),canonical=doc.site.origin+route;
  const isIndex=page.slug==='';
  const indexPage=doc.pages.find(p=>p.slug==='');
  const order=doc.navigation.flatMap(g=>g.pageIds),position=order.indexOf(page.id);
  const adjacent=(offset,label)=>{
    const id=order[position+offset]; if(!id)return '<span></span>';
    const p=lookup(doc,id);return `<a href="${e(routeFor(doc,p))}"><small>${e(label)}</small><strong>${e(p.title)}</strong></a>`;
  };
  const crumbItems=[{name:labels.home,item:doc.site.origin+'/'},{name:labels.docs,item:doc.site.origin+routeFor(doc,indexPage)}];
  if(!isIndex)crumbItems.push({name:page.title,item:canonical});
  const structured={'@context':'https://schema.org','@graph':[
    {'@type':isIndex?'CollectionPage':'TechArticle','@id':canonical+'#page',url:canonical,headline:page.title,description:page.seo.description,inLanguage:doc.site.language,dateModified:page.updatedAt,...(isIndex?{}:{isPartOf:{'@id':doc.site.origin+routeFor(doc,indexPage)+'#page'}})},
    {'@type':'BreadcrumbList',itemListElement:crumbItems.map((item,i)=>({'@type':'ListItem',position:i+1,name:item.name,item:item.item}))}
  ]};
  const toc=`<nav aria-label="${e(labels.onThisPage)}"><p>${e(labels.onThisPage)}</p><ul>${[...page.sections.map(s=>({id:'section-'+s.id,title:s.title})),...(isIndex?[{id:'all-guides',title:labels.allGuides}]:[])].map(s=>`<li><a href="#${e(s.id)}">${e(s.title)}</a></li>`).join('')}</ul></nav>`;
  return `<!doctype html>
<html lang="${e(doc.site.language)}" data-search-index="${e(doc.site.basePath+'search-index.json')}" data-docs-base="${e(doc.site.basePath)}">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(page.seo.title)}</title>
<meta name="description" content="${e(page.seo.description)}"><meta name="robots" content="index,follow"><meta name="color-scheme" content="dark light"><meta name="theme-color" content="#101317">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="canonical" href="${e(canonical)}">
<script>${PRE_PAINT_SCRIPT}</script>
<meta property="og:type" content="${isIndex?'website':'article'}"><meta property="og:site_name" content="${e(doc.site.documentationTitle)}"><meta property="og:title" content="${e(page.seo.title)}"><meta property="og:description" content="${e(page.seo.description)}"><meta property="og:url" content="${e(canonical)}">
<meta name="twitter:card" content="summary"><meta name="twitter:title" content="${e(page.seo.title)}"><meta name="twitter:description" content="${e(page.seo.description)}">
<link rel="stylesheet" href="${e(assets.css)}"><link rel="sitemap" type="application/xml" href="/sitemap-docs.xml">
<script type="application/ld+json">${jsonForHtml(structured)}</script>
<script defer src="${e(assets.js)}"></script>
</head>
<body>
<a class="skip-link" href="#article">${e(labels.skip)}</a>
${productBar(doc,isIndex)}
<div class="page-layout"><aside class="sidebar" aria-label="${e(labels.navigation)}">${navigation(doc,page.id)}</aside>
<div class="article-column"><details class="mobile-navigation"><summary>${e(labels.menu)}</summary>${navigation(doc,page.id)}</details>
<div class="docs-search" role="search" hidden><label class="unseen" for="docs-search-input">${e(labels.search)}</label><div class="docs-query"><input id="docs-search-input" type="search" aria-keyshortcuts="Control+k Meta+k" placeholder="${e(labels.searchPlaceholder)}" autocomplete="off" aria-controls="search-results"><kbd aria-hidden="true">Ctrl K</kbd></div><p id="search-hint" class="search-hint" hidden>${e(labels.searchHint)}</p><div id="search-results" aria-live="polite" data-empty="${e(labels.noResults)}" hidden></div></div>
<main id="article" tabindex="-1"><nav class="breadcrumbs" aria-label="Breadcrumb"><a href="${e(doc.site.homeHref)}">${e(labels.home)}</a><span aria-hidden="true">/</span>${isIndex?`<span aria-current="page">${e(labels.docs)}</span>`:`<a href="${e(doc.site.basePath)}">${e(labels.docs)}</a><span aria-hidden="true">/</span><span aria-current="page">${e(page.title)}</span>`}</nav>
<article aria-labelledby="article-title"><header class="article-header"><h1 id="article-title">${e(page.title)}</h1><p class="lead">${e(page.summary)}</p><p class="article-meta">${e(labels.updated)} <time datetime="${e(page.updatedAt)}">${e(longDate(page.updatedAt))}</time>${page.kind==='experimental'?' · Experimental integration':''}</p></header>
<details class="inline-toc"><summary>${e(labels.onThisPage)}</summary>${toc}</details>
${page.sections.map(section=>`<section class="article-section" aria-labelledby="section-${e(section.id)}"><h2 id="section-${e(section.id)}">${e(section.title)}<a class="heading-anchor" href="#section-${e(section.id)}" aria-label="${e(section.title)} permalink">#</a></h2>${section.blocks.map(block=>renderBlock(block,doc,assets)).join('\n')}</section>`).join('\n')}
${isIndex?`<section class="article-section" aria-labelledby="all-guides"><h2 id="all-guides">${e(labels.allGuides)}</h2>${doc.navigation.map(g=>`<h3>${e(g.title)}</h3><ul class="guide-list">${g.pageIds.filter(id=>id!==page.id).map(id=>lookup(doc,id)).map(p=>`<li><a href="${e(routeFor(doc,p))}">${e(p.title)}</a><p>${e(p.summary)}</p></li>`).join('')}</ul>`).join('')}</section>`:''}
${page.relatedPageIds.length?`<section class="article-section" aria-labelledby="related-guides"><h2 id="related-guides">${e(labels.related)}</h2><div class="doc-cards">${page.relatedPageIds.map(id=>card(doc,lookup(doc,id))).join('')}</div></section>`:''}
<section class="sources" aria-labelledby="docs-sources"><h2 id="docs-sources">${e(labels.sources)}</h2><p>${e(labels.sourceNote)}</p><ul>${page.sourceIds.map(id=>{const s=doc.sources.find(x=>x.id===id);return `<li><a href="${e(s.url)}" rel="noopener noreferrer">${e(s.title)}</a></li>`;}).join('')}</ul></section>
</article><nav class="page-pagination" aria-label="Guide pagination">${adjacent(-1,labels.previous)}${adjacent(1,labels.next)}</nav>
</main><footer class="site-footer"><strong>${e(doc.site.name)}</strong><p>${e(doc.site.footerText)}</p></footer></div><aside class="toc-sidebar" aria-label="${e(labels.onThisPage)}">${toc}</aside></div>
</body></html>\n`;
}
