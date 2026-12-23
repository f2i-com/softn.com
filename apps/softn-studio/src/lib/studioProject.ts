import type {
  GameTemplate,
  AgentTask,
  Blueprint,
  BlueprintCollection,
  BlueprintPage,
  LogicLanguage,
  ProjectBrief,
  VFSFile,
} from '../types/studio';
import { PYTHON_PACKAGES, parseXDBFile, readPythonPackages } from '@softn/core/authoring';
import { addFormLogicBackend } from '@softn/editor-shared/formlogicBackend';
import { isPrivatePath } from './paths';
import { isJavaScriptLogicPath } from './sourceKinds';

/** What is there before anything is built, for each scene a game can start from. */
const GAME_STARTS: Record<GameTemplate, string> = {
  arena: 'Start in the coin arena with a fox and three coins.',
  grove: 'Start at Maple Shrine with a fox and five coins.',
  'platformer-2d': 'Start with Flag Run, a 2D platformer with coins, slimes and a flag to reach.',
  'adventure-2d': 'Start in Garden Walk, a 2D garden seen from above with coins to find.',
  'shooter-2d': 'Start with Sky Raid, a 2D space shooter.',
  'blank-2d': 'Start with an empty 2D scene.',
};

/**
 * The Python packages a project asks the runtime for (today only `torch`).
 *
 * manifest.json decides, because it is what the composer and the runtime
 * read: `"config": { "python": { "packages": ["torch"] } }`. Only while there
 * is no manifest yet does the brief's choice stand. A manifest that is not
 * JSON, or whose declaration is malformed, declares nothing — the validator
 * and the preview are where that is reported.
 */
export function projectPythonPackages(
  files: ReadonlyMap<string, { content: string | Uint8Array }>,
  brief?: Pick<ProjectBrief, 'pythonPackages'> | null,
): string[] {
  const manifest = files.get('manifest.json');
  if (!manifest) return (brief?.pythonPackages ?? []).filter((name) => PYTHON_PACKAGES.includes(name));
  if (typeof manifest.content !== 'string') return [];
  try {
    return readPythonPackages(JSON.parse(manifest.content)).packages;
  } catch {
    return [];
  }
}

/**
 * manifest.json's text with `name` added to `config.python.packages`, keeping
 * everything else it says; `null` when the text is not a JSON object or the
 * name is not a package the runtime offers. Already declared: the text back
 * unchanged.
 */
export function declarePythonPackage(manifestText: string, name: string): string | null {
  if (!PYTHON_PACKAGES.includes(name)) return null;
  let manifest: unknown;
  try {
    manifest = JSON.parse(manifestText);
  } catch {
    return null;
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return null;
  const record = manifest as Record<string, unknown>;
  const config = record.config && typeof record.config === 'object' && !Array.isArray(record.config)
    ? (record.config as Record<string, unknown>)
    : {};
  const python = config.python && typeof config.python === 'object' && !Array.isArray(config.python)
    ? (config.python as Record<string, unknown>)
    : {};
  const packages = Array.isArray(python.packages) ? python.packages.filter((p): p is string => typeof p === 'string') : [];
  if (packages.includes(name)) return manifestText;
  return JSON.stringify({ ...record, config: { ...config, python: { ...python, packages: [...packages, name] } } }, null, 2);
}

/**
 * The package a composer refusal is about, when the refusal is the one for a
 * Python file importing a package manifest.json does not declare — the one
 * refusal a single edit to the manifest fixes. `null` for anything else.
 */
export function undeclaredPythonPackage(message: string): string | null {
  const match = /\bimports (\w+), which an app asks for in manifest\.json/.exec(message);
  return match && PYTHON_PACKAGES.includes(match[1]) ? match[1] : null;
}

/**
 * The language a project's logic is in.
 *
 * The files decide when they can: the runtime reads a logic file's name and
 * nothing else, so a project whose logic is `.py` is Python whatever its
 * brief once said — an imported bundle has only an inferred brief, and a
 * project saved before the choice existed has no language in its brief at
 * all. When the files cannot decide — no logic yet, or both kinds, which the
 * validator refuses — the brief's choice stands, and without one, JavaScript.
 */
export function projectLogicLanguage(
  files: ReadonlyMap<string, unknown>,
  brief?: Pick<ProjectBrief, 'logicLanguage'> | null,
): LogicLanguage {
  if (files.has('scene.json') && files.has('sdk.js')) {
    if (files.has('game.ts')) return 'typescript';
    if (files.has('game.js')) return 'javascript';
  }
  let python = false;
  let typescript = false;
  let javascript = false;
  for (const path of files.keys()) {
    if (isPrivatePath(path)) continue;
    const lower = path.toLowerCase();
    if (lower.endsWith('.py') && !lower.startsWith('assets/')) python = true;
    else if (/\.(?:tsx?|mts)$/i.test(lower) && !lower.startsWith('assets/')) typescript = true;
    else if (isJavaScriptLogicPath(path)) javascript = true;
  }
  if (python && !javascript && !typescript) return 'python';
  if (typescript && !python) return 'typescript';
  if (javascript && !python) return 'javascript';
  return brief?.logicLanguage ?? 'javascript';
}

/**
 * Escape text before it goes into generated HTML.
 *
 * Everything interpolated below is untrusted: the app name and description come
 * from whatever the user typed into the brief, and collection and page names can
 * come straight back from the model. Without this, a name of
 * `</title><script>…</script>` closed the title element and injected into the
 * head of every generated page, and a description carrying `<img src=x onerror=…>`
 * landed verbatim in the body.
 *
 * slugify() is not a substitute — it happens to strip to [a-z0-9-] and so is
 * safe for href, but it is not an escaper and must not be relied on as one.
 */
function esc(value: unknown): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'page';
}

