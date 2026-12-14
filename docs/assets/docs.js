/* Optional enhancements only. Reading and navigation do not depend on JavaScript. */
'use strict';
(() => {
  const input = document.querySelector('#docs-search-input');
  const results = document.querySelector('#search-results');
  const search = document.querySelector('.docs-search');
  const base = document.documentElement.dataset.docsBase;
  let pendingIndex;
  const loadIndex = () => pendingIndex ??= fetch(document.documentElement.dataset.searchIndex)
    .then(response => { if (!response.ok) throw new Error('Search index unavailable'); return response.json(); });
  // Prefer an exact guide name. Otherwise, point to the most specific
  // section containing all the words the guide title does not cover.
  function match(page, query, tokens) {
    const title = page.title.toLowerCase();
    const summary = page.summary.toLowerCase();
    const body = page.text.toLowerCase();
    if (!tokens.every(t => body.includes(t) || title.includes(t) || summary.includes(t))) return null;
    const words = tokens.filter(t => !title.includes(t));
    let score = tokens.reduce((total, word) => total + (title.includes(word) ? 10 : summary.includes(word) ? 4 : 1), 0);
    if (!words.length) return {page, score: score + (title === query ? 60 : 30)};
    let best;
    let bonus = 0;
    // Older cached indexes still work, with links to the top of each guide.
    for (const [i, section] of (page.sections ?? []).entries()) {
      const text = page.text.slice(section.start, page.sections[i + 1]?.start).toLowerCase();
      if (!words.every(t => text.includes(t))) continue;
      const heading = section.title.toLowerCase();
      const weight = 1 + words.filter(t => heading.includes(t)).length * 6
        + (heading === query ? 12 : text.includes(query) ? 3 : 0);
      if (weight > bonus) { best = section; bonus = weight; }
    }
    return {page, section: best, score: score + bonus};
  }
  if (search && input && results) {
    search.hidden = false;
    const key = search.querySelector('kbd');
    if (key && /Mac|iPhone|iPad/i.test(navigator.platform)) key.textContent = '⌘ K';
    document.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        input.focus({preventScroll:true});
        input.select();
        search.scrollIntoView({block:'start'});
      }
    });
    input.addEventListener('focus', () => { loadIndex().catch(() => { pendingIndex = undefined; }); }, {once:true});
    let serial = 0;
    input.addEventListener('input', async () => {
      const request = ++serial;
      const query = input.value.trim().toLowerCase();
      results.replaceChildren();
      results.hidden = true;
      if (!query) return;
      try {
        const index = await loadIndex();
        if (request !== serial) return;
        const tokens = [...new Set(query.split(/\s+/).slice(0, 12))];
        const ranked = index.pages.map(page => match(page, query, tokens)).filter(Boolean)
          .sort((a,b) => b.score - a.score).slice(0,8);
        const list = document.createElement('ul');
        for (const {page, section} of ranked) {
          const href = new URL(page.href,window.location.origin);
          if (href.origin !== window.location.origin || !href.pathname.startsWith(base)) continue;
          const item = document.createElement('li'), link = document.createElement('a');
          link.href = href.pathname + (section ? '#section-' + encodeURIComponent(section.id) : '');
          link.textContent = page.title;
          const context = document.createElement('span');
          context.className = section ? 'search-section' : 'search-summary';
          context.textContent = section ? section.title : page.summary;
          link.append(context);
          item.append(link);
          list.append(item);
        }
        results.hidden = false;
        if (list.childElementCount) results.replaceChildren(list);
        else results.textContent = results.dataset.empty;
      } catch {
        if (request === serial) {
          results.hidden = false;
          results.textContent = document.querySelector('#search-hint').textContent;
          pendingIndex = undefined;
        }
      }
    });
    search.addEventListener('keydown', event => {
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Escape') {
        input.value = '';
        results.replaceChildren();
        results.hidden = true;
        serial++;
        input.focus();
        return;
      }
      if (results.hidden) return;
      const matches = Array.from(results.querySelectorAll('a'));
      if (!matches.length) return;
      if (event.key === 'Enter' && event.target === input) {
        event.preventDefault();
        matches[0].click();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const index = matches.indexOf(event.target);
        if (index < 0 && event.key === 'ArrowUp') return;
        event.preventDefault();
        const next = index + (event.key === 'ArrowDown' ? 1 : -1);
        (matches[next] ?? input).focus();
      }
    });
  }
  // Keep the current guide in view without moving the article itself.
  const sidebar = document.querySelector('.sidebar');
  const activeGuide = sidebar?.querySelector('[aria-current="page"]');
  if (activeGuide) {
    const reveal = () => {
      if (!sidebar.clientHeight) return;
      const top = activeGuide.getBoundingClientRect().top - sidebar.getBoundingClientRect().top;
      if (top < 0 || top + activeGuide.offsetHeight > sidebar.clientHeight) {
        sidebar.scrollTop += top - sidebar.clientHeight / 2;
      }
    };
    reveal();
    document.fonts?.ready.then(reveal);
    window.addEventListener('resize', reveal);
  }
  const toc = document.querySelector('.toc-sidebar');
  const headings = Array.from(document.querySelectorAll('.article-section h2[id^="section-"]'));
  if (toc && headings.length) {
    let current, scheduled = false;
    const update = () => {
      scheduled = false;
      if (!toc.clientHeight) return;
      const top = toc.getBoundingClientRect().top + 42;
      let next = headings[0];
      for (const heading of headings) {
        if (heading.getBoundingClientRect().top > top) break;
        next = heading;
      }
      if (next === current) return;
      current = next;
      for (const link of toc.querySelectorAll('a')) {
        if (link.hash === '#' + next.id) {
          link.setAttribute('aria-current', 'location');
          const offset = link.getBoundingClientRect().top - toc.getBoundingClientRect().top;
          if (offset < 0 || offset + link.offsetHeight > toc.clientHeight) toc.scrollTop += offset - toc.clientHeight / 2;
        } else link.removeAttribute('aria-current');
      }
    };
    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(update);
    };
    window.addEventListener('scroll', schedule, {passive:true});
    window.addEventListener('resize', schedule);
    window.addEventListener('pageshow', schedule);
    document.fonts?.ready.then(schedule);
    schedule();
  }
  // On a phone the product links scroll sideways (bar.css). Keep the current
  // page in view, and mark the ends that have more so docs.css can fade them.
  const links = document.querySelector('.softn-bar-links');
  if (links) {
    const mark = () => {
      const more = [];
      if (links.scrollLeft > 1) more.push('start');
      if (links.scrollLeft + links.clientWidth < links.scrollWidth - 1) more.push('end');
      if (more.length) links.dataset.more = more.join(' '); else delete links.dataset.more;
    };
    // The Docs link: the current page on /docs/, the current section on a guide.
    const current = links.querySelector('[aria-current]');
    const reveal = () => {
      if (current && links.scrollWidth > links.clientWidth) {
        // Clear of the padding and of the 3rem fade, or to the end if that is nearer.
        const clear = (parseFloat(getComputedStyle(links).paddingRight) || 0) + 3 * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
        const past = current.getBoundingClientRect().right + clear - links.getBoundingClientRect().right;
        if (past > 0) links.scrollLeft = Math.min(links.scrollLeft + past, links.scrollWidth - links.clientWidth);
      }
      mark();
    };
    reveal();
    // The brand faces change the labels' widths once they load.
    document.fonts?.ready.then(reveal);
    links.addEventListener('scroll', mark, {passive:true});
    window.addEventListener('resize', mark);
  }
  // The theme switch, as on the site: the stored value is the reader's
  // choice, and every SoftN app on this origin reads the same key.
  const toggle = document.querySelector('.theme-toggle');
  if (toggle) {
    const KEY = 'softn.site.theme';
    const current = () => document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    const reflect = () => {
      const theme = current();
      toggle.setAttribute('aria-label', theme === 'dark' ? toggle.dataset.toLight : toggle.dataset.toDark);
      toggle.title = toggle.getAttribute('aria-label');
      for (const icon of toggle.querySelectorAll('[data-theme-icon]')) icon.style.display = icon.dataset.themeIcon === theme ? '' : 'none';
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', theme === 'light' ? '#f4f6f9' : '#101317');
    };
    toggle.addEventListener('click', () => {
      const next = current() === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try { localStorage.setItem(KEY, next); } catch { /* storage blocked; the page still switches */ }
      reflect();
    });
    reflect();
    toggle.hidden = false;
  }
  for (const button of document.querySelectorAll('.copy-code')) {
    button.hidden = false;
    // The label is read once, before any click: read on each click, a second
    // click within the 2.5 s took "Copied" as the label to go back to.
    const label = button.textContent;
    let restore;
    button.addEventListener('click', async () => {
      clearTimeout(restore);
      try {
        await navigator.clipboard.writeText(button.closest('.code-block').querySelector('pre code').textContent);
        button.textContent=button.dataset.copied;
      } catch { button.textContent=button.dataset.failed; }
      clearTimeout(restore);
      restore = setTimeout(()=>{button.textContent=label;},2500);
    });
  }
})();