function titleCase(value: string): string {
  return value
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function buildPages(brief: ProjectBrief): BlueprintPage[] {
  // A brief that names no pages is planned as one. It was planned as three (Home, Overview,
  // and Workspace or Data): two pages nobody asked for, which the build was then told to make
  // and which stayed in the bundle as placeholders when it did not. The first page lists the
  // collections, so a brief with data needs no page of its own for them either.
  const requestedPages = brief.pages.length > 0 ? brief.pages : [brief.gameStudio ? 'Play' : 'Home'];

  return requestedPages.map((name, index) => {
    const slug = slugify(name);
    return {
      id: `${slug}-page`,
      name: titleCase(name),
      route: index === 0 ? '/' : `/${slug}`,
      layout: brief.target === 'desktop' ? 'stack' : 'responsive-shell',
      components: brief.gameStudio ? ['game-canvas', 'score', 'controls'] : index === 0
        ? ['hero', 'summary', 'primary-action']
        : ['section-header', 'content-grid'],
    };
  });
}

function buildCollections(brief: ProjectBrief): BlueprintCollection[] {
  // Two names with one key ("Tasks", "tasks") are one collection: the key is what the
  // directory stores it under, what a <data> alias is, and the name of its .xdb file, so a
  // second one would write a path the project already has.
  const keys = new Set<string>();
  const names = brief.collections.filter((name) => {
    const key = collectionKey(name);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
  return names.map((name) => ({
    id: `${slugify(name)}-collection`,
    name: titleCase(name),
    fields: [
      { name: 'id', type: 'string', required: true },
      { name: 'title', type: 'string', required: true },
      { name: 'status', type: 'string', required: false, defaultValue: 'draft' },
      { name: 'updatedAt', type: 'date', required: false },
    ],
    relationships: [],
  }));
}

export function generateBlueprintFromBrief(brief: ProjectBrief): Blueprint {
  const pages = buildPages(brief);
  const collections = buildCollections(brief);

  return {
    appName: brief.appName,
    target: brief.target,
    style: brief.style,
    pages,
    collections,
    navigation: {
      type: pages.length > 4 ? 'sidebar' : 'tabs',
      items: pages.map((page) => page.name),
    },
    // Each line is said of a plan it is true of. The one about data was shown to every plan
    // that did not ask for sign-in, a brief with no collections among them.
    risks: [
      brief.target === 'dual' ? 'Dual-target apps should avoid target-specific assumptions.' : 'Review generated layouts before export.',
      ...(brief.authNeeded ? ['Authentication flows require provider and session decisions before production.'] : []),
      ...(collections.length > 0 ? ['Data workflows may need collection-specific validation.'] : []),
    ],
    // What is true of every plan made here. The second line used to say "API providers should
    // be configured per role before advanced generation", of a plan that knows nothing of either.
    assumptions: brief.gameStudio ? [
      GAME_STARTS[brief.gameTemplate ?? 'arena'] + ' The agent can change the scene and gameplay.',
      ...(brief.containerBackend === 'javascript' || brief.containerBackend === 'typescript'
        ? ['The starter score API saves the best score for each name in XDB SQLite.'] : []),
    ] : [
      'The scaffold is a starting layout: the AI builds each page’s real content from your description.',
      'Pages and collections can be added, renamed or removed afterwards by asking in the chat.',
    ],
  };
}

/** How a note the person typed under "Revise the plan" is kept, among the plan's assumptions. */
export const REVISION_NOTE_PREFIX = 'Revision note: ';

/**
 * The notes the person added to the plan when reviewing it, in the order they
 * were added, as they typed them. They are the person's instructions for the
 * build, and the agent is sent them (agent/prompt.ts): kept with the
 * assumptions and sent nowhere, they were shown on the plan and never read.
 */
export function revisionNotes(blueprint: Pick<Blueprint, 'assumptions'> | null | undefined): string[] {
  return (blueprint?.assumptions ?? [])
    .filter((line) => line.startsWith(REVISION_NOTE_PREFIX))
    .map((line) => line.slice(REVISION_NOTE_PREFIX.length).trim())
    .filter(Boolean);
}

/** Whether a line of a plan's assumptions is a note the person added, not one of the plan's own. */
export function isRevisionNote(line: string): boolean {
  return line.startsWith(REVISION_NOTE_PREFIX);
}

/**
 * `next` with the person's notes from the plan it replaces. Changing the brief makes
 * the plan again from the brief, and the notes typed on the plan before were
 * dropped with it: nothing said so, and the build was asked for less than the
 * person had asked for.
 */
export function withRevisionNotesOf(next: Blueprint, previous: Pick<Blueprint, 'assumptions'> | null | undefined): Blueprint {
  const notes = (previous?.assumptions ?? []).filter((line) => isRevisionNote(line) && !next.assumptions.includes(line));
  return notes.length > 0 ? { ...next, assumptions: [...next.assumptions, ...notes] } : next;
}

export function generateTaskGraph(
  blueprint: Blueprint,
  brief?: Pick<ProjectBrief, 'appFormat' | 'logicLanguage' | 'gameStudio'> | null,
): AgentTask[] {
  const isContainer = brief?.appFormat === 'container' || brief?.logicLanguage === 'typescript';
  const containerEntry = brief?.logicLanguage === 'python' ? 'main.py' : brief?.logicLanguage === 'typescript' ? 'app.ts' : 'main.js';
  const scaffoldedFiles = brief?.gameStudio
    ? ['index.html', 'scene.json', 'main.js', 'sdk.js', brief.logicLanguage === 'typescript' ? 'game.ts' : 'game.js']
    : isContainer
    ? [MAIN_PAGE_PATH, 'styles.css', containerEntry]
    : [MAIN_PAGE_PATH, ...pageSlugs(blueprint.pages).map((slug) => pageFileCandidates(slug)[0])];
  return [
    {
      id: 'task-blueprint',
      title: 'Blueprint approved',
      description: 'Lock the structure, target, and data model.',
      status: 'complete',
      dependencies: [],
      retries: 0,
      files: ['builder/blueprint.json', 'builder/data-model.json'],
    },
    {
      id: 'task-pages',
      title: brief?.gameStudio ? 'Create the game' : isContainer ? 'Scaffold web container' : 'Scaffold pages',
      description: brief?.gameStudio ? 'Create a playable Game Studio scene and gameplay hooks.' : isContainer ? 'Create the HTML, CSS, and module entry shell.' : 'Create the initial page shells and navigation.',
      status: 'complete',
      dependencies: ['task-blueprint'],
      retries: 0,
      files: scaffoldedFiles,
    },
    {
      id: 'task-data',
      title: 'Seed data model',
      description: 'Create starter data files and relationship placeholders.',
      status: blueprint.collections.length > 0 ? 'complete' : 'skipped',
      dependencies: ['task-blueprint'],
      retries: 0,
      files: blueprint.collections.map((collection) => `xdb/${collectionKey(collection.name)}.xdb`),
    },
    {
      id: 'task-export',
      title: 'Prepare export bundle',
      description: 'Validate bundle shape for .softn download.',
      status: 'pending',
      dependencies: ['task-pages'],
      retries: 0,
      files: ['manifest.json', 'permission.json'],
    },
  ];
}

/**
 * The App theme for a brief's style: Dark is the dark one, and every other style is light.
 *
 * Only Minimal used to be light, so Clean, Bold and Playful, drawn light in the wizard, made
 * dark apps, and Dark differed from them in its accent alone. The wizard draws each style's
 * swatch from this and accentFor, so the two cannot disagree again (test/themeModeKept.test.ts).
 */
export function themeFor(style: ProjectBrief['style']): 'light' | 'dark' {
  return style === 'dark' ? 'dark' : 'light';
}

/**
 * The accent a style's headings wear, on its theme's ground. The light styles' accents are the
 * deep shade of their hue (4.5:1 or more on white): the bright ones they had (teal, orange,
 * amber at 2.1 to 2.8:1) were chosen for a dark ground, and are unreadable as heading text on
 * a light one.
 */
export function accentFor(style: ProjectBrief['style']): string {
  switch (style) {
    case 'bold': return '#c2410c';
    case 'minimal': return '#0f172a';
    case 'playful': return '#b45309';
    case 'dark': return '#38bdf8';
    case 'clean':
    default: return '#0f766e';
  }
}

/**
 * A collection name as the directory's storage and a `<data>` alias both
 * accept: a letter, then letters, digits and underscores, at most 32.
 */
export function collectionKey(value: string): string {
  const key = value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32);
  if (!key) return 'items';
  return /^[a-z]/.test(key) ? key : `c_${key}`.slice(0, 32);
}

/** A field name usable as `item.<name>` in a template; others are left out of the scaffold. */
const FIELD_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Text that goes into a .ui template as text: escaped like markup, and with
 * braces removed, since `{…}` in a template is an expression. Names the app
 * shows come through logic as data instead (see buildMainLogic); this is for
 * the few labels a page states in place.
 */
function uiText(value: unknown): string {
  return esc(String(value).replace(/[{}]/g, ''));
}

/**
 * Each page's slug, made unique when two names collapse to one.
 *
 * This is the one page-path rule. The scaffold writes `pages/<slug>.html`
 * with it; the pages panel and the validator find a page's file with it. They
 * used to have three copies that disagreed — the panel looked only in
 * `pages/` and `ui/`, so clicking a page of a project Studio had just created
 * found nothing and did nothing.
 */
export function pageSlugs(pages: readonly Pick<BlueprintPage, 'name'>[]): string[] {
  // The number is counted up until the slug is one no page has: a second "Home" was given
  // home-2 whether or not a page named "Home 2" already had it.
  const taken = new Set<string>();
  return pages.map((page) => {
    const base = slugify(page.name);
    let slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
    taken.add(slug);
    return slug;
  });
}

/**
 * The files a page with this slug may live in, in the order they are looked
 * for: where the scaffold writes it first, then where it wrote pages before
 * it wrote them as HTML (`ui/pages/<slug>.ui`), then the shapes an imported
 * or hand-made project uses.
 */
export function pageFileCandidates(slug: string): string[] {
  return [`pages/${slug}.html`, `ui/pages/${slug}.ui`, `ui/${slug}.ui`, `pages/${slug}.ui`, `pages/${slug}.htm`];
}

/**
 * The app's main page in a new project: `index.html`, where a site's first
 * page is. A project made before has `ui/main.ui`, and runs as it did.
 */
export const MAIN_PAGE_PATH = 'index.html';

/** The file blueprint page `index` lives in, or null when the project has none of its candidates. */
export function findPageFile(
  files: ReadonlyMap<string, unknown>,
  pages: readonly Pick<BlueprintPage, 'name'>[],
  index: number,
): string | null {
  const slug = pageSlugs(pages)[index];
  if (slug === undefined) return null;
  return pageFileCandidates(slug).find((path) => files.has(path)) ?? null;
}

/** The component name a page file declares: an identifier, starting with a letter. */
function pageComponentName(slug: string): string {
  const base = titleCase(slug).replace(/[^A-Za-z0-9]/g, '');
  return /^[A-Za-z]/.test(base) ? `${base}Page` : `Page${base}`;
}

/** The `<data>` block binding every collection, the same on the shell and every page. */
function buildDataBlock(blueprint: Blueprint): string {
  if (blueprint.collections.length === 0) return '';
  const lines = blueprint.collections.map((c) => `  <collection name="${collectionKey(c.name)}" as="${collectionKey(c.name)}" />`);
  return `<data>\n${lines.join('\n')}\n</data>\n\n`;
}

/** Where a scaffolded app keeps its icon, named by the manifest's `icon`. */
export const APP_ICON_PATH = 'assets/icon.svg';

/**
 * The icon a new app starts with: a tile in the style's accent with three
 * lines on it. A bundle without an icon is one the inspector warns about
 * ("the card will show the first letter of the name"), so every new app wore
 * a warning from its first moment that nothing in Studio could act on, and
 * that the agent was shown again after every check. It is an SVG, which is
 * text: the person can ask for another, and the agent can draw it. Nothing
 * the person typed goes into it.
 */
export function appIconSvg(accent: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="App icon">
  <rect width="64" height="64" rx="14" fill="${accent}" />
  <rect x="16" y="19" width="32" height="6" rx="3" fill="#ffffff" />
  <rect x="16" y="29" width="22" height="6" rx="3" fill="#ffffff" fill-opacity="0.8" />
  <rect x="16" y="39" width="27" height="6" rx="3" fill="#ffffff" fill-opacity="0.6" />
</svg>
`;
}

/**
 * The app's shell: nav across the pages, and the page that is showing.
 *
 * What the user typed — the name, the description, the page labels — is not
 * written into the template at all. It is data in main.js, and the
 * template reads it; a name that closes a tag or opens an expression is then
 * only ever a string.
 */
function buildMainUi(brief: ProjectBrief, blueprint: Blueprint, slugs: string[], logicPath: string): string {
  const imports = slugs.map((slug) => `<import ${pageComponentName(slug)} from="./pages/${slug}.html" />`).join('\n');
  // One page is shown as it is: no row of buttons with a single button in it, and no switch
  // with a single branch. (App takes no `title`; one was written here and did nothing.)
  const single = slugs.length === 1;
  const switches = single
    ? `      <${pageComponentName(slugs[0])} />`
    : slugs
      .map((slug) => `      #if (page === ${JSON.stringify(slug)})\n        <${pageComponentName(slug)} />\n      #end`)
      .join('\n');
  const heading = `<Heading level={1} style:color="${accentFor(brief.style)}">{appName}</Heading>`;
  const header = single
    ? `      ${heading}`
    : `      <Stack direction="horizontal" gap="md" align="center" wrap>
        ${heading}
        <Spacer />
        #each (item in pages) key={item.id}
          <Button variant={page === item.id ? "primary" : "ghost"} size="sm" @click={() => go(item.id)}>{item.label}</Button>
        #end
      </Stack>`;
  return `${imports}

${buildDataBlock(blueprint)}<script src="${logicPath}"></script>

<App theme="${themeFor(brief.style)}">
  <Container size="lg">
    <Stack direction="vertical" gap="lg" padding="xl">
${header}
      <Text variant="muted">{appDescription}</Text>
${switches}
    </Stack>
  </Container>
</App>
`;
}

/**
 * One page: a component the shell imports. The first page lists every
 * collection.
 *
 * A bare template, nothing else: the runtime's composer replaces `<HomePage />`
 * in the shell with the imported file's text as it stands, so a `<component>`
 * declaration or a `<data>` block here would land inside the shell's tree and
 * fail to parse. The shell binds the collections; an inlined page sees them.
 */
function buildPageUi(blueprint: Blueprint, page: BlueprintPage, index: number): string {
  const label = uiText(page.name);
  const parts: string[] = [];
  parts.push(`<Stack direction="vertical" gap="md">\n  <Heading level={2}>${label}</Heading>`);
  if (index === 0) {
    parts.push(`  <Text variant="muted">The first page of the app. Describe to the AI what belongs here and it will build it out.</Text>`);
    for (const collection of blueprint.collections) {
      const key = collectionKey(collection.name);
      const fields = collection.fields.filter((f) => f.name !== 'id' && FIELD_IDENT.test(f.name)).slice(0, 4);
      // A record bound from a collection carries its fields under `data`;
      // `id` and the timestamps sit beside it. The loop is keyed by that id, as
      // the guide teaches: without a key the page warns on every render, and
      // the agent was shown that warning after every check of a new app.
      const cells = fields.length > 0
        ? fields.map((f) => `          <Text>{item.data.${f.name}}</Text>`).join('\n')
        : `          <Text>{JSON.stringify(item.data)}</Text>`;
      parts.push(`  <Card title="${uiText(collection.name)}">
    #each (item in ${key}) key={item.id}
      <Stack direction="horizontal" gap="md" align="center" wrap>
${cells}
      </Stack>
    #empty
      <EmptyState title="Nothing here yet" description="Records in this collection will appear here." />
    #end
  </Card>`);
    }
  } else {
    parts.push(`  <Text variant="muted">A starting point. Describe to the AI what this page does and it will build it out.</Text>`);
    if (page.components.length > 0) {
      const items = page.components.map((c) => `      <ListItem>${uiText(c)}</ListItem>`).join('\n');
      parts.push(`  <Card title="Planned for this page">\n    <List>\n${items}\n    </List>\n  </Card>`);
    }
  }
  parts.push(`</Stack>\n`);
  return parts.join('\n');
}

/**
 * The app's state and the names it shows. Everything from the brief goes in
 * through JSON.stringify: this is generated JavaScript, where an HTML escaper
 * is no help, and a name carrying a quote once closed the literal it sat in.
 */
function buildMainLogic(brief: ProjectBrief, blueprint: Blueprint, slugs: string[]): string {
  const pages = blueprint.pages.map((page, i) => ({ id: slugs[i], label: page.name }));
  return [
    '// The app shell: which page is showing, and the names the shell displays.',
    `let appName = ${JSON.stringify(brief.appName)}`,
    `let appDescription = ${JSON.stringify(brief.description)}`,
    `let pages = ${JSON.stringify(pages)}`,
    `let page = ${JSON.stringify(slugs[0] ?? 'home')}`,
    '',
    'function go(id) {',
    '  page = id',
    '}',
    '',
    'function _init() {',
    '  console.log(appName + " initialized")',
    '}',
    '',
  ].join('\n');
}

/**
 * buildMainLogic in Python: the same state under the same names, so the one
 * shell template reads either, and `go` with the `global` a Python function
 * needs to assign module state.
 *
 * The brief's text goes in through JSON.stringify here too. That is valid
 * Python only because every value is a string, or a list of objects whose
 * values are strings: JSON's string escapes are Python's, and its `[…]` and
 * `{"k": …}` are Python's list and dict. A `true`, `false` or `null` would not
 * be — Python spells them `True`, `False` and `None` — so nothing else may be
 * written this way.
 */
function buildMainPython(brief: ProjectBrief, blueprint: Blueprint, slugs: string[]): string {
  const pages = blueprint.pages.map((page, i) => ({ id: slugs[i], label: page.name }));
  return [
    '# The app shell: which page is showing, and the names the shell displays.',
    '# Every top-level name is state the template reads; every def is a',
    '# function it can call.',
    `appName = ${JSON.stringify(brief.appName)}`,
    `appDescription = ${JSON.stringify(brief.description)}`,
    `pages = ${JSON.stringify(pages)}`,
    `page = ${JSON.stringify(slugs[0] ?? 'home')}`,
    '',
    '',
    'def go(page_id):',
    '    # Assigning a module-level name needs `global`, or Python makes a local.',
    '    global page',
    '    page = page_id',
    '',
  ].join('\n');
}

/**
 * A seed record per collection, in the flat form the runtime reads, with a
 * value in every field so the first page shows a row rather than a blank one.
 */
function buildXdb(collection: BlueprintCollection): string {
  const key = collectionKey(collection.name);
  const sample = (f: BlueprintCollection['fields'][number]): unknown => {
    if (f.defaultValue !== undefined) return f.defaultValue;
    if (f.type === 'number') return 1;
    if (f.type === 'boolean') return false;
    if (f.type === 'date') return new Date().toISOString().slice(0, 10);
    return `Sample ${f.name}`;
  };
  return JSON.stringify({
    collection: key,
    records: collection.fields.length > 0
      ? [{
          id: '1',
          ...Object.fromEntries(collection.fields.filter((f) => f.name !== 'id').map((f) => [f.name, sample(f)])),
        }]
      : [],
  }, null, 2);
}

/**
 * The starter project: a bundle the runtime opens and the directory takes,
 * plus Studio's own notes under builder/.
 *
 * It used to be HTML pages behind a manifest `entry` field — a shape nothing
 * else in SoftN read — and then `ui/main.ui` with `logic/main.logic`. A page
 * can be written as an HTML page now, so it is HTML again, run by the
 * runtime: `index.html` names its code with `<script src="main.js">`, imports
 * `pages/<slug>.html`, and `main` in the manifest names it.
 *
 * The logic is `main.js` or, when the brief chose Python, `main.py`; the
 * file's name is what tells the runtime which it is.
 */
function buildContainerBackendStarter(
  runtime: 'php' | 'javascript' | 'typescript',
  appName: string
): { entry: string; source: string; schemaSql: string } {
  const safeTitle = appName.replace(/'/g, "''");
  const schemaSql = [
    'CREATE TABLE IF NOT EXISTS items (',
    '  id INTEGER PRIMARY KEY AUTOINCREMENT,',
    '  title TEXT NOT NULL,',
    '  done INTEGER NOT NULL DEFAULT 0,',
    "  created_at TEXT NOT NULL DEFAULT (datetime('now'))",
    ');',
    '',
    `INSERT INTO items (title, done) VALUES ('Welcome to ${safeTitle}', 0);`,
    "INSERT INTO items (title, done) VALUES ('Edit backend code and reload preview', 0);",
    '',
  ].join('\n');

  if (runtime === 'php') {
    return {
      entry: 'backend/index.php',
      schemaSql,
      source: `<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');

$pdo = new PDO('sqlite:app.db');
$pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
$pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/api/items', PHP_URL_PATH) ?: '/api/items';

if ($method === 'GET' && $path === '/api/health') {
    echo json_encode(['ok' => true, 'runtime' => 'php']);
    exit;
}

if ($method === 'GET' && $path === '/api/items') {
    $rows = $pdo->query('SELECT id, title, done, created_at FROM items ORDER BY id DESC')->fetchAll();
    echo json_encode(['items' => $rows]);
    exit;
}

if ($method === 'POST' && $path === '/api/items') {
    $raw = file_get_contents('php://input') ?: '{}';
    $data = json_decode($raw, true);
    $title = trim((string)($data['title'] ?? ''));
    if ($title === '') {
        http_response_code(422);
        echo json_encode(['error' => 'Title is required']);
        exit;
    }
    $stmt = $pdo->prepare('INSERT INTO items (title, done) VALUES (?, 0)');
    $stmt->execute([$title]);
    $id = (int)$pdo->lastInsertId();
    $item = $pdo->query('SELECT id, title, done, created_at FROM items WHERE id = ' . $id)->fetch();
    http_response_code(201);
    echo json_encode(['item' => $item]);
    exit;
}

if ($method === 'PATCH' && preg_match('#^/api/items/(\\d+)$#', $path, $m)) {
    $id = (int)$m[1];
    $stmt = $pdo->prepare('UPDATE items SET done = CASE WHEN done = 0 THEN 1 ELSE 0 END WHERE id = ?');
    $stmt->execute([$id]);
    $item = $pdo->query('SELECT id, title, done, created_at FROM items WHERE id = ' . $id)->fetch();
    echo json_encode(['item' => $item]);
    exit;
}

if ($method === 'DELETE' && preg_match('#^/api/items/(\\d+)$#', $path, $m)) {
    $id = (int)$m[1];
    $stmt = $pdo->prepare('DELETE FROM items WHERE id = ?');
    $stmt->execute([$id]);
    echo json_encode(['deleted' => $id]);
    exit;
}

http_response_code(404);
echo json_encode(['error' => 'Route not found', 'path' => $path]);
`,
    };
  }

  const isTs = runtime === 'typescript';
  return {
    entry: isTs ? 'backend/index.ts' : 'backend/index.js',
    schemaSql,
    source: `${isTs ? 'interface BackendReq { method: string; path: string; body?: string; }\n\n' : ''}function json(data${isTs ? ': unknown' : ''}, status${isTs ? ': number' : ''} = 200) {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(data),
  };
}

function handleRequest(req${isTs ? ': BackendReq' : ''}) {
  const db = sqlite.open('app.db');
  const method = (req.method || 'GET').toUpperCase();
  const path = req.path || '/api/items';

  if (method === 'GET' && path === '/api/health') {
    return json({ ok: true, runtime: ${JSON.stringify(runtime)} });
  }

  if (method === 'GET' && path === '/api/items') {
    const items = db.query('SELECT id, title, done, created_at FROM items ORDER BY id DESC', []);
    return json({ items });
  }

  if (method === 'POST' && path === '/api/items') {
    const payload = JSON.parse(req.body || '{}');
    const title = String(payload.title || '').trim();
    if (!title) return json({ error: 'Title is required' }, 422);
    const res = db.execute('INSERT INTO items (title, done) VALUES (?, 0)', [title]);
    const item = db.first('SELECT id, title, done, created_at FROM items WHERE id = ?', [res.lastInsertRowid]);
    return json({ item }, 201);
  }

  const match = path.match(/^\\/api\\/items\\/(\\d+)$/);
  if (match && method === 'PATCH') {
    const id = Number(match[1]);
    db.execute('UPDATE items SET done = CASE WHEN done = 0 THEN 1 ELSE 0 END WHERE id = ?', [id]);
    const item = db.first('SELECT id, title, done, created_at FROM items WHERE id = ?', [id]);
    return json({ item });
  }

  if (match && method === 'DELETE') {
    const id = Number(match[1]);
    db.execute('DELETE FROM items WHERE id = ?', [id]);
    return json({ deleted: id });
  }

  return json({ error: 'Route not found', path }, 404);
}
`,
  };
}

function scaffoldV2ContainerFiles(
  brief: ProjectBrief,
  blueprint: Blueprint,
  slugs: string[],
  xdbPaths: string[],
  packages: string[],
  requirements: string
): Array<{ path: string; content: string }> {
  const lang = brief.logicLanguage ?? 'javascript';
  const python = lang === 'python';
  const ts = lang === 'typescript';
  const logicPath = python ? 'main.py' : ts ? 'app.ts' : 'main.js';
  const backendRuntime =
    brief.containerBackend === 'php' ||
    brief.containerBackend === 'javascript' ||
    brief.containerBackend === 'typescript'
      ? brief.containerBackend
      : null;
  const wantsFormLogic = brief.containerBackend === 'formlogic';
  const backendStarter = backendRuntime ? buildContainerBackendStarter(backendRuntime, brief.appName) : null;
  const accent = accentFor(brief.style);
  const theme = themeFor(brief.style);
  const pagesMeta = blueprint.pages.map((page, i) => ({ id: slugs[i], label: page.name }));
  const colNames = blueprint.collections.map((c) => ({ key: collectionKey(c.name), title: c.name }));

  const scriptTag = python
    ? `<script type="text/python" src="./${logicPath}"></script>`
    : `<script type="module" src="./${logicPath}"></script>`;

  const indexHtml = `<!DOCTYPE html>
<html lang="en" data-theme="${theme}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(brief.appName)}</title>
    <link rel="icon" href="./${APP_ICON_PATH}" />
    <link rel="stylesheet" href="softn:ui.css" />
    <link rel="stylesheet" href="./styles.css" />
  </head>
  <body>
    <div id="app" class="container stack gap-lg"></div>
    ${scriptTag}
  </body>
</html>
`;

  const stylesCss = `:root {
  --app-accent: ${accent};
}

.app-header {
  padding-top: var(--softn-space-md);
}

.app-title {
  margin: 0;
  color: var(--app-accent);
}
`;

  const jsOrTsSource = backendStarter
    ? [
        "import { h, render } from 'preact';",
        "import { useEffect, useState } from 'preact/hooks';",
        "import htm from 'htm';",
        '',
        'const html = htm.bind(h);',
        `const appName${ts ? ': string' : ''} = ${JSON.stringify(brief.appName)};`,
        `const appDescription${ts ? ': string' : ''} = ${JSON.stringify(brief.description)};`,
        ...(ts ? ['interface ItemRow { id: number; title: string; done: number; created_at: string; }'] : []),
        '',
        'function App() {',
        `  const [items, setItems] = useState${ts ? '<ItemRow[]>' : ''}([]);`,
        "  const [draft, setDraft] = useState('');",
        "  const [status, setStatus] = useState('Loading sandboxed backend...');",
        '',
        '  async function refresh() {',
        "    const res = await fetch('/api/items');",
        '    const data = await res.json();',
        '    setItems(Array.isArray(data.items) ? data.items : []);',
        `    setStatus(${JSON.stringify(`${backendRuntime?.toUpperCase()} + SQLite backend ready`)});`,
        '  }',
        '',
        '  useEffect(() => {',
        '    void refresh();',
        '  }, []);',
        '',
        `  async function addItem(e${ts ? ': Event' : ''}) {`,
        '    e.preventDefault();',
        '    const title = draft.trim();',
        '    if (!title) return;',
        "    await fetch('/api/items', {",
        "      method: 'POST',",
        "      headers: { 'content-type': 'application/json' },",
        '      body: JSON.stringify({ title }),',
        '    });',
        "    setDraft('');",
        '    await refresh();',
        '  }',
        '',
        `  async function toggleItem(id${ts ? ': number' : ''}) {`,
        "    await fetch('/api/items/' + id, { method: 'PATCH' });",
        '    await refresh();',
        '  }',
        '',
        `  async function removeItem(id${ts ? ': number' : ''}) {`,
        "    await fetch('/api/items/' + id, { method: 'DELETE' });",
        '    await refresh();',
        '  }',
        '',
        '  return html`',
        '    <div class="stack gap-md app-header">',
        '      <div class="row between wrap gap-sm">',
        '        <h1 class="app-title">${appName}</h1>',
        '        <span class="badge">${status}</span>',
        '      </div>',
        '      <p class="muted">${appDescription}</p>',
        '      <form class="row gap-xs" onSubmit=${addItem}>',
        '        <input',
        '          value=${draft}',
        `          onInput=\${(e${ts ? ': Event' : ''}) => setDraft((e.target${ts ? ' as HTMLInputElement' : ''}).value)}`,
        '          placeholder="Add item to SQLite..."',
        '        />',
        '        <button type="submit" class="btn primary">Add</button>',
        '      </form>',
        '      <div class="stack gap-xs">',
        '        ${items.map((item) => html`',
        '          <div key=${item.id} class="card row between gap-sm">',
        '            <button type="button" class="btn" onClick=${() => toggleItem(item.id)}>${item.done ? "Done" : "Open"}</button>',
        '            <span style=${{ flex: 1, textDecoration: item.done ? "line-through" : "none" }}>${item.title}</span>',
        '            <button type="button" class="btn danger" onClick=${() => removeItem(item.id)}>Delete</button>',
        '          </div>',
        '        `)}',
        '      </div>',
        '    </div>',
        '  `;',
        '}',
        '',
        "const root = document.getElementById('app');",
        'if (root) render(html`<${App} />`, root);',
        '',
      ].join('\n')
    : [
        "import { h, render } from 'preact';",
        "import { useState } from 'preact/hooks';",
        "import htm from 'htm';",
        ...(colNames.length > 0 ? ["import { db } from 'softn:db';"] : []),
        '',
        'const html = htm.bind(h);',
        `const appName${ts ? ': string' : ''} = ${JSON.stringify(brief.appName)};`,
        `const appDescription${ts ? ': string' : ''} = ${JSON.stringify(brief.description)};`,
        `const pages${ts ? ': Array<{ id: string; label: string }>' : ''} = ${JSON.stringify(pagesMeta)};`,
        `const collections${ts ? ': Array<{ key: string; title: string }>' : ''} = ${JSON.stringify(colNames)};`,
        '',
        'function App() {',
        `  const [page, setPage] = useState(${JSON.stringify(slugs[0] ?? 'home')});`,
        '  return html`',
        '    <div class="stack gap-md app-header">',
        '      <div class="row between wrap gap-sm">',
        '        <h1 class="app-title">${appName}</h1>',
        '        ${pages.length > 1 ? html`',
        '          <nav class="row gap-xs">',
        '            ${pages.map((item) => html`',
        '              <button key=${item.id} class=${page === item.id ? "btn primary" : "btn"} onClick=${() => setPage(item.id)}>${item.label}</button>',
        '            `)}',
        '          </nav>',
        '        ` : null}',
        '      </div>',
        '      <p class="muted">${appDescription}</p>',
        ...(colNames.length > 0
          ? [
              '      ${collections.map((col) => {',
              '        const rows = db.query(col.key);',
              '        return html`',
              '          <section key=${col.key} class="card stack gap-xs">',
              '            <h2>${col.title}</h2>',
              '            <div class="muted">${rows.length} seeded record(s)</div>',
              '          </section>',
              '        `;',
              '      })}',
            ]
          : [
              '      <section class="card stack gap-xs">',
              ...(pagesMeta.length > 1 ? ['        <h2>${pages.find((p) => p.id === page)?.label}</h2>'] : []),
              `        <p class="muted">This page is empty. Have the AI build it, or open ${logicPath} and write it yourself.</p>`,
              '      </section>',
            ]),
        '    </div>',
        '  `;',
        '}',
        '',
        "const root = document.getElementById('app');",
        'if (root) render(html`<${App} />`, root);',
        '',
      ].join('\n');

  const pySource = [
    'import js',
    '',
    `app_name = ${JSON.stringify(brief.appName)}`,
    `app_description = ${JSON.stringify(brief.description)}`,
    '',
    'root = js.document.getElementById("app")',
    'if root:',
    '    card = js.document.createElement("div")',
    '    card.className = "card stack gap-xs"',
    '    h1 = js.document.createElement("h1")',
    '    h1.className = "app-title"',
    '    h1.textContent = app_name',
    '    p = js.document.createElement("p")',
    '    p.className = "muted"',
    '    p.textContent = app_description',
    '    card.appendChild(h1)',
    '    card.appendChild(p)',
    '    root.appendChild(card)',
    '',
  ].join('\n');

  const backendAssetFiles = backendStarter
    ? [backendStarter.entry, 'backend/schema.sql']
    : [];

  let manifestObj: Record<string, unknown> = {
    engine: 2,
    name: brief.appName,
    version: '2.0.0',
    description: brief.description,
    main: MAIN_PAGE_PATH,
    icon: APP_ICON_PATH,
    target: brief.target,
    ...(backendStarter && backendRuntime
      ? {
          backend: {
            runtime: backendRuntime,
            entry: backendStarter.entry,
            mode: 'api',
            routes: ['/api/'],
          },
          databases: [
            {
              name: 'app',
              engine: 'sqlite',
              file: 'app.db',
              seedSql: 'backend/schema.sql',
              persist: true,
            },
          ],
        }
      : {}),
    files: {
      ui: [MAIN_PAGE_PATH],
      logic: [
        logicPath,
        ...(backendStarter && backendRuntime !== 'php' ? [backendStarter.entry] : []),
      ],
      xdb: xdbPaths,
      assets: [
        APP_ICON_PATH,
        'styles.css',
        ...backendAssetFiles.filter((p) => !(backendRuntime !== 'php' && p === backendStarter?.entry)),
      ],
    },
    config: {
      execution: 'worker',
      theme: { mode: theme },
      ...(packages.length > 0 ? { python: { packages } } : {}),
    },
    pages: blueprint.pages.map((page) => ({
      id: page.id,
      name: page.name,
      path: MAIN_PAGE_PATH,
      route: page.route,
    })),
  };

  let formLogicExtraFiles: Array<{ path: string; content: string }> = [];
  if (wantsFormLogic) {
    const fl = addFormLogicBackend(manifestObj, [MAIN_PAGE_PATH, logicPath, 'styles.css', APP_ICON_PATH, ...xdbPaths]);
    manifestObj = fl.manifest;
    formLogicExtraFiles = Object.entries(fl.files).map(([path, content]) => ({ path, content }));
  }

  const files: Array<{ path: string; content: string }> = [
    {
      path: 'manifest.json',
      content: JSON.stringify(manifestObj, null, 2),
    },
    {
      path: 'permission.json',
      content: JSON.stringify({ permissions: {} }, null, 2),
    },
    {
      path: APP_ICON_PATH,
      content: appIconSvg(accent),
    },
    {
      path: 'styles.css',
      content: stylesCss,
    },
    {
      path: MAIN_PAGE_PATH,
      content: indexHtml,
    },
    {
      path: logicPath,
      content: python ? pySource : jsOrTsSource,
    },
    ...(backendStarter
      ? [
          { path: backendStarter.entry, content: backendStarter.source },
          { path: 'backend/schema.sql', content: backendStarter.schemaSql },
        ]
      : []),
    ...formLogicExtraFiles,
    {
      path: 'builder/blueprint.json',
      content: JSON.stringify(blueprint, null, 2),
    },
    {
      path: 'builder/data-model.json',
      content: JSON.stringify({ collections: blueprint.collections }, null, 2),
    },
    {
      path: 'builder/requirements.md',
      content: requirements,
    },
    {
      path: 'builder/task-graph.json',
      content: JSON.stringify(generateTaskGraph(blueprint, brief), null, 2),
    },
    {
      path: 'builder/component-map.json',
      content: JSON.stringify(
        {
          pages: blueprint.pages.map((page) => ({
            id: page.id,
            path: MAIN_PAGE_PATH,
            components: page.components,
          })),
        },
        null,
        2
      ),
    },
    {
      path: 'builder/generation-log.json',
      content: JSON.stringify(
        [
          {
            type: 'architect',
            timestamp: new Date().toISOString(),
            message: 'Generated initial v2 Web Container blueprint from the guided brief.',
          },
        ],
        null,
        2
      ),
    },
    {
      path: 'builder/provider-config.json',
      content: JSON.stringify({ perRoleModels: 'configured in settings' }, null, 2),
    },
  ];

  for (const [index, collection] of blueprint.collections.entries()) {
    files.push({ path: xdbPaths[index], content: buildXdb(collection) });
  }
  return files;
}

export function scaffoldProjectFiles(brief: ProjectBrief, blueprint: Blueprint): Array<{ path: string; content: string }> {
  const slugs = pageSlugs(blueprint.pages);
  const pagePaths = slugs.map((slug) => pageFileCandidates(slug)[0]);
  const python = brief.logicLanguage === 'python';
  const logicPath = python ? 'main.py' : 'main.js';
  const packages = python ? (brief.pythonPackages ?? []).filter((name) => PYTHON_PACKAGES.includes(name)) : [];
  const xdbPaths = blueprint.collections.map((c) => `xdb/${collectionKey(c.name)}.xdb`);
  const requirements = [
    `# ${brief.appName}`,
    '',
    brief.description,
    '',
    `- Target: ${brief.target}`,
    `- AI: bring your own API key`,
    `- Style: ${brief.style}`,
    `- Authentication: ${brief.authNeeded ? 'required' : 'not required'}`,
    `- Logic: ${python ? 'Python' : brief.logicLanguage === 'typescript' ? 'TypeScript' : 'JavaScript'}`,
    ...(packages.length > 0 ? [`- Python packages: ${packages.join(', ')}`] : []),
  ].join('\n');

  if (brief.appFormat === 'container' || brief.logicLanguage === 'typescript') {
    return scaffoldV2ContainerFiles(brief, blueprint, slugs, xdbPaths, packages, requirements);
  }

  const classicBackendRuntime =
    brief.containerBackend === 'php' ||
    brief.containerBackend === 'javascript' ||
    brief.containerBackend === 'typescript'
      ? brief.containerBackend
      : null;
  const classicWantsFormLogic = brief.containerBackend === 'formlogic';
  const classicBackendStarter = classicBackendRuntime
    ? buildContainerBackendStarter(classicBackendRuntime, brief.appName)
    : null;
  const classicBackendAssets = classicBackendStarter
    ? [classicBackendStarter.entry, 'backend/schema.sql']
    : [];

  let classicManifest: Record<string, unknown> = {
    name: brief.appName,
    version: '1.0.0',
    description: brief.description,
    main: MAIN_PAGE_PATH,
    icon: APP_ICON_PATH,
    target: brief.target,
    ...(classicBackendStarter && classicBackendRuntime
      ? {
          backend: {
            runtime: classicBackendRuntime,
            entry: classicBackendStarter.entry,
            mode: 'api',
            routes: ['/api/'],
          },
          databases: [
            {
              name: 'app',
              engine: 'sqlite',
              file: 'app.db',
              seedSql: 'backend/schema.sql',
              persist: true,
            },
          ],
        }
      : {}),
    files: {
      ui: [MAIN_PAGE_PATH, ...pagePaths],
      logic: [logicPath],
      xdb: xdbPaths,
      assets: [APP_ICON_PATH, ...classicBackendAssets],
    },
    config: {
      theme: { mode: themeFor(brief.style) },
      // Declared only for Python: a JavaScript app cannot import a Python
      // package, and a declaration it cannot use would say otherwise.
      ...(packages.length > 0 ? { python: { packages } } : {}),
    },
    pages: blueprint.pages.map((page, i) => ({
      id: page.id,
      name: page.name,
      path: pagePaths[i],
      route: page.route,
    })),
  };

  let classicFormLogicFiles: Array<{ path: string; content: string }> = [];
  if (classicWantsFormLogic) {
    const fl = addFormLogicBackend(classicManifest, [MAIN_PAGE_PATH, ...pagePaths, logicPath, APP_ICON_PATH, ...xdbPaths]);
    classicManifest = fl.manifest;
    classicFormLogicFiles = Object.entries(fl.files).map(([path, content]) => ({ path, content }));
  }

  const files: Array<{ path: string; content: string }> = [
    {
      path: 'manifest.json',
      content: JSON.stringify(classicManifest, null, 2),
    },
    {
      // Nothing declared: the app gets no capability until this says
      // otherwise. The file is here so there is somewhere to say it.
      path: 'permission.json',
      content: JSON.stringify({ permissions: {} }, null, 2),
    },
    {
      path: APP_ICON_PATH,
      content: appIconSvg(accentFor(brief.style)),
    },
    {
      path: 'builder/blueprint.json',
      content: JSON.stringify(blueprint, null, 2),
    },
    {
      path: 'builder/data-model.json',
      content: JSON.stringify({ collections: blueprint.collections }, null, 2),
    },
    {
      path: 'builder/requirements.md',
      content: requirements,
    },
    {
      path: 'builder/task-graph.json',
      content: JSON.stringify(generateTaskGraph(blueprint), null, 2),
    },
    {
      path: 'builder/component-map.json',
      content: JSON.stringify({
        pages: blueprint.pages.map((page, i) => ({
          id: page.id,
          path: pagePaths[i],
          components: page.components,
        })),
      }, null, 2),
    },
    {
      path: 'builder/generation-log.json',
      content: JSON.stringify([
        {
          type: 'architect',
          timestamp: new Date().toISOString(),
          message: 'Generated initial starter blueprint from the guided brief.',
        },
      ], null, 2),
    },
    {
      path: 'builder/provider-config.json',
      content: JSON.stringify({ perRoleModels: 'configured in settings' }, null, 2),
    },
    {
      path: logicPath,
      content: python ? buildMainPython(brief, blueprint, slugs) : buildMainLogic(brief, blueprint, slugs),
    },
    {
      path: MAIN_PAGE_PATH,
      content: buildMainUi(brief, blueprint, slugs, logicPath),
    },
    ...(classicBackendStarter
      ? [
          { path: classicBackendStarter.entry, content: classicBackendStarter.source },
          { path: 'backend/schema.sql', content: classicBackendStarter.schemaSql },
        ]
      : []),
    ...classicFormLogicFiles,
  ];

  for (const [index, page] of blueprint.pages.entries()) {
    files.push({
      path: pagePaths[index],
      content: buildPageUi(blueprint, page, index),
    });
  }

  for (const [index, collection] of blueprint.collections.entries()) {
    files.push({ path: xdbPaths[index], content: buildXdb(collection) });
  }

  return files;
}

export function resolveManifest(files: Map<string, VFSFile>): Record<string, unknown> | null {
  const manifestFile = files.get('manifest.json');
  if (!manifestFile || typeof manifestFile.content !== 'string') return null;

  try {
    return JSON.parse(manifestFile.content) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function getPreviewablePaths(files: Map<string, VFSFile>): string[] {
  return Array.from(files.keys()).filter((path) => /\.(html|htm|md|txt|json|svg|png|jpg|jpeg|gif|webp|ui)$/i.test(path));
}

export function getBundleEntryPath(files: Map<string, VFSFile>): string | null {
  const manifest = resolveManifest(files);
  const normalizeEntry = (raw: unknown): string | null => {
    if (typeof raw !== 'string') return null;
    const cleaned = raw.trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
    return cleaned || null;
  };
  const frontendRoot =
    manifest && typeof manifest === 'object' && typeof (manifest as { frontendRoot?: unknown }).frontendRoot === 'string'
      ? (manifest as { frontendRoot: string }).frontendRoot.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
      : '';
  // `main` is the runtime's field; `entry` is what Studio wrote before it
  // emitted runnable bundles, and is still honoured for projects saved then.
  const rawAppRt = manifest && typeof manifest === 'object' ? (manifest as { applicationRuntime?: unknown }).applicationRuntime : null;
  const appRtEntry =
    rawAppRt && typeof rawAppRt === 'object' && !Array.isArray(rawAppRt)
      ? normalizeEntry((rawAppRt as { entry?: unknown }).entry)
      : null;
  const candidates = [
    normalizeEntry(manifest?.main),
    normalizeEntry(manifest?.entry),
    appRtEntry,
  ].filter((p): p is string => Boolean(p));
  for (const candidate of candidates) {
    if (files.has(candidate)) return candidate;
    if (frontendRoot) {
      const prefixed = `${frontendRoot}/${candidate}`;
      if (files.has(prefixed)) return prefixed;
    }
  }
  if (frontendRoot && files.has(`${frontendRoot}/index.html`)) {
    return `${frontendRoot}/index.html`;
  }

  if (files.has(MAIN_PAGE_PATH)) return MAIN_PAGE_PATH;
  if (files.has('ui/main.ui')) return 'ui/main.ui';
  if (files.has('pages/home.html')) return 'pages/home.html';

  const previewable = getPreviewablePaths(files);
  if (previewable.length === 0) return null;

  const uiFile = previewable.find((path) => /\.ui$/i.test(path));
  if (uiFile) return uiFile;

  const htmlFile = previewable.find((path) => /\.(html|htm)$/i.test(path));
  return htmlFile ?? previewable[0];
}

/** Keep a local preview selection only while it still belongs to this VFS. */
export function resolveActivePreviewPath(
  files: Map<string, VFSFile>,
  currentPath: string | null,
  workspacePath: string | null
): string | null {
  if (workspacePath && files.has(workspacePath)) return workspacePath;
  if (currentPath && files.has(currentPath)) return currentPath;
  return getBundleEntryPath(files);
}

/**
 * The pages a manifest lists, when the list can be taken whole: every entry
 * has a name and names a file the project has, and that file is the one the
 * Pages panel and the validator would find for a page of that name
 * (findPageFile). Null otherwise, and the pages are worked out from the files.
 *
 * Studio writes this list itself (scaffoldProjectFiles), and Builder carries
 * it through untouched, so an app that comes back has the pages it was
 * planned with. Read from the files alone it came back with its shell as a
 * page: "Main" first, and Home moved from / to /home.
 */
function manifestPages(manifest: Record<string, unknown> | null, files: Map<string, VFSFile>): BlueprintPage[] | null {
  const listed = manifest?.pages;
  if (!Array.isArray(listed) || listed.length === 0) return null;
  const pages: BlueprintPage[] = [];
  const paths: string[] = [];
  for (const [index, entry] of listed.entries()) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    const { id, name, path, route } = entry as Record<string, unknown>;
    if (typeof name !== 'string' || !name.trim() || typeof path !== 'string' || !files.has(path)) return null;
    const slug = slugify(name);
    pages.push({
      id: typeof id === 'string' && id ? id : `${slug}-page`,
      name: name.trim(),
      route: typeof route === 'string' && route ? route : index === 0 ? '/' : `/${slug}`,
      layout: 'imported',
      components: ['imported-file'],
    });
    paths.push(path);
  }
  return pages.every((_, index) => findPageFile(files, pages, index) === paths[index]) ? pages : null;
}

/** The plan's word for a value found in a record. */
function fieldTypeOf(value: unknown): BlueprintCollection['fields'][number]['type'] {
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (Array.isArray(value)) return 'array';
  if (value && typeof value === 'object') return 'object';
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(T|$)/.test(value) ? 'date' : 'string';
}

const PLAN_FIELD_TYPES = new Set(['string', 'number', 'boolean', 'date', 'array', 'object']);

/**
 * A collection's fields, read from its file: the schema's where it carries
 * one (Builder writes `schema.fields`), then whatever its records hold
 * besides, typed by the first value found. Nothing for a file that is not
 * text or does not parse; that is the validator's to report.
 */
function fieldsOfCollectionFile(path: string, content: string | Uint8Array | undefined): BlueprintCollection['fields'] {
  if (typeof content !== 'string' || !/\.xdb$/i.test(path)) return [];
  const fields: BlueprintCollection['fields'] = [];
  const seen = new Set<string>();
  const add = (name: string, type: BlueprintCollection['fields'][number]['type'], required: boolean) => {
    if (!name || seen.has(name)) return;
    seen.add(name);
    fields.push({ name, type, required });
  };
  try {
    const schema = (JSON.parse(content) as { schema?: { fields?: unknown } } | null)?.schema?.fields;
    if (Array.isArray(schema)) for (const field of schema) {
      if (!field || typeof field !== 'object') continue;
      const { name, type, required } = field as Record<string, unknown>;
      if (typeof name === 'string') add(name, PLAN_FIELD_TYPES.has(String(type)) ? (type as BlueprintCollection['fields'][number]['type']) : 'string', required === true);
    }
  } catch {
    return [];
  }
  // The runtime's own reader, so a record is its data whichever of the two forms the file is in.
  for (const record of parseXDBFile(path, content).records) {
    for (const [name, value] of Object.entries(record.data ?? {})) add(name, fieldTypeOf(value), false);
  }
  return fields;
}

export function inferBlueprintFromFiles(projectName: string, files: Map<string, VFSFile>): Blueprint {
  const manifest = resolveManifest(files);
  const previewable = getPreviewablePaths(files);
  const pages = manifestPages(manifest, files) ?? previewable
    .filter((path) => /\.(html|htm|ui)$/i.test(path))
    .map((path, index) => {
      const fileName = path.split('/').pop()?.replace(/\.(html|htm|ui)$/i, '') ?? `page-${index + 1}`;
      const slug = slugify(fileName);
      return {
        id: `${slug}-page`,
        name: titleCase(fileName),
        route: index === 0 ? '/' : `/${slug}`,
        layout: 'imported',
        components: ['imported-file'],
      };
    });

  const dataFiles = Array.from(files.keys())
    .filter((path) => /\.(xdb|json)$/i.test(path) && path !== 'manifest.json' && path !== 'permission.json' && !path.startsWith('builder/'))
    .map((path) => ({
      id: `${slugify(path)}-collection`,
      name: titleCase(path.split('/').pop()?.replace(/\.(xdb|json)$/i, '') ?? path),
      // The fields its records have: a collection used to come back with none, and the agent
      // was told "Notes []" of a file it then had to read to learn what a note is.
      fields: fieldsOfCollectionFile(path, files.get(path)?.content),
      relationships: [],
    }));

  return {
    appName: typeof manifest?.name === 'string' ? manifest.name : projectName,
    target: manifest?.target === 'desktop' || manifest?.target === 'dual' ? manifest.target : 'web',
    style: 'clean',
    pages,
    collections: dataFiles,
    navigation: {
      type: pages.length > 4 ? 'sidebar' : 'tabs',
      items: pages.map((page) => page.name),
    },
    risks: ['Imported projects may not include builder metadata.'],
    assumptions: ['Preview is reconstructed from the bundle contents and manifest when available.'],
  };
}

/**
 * A brief for a project that arrived without one. The language is the
 * project's own — pass `projectLogicLanguage(files)` — so a Python bundle is
 * edited in Python from the first turn.
 */
export function inferBriefFromBlueprint(
  blueprint: Blueprint,
  logicLanguage: LogicLanguage = 'javascript',
  description?: unknown,
  appFormat?: ProjectBrief['appFormat'],
): ProjectBrief {
  // The manifest's description is the one the person typed when the app was made here, and
  // what its author wrote when it was made elsewhere; only a bundle that says nothing of
  // itself is described as an import.
  const said = typeof description === 'string' ? description.trim() : '';
  return {
    ...(appFormat ? { appFormat } : {}),
    logicLanguage,
    appName: blueprint.appName,
    description: said || `Imported SoftN bundle for ${blueprint.appName}. Use AI to inspect, improve, and regenerate parts of the app without rewriting it from scratch.`,
    target: blueprint.target,
    pages: blueprint.pages.map((page) => page.name),
    collections: blueprint.collections.map((collection) => collection.name),
    authNeeded: blueprint.assumptions.some((item) => /auth/i.test(item)),
    style: blueprint.style,
    referenceImages: [],
  };
}
